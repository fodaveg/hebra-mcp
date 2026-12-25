/**
 * SPEC §12.10/14: HTTP + OAuth verifier + lazy production contexts + real SQLite/writers.
 * Only remote Lumbre is synthetic; identities/families are seeded after an assumed approval.
 * This is not acceptance of David/Mikel's production accounts or their shared resources.
 */
import { createHash, randomBytes } from 'node:crypto';
import { cp, mkdir, mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { Client } from '@modelcontextprotocol/sdk/client/index.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { AccountRegistry, accountDataDir, type AccountRecord } from '../../src/accounts';
import { encodeRecoveryCode, type LumbreConnection } from '../../src/hebra';
import { httpConfigFor } from '../../src/http/config';
import { startServeHttp, type ServeHttpHandle, type StartServeHttpOptions } from '../../src/http/serve-http';
import { loadOAuthHttpAuth, DCR_CLIENT_ID } from '../../src/oauth';
import type { ActiveGrant } from '../../src/oauth/backchannel';
import { limitedScope, noteScope } from '../../src/oauth/connection-scope';
import { GrantSecrets } from '../../src/oauth/grants';
import { TOKEN_EXCHANGE_GRANT } from '../../src/oauth/note-exchange';
import type { LimitedReach } from '../../src/server/access/reach';
import { TokenStore, type IssuedTokens } from '../../src/oauth/token-store';
import { MemorySecretStore, openFileSecretStore, writePairedSecrets } from '../../src/secrets';
import { CapacityGate } from '../../src/accounts/capacity';
import { processCapacityGate } from '../../src/server/serve';
import { OFFICE_CONVERSION_RESERVE_BYTES } from '../../src/server/tools/office-limits';
import { accountTurnKey, processSyncGates } from '../../src/sync/gates';
import { connectHttpClient, textOf } from '../fixtures/http-app';
import { startJd, type JdHarness } from '../fixtures/jd-library';
import { writePrivacyConfigFile } from '../fixtures/test-context';
import { BAIT_TAG } from '../fixtures/test-library';
import { FakeLumbre, LUMBRE } from '../pair/fake-lumbre';

import { sealAgentSpaceGrant } from '../../vendor/hebra/src/lib/spaces/agent-space-grant';
import { InMemoryLibraryRelay } from '../../vendor/hebra/src/lib/library/testing/in-memory-relay';
import { validatePublicJwk } from '../../vendor/hebra/src/lib/spaces/account-key';
import { deriveRecordKey, encodeRecordEnvelope } from '../../vendor/hebra/src/lib/library/envelope';

const hash = (value: string) => createHash('sha256').update(value).digest('hex');
const json = (body: object, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { 'content-type': 'application/json' }
});
const RESOURCE = 'http://127.0.0.1/mcp';
const SHARED_SPACE = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const ORG = 'a'.repeat(64);
const OTHER_ORG = 'b'.repeat(64);

type Principal = 'david' | 'mikel';
type Value = Record<string, any>;
let root: string;
let relay: FakeLumbre | undefined;
let relayOnline = false;
let connections: Record<Principal, LumbreConnection>;
let handle: ServeHttpHandle | undefined;
let serveOptions: StartServeHttpOptions;
let beforeRenew: (() => Promise<void>) | undefined;
let seed: JdHarness | undefined;
let records: Record<Principal, AccountRecord>;
let tokens: Record<Principal, IssuedTokens>;
let limitedTokens: Record<Principal, Record<LimitedReach['kind'], IssuedTokens>>;
let clients: Record<Principal, Client>;
let granted: Map<string, ActiveGrant>;
let offlineRemoval = false;
let removedCredentials: string[];
let measured = false;
let stderr: ReturnType<typeof vi.spyOn>;

function call(who: Principal, name: string, args: Value = {}) {
  return callWith(clients[who], name, args);
}

async function callWith(client: Client, name: string, args: Value = {}) {
  const result = await client.callTool({ name, arguments: args }) as CallToolResult;
  const textBlocks = result.content.filter((block) => block.type === 'text');
  const first = textBlocks.length > 1 && name !== 'hebra_read_attachment' ? textBlocks[1] : textBlocks[0];
  if (!first || first.type !== 'text') throw new Error('missing_tool_response');
  return { isError: result.isError === true, value: JSON.parse(first.text) as Value, text: textOf(result) };
}

/** Un espacio de prueba: su bóveda y su clave salen de un byte. */
interface SpaceFixture { spaceId: string; seedByte: number }
const vaultOf = ({ seedByte }: SpaceFixture) => String(seedByte).repeat(16);
const keyOf = ({ seedByte }: SpaceFixture) => new Uint8Array(32).fill(seedByte);

/** Sella para el agente de cada espacio la concesión que daría la persona desde la app. */
async function grantSpaces(who: Principal, spaces: SpaceFixture[]): Promise<void> {
  expect((await call(who, 'hebra_list_spaces')).isError).toBe(false);
  const { credentialId } = connections[who];
  const registered = relay!.agentKeys.get(credentialId)!;
  relay!.agentSpaces.set(credentialId, await Promise.all(spaces.map(async (space) => ({
    spaceId: space.spaceId, syncVaultId: vaultOf(space),
    grant: await sealAgentSpaceGrant({ binding: { spaceId: space.spaceId, syncVaultId: vaultOf(space),
      accountId: registered.accountId, credentialId, deviceId: registered.deviceId, keyId: registered.keyId },
    publicKey: validatePublicJwk(registered.publicKey), spaceKey: keyOf(space) })
  }))));
}

/** Una nota ya subida a un espacio, cifrada con su clave. */
async function postSpaceNote(space: SpaceFixture, id: string, body: string): Promise<void> {
  const syncVaultId = vaultOf(space);
  const recordKey = await deriveRecordKey({ vaultKey: keyOf(space), syncVaultId, keyEpoch: 1 });
  const encoded = await encodeRecordEnvelope({ recordKey, syncVaultId, recordId: id,
    fields: { kind: 'note', folderId: 'root', body,
      favorite: false, createdAt: 1, updatedAt: 1, trashedAt: null,
      conflictOf: null, conflictAt: null, conflictDevice: null },
    authorship: { authorId: hash('hebra-account:david'), minClient: 2 } });
  await relay!.relayFor(syncVaultId).postRecords(syncVaultId, [{ id, baseRev: null,
    deleted: false, envelope: encoded.envelope, objectIds: [] }]);
}

beforeEach(async () => {
  stderr = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
  root = await mkdtemp(join(tmpdir(), 'hmcp-multi-'));
  seed = await startJd();
  relay = await FakeLumbre.start();
  relayOnline = false;
  connections = {} as typeof connections;
  const registry = await AccountRegistry.open(root);
  const secretStore = new MemorySecretStore();
  const tokenStore = await TokenStore.open(root);
  const grantSecrets = await GrantSecrets.open(secretStore, []);
  records = {} as typeof records;
  tokens = {} as typeof tokens;
  limitedTokens = {} as typeof limitedTokens;
  clients = {} as typeof clients;
  granted = new Map();
  removedCredentials = [];
  offlineRemoval = false;
  beforeRenew = undefined;
  for (const [index, who] of (['david', 'mikel'] as const).entries()) {
    const suffix = String(index + 1).padStart(12, '0');
    connections[who] = relay.addAgent(who, `30000000-0000-4000-8000-${suffix}`);
    const grant: ActiveGrant = {
      active: true, credentialId: `20000000-0000-4000-8000-${suffix}`,
      clientId: DCR_CLIENT_ID, resource: RESOURCE, scope: 'hebra:mcp',
      accountId: hash(`hebra-account:${who}`), pairedCredentialId: connections[who].credentialId,
      syncVaultId: hash(`vault-${who}`).slice(0, 32), opaqueDeviceId: hash(`device-${who}`).slice(0, 32),
      expiresAt: new Date(Date.now() + 86400_000).toISOString()
    };
    relay.addLibraryVault(who, grant.syncVaultId, new InMemoryLibraryRelay());
    records[who] = await registry.commitAccount({ sub: who, grant });
    const dataDir = accountDataDir(root, records[who]);
    await mkdir(dataDir, { recursive: true });
    // SQLite produces a consistent snapshot, including the source WAL. Every note/folder UUID
    // deliberately collides across accounts; each account still has a different authority.
    const source = new DatabaseSync(seed.test.sqlitePath);
    try { source.exec(`VACUUM INTO '${join(dataDir, 'library.sqlite').replaceAll("'", "''")}'`); }
    finally { source.close(); }
    await cp(join(seed.test.dataDir, 'blobs'), join(dataDir, 'blobs'), { recursive: true });
    await writePrivacyConfigFile(dataDir, { privateFolders: [['diario']],
      privateTags: who === 'david' ? ['secreto'] : [] });
    await writePairedSecrets(openFileSecretStore(dataDir), {
      connection: connections[who],
      recoveryCode: await encodeRecoveryCode({ relayOrigin: LUMBRE,
        syncVaultId: grant.syncVaultId, keyEpoch: 1, vaultKey: randomBytes(32) }),
      device: { opaqueDeviceId: grant.opaqueDeviceId, lumbreDeviceId: `30000000-0000-4000-8000-${suffix}` }
    });
    const bearer = hash(`upstream-${who}`);
    granted.set(bearer, grant);
    const issue = (scope: string) => tokenStore.issueFamily({ clientId: grant.clientId, scope,
      resource: RESOURCE, grant, authorizedAt: Date.now(), identity: { sub: who, sid: `sid-${who}` } },
    0, (id, live) => grantSecrets.set(id, bearer, live));
    tokens[who] = await issue(grant.scope);
    limitedTokens[who] = { personal: await issue(limitedScope({ kind: 'personal' })),
      organization: await issue(limitedScope({ kind: 'organization', orgId: ORG })) };
  }
  serveOptions = { dataDir: root, secrets: secretStore, multiuser: true,
    config: httpConfigFor('http://127.0.0.1', 0), version: '0.0.0-acceptance',
    authConfigured: () => true, syncIntervalMs: null,
    instance: { checkIntervalMs: null, lock: { releaseOnExit: false } },
    // Real library sync transport sees an offline relay; personal local operations must survive.
    fetcher: async (input, init) => {
      if (new URL(String(input)).pathname === '/api/integrations/hebra/credential' && init?.method === 'DELETE') {
        if (offlineRemoval) return json({ error: 'unavailable' }, 503);
        removedCredentials.push(new Headers(init.headers).get('authorization') ?? '');
        return json({ ok: true });
      }
      if (relayOnline) return relay!.fetcher(input, init);
      return json({ error: 'unavailable' }, 503);
    },
    loadAuth: (dataDir, config, secrets) => loadOAuthHttpAuth(dataDir, config, secrets, {
      multiuser: true, env: { HEBRA_MCP_BACKCHANNEL_SECRET: 'acceptance-only-0123456789abcdef0123456789' },
      backchannelFetch: async (input, init) => {
        const body = JSON.parse(String(init?.body));
        const grant = granted.get(body.accessToken);
        const path = new URL(String(input)).pathname;
        if (path.endsWith('/introspect')) return json(grant ?? { active: false });
        if (path.endsWith('/renew')) { await beforeRenew?.(); return json({ active: true, expiresAt: grant!.expiresAt }); }
        if (path.endsWith('/revoke')) return json({ revoked: true });
        throw new Error('unexpected_backchannel_route');
      }
    })
  };
  handle = await startServeHttp(serveOptions);
  // Two first acquisitions race through production AccountContexts and openServeContext.
  const firstClients = await Promise.all((['david', 'david', 'mikel'] as const).map(
    (who) => connectHttpClient(`http://127.0.0.1:${handle!.port}`, tokens[who].accessToken)
  ));
  clients.david = firstClients[0]; clients.mikel = firstClients[2];
  await firstClients[1].close();
  if (!measured) {
    measured = true;
    const databases = await Promise.all((['david', 'mikel'] as const).map(async (who) => ({
      principal: who, sqliteBytes: (await stat(join(accountDataDir(root, records[who]), 'library.sqlite'))).size,
      writerOpen: existsSync(join(accountDataDir(root, records[who]), 'writer.lock'))
    })));
    process.stdout.write(`acceptance_fixture_capacity ${JSON.stringify({ accounts: 2,
      seedLiveNotesPerAccount: seed.rawNotes().length, rssBytes: process.memoryUsage().rss,
      databases, platform: process.platform, node: process.version,
      limit: 'synthetic small libraries; Vitest process RSS includes seed and runner, not container capacity' })}\n`);
  }
});

afterEach(async () => {
  for (const client of Object.values(clients ?? {})) await client.close();
  await handle?.close(); handle = undefined;
  await seed?.close(); seed = undefined;
  await relay?.close(); relay = undefined;
  if (root) await rm(root, { recursive: true, force: true });
  stderr?.mockRestore();
});

describe('acceptance multiusuario por HTTP, con bibliotecas reales y relé sintético offline', () => {
  it('el mismo UUID y operationId escribe y repite solo en su cuenta; buscar y listar no mezcla datos', async () => {
    const id = seed!.test.library.publicNote2Id;
    for (const who of ['david', 'mikel'] as const) {
      const args = { id, text: `MARCADOR_${who.toUpperCase()}`, operationId: 'same-operation' };
      expect((await call(who, 'hebra_append_to_note', args)).value.outcome).toBe('saved');
      expect((await call(who, 'hebra_append_to_note', args)).value.replayed).toBe(true);
    }
    for (const [who, other] of [['david', 'mikel'], ['mikel', 'david']] as const) {
      const read = await call(who, 'hebra_read_note', { id, account: records[other].id, sub: other });
      expect(read.value.body).toContain(`MARCADOR_${who.toUpperCase()}`);
      expect(read.value.body).not.toContain(`MARCADOR_${other.toUpperCase()}`);
      expect(String(read.value.body).split(`MARCADOR_${who.toUpperCase()}`)).toHaveLength(2);
      expect(JSON.stringify((await call(who, 'hebra_search', { query: `MARCADOR_${who.toUpperCase()}` })).value)).toContain(id);
      const search = await call(who, 'hebra_search', { query: `MARCADOR_${other.toUpperCase()}` });
      expect(search.value).toMatchObject({ results: [] });
      expect(JSON.stringify((await call(who, 'hebra_list_notes', { limit: 100 })).value))
        .not.toContain(`MARCADOR_${other.toUpperCase()}`);
    }
    expect((await call('mikel', 'hebra_status')).value).toMatchObject({ linked: true });
  });

  it('una nota solo de David no se enumera, busca, lee ni modifica desde Mikel; error igual a inexistente', async () => {
    const created = await call('david', 'hebra_create_note', { body: '# TITULO_EXCLUSIVO_DAVID\nSECRETO_PERSONAL_DAVID', operationId: 'only-david' });
    expect(created.isError).toBe(false);
    const id = created.value.id;
    const missing = 'ffffffff-ffff-4fff-8fff-ffffffffffff';
    for (const [name, args] of [
      ['hebra_read_note', {}], ['hebra_append_to_note', { text: 'intrusion' }],
      ['hebra_list_attachments', {}], ['hebra_list_versions', {}]
    ] as const) {
      const forbidden = await call('mikel', name, { ...args, id });
      const absent = await call('mikel', name, { ...args, id: missing });
      expect(forbidden).toEqual(absent);
      expect(forbidden.isError).toBe(true);
    }
    expect((await call('mikel', 'hebra_search', { query: 'SECRETO_PERSONAL_DAVID' })).value)
      .toMatchObject({ results: [] });
    expect(JSON.stringify((await call('mikel', 'hebra_list_notes', { limit: 100 })).value)).not.toContain(id);
    expect((await call('david', 'hebra_read_note', { id })).value.body).not.toContain('intrusion');
  });

  it('configuración privada, errores y versiones se resuelven en la biblioteca autenticada', async () => {
    const id = seed!.test.library.privateTagNoteId;
    const missing = await call('david', 'hebra_read_note', { id: 'ffffffff-ffff-4fff-8fff-ffffffffffff' });
    expect(await call('david', 'hebra_read_note', { id })).toEqual(missing);
    expect((await call('mikel', 'hebra_read_note', { id })).value.body).toContain(BAIT_TAG);
    expect(JSON.stringify((await call('david', 'hebra_search', { query: BAIT_TAG })).value)).not.toContain(id);
    expect(JSON.stringify((await call('mikel', 'hebra_search', { query: BAIT_TAG })).value)).toContain(id);
    const publicId = seed!.test.library.publicNote2Id;
    for (const who of ['david', 'mikel'] as const) {
      expect((await call(who, 'hebra_append_to_note', { id: publicId, text: `VERSION_${who}`, operationId: 'same-version-op' })).isError).toBe(false);
    }
    const versions = await call('david', 'hebra_list_versions', { id: publicId });
    expect(versions.isError).toBe(false);
    expect(JSON.stringify(versions.value)).not.toContain('VERSION_mikel');
    const known = seed!.test.library;
    expect((await call('david', 'hebra_read_version', { id: known.formerlyPrivateNoteId, versionId: known.formerlyPrivateVersionId })).isError).toBe(true);
    expect((await call('mikel', 'hebra_read_version', { id: known.formerlyPrivateNoteId, versionId: known.formerlyPrivateVersionId })).isError).toBe(false);
  });

  it('adjuntos con el mismo operationId guardan bytes propios y un hash ajeno no es legible', async () => {
    const id = seed!.test.library.publicNote2Id;
    for (const who of ['david', 'mikel'] as const) {
      const bytes = `ADJUNTO_PERSONAL_${who}`;
      const result = await call(who, 'hebra_add_attachment', { id, name: `${who}.txt`,
        dataBase64: Buffer.from(bytes).toString('base64'), operationId: 'same-attachment-op' });
      expect(result.isError).toBe(false);
      expect((await call(who, 'hebra_read_attachment', { id, attachmentId: hash(bytes) })).text).toContain(bytes);
    }
    const foreign = await call('mikel', 'hebra_read_attachment', { id, attachmentId: hash('ADJUNTO_PERSONAL_david') });
    expect(foreign).toEqual(await call('mikel', 'hebra_read_attachment', { id, attachmentId: 'f'.repeat(64) }));
    expect(foreign.isError).toBe(true);
  });

  it('planes de reemplazo y JDex no cruzan cuentas; el mismo operationId no comparte resultados', async () => {
    const id = seed!.test.library.publicNote2Id;
    const plan = await call('david', 'hebra_replace_in_notes', { mode: 'simulate', ids: [id], pattern: 'Texto normal', replacement: 'SOLO_PLAN_DAVID' });
    expect(plan.isError).toBe(false);
    expect(typeof plan.value.planId).toBe('string');
    const stolen = await call('mikel', 'hebra_replace_in_notes', { mode: 'apply', planId: plan.value.planId, operationId: 'same-plan-op' });
    expect(stolen).toMatchObject({ isError: true, value: { error: 'plan_not_found' } });
    expect((await call('david', 'hebra_replace_in_notes', { mode: 'apply', planId: plan.value.planId, operationId: 'same-plan-op' })).isError).toBe(false);
    expect((await call('mikel', 'hebra_read_note', { id })).value.body).not.toContain('SOLO_PLAN_DAVID');
    const jd = await call('david', 'hebra_jd_new_id', { mode: 'simulate', category: '21', title: 'JD exclusivo David' });
    expect(jd.isError).toBe(false);
    expect((await call('mikel', 'hebra_jd_new_id', { mode: 'apply', planId: jd.value.planId, operationId: 'same-jd-op' })).isError).toBe(true);
    expect((await call('david', 'hebra_jd_new_id', { mode: 'apply', planId: jd.value.planId, operationId: 'same-jd-op' })).isError).toBe(false);
    const own = await call('mikel', 'hebra_jd_new_id', { mode: 'simulate', category: '21', title: 'JD exclusivo Mikel' });
    expect(own.value.id).toBe(jd.value.id);
    expect((await call('mikel', 'hebra_jd_new_id', { mode: 'apply', planId: own.value.planId, operationId: 'same-jd-op' })).isError).toBe(false);
    expect(JSON.stringify((await call('mikel', 'hebra_list_notes', { limit: 100 })).value)).not.toContain('JD exclusivo David');
  });

  it('compartir un spaceId no habilita contenido: permiso ausente falla igual y el personal sigue abierto', async () => {
    const id = seed!.test.library.publicNote2Id;
    for (const who of ['david', 'mikel'] as const) {
      const denied = await call(who, 'hebra_read_note', { id, space: SHARED_SPACE });
      expect(denied).toEqual(await call(who, 'hebra_read_note', { id, space: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb' }));
      expect(denied).toMatchObject({ isError: true, value: { error: 'space_access_denied' } });
      expect(await call(who, 'hebra_read_note', { id, space: 'personal' })).toEqual(await call(who, 'hebra_read_note', { id }));
    }
  });

  it('el mismo espacio autorizado abre sus sobres para A y B; apagar B corta solo ese acceso y no abre el personal de A', async () => {
    relayOnline = true;
    const id = seed!.test.library.publicNote2Id;
    const space = { spaceId: SHARED_SPACE, seedByte: 22 };
    await postSpaceNote(space, id, '# COMPARTIDO_PERMITIDO\nSOLO_ESPACIO');
    for (const who of ['david', 'mikel'] as const) {
      await grantSpaces(who, [space]);
      const shared = await call(who, 'hebra_read_note', { id, space: SHARED_SPACE });
      expect(shared.isError).toBe(false);
      expect(shared.value.body).toContain('COMPARTIDO_PERMITIDO');
      expect((await call(who, 'hebra_read_note', { id })).value.body).not.toContain('COMPARTIDO_PERMITIDO');
    }
    const exclusive = await call('david', 'hebra_create_note', { body: '# EXCLUSIVO_A_AUN_COMPARTIENDO', operationId: 'shared-membership-not-personal' });
    expect(exclusive.isError).toBe(false);
    expect((await call('mikel', 'hebra_read_note', { id: exclusive.value.id })).isError).toBe(true);
    expect((await call('mikel', 'hebra_search', { query: 'EXCLUSIVO_A_AUN_COMPARTIENDO' })).value).toMatchObject({ results: [] });
    expect((await call('mikel', 'hebra_append_to_note', { id: exclusive.value.id, text: 'intrusion' })).isError).toBe(true);
    expect(JSON.stringify((await call('mikel', 'hebra_list_notes', { limit: 100 })).value)).not.toContain(exclusive.value.id);
    relay!.agentSpaces.set(connections.mikel.credentialId, []);
    const denied = await call('mikel', 'hebra_read_note', { id, space: SHARED_SPACE });
    expect(denied).toMatchObject({ isError: true, value: { error: 'space_access_denied' } });
    expect(denied.text).not.toContain('COMPARTIDO_PERMITIDO');
    expect((await call('david', 'hebra_read_note', { id, space: SHARED_SPACE })).value.body).toContain('COMPARTIDO_PERMITIDO');
    expect((await call('mikel', 'hebra_read_note', { id })).isError).toBe(false);
  });

  it('hebra_import_office: la conversión espera en el turno de la cuenta real, en su personal y en un espacio, y suelta la reserva aunque falle', async () => {
    relayOnline = true;
    for (const who of ['david', 'mikel'] as const) await grantSpaces(who, [{ spaceId: SHARED_SPACE, seedByte: 22 }]);
    const admits: Array<{ process: boolean; bytes: number | undefined; key: string | undefined }> = [];
    const original = CapacityGate.prototype.admit;
    const spy = vi.spyOn(CapacityGate.prototype, 'admit').mockImplementation(function (this: CapacityGate, signal, bytes, key) {
      admits.push({ process: this === processCapacityGate(), bytes, key });
      return original.call(this, signal, bytes, key);
    });
    try {
      for (const who of ['david', 'mikel'] as const) {
        for (const space of [undefined, SHARED_SPACE]) {
          // Un Office que no se puede abrir: la conversión falla y la reserva debe soltarse igual.
          const input = { bytes: new TextEncoder().encode('no es un xlsx'), fileName: 'Libro.xlsx', format: 'xlsx' as const,
            mode: 'convert-and-keep' as const, preview: true, folderId: 'root', privacy: { privateFolders: [], privateTags: [] } };
          const result = await handle!.contexts!.use(records[who], async (ctx) => {
            const target = space ? await ctx.spaces!.resolve(space) : ctx;
            return target.write!.importOffice!(input);
          });
          expect(result.outcome).toBe('preview');
          const mine = admits.splice(0).filter((entry) => (entry.bytes ?? 0) >= OFFICE_CONVERSION_RESERVE_BYTES);
          expect(mine).toHaveLength(1);
          expect(mine[0]).toMatchObject({ process: false, key: records[who].id });
        }
      }
    } finally {
      spy.mockRestore();
    }
    // Nada queda apartado en la compuerta de las cuentas.
    expect(handle!.contexts!.reservedBytes).toBe(0);
  });

  it('refresh de A mientras B escribe: al retirar A durante renew no se emite otro token ni se corta B', async () => {
    const refresh = (refreshToken: string) => fetch(`http://127.0.0.1:${handle!.port}/token`, {
      method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'refresh_token', client_id: DCR_CLIENT_ID,
        refresh_token: refreshToken, resource: RESOURCE })
    });
    const first = await refresh(tokens.david.refreshToken);
    expect(first.status).toBe(200);
    const renewed = await first.json() as { access_token: string; refresh_token: string };
    expect(renewed.access_token).not.toBe(tokens.david.accessToken);
    const refreshedClient = await connectHttpClient(`http://127.0.0.1:${handle!.port}`, renewed.access_token);
    await refreshedClient.close();
    let arrived!: () => void;
    let release!: () => void;
    const entered = new Promise<void>((resolve) => { arrived = resolve; });
    const waiting = new Promise<void>((resolve) => { release = resolve; });
    beforeRenew = async () => { arrived(); await waiting; };
    const pending = refresh(renewed.refresh_token);
    try {
      await entered;
      const id = seed!.test.library.publicNote2Id;
      expect((await call('mikel', 'hebra_append_to_note', { id, text: 'B_DURANTE_REFRESH', operationId: 'during-refresh' })).isError).toBe(false);
      await handle!.removeAccount(records.david.id);
      release();
      const rejected = await pending;
      expect(rejected.ok).toBe(false);
      expect(await rejected.json()).not.toHaveProperty('access_token');
      expect((await call('mikel', 'hebra_read_note', { id })).value.body).toContain('B_DURANTE_REFRESH');
    } finally { release(); await pending; }
  });

  it('el turno de los topes de sync va por la clave opaca de cada cuenta, no por su directorio', async () => {
    const keys: string[] = [];
    const rounds = processSyncGates().rounds;
    const acquire = rounds.acquire.bind(rounds);
    const spy = vi.spyOn(rounds, 'acquire').mockImplementation((signal, accountKey) => {
      keys.push(String(accountKey));
      return acquire(signal, accountKey);
    });
    onTestFinished(() => spy.mockRestore());
    const expected = { david: accountTurnKey(records.david.id), mikel: accountTurnKey(records.mikel.id) };
    for (const who of ['david', 'mikel'] as const) {
      // Cada escritura pide una ronda de sync de la biblioteca de su cuenta.
      expect((await call(who, 'hebra_create_note', { body: `# TURNO_${who}`, operationId: `turn-${who}` })).isError).toBe(false);
      await vi.waitFor(() => expect(keys).toContain(expected[who]));
    }
    expect(new Set(keys)).toEqual(new Set([expected.david, expected.mikel]));
    expect(expected.david).not.toBe(expected.mikel);
    for (const who of ['david', 'mikel'] as const) {
      expect(expected[who]).not.toContain(records[who].sub);
      expect(expected[who]).not.toContain(records[who].id.slice(0, 8));
    }
  });

  it('sin peticiones no queda ninguna biblioteca abierta, y la siguiente llamada reabre la misma (D22)', async () => {
    await clients.david.close(); await clients.mikel.close();
    await handle!.close();
    vi.stubEnv('HEBRA_MCP_CONTEXT_IDLE_MS', '1');
    try {
      handle = await startServeHttp(serveOptions);
      const url = `http://127.0.0.1:${handle.port}`;
      clients.david = await connectHttpClient(url, tokens.david.accessToken);
      clients.mikel = await connectHttpClient(url, tokens.mikel.accessToken);
      const writers = () => (['david', 'mikel'] as const).filter(
        (who) => existsSync(join(accountDataDir(root, records[who]), 'writer.lock')));
      const id = seed!.test.library.publicNote2Id;
      expect((await call('david', 'hebra_append_to_note', { id, text: 'ANTES_DE_CERRAR', operationId: 'idle-1' })).isError).toBe(false);
      await vi.waitFor(() => expect(writers()).toEqual([]));
      expect((await call('david', 'hebra_read_note', { id })).value.body).toContain('ANTES_DE_CERRAR');
      expect((await call('david', 'hebra_append_to_note', { id, text: 'ANTES_DE_CERRAR', operationId: 'idle-1' })).value.replayed).toBe(true);
      expect((await call('mikel', 'hebra_read_note', { id })).value.body).not.toContain('ANTES_DE_CERRAR');
      await vi.waitFor(() => expect(writers()).toEqual([]));
    } finally { vi.unstubAllEnvs(); }
  });

  it('retirar A con relé caído la bloquea; reintentar borra solo A y conserva OAuth y datos de B', async () => {
    const id = seed!.test.library.publicNote2Id;
    expect((await call('mikel', 'hebra_append_to_note', { id, text: 'B_SOBREVIVE', operationId: 'removal-b' })).isError).toBe(false);
    offlineRemoval = true;
    await expect(handle!.removeAccount(records.david.id)).rejects.toThrow('pairing_revoke_failed');
    expect(existsSync(accountDataDir(root, records.david))).toBe(true);
    await expect(call('david', 'hebra_read_note', { id })).rejects.toThrow();
    expect((await call('mikel', 'hebra_read_note', { id })).value.body).toContain('B_SOBREVIVE');
    offlineRemoval = false;
    await handle!.removeAccount(records.david.id);
    await handle!.removeAccount(records.david.id);
    expect(existsSync(accountDataDir(root, records.david))).toBe(false);
    expect(existsSync(accountDataDir(root, records.mikel))).toBe(true);
    expect(removedCredentials).toEqual([`Bearer ${connections.david.writeToken}`]);
    expect((await call('mikel', 'hebra_append_to_note', { id, text: 'B_DESPUES', operationId: 'after-removal' })).isError).toBe(false);
    expect((await call('mikel', 'hebra_read_note', { id })).value.body).toContain('B_DESPUES');
    await clients.david.close(); await clients.mikel.close();
    await handle!.close();
    handle = await startServeHttp(serveOptions);
    clients.mikel = await connectHttpClient(`http://127.0.0.1:${handle.port}`, tokens.mikel.accessToken);
    expect((await call('mikel', 'hebra_read_note', { id })).value.body).toContain('B_DESPUES');
    await expect(connectHttpClient(`http://127.0.0.1:${handle.port}`, tokens.david.accessToken)).rejects.toThrow();
    const registry = await AccountRegistry.open(root);
    expect(registry.findById(records.david.id)).toMatchObject({ state: 'removed', generation: 2 });
    expect(registry.findById(records.mikel.id)).toMatchObject({ state: 'active', generation: 1 });
  });

  it('D22: una escritura con el relé caído sobrevive al cierre y al reinicio; el barrido la retoma y no insiste en lo bloqueado', async () => {
    const created = await call('david', 'hebra_create_note', { body: '# PENDIENTE_D22\n\ncuerpo' });
    expect(created.isError).toBe(false);
    await clients.david.close(); await clients.mikel.close();
    await handle!.close();
    const file = join(root, 'control', 'pending-uploads-v1.json');
    const saved = await readFile(file, 'utf8');
    // La semilla de Mikel tampoco llegó a subir: con el relé caído, también queda apuntada.
    const pending = JSON.parse(saved) as { entries: unknown[] };
    expect(pending.entries).toEqual(expect.arrayContaining([
      { account: records.david.id, generation: 1, space: null, blocked: false }
    ]));
    for (const leak of ['PENDIENTE_D22', 'david', 'mikel', connections.david.writeToken]) expect(saved).not.toContain(leak);

    relayOnline = true;
    handle = await startServeHttp(serveOptions);
    relay!.requested.length = 0;
    // Abre y cierra por la vía de producción. Esta semilla sintética nunca termina de subir (sus
    // adjuntos no están en el relé falso), así que queda bloqueada; que una subida acabe y salga de
    // la lista lo prueban `test/accounts/pending-sweep.test.ts` y `test/spaces/pending-uploads`.
    expect(await handle.sweep!.runOnce()).toMatchObject({ kept: pending.entries.length, dropped: 0 });
    // Las dos llegan a subir, sea cual sea el orden de la lista: ninguna pisa a la otra.
    for (const who of ['david', 'mikel'] as const) {
      expect(relay!.requested.some((url) => url.includes(records[who].binding.syncVaultId) && url.endsWith('/records')), who).toBe(true);
    }
    expect(existsSync(join(accountDataDir(root, records.david), 'writer.lock'))).toBe(false);
    expect(JSON.parse(await readFile(file, 'utf8')).entries).toEqual(
      expect.arrayContaining([{ account: records.david.id, generation: 1, space: null, blocked: true }]));

    relay!.requested.length = 0;
    expect(await handle.sweep!.runOnce()).toMatchObject({ uploaded: 0, kept: 0, skipped: pending.entries.length });
    expect(relay!.requested).toEqual([]);
  });
});

/**
 * D31 (SPEC.md §12.11): una conexión que solo lee lo personal o lo de una organización. David tiene
 * concesión en todos los espacios menos en `apagado`, así que lo que se rechaza lo rechaza el límite
 * de la conexión: la de siempre, con la misma concesión, sí los lee.
 */
describe('conexiones limitadas por contexto', () => {
  const SPACES = {
    abierto: { spaceId: SHARED_SPACE, seedByte: 22 },
    restringido: { spaceId: 'aaaaaaaa-aaaa-4aaa-8aaa-000000000002', seedByte: 33 },
    sinNombre: { spaceId: 'aaaaaaaa-aaaa-4aaa-8aaa-000000000003', seedByte: 44 },
    apagado: { spaceId: 'aaaaaaaa-aaaa-4aaa-8aaa-000000000004', seedByte: 55 },
    otraOrganizacion: { spaceId: 'aaaaaaaa-aaaa-4aaa-8aaa-000000000005', seedByte: 66 },
    suelto: { spaceId: 'aaaaaaaa-aaaa-4aaa-8aaa-000000000006', seedByte: 77 }
  } as const;
  const NOTE = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
  const PERSONAL_MARK = 'MARCA_PERSONAL_DE_DAVID';
  const DENIED = { isError: true, value: { error: 'space_access_denied' } };
  const markOf = (space: string) => `MARCA_ESPACIO_${space}`;

  let limited: Record<Principal, Record<LimitedReach['kind'], Client>>;
  let personalNote: string;

  const entry = (space: SpaceFixture, name: string | null, visibility: string, isGranted = true) =>
    ({ spaceId: space.spaceId, name, granted: isGranted, visibility });

  function directory(openVisibility = 'organization') {
    const members = [{ accountId: hash('hebra-account:david'), role: 'admin' }, { accountId: hash('hebra-account:mikel'), role: 'member' }];
    return {
      organizations: [
        { orgId: ORG, name: 'Dualhand', members, spaces: [
          entry(SPACES.abierto, 'Equipo', openVisibility), entry(SPACES.restringido, 'Dirección', 'restricted'),
          entry(SPACES.sinNombre, null, 'organization'), entry(SPACES.apagado, 'Archivo', 'organization', false)] },
        { orgId: OTHER_ORG, name: 'Otra', members, spaces: [entry(SPACES.otraOrganizacion, 'Ajeno', 'organization')] }
      ],
      spaces: [{ spaceId: SPACES.suelto.spaceId, name: 'Suelto', granted: true }]
    };
  }

  beforeEach(async () => {
    relayOnline = true;
    const { apagado, ...conConcesion } = SPACES;
    for (const [name, space] of Object.entries(SPACES)) await postSpaceNote(space, NOTE, `# ${markOf(name)}`);
    await grantSpaces('david', Object.values(conConcesion));
    // Mikel es de la misma organización, pero solo ha dado a su agente el espacio restringido.
    await grantSpaces('mikel', [SPACES.restringido]);
    for (const who of ['david', 'mikel'] as const) relay!.agentDirectories.set(connections[who].credentialId, directory());
    personalNote = (await call('david', 'hebra_create_note', { body: `# ${PERSONAL_MARK}`, operationId: 'marca' })).value.id;
    const connect = (token: IssuedTokens) => connectHttpClient(`http://127.0.0.1:${handle!.port}`, token.accessToken);
    limited = {} as typeof limited;
    for (const who of ['david', 'mikel'] as const) {
      limited[who] = { personal: await connect(limitedTokens[who].personal), organization: await connect(limitedTokens[who].organization) };
    }
  });
  afterEach(async () => {
    for (const { personal, organization } of Object.values(limited)) { await personal.close(); await organization.close(); }
  });

  it('organización: lee el espacio abierto y solo ese sale en la lista', async () => {
    const client = limited.david.organization;
    const read = await callWith(client, 'hebra_read_note', { id: NOTE, space: SPACES.abierto.spaceId });
    expect(read.value.body).toContain(markOf('abierto'));
    const listed = await callWith(client, 'hebra_list_spaces');
    expect(listed.value.spaces.map((space: Value) => space.spaceId)).toEqual([SPACES.abierto.spaceId]);
    for (const hidden of ['Dirección', 'Archivo', 'Otra', 'Ajeno', 'Suelto']) expect(listed.text).not.toContain(hidden);
  });

  it('organización: restringido, sin nombre, sin concesión, de otra o suelto se rechazan igual que uno inexistente', async () => {
    const client = limited.david.organization;
    const missing = await callWith(client, 'hebra_read_note', { id: NOTE, space: 'ffffffff-ffff-4fff-8fff-ffffffffffff' });
    expect(missing).toMatchObject(DENIED);
    const { abierto, ...forbidden } = SPACES;
    for (const [name, space] of Object.entries(forbidden)) {
      for (const [tool, args] of [['hebra_read_note', { id: NOTE }], ['hebra_search', { query: 'MARCA' }], ['hebra_list_notes', {}]] as const) {
        expect(await callWith(client, tool, { ...args, space: space.spaceId }), `${tool} ${name}`).toEqual(missing);
      }
    }
    // El límite es de la conexión: la de siempre los sigue leyendo con esa misma concesión.
    for (const name of ['restringido', 'sinNombre', 'otraOrganizacion', 'suelto'] as const) {
      expect((await call('david', 'hebra_read_note', { id: NOTE, space: SPACES[name].spaceId })).value.body).toContain(markOf(name));
    }
  });

  it('organización: nunca la biblioteca personal, ni omitiendo `space` ni pidiendo `personal`', async () => {
    const client = limited.david.organization;
    expect(await callWith(client, 'hebra_read_note', { id: personalNote }))
      .toMatchObject({ isError: true, value: { error: 'space_access_denied', reason: 'space_required' } });
    expect(await callWith(client, 'hebra_read_note', { id: personalNote, space: 'personal' })).toMatchObject(DENIED);
    const search = await callWith(client, 'hebra_search', { query: PERSONAL_MARK, space: SPACES.abierto.spaceId });
    expect(search.value).toMatchObject({ results: [] });
  });

  it('personal: lee lo suyo y ningún espacio, tampoco los que tienen concesión', async () => {
    const client = limited.david.personal;
    expect((await callWith(client, 'hebra_read_note', { id: personalNote })).value.body).toContain(PERSONAL_MARK);
    for (const space of [...Object.values(SPACES).map(({ spaceId }) => spaceId), 'personal']) {
      expect(await callWith(client, 'hebra_read_note', { id: NOTE, space })).toMatchObject(DENIED);
    }
    expect((await callWith(client, 'hebra_search', { query: 'MARCA_ESPACIO' })).value).toMatchObject({ results: [] });
    expect((await client.listTools()).tools.map(({ name }) => name)).not.toContain('hebra_list_spaces');
  });

  it('dos personas de la misma organización: cada una lee solo con su propia concesión', async () => {
    const mikel = limited.mikel.organization;
    expect((await callWith(limited.david.organization, 'hebra_read_note', { id: NOTE, space: SPACES.abierto.spaceId })).isError).toBe(false);
    // El directorio de Mikel dice `granted`, pero el catálogo de concesiones no lo trae: no abre.
    expect(await callWith(mikel, 'hebra_read_note', { id: NOTE, space: SPACES.abierto.spaceId })).toMatchObject(DENIED);
    // Su concesión en el restringido vale para su conexión de siempre, no para la de la organización.
    expect((await call('mikel', 'hebra_read_note', { id: NOTE, space: SPACES.restringido.spaceId })).isError).toBe(false);
    expect(await callWith(mikel, 'hebra_read_note', { id: NOTE, space: SPACES.restringido.spaceId })).toMatchObject(DENIED);
    expect((await callWith(mikel, 'hebra_list_spaces')).value.spaces)
      .toEqual([expect.objectContaining({ spaceId: SPACES.abierto.spaceId, granted: false })]);
    const stolen = await callWith(limited.mikel.personal, 'hebra_read_note', { id: personalNote });
    expect(stolen.isError).toBe(true);
    expect(stolen.text).not.toContain(PERSONAL_MARK);
  });

  it('escribir no existe en ninguna de las dos, y la nota queda igual', async () => {
    const attempts = [
      [limited.david.personal, { id: personalNote }], [limited.david.organization, { id: NOTE, space: SPACES.abierto.spaceId }]
    ] as const;
    for (const [client, target] of attempts) {
      const before = await callWith(client, 'hebra_read_note', target);
      for (const name of ['hebra_append_to_note', 'hebra_create_note', 'hebra_edit_note', 'hebra_trash_note', 'hebra_move_note']) {
        const wrote = await client.callTool({ name, arguments: { ...target, text: 'INTRUSION', body: 'INTRUSION' } })
          .then((result) => result.isError !== true, () => false);
        expect(wrote, name).toBe(false);
      }
      expect(await callWith(client, 'hebra_read_note', target)).toEqual(before);
    }
  });

  it('restringir el espacio a mitad de una llamada no deja salir lo ya leído', async () => {
    const { credentialId } = connections.david;
    const seen: string[] = [];
    const get = vi.spyOn(relay!.agentDirectories, 'get').mockImplementation(() => {
      const visibility = seen.length === 0 ? 'organization' : 'restricted';
      seen.push(visibility);
      return directory(visibility);
    });
    onTestFinished(() => get.mockRestore());
    const cut = await callWith(limited.david.organization, 'hebra_read_note', { id: NOTE, space: SPACES.abierto.spaceId });
    expect(seen).toEqual(['organization', 'restricted']);
    expect(cut).toMatchObject(DENIED);
    expect(cut.text).not.toContain(markOf('abierto'));
    expect(relay!.agentSpaces.get(credentialId)).toHaveLength(5);
  });

  it('retirar la concesión o apagar el espacio vale desde la llamada siguiente', async () => {
    const args = { id: NOTE, space: SPACES.abierto.spaceId };
    const client = limited.david.organization;
    expect((await callWith(client, 'hebra_read_note', args)).isError).toBe(false);
    relay!.agentSpaces.set(connections.david.credentialId, []);
    const denied = await callWith(client, 'hebra_read_note', args);
    expect(denied).toMatchObject(DENIED);
    expect(denied.text).not.toContain(markOf('abierto'));
    expect((await callWith(client, 'hebra_list_spaces')).value.spaces)
      .toEqual([expect.objectContaining({ spaceId: SPACES.abierto.spaceId, granted: false })]);
  });

  /** Un cliente con una credencial de notas (D32) pedida a `/token` con la conexión limitada `source`. */
  async function connectToNotes(source: IssuedTokens, noteIds: string[]): Promise<Client> {
    const origin = `http://127.0.0.1:${handle!.port}`;
    const response = await fetch(`${origin}/token`, { method: 'POST', body: new URLSearchParams({
      grant_type: TOKEN_EXCHANGE_GRANT, client_id: DCR_CLIENT_ID, subject_token: source.accessToken,
      subject_token_type: 'urn:ietf:params:oauth:token-type:access_token', scope: noteScope(noteIds) }) });
    const client = await connectHttpClient(origin, (await response.json() as { access_token: string }).access_token);
    onTestFinished(() => client.close());
    return client;
  }

  it('credencial de notas de una organización: su nota en el espacio abierto, y nada más de ninguna parte', async () => {
    const other = 'eeeeeeee-eeee-4eee-8eee-000000000002';
    await postSpaceNote(SPACES.abierto, other, '# MARCA_OTRA_NOTA');
    const space = SPACES.abierto.spaceId;
    const client = await connectToNotes(limitedTokens.david.organization, [NOTE, personalNote]);
    expect((await callWith(client, 'hebra_read_note', { id: NOTE, space })).value.body).toContain(markOf('abierto'));
    // La conexión de la que sale sí lee la otra: ha llegado, y la rechaza el límite.
    expect((await callWith(limited.david.organization, 'hebra_read_note', { id: other, space })).value.body).toContain('MARCA_OTRA_NOTA');
    expect(await callWith(client, 'hebra_read_note', { id: other, space }))
      .toEqual(await callWith(client, 'hebra_read_note', { id: 'ffffffff-ffff-4fff-8fff-ffffffffffff', space }));
    const listed = await callWith(client, 'hebra_list_notes', { space });
    expect(listed.value.notes.map((note: Value) => note.id)).toEqual([NOTE]);
    // Nombrar una nota no abre lo que la conexión no alcanza: ni otro espacio, ni lo personal.
    expect(await callWith(client, 'hebra_read_note', { id: NOTE, space: SPACES.restringido.spaceId })).toMatchObject(DENIED);
    expect(await callWith(client, 'hebra_read_note', { id: personalNote })).toMatchObject(DENIED);
    expect((await callWith(client, 'hebra_list_spaces')).value.spaces.map((one: Value) => one.spaceId)).toEqual([space]);
  });

  it('credencial de notas personal: su nota, y ningún espacio', async () => {
    const client = await connectToNotes(limitedTokens.david.personal, [personalNote, NOTE]);
    expect((await callWith(client, 'hebra_read_note', { id: personalNote })).value.body).toContain(PERSONAL_MARK);
    expect((await callWith(client, 'hebra_list_notes', { limit: 100 })).value.notes.map((note: Value) => note.id)).toEqual([personalNote]);
    expect(await callWith(client, 'hebra_read_note', { id: NOTE, space: SPACES.abierto.spaceId })).toMatchObject(DENIED);
  });

  it('un relé que no dice la visibilidad, o sin directorio, no deja leer ningún espacio; lo demás sigue', async () => {
    const { credentialId } = connections.david;
    const args = { id: NOTE, space: SPACES.abierto.spaceId };
    const silent = directory();
    for (const organization of silent.organizations) {
      for (const space of organization.spaces) delete (space as { visibility?: string }).visibility;
    }
    relay!.agentDirectories.set(credentialId, silent);
    expect(await callWith(limited.david.organization, 'hebra_read_note', args)).toMatchObject(DENIED);
    relay!.agentDirectories.delete(credentialId);
    expect(await callWith(limited.david.organization, 'hebra_read_note', args))
      .toMatchObject({ isError: true, value: { error: 'organizations_unavailable' } });
    expect((await callWith(limited.david.personal, 'hebra_read_note', { id: personalNote })).isError).toBe(false);
    expect((await call('david', 'hebra_read_note', args)).isError).toBe(false);
  });
});
