/**
 * Errores a Bugsink (tarea de Lumbre 48e8e6f6, 27 nov 2026; sobre `@fodaveg/bugsink-reporter` desde la
 * Fase 4a del informe común): hebra-mcp manda al proyecto `hebra` sus excepciones no controladas, sus
 * fallos internos y, como aviso, los errores de espacio y de relé que dejan al agente sin servicio.
 * El informe es el de servidor del paquete (`./server`, sobre `@sentry/core`), que se carga solo con
 * el primer error: el arranque no paga el SDK.
 *
 * Lo que sale lo decide la política de `error-scrubber.ts` (SPEC.md §6.4): nunca el mensaje de una
 * excepción (puede citar una nota, una ruta o un token), ni contenido o títulos de notas, rutas,
 * nombres de espacio o de carpeta, argumentos de herramienta, tokens, cabeceras, ids de cuenta,
 * usuario, máquina, contextos, extras ni migas. Sí el nivel, el tipo de la excepción y su pila
 * (función, fichero sin directorios, línea) y las etiquetas del contrato (`area`, `codigo`,
 * `version`, `build`, `plataforma`, `proceso`, `arranque`) y las propias `tool` y `kind`.
 *
 * Apagado con `HEBRA_MCP_ERRORES=0`. Sin `configureErrorReports` (tests, comandos que no son
 * `serve` ni `serve-http`) no se manda nada.
 */
import type { EnvelopeRequestSender, Reporter } from '@fodaveg/bugsink-reporter/server';
import { BUILD_ID } from '../build-id';
import { createMcpScrubber } from './error-scrubber';
import { loadReporterKit, type ReporterKit } from './reporter-kit';

/** El proyecto `hebra` de Bugsink. Un DSN no es un secreto: solo deja mandar eventos. Va en el
 *  código porque hebra-mcp corre en máquinas ajenas (stdio) que no tienen de dónde leerlo. */
export const DEFAULT_ERRORS_DSN = 'https://fadd7c9f99e94f59b6942c7fd3843d3e@errores.dualhand.com/3';

/** Interruptor: `0` lo apaga. */
export const ERRORS_ENV = 'HEBRA_MCP_ERRORES';

/** Un mismo aviso (código y herramienta) sale como mucho una vez cada tanto por proceso. */
export const WARNING_INTERVAL_MS = 10 * 60_000;

/** `relay_unavailable` suelto es ruido de red: solo se avisa si se repite tantas veces en el
 *  intervalo de arriba. */
export const RELAY_UNAVAILABLE_REPEATS = 3;

/** Cuánto espera el apagado por un fallo fatal a que salga el evento. */
const FATAL_FLUSH_MS = 2000;

/** Las áreas del contrato de este informe: un aviso de servicio, un fallo de una herramienta y lo
 *  que tumba el proceso. */
const SERVICE_AREA = 'servicio';
const TOOL_AREA = 'herramienta';
const PROCESS_AREA = 'proceso';

export type ErrorReportMode = 'stdio' | 'serve-http';

/** Los avisos de espacio y de relé que dejan al agente sin servicio. */
export type ServiceWarningCode =
  | 'space_quota_exceeded'
  | 'space_key_unreadable'
  | 'agent_revoked'
  | 'rate_limited'
  | 'relay_unavailable';

/** Lo que va con una excepción: la herramienta que falló y cómo (`internal`, `fatal`, el origen de un crash). */
export interface ExceptionTags {
  tool?: string;
  kind?: string;
}

/** Lo que `configureErrorReports` deja cambiar a los tests: el cargador del paquete, el envío y el reloj. */
export interface ErrorReportsPorts {
  load?: () => Promise<ReporterKit>;
  send?: EnvelopeRequestSender;
  now?: () => number;
}

interface Config {
  mode: ErrorReportMode;
  version: string;
  dsn: string;
  load: () => Promise<ReporterKit>;
  send?: EnvelopeRequestSender;
}

let config: Config | null = null;
let reporter: Promise<Reporter | undefined> | null = null;
const relayFailures: number[] = [];
let now: () => number = () => Date.now();

/**
 * Activa el envío para este proceso. `serve` lo llama con `stdio` y `serve-http` con su modo; un
 * `HEBRA_MCP_ERRORES=0` lo deja apagado. `ports` es para los tests (cargador, envío y reloj).
 */
export function configureErrorReports(
  context: { mode: ErrorReportMode; version: string },
  env: NodeJS.ProcessEnv = process.env,
  ports: ErrorReportsPorts = {}
): boolean {
  resetErrorReports();
  if (env[ERRORS_ENV]?.trim() === '0') return false;
  config = {
    mode: context.mode,
    version: context.version,
    dsn: DEFAULT_ERRORS_DSN,
    load: ports.load ?? loadReporterKit,
    ...(ports.send ? { send: ports.send } : {})
  };
  if (ports.now) now = ports.now;
  return true;
}

/** Vuelve al estado de antes de configurar (tests y reconfiguración). */
export function resetErrorReports(): void {
  config = null;
  reporter = null;
  relayFailures.length = 0;
  now = () => Date.now();
}

/** ¿Hay envío activo? */
export function errorReportsEnabled(): boolean {
  return config !== null;
}

/** El informe del paquete con la identidad, la política y el presupuesto de hebra-mcp. */
function createReporter(current: Config, kit: ReporterKit): Reporter | undefined {
  return kit.server.createServerReporter(
    {
      dsn: current.dsn,
      app: 'hebra-mcp',
      version: current.version,
      build: BUILD_ID,
      environment: 'produccion',
      platform: 'node',
      processName: current.mode,
      scrubber: createMcpScrubber(kit.scrub),
      // Un mismo aviso (código y herramienta) o la misma excepción, una vez por intervalo.
      budget: kit.budget.createBudget([kit.budget.oncePerFingerprint(WARNING_INTERVAL_MS)], () => now())
    },
    { send: current.send ?? kit.server.fetchSender(fetch), random: kit.server.systemRandomBytes }
  );
}

/** El informe, creado la primera vez. `undefined` si no hay envío o no se pudo cargar o crear. */
function client(): Promise<Reporter | undefined> {
  const current = config;
  if (!current) return Promise.resolve(undefined);
  reporter ??= current
    .load()
    .then((kit) => createReporter(current, kit))
    .catch(() => undefined);
  return reporter;
}

/** Una excepción no controlada o un fallo interno. Nunca lanza ni espera. */
export function reportException(error: unknown, tags: ExceptionTags = {}): void {
  if (!config) return;
  const site = { area: tags.tool ? TOOL_AREA : PROCESS_AREA, tags: ownTags(tags) };
  void client()
    .then((informe) => informe?.reportError(error, site))
    .catch(() => undefined);
}

/** Los tags propios con valor. */
function ownTags(tags: ExceptionTags): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [name, value] of Object.entries(tags)) if (value !== undefined) out[name] = value;
  return out;
}

/**
 * Un aviso de servicio (`ServiceWarningCode`), como mucho uno por código y herramienta cada
 * `WARNING_INTERVAL_MS` (el presupuesto del informe); `relay_unavailable`, solo si se repite
 * `RELAY_UNAVAILABLE_REPEATS` veces en ese intervalo. Nunca lanza ni espera.
 */
export function reportServiceWarning(code: ServiceWarningCode, tags: { tool?: string } = {}): void {
  if (!config) return;
  if (code === 'relay_unavailable' && !relayRepeated(now())) return;
  const failure = {
    area: SERVICE_AREA,
    codigo: code,
    level: 'warning' as const,
    tags: ownTags(tags)
  };
  void client()
    .then((informe) => informe?.reportFailure(failure))
    .catch(() => undefined);
}

/** Apunta un fallo de relé en `at` y dice si ya van `RELAY_UNAVAILABLE_REPEATS` en el intervalo. */
function relayRepeated(at: number): boolean {
  relayFailures.push(at);
  while (relayFailures.length > 0 && at - relayFailures[0]! > WARNING_INTERVAL_MS) relayFailures.shift();
  return relayFailures.length >= RELAY_UNAVAILABLE_REPEATS;
}

/** El código de error de una herramienta que avisa a Bugsink, con su motivo si lo trae. */
export function serviceWarningOf(code: string, extra?: Record<string, unknown>): ServiceWarningCode | null {
  if (code === 'space_quota_exceeded' || code === 'space_key_unreadable') return code;
  if (code === 'space_unavailable' || code === 'organizations_unavailable') {
    const reason = extra?.reason;
    if (reason === 'rate_limited' || reason === 'relay_unavailable') return reason;
    if (reason === 'credential_revoked') return 'agent_revoked';
  }
  return null;
}

/** Espera a que salga lo pendiente, como mucho `timeoutMs`. Nunca lanza. */
export async function flushErrorReports(timeoutMs = FATAL_FLUSH_MS): Promise<void> {
  if (!reporter) return;
  try {
    await (await reporter)?.flush(timeoutMs);
  } catch {
    // Que no salga no cambia nada del proceso.
  }
}

/**
 * Las excepciones no controladas (también una promesa rechazada sin manejar, que Node convierte
 * en `uncaughtException`): se mandan, se espera a que salgan y el proceso termina con 1, como haría
 * Node, dejando en stderr el mismo JSON cerrado que el `fatal` de `main`. Sin envío activo no se
 * instala nada y Node hace lo de siempre.
 */
export function installCrashReports(): void {
  if (!config) return;
  process.on('uncaughtException', (error, origin) => {
    const name = error instanceof Error ? error.name : 'unknown';
    process.stderr.write(`${JSON.stringify({ event: 'fatal', error: name, origin })}\n`);
    reportException(error, { kind: origin });
    void flushErrorReports().finally(() => process.exit(1));
  });
}
