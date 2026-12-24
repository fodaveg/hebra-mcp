/**
 * `hebra-mcp serve-http` (SPEC.md §12.1): el conector remoto de claude.ai. Un único
 * proceso atiende a todas las sesiones y cada contexto abierto es el escritor único de su
 * cuenta. Si otro proceso tiene su `writer.lock`, esa apertura espera y al agotar el plazo
 * responde 503 `lock_held` (§12.10). Nunca reenvía por `writer.sock` (`openServeContext({ writerOnly: true })`).
 *
 * Orden de arranque: preflight de configuración, OAuth/registro global y listener. Los
 * contextos se abren bajo demanda después de autenticar la cuenta; cualquier fallo de
 * arranque cierra los que se hubieran adquirido.
 */
import { createServer, type Server } from 'node:http';
import { mkdir } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { logEvent } from '../log/logger';
import { acquireServerLock, classifyWriterLock, type ServerLock } from '../lock';
import { openFileSecretStore, readPairedSecrets, type SecretStore } from '../secrets';
import { AccountContexts, AccountRegistry, AccountRemovalService, accountDataDir, openRemotePairing,
  accountControlDir, openAccountControlServer, PendingSweep, PendingUploadList,
  type AccountControlServer, type RemotePairingRuntime,
  type WithAccountContext } from '../accounts';
import { readCapacityConfig } from '../accounts/capacity';
import { accountTurnKey, configureProcessSyncGates } from '../sync/gates';
import { revokeAccountDevice } from '../accounts/revoke-device';
import type { OAuthHttpAuth } from '../oauth/http-auth';
import { PairingRevocation, PairingStatusSource } from '../status/pairing-revocation';
import { withLumbreIdentity, type LumbreIdentity } from '../oauth/lumbre-identity';
import { openServeContext, WriterRequiredError, type OpenServeOptions, type ServeContext } from '../server/serve';
import { AWAIT_ROUND_TIMEOUT_MS } from '../server/write-context';
import { createHttpApp, type HttpAuth } from './app';
import type { HttpConfig } from './config';
import { drainWithin } from './shutdown-budget';

/** No arranca: sin autenticación configurada. El mensaje dice qué hacer, sin valores. */
export class ServeHttpError extends Error {
  constructor(
    readonly code: 'auth_not_configured',
    message: string
  ) {
    super(message);
    this.name = 'ServeHttpError';
  }
}

/**
 * Cuánto espera `close()` a las peticiones HTTP en curso antes de cortar las conexiones
 * (A1 del audit de robustez, 10 oct 2026). Antes las cortaba en el acto: la escritura que
 * ya estaba en la cola se guardaba igual (`closeWhenIdle`), pero su respuesta se perdía y
 * el reintento del agente duplicaba un `hebra_append_to_note`.
 *
 * Al empezar el apagado, las esperas de ronda de las escrituras en curso se cortan
 * (`LibraryInstance.beginShutdown`), así que una petición ya no espera su ronda: le queda
 * su turno en la cola del almacén. Aun así el plazo queda POR ENCIMA de la espera de ronda
 * (`AWAIT_ROUND_TIMEOUT_MS`, 10 s), por si alguna espera de dentro de una petición no
 * pasara por ese corte. Las dos esperas no se suman: la de ronda va dentro de esta.
 * Después, `serve.close()` espera a la ronda en vuelo (hasta unos 30 s con el relé
 * colgado) y vacía la cola. Presupuesto completo en `shutdown-budget.ts`: 12 + 5 de ronda
 * final (`SHUTDOWN_ROUND_WAIT_MS`) + 30 = 47 s caben en el `stop_grace_period` del contenedor
 * (`deploy/compose.yml`, 50 s).
 */
export const HTTP_DRAIN_TIMEOUT_MS = AWAIT_ROUND_TIMEOUT_MS + 2_000;

export interface StartServeHttpOptions
  extends Pick<OpenServeOptions, 'fetcher' | 'instance' | 'syncIntervalMs'> {
  dataDir: string;
  secrets: SecretStore | null;
  config: HttpConfig;
  version: string;
  /** Secreto y origen de Lumbre para las cabeceras `X-Hebra-Mcp-*` por cuenta (P14); solo multiusuario. */
  lumbreIdentity?: LumbreIdentity | null;
  /** Tests: espera más corta a las peticiones en curso (`HTTP_DRAIN_TIMEOUT_MS`). */
  drainTimeoutMs?: number;
  /** Producción remota: difiere la apertura hasta conocer la cuenta autenticada. */
  multiuser?: boolean;
  /** Operación administrativa offline: adquiere control pero no abre listener. */
  maintenance?: boolean;
  /** Comprobación pura: nunca lee ni escribe el almacén ni llama al broker. */
  authConfigured(): boolean;
  /**
   * La autenticación de `/mcp`, o `null` si no está configurada (y entonces no arranca).
   * `pairing` es el estado de emparejado revocado que comparte con `hebra_status` (SPEC.md §12.9).
   */
  loadAuth(dataDir: string, config: HttpConfig, secrets: SecretStore | null, pairing: PairingRevocation): Promise<HttpAuth | null>;
}

export interface ServeHttpHandle {
  /** Puerto real de escucha (con `config.port` 0, el que eligió el sistema). */
  port: number;
  /** Contexto raíz del modo monousuario; multiusuario abre cada cuenta bajo demanda. */
  serve: ServeContext | null;
  server: Server;
  contexts: AccountContexts | null;
  /** El barrido de lo pendiente (D22, §12.10); solo en multiusuario y con listener. */
  sweep: PendingSweep | null;
  /** Retirada administrativa por id opaco, bajo el lock global de este proceso. */
  removeAccount(id: string): Promise<void>;
  /**
   * Apagado ordenado: corta las esperas de ronda de las escrituras en curso
   * (`beginShutdown`), deja de aceptar conexiones, espera hasta `HTTP_DRAIN_TIMEOUT_MS` a
   * que respondan las peticiones en curso, corta lo que quede y después cierra el
   * contexto (vacía la cola del almacén, para el sync y suelta el bloqueo).
   */
  close(): Promise<void>;
}

/**
 * Cuenta las peticiones que aún no han terminado de responder, para que `close()` pueda
 * esperarlas. Una respuesta termina con `close` (enviada o cortada). `idle` resuelve
 * `true` si no queda ninguna en curso y `false` si se acabó el plazo antes.
 */
function trackInFlight(server: Server): { idle(timeoutMs: number): Promise<boolean> } {
  let inFlight = 0;
  const waiters = new Set<() => void>();
  server.on('request', (_req, res) => {
    inFlight += 1;
    res.once('close', () => {
      inFlight -= 1;
      if (inFlight === 0) for (const wake of [...waiters]) wake();
    });
  });
  return {
    idle(timeoutMs) {
      if (inFlight === 0) return Promise.resolve(true);
      return new Promise<boolean>((resolve) => {
        const finish = (drained: boolean): void => {
          clearTimeout(timer);
          waiters.delete(wake);
          resolve(drained);
        };
        const wake = (): void => finish(true);
        const timer = setTimeout(() => finish(false), timeoutMs);
        waiters.add(wake);
      });
    }
  };
}

/**
 * Une un contexto de cuenta a la marca de revocación compartida (`PairingRevocation`), válida
 * para cualquier cuenta, también `legacy-root`. Mientras está abierto, `revoked` lo dice su
 * runner; al cerrar, `attachRelay` fija el valor en la marca atada a la credencial, así que
 * una cuenta revocada que se cierra por inactividad sigue revocada al reabrir, hasta que haya
 * otra credencial o se renueve (`PairingRevocation.clear`). La marca de una cuenta no cambia
 * la de otra. El desacople va DESPUÉS de cerrar la instancia (la ronda final puede recibir el 401),
 * leyendo el runner que se guardó antes de que se soltara.
 */
export function bindPairingRevocation(opened: ServeContext, pairing: PairingRevocation, credentialId: string): ServeContext {
  // Al cerrar, la instancia suelta su runner (`syncRunner` pasa a null) y la ronda final corre
  // DENTRO de `close`: si recibe el 401, el runner queda revocado pero ya nadie lo alcanza por
  // la instancia. Se guarda el último runner visto para poder leer `revoked` después de cerrar.
  let lastRunner: NonNullable<ServeContext['instance']['syncRunner']> | null = null;
  const revoked = (): boolean => {
    const runner = opened.instance.syncRunner;
    if (runner) lastRunner = runner;
    return (runner ?? lastRunner)?.revoked ?? false;
  };
  const detachRelay = pairing.attachRelay(credentialId, revoked,
    () => (opened.instance.syncRunner ?? lastRunner)?.okRounds ?? 0,
    // El login probó que la credencial vale: el runner revocado reintenta ya (D24).
    () => void opened.instance.syncRunner?.retryNow().catch(() => null));
  opened.ctx.status = new PairingStatusSource(opened.ctx.status, pairing, () => credentialId);
  return { ...opened, close: async () => {
    revoked();
    try {
      await opened.close();
    } finally {
      // Después de cerrar, también si el cierre falla: la ronda final ya dijo lo que tenía que
      // decir y `detachRelay` fija ese valor en la marca de la credencial.
      detachRelay();
    }
  } };
}

function listen(server: Server, port: number, host: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const onError = (error: Error) => reject(error);
    server.once('error', onError);
    server.listen(port, host, () => {
      server.off('error', onError);
      resolve();
    });
  });
}

export async function startServeHttp(options: StartServeHttpOptions): Promise<ServeHttpHandle> {
  if (!options.authConfigured()) {
    throw new ServeHttpError(
      'auth_not_configured',
      'serve-http requiere emparejado y HEBRA_MCP_BACKCHANNEL_SECRET válido para el consentimiento de Lumbre.'
    );
  }
  let serve: ServeContext | null = null;
  let server: Server;
  let inFlight: ReturnType<typeof trackInFlight>;
  let contexts: AccountContexts | null = null;
  let removal: AccountRemovalService | null = null;
  let registry: AccountRegistry | null = null;
  let remotePairing: RemotePairingRuntime | null = null;
  let serverLock: ServerLock | null = null;
  let controlServer: AccountControlServer | null = null;
  let sweep: PendingSweep | null = null;
  let acceptingRemovals = true;
  const removalJobs = new Set<Promise<void>>();
  const removeById = (id: string): Promise<void> => {
    if (!acceptingRemovals) return Promise.reject(new Error('removal_shutdown'));
    const job = (async () => {
      if (!removal) throw new Error('multiuser_not_configured');
      const account = registry?.findById(id);
      if (!account) throw new Error('account_not_found');
      await removal.remove(account);
    })();
    removalJobs.add(job);
    void job.finally(() => removalJobs.delete(job)).catch(() => undefined);
    return job;
  };
  // `revokeDevice` es una llamada de red: sin tope, un relé colgado retendría el apagado hasta el
  // SIGKILL. La retirada que no acabó se reanuda tras reiniciar (`AccountRemovalService.resumePending`).
  const drainRemovalJobs = (ms: number): Promise<boolean> => drainWithin(() => removalJobs, ms);
  try {
    // El modo monousuario conserva el orden de robustez histórico: toma el writer lock
    // antes de recuperar OAuth. Producción multiusuario difiere la apertura de cada cuenta
    // y toma antes `control/server.lock`, que registra este arranque (D22, §12.10).
    if (!options.multiuser) {
      serve = await openServeContext({ dataDir: options.dataDir, secrets: options.secrets,
        fetcher: options.fetcher, instance: options.instance, syncIntervalMs: options.syncIntervalMs,
        writerOnly: true });
    } else {
      const controlDir = accountControlDir(options.dataDir);
      await mkdir(controlDir, { recursive: true, mode: 0o700 });
      serverLock = acquireServerLock(options.dataDir, controlDir);
      if (!serverLock) throw new WriterRequiredError();
    }
    // Emparejado revocado (SPEC.md §12.9): el `revoked` del relé o el `410 pairing_revoked` de
    // Lumbre que vea el OAuth; `hebra_status` dice lo mismo que la página de `/authorize`.
    // El estado es por cuenta (D22): se guarda por credencial en `pairing`, no en la instancia.
    const pairing = new PairingRevocation(options.multiuser ? undefined : () => serve?.instance.syncRunner?.revoked ?? false);
    const auth = await options.loadAuth(options.dataDir, options.config, options.secrets, pairing);
    if (!auth) throw new ServeHttpError(
      'auth_not_configured',
      'serve-http requiere emparejado y HEBRA_MCP_BACKCHANNEL_SECRET válido para el consentimiento de Lumbre.'
    );
    registry = options.multiuser && 'accounts' in auth && auth.accounts instanceof AccountRegistry ? auth.accounts : null;
    if (registry) {
      const activeRegistry = registry;
      const pendingUploads = await PendingUploadList.open(accountControlDir(options.dataDir));
      const capacity = readCapacityConfig();
      configureProcessSyncGates(capacity.syncConcurrency);
      contexts = new AccountContexts(activeRegistry, async (account) => {
        const dataDir = accountDataDir(options.dataDir, account);
        const secrets = account.storage === 'legacy-root' ? options.secrets : openFileSecretStore(dataDir);
        const opened = await openServeContext({ dataDir, secrets,
          fetcher: withLumbreIdentity(options.fetcher, options.lumbreIdentity, activeRegistry.findById(account.id)?.sub),
          instance: options.instance, syncIntervalMs: options.syncIntervalMs,
          writerOnly: true, authorize: async () => { activeRegistry.assertActive(account); },
          assertActive: () => { activeRegistry.assertActive(account); },
          uploadLedger: pendingUploads.ledger(account),
          // D24 y D22: una cuenta revocada que se cerró y se reabre no sirve ningún espacio hasta
          // que una ronda correcta de su runner nuevo pruebe que la credencial vale.
          credentialRevoked: () => pairing.isRevoked(account.binding.pairedCredentialId),
          // El turno de los topes de sync es por cuenta: la clave sale del id de la cuenta (un
          // hash, sin `sub` ni email), no del directorio, y la comparten personal y espacios.
          accountKey: accountTurnKey(account.id),
          // La conversión de `hebra_import_office` espera en el turno de esta cuenta, en la
          // compuerta de las cuentas y no en la anónima del proceso; los espacios la heredan.
          ...(contexts ? { office: { capacity: contexts.officeCapacity(account) } } : {}) });
        opened.instance.deferSignalRelease();
        const bound = bindPairingRevocation(opened, pairing, account.binding.pairedCredentialId);
        const tracked: ServeContext = { ...bound, close: async () => {
          try {
            await bound.close();
          } finally {
            if (serve === tracked) serve = null;
          }
        } };
        if (account.storage === 'legacy-root') serve = tracked;
        return tracked;
      }, { ...capacity,
        classifyLock: (account) => classifyWriterLock(accountDataDir(options.dataDir, account)) });
      const oauth = 'provider' in auth && 'lumbreOrigin' in auth ? auth as OAuthHttpAuth : null;
      if (!oauth) throw new ServeHttpError('auth_not_configured', 'La autenticación multiusuario no está disponible.');
      const accountContexts = contexts;
      // Las organizaciones que se ofrecen al autorizar una conexión limitada (D31).
      oauth.provider.attachOrganizations((account) => accountContexts.use(account, async (ctx) => {
        if (!ctx.directory) throw new Error('organizations_unavailable');
        return (await ctx.directory()).directory.organizations.map(({ orgId, name }) => ({ orgId, name }));
      }));
      remotePairing = await openRemotePairing({ dataDir: options.dataDir, registry: activeRegistry, provider: oauth.provider,
        lumbreOrigin: oauth.lumbreOrigin, fetcher: options.fetcher, lumbreIdentity: options.lumbreIdentity });
      removal = new AccountRemovalService({ dataDir: options.dataDir, registry: activeRegistry, contexts,
        oauth: oauth.provider, legacySecrets: options.secrets!,
        cleanupLegacyShared: (account) => remotePairing!.cleanupForSub(account.sub),
        revokeDevice: async (account) => {
          const dataDir = accountDataDir(options.dataDir, account);
          const store = account.storage === 'legacy-root' ? options.secrets : openFileSecretStore(dataDir);
          if (!store) throw new Error('account_secrets_unavailable');
          await revokeAccountDevice(store, withLumbreIdentity(options.fetcher, options.lumbreIdentity, account.sub));
        } });
      // Sin esto, a una persona revocada no se le ofrece renovar desde el conector (D22).
      remotePairing.attachAccountServices({ contexts, removal, legacySecrets: options.secrets! });
      await removal.resumePending();
      if (!options.maintenance) {
        controlServer = await openAccountControlServer(options.dataDir, removeById);
        const openContexts = contexts;
        const activeRemoval = removal;
        const activePairing = remotePairing;
        // El barrido usa el contexto como cualquier petición (`AccountContexts.use`): el mismo
        // contexto que la persona si lo tiene abierto, y cuenta como uso.
        const withAccountContext: WithAccountContext = (ref, fn) => openContexts.use(ref, fn);
        sweep = new PendingSweep({ list: pendingUploads, withAccountContext,
          accountActive: (ref) => {
            const account = activeRegistry.findById(ref.id);
            return account?.state === 'active' && account.generation === ref.generation;
          },
          accountRenewing: (id) => activeRegistry.findById(id)?.renewing !== undefined,
          currentRef: (id) => {
            const account = activeRegistry.findById(id);
            return account?.state === 'active' ? { id: account.id, generation: account.generation } : null;
          },
          resumeRemovals: () => activeRemoval.resumePending(),
          expireJournals: async (retry) => {
            const { cleaned, pending } = await activePairing.service.recover({ retry });
            return { expired: cleaned, failed: pending };
          } });
      }
    } else {
      if (!serve) throw new ServeHttpError('auth_not_configured', 'El modo multiusuario requiere autenticación por cuenta.');
      serve.ctx.status = new PairingStatusSource(serve.ctx.status, pairing,
        async () => options.secrets ? (await readPairedSecrets(options.secrets))?.connection.credentialId ?? null : null);
    }
    const app = createHttpApp({ ctx: serve?.ctx, contexts: contexts ?? undefined,
      remotePairing: remotePairing?.router,
      version: options.version, config: options.config, auth });
    server = createServer(app);
    inFlight = trackInFlight(server);
    if (!options.maintenance) await listen(server, options.config.port, options.config.listenHost);
  } catch (error) {
    acceptingRemovals = false;
    await controlServer?.close();
    await drainRemovalJobs(options.drainTimeoutMs ?? HTTP_DRAIN_TIMEOUT_MS);
    if (contexts) await contexts.close();
    else await serve?.close();
    serverLock?.release();
    throw error;
  }
  const port = server.listening ? (server.address() as AddressInfo).port : 0;
  if (server.listening) logEvent({ event: 'serve_http.listening', port });
  sweep?.start();

  let closing: Promise<void> | null = null;
  return {
    port,
    serve,
    server,
    contexts,
    sweep,
    removeAccount(id) {
      return removeById(id);
    },
    close() {
      closing ??= (async () => {
        acceptingRemovals = false;
        const sweepStopped = sweep?.stop();
        const drainMs = options.drainTimeoutMs ?? HTTP_DRAIN_TIMEOUT_MS;
        // Las retiradas drenan en paralelo con las peticiones, dentro del mismo plazo.
        const removalsDrained = drainRemovalJobs(drainMs);
        // Primero, que ninguna escritura en curso siga esperando su ronda: la respuesta
        // sale ya (con `sync: "pending"` donde lo haya).
        if (contexts) contexts.beginShutdown();
        else serve?.instance.beginShutdown();
        // `close` deja de aceptar conexiones y cierra las ociosas; las que tienen una
        // petición a medias siguen hasta responder (o hasta el plazo).
        const wasListening = server.listening;
        const closed = wasListening
          ? new Promise<void>((resolve) => server.close(() => resolve()))
          : Promise.resolve();
        const drained = await inFlight.idle(drainMs);
        if (wasListening) server.closeAllConnections();
        await closed;
        logEvent({ event: 'serve_http.closed', drained });
        await sweepStopped;
        await controlServer?.close();
        await removalsDrained;
        if (contexts) await contexts.close();
        else await serve?.close();
        serverLock?.release();
      })();
      return closing;
    }
  };
}
