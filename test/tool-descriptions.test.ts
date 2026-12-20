/**
 * Lo que las descripciones de las herramientas prometen al agente tiene que ser lo que hace el
 * código: los topes reales de la vuelta atrás de un reemplazo (MCP-03) y el `operationId` de
 * `hebra_create_note` (MCP-01).
 */
import { afterEach, describe, expect, it } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { buildMcpServer } from '../src/server/build-server';
import {
  FILE_PREVIOUS_MAX_BYTES,
  FILE_PREVIOUS_MAX_ENTRIES,
  FILE_PREVIOUS_TTL_MS
} from '../src/store/file-previous';
import { buildTestContext, type TestContext } from './fixtures/test-context';

describe('descripciones de las herramientas', () => {
  let test: TestContext | undefined;
  let client: Client | undefined;
  afterEach(async () => {
    await client?.close();
    await test?.close();
    test = undefined;
    client = undefined;
  });

  async function listTools() {
    test = await buildTestContext();
    const server = buildMcpServer(test.serverContext, '9.9.9');
    client = new Client({ name: 'test', version: '0.0.0' });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
    return (await client.listTools()).tools;
  }

  it('hebra_replace_file_text dice los topes reales de la vuelta atrás (MCP-03)', async () => {
    const tool = (await listTools()).find(({ name }) => name === 'hebra_replace_file_text');
    expect(FILE_PREVIOUS_TTL_MS).toBe(7 * 24 * 60 * 60 * 1000);
    expect(FILE_PREVIOUS_MAX_ENTRIES).toBe(200);
    expect(FILE_PREVIOUS_MAX_BYTES).toBe(50_000_000);
    expect(tool?.description).toContain('7 días');
    expect(tool?.description).toContain('200 entradas');
    expect(tool?.description).toContain('50 MB');
  });

  it('hebra_create_note lleva operationId opcional y lo explica (MCP-01)', async () => {
    const tool = (await listTools()).find(({ name }) => name === 'hebra_create_note');
    const schema = tool?.inputSchema as { properties: Record<string, unknown>; required?: string[] };
    expect(schema.properties).toHaveProperty('operationId');
    expect(schema.required ?? []).not.toContain('operationId');
    expect(tool?.description).toContain('operationId');
    expect(tool?.description).toContain('replayed');
  });
});
