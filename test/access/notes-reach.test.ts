/**
 * Una credencial de notas (D32, SPEC.md §12.12) solo deja leer las suyas, por cualquiera de sus
 * herramientas. Cada sonda se lanza también con la conexión entera, donde sí saca la nota de fuera:
 * así la prueba no puede pasar por preguntar mal. Cómo se pide y cómo muere la credencial, en
 * `test/http/oauth-notes.test.ts`.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { hasPrivates } from '../../src/privacy/config';
import { FULL_REACH, type ConnectionReach } from '../../src/server/access/reach';
import { NOTE_BOUND_BY_TOOL } from '../../src/server/access/note-tools';
import { notesAccess } from '../../src/server/access/notes-access';
import { fullAccess } from '../../src/server/access/full-access';
import { buildMcpServer } from '../../src/server/build-server';
import { buildTestContext, type TestContext } from '../fixtures/test-context';
import { ATTACHMENT_TEXT, VERSIONED_OLD_BODY, type TestLibrary } from '../fixtures/test-library';
import { TOOL_NAMES } from '../fixtures/tool-names';
import { createNote, lockedBody, withEngine } from '../privacy/audit-harness';

const MISSING = 'ffffffff-ffff-4fff-8fff-ffffffffffff';
type Args = Record<string, unknown>;

/** Por herramienta: una llamada que sin el límite saca algo de una nota de fuera, y ese algo. */
const LEAKS: Record<string, (library: TestLibrary) => { args: Args; leak: string }> = {
  hebra_search: (l) => ({ args: { query: 'Texto normal' }, leak: l.publicNote2Id }),
  hebra_grep: (l) => ({ args: { pattern: 'Segunda redacción' }, leak: l.versionedNoteId }),
  hebra_list_notes: (l) => ({ args: { limit: 100 }, leak: l.publicNote2Id }),
  hebra_read_note: (l) => ({ args: { id: l.publicNote2Id }, leak: 'Texto normal' }),
  hebra_note_outline: (l) => ({ args: { id: l.publicNote2Id }, leak: 'Nota pública 2' }),
  // La nota es de las suyas; enlaza a otra que no.
  hebra_links: (l) => ({ args: { id: l.linkingNoteId }, leak: l.publicNoteId }),
  hebra_list_versions: (l) => ({ args: { id: l.versionedNoteId }, leak: '"versionId"' }),
  hebra_read_version: (l) => ({
    args: { id: l.versionedNoteId, versionId: l.versionedNoteVersionId }, leak: 'Primera redacción' }),
  hebra_list_attachments: (l) => ({ args: { id: l.attachmentsNoteId }, leak: l.attachments.text }),
  hebra_read_attachment: (l) => ({
    args: { id: l.attachmentsNoteId, attachmentId: l.attachments.text }, leak: 'Lista de la compra' })
};

let context: TestContext;
let library: TestLibrary;
let clients: Client[];

beforeEach(async () => {
  context = await buildTestContext();
  library = context.library;
  clients = [];
});
afterEach(async () => {
  for (const client of clients) await client.close();
  await context.close();
});

async function connect(reach: ConnectionReach): Promise<Client> {
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'notes-reach', version: '1' });
  await Promise.all([buildMcpServer(context.serverContext, 'test', reach).connect(b), client.connect(a)]);
  clients.push(client);
  return client;
}

const connectTo = (...noteIds: string[]) => connect({ kind: 'notes', within: { kind: 'personal' }, noteIds });

async function call(client: Client, name: string, args: Args): Promise<{ failed: boolean; text: string }> {
  const result = await client.callTool({ name, arguments: args }) as CallToolResult;
  return { failed: result.isError === true, text: JSON.stringify(result.content) };
}

describe('clasificación de las herramientas', () => {
  it('todas están clasificadas, y cada una acotada tiene aquí su sonda', () => {
    expect(Object.keys(NOTE_BOUND_BY_TOOL).sort()).toEqual([...TOOL_NAMES]);
    const bounded = Object.keys(NOTE_BOUND_BY_TOOL).filter((tool) => NOTE_BOUND_BY_TOOL[tool] === 'bounded');
    // `hebra_list_spaces` no enseña notas; lo que sí enseña se prueba en `multiuser-acceptance`.
    expect(bounded.sort()).toEqual([...Object.keys(LEAKS), 'hebra_list_spaces'].sort());
  });

  it('una herramienta sin clasificar no se ofrece, aunque la conexión de origen la tenga', () => {
    const access = notesAccess({ ...fullAccess(context.serverContext), offers: () => true }, []);
    expect(access.offers('hebra_read_note')).toBe(true);
    for (const tool of ['hebra_nueva', 'constructor', 'hebra_edit_note']) expect(access.offers(tool), tool).toBe(false);
  });
});

describe('las notas de fuera no existen', () => {
  it.each(Object.keys(LEAKS))('%s no deja salir nada de ellas', async (tool) => {
    const { args, leak } = LEAKS[tool]!(library);
    expect((await call(await connect(FULL_REACH), tool, args)).text).toContain(leak.replaceAll('"', '\\"'));
    const limited = await call(await connectTo(library.linkingNoteId), tool, args);
    expect(limited.text).not.toContain(leak.replaceAll('"', '\\"'));
  });

  it('por su id o por su título, el mismo error que una inexistente', async () => {
    const client = await connectTo(library.linkingNoteId);
    const extra: Record<string, Args> = {
      hebra_read_version: { versionId: library.versionedNoteVersionId },
      hebra_read_attachment: { attachmentId: library.attachments.text }
    };
    for (const tool of ['hebra_read_note', 'hebra_note_outline', 'hebra_links', 'hebra_list_versions',
      'hebra_read_version', 'hebra_list_attachments', 'hebra_read_attachment']) {
      const absent = await call(client, tool, { ...extra[tool], id: MISSING });
      expect(absent, tool).toMatchObject({ failed: true, text: expect.stringContaining('not_found') });
      for (const id of [library.versionedNoteId, library.attachmentsNoteId]) {
        expect(await call(client, tool, { ...extra[tool], id }), tool).toEqual(absent);
      }
    }
    expect(await call(client, 'hebra_read_note', { title: library.publicNoteTitle }))
      .toEqual(await call(client, 'hebra_read_note', { title: 'No hay ninguna así' }));
  });

  it('listar enseña las suyas y solo las suyas', async () => {
    const own = [library.linkingNoteId, library.versionedNoteId];
    const client = await connectTo(...own);
    const listed = JSON.parse((JSON.parse((await call(client, 'hebra_list_notes', { limit: 100 })).text) as
      Array<{ text: string }>)[0]!.text) as { notes: Array<{ id: string }> };
    expect(listed.notes.map(({ id }) => id).sort()).toEqual(own.sort());
  });

  it('una copia de conflicto no nombra la nota de la que sale', async () => {
    const args = { id: library.conflictCopyId };
    const copy = await call(await connectTo(library.conflictCopyId), 'hebra_read_note', args);
    expect(copy.failed).toBe(false);
    expect(copy.text).not.toContain(library.publicNoteId);
  });

  it('sin ninguna nota no se lee nada', async () => {
    expect((await call(await connectTo(), 'hebra_read_note', { id: library.linkingNoteId })).failed).toBe(true);
  });
});

describe('las suyas se leen enteras', () => {
  it('cuerpo, versiones y adjuntos', async () => {
    const client = await connectTo(library.versionedNoteId, library.attachmentsNoteId);
    const version = await call(client, 'hebra_read_version',
      { id: library.versionedNoteId, versionId: library.versionedNoteVersionId });
    expect(version.text).toContain(VERSIONED_OLD_BODY.split('\n')[2]);
    // También en la biblioteca personal, donde nadie dice quién editó, pedirlo es un error (§12.12);
    // con la conexión entera se ignora, como siempre.
    const authored = { id: library.versionedNoteId, versionId: library.versionedNoteVersionId, authors: true };
    expect(await call(client, 'hebra_read_version', authored))
      .toMatchObject({ failed: true, text: expect.stringContaining('invalid_input') });
    expect((await call(await connect(FULL_REACH), 'hebra_read_version', authored)).failed).toBe(false);
    const attachment = await call(client, 'hebra_read_attachment',
      { id: library.attachmentsNoteId, attachmentId: library.attachments.text });
    expect(attachment.text).toContain(ATTACHMENT_TEXT.split('\n')[0]);
  });

  it('un adjunto que también usa una nota de fuera se lee igual, sin delatarla', async () => {
    const client = await connectTo(library.attachmentsNoteId);
    const args = { id: library.attachmentsNoteId, attachmentId: library.attachments.text };
    const alone = [await call(client, 'hebra_read_attachment', args), await call(client, 'hebra_list_attachments', args)];
    const shared = await call(await connect(FULL_REACH), 'hebra_append_to_note',
      { id: library.publicNote2Id, text: `![[sha256:${library.attachments.text}|copia.txt]]` });
    expect(shared.failed).toBe(false);
    expect([await call(client, 'hebra_read_attachment', args), await call(client, 'hebra_list_attachments', args)])
      .toEqual(alone);
    expect(alone[0]!.failed).toBe(false);
  });
});

describe('una nota bloqueada de fuera', () => {
  // Sin etiquetas privadas, que ocultan toda bloqueada: aquí solo está fuera de la lista.
  beforeEach(async () => {
    await context.close();
    context = await buildTestContext({ privateFolders: [['diario']], privateTags: [] });
    library = context.library;
  });

  it('no tapa un adjunto propio con los bytes de un fichero suelto', async () => {
    const client = await connectTo(library.attachmentsNoteId);
    const args = { id: library.attachmentsNoteId, attachmentId: library.attachments.png };
    await withEngine(context.sqlitePath, async (engine) => {
      await engine.fileCreate(null, 'foto.png', library.attachments.png);
      await createNote(engine, null, lockedBody('Cerrada', []));
    });
    expect((await call(client, 'hebra_read_attachment', args)).failed).toBe(false);
  });
});

describe('el límite se suma a los demás', () => {
  it('una nota privada sigue oculta aunque esté en la lista', async () => {
    for (const id of [library.privateFolderNoteId, library.privateTagNoteId]) {
      expect((await call(await connectTo(id), 'hebra_read_note', { id })).text).toContain('not_found');
    }
  });

  it('vale igual con `config.json` releído en cada llamada', async () => {
    const config = context.serverContext.privacyConfig;
    context.serverContext.privacyConfigSource = { current: async () => config };
    const client = await connectTo(library.linkingNoteId);
    expect((await call(client, 'hebra_read_note', { id: library.linkingNoteId })).failed).toBe(false);
    expect((await call(client, 'hebra_read_note', { id: library.publicNote2Id })).text).toContain('not_found');
  });

  it('cuenta como algo que ocultar: apaga la búsqueda por ficheros incrustados', () => {
    const open = { privateFolders: [], privateTags: [] };
    expect(hasPrivates(open)).toBe(false);
    expect(hasPrivates({ ...open, onlyNoteIds: [library.linkingNoteId] })).toBe(true);
  });
});
