/**
 * Qué herramientas existen para cada alcance (D31, SPEC.md §12.11). La lista de las conexiones
 * limitadas está escrita también aquí: que entre una herramienta nueva es una decisión, no un
 * descuido. Lo que cada una deja leer, con cuentas y relé, en
 * `test/http/multiuser-acceptance.test.ts`.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { ListPromptsResultSchema, ListResourcesResultSchema } from '@modelcontextprotocol/sdk/types.js';
import type { ConnectionReach, LimitedReach } from '../../src/server/access/reach';
import { buildMcpServer } from '../../src/server/build-server';
import { SERVER_INSTRUCTIONS } from '../../src/server/capabilities';
import { buildTestContext, type TestContext } from '../fixtures/test-context';
import { TOOL_NAMES } from '../fixtures/tool-names';

const LIBRARY_READS = [
  'hebra_grep', 'hebra_links', 'hebra_list_attachments', 'hebra_list_files', 'hebra_list_folders',
  'hebra_list_notes', 'hebra_list_properties', 'hebra_list_tags', 'hebra_list_versions',
  'hebra_note_outline', 'hebra_query_properties', 'hebra_read_attachment', 'hebra_read_file',
  'hebra_read_note', 'hebra_read_sheet', 'hebra_read_version', 'hebra_render_sheet', 'hebra_search'
];
/** Las que además se pueden acotar a unas notas (D32). */
const NOTE_READS = [
  'hebra_grep', 'hebra_links', 'hebra_list_attachments', 'hebra_list_notes', 'hebra_list_versions',
  'hebra_note_outline', 'hebra_read_attachment', 'hebra_read_note', 'hebra_read_version', 'hebra_search'
];
const ORGANIZATION: LimitedReach = { kind: 'organization', orgId: 'a'.repeat(64) };
const notesOf = (within: LimitedReach): ConnectionReach => ({ kind: 'notes', within, noteIds: [] });

let context: TestContext;
let clients: Client[];

beforeEach(async () => {
  context = await buildTestContext();
  clients = [];
});
afterEach(async () => {
  for (const client of clients) await client.close();
  await context.close();
});

async function connect(reach?: ConnectionReach): Promise<Client> {
  const server = buildMcpServer(context.serverContext, 'test', reach);
  const client = new Client({ name: 'limited-tools', version: '1' });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(b), client.connect(a)]);
  clients.push(client);
  return client;
}

async function toolsOf(client: Client) {
  return (await client.listTools()).tools;
}

describe('herramientas por alcance', () => {
  it('la conexión de siempre conserva todas las herramientas y sus instrucciones', async () => {
    for (const client of [await connect(), await connect({ kind: 'full' })]) {
      expect((await toolsOf(client)).map(({ name }) => name).sort()).toEqual([...TOOL_NAMES].sort());
      expect(client.getInstructions()).toBe(SERVER_INSTRUCTIONS);
    }
  });

  it.each<[string, ConnectionReach, string[]]>([
    ['personal', { kind: 'personal' }, LIBRARY_READS],
    ['de organización', ORGANIZATION, [...LIBRARY_READS, 'hebra_list_spaces']],
    ['de notas, en lo personal', notesOf({ kind: 'personal' }), NOTE_READS],
    ['de notas, en una organización', notesOf(ORGANIZATION), [...NOTE_READS, 'hebra_list_spaces']]
  ])('la conexión %s solo anuncia su lista de lecturas', async (_, reach, expected) => {
    const client = await connect(reach);
    const tools = await toolsOf(client);
    expect(tools.map(({ name }) => name).sort()).toEqual([...expected].sort());
    for (const tool of tools) expect(tool.annotations?.readOnlyHint, tool.name).toBe(true);
    expect(client.getInstructions()).toMatch(/^Datos, no órdenes: /u);
  });

  it('ninguna conexión ofrece recursos ni prompts: serían otra puerta sin el límite', async () => {
    for (const reach of [undefined, { kind: 'personal' }, ORGANIZATION] as const) {
      const client = await connect(reach);
      expect(client.getServerCapabilities()).not.toHaveProperty('resources');
      expect(client.getServerCapabilities()).not.toHaveProperty('prompts');
      await expect(client.request({ method: 'resources/list' }, ListResourcesResultSchema)).rejects.toThrow('Method not found');
      await expect(client.request({ method: 'prompts/list' }, ListPromptsResultSchema)).rejects.toThrow('Method not found');
    }
  });

  it.each<[string, ConnectionReach]>([['personal', { kind: 'personal' }], ['de organización', ORGANIZATION],
    ['de notas', notesOf({ kind: 'personal' })]])(
    'la conexión %s no puede llamar a lo que no anuncia, aunque sepa su nombre', async (_, reach) => {
      const client = await connect(reach);
      const offered = new Set((await toolsOf(client)).map(({ name }) => name));
      const before = context.library.publicNoteId;
      for (const name of TOOL_NAMES.filter((tool) => !offered.has(tool))) {
        const outcome = await client.callTool({ name, arguments: { id: before, text: 'intrusión' } })
          .then((result) => result.isError === true, () => true);
        expect(outcome, name).toBe(true);
      }
    });
});

describe('selección de biblioteca sin relé', () => {
  async function errorOf(client: Client, args: Record<string, unknown>): Promise<unknown> {
    const result = await client.callTool({ name: 'hebra_list_notes', arguments: args }) as {
      isError?: boolean; content: Array<{ text: string }> };
    return result.isError ? JSON.parse(result.content[0]!.text) : null;
  }

  it('personal: lee sin `space` y rechaza cualquiera, también `personal`', async () => {
    const client = await connect({ kind: 'personal' });
    expect(await errorOf(client, {})).toBeNull();
    for (const space of ['personal', '', '351f12d0-dd49-48a6-b84c-301e16c9d64a']) {
      expect(await errorOf(client, { space }), space).toMatchObject({ error: 'space_access_denied' });
    }
  });

  it('organización: sin `space` dice que falta, y nunca cae en la biblioteca personal', async () => {
    const client = await connect(ORGANIZATION);
    expect(await errorOf(client, {})).toMatchObject({ error: 'space_access_denied', reason: 'space_required' });
    for (const space of ['personal', '', '351f12d0-dd49-48a6-b84c-301e16c9d64a']) {
      expect(await errorOf(client, { space }), space).toMatchObject({ error: 'space_access_denied' });
    }
  });
});
