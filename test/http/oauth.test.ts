/** Consentimiento Lumbre sobre el OAuth público real, con broker cerrado simulado. */
import { createHash, randomBytes } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import type { OAuthClientProvider } from '@modelcontextprotocol/sdk/client/auth.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type { OAuthClientInformationMixed, OAuthClientMetadata, OAuthTokens } from '@modelcontextprotocol/sdk/shared/auth.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { encodeRecoveryCode } from '../../src/hebra';
import { CLAUDE_CALLBACK, DCR_CLIENT_ID, loadOAuthHttpAuth, OAUTH_TOKENS_FILE, revokeAllTokens } from '../../src/oauth';
import { INTROSPECTION_CACHE_MS, type HebraOAuthProvider } from '../../src/oauth/provider';
import { CLAUDE_CODE_CIMD_CLIENT_ID, CODEX_CIMD_CLIENT_ID, LECHAT_CALLBACK, LECHAT_CLIENT_NAME, LECHAT_DCR_CLIENT_ID, VIBE_CLIENT_NAME, VIBE_DCR_CLIENT_ID } from '../../src/oauth/clients';
import { BackchannelError, LumbreBackchannel } from '../../src/oauth/backchannel';
import { HttpConfigError } from '../../src/http/config';
import { ACCESS_TOKEN_TTL_MS, REFRESH_REUSE_GRACE_MS } from '../../src/oauth/token-store';
import { MemorySecretStore, writePairedSecrets } from '../../src/secrets';
import { buildTestContext, type TestContext } from '../fixtures/test-context';
import { startTestHttpApp, textOf, type TestHttpApp } from '../fixtures/http-app';
import { TOOL_NAMES } from '../fixtures/tool-names';

const SECRET = '0123456789abcdef0123456789abcdef';
const PAIR_ID = '11111111-1111-4111-8111-111111111111';
const GRANT_ID = '22222222-2222-4222-8222-222222222222';
const VAULT = 'ab'.repeat(16);
const DEVICE = 'cd'.repeat(16);
const OTHER_DEVICE = 'ef'.repeat(16);
const ACCOUNT = '34'.repeat(32);
const UPSTREAM = '56'.repeat(32);
const CIMD_CLIENT_ID = 'https://claude.ai/oauth/mcp-oauth-client-metadata';

let context: TestContext;
let app: TestHttpApp;
let provider: HebraOAuthProvider;
let store: MemorySecretStore;
let requestId: string;
let transactionId: string;
let clientId: string;
let resource: string;
let approved: boolean;
let deviceActive: boolean;
let available: boolean;
let requestCount: number;
let requestClientName: string | undefined;
let exchangeCount: number;
let introspectCount: number;
let introspectionResponse: (() => Promise<Response>) | null;
let renewCount: number;
let renewResponse: (() => Promise<Response>) | null;
/** Origen de la URL de consentimiento que devuelve el broker en `/requests`. */
let authorizationOrigin: string;
let grantExpiresAt: string;
let brokerDevice: string;
let brokerVault: string;
let brokerPair: string;
let clockOffset: number;
let cimdFetch: ReturnType<typeof vi.fn>;
let stderrSpy: ReturnType<typeof vi.spyOn>;
const clients: Client[] = [];

const response = (value: object, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json' } });

function deferred<T>(): { promise: Promise<T>; resolve(value: T): void } {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((complete) => { resolve = complete; });
  return { promise, resolve };
}

/** Verifica que el cliente envía exclusivamente el backchannel autorizado. */
async function broker(input: string | URL, init?: RequestInit): Promise<Response> {
  expect(String(input).startsWith('https://app.lumbre.pro/api/integrations/hebra-mcp/')).toBe(true);
  expect(init?.headers).toMatchObject({ authorization: `Bearer ${SECRET}` });
  expect(init?.redirect).toBe('manual');
  if (!available) throw new Error('offline');
  const body = JSON.parse(String(init?.body)) as Record<string, string>;
  const path = new URL(String(input)).pathname.split('/').at(-1);
  if (path === 'requests') {
    requestCount += 1;
    requestClientName = body.clientName;
    expect(body.opaqueDeviceId).toBe(DEVICE);
    expect(body.pairedCredentialId).toBe(PAIR_ID);
    expect(body.syncVaultId).toBe(VAULT);
    requestId = crypto.randomUUID();
    transactionId = body.transactionId!;
    clientId = body.clientId!;
    resource = body.resource!;
    return response({ requestId, authorizationUrl: `${authorizationOrigin}/integrations/hebra-mcp?request=${requestId}`,
      expiresAt: new Date(Date.now() + 600_000).toISOString() });
  }
  if (path === 'exchange') {
    exchangeCount += 1;
    if (!approved || !deviceActive || body.requestId !== requestId || body.transactionId !== transactionId) return response({ error: 'invalid_grant' }, 400);
    return response({ credentialId: GRANT_ID, accessToken: UPSTREAM, tokenType: 'Bearer', clientId, resource, scope: 'hebra:mcp',
      accountId: ACCOUNT, pairedCredentialId: brokerPair, syncVaultId: brokerVault, opaqueDeviceId: brokerDevice, expiresAt: grantExpiresAt });
  }
  if (path === 'introspect') {
    introspectCount += 1;
    if (introspectionResponse) return introspectionResponse();
    if (!deviceActive || body.accessToken !== UPSTREAM) return response({ active: false });
    return response({ active: true, credentialId: GRANT_ID, clientId, resource, scope: 'hebra:mcp', accountId: ACCOUNT,
      pairedCredentialId: brokerPair, syncVaultId: brokerVault, opaqueDeviceId: brokerDevice, expiresAt: grantExpiresAt });
  }
  if (path === 'renew') {
    renewCount += 1;
    expect(Object.keys(body)).toEqual(['accessToken']);
    if (renewResponse) return renewResponse();
    if (!deviceActive || body.accessToken !== UPSTREAM) return response({ active: false });
    // Como Lumbre: 30 días desde la renovación, y la introspección siguiente ya da esta fecha.
    grantExpiresAt = new Date(Date.now() + clockOffset + 30 * 86400_000).toISOString();
    return response({ active: true, expiresAt: grantExpiresAt });
  }
  if (path === 'revoke') { approved = false; return response({ revoked: true }); }
  throw new Error('unexpected route');
}

beforeEach(async () => {
  stderrSpy = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
  cimdFetch = vi.fn(async (input: string | URL) => new Response(JSON.stringify({
    client_id: String(input), client_name: String(input) === CODEX_CIMD_CLIENT_ID ? 'Codex' : 'Claude',
    redirect_uris: [CODEX_CIMD_CLIENT_ID, CLAUDE_CODE_CIMD_CLIENT_ID].includes(String(input))
      ? ['http://127.0.0.1/callback', 'http://localhost/callback'] : [CLAUDE_CALLBACK],
    token_endpoint_auth_method: 'none', grant_types: ['authorization_code', 'refresh_token'],
    response_types: ['code']
  }), { status: [CIMD_CLIENT_ID, CODEX_CIMD_CLIENT_ID, CLAUDE_CODE_CIMD_CLIENT_ID].includes(String(input)) ? 200 : 404, headers: { 'content-type': 'application/json' } }));
  context = await buildTestContext();
  store = new MemorySecretStore();
  await writePairedSecrets(store, {
    connection: { credentialId: PAIR_ID, readToken: 'read', writeToken: 'write', apiOrigin: 'https://app.lumbre.pro', connectedAt: new Date().toISOString() },
    recoveryCode: await encodeRecoveryCode({ relayOrigin: 'https://app.lumbre.pro', syncVaultId: VAULT, keyEpoch: 1, vaultKey: randomBytes(32) }),
    device: { opaqueDeviceId: DEVICE, lumbreDeviceId: '33333333-3333-4333-8333-333333333333' }
  });
  approved = false; deviceActive = true; available = true; requestCount = 0; exchangeCount = 0; introspectCount = 0;
  introspectionResponse = null;
  renewCount = 0; renewResponse = null; authorizationOrigin = 'https://app.lumbre.pro';
  clockOffset = 0;
  brokerPair = PAIR_ID; brokerVault = VAULT; brokerDevice = DEVICE;
  grantExpiresAt = new Date(Date.now() + 30 * 86400_000).toISOString();
  app = await startTestHttpApp(context.serverContext, async (config) => {
    const auth = await loadOAuthHttpAuth(context.dataDir, config, store,
      { backchannelFetch: broker, fetch: cimdFetch as never, now: () => Date.now() + clockOffset,
        env: { HEBRA_MCP_BACKCHANNEL_SECRET: SECRET } });
    if (!auth) throw new Error('auth absent');
    provider = auth.provider;
    return auth;
  });
});

afterEach(async () => {
  for (const client of clients.splice(0)) await client.close();
  await app?.close(); await context?.close(); vi.restoreAllMocks();
});

/** Proveedor cliente en memoria: el SDK maneja DCR/CIMD, state, PKCE y refresh. */
class MemoryOAuthClient implements OAuthClientProvider {
  info: OAuthClientInformationMixed | undefined;
  saved: OAuthTokens | undefined;
  verifier = '';
  authorizationUrl: URL | undefined;
  constructor(readonly clientMetadataUrl?: string, readonly redirectUrl = CLAUDE_CALLBACK, readonly clientName?: string) {}
  get clientMetadata(): OAuthClientMetadata {
    return { client_name: this.clientName ?? (this.redirectUrl === CLAUDE_CALLBACK ? 'Claude' : 'Codex'), redirect_uris: [this.redirectUrl], token_endpoint_auth_method: 'none',
      grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'] };
  }
  state(): string { return 'estado-de-prueba'; }
  clientInformation() { return this.info; }
  saveClientInformation(info: OAuthClientInformationMixed): void { this.info = info; }
  tokens() { return this.saved; }
  saveTokens(tokens: OAuthTokens): void { this.saved = tokens; }
  redirectToAuthorization(url: URL): void { this.authorizationUrl = url; }
  saveCodeVerifier(verifier: string): void { this.verifier = verifier; }
  codeVerifier(): string { return this.verifier; }
}

/** Flujo completo con el cliente SDK, hasta una herramienta MCP sobre SQLite local. */
async function sdkFlow(auth: MemoryOAuthClient): Promise<Client> {
  const mcpUrl = new URL(`${app.origin}/mcp`);
  const first = new StreamableHTTPClientTransport(mcpUrl, { authProvider: auth });
  const initial = new Client({ name: 'claude-de-prueba', version: '0.0.0' });
  await expect(initial.connect(first)).rejects.toThrow();
  expect(auth.authorizationUrl).toBeDefined();
  const navigation = await fetch(auth.authorizationUrl!, { redirect: 'manual' });
  expect(navigation.status).toBe(302);
  expect(navigation.headers.get('location')).toBe(`https://app.lumbre.pro/integrations/hebra-mcp?request=${requestId}`);
  approved = true;
  const returned = await callback('approved');
  expect(returned.status).toBe(302);
  const code = new URL(returned.headers.get('location')!).searchParams.get('code')!;
  await first.finishAuth(code);
  expect(auth.saved?.access_token).toMatch(/^hmcp_at_/);
  const client = new Client({ name: 'claude-de-prueba', version: '0.0.0' });
  await client.connect(new StreamableHTTPClientTransport(mcpUrl, { authProvider: auth }));
  clients.push(client);
  return client;
}

function pkce(): { verifier: string; challenge: string } {
  const verifier = randomBytes(32).toString('base64url');
  return { verifier, challenge: createHash('sha256').update(verifier).digest('base64url') };
}

async function authorize(challenge: string, ip?: string, oauthClientId = DCR_CLIENT_ID, redirectUri = CLAUDE_CALLBACK): Promise<Response> {
  const url = new URL(`${app.origin}/authorize`);
  for (const [key, value] of Object.entries({ response_type: 'code', client_id: oauthClientId, redirect_uri: redirectUri,
    code_challenge_method: 'S256', code_challenge: challenge, scope: 'hebra:mcp', resource: app.config.resourceUrl,
    state: 'estado' })) url.searchParams.set(key, value);
  return fetch(url, { redirect: 'manual', ...(ip ? { headers: { 'x-forwarded-for': ip } } : {}) });
}

function callback(decision: string, id = requestId): Promise<Response> {
  return fetch(`${app.origin}/oauth/lumbre/callback?request=${id}&decision=${decision}`, { redirect: 'manual' });
}

async function token(body: Record<string, string>): Promise<Response> {
  return fetch(`${app.origin}/token`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: DCR_CLIENT_ID, ...body }) });
}

function mcpCall(accessToken: string): Promise<Response> {
  return fetch(`${app.origin}/mcp`, { method: 'POST', headers: {
    authorization: `Bearer ${accessToken}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }) });
}

async function approvedCode(): Promise<{ code: string; verifier: string }> {
  const { verifier, challenge } = pkce();
  const start = await authorize(challenge);
  expect(start.status).toBe(302);
  expect(start.headers.get('location')).toBe(`https://app.lumbre.pro/integrations/hebra-mcp?request=${requestId}`);
  approved = true;
  const end = await callback('approved');
  expect(end.status).toBe(302);
  const target = new URL(end.headers.get('location')!);
  expect(`${target.origin}${target.pathname}`).toBe(CLAUDE_CALLBACK);
  expect(target.searchParams.get('state')).toBe('estado');
  expect(target.searchParams.get('iss')).toBe(app.origin);
  return { code: target.searchParams.get('code')!, verifier };
}

async function issuedTokens(): Promise<{ access_token: string; refresh_token: string }> {
  const { code, verifier } = await approvedCode();
  const result = await token({ grant_type: 'authorization_code', code, code_verifier: verifier,
    redirect_uri: CLAUDE_CALLBACK, resource: app.config.resourceUrl });
  expect(result.status).toBe(200);
  return await result.json() as { access_token: string; refresh_token: string };
}

describe('consentimiento y vínculo exacto', () => {
  it('metadata PRM/AS conserva issuer, resource, PKCE, CIMD y DCR', async () => {
    for (const path of ['/.well-known/oauth-protected-resource', '/.well-known/oauth-protected-resource/mcp']) {
      expect(await (await fetch(`${app.origin}${path}`)).json()).toMatchObject({
        resource: app.config.resourceUrl, authorization_servers: [app.origin], scopes_supported: ['hebra:mcp']
      });
    }
    expect(await (await fetch(`${app.origin}/.well-known/oauth-authorization-server`)).json()).toMatchObject({
      issuer: app.origin, authorization_endpoint: `${app.origin}/authorize`,
      registration_endpoint: `${app.origin}/register`, code_challenge_methods_supported: ['S256'],
      token_endpoint_auth_methods_supported: ['none'], client_id_metadata_document_supported: true
    });
  });

  it('cliente SDK por DCR completa OAuth y accede a una herramienta', async () => {
    const auth = new MemoryOAuthClient();
    const client = await sdkFlow(auth);
    expect(auth.info?.client_id).toBe(DCR_CLIENT_ID);
    const result = await client.callTool({ name: 'hebra_status', arguments: {} }) as CallToolResult;
    expect(JSON.parse(textOf(result))).toMatchObject({ linked: false });
  });

  it('cliente SDK por CIMD descarga documento admitido y lista herramientas', async () => {
    const auth = new MemoryOAuthClient(CIMD_CLIENT_ID);
    const client = await sdkFlow(auth);
    expect(auth.info?.client_id).toBe(CIMD_CLIENT_ID);
    expect(cimdFetch).toHaveBeenCalledWith(CIMD_CLIENT_ID, expect.objectContaining({ redirect: 'manual' }));
    expect((await client.listTools()).tools).toHaveLength(TOOL_NAMES.length);
  });

  it.each(['http://127.0.0.1:54321/callback', 'http://localhost:54322/callback'])('Codex CIMD completa consentimiento, PKCE y herramientas con %s', async (redirect) => {
    const auth = new MemoryOAuthClient(CODEX_CIMD_CLIENT_ID, redirect);
    const client = await sdkFlow(auth);
    expect(auth.info?.client_id).toBe(CODEX_CIMD_CLIENT_ID);
    expect(cimdFetch).toHaveBeenCalledWith(CODEX_CIMD_CLIENT_ID, expect.objectContaining({ redirect: 'manual' }));
    expect(requestCount).toBe(1);
    expect((await client.listTools()).tools).toHaveLength(TOOL_NAMES.length);
    await expect(provider.verifyAccessToken(auth.saved!.access_token)).resolves.toMatchObject({ clientId: CODEX_CIMD_CLIENT_ID });
  });

  it.each(['http://127.0.0.1:54321/callback', 'http://localhost:54322/callback'])('Claude Code CIMD oficial completa consentimiento, PKCE y herramientas con %s', async (redirect) => {
    const auth = new MemoryOAuthClient(CLAUDE_CODE_CIMD_CLIENT_ID, redirect, 'Claude Code');
    const client = await sdkFlow(auth);
    expect(auth.info?.client_id).toBe(CLAUDE_CODE_CIMD_CLIENT_ID);
    expect(cimdFetch).toHaveBeenCalledWith(CLAUDE_CODE_CIMD_CLIENT_ID, expect.objectContaining({ redirect: 'manual' }));
    expect(requestCount).toBe(1);
    expect(requestClientName).toBe('Claude Code');
    expect((await client.listTools()).tools).toHaveLength(TOOL_NAMES.length);
    await expect(provider.verifyAccessToken(auth.saved!.access_token)).resolves.toMatchObject({ clientId: CLAUDE_CODE_CIMD_CLIENT_ID });
  });

  it('Claude Code rechaza callbacks ajenos y el canje con otra URI o puerto', async () => {
    for (const redirect of ['http://evil.example:54321/callback', 'http://127.0.0.1:54321/callback?x=1',
      'http://user@127.0.0.1:54321/callback', 'http://127.0.0.1:54321/callback#f', CLAUDE_CALLBACK]) {
      const rejected = await authorize(pkce().challenge, undefined, CLAUDE_CODE_CIMD_CLIENT_ID, redirect);
      expect(rejected.status).toBe(400);
      expect(rejected.headers.get('location')).toBeNull();
    }
    expect(requestCount).toBe(0);
    const { verifier, challenge } = pkce();
    const redirect = 'http://127.0.0.1:54321/callback';
    expect((await authorize(challenge, undefined, CLAUDE_CODE_CIMD_CLIENT_ID, redirect)).status).toBe(302);
    approved = true;
    const returned = await callback('approved');
    const code = new URL(returned.headers.get('location')!).searchParams.get('code')!;
    const body = { client_id: CLAUDE_CODE_CIMD_CLIENT_ID, grant_type: 'authorization_code', code, code_verifier: verifier };
    for (const changed of ['http://127.0.0.1:54322/callback', 'http://localhost:54321/callback']) {
      expect((await token({ ...body, redirect_uri: changed })).status).toBe(400);
    }
  });

  it('Codex DCR conserva su host registrado y recibe una concesión válida', async () => {
    const auth = new MemoryOAuthClient(undefined, 'http://127.0.0.1:54321/callback');
    await sdkFlow(auth);
    expect(auth.info?.client_id).toBe('hebra-mcp-codex-127');
    expect((await authorize(pkce().challenge, undefined, auth.info!.client_id, 'http://localhost:54321/callback')).status).toBe(400);
    expect(requestCount).toBe(1);
    await expect(provider.verifyAccessToken(auth.saved!.access_token)).resolves.toMatchObject({ clientId: auth.info!.client_id });
  });

  it('Mistral Vibe DCR se reduce al cliente fijo y completa consentimiento, PKCE y herramientas', async () => {
    const auth = new MemoryOAuthClient(undefined, 'http://127.0.0.1:47823/callback', VIBE_CLIENT_NAME);
    const client = await sdkFlow(auth);
    expect(auth.info).toMatchObject({ client_id: VIBE_DCR_CLIENT_ID, client_name: VIBE_CLIENT_NAME,
      redirect_uris: ['http://127.0.0.1/callback'], token_endpoint_auth_method: 'none' });
    expect(requestCount).toBe(1);
    const result = await client.callTool({ name: 'hebra_status', arguments: {} }) as CallToolResult;
    expect(JSON.parse(textOf(result))).toMatchObject({ linked: false });
    await expect(provider.verifyAccessToken(auth.saved!.access_token)).resolves.toMatchObject({ clientId: VIBE_DCR_CLIENT_ID });
    // Vibe nunca usa localhost: su cliente fijo no admite ese host.
    expect((await authorize(pkce().challenge, undefined, VIBE_DCR_CLIENT_ID, 'http://localhost:54321/callback')).status).toBe(400);
  });

  it('Le Chat DCR se reduce al cliente fijo y completa consentimiento, PKCE y herramientas', async () => {
    const auth = new MemoryOAuthClient(undefined, LECHAT_CALLBACK, LECHAT_CLIENT_NAME);
    const client = await sdkFlow(auth);
    expect(auth.info).toMatchObject({ client_id: LECHAT_DCR_CLIENT_ID, client_name: 'Le Chat',
      redirect_uris: [LECHAT_CALLBACK], token_endpoint_auth_method: 'none' });
    expect(auth.info).not.toHaveProperty('application_type', 'native');
    expect(requestCount).toBe(1);
    expect(requestClientName).toBe('Le Chat');
    const result = await client.callTool({ name: 'hebra_status', arguments: {} }) as CallToolResult;
    expect(JSON.parse(textOf(result))).toMatchObject({ linked: false });
    await expect(provider.verifyAccessToken(auth.saved!.access_token)).resolves.toMatchObject({ clientId: LECHAT_DCR_CLIENT_ID });
    expect((await authorize(pkce().challenge, undefined, LECHAT_DCR_CLIENT_ID, 'https://evil.example/callback')).status).toBe(400);
  });

  it.each([
    'http://evil.example:54321/callback', 'http://127.0.0.2:54321/callback', 'http://[::1]:54321/callback',
    'http://user@127.0.0.1:54321/callback', 'http://127.0.0.1:54321/callback#fragment',
    'http://127.0.0.1:54321/callback?extra=1', 'http://127.1:54321/callback',
    'http://127.0.0.1:54321/else/../callback', 'https://localhost:54321/callback',
    'http://localhost:54321/callback\n', 'http://localhost:54321/callback\r'
  ])('Codex rechaza callback ajeno sin consentimiento ni redirección: %s', async (redirect) => {
    const result = await authorize(pkce().challenge, undefined, CODEX_CIMD_CLIENT_ID, redirect);
    expect(result.status).toBe(400);
    expect(result.headers.get('location')).toBeNull();
    expect(requestCount).toBe(0);
  });

  it.each(['GET', 'POST'])('callback raw inadmisible se corta antes de errores PKCE/state del SDK por %s', async (method) => {
    const params = new URLSearchParams({ client_id: CODEX_CIMD_CLIENT_ID,
      redirect_uri: 'http://user@localhost:54321/callback#fragment', code_challenge_method: 'plain',
      scope: 'otro', state: 'x'.repeat(1025) });
    const url = `${app.origin}/authorize${method === 'GET' ? `?${params}` : ''}`;
    const result = await fetch(url, { method, redirect: 'manual', ...(method === 'POST'
      ? { headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: params } : {}) });
    expect(result.status).toBe(400);
    expect(result.headers.get('location')).toBeNull();
    expect(requestCount).toBe(0);
    expect(cimdFetch).not.toHaveBeenCalled();
  });

  it.each(['http://127.0.0.1:54322/callback', 'http://localhost:54321/callback'])('Codex no canjea un código ligado a otro redirect: %s', async (changed) => {
    const { verifier, challenge } = pkce();
    const redirect = 'http://127.0.0.1:54321/callback';
    expect((await authorize(challenge, undefined, CODEX_CIMD_CLIENT_ID, redirect)).status).toBe(302);
    expect((await callback('approved')).status).toBe(400); // Sin consentimiento no hay código.
    expect(exchangeCount).toBe(1);
    expect((await authorize(challenge, undefined, CODEX_CIMD_CLIENT_ID, redirect)).status).toBe(302);
    approved = true;
    const returned = await callback('approved');
    expect(returned.status).toBe(302);
    const target = new URL(returned.headers.get('location')!);
    expect(`${target.origin}${target.pathname}`).toBe(redirect);
    const code = target.searchParams.get('code')!;
    const body = { client_id: CODEX_CIMD_CLIENT_ID, grant_type: 'authorization_code', code, code_verifier: verifier };
    expect((await token({ ...body, redirect_uri: changed })).status).toBe(400);
    expect((await token({ ...body, redirect_uri: redirect })).status).toBe(400); // Un uso, también tras fallo.
  });

  it.each([DCR_CLIENT_ID, CODEX_CIMD_CLIENT_ID])('canje de %s exige redirect_uri explícita y conserva código de un uso', async (oauthClientId) => {
    const redirect = oauthClientId === DCR_CLIENT_ID ? CLAUDE_CALLBACK : 'http://127.0.0.1:54321/callback';
    const { verifier, challenge } = pkce();
    expect((await authorize(challenge, undefined, oauthClientId, redirect)).status).toBe(302);
    approved = true;
    const returned = await callback('approved');
    expect(returned.status).toBe(302);
    const code = new URL(returned.headers.get('location')!).searchParams.get('code')!;
    const body = { client_id: oauthClientId, grant_type: 'authorization_code', code, code_verifier: verifier };
    expect((await token(body)).status).toBe(400);
    expect((await token({ ...body, redirect_uri: redirect })).status).toBe(400);
  });

  it('un cliente, callback o metadata CIMD ajenos no inicia solicitud; logs sin secretos', async () => {
    const challenge = pkce().challenge;
    const evil = new URL(`${app.origin}/authorize`);
    for (const [key, value] of Object.entries({ response_type: 'code', client_id: DCR_CLIENT_ID,
      redirect_uri: 'https://evil.example/callback', code_challenge_method: 'S256', code_challenge: challenge,
      resource: app.config.resourceUrl })) evil.searchParams.set(key, value);
    expect((await fetch(evil, { redirect: 'manual' })).status).toBe(400);
    for (const candidate of ['https://evil.example/client.json', 'https://claude.ai/', 'otro-cliente']) {
      expect((await authorize(challenge, undefined, candidate)).status).toBe(400);
    }
    cimdFetch.mockImplementation(async () => response({ client_id: CIMD_CLIENT_ID,
      redirect_uris: ['https://claude.ai/otro'], token_endpoint_auth_method: 'none' }));
    expect((await authorize(challenge, undefined, CIMD_CLIENT_ID)).status).toBe(400);
    const auth = new MemoryOAuthClient();
    await sdkFlow(auth);
    const logged = (stderrSpy.mock.calls as unknown as [string][]).map(([line]) => String(line)).join('');
    for (const secret of [SECRET, UPSTREAM, transactionId, auth.saved!.access_token, auth.saved!.refresh_token!,
      'estado-de-prueba']) expect(logged).not.toContain(secret);
  });

  it('conecta con PKCE, código de un uso y bearer guardado fuera de metadata', async () => {
    const { code, verifier } = await approvedCode();
    const first = await token({ grant_type: 'authorization_code', code, code_verifier: verifier, redirect_uri: CLAUDE_CALLBACK });
    expect(first.status).toBe(200);
    expect((await token({ grant_type: 'authorization_code', code, code_verifier: verifier, redirect_uri: CLAUDE_CALLBACK })).status).toBe(400);
    const issued = await first.json() as { access_token: string; refresh_token: string };
    await expect(provider.verifyAccessToken(issued.access_token)).resolves.toMatchObject({ clientId: DCR_CLIENT_ID });
    const metadata = await readFile(join(context.dataDir, OAUTH_TOKENS_FILE), 'utf8');
    expect(metadata).not.toContain(UPSTREAM);
    expect(metadata).not.toContain(issued.access_token);
    expect(metadata).not.toContain(issued.refresh_token);
    // v3 desde D20 (SPEC.md §12.9): `sub`/`sid` a null con el login de Lumbre.
    expect(metadata).toContain('"version":3');
    expect(metadata).toContain('"sub":null,"sid":null');
  });

  it('denied falsificado, callback manipulado y transacción equivocada no conceden acceso', async () => {
    const { verifier, challenge } = pkce();
    await authorize(challenge);
    expect((await callback('denied')).status).toBe(400);
    expect((await callback('approved', crypto.randomUUID())).status).toBe(400);
    expect((await fetch(`${app.origin}/oauth/lumbre/callback?request=${requestId}&decision=approved&extra=1`)).status).toBe(400);
    approved = true;
    transactionId = 'otro';
    expect((await callback('approved')).status).toBe(400);
    expect(exchangeCount).toBe(1);
    expect((await token({ grant_type: 'authorization_code', code: 'wrong', code_verifier: verifier })).status).toBe(400);
  });

  it('revocar solo el dispositivo Blob V2 corta access y refresh aunque la credencial siga', async () => {
    const issued = await issuedTokens();
    expect((await mcpCall(issued.access_token)).status).toBe(200);
    deviceActive = false;
    // El access ya consultado vale hasta que caduca su introspección guardada (30 s).
    clockOffset = INTROSPECTION_CACHE_MS;
    await expect(provider.verifyAccessToken(issued.access_token)).rejects.toThrow();
    expect((await mcpCall(issued.access_token)).status).toBe(401);
    const refresh = await token({ grant_type: 'refresh_token', refresh_token: issued.refresh_token });
    expect(refresh.status).toBe(400);
  });

  it('otro dispositivo activo o emparejado sustituido no hereda la familia', async () => {
    const issued = await issuedTokens();
    await store.set('device-identity', JSON.stringify({ opaqueDeviceId: OTHER_DEVICE,
      lumbreDeviceId: '33333333-3333-4333-8333-333333333333' }));
    await expect(provider.verifyAccessToken(issued.access_token)).rejects.toThrow();
    expect((await token({ grant_type: 'refresh_token', refresh_token: issued.refresh_token })).status).toBe(400);
  });

  it('un canje con biblioteca, credencial o dispositivo diferente no emite código', async () => {
    for (const change of [
      () => { brokerDevice = OTHER_DEVICE; },
      () => { brokerVault = OTHER_DEVICE; },
      () => { brokerPair = '44444444-4444-4444-8444-444444444444'; }
    ]) {
      await authorize(pkce().challenge);
      approved = true;
      change();
      expect((await callback('approved')).status).toBe(400);
      brokerDevice = DEVICE; brokerVault = VAULT; brokerPair = PAIR_ID;
    }
  });

  it('revocación entre solicitud y canje no emite código', async () => {
    await authorize(pkce().challenge);
    approved = true;
    deviceActive = false;
    expect((await callback('approved')).status).toBe(400);
  });

  it('PKCE erróneo consume código y revoca la concesión upstream', async () => {
    const { code } = await approvedCode();
    const wrong = await token({ grant_type: 'authorization_code', code,
      code_verifier: randomBytes(32).toString('base64url'), redirect_uri: CLAUDE_CALLBACK });
    expect(wrong.status).toBe(400);
    expect(approved).toBe(false);
    expect((await readFile(join(context.dataDir, OAUTH_TOKENS_FILE), 'utf8').catch(() => ''))).not.toContain(UPSTREAM);
  });

  it('refresh rotatorio, replay y revoke local cortan la familia', async () => {
    const issued = await issuedTokens();
    const refreshed = await token({ grant_type: 'refresh_token', refresh_token: issued.refresh_token });
    expect(refreshed.status).toBe(200);
    const next = await refreshed.json() as { access_token: string; refresh_token: string };
    expect(next.refresh_token).not.toBe(issued.refresh_token);
    await provider.revokeToken({ client_id: DCR_CLIENT_ID } as never, { token: next.access_token } as never);
    await expect(provider.verifyAccessToken(issued.access_token)).rejects.toThrow();
    expect(approved).toBe(false);
  });

  it('reinicio conserva familia v2 válida e ignora un fichero v1 antiguo', async () => {
    const issued = await issuedTokens();
    const reopened = await loadOAuthHttpAuth(context.dataDir, app.config, store,
      { backchannelFetch: broker, env: { HEBRA_MCP_BACKCHANNEL_SECRET: SECRET } });
    await expect(reopened!.provider.verifyAccessToken(issued.access_token)).resolves.toMatchObject({ clientId: DCR_CLIENT_ID });
    await writeFile(join(context.dataDir, OAUTH_TOKENS_FILE), JSON.stringify({ version: 1, families: [] }));
    const legacy = await loadOAuthHttpAuth(context.dataDir, app.config, store,
      { backchannelFetch: broker, env: { HEBRA_MCP_BACKCHANNEL_SECRET: SECRET } });
    await expect(legacy!.provider.verifyAccessToken(issued.access_token)).rejects.toThrow();
    expect(await store.get('recovery-code')).toMatch(/^hebra-recovery-v2:/);
  });

  it('reiniciar con un código aún no canjeado revoca su concesión pendiente', async () => {
    await approvedCode();
    expect(approved).toBe(true);
    const reopened = await loadOAuthHttpAuth(context.dataDir, app.config, store,
      { backchannelFetch: broker, env: { HEBRA_MCP_BACKCHANNEL_SECRET: SECRET } });
    expect(reopened).not.toBeNull();
    expect(approved).toBe(false);
    expect(await store.get('hebra-mcp-oauth-pending')).toBe('{}');
  });

  it('fallo de persistencia no entrega tokens y revoca la concesión canjeada', async () => {
    const { code, verifier } = await approvedCode();
    const set = store.set.bind(store);
    vi.spyOn(store, 'set').mockImplementation((key, value) =>
      key === 'hebra-mcp-oauth-grants' ? Promise.reject(new Error('disk full')) : set(key, value));
    const result = await token({ grant_type: 'authorization_code', code, code_verifier: verifier,
      redirect_uri: CLAUDE_CALLBACK });
    expect(result.status).toBeGreaterThanOrEqual(400);
    expect(approved).toBe(false);
    expect((await readFile(join(context.dataDir, OAUTH_TOKENS_FILE), 'utf8').catch(() => ''))).not.toContain(GRANT_ID);
  });

  it('fallo temporal de introspección rechaza acceso sin revocar la familia', async () => {
    const issued = await issuedTokens();
    available = false;
    await expect(provider.verifyAccessToken(issued.access_token)).rejects.toThrow();
    const outage = await mcpCall(issued.access_token);
    expect(outage.status).toBe(503);
    expect(await outage.json()).toEqual({ error: 'temporarily_unavailable' });
    expect(outage.headers.get('www-authenticate')).toBeNull();
    available = true;
    await expect(provider.verifyAccessToken(issued.access_token)).resolves.toMatchObject({ clientId: DCR_CLIENT_ID });
    expect((await mcpCall(issued.access_token)).status).toBe(200);
  });

  it('dos refresh simultáneos conservan la familia y reciben el mismo par; un replay pasado el margen la corta', async () => {
    const issued = await issuedTokens();
    const [a, b] = await Promise.all([
      token({ grant_type: 'refresh_token', refresh_token: issued.refresh_token }),
      token({ grant_type: 'refresh_token', refresh_token: issued.refresh_token })
    ]);
    expect([a.status, b.status]).toEqual([200, 200]);
    const winner = await a.json() as { access_token: string; refresh_token: string };
    expect(await b.json()).toEqual(winner);
    await expect(provider.verifyAccessToken(winner.access_token)).resolves.toMatchObject({ clientId: DCR_CLIENT_ID });
    clockOffset = 31_000;
    expect((await token({ grant_type: 'refresh_token', refresh_token: issued.refresh_token })).status).toBe(400);
    await expect(provider.verifyAccessToken(winner.access_token)).rejects.toThrow();
  });

  it('una IP no desplaza las solicitudes de otra y Origin:null ya no es excepción', async () => {
    // D22: pasadas las 32 de una IP cae su solicitud más antigua, sin rechazar la nueva.
    expect((await authorize(pkce().challenge, '10.0.0.1')).status).toBe(302);
    const oldest = requestId;
    for (let index = 0; index < 32; index += 1) expect((await authorize(pkce().challenge, '10.0.0.1')).status).toBe(302);
    expect((await authorize(pkce().challenge, '10.0.0.2')).status).toBe(302);
    expect(requestCount).toBe(34);
    expect((await callback('approved', oldest)).status).toBe(400);
    const oldForm = await fetch(`${app.origin}/oauth/consent`, { method: 'POST', headers: { origin: 'null' } });
    expect(oldForm.status).toBe(403);
    expect((await fetch(`${app.origin}/oauth/lumbre/callback?request=${requestId}&decision=approved`,
      { headers: { origin: 'null' } })).status).toBe(403);
  });

  it('revocación global y reinicio rechazan familias anteriores; el emparejado se conserva', async () => {
    const issued = await issuedTokens();
    await revokeAllTokens(context.dataDir, Date.now() + 1);
    await expect(provider.verifyAccessToken(issued.access_token)).rejects.toThrow();
    expect(await store.get('recovery-code')).toMatch(/^hebra-recovery-v2:/);
    const reopened = await loadOAuthHttpAuth(context.dataDir, app.config, store,
      { backchannelFetch: broker, env: { HEBRA_MCP_BACKCHANNEL_SECRET: SECRET } });
    await expect(reopened!.provider.verifyAccessToken(issued.access_token)).rejects.toThrow();
  });

  it('revocar globalmente entre solicitud, código y canje no fabrica una familia nueva', async () => {
    await authorize(pkce().challenge);
    // La revocación corta "hasta T inclusive". Lo creado después debe caer en un instante estrictamente mayor,
    // así que se adelanta el reloj del proveedor en vez de depender de que el ms real cambie.
    await revokeAllTokens(context.dataDir, Date.now() + clockOffset);
    clockOffset += 10;
    approved = true;
    expect((await callback('approved')).status).toBe(400);
    expect(exchangeCount).toBe(0);

    const { code, verifier } = await approvedCode();
    await revokeAllTokens(context.dataDir, Date.now() + clockOffset);
    expect((await token({ grant_type: 'authorization_code', code, code_verifier: verifier,
      redirect_uri: CLAUDE_CALLBACK })).status).toBe(400);
    expect((await readFile(join(context.dataDir, OAUTH_TOKENS_FILE), 'utf8').catch(() => ''))).not.toContain(GRANT_ID);
  });

  it('fallo de configuración no permite arrancar el OAuth', async () => {
    expect(await loadOAuthHttpAuth(context.dataDir, app.config, store, { env: {} })).toBeNull();
    expect(await loadOAuthHttpAuth(context.dataDir, app.config, null,
      { env: { HEBRA_MCP_BACKCHANNEL_SECRET: SECRET } })).toBeNull();
  });

  it('un bearer upstream o de otra integración no abre /mcp', async () => {
    const issued = await issuedTokens();
    expect((await mcpCall(UPSTREAM)).status).toBe(401);
    expect((await mcpCall('lmcp_at_' + randomBytes(32).toString('base64url'))).status).toBe(401);
    expect((await mcpCall(issued.access_token)).status).toBe(200);
  });
});

/** Entradas vivas de la caché, sin exponer su contenido en la API del proveedor. */
function cachedIntrospections(): Map<string, { expiresAt: number }> {
  return (provider as unknown as { introspections: Map<string, { expiresAt: number }> }).introspections;
}

describe('caché de la introspección positiva', () => {
  it('dos peticiones seguidas consultan Lumbre una vez; pasada la ventana, otra', async () => {
    expect(INTROSPECTION_CACHE_MS).toBe(30_000);
    const issued = await issuedTokens();
    const base = introspectCount;
    expect((await mcpCall(issued.access_token)).status).toBe(200);
    expect((await mcpCall(issued.access_token)).status).toBe(200);
    expect(introspectCount).toBe(base + 1);
    clockOffset = 25_000;
    expect((await mcpCall(issued.access_token)).status).toBe(200);
    expect(introspectCount).toBe(base + 1);
    clockOffset = INTROSPECTION_CACHE_MS;
    expect((await mcpCall(issued.access_token)).status).toBe(200);
    expect(introspectCount).toBe(base + 2);
    expect(cachedIntrospections().size).toBe(1);
  });

  it('una concesión revocada en Lumbre sigue entrando hasta caducar la entrada; después 401 y familia borrada', async () => {
    const issued = await issuedTokens();
    expect((await mcpCall(issued.access_token)).status).toBe(200);
    const base = introspectCount;
    deviceActive = false;
    clockOffset = 25_000;
    expect((await mcpCall(issued.access_token)).status).toBe(200);
    expect(introspectCount).toBe(base);
    clockOffset = INTROSPECTION_CACHE_MS;
    expect((await mcpCall(issued.access_token)).status).toBe(401);
    expect(introspectCount).toBe(base + 1);
    expect(cachedIntrospections().size).toBe(0);
    expect(await store.get('hebra-mcp-oauth-grants')).toBe('{}');
    expect(await readFile(join(context.dataDir, OAUTH_TOKENS_FILE), 'utf8')).not.toContain(GRANT_ID);
    // El negativo no se guardó: con Lumbre activo otra vez, la familia sigue muerta.
    deviceActive = true;
    expect((await mcpCall(issued.access_token)).status).toBe(401);
    expect((await token({ grant_type: 'refresh_token', refresh_token: issued.refresh_token })).status).toBe(400);
  });

  it('Lumbre caído: una entrada vigente entra; una caducada da 503 sin alargarse', async () => {
    const issued = await issuedTokens();
    expect((await mcpCall(issued.access_token)).status).toBe(200);
    available = false;
    clockOffset = 25_000;
    expect((await mcpCall(issued.access_token)).status).toBe(200);
    clockOffset = INTROSPECTION_CACHE_MS;
    const outage = await mcpCall(issued.access_token);
    expect(outage.status).toBe(503);
    expect(await outage.json()).toEqual({ error: 'temporarily_unavailable' });
    expect(cachedIntrospections().size).toBe(0);
    // Volver atrás el reloj no resucita la entrada caducada.
    clockOffset = 25_000;
    expect((await mcpCall(issued.access_token)).status).toBe(503);
    available = true;
    expect((await mcpCall(issued.access_token)).status).toBe(200);
  });

  it('un error del backchannel no se guarda: cada petición vuelve a consultar', async () => {
    const issued = await issuedTokens();
    const base = introspectCount;
    available = false;
    expect((await mcpCall(issued.access_token)).status).toBe(503);
    expect((await mcpCall(issued.access_token)).status).toBe(503);
    expect(cachedIntrospections().size).toBe(0);
    available = true;
    expect((await mcpCall(issued.access_token)).status).toBe(200);
    expect(introspectCount).toBe(base + 1);
    expect(cachedIntrospections().size).toBe(1);
  });

  it('una introspección activa pero de otro vínculo no se guarda y corta la familia', async () => {
    const issued = await issuedTokens();
    brokerDevice = OTHER_DEVICE;
    expect((await mcpCall(issued.access_token)).status).toBe(401);
    expect(cachedIntrospections().size).toBe(0);
    brokerDevice = DEVICE;
    expect((await mcpCall(issued.access_token)).status).toBe(401);
  });

  it('revokeToken corta al momento aunque haya entrada vigente', async () => {
    const issued = await issuedTokens();
    expect((await mcpCall(issued.access_token)).status).toBe(200);
    expect(cachedIntrospections().size).toBe(1);
    const base = introspectCount;
    await provider.revokeToken({ client_id: DCR_CLIENT_ID } as never, { token: issued.refresh_token } as never);
    expect(cachedIntrospections().size).toBe(0);
    expect((await mcpCall(issued.access_token)).status).toBe(401);
    expect(introspectCount).toBe(base);
  });

  it('oauth-revoke-all corta al momento y vacía la caché', async () => {
    const issued = await issuedTokens();
    expect((await mcpCall(issued.access_token)).status).toBe(200);
    expect(cachedIntrospections().size).toBe(1);
    const base = introspectCount;
    await revokeAllTokens(context.dataDir, Date.now() + 1);
    expect((await mcpCall(issued.access_token)).status).toBe(401);
    expect(introspectCount).toBe(base);
    expect(cachedIntrospections().size).toBe(0);
  });

  it('el cambio del emparejado local corta al momento, sin consultar Lumbre', async () => {
    const issued = await issuedTokens();
    expect((await mcpCall(issued.access_token)).status).toBe(200);
    const base = introspectCount;
    await store.set('device-identity', JSON.stringify({ opaqueDeviceId: OTHER_DEVICE,
      lumbreDeviceId: '33333333-3333-4333-8333-333333333333' }));
    expect((await mcpCall(issued.access_token)).status).toBe(401);
    expect(introspectCount).toBe(base);
    expect(cachedIntrospections().size).toBe(0);
  });

  it('perder el bearer de la familia corta al momento aunque haya entrada vigente', async () => {
    const issued = await issuedTokens();
    expect((await mcpCall(issued.access_token)).status).toBe(200);
    const base = introspectCount;
    const grants = (provider as unknown as { grants: { delete(id: string): Promise<void> } }).grants;
    await grants.delete([...cachedIntrospections().keys()][0]!);
    expect((await mcpCall(issued.access_token)).status).toBe(401);
    expect(introspectCount).toBe(base);
    expect(cachedIntrospections().size).toBe(0);
  });

  it('el refresh consulta Lumbre siempre, también con entrada vigente', async () => {
    const issued = await issuedTokens();
    expect((await mcpCall(issued.access_token)).status).toBe(200);
    const base = introspectCount;
    deviceActive = false;
    expect((await token({ grant_type: 'refresh_token', refresh_token: issued.refresh_token })).status).toBe(400);
    expect(introspectCount).toBe(base + 1);
    expect(cachedIntrospections().size).toBe(0);
    expect((await mcpCall(issued.access_token)).status).toBe(401);
  });

  it('la entrada caduca con la concesión si vence antes de la ventana', async () => {
    const expiry = Date.now() + 10_000;
    grantExpiresAt = new Date(expiry).toISOString();
    const issued = await issuedTokens();
    expect((await mcpCall(issued.access_token)).status).toBe(200);
    expect([...cachedIntrospections().values()].map((entry) => entry.expiresAt)).toEqual([expiry]);
    clockOffset = 10_000;
    expect((await mcpCall(issued.access_token)).status).toBe(401);
  });

  it('un retroceso parcial del reloj no prolonga la caché más de 30 segundos reales', async () => {
    const monotonic = performance.now.bind(performance);
    let elapsed = 0;
    vi.spyOn(performance, 'now').mockImplementation(() => monotonic() + elapsed);
    const issued = await issuedTokens();
    expect((await mcpCall(issued.access_token)).status).toBe(200);
    const base = introspectCount;
    deviceActive = false;
    clockOffset = 25_000;
    elapsed = 25_000;
    expect((await mcpCall(issued.access_token)).status).toBe(200);
    clockOffset = 10_000; // Sigue después de checkedAt, aunque el reloj de pared retrocedió.
    elapsed = INTROSPECTION_CACHE_MS + 1_000;
    expect((await mcpCall(issued.access_token)).status).toBe(401);
    expect(introspectCount).toBe(base + 1);
  });

  it('dos introspecciones simultáneas no aceptan el positivo llegado tras la baja de su familia', async () => {
    const issued = await issuedTokens();
    // Qué verificación llega antes al broker no está garantizado (cada una lee antes el almacén), así que
    // las respuestas se reparten por orden de LLEGADA y no por orden de lanzamiento.
    const brokers: Array<ReturnType<typeof deferred<Response>>> = [];
    const bothStarted = deferred<void>();
    introspectionResponse = () => {
      const pending = deferred<Response>();
      brokers.push(pending);
      if (brokers.length === 2) bothStarted.resolve();
      return pending.promise;
    };
    const outcomes = [0, 1].map(() =>
      provider.verifyAccessToken(issued.access_token).then(() => 'accepted', () => 'rejected'));
    await bothStarted.promise;
    brokers[0]!.resolve(response({ active: false }));
    // Solo puede terminar la que recibió la baja: la otra sigue esperando su respuesta.
    await Promise.race(outcomes);
    brokers[1]!.resolve(response({ active: true, credentialId: GRANT_ID, clientId, resource,
      scope: 'hebra:mcp', accountId: ACCOUNT, pairedCredentialId: brokerPair, syncVaultId: brokerVault,
      opaqueDeviceId: brokerDevice, expiresAt: grantExpiresAt }));
    const settled = await Promise.all(outcomes);
    expect(cachedIntrospections().size).toBe(0);
    expect(await store.get('hebra-mcp-oauth-grants')).toBe('{}');
    expect(settled).toEqual(['rejected', 'rejected']);
  });

  it('dar de baja una familia no rechaza la introspección en vuelo de otra', async () => {
    const removed = await issuedTokens();
    const surviving = await issuedTokens();
    // Las respuestas se reparten por orden de llegada al broker, que no es el de lanzamiento.
    const brokers: Array<ReturnType<typeof deferred<Response>>> = [];
    const bothStarted = deferred<void>();
    introspectionResponse = () => {
      const pending = deferred<Response>();
      brokers.push(pending);
      if (brokers.length === 2) bothStarted.resolve();
      return pending.promise;
    };
    const outcomes = [removed, surviving].map((issued) =>
      provider.verifyAccessToken(issued.access_token).then(() => 'accepted', () => 'rejected'));
    await bothStarted.promise;
    brokers[0]!.resolve(response({ active: false }));
    await Promise.race(outcomes);
    brokers[1]!.resolve(response({ active: true, credentialId: GRANT_ID, clientId, resource,
      scope: 'hebra:mcp', accountId: ACCOUNT, pairedCredentialId: brokerPair, syncVaultId: brokerVault,
      opaqueDeviceId: brokerDevice, expiresAt: grantExpiresAt }));
    // Una familia cae y la otra sigue en pie, sea cual sea la que recibió la baja.
    expect((await Promise.all(outcomes)).sort()).toEqual(['accepted', 'rejected']);
    expect(cachedIntrospections().size).toBe(1);
  });

  it('revocar un access caducado retira el bearer y la concesión de su familia', async () => {
    const issued = await issuedTokens();
    clockOffset = ACCESS_TOKEN_TTL_MS;
    await provider.revokeToken({ client_id: DCR_CLIENT_ID } as never, { token: issued.access_token } as never);
    expect(await store.get('hebra-mcp-oauth-grants')).toBe('{}');
    expect(approved).toBe(false);
    expect((await token({ grant_type: 'refresh_token', refresh_token: issued.refresh_token })).status).toBe(400);
  });

  describe('respuesta de una renovación perdida (MCP-02)', () => {
    const again = (refreshToken: string) => token({ grant_type: 'refresh_token', refresh_token: refreshToken });

    it('el reintento con el refresh anterior, dentro de la ventana, recibe el mismo par una sola vez', async () => {
      const issued = await issuedTokens();
      const lost = await (await again(issued.refresh_token)).json() as { access_token: string; refresh_token: string };
      const retried = await again(issued.refresh_token);
      expect(retried.status).toBe(200);
      expect(await retried.json()).toEqual(lost);
      expect(renewCount).toBe(1);
      // La ventana se gasta con la reentrega: un tercero no la repite, pero la familia sigue en pie.
      expect((await again(issued.refresh_token)).status).toBe(400);
      await expect(provider.verifyAccessToken(lost.access_token)).resolves.toMatchObject({ clientId: DCR_CLIENT_ID });
      expect((await again(lost.refresh_token)).status).toBe(200);
    });

    it('pasada la ventana, la reutilización sigue revocando la familia entera', async () => {
      const issued = await issuedTokens();
      const lost = await (await again(issued.refresh_token)).json() as { access_token: string };
      clockOffset = REFRESH_REUSE_GRACE_MS + 1;
      expect((await again(issued.refresh_token)).status).toBe(400);
      await expect(provider.verifyAccessToken(lost.access_token)).rejects.toThrow();
    });

    it('solo el refresh inmediatamente anterior: uno de dos rotaciones atrás revoca', async () => {
      const issued = await issuedTokens();
      const first = await (await again(issued.refresh_token)).json() as { refresh_token: string };
      const second = await (await again(first.refresh_token)).json() as { access_token: string };
      expect((await again(issued.refresh_token)).status).toBe(400);
      await expect(provider.verifyAccessToken(second.access_token)).rejects.toThrow();
    });

    it('con la autorización retirada en Lumbre no se reentrega nada', async () => {
      const issued = await issuedTokens();
      await again(issued.refresh_token);
      deviceActive = false;
      expect((await again(issued.refresh_token)).status).toBe(400);
    });

    it('un cliente que no es el de la familia no recibe el par', async () => {
      const issued = await issuedTokens();
      await again(issued.refresh_token);
      const stranger = await provider.exchangeRefreshToken({ client_id: 'otro-cliente' } as never, issued.refresh_token)
        .then(() => 'entregado', () => 'rechazado');
      expect(stranger).toBe('rechazado');
    });
  });

  it('reutilizar un refresh pasado el margen limpia caché, bearer y concesión remota', async () => {
    const issued = await issuedTokens();
    const refreshed = await token({ grant_type: 'refresh_token', refresh_token: issued.refresh_token });
    expect(refreshed.status).toBe(200);
    const next = await refreshed.json() as { access_token: string };
    clockOffset = REFRESH_REUSE_GRACE_MS + 1;
    expect((await mcpCall(next.access_token)).status).toBe(200);
    expect(cachedIntrospections().size).toBe(1);
    expect((await token({ grant_type: 'refresh_token', refresh_token: issued.refresh_token })).status).toBe(400);
    expect(cachedIntrospections().size).toBe(0);
    expect(await store.get('hebra-mcp-oauth-grants')).toBe('{}');
    expect(approved).toBe(false);
  });

  it('podar una familia caducada al emitir otra retira su bearer', async () => {
    grantExpiresAt = new Date(Date.now() + 10_000).toISOString();
    const first = await issuedTokens();
    expect((await mcpCall(first.access_token)).status).toBe(200);
    const firstFamily = first.refresh_token.split('.')[0]!.slice('hmcp_rt_'.length);
    clockOffset = 10_000;
    grantExpiresAt = new Date(Date.now() + 30 * 86400_000).toISOString();
    await issuedTokens();
    const grants = (provider as unknown as { grants: { get(id: string): string | null } }).grants;
    expect(cachedIntrospections().size).toBe(0);
    expect(grants.get(firstFamily)).toBeNull();
    expect(approved).toBe(false);
  });

  it('las familias que dejan de usarse no se acumulan', async () => {
    const first = await issuedTokens();
    expect((await mcpCall(first.access_token)).status).toBe(200);
    clockOffset = INTROSPECTION_CACHE_MS;
    const second = await issuedTokens();
    expect((await mcpCall(second.access_token)).status).toBe(200);
    expect(cachedIntrospections().size).toBe(1);
  });
});

describe('recuperación de revocaciones', () => {
  it('reiniciar tras persistir la baja de una familia revoca su bearer huérfano', async () => {
    const issued = await issuedTokens();
    const file = join(context.dataDir, OAUTH_TOKENS_FILE);
    const saved = JSON.parse(await readFile(file, 'utf8')) as { version: 2; families: unknown[] };
    expect(saved.families).toHaveLength(1);
    // Estado durable si el proceso cae después del commit de tokens y antes del callback.
    await writeFile(file, JSON.stringify({ ...saved, families: [] }));
    expect(await store.get('hebra-mcp-oauth-grants')).not.toBe('{}');

    const reopened = await loadOAuthHttpAuth(context.dataDir, app.config, store,
      { backchannelFetch: broker, env: { HEBRA_MCP_BACKCHANNEL_SECRET: SECRET } });
    expect(reopened).not.toBeNull();
    expect(approved).toBe(false);
    expect(await store.get('hebra-mcp-oauth-grants')).toBe('{}');
    await expect(reopened!.provider.verifyAccessToken(issued.access_token)).rejects.toThrow();
  });

  it('un fallo remoto conserva la revocación pendiente, niega acceso y reintenta al reiniciar', async () => {
    const issued = await issuedTokens();
    available = false;
    await provider.revokeToken({ client_id: DCR_CLIENT_ID } as never, { token: issued.access_token } as never);
    expect((await mcpCall(issued.access_token)).status).toBe(401);
    expect(await store.get('hebra-mcp-oauth-grants')).not.toBe('{}');

    available = true;
    const reopened = await loadOAuthHttpAuth(context.dataDir, app.config, store,
      { backchannelFetch: broker, env: { HEBRA_MCP_BACKCHANNEL_SECRET: SECRET } });
    expect(reopened).not.toBeNull();
    expect(approved).toBe(false);
    expect(await store.get('hebra-mcp-oauth-grants')).toBe('{}');
    await expect(reopened!.provider.verifyAccessToken(issued.access_token)).rejects.toThrow();
  });

  it('perder el emparejado con Lumbre offline conserva el bearer para revocarlo al reiniciar', async () => {
    const issued = await issuedTokens();
    await store.set('device-identity', JSON.stringify({ opaqueDeviceId: OTHER_DEVICE,
      lumbreDeviceId: '33333333-3333-4333-8333-333333333333' }));
    available = false;
    await expect(provider.verifyAccessToken(issued.access_token)).rejects.toThrow();
    expect(await store.get('hebra-mcp-oauth-grants')).not.toBe('{}');

    await store.set('device-identity', JSON.stringify({ opaqueDeviceId: DEVICE,
      lumbreDeviceId: '33333333-3333-4333-8333-333333333333' }));
    expect((await mcpCall(issued.access_token)).status).toBe(401);
    available = true;
    const reopened = await loadOAuthHttpAuth(context.dataDir, app.config, store,
      { backchannelFetch: broker, env: { HEBRA_MCP_BACKCHANNEL_SECRET: SECRET } });
    expect(reopened).not.toBeNull();
    expect(approved).toBe(false);
    expect(await store.get('hebra-mcp-oauth-grants')).toBe('{}');
  });
});

const DAY_MS = 86400_000;

/** La única familia persistida en `oauth-tokens.json`. */
async function savedFamily(): Promise<{ expiresAt: number; createdAt: number; grant: { expiresAt: string } }> {
  const saved = JSON.parse(await readFile(join(context.dataDir, OAUTH_TOKENS_FILE), 'utf8')) as
    { families: Array<{ expiresAt: number; createdAt: number; grant: { expiresAt: string } }> };
  expect(saved.families).toHaveLength(1);
  return saved.families[0]!;
}

function refresh(refreshToken: string): Promise<Response> {
  return token({ grant_type: 'refresh_token', refresh_token: refreshToken });
}

describe('renovación de la concesión con Lumbre (/renew)', () => {
  it('un refresh renueva en Lumbre y guarda la fecha nueva; la introspección siguiente casa', async () => {
    const issued = await issuedTokens();
    const original = grantExpiresAt;
    clockOffset = 10 * DAY_MS;
    const refreshed = await refresh(issued.refresh_token);
    expect(refreshed.status).toBe(200);
    expect(renewCount).toBe(1);
    expect(grantExpiresAt).not.toBe(original);
    const family = await savedFamily();
    expect(family.grant.expiresAt).toBe(grantExpiresAt);
    expect(family.expiresAt).toBe(Date.parse(grantExpiresAt));
    const next = await refreshed.json() as { access_token: string; refresh_token: string };
    const base = introspectCount;
    expect((await mcpCall(next.access_token)).status).toBe(200);
    expect(introspectCount).toBe(base + 1);
  });

  it('active:false exige consentimiento nuevo: invalid_grant, sin tokens y familia cortada', async () => {
    const issued = await issuedTokens();
    renewResponse = async () => response({ active: false });
    const refused = await refresh(issued.refresh_token);
    expect(refused.status).toBe(400);
    const body = await refused.json() as Record<string, unknown>;
    expect(body.error).toBe('invalid_grant');
    expect(body.access_token).toBeUndefined();
    expect(await readFile(join(context.dataDir, OAUTH_TOKENS_FILE), 'utf8')).not.toContain(GRANT_ID);
    expect(await store.get('hebra-mcp-oauth-grants')).toBe('{}');
    expect((await mcpCall(issued.access_token)).status).toBe(401);
    renewResponse = null;
    expect((await refresh(issued.refresh_token)).status).toBe(400);
    expect(renewCount).toBe(1);
  });

  it.each([
    ['503', async () => response({ error: 'temporarily_unavailable' }, 503)],
    ['429', async () => new Response(JSON.stringify({ error: 'rate_limited' }),
      { status: 429, headers: { 'content-type': 'application/json', 'retry-after': '7' } })],
    ['error de red', async (): Promise<Response> => { throw new TypeError('fetch failed'); }]
  ])('%s al renovar: error temporal, oauth-tokens.json intacto y el mismo refresh vale después', async (_label, failure) => {
    const issued = await issuedTokens();
    const file = join(context.dataDir, OAUTH_TOKENS_FILE);
    const before = await readFile(file);
    const grantsBefore = await store.get('hebra-mcp-oauth-grants');
    renewResponse = failure;
    const failed = await refresh(issued.refresh_token);
    expect(failed.status).toBe(500);
    expect(await failed.json()).toMatchObject({ error: 'server_error' });
    expect(Buffer.compare(await readFile(file), before)).toBe(0);
    expect(await store.get('hebra-mcp-oauth-grants')).toBe(grantsBefore);
    expect(approved).toBe(true);
    renewResponse = null;
    expect((await refresh(issued.refresh_token)).status).toBe(200);
    expect(renewCount).toBe(2);
  });

  it.each([
    ['revocada por OAuth', async (issued: { refresh_token: string }) => {
      await provider.revokeToken({ client_id: DCR_CLIENT_ID } as never, { token: issued.refresh_token } as never);
    }],
    ['revocada con oauth-revoke-all', async () => { await revokeAllTokens(context.dataDir, Date.now() + 1); }],
    ['caducada', async () => { clockOffset = 30 * DAY_MS + 1; }]
  ])('familia %s: invalid_grant sin llamar a /renew', async (_label, kill) => {
    const issued = await issuedTokens();
    await kill(issued);
    expect((await refresh(issued.refresh_token)).status).toBe(400);
    expect(renewCount).toBe(0);
  });

  it('cada renovación alarga la familia más allá de los 30 días desde la autorización', async () => {
    const issued = await issuedTokens();
    const authorizedAt = (await savedFamily()).createdAt;
    clockOffset = 29 * DAY_MS;
    const first = await refresh(issued.refresh_token);
    expect(first.status).toBe(200);
    const middle = await first.json() as { refresh_token: string };
    clockOffset = 31 * DAY_MS;
    const second = await refresh(middle.refresh_token);
    expect(second.status).toBe(200);
    const latest = await second.json() as { access_token: string };
    expect((await savedFamily()).expiresAt).toBeGreaterThan(authorizedAt + 60 * DAY_MS);
    expect((await mcpCall(latest.access_token)).status).toBe(200);
    expect(renewCount).toBe(2);
  });

  it('una introspección de /mcp con la fecha nueva antes de guardarla da 503 y no corta la familia', async () => {
    const issued = await issuedTokens();
    clockOffset = INTROSPECTION_CACHE_MS;
    const gate = deferred<Response>();
    renewResponse = () => gate.promise;
    const pending = refresh(issued.refresh_token);
    await vi.waitFor(() => expect(renewCount).toBe(1));
    // Lumbre ya renovó, pero la respuesta aún no ha llegado al broker.
    grantExpiresAt = new Date(Date.now() + clockOffset + 30 * DAY_MS).toISOString();
    // El refresh dejó en caché su introspección fresca; sin ella, `/mcp` pregunta a Lumbre
    // (lo que pasa con una introspección que ya estaba en vuelo al empezar el refresh).
    cachedIntrospections().clear();
    expect((await mcpCall(issued.access_token)).status).toBe(503);
    gate.resolve(response({ active: true, expiresAt: grantExpiresAt }));
    const refreshed = await pending;
    expect(refreshed.status).toBe(200);
    const next = await refreshed.json() as { access_token: string };
    expect((await mcpCall(next.access_token)).status).toBe(200);
    expect((await savedFamily()).grant.expiresAt).toBe(grantExpiresAt);
  });

  it('dos refresh simultáneos renuevan una sola vez', async () => {
    const issued = await issuedTokens();
    const results = await Promise.all([refresh(issued.refresh_token), refresh(issued.refresh_token)]);
    expect(results.map((result) => result.status)).toEqual([200, 200]);
    expect(renewCount).toBe(1);
  });

  it.each(['https://evil.example', 'http://app.lumbre.pro', 'https://app.lumbre.pro:8443'])(
    'una URL de consentimiento de otro origen (%s) da 503 sin redirigir', async (origin) => {
      authorizationOrigin = origin;
      const start = await authorize(pkce().challenge);
      expect(start.status).toBe(503);
      expect(start.headers.get('location')).toBeNull();
      expect(await start.json()).toEqual({ error: 'temporarily_unavailable' });
      expect(requestCount).toBe(1);
    });
});

describe('LUMBRE_APP_ORIGIN', () => {
  const binding = { pairedCredentialId: PAIR_ID, syncVaultId: VAULT, opaqueDeviceId: DEVICE,
    transactionId: 'transaccion', clientId: DCR_CLIENT_ID, clientName: 'Claude' };

  it('un origen configurado cambia el destino del backchannel y el origen admitido', async () => {
    const calls: string[] = [];
    let returned = 'https://lumbre.example';
    const fetcher = async (input: string | URL) => {
      calls.push(String(input));
      const id = crypto.randomUUID();
      return response({ requestId: id, authorizationUrl: `${returned}/integrations/hebra-mcp?request=${id}`,
        expiresAt: new Date(Date.now() + 600_000).toISOString() });
    };
    const backchannel = new LumbreBackchannel(SECRET, app.config.resourceUrl, 'https://lumbre.example/', fetcher);
    expect(backchannel.appOrigin).toBe('https://lumbre.example');
    await expect(backchannel.request(binding)).resolves.toMatchObject({ authorizationUrl: expect.stringMatching(/^https:\/\/lumbre\.example\//) });
    expect(calls).toEqual(['https://lumbre.example/api/integrations/hebra-mcp/requests']);
    returned = 'https://app.lumbre.pro';
    await expect(backchannel.request(binding)).rejects.toMatchObject({ kind: 'invalid' });
  });

  it('se lee del entorno; vacío o ausente, el de producción', async () => {
    const origin = async (env: NodeJS.ProcessEnv) => {
      const loaded = await loadOAuthHttpAuth(context.dataDir, app.config, store,
        { backchannelFetch: broker, env: { HEBRA_MCP_BACKCHANNEL_SECRET: SECRET, ...env } });
      return (loaded!.provider as unknown as { backchannel: LumbreBackchannel }).backchannel.appOrigin;
    };
    expect(await origin({ LUMBRE_APP_ORIGIN: 'https://lumbre.example' })).toBe('https://lumbre.example');
    expect(await origin({ LUMBRE_APP_ORIGIN: 'http://localhost:5173' })).toBe('http://localhost:5173');
    expect(await origin({ LUMBRE_APP_ORIGIN: '' })).toBe('https://app.lumbre.pro');
    expect(await origin({})).toBe('https://app.lumbre.pro');
  });

  it.each(['http://lumbre.example', 'https://lumbre.example/ruta', 'https://lumbre.example/?x=1',
    'https://lumbre.example/#f', 'https://u:p@lumbre.example', 'nada'])('rechaza %s nombrando la variable, sin su valor', async (value) => {
    const loading = loadOAuthHttpAuth(context.dataDir, app.config, store,
      { backchannelFetch: broker, env: { HEBRA_MCP_BACKCHANNEL_SECRET: SECRET, LUMBRE_APP_ORIGIN: value } });
    await expect(loading).rejects.toBeInstanceOf(HttpConfigError);
    const error = await loading.then((): never => { throw new Error('no falló'); }, (caught: unknown) => caught as HttpConfigError);
    expect(error.variable).toBe('LUMBRE_APP_ORIGIN');
    expect(error.message).not.toContain(value);
  });
});

describe('respuesta de /renew', () => {
  const renewWith = (status: number, body: unknown, headers: Record<string, string> = {}) =>
    new LumbreBackchannel(SECRET, 'http://127.0.0.1/mcp', undefined, async () => new Response(JSON.stringify(body),
      { status, headers: { 'content-type': 'application/json', ...headers } })).renew(UPSTREAM);

  it('acepta solo active:false o active:true con un ISO canónico', async () => {
    const expiresAt = new Date(Date.now() + 30 * DAY_MS).toISOString();
    await expect(renewWith(200, { active: true, expiresAt })).resolves.toBe(expiresAt);
    await expect(renewWith(200, { active: false })).resolves.toBeNull();
    for (const bad of [{ active: true }, { active: true, expiresAt: '2026-10-17' }, { active: true, expiresAt, extra: 1 },
      { active: false, expiresAt }, { active: 'true', expiresAt }, []]) {
      await expect(renewWith(200, bad)).rejects.toMatchObject({ kind: 'invalid' });
    }
  });

  it('429 es rate_limited con Retry-After solo si es válido; 4xx inválido y 5xx no disponible, sin cuerpo', async () => {
    const limited = (value?: string) => renewWith(429, { error: 'rate_limited', secreto: SECRET },
      value === undefined ? {} : { 'retry-after': value });
    await expect(limited('7')).rejects.toMatchObject({ kind: 'rate_limited', retryAfter: 7 });
    await expect(limited('Wed, 21 Oct 2015 07:28:00 GMT')).rejects.toMatchObject({ kind: 'rate_limited', retryAfter: 0 });
    for (const value of [undefined, 'pronto', '-1', '999999', '1.5']) {
      const error = await limited(value).then((): never => { throw new Error('no falló'); }, (caught: unknown) => caught as BackchannelError);
      expect(error).toBeInstanceOf(BackchannelError);
      expect(error.kind).toBe('rate_limited');
      expect(error.retryAfter).toBeUndefined();
      expect(error.message).toBe('rate_limited');
      expect(JSON.stringify(error)).not.toContain(SECRET);
    }
    await expect(renewWith(400, { error: 'invalid_request' })).rejects.toMatchObject({ kind: 'invalid' });
    await expect(renewWith(401, { error: 'unauthorized' })).rejects.toMatchObject({ kind: 'invalid' });
    await expect(renewWith(503, { error: 'temporarily_unavailable' })).rejects.toMatchObject({ kind: 'unavailable' });
  });
});
