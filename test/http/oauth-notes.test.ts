/**
 * Pedir una credencial de notas en `/token` (RFC 8693, D32, SPEC.md §12.12) y cómo muere, sobre el
 * OAuth público real con familias sembradas y el broker de Lumbre simulado. Qué deja leer cada
 * herramienta, en `test/access/notes-reach.test.ts`; con cuentas y espacios, en `multiuser-acceptance`.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { DCR_CLIENT_ID, loadOAuthHttpAuth } from '../../src/oauth';
import type { ActiveGrant } from '../../src/oauth/backchannel';
import { FRAGUA_DCR_CLIENT_ID } from '../../src/oauth/clients';
import { limitedScope, MAX_NOTES_PER_CREDENTIAL, noteScope, OAUTH_SCOPE } from '../../src/oauth/connection-scope';
import { FAILURE_POLICIES } from '../../src/oauth/failure-limit';
import { GrantSecrets } from '../../src/oauth/grants';
import { MAX_NOTE_CREDENTIALS_PER_FAMILY, NOTE_CREDENTIAL_TTL_MS } from '../../src/oauth/note-credentials';
import { TOKEN_EXCHANGE_GRANT } from '../../src/oauth/note-exchange';
import { revokeAllTokens } from '../../src/oauth/owner';
import type { HebraOAuthProvider } from '../../src/oauth/provider';
import { TokenStore, type IssuedTokens } from '../../src/oauth/token-store';
import { AccountRegistry } from '../../src/accounts';
import type { HttpConfig } from '../../src/http/config';
import { MemorySecretStore } from '../../src/secrets';
import { connectHttpClient, startTestHttpApp, textOf, type TestHttpApp } from '../fixtures/http-app';
import { buildTestContext, type TestContext } from '../fixtures/test-context';

const ACCESS_TOKEN = 'urn:ietf:params:oauth:token-type:access_token';
const BEARER = '56'.repeat(32);
const IDENTITY = { sub: 'persona-de-mentira', sid: 'sesion-de-mentira' };
const noteNumber = (index: number) => `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`;
const json = (value: object, status = 200) =>
  new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json' } });

let context: TestContext;
let app: TestHttpApp;
let provider: HebraOAuthProvider;
let personal: IssuedTokens;
let organization: IssuedTokens;
let full: IssuedTokens;
let grant: ActiveGrant;
/** El reloj del servidor, parado: solo lo mueve cada prueba. */
let clock: number;
let brokerUp: boolean;
let stderr: ReturnType<typeof vi.spyOn>;

async function broker(input: string | URL): Promise<Response> {
  if (!brokerUp) return json({ error: 'unavailable' }, 503);
  return json(String(input).endsWith('/revoke') ? { revoked: true } : grant);
}

/** Una cuenta con tres conexiones ya autorizadas: personal, de organización y entera. */
async function seededAuth(config: HttpConfig) {
  const { dataDir } = context;
  grant = { active: true, credentialId: noteNumber(1), clientId: DCR_CLIENT_ID, resource: config.resourceUrl,
    scope: OAUTH_SCOPE, accountId: '78'.repeat(32), pairedCredentialId: noteNumber(2), syncVaultId: 'ab'.repeat(16),
    opaqueDeviceId: 'cd'.repeat(16), expiresAt: new Date(Date.now() + 86_400_000).toISOString() };
  await (await AccountRegistry.open(dataDir)).commitAccount({ sub: IDENTITY.sub, grant });
  const secrets = new MemorySecretStore();
  const tokens = await TokenStore.open(dataDir);
  const grants = await GrantSecrets.open(secrets, []);
  const issue = (scope: string) => tokens.issueFamily({ clientId: DCR_CLIENT_ID, scope, resource: config.resourceUrl,
    grant, authorizedAt: Date.now(), identity: IDENTITY }, 0, (id, live) => grants.set(id, BEARER, live));
  personal = await issue(limitedScope({ kind: 'personal' }));
  organization = await issue(limitedScope({ kind: 'organization', orgId: 'a'.repeat(64) }));
  full = await issue(OAUTH_SCOPE);
  clock = Date.now();
  const auth = await loadOAuthHttpAuth(dataDir, config, secrets, { backchannelFetch: broker,
    env: { HEBRA_MCP_BACKCHANNEL_SECRET: '0123456789abcdef0123456789abcdef' }, now: () => clock });
  if (!auth) throw new Error('auth absent');
  provider = auth.provider;
  return auth;
}

beforeEach(async () => {
  stderr = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
  brokerUp = true;
  context = await buildTestContext();
  app = await startTestHttpApp(context.serverContext, seededAuth);
});
afterEach(async () => {
  await app.close();
  await context.close();
  vi.restoreAllMocks();
});

const post = (path: string, fields: Record<string, string>, query = '') => fetch(`${app.origin}${path}${query}`, {
  method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(fields) });

const request = (fields: Record<string, string> = {}): Record<string, string> => ({ grant_type: TOKEN_EXCHANGE_GRANT,
  client_id: DCR_CLIENT_ID, subject_token: personal.accessToken, subject_token_type: ACCESS_TOKEN,
  scope: noteScope([context.library.linkingNoteId]), ...fields });

/** Una credencial de notas recién pedida. */
async function derive(fields: Record<string, string> = {}): Promise<string> {
  const response = await post('/token', request(fields));
  expect(response.status).toBe(200);
  return (await response.json() as { access_token: string }).access_token;
}

async function errorOf(fields: Record<string, string>): Promise<string> {
  const response = await post('/token', request(fields));
  expect(response.status).toBe(400);
  return (await response.json() as { error: string }).error;
}

const logged = () => (stderr.mock.calls as unknown as [string][]).map(([line]) => String(line)).join('');

const isAlive = (token: string) => provider.verifyAccessToken(token).then(() => true, () => false);

describe('pedir una credencial de notas', () => {
  it('la da de una conexión limitada, con las notas pedidas, sin refresh y por poco tiempo', async () => {
    const own = [context.library.linkingNoteId, context.library.publicNoteId];
    const response = await post('/token', request({ scope: noteScope([...own, own[0]!]), resource: app.config.resourceUrl }));
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(await response.json()).toEqual({ access_token: expect.stringMatching(/^hmcp_nt_[\w-]{43}$/), token_type: 'Bearer',
      issued_token_type: ACCESS_TOKEN, expires_in: 15 * 60, scope: noteScope(own) });
    const org = await provider.verifyAccessToken(await derive({ subject_token: organization.accessToken }));
    expect(org.reach).toEqual({ kind: 'notes', within: { kind: 'organization', orgId: 'a'.repeat(64) }, noteIds: [own[0]] });
  });

  it('por HTTP lee la suya y rechaza otra, que la conexión de origen sí lee', async () => {
    const { linkingNoteId, publicNote2Id } = context.library;
    const read = async (token: string, id: string) => {
      const client = await connectHttpClient(app.origin, token);
      const result = await client.callTool({ name: 'hebra_read_note', arguments: { id } }) as CallToolResult;
      await client.close();
      return textOf(result);
    };
    const token = await derive();
    expect(await read(token, linkingNoteId)).toContain('desde la raíz');
    expect(await read(token, publicNote2Id)).toContain('not_found');
    expect(await read(personal.accessToken, publicNote2Id)).toContain('Texto normal');
  });

  it('hace una sola llamada por petición; la conexión de origen, las que quiera', async () => {
    const send = async (token: string, calls: number) => {
      const messages = Array.from({ length: calls }, (_, id) => ({ jsonrpc: '2.0', id, method: 'tools/call',
        params: { name: 'hebra_read_note', arguments: { id: context.library.linkingNoteId } } }));
      const response = await fetch(`${app.origin}/mcp`, { method: 'POST', body: JSON.stringify(messages), headers: {
        authorization: `Bearer ${token}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream' } });
      return { status: response.status, text: await response.text() };
    };
    const token = await derive();
    const refused = await send(token, 2);
    expect(refused.status).toBe(400);
    expect(JSON.parse(refused.text)).toMatchObject({ error: { code: -32600, message: expect.stringContaining('una sola llamada') } });
    for (const [who, calls] of [[token, 1], [personal.accessToken, 2]] as const) {
      const accepted = await send(who, calls);
      expect(accepted.status).toBe(200);
      expect(accepted.text.split('desde la raíz').length - 1).toBe(calls);
    }
  });

  it('no sale de otra credencial de notas, de una conexión entera, de un refresh ni de otro cliente', async () => {
    const derived = await derive();
    for (const token of [derived, full.accessToken, personal.refreshToken, 'inventado']) {
      expect(await errorOf({ subject_token: token })).toBe('invalid_request');
    }
    expect(await errorOf({ client_id: FRAGUA_DCR_CLIENT_ID })).toBe('invalid_request');
  });

  it('una credencial de notas tampoco vale como refresh', async () => {
    const response = await post('/token', { grant_type: 'refresh_token', client_id: DCR_CLIENT_ID, refresh_token: await derive() });
    expect(await response.json()).toMatchObject({ error: 'invalid_grant' });
  });

  it('el scope son notas y nada más, con un tope', async () => {
    const many = Array.from({ length: MAX_NOTES_PER_CREDENTIAL + 1 }, (_, index) => noteNumber(index));
    await derive({ scope: noteScope(many.slice(1)) });
    const own = noteScope([many[0]!]);
    for (const scope of ['', noteScope(many), OAUTH_SCOPE, 'hebra:read:personal', `${own} hebra:read:personal`,
      'hebra:read:note:', 'hebra:read:note:*', own.replace('-4', '-Z'), own.replace('read', 'edit')]) {
      expect(await errorOf({ scope }), scope.slice(0, 80)).toBe('invalid_scope');
    }
  });

  it('rechaza otro servidor, otro tipo de token y campos que no atiende', async () => {
    expect(await errorOf({ resource: 'https://otro.example/mcp' })).toBe('invalid_target');
    const refused: Array<Record<string, string>> = [{ subject_token_type: 'urn:ietf:params:oauth:token-type:refresh_token' },
      { audience: 'otro' }, { actor_token: 'x' }, { requested_token_type: 'urn:ietf:params:oauth:token-type:jwt' }];
    for (const fields of refused) {
      expect(await errorOf(fields)).toBe('invalid_request');
    }
  });

  it.each<[string, string, () => void]>([
    ['sin Lumbre', 'unavailable', () => { brokerUp = false; }],
    ['con un fallo propio', 'error', () => {
      vi.spyOn(provider, 'verifyAccessToken').mockRejectedValue(new Error('detalle interno'));
    }]
  ])('%s responde 503 y el log dice de quién es, sin el mensaje', async (_, result, breakIt) => {
    breakIt();
    const response = await post('/token', request());
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ error: 'temporarily_unavailable' });
    expect(logged()).toContain(`{"event":"oauth.token","grant":"token_exchange","result":"${result}"}`);
    expect(logged()).not.toContain('detalle interno');
  });

  it('con el cupo de fallos de la dirección agotado, la petición correcta pasa', async () => {
    for (let index = 0; index < FAILURE_POLICIES['/token'].limit; index += 1) await errorOf({ subject_token: 'inventado' });
    const refused: Array<Record<string, string>> = [{ subject_token: 'inventado' }, { client_id: FRAGUA_DCR_CLIENT_ID }];
    for (const wrong of refused) {
      const response = await post('/token', request(wrong));
      expect([response.status, await response.json()]).toEqual([429, expect.objectContaining({ error: 'too_many_requests' })]);
    }
    await derive();
  });

  it('se anuncia en los metadatos', async () => {
    const metadata = await (await fetch(`${app.origin}/.well-known/oauth-authorization-server`)).json();
    expect(metadata).toMatchObject({ grant_types_supported: ['authorization_code', 'refresh_token', TOKEN_EXCHANGE_GRANT] });
  });
});

describe('cómo muere', () => {
  it('caduca sola, con la conexión de origen todavía viva', async () => {
    const token = await derive();
    clock += NOTE_CREDENTIAL_TTL_MS - 1;
    expect(await isAlive(token)).toBe(true);
    clock += 1;
    expect(await isAlive(token)).toBe(false);
    expect(await isAlive(personal.accessToken)).toBe(true);
  });

  it('retirarla corta esa y ninguna otra', async () => {
    const [retired, other] = [await derive(), await derive()];
    await post('/revoke', { client_id: FRAGUA_DCR_CLIENT_ID, token: retired });
    expect(await isAlive(retired)).toBe(true);
    expect((await post('/revoke', { client_id: DCR_CLIENT_ID, token: retired })).status).toBe(200);
    expect(await Promise.all([retired, other, personal.accessToken].map(isAlive))).toEqual([false, true, true]);
  });

  it.each<[string, () => Promise<unknown>]>([
    ['revocar la conexión de origen', () => post('/revoke', { client_id: DCR_CLIENT_ID, token: personal.refreshToken })],
    ['cerrar la sesión de la persona', () => provider.revokeByLogout({ sub: IDENTITY.sub }, 0, 0)],
    ['revocar todo', () => revokeAllTokens(context.dataDir, Date.now() + 1000)]
  ])('muere al %s', async (_, end) => {
    const token = await derive();
    expect(await isAlive(token)).toBe(true);
    await end();
    expect(await isAlive(token)).toBe(false);
  });

  it('en el tope de vivas de una conexión se rechaza la siguiente, sin retirar ninguna ni gastar cupo de fallos', async () => {
    const issued = [await derive()];
    clock += 60_000;
    while (issued.length < MAX_NOTE_CREDENTIALS_PER_FAMILY) issued.push(await derive());
    for (let index = 0; index <= FAILURE_POLICIES['/token'].limit; index += 1) {
      const refused = await post('/token', request());
      expect([refused.status, refused.headers.get('retry-after')]).toEqual([429, String(14 * 60)]);
      expect(await refused.json()).toEqual({ error: 'too_many_note_credentials', error_description: expect.stringContaining('32') });
    }
    expect(await Promise.all(issued.map(isAlive))).toEqual(issued.map(() => true));
    // Es por conexión, y retirar una o que caduque la primera deja pedir otra.
    await derive({ subject_token: organization.accessToken });
    await post('/revoke', { client_id: DCR_CLIENT_ID, token: issued[1]! });
    await derive();
    clock += NOTE_CREDENTIAL_TTL_MS - 60_000;
    await derive();
  });
});

describe('secretos', () => {
  it('ni las credenciales ni las notas pasan por los logs', async () => {
    const token = await derive();
    await errorOf({ subject_token: full.accessToken });
    await post('/revoke', { client_id: DCR_CLIENT_ID, token });
    expect(logged()).toContain('"grant":"token_exchange"');
    for (const secret of [token, personal.accessToken, full.accessToken, context.library.linkingNoteId]) {
      expect(logged()).not.toContain(secret);
    }
  });

  it('por la URL no se atiende', async () => {
    const query = `?${new URLSearchParams(request())}`;
    expect((await post('/token', {}, query)).status).toBe(400);
    expect((await post('/token', { grant_type: TOKEN_EXCHANGE_GRANT }, query)).status).toBe(400);
  });
});
