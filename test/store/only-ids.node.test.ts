/**
 * Listar, buscar y pedir retroenlaces de unas notas concretas (`onlyIds`, la credencial de notas de
 * SPEC.md §12.12). El motor no admite la lista en `notesPage` ni en `search`: aquí se compara con lo
 * que él da sobre toda la biblioteca quedándose con esas notas, y se cuenta que con ella no se le
 * piden páginas de lo de fuera, porque lo que tardase contaría cuántas notas de fuera casan.
 */
import type { DatabaseSync } from 'node:sqlite';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { NotesPage, NotesScope, SearchFilters, SearchPage, SqliteLibraryEngine } from '../../src/hebra';
import { resolveToolContext } from '../../src/server/context';
import { runGrep } from '../../src/server/tools/grep';
import { runLinks } from '../../src/server/tools/links';
import { runListNotes } from '../../src/server/tools/list-notes';
import { runSearch } from '../../src/server/tools/search';
import { auditHarness, createNote, lockedBody, saveBody } from '../privacy/audit-harness';

const COLUMNS_BY_NOTE: Record<number, string> = {
  0: 'favorite = 1',
  2: `favorite = 1, pinned_in = '["root"]'`,
  4: 'archived_at = 50',
  5: 'archived_at = 50',
  6: 'archived_at = 90',
  8: `conflict_of = 'otra'`
};

/** Notas de todas las clases, por parejas iguales: una dentro de la lista y otra fuera. */
async function library() {
  return auditHarness(async (engine, { folders }, db) => {
    const target = await createNote(engine, null, '# Destino\ncuerpo\n');
    const trashed = await engine.folderCreate(null, 'Tirada');
    const bodies: Array<[string | null, string]> = [
      [null, '# Garbanzos uno\ngarbanzos [[Destino]] #cocina/legumbre\n'],
      [folders.proyectos, `# Garbanzos dos\nmuchos garbanzos con sal [[id:${target.id}]] #cocina\n`],
      [folders.proyectos, '---\nciudad: Cádiz\n---\n# Lentejas siete\nlentejas y garbanzos\n'],
      [null, '# Potaje\nvisible %%oculto garbanzos%% y garbanzos fuera\n'],
      [null, '# Sin nada\nnada que casar [[Destino]]\n'],
      [trashed.id, '# Garbanzos en una carpeta de la papelera\ngarbanzos\n'],
      [null, '# Garbanzos cerrados\nse bloquea\n']
    ];
    const pairs: string[] = [];
    for (const [folderId, body] of bodies) {
      for (let copy = 0; copy < 2; copy += 1) pairs.push((await createNote(engine, folderId, body)).id);
    }
    for (const id of pairs.slice(-2)) await saveBody(engine, id, lockedBody('Garbanzos cerrados', []));
    // De dos en dos con la misma fecha: el desempate por id también cuenta.
    for (const [index, id] of pairs.entries()) {
      const columns = [`updated_at = ${1_000 + Math.floor(index / 4)}`, COLUMNS_BY_NOTE[index]].filter(Boolean);
      db.prepare(`UPDATE notes SET ${columns.join(', ')} WHERE id = ?`).run(id);
    }
    // Una nota viva en una carpeta de la papelera cuenta como de la raíz.
    db.prepare('UPDATE folders SET trashed_at = 1 WHERE id = ?').run(trashed.id);
    // Uno de cada tres fuera: ni toda la pareja ni siempre la misma mitad.
    return { target: target.id, proyectos: folders.proyectos, own: [target.id, ...pairs.filter((_, index) => index % 3 !== 1)] };
  }, { privateFolders: [], privateTags: [] });
}

let h: Awaited<ReturnType<typeof library>>;
let engine: SqliteLibraryEngine;
beforeAll(async () => {
  h = await library();
  engine = (h.port as unknown as { engine: SqliteLibraryEngine }).engine;
});
afterAll(() => h.close());

/** Todas las páginas de `limit` en `limit`; cada una llena menos la última. */
async function walk<Page extends NotesPage | SearchPage>(
  limit: number,
  fetch: (cursor: string | null) => Promise<Page>
): Promise<Page['items'][number][]> {
  const items: Page['items'][number][] = [];
  let cursor: string | null = null;
  do {
    const page: Page = await fetch(cursor);
    items.push(...page.items);
    if (page.nextCursor) expect(page.items).toHaveLength(limit);
    // Una página que no avanza falla aquí en vez de repetirse sin fin.
    expect(page.nextCursor ?? 'fin').not.toBe(cursor);
    cursor = page.nextCursor;
  } while (cursor);
  return items;
}

const ownOf = <Item extends { id: string }>(items: readonly Item[]) => items.filter(({ id }) => h.extra.own.includes(id));

describe('con `onlyIds` sale lo mismo que da el motor, solo de esas notas', () => {
  const scopes: Array<[string, () => NotesScope]> = [
    ['todas', () => ({ kind: 'all' })],
    ['una carpeta', () => ({ kind: 'folder', folderId: h.extra.proyectos })],
    ['la raíz', () => ({ kind: 'folder', folderId: 'root' })],
    ['la raíz con subcarpetas', () => ({ kind: 'folder', folderId: 'root', subfolders: true })],
    ['una carpeta con subcarpetas', () => ({ kind: 'folder', folderId: h.extra.proyectos, subfolders: true })],
    ['una etiqueta con descendientes', () => ({ kind: 'tag', tag: 'cocina' })],
    ['las archivadas', () => ({ kind: 'archive' })]
  ];

  it.each(scopes)('listar: %s', async (_name, scopeOf) => {
    const scope = scopeOf();
    const whole = engine.notesPageKeyed(null, 200, scope);
    const expected = ownOf(whole.items);
    expect(expected.length).toBeGreaterThan(1);
    expect(expected.length).toBeLessThan(whole.items.length);
    for (const limit of [1, 2, 200]) {
      const listed = await walk(limit, (cursor) => h.port.notesPage(cursor, limit, scope, h.extra.own));
      expect(listed).toMatchObject(expected);
      expect(listed.map(({ pinned }) => pinned)).toEqual(expected.map(({ pinned }) => pinned));
    }
    const first = await h.port.notesPage(null, 1, scope, h.extra.own);
    expect(first.nextCursor).toBe(whole.itemCursors[whole.items.findIndex(({ id }) => id === expected[0]!.id)]);
  });

  it('un ámbito que ninguna herramienta pide es un error, no una lista vacía', async () => {
    await expect(h.port.notesPage(null, 1, { kind: 'trash' }, h.extra.own)).rejects.toThrow('trash');
  });

  const filters: Array<[string, SearchFilters | null]> = [
    ['sin filtros', null],
    ['etiqueta', { tags: ['cocina'] }],
    ['clave', { props: [{ key: 'ciudad', value: null }] }],
    ['clave y valor', { props: [{ key: 'ciudad', value: 'cadiz' }] }],
    ['enlace', { linksTo: ['destino'] }],
    ['enlace a un título que no existe', { linksTo: ['no existe'] }],
    ['solo título', { titleOnly: true }]
  ];
  const queries = ['garbanzos', 'garb', 'arbanz', 'garbanzos -siete', 'arbanz -iete', 'garbanzos -(', 'potaje', 'oculto', ''];

  it.each(filters)('buscar: %s', async (_name, used) => {
    for (const query of queries) {
      for (const scope of [null, { kind: 'folder', folderId: h.extra.proyectos }, { kind: 'folder', folderId: 'root' }] as const) {
        const expected = ownOf((await h.port.search(query, null, 200, used, scope)).items);
        for (const limit of [1, 200]) {
          const found = await walk(limit, (cursor) =>
            h.port.search(query, cursor, limit, used, scope, { embedded: true, onlyIds: h.extra.own }));
          expect(found, `${JSON.stringify(query)} ${scope?.folderId} ${limit}`).toEqual(expected);
        }
      }
    }
  });

  it('las búsquedas de arriba encuentran algo dentro y fuera', async () => {
    for (const query of ['garbanzos', 'arbanz', 'garbanzos -siete', 'potaje']) {
      const { items } = await h.port.search(query, null, 200);
      expect(ownOf(items).length, query).toBeGreaterThan(0);
      expect(ownOf(items).length, query).toBeLessThan(items.length);
    }
  });

  it('retroenlaces', async () => {
    const whole = engine.backlinks(h.extra.target, null, 200).items;
    const own = await walk(1, (cursor) => h.port.backlinks(h.extra.target, cursor, 1, h.extra.own));
    expect(own).toEqual(ownOf(whole));
    expect(own.length).toBeLessThan(whole.length);
  });
});

it('las notas que enlazan a unas dadas, las mismas que sin la lista', async () => {
  // El propio destino se enlaza a sí mismo por título y no cuenta; un homónimo suyo, sí.
  const linked = await auditHarness(async (writer) => {
    const target = await createNote(writer, null, '# Destino\n[[Destino]]\n');
    const twin = await createNote(writer, null, '# Destino\n[[Destino]]\n');
    const byTitle = await createNote(writer, null, '# Por título\n[[Destino]] y [[Destino]]\n');
    const byId = await createNote(writer, null, `# Por id\n[[id:${target.id}]]\n`);
    const outside = await createNote(writer, null, `# Fuera\n[[Destino]] [[id:${target.id}]]\n`);
    const unlinked = await createNote(writer, null, '# Sin enlace\nnada\n');
    return { target: target.id, twin: twin.id, byTitle: byTitle.id, byId: byId.id, outside: outside.id, unlinked: unlinked.id };
  });
  try {
    const { target, twin, outside, ...inside } = linked.extra;
    const own = [target, twin, ...Object.values(inside)];
    for (const targets of [[target], [target, twin], [inside.unlinked], []]) {
      const whole = await linked.port.linkSources(targets);
      expect((await linked.port.linkSources(targets, own)).sort()).toEqual(whole.filter((id) => id !== outside).sort());
    }
    expect((await linked.port.linkSources([target], own)).sort()).toEqual([twin, inside.byTitle, inside.byId].sort());
  } finally {
    await linked.close();
  }
});

describe('lo que hay fuera no añade trabajo', () => {
  /** Dos notas propias entre `foreign` ajenas que casan con todo lo que se pregunta, y su contexto. */
  async function crowdedLibrary(foreign: number) {
    const crowded = await auditHarness(async (writer) => {
      const target = await createNote(writer, null, '# Destino\ncuerpo\n');
      const own = await createNote(writer, null, '---\npiedra: azul\n---\n# Propia\nzafiro [[Destino]] #joya\n');
      for (let index = 0; index < foreign; index += 1) {
        await createNote(writer, null,
          `---\npiedra: azul\n---\n# Ajena ${index}\nzafiro y supezafiros [[Destino]] #joya\n`);
      }
      return { target: target.id, own: own.id };
    });
    const ctx = await resolveToolContext({ ...crowded.serverContext,
      privacyConfig: { privateFolders: [], privateTags: [], onlyNoteIds: [crowded.extra.target, crowded.extra.own] } });
    return { crowded, ctx };
  }

  /** Llamadas al almacén de una herramienta con `limit: 1`, y cuántas llegan al motor sin la lista. */
  async function callsWith(foreign: number): Promise<Record<string, number>> {
    const { crowded, ctx } = await crowdedLibrary(foreign);
    try {
      const { target, own } = crowded.extra;
      const inner = (crowded.port as unknown as { engine: SqliteLibraryEngine }).engine;
      const spies = {
        search: vi.spyOn(crowded.port, 'search'),
        notesPage: vi.spyOn(crowded.port, 'notesPage'),
        backlinks: vi.spyOn(crowded.port, 'backlinks'),
        engineSearch: vi.spyOn(inner, 'search'),
        enginePage: vi.spyOn(inner, 'notesPage'),
        grepPage: vi.spyOn(crowded.port, 'grepNotesPage')
      };
      expect((await runSearch(ctx, { query: 'zafiro', limit: 1 })).results.map(({ id }) => id)).toEqual([own]);
      expect((await runSearch(ctx, { query: 'afiro', limit: 1 })).results.map(({ id }) => id)).toEqual([own]);
      expect((await runListNotes(ctx, { limit: 1 })).notes).toHaveLength(1);
      expect((await runLinks(ctx, { id: target, limit: 1 })).backlinks.map(({ id }) => id)).toEqual([own]);
      expect((await runGrep(ctx, { pattern: 'zafiro', limit: 1 })).matches.map(({ id }) => id)).toEqual([own]);
      return Object.fromEntries(Object.entries(spies).map(([name, spy]) => [name, spy.mock.calls.length]));
    } finally {
      await crowded.close();
    }
  }

  it('una nota de fuera o cuarenta: las mismas llamadas, y ninguna página del motor', async () => {
    const calls = { search: 2, notesPage: 1, backlinks: 1, engineSearch: 0, enginePage: 0, grepPage: 0 };
    expect(await callsWith(0)).toEqual(calls);
    expect(await callsWith(40)).toEqual(calls);
  });

  /** Los pasos de los planes de SQLite de todo lo que `run` consulta. */
  async function plansOf(db: DatabaseSync, run: () => Promise<unknown>): Promise<string[]> {
    const prepare = vi.spyOn(db, 'prepare');
    await run();
    const statements = prepare.mock.calls.map(([sql]) => sql).filter((sql) => /^\s*SELECT/iu.test(sql));
    prepare.mockRestore();
    return statements.flatMap((sql) =>
      db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all().map(({ detail }) => String(detail)));
  }

  it('las etiquetas, las propiedades y los enlaces se miran por nota, no por etiqueta, clave ni destino', async () => {
    const { crowded, ctx } = await crowdedLibrary(3);
    try {
      const { target, own } = crowded.extra;
      const { db } = crowded.port as unknown as { db: DatabaseSync };
      const filters = { tag: 'joya', props: [{ key: 'piedra', value: null }, { key: 'piedra', value: 'azul' }], linksTo: ['Destino'] };
      const plans = await plansOf(db, async () => {
        for (const query of ['zafiro', 'afiro', '']) {
          expect((await runSearch(ctx, { query, ...filters })).results.map(({ id }) => id), query).toEqual([own]);
        }
        expect((await runListNotes(ctx, { tag: 'joya' })).notes.map(({ id }) => id)).toEqual([own]);
        expect((await runLinks(ctx, { id: target })).backlinks.map(({ id }) => id)).toEqual([own]);
        expect((await runGrep(ctx, { pattern: 'zafiro', tag: 'joya' })).matches.map(({ id }) => id)).toEqual([own]);
      });
      expect(plans).toContainEqual(expect.stringContaining('(note_id=? AND tag=?)'));
      expect(plans).toContainEqual(expect.stringContaining('(note_id=? AND key=?)'));
      expect(plans).toContainEqual(expect.stringContaining('(src_note_id=?)'));
      const wholeLibrary = /^SCAN (?:d|l|note_tags|note_props|links)\b|(?:note_tags|note_props|links)_by_\w+ (?!.*note_id=\?)/u;
      expect(plans.filter((detail) => wholeLibrary.test(detail))).toEqual([]);
      // Los destinos ya resueltos se leen por id: por título, cada enlace pasaría por sus homónimas.
      expect(plans).not.toContainEqual(expect.stringMatching(/^SEARCH d USING INDEX notes_title_norm/u));
    } finally {
      await crowded.close();
    }
  });
});
