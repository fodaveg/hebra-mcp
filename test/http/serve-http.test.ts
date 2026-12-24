/**
 * `serve-http` (SPEC.md §12.1, lote C2): el transporte Streamable HTTP sin estado con el
 * cliente HTTP del SDK, las defensas de la app (Host, tope de cuerpo, 405, `/healthz`,
 * nada de token en la URL) y el arranque (`startServeHttp`): sin autenticación no abre
 * nada, y siempre es el escritor.
 *
 * La autenticación aquí es un bearer fijo de prueba (`staticBearerAuth`): el OAuth de
 * verdad (C3) tiene sus propios tests en `test/http/oauth.test.ts`.
 */
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { request as httpRequest } from 'node:http';
import { createConnection } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Client } from '@modelcontextprotocol/sdk/client/index.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { classifyWriterLock } from '../../src/lock';
import { MAX_MCP_BODY_BYTES } from '../../src/http/app';
import { AccountRegistry, accountControlDir, accountDataDir, requestAccountRemoval } from '../../src/accounts';
import { ContextUnavailableError } from '../../src/accounts/capacity';
import type { RemotePairingOAuthHooks } from '../../src/oauth/provider';
import { encodeRecoveryCode } from '../../src/hebra';
import { loadOAuthHttpAuth, type OAuthHttpAuth } from '../../src/oauth/http-auth';
import { GrantSecrets } from '../../src/oauth/grants';
import { MemorySecretStore, openFileSecretStore, writePairedSecrets } from '../../src/secrets';
import { httpConfigFor } from '../../src/http/config';
import { ServeHttpError, startServeHttp, type ServeHttpHandle } from '../../src/http/serve-http';
import { WriterRequiredError } from '../../src/server/serve';
import { APPEND_SEPARATOR } from '../../src/store/writes';
import { EDITS_TOTAL_MAX_LENGTH } from '../../src/store/edits';
import { buildTestContext, type TestContext } from '../fixtures/test-context';
import { BAIT_FOLDER, BAIT_TAG } from '../fixtures/test-library';
import { BAIT_APPEND_TEXT, baitCalls } from '../fixtures/bait-calls';
import { NO_PRIVATE } from '../fixtures/no-private';
import { IDENTITY, InMemoryLibraryRelay, VAULT_KEY } from '../sync/devices';
import { TOOL_NAMES } from '../fixtures/tool-names';
import {
  connectHttpClient,
  startTestHttpApp,
  staticBearerAuth,
  textOf,
  type TestHttpApp
} from '../fixtures/http-app';

// La función real, solo observada: lo que se comprueba es que `serve-http` se la pasa a los contextos.
vi.mock('../../src/lock', async (importOriginal) => {
  const original = await importOriginal<typeof import('../../src/lock')>();
  return { ...original, classifyWriterLock: vi.fn(original.classifyWriterLock) };
});

const TOKEN = 'token-de-prueba-c2';

let stderrSpy: ReturnType<typeof vi.spyOn> | undefined;
let test: TestContext | undefined;
let app: TestHttpApp | undefined;
const clients: Client[] = [];
const handles: ServeHttpHandle[] = [];
const dirs: string[] = [];

function stderrText(): string {
  return (stderrSpy!.mock.calls as unknown as [string][]).map(([line]) => String(line)).join('');
}

beforeEach(() => {
  stderrSpy = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
});

afterEach(async () => {
  for (const client of clients.splice(0)) await client.close();
  await app?.close();
  app = undefined;
  await test?.close();
  test = undefined;
  for (const handle of handles.splice(0)) await handle.close();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  stderrSpy?.mockRestore();
  stderrSpy = undefined;
});

async function startWithTestLibrary(): Promise<{ test: TestContext; app: TestHttpApp; client: Client }> {
  test = await buildTestContext();
  app = await startTestHttpApp(test.serverContext, staticBearerAuth(TOKEN));
  const client = await connectHttpClient(app.origin, TOKEN);
  clients.push(client);
  return { test, app, client };
}

describe('todas las herramientas por el cliente HTTP del SDK', () => {
  it('tools/list trae todas y ninguna devuelve ni loguea el cebo', async () => {
    const { test, client } = await startWithTestLibrary();
    const { tools } = await client.listTools();
    expect(tools.map((tool) => tool.name).sort()).toEqual(TOOL_NAMES);

    // Las mismas llamadas que el test por `InMemoryTransport` (`test/privacy-and-logs.test.ts`).
    const calls = baitCalls(test.library);
    const texts: string[] = [];
    for (const call of calls) {
      const result = (await client.callTool(call)) as CallToolResult;
      // Las de notas ocultas responden `not_found` (`isError`), pero todas responden.
      expect(result.content.length).toBeGreaterThan(0);
      texts.push(textOf(result));
    }
    // Todas respondieron algo (sin error de transporte), y ninguna con el cebo.
    expect([...new Set(calls.map((call) => call.name))].sort()).toEqual(TOOL_NAMES);
    const output = texts.join('\n');
    expect(output).not.toContain(BAIT_FOLDER);
    expect(output).not.toContain(BAIT_TAG);

    const logged = stderrText();
    expect(logged).not.toContain(BAIT_FOLDER);
    expect(logged).not.toContain(BAIT_TAG);
    expect(logged).not.toContain(BAIT_APPEND_TEXT);
    expect(logged).not.toContain(test.library.publicNoteTitle);
    expect(logged).not.toContain(test.library.privateFolderNoteId);
    expect(logged).not.toContain(TOKEN);
    // Cada línea es un evento cerrado en JSON; las de HTTP, con ruta de un conjunto cerrado.
    for (const line of logged.split('\n').filter((entry) => entry.trim() !== '')) {
      const parsed = JSON.parse(line) as { event: string; route?: string };
      if (parsed.event === 'http.request') expect(parsed.route).toBe('/mcp');
    }
    // Recorre todas las herramientas por HTTP y no mide tiempo: sin tope propio, los 5 s
    // por defecto de vitest lo cortaban (5047 ms el 21 oct 2026) sin que fallara nada suyo.
  }, 60_000);

  it('dos hebra_append_to_note concurrentes a la misma nota: los dos textos, en orden de llegada', async () => {
    const { test, client } = await startWithTestLibrary();
    const id = test.library.publicNote2Id;
    const before = await test.ctx.port.noteRead(id);
    const [first, second] = await Promise.all([
      client.callTool({ name: 'hebra_append_to_note', arguments: { id, text: 'Primero.' } }),
      client.callTool({ name: 'hebra_append_to_note', arguments: { id, text: 'Segundo.' } })
    ]);
    expect(JSON.parse(textOf(first as CallToolResult))).toMatchObject({ id, outcome: 'saved' });
    expect(JSON.parse(textOf(second as CallToolResult))).toMatchObject({ id, outcome: 'saved' });
    const after = await test.ctx.port.noteRead(id);
    const body = after?.body ?? '';
    expect(body.startsWith(before?.body ?? '')).toBe(true);
    const tail = body.slice((before?.body ?? '').length);
    expect([
      `${APPEND_SEPARATOR}Primero.${APPEND_SEPARATOR}Segundo.`,
      `${APPEND_SEPARATOR}Segundo.${APPEND_SEPARATOR}Primero.`
    ]).toContain(tail);
  });

  it('hebra_add_attachment por HTTP: un adjunto de 5 MiB en base64 partido cada 76 caracteres cabe (D9)', async () => {
    const { test, client } = await startWithTestLibrary();
    const bytes = Buffer.alloc(5 * 1024 * 1024, 0x61);
    // Como lo parte un `base64` de terminal, con `\r\n`: el peor caso de saltos de línea.
    const wrapped = bytes.toString('base64').replace(/(.{76})/g, '$1\r\n');
    const args = {
      id: test.library.publicNote2Id,
      name: 'grande.txt',
      dataBase64: wrapped,
      operationId: 'op-http-grande'
    };
    const request = JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name: 'hebra_add_attachment', arguments: args }
    });
    // No cabía con el margen de 64 KiB de antes (7 056 044) y cabe con el actual.
    expect(Buffer.byteLength(request)).toBeGreaterThan(7_056_044);
    expect(Buffer.byteLength(request)).toBeLessThan(MAX_MCP_BODY_BYTES);
    const result = (await client.callTool({ name: 'hebra_add_attachment', arguments: args })) as CallToolResult;
    expect(result.isError).not.toBe(true);
    expect(JSON.parse(textOf(result))).toMatchObject({ outcome: 'saved', sync: 'not_linked' });
    expect((await test.ctx.port.noteAttachments(args.id)).map((row) => row.byteLength)).toEqual([
      bytes.length
    ]);
  });

  it('hebra_edit_note por HTTP: el mismo contrato y los mismos límites que por stdio', async () => {
    const { test, client } = await startWithTestLibrary();
    const id = test.library.publicNote2Id;
    const call = async (name: string, args: Record<string, unknown>) => {
      const result = (await client.callTool({ name, arguments: args })) as CallToolResult;
      return { isError: result.isError === true, value: JSON.parse(textOf(result)) as Record<string, unknown> };
    };
    const read = await call('hebra_read_note', { id });
    const edited = await call('hebra_edit_note', {
      id,
      edits: [{ find: 'Texto normal', replace: 'Texto por HTTP' }],
      expectedRevision: read.value.revision,
      operationId: 'op-http-1'
    });
    expect(edited.value).toMatchObject({ id, outcome: 'saved', sync: 'not_linked' });
    const reread = await call('hebra_read_note', { id });
    expect(reread.value.body).toContain('Texto por HTTP');

    // El tope de las sustituciones (100 000 caracteres) en el peor escape JSON cabe en el
    // cuerpo HTTP: llega a la herramienta (aquí, `no_match`), no es un 413.
    const worst = '\u0001'.repeat(EDITS_TOTAL_MAX_LENGTH / 2);
    const atLimit = await call('hebra_edit_note', {
      id,
      edits: [{ find: worst, replace: worst }],
      expectedRevision: reread.value.revision,
      operationId: 'op-http-2'
    });
    expect(atLimit).toEqual({ isError: true, value: { error: 'no_match', edit: 0 } });
    const overLimit = await call('hebra_edit_note', {
      id,
      edits: [{ find: worst, replace: `${worst}x` }],
      expectedRevision: reread.value.revision,
      operationId: 'op-http-3'
    });
    expect(overLimit).toEqual({
      isError: true,
      value: { error: 'invalid_input', field: 'edits', limit: EDITS_TOTAL_MAX_LENGTH, received: EDITS_TOTAL_MAX_LENGTH + 1, unit: 'chars' }
    });
  });
});

describe('defensas de la app', () => {
  it('/healthz: 204 sin cuerpo y sin autenticación', async () => {
    await startWithTestLibrary();
    const response = await fetch(`${app!.origin}/healthz`);
    expect(response.status).toBe(204);
    expect(await response.text()).toBe('');
  });

  it('POST /mcp sin token: 401 sin leer el cuerpo', async () => {
    await startWithTestLibrary();
    const response = await fetch(`${app!.origin}/mcp`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' })
    });
    expect(response.status).toBe(401);
  });

  it('GET y DELETE /mcp: 405 (sin estado)', async () => {
    await startWithTestLibrary();
    for (const method of ['GET', 'DELETE']) {
      const response = await fetch(`${app!.origin}/mcp`, {
        method,
        headers: { authorization: `Bearer ${TOKEN}` }
      });
      expect(response.status).toBe(405);
      expect(response.headers.get('allow')).toBe('POST');
    }
  });

  it('nada bajo /mcp/…: el token no puede ir en la URL', async () => {
    await startWithTestLibrary();
    const response = await fetch(`${app!.origin}/mcp/${TOKEN}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{}'
    });
    expect(response.status).toBe(404);
    expect(stderrText()).not.toContain(TOKEN);
  });

  it('Host u Origin ajenos: 403', async () => {
    await startWithTestLibrary();
    const { request } = await import('node:http');
    const status = await new Promise<number>((resolve, reject) => {
      const req = request(
        `${app!.origin}/healthz`,
        { headers: { host: 'evil.example' } },
        (res) => {
          res.resume();
          resolve(res.statusCode ?? 0);
        }
      );
      req.on('error', reject);
      req.end();
    });
    expect(status).toBe(403);
    const withOrigin = await fetch(`${app!.origin}/healthz`, {
      headers: { origin: 'https://evil.example' }
    });
    expect(withOrigin.status).toBe(403);
  });

  it(`cuerpo de más de ${MAX_MCP_BODY_BYTES} bytes: 413`, async () => {
    await startWithTestLibrary();
    const response = await fetch(`${app!.origin}/mcp`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${TOKEN}`,
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream'
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'x', params: { pad: 'x'.repeat(MAX_MCP_BODY_BYTES) } })
    });
    expect(response.status).toBe(413);
  });

  it('JSON inválido: 400 sin citar el cuerpo en stderr', async () => {
    await startWithTestLibrary();
    const response = await fetch(`${app!.origin}/mcp`, {
      method: 'POST',
      headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' },
      body: `{"texto": "${BAIT_FOLDER}"`
    });
    expect(response.status).toBe(400);
    expect(stderrText()).not.toContain(BAIT_FOLDER);
  });
});

describe('arranque de serve-http', () => {
  function tempDataDir(): string {
    const dir = mkdtempSync(join(tmpdir(), 'hebra-mcp-http-'));
    dirs.push(dir);
    return dir;
  }

  it('OAuth real monousuario cierra su escritor y permite reabrir la misma raíz', async () => {
    const dataDir = tempDataDir();
    const secrets = new MemorySecretStore();
    const config = httpConfigFor('http://127.0.0.1', 0);
    const options = { dataDir, secrets, config, version: 'test', multiuser: false,
      authConfigured: () => true,
      loadAuth: (dir: string) => loadOAuthHttpAuth(dir, config, secrets, {
        env: { HEBRA_MCP_BACKCHANNEL_SECRET: 'a'.repeat(32) }, multiuser: false
      }),
      instance: { checkIntervalMs: null, lock: { releaseOnExit: false } }
    };
    const first = await startServeHttp(options);
    handles.push(first);
    // Siempre cerrar, incluso si la regresión deja el contexto raíz fuera del manager.
    try {
      expect(existsSync(join(dataDir, 'writer.lock'))).toBe(true);
      await first.close();
      expect(existsSync(join(dataDir, 'writer.lock'))).toBe(false);
      expect(first.contexts).toBeNull();
      const reopened = await startServeHttp(options);
      handles.push(reopened);
      expect(existsSync(join(dataDir, 'writer.lock'))).toBe(true);
    } finally { await first.serve?.close(); }
  });

  it('sin autenticación configurada no arranca ni abre la biblioteca', async () => {
    const dataDir = tempDataDir();
    await expect(
      startServeHttp({
        dataDir,
        secrets: null,
        config: httpConfigFor('http://127.0.0.1', 0),
        version: '0.0.0-test',
        authConfigured: () => false,
        loadAuth: async () => null
      })
    ).rejects.toBeInstanceOf(ServeHttpError);
    expect(existsSync(join(dataDir, 'library.sqlite'))).toBe(false);
    expect(existsSync(join(dataDir, 'writer.lock'))).toBe(false);
  });

  it('arranca como escritor; un segundo serve-http sobre el mismo directorio no arranca', async () => {
    const dataDir = tempDataDir();
    const handle = await startServeHttp({
      dataDir,
      secrets: null,
      config: httpConfigFor('http://127.0.0.1', 0),
      version: '0.0.0-test',
      authConfigured: () => true,
      loadAuth: async () => staticBearerAuth(TOKEN),
      instance: { checkIntervalMs: null, lock: { releaseOnExit: false } }
    });
    handles.push(handle);
    expect(handle.serve?.instance.role).toBe('this');

    const client = await connectHttpClient(`http://127.0.0.1:${handle.port}`, TOKEN);
    clients.push(client);
    const status = JSON.parse(
      textOf((await client.callTool({ name: 'hebra_status', arguments: {} })) as CallToolResult)
    );
    expect(status).toMatchObject({ linked: false, writer: 'this' });

    await expect(
      startServeHttp({
        dataDir,
        secrets: null,
        config: httpConfigFor('http://127.0.0.1', 0),
        version: '0.0.0-test',
        authConfigured: () => true,
        loadAuth: async () => staticBearerAuth(TOKEN),
        instance: { checkIntervalMs: null, lock: { releaseOnExit: false, pid: 999_999, isAlive: () => true } }
      })
    ).rejects.toBeInstanceOf(WriterRequiredError);
  });

  /**
   * A1 del audit de robustez (10 oct 2026): al apagar, `close()` cortaba en el acto las
   * peticiones en curso y su respuesta se perdía aunque la escritura se guardara. Aquí la
   * petición está a medias (cabeceras recibidas, cuerpo sin terminar) cuando empieza el
   * apagado: tiene que poder terminar y recibir su respuesta.
   */
  describe('apagado con una petición en curso (A1)', () => {
    async function startForShutdown(drainTimeoutMs?: number): Promise<ServeHttpHandle> {
      const handle = await startServeHttp({
        dataDir: tempDataDir(),
        secrets: null,
        config: httpConfigFor('http://127.0.0.1', 0),
        version: '0.0.0-test',
        authConfigured: () => true,
        loadAuth: async () => staticBearerAuth(TOKEN),
        instance: { checkIntervalMs: null, lock: { releaseOnExit: false } },
        ...(drainTimeoutMs !== undefined ? { drainTimeoutMs } : {})
      });
      handles.push(handle);
      return handle;
    }

    /** `POST /mcp` de un `ping` con el cuerpo partido: manda las cabeceras y la primera
     *  mitad, y devuelve la función que manda el resto y la respuesta (o el error). */
    async function halfSentPing(handle: ServeHttpHandle) {
      const body = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' });
      const received = new Promise<void>((resolve) => handle.server.once('request', () => resolve()));
      const req = httpRequest({
        host: '127.0.0.1',
        port: handle.port,
        method: 'POST',
        path: '/mcp',
        headers: {
          host: '127.0.0.1',
          authorization: `Bearer ${TOKEN}`,
          'content-type': 'application/json',
          accept: 'application/json, text/event-stream',
          'content-length': Buffer.byteLength(body)
        }
      });
      const response = new Promise<{ status: number; body: string } | { error: string }>((resolve) => {
        req.once('response', (res) => {
          let text = '';
          res.setEncoding('utf8');
          res.on('data', (chunk: string) => (text += chunk));
          res.once('end', () => resolve({ status: res.statusCode ?? 0, body: text }));
          res.once('error', (error) => resolve({ error: error.message }));
        });
        req.once('error', (error) => resolve({ error: (error as NodeJS.ErrnoException).code ?? error.message }));
      });
      req.write(body.slice(0, 10));
      await received;
      return {
        finish: () => {
          req.end(body.slice(10));
          return response;
        },
        response
      };
    }

    it('close() espera a que la petición en curso termine y responda', async () => {
      const handle = await startForShutdown();
      const ping = await halfSentPing(handle);
      const closing = handle.close();
      // Ya sin aceptar conexiones nuevas, la que estaba a medias termina.
      await new Promise((resolve) => setTimeout(resolve, 50));
      const response = await ping.finish();
      expect(response).toMatchObject({ status: 200 });
      expect(JSON.parse((response as { body: string }).body)).toMatchObject({ id: 1, result: {} });
      await closing;
      expect(stderrText()).toContain('"event":"serve_http.closed","drained":true');
    });

    it('un append ya guardado que espera una ronda que no termina responde al empezar el apagado', async () => {
      // Relé en memoria cuya bajada se queda colgada hasta `release`: la ronda de arranque
      // y la de después del append no terminan mientras dura el apagado.
      let release!: () => void;
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      const relay = new InMemoryLibraryRelay();
      const hanging = Object.assign(Object.create(relay) as InMemoryLibraryRelay, {
        getChanges: async (...args: Parameters<InMemoryLibraryRelay['getChanges']>) => {
          await gate;
          return relay.getChanges(...args);
        }
      });
      const drainTimeoutMs = 3_000;
      const handle = await startServeHttp({
        dataDir: tempDataDir(),
        secrets: null,
        config: httpConfigFor('http://127.0.0.1', 0),
        version: '0.0.0-test',
        authConfigured: () => true,
        loadAuth: async () => staticBearerAuth(TOKEN),
        drainTimeoutMs,
        instance: {
          checkIntervalMs: null,
          lock: { releaseOnExit: false },
          sync: { transport: hanging, identity: IDENTITY, vaultKey: VAULT_KEY, intervalMs: null }
        }
      });
      handles.push(handle);
      try {
        const { instance } = handle.serve!;
        const { id } = await instance.createNote({ body: '# Lenta', privacy: NO_PRIVATE });
        const client = await connectHttpClient(`http://127.0.0.1:${handle.port}`, TOKEN);
        clients.push(client);
        const text = 'CEBO-A1-ronda-lenta';
        const call = client
          .callTool({ name: 'hebra_append_to_note', arguments: { id, text, operationId: 'op-a1' } })
          .then(
            (result) => ({ ok: true as const, value: JSON.parse(textOf(result as CallToolResult)) }),
            (error: unknown) => ({ ok: false as const, error: String(error) })
          );
        // Guardado: la petición ya solo espera la ronda, que no va a terminar.
        for (;;) {
          if ((await instance.port.noteRead(id))?.body.includes(text)) break;
          await new Promise((resolve) => setTimeout(resolve, 20));
        }
        const started = Date.now();
        const closing = handle.close();
        const outcome = await call;
        // La respuesta llega antes de que el drenado corte la conexión, sin esperar ronda.
        expect(Date.now() - started).toBeLessThan(drainTimeoutMs);
        expect(outcome).toMatchObject({ ok: true, value: { id, outcome: 'saved', appended: { tail: text } } });
        release();
        await closing;
        expect(stderrText()).toContain('"event":"serve_http.closed","drained":true');
      } finally {
        release();
      }
    });

    it('una petición que no termina a tiempo se corta al acabar el plazo', async () => {
      const handle = await startForShutdown(150);
      const ping = await halfSentPing(handle);
      const started = Date.now();
      await handle.close();
      expect(Date.now() - started).toBeGreaterThanOrEqual(140);
      expect(await ping.response).toHaveProperty('error');
      expect(stderrText()).toContain('"event":"serve_http.closed","drained":false');
    });
  });

  it('un segundo arranque no recupera ni revoca concesiones pendientes del escritor', async () => {
    const dataDir = tempDataDir();
    const secrets = new MemorySecretStore();
    const config = httpConfigFor('http://127.0.0.1', 0);
    const first = await startServeHttp({ dataDir, secrets, config, version: '0.0.0-test',
      authConfigured: () => true, loadAuth: async () => staticBearerAuth(TOKEN),
      instance: { checkIntervalMs: null, lock: { releaseOnExit: false } } });
    handles.push(first);
    const grants = await GrantSecrets.open(secrets, []);
    await grants.stage('aa'.repeat(32), 'bb'.repeat(32));
    let recoveries = 0;
    await expect(startServeHttp({ dataDir, secrets, config, version: '0.0.0-test',
      authConfigured: () => true,
      loadAuth: async () => {
        recoveries += 1;
        await GrantSecrets.recoverPending(secrets, [], grants, async () => { throw new Error('should not revoke'); });
        return staticBearerAuth(TOKEN);
      },
      instance: { checkIntervalMs: null, lock: { releaseOnExit: false, pid: 999_999, isAlive: () => true } }
    })).rejects.toBeInstanceOf(WriterRequiredError);
    expect(recoveries).toBe(0);
    expect(await secrets.get('hebra-mcp-oauth-pending')).toContain('bb'.repeat(32));
  });

  it('el lock global excluye otro daemon y la retirada maintenance borra solo su cuenta', async () => {
    const dataDir = tempDataDir();
    const registry = await AccountRegistry.open(dataDir);
    const grant = { active: true as const, credentialId: '20000000-0000-4000-8000-000000000001',
      clientId: 'hebra-mcp-claude', resource: 'http://127.0.0.1/mcp', scope: 'hebra:mcp',
      accountId: 'a'.repeat(64), pairedCredentialId: '10000000-0000-4000-8000-000000000001',
      syncVaultId: 'b'.repeat(32), opaqueDeviceId: 'c'.repeat(32), expiresAt: '2026-12-01T00:00:00.000Z' };
    const account = await registry.commitAccount({ sub: 'mikel', grant });
    const accountDir = accountDataDir(dataDir, account);
    await writePairedSecrets(openFileSecretStore(accountDir), {
      connection: { credentialId: grant.pairedCredentialId, readToken: 'read', writeToken: 'write',
        apiOrigin: 'https://app.lumbre.pro', connectedAt: new Date().toISOString() },
      recoveryCode: await encodeRecoveryCode({ relayOrigin: 'https://app.lumbre.pro', syncVaultId: grant.syncVaultId,
        keyEpoch: 1, vaultKey: randomBytes(32) }),
      device: { opaqueDeviceId: grant.opaqueDeviceId, lumbreDeviceId: '30000000-0000-4000-8000-000000000001' }
    });
    const provider = { attachRemotePairing() {}, attachOrganizations() {}, invalidateAccount: async () => 0 };
    const auth = { ...staticBearerAuth(TOKEN), accounts: registry, provider,
      lumbreOrigin: 'https://app.lumbre.pro' } as unknown as OAuthHttpAuth;
    const options = { dataDir, secrets: new MemorySecretStore(), multiuser: true,
      config: httpConfigFor('http://127.0.0.1', 0), version: '0.0.0-test', authConfigured: () => true,
      loadAuth: async () => auth,
      fetcher: async () => new Response(JSON.stringify({ ok: true }),
        { status: 200, headers: { 'content-type': 'application/json' } }) };
    const first = await startServeHttp(options);
    handles.push(first);
    await expect(startServeHttp(options)).rejects.toBeInstanceOf(WriterRequiredError);
    await expect(requestAccountRemoval(dataDir, account.id)).resolves.toBe(true);
    expect(registry.findById(account.id)).toMatchObject({ state: 'removed', removalPhase: 'data-erased' });
    expect(existsSync(accountDir)).toBe(false);
  });

  it('desconectar el cliente de control no suelta el lock hasta terminar la retirada', async () => {
    const dataDir = tempDataDir();
    const registry = await AccountRegistry.open(dataDir);
    const grant = { active: true as const, credentialId: '40000000-0000-4000-8000-000000000001',
      clientId: 'hebra-mcp-claude', resource: 'http://127.0.0.1/mcp', scope: 'hebra:mcp',
      accountId: 'd'.repeat(64), pairedCredentialId: '50000000-0000-4000-8000-000000000001',
      syncVaultId: 'e'.repeat(32), opaqueDeviceId: 'f'.repeat(32), expiresAt: '2026-12-01T00:00:00.000Z' };
    const account = await registry.commitAccount({ sub: 'david', grant });
    await writePairedSecrets(openFileSecretStore(accountDataDir(dataDir, account)), {
      connection: { credentialId: grant.pairedCredentialId, readToken: 'read', writeToken: 'write',
        apiOrigin: 'https://app.lumbre.pro', connectedAt: new Date().toISOString() },
      recoveryCode: await encodeRecoveryCode({ relayOrigin: 'https://app.lumbre.pro', syncVaultId: grant.syncVaultId,
        keyEpoch: 1, vaultKey: randomBytes(32) }),
      device: { opaqueDeviceId: grant.opaqueDeviceId, lumbreDeviceId: '60000000-0000-4000-8000-000000000001' }
    });
    let releaseRevoke!: () => void;
    const revokeGate = new Promise<void>((resolve) => { releaseRevoke = resolve; });
    let revokeStarted!: () => void;
    const revokeEntered = new Promise<void>((resolve) => { revokeStarted = resolve; });
    const auth = { ...staticBearerAuth(TOKEN), accounts: registry,
      provider: { attachRemotePairing() {}, attachOrganizations() {}, invalidateAccount: async () => 0 },
      lumbreOrigin: 'https://app.lumbre.pro' } as unknown as OAuthHttpAuth;
    const options = { dataDir, secrets: new MemorySecretStore(), multiuser: true,
      config: httpConfigFor('http://127.0.0.1', 0), version: '0.0.0-test', authConfigured: () => true,
      loadAuth: async () => auth,
      fetcher: async () => { revokeStarted(); await revokeGate;
        return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { 'content-type': 'application/json' } }); } };
    const first = await startServeHttp(options);
    handles.push(first);
    const socket = createConnection(join(accountControlDir(dataDir), 'accounts.sock'));
    await new Promise<void>((resolve, reject) => {
      socket.once('connect', () => { socket.write(`${JSON.stringify({ op: 'remove-account', id: account.id })}\n`); resolve(); });
      socket.once('error', reject);
    });
    await revokeEntered;
    socket.destroy();
    const closing = first.close();
    await expect(startServeHttp(options)).rejects.toBeInstanceOf(WriterRequiredError);
    let closed = false;
    void closing.then(() => { closed = true; });
    await Promise.resolve();
    expect(closed).toBe(false);
    releaseRevoke();
    await closing;
    const replacement = await startServeHttp(options);
    handles.push(replacement);
  });
});

describe('serve-http multiusuario: cableado de las piezas de D22', () => {
  const GRANT = { active: true as const, credentialId: '70000000-0000-4000-8000-000000000001',
    clientId: 'hebra-mcp-claude', resource: 'http://127.0.0.1/mcp', scope: 'hebra:mcp',
    accountId: 'a'.repeat(64), pairedCredentialId: '80000000-0000-4000-8000-000000000001',
    syncVaultId: 'b'.repeat(32), opaqueDeviceId: 'c'.repeat(32), expiresAt: '2026-12-01T00:00:00.000Z' };

  /** Una cuenta con sus secretos en disco y el arranque real de `serve-http` sobre ella. */
  async function startWithAccount(fetcher: (input: unknown) => Promise<Response>) {
    const dataDir = mkdtempSync(join(tmpdir(), 'hebra-serve-http-d22-'));
    dirs.push(dataDir);
    const registry = await AccountRegistry.open(dataDir);
    const account = await registry.commitAccount({ sub: 'mikel', grant: GRANT });
    mkdirSync(accountDataDir(dataDir, account), { recursive: true });
    await writePairedSecrets(openFileSecretStore(accountDataDir(dataDir, account)), {
      connection: { credentialId: GRANT.pairedCredentialId, readToken: 'read', writeToken: 'write',
        apiOrigin: 'https://app.lumbre.pro', connectedAt: new Date().toISOString() },
      recoveryCode: await encodeRecoveryCode({ relayOrigin: 'https://app.lumbre.pro', syncVaultId: GRANT.syncVaultId,
        keyEpoch: 1, vaultKey: randomBytes(32) }),
      device: { opaqueDeviceId: GRANT.opaqueDeviceId, lumbreDeviceId: '90000000-0000-4000-8000-000000000001' }
    });
    const hooks: { current?: RemotePairingOAuthHooks } = {};
    const provider = { attachRemotePairing(attached: RemotePairingOAuthHooks) { hooks.current = attached; },
      attachOrganizations() {}, invalidateAccount: async () => 0, invalidateFamiliesForRenewal: async () => 0, pairing: {} };
    const auth = { ...staticBearerAuth(TOKEN), accounts: registry, provider,
      lumbreOrigin: 'https://app.lumbre.pro' } as unknown as OAuthHttpAuth;
    const handle = await startServeHttp({ dataDir, secrets: new MemorySecretStore(), multiuser: true,
      config: httpConfigFor('http://127.0.0.1', 0), version: '0.0.0-test', authConfigured: () => true,
      loadAuth: async () => auth, fetcher: fetcher as never });
    handles.push(handle);
    return { dataDir, registry, account, handle, hooks };
  }

  it('un writer.lock de otro proceso vivo llega como lock_held por el AccountContexts de serve-http', async () => {
    vi.stubEnv('HEBRA_MCP_OPEN_WAIT_MS', '0');
    try {
      const { dataDir, account, handle } = await startWithAccount(async () => new Response('{}'));
      // Otro proceso vivo que no es este servidor ni su arranque: una orden por `compose exec`.
      writeFileSync(join(accountDataDir(dataDir, account), 'writer.lock'),
        JSON.stringify({ pid: process.ppid, nonce: 'otra-orden', startedAt: new Date().toISOString() }));
      await expect(handle.contexts!.acquire(account)).rejects.toMatchObject({
        name: ContextUnavailableError.name, reason: 'lock_held' });
      const classify = vi.mocked(classifyWriterLock);
      expect(classify).toHaveBeenCalledWith(accountDataDir(dataDir, account));
      expect(classify.mock.results.map((result) => result.value)).toContain('other-process');
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('a una persona con la credencial rechazada se le ofrece renovar desde el conector', async () => {
    const probes: string[] = [];
    const { account, hooks } = await startWithAccount(async (input) => {
      probes.push(String(input));
      return new Response('{}', { status: 401 });
    });
    const renewal = hooks.current!.renewal!;
    expect(renewal.ready()).toBe(true);
    await expect(renewal.credentialRejected(account)).resolves.toBe(true);
    expect(probes).toHaveLength(1);
  });
});
