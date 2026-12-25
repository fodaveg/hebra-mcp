/**
 * El índice donde busca una credencial de notas (SPEC.md §12.12): que sigue a la biblioteca, que no
 * guarda texto más de la cuenta y que no pasa de su tamaño. Que da lo mismo que el motor sobre la
 * biblioteca entera, en `only-ids.node.test.ts`.
 */
import type { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { NotesScope, SearchFilters } from '../../src/hebra';
import { resolveToolContext } from '../../src/server/context';
import { runSearch } from '../../src/server/tools/search';
import {
  NOTE_INDEX_IDLE_MS,
  NOTE_INDEX_MAX_TEXT_BYTES,
  NoteSearchIndexes
} from '../../src/store/note-search-index';
import { NOTE_BODY_MAX_BYTES } from '../../src/store/writes';
import { auditHarness, createNote, lockedBody, saveBody } from '../privacy/audit-harness';

const OPEN = { privateFolders: [], privateTags: [] };

async function library() {
  return auditHarness(async (engine) => {
    const folder = await engine.folderCreate(null, 'Cantera');
    const first = await createNote(engine, folder.id, '# Primera\nzafiro #joya\n');
    const second = await createNote(engine, null, '# Segunda\nzafiro y rubí [[Primera]]\n');
    return { folder: folder.id, first: first.id, second: second.id };
  }, OPEN);
}

let h: Awaited<ReturnType<typeof library>>;
let indexes: NoteSearchIndexes;
let reads: number;

/** Unos índices sobre la biblioteca que cuentan sus lecturas. */
function librarySearch(maxKeptBytes?: number): NoteSearchIndexes {
  const { db } = h.port as unknown as { db: DatabaseSync };
  return new NoteSearchIndexes(async (operation) => {
    reads += 1;
    return operation(db);
  }, maxKeptBytes);
}

beforeEach(async () => {
  h = await library();
  reads = 0;
  indexes = librarySearch();
});
afterEach(async () => {
  vi.useRealTimers();
  indexes.close();
  await h.close();
});

/** Los títulos que casan, buscando entre `ids`. */
async function titles(
  query: string,
  { ids = [h.extra.first, h.extra.second], list = [h.extra.first, h.extra.second], filters = null, scope = null }: {
    ids?: string[]; list?: string[]; filters?: SearchFilters | null; scope?: NotesScope | null } = {}
): Promise<string[]> {
  const page = await indexes.search({ list, ids }, { query, cursor: null, limit: 50, filters, scope });
  return page.items.map(({ title }) => title).sort();
}

describe('sigue a la biblioteca', () => {
  it('una nota editada se busca por lo nuevo y no por lo viejo, y la que no cambió no se vuelve a leer', async () => {
    expect(await titles('zafiro')).toEqual(['Primera', 'Segunda']);
    reads = 0;
    expect(await titles('zafiro')).toEqual(['Primera', 'Segunda']);
    expect(reads).toBe(1);
    await h.mutate((engine) => saveBody(engine, h.extra.first, '# Primera\ngranate #tallada\n'));
    expect(await titles('zafiro')).toEqual(['Segunda']);
    expect(reads).toBe(3);
    expect(await titles('ranat')).toEqual(['Primera']);
    expect(await titles('', { filters: { tags: ['joya'] } })).toEqual([]);
    expect(await titles('', { filters: { tags: ['tallada'] } })).toEqual(['Primera']);
  });

  it('una nota que cambia de carpeta sale en la nueva', async () => {
    const scope: NotesScope = { kind: 'folder', folderId: h.extra.folder };
    expect(await titles('zafiro', { scope })).toEqual(['Primera']);
    await h.mutate(async (_engine, _library, db) => {
      db.prepare('UPDATE notes SET folder_id = ? WHERE id = ?').run(h.extra.folder, h.extra.second);
    });
    expect(await titles('zafiro', { scope })).toEqual(['Primera', 'Segunda']);
  });

  it('la que va a la papelera, se bloquea o deja de poder verse sale del índice', async () => {
    expect(await titles('zafiro')).toHaveLength(2);
    expect(await titles('zafiro', { ids: [h.extra.second] })).toEqual(['Segunda']);
    await h.mutate((engine) => saveBody(engine, h.extra.first, lockedBody('Primera', [])));
    expect(await titles('primera')).toEqual(['Segunda']);
    await h.mutate(async (_engine, _library, db) => {
      db.prepare('UPDATE notes SET trashed_at = 1 WHERE id = ?').run(h.extra.second);
    });
    expect(await titles('zafiro')).toEqual([]);
  });

  it('una privada o bloqueada de la credencial no entra en él', async () => {
    await h.mutate((engine) => saveBody(engine, h.extra.second, lockedBody('Zafiro cerrado', [])));
    const search = vi.spyOn(h.port, 'search');
    const ctx = await resolveToolContext({ ...h.serverContext,
      privacyConfig: { privateFolders: [['cantera']], privateTags: [], onlyNoteIds: [h.extra.first, h.extra.second] } });
    expect((await runSearch(ctx, { query: 'zafiro' })).results).toEqual([]);
    expect(search.mock.calls[0]![5]!.among!.ids).toEqual([]);
  });
});

describe('cuánto vive y cuánto ocupa', () => {
  it('se cierra pasado el plazo sin búsquedas, que cada búsqueda renueva', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    await titles('zafiro');
    vi.advanceTimersByTime(NOTE_INDEX_IDLE_MS - 1);
    await titles('zafiro');
    vi.advanceTimersByTime(NOTE_INDEX_IDLE_MS - 1);
    expect(indexes.size).toBe(1);
    vi.advanceTimersByTime(1);
    expect(indexes.size).toBe(0);
    expect(await titles('zafiro')).toHaveLength(2);
  });

  it('al cerrar el almacén no queda ninguno, ni el que se estaba usando', async () => {
    await titles('zafiro');
    const running = titles('zafiro', { list: [h.extra.first], ids: [h.extra.first] });
    indexes.close();
    await running;
    expect(indexes.size).toBe(0);
  });

  it('cerrar el puerto cierra los suyos', async () => {
    const { noteIndexes } = h.port as unknown as { noteIndexes: NoteSearchIndexes };
    const own = [h.extra.first];
    await h.port.search('zafiro', null, 5, null, null, { among: { list: own, ids: own } });
    expect(noteIndexes.size).toBe(1);
    await h.restart();
    expect(noteIndexes.size).toBe(0);
  });

  it('cada lista tiene el suyo, y por encima del tope se cierra el que hace más que no se usa', async () => {
    const lists = [[h.extra.first], [h.extra.second], [h.extra.first, h.extra.second]].map((list) => ({ list, ids: list }));
    // Caben dos: cada uno ocupa algo menos de medio MiB, casi todo del esquema.
    indexes = librarySearch(1024 * 1024);
    for (const notes of [lists[0]!, lists[1]!, lists[0]!, lists[2]!]) await titles('zafiro', notes);
    expect(indexes.size).toBe(2);
    const readsOf = async (notes: (typeof lists)[number]) => {
      reads = 0;
      await titles('zafiro', notes);
      return reads;
    };
    // El de `lists[0]` se usó después que el de `lists[1]`: sigue, y el otro se vuelve a construir.
    expect(await readsOf(lists[0]!)).toBe(1);
    expect(await readsOf(lists[1]!)).toBe(2);
  });

  it('con demasiado texto da un error que lo dice, sin indexar nada', async () => {
    const count = Math.ceil(NOTE_INDEX_MAX_TEXT_BYTES / NOTE_BODY_MAX_BYTES) + 1;
    const own = await h.mutate(async (engine) => {
      const ids: string[] = [];
      for (let index = 0; index < count; index += 1) {
        ids.push((await createNote(engine, null, `# Llena ${index}\n${'a'.repeat(NOTE_BODY_MAX_BYTES - 100)}`)).id);
      }
      return ids;
    });
    const ctx = await resolveToolContext({ ...h.serverContext, privacyConfig: { ...OPEN, onlyNoteIds: own } });
    await expect(runSearch(ctx, { query: 'llena' })).rejects.toMatchObject({ code: 'invalid_input',
      extra: { field: 'noteIds', limit: NOTE_INDEX_MAX_TEXT_BYTES, unit: 'bytes' } });
    const { noteIndexes } = h.port as unknown as { noteIndexes: NoteSearchIndexes };
    expect(noteIndexes.size).toBe(0);
  });
});
