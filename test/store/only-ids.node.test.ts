/**
 * Listar, buscar y pedir retroenlaces de unas notas concretas (la credencial de notas de SPEC.md
 * §12.12). Se compara con lo que da el motor sobre toda la biblioteca quedándose con esas notas, y se
 * comprueba que lo de fuera no cambia ni las consultas ni sus planes, porque lo que tardasen lo contaría.
 * El índice donde busca, en `note-search-index.node.test.ts`.
 */
import { StatementSync, type DatabaseSync } from 'node:sqlite';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { NotesPage, NotesScope, SearchFilters, SearchPage, SqliteLibraryEngine } from '../../src/hebra';
import { resolveToolContext } from '../../src/server/context';
import { runGrep } from '../../src/server/tools/grep';
import { runLinks } from '../../src/server/tools/links';
import { runListNotes } from '../../src/server/tools/list-notes';
import { runReadNote } from '../../src/server/tools/read-note';
import { runSearch } from '../../src/server/tools/search';
import { runReadVersion } from '../../src/server/tools/versions';
import { auditHarness, createNote, lockedBody, saveBody } from '../privacy/audit-harness';

const MISSING = 'ffffffff-ffff-4fff-8fff-ffffffffffff';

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
    return { target: target.id, proyectos: folders.proyectos, locked: pairs.slice(-2), own: [target.id, ...pairs.filter((_, index) => index % 3 !== 1)] };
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

/** Lo que se pide al buscar entre las de la lista: las bloqueadas no entran. */
const among = () => ({ list: h.extra.own, ids: h.extra.own.filter((id) => !h.extra.locked.includes(id)) });

describe('con la lista sale lo mismo que da el motor, solo de esas notas', () => {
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
        const expected = ownOf((await h.port.search(query, null, 200, used, scope, { embedded: true })).items)
          .filter(({ id }) => !h.extra.locked.includes(id));
        for (const limit of [1, 200]) {
          const found = await walk(limit, (cursor) =>
            h.port.search(query, cursor, limit, used, scope, { embedded: true, among: among() }));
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

  /** Una nota propia en una carpeta y otra ajena que lo tiene todo distinto, y dos con enlaces. */
  async function strangersLibrary() {
    return auditHarness(async (writer, fixture) => {
      const mine = await writer.folderCreate(null, 'Mía');
      const theirs = await writer.folderCreate(null, 'Ajena');
      await writer.folderCreate(mine.id, 'Vacía');
      const own = await createNote(writer, mine.id, '# Propia\nzafiro\n');
      const stranger = await createNote(writer, theirs.id, '---\nveta: gris\n---\n# Extraña\npalabra rubicunda #basalto\n');
      const linking = await createNote(writer, mine.id, `# Enlaza fuera\n[[Extraña]] [[id:${stranger.id}]]\n`);
      const dangling = await createNote(writer, mine.id,
        `# Enlaza nada\n[[Ninguna]] [[id:${MISSING}]]\n`);
      return { own: own.id, stranger: stranger.id, linking: linking.id, dangling: dangling.id,
        foreignVersion: fixture.versionedNoteVersionId };
    });
  }

  type Ctx = Awaited<ReturnType<typeof resolveToolContext>>;
  type Strangers = Awaited<ReturnType<typeof strangersLibrary>>['extra'];
  /** Una pregunta que casa con algo de fuera y la misma sobre algo que no existe. */
  const PROBES: Array<[string, (ctx: Ctx, extra: Strangers, outside: boolean) => Promise<unknown>]> = [
    ['carpeta al buscar', (ctx, _, outside) => runSearch(ctx, { query: 'zafiro', folder: outside ? 'Ajena' : 'Ninguna' })],
    ['carpeta al listar', (ctx, _, outside) => runListNotes(ctx, { folder: outside ? 'Ajena' : 'Ninguna', subfolders: true })],
    ['subcarpeta propia sin notas', (ctx, _, outside) => runListNotes(ctx, { folder: outside ? 'Mía/Vacía' : 'Mía/Otra' })],
    ['carpeta en grep', (ctx, _, outside) => runGrep(ctx, { pattern: 'zafiro', folder: outside ? 'Ajena' : 'Ninguna' })],
    ['palabra', (ctx, _, outside) => runSearch(ctx, { query: outside ? 'rubicunda' : 'inexistente' })],
    ['trozo de palabra', (ctx, _, outside) => runSearch(ctx, { query: outside ? 'ubicun' : 'existen' })],
    ['palabra en grep', (ctx, _, outside) => runGrep(ctx, { pattern: outside ? 'rubicunda' : 'inexistente' })],
    ['etiqueta al buscar', (ctx, _, outside) => runSearch(ctx, { query: 'zafiro', tag: outside ? 'basalto' : 'ninguna' })],
    ['etiqueta al listar', (ctx, _, outside) => runListNotes(ctx, { tag: outside ? 'basalto' : 'ninguna' })],
    ['propiedad', (ctx, _, outside) =>
      runSearch(ctx, { query: '', props: [{ key: outside ? 'veta' : 'nada', value: outside ? 'gris' : 'nada' }] })],
    ['id', (ctx, extra, outside) =>
      runReadNote(ctx, { id: outside ? extra.stranger : MISSING }).catch((error: { code: string }) => error.code)],
    ['título', (ctx, _, outside) =>
      runReadNote(ctx, { title: outside ? 'Extraña' : 'Ninguna' }).catch((error: { code: string }) => error.code)],
    ['título enlazado', (ctx, _, outside) => runSearch(ctx, { query: '', linksTo: [outside ? 'Extraña' : 'Ninguna'] })],
    ['enlaces de una nota propia', async (ctx, extra, outside) =>
      (await runLinks(ctx, { id: outside ? extra.linking : extra.dangling })).outgoing.map((link) => Object.keys(link))],
    ['versión', (ctx, extra, outside) =>
      runReadVersion(ctx, { id: extra.own, versionId: outside ? extra.foreignVersion : 987_654 })
        .catch((error: { code: string }) => error.code)]
  ];

  it.each(PROBES)('lo de fuera se pregunta igual que lo que no existe: %s', async (_name, ask) => {
    const strangers = await strangersLibrary();
    const executed: Array<[sql: string, rows: number]> = [];
    const spies = (['all', 'get', 'run', 'iterate'] as const).map((method) => {
      const original = StatementSync.prototype[method] as (...args: unknown[]) => unknown;
      return vi.spyOn(StatementSync.prototype, method).mockImplementation(function (this: StatementSync, ...args: unknown[]) {
        const found = original.apply(this, args);
        // También las filas: la misma consulta tarda más si encuentra algo.
        executed.push([this.sourceSQL, Array.isArray(found) ? found.length : Number(found !== undefined)]);
        return found;
      } as never);
    });
    try {
      const { own, linking, dangling } = strangers.extra;
      const asked = async (outside: boolean) => {
        executed.length = 0;
        const ctx = await resolveToolContext({ ...strangers.serverContext,
          privacyConfig: { privateFolders: [], privateTags: [], onlyNoteIds: [own, linking, dangling] } });
        const answer = await ask(ctx, strangers.extra, outside);
        return { answer, queries: [...executed] };
      };
      // La primera búsqueda construye el índice.
      await asked(false);
      const absent = await asked(false);
      expect(absent.queries.length).toBeGreaterThan(0);
      expect(await asked(true)).toEqual(absent);
    } finally {
      for (const spy of spies) spy.mockRestore();
      await strangers.close();
    }
  });

  /** Lo que `run` consulta y los pasos de sus planes de SQLite. */
  async function queriesOf(db: DatabaseSync, run: () => Promise<unknown>): Promise<{ statements: string[]; plans: string[] }> {
    const prepare = vi.spyOn(db, 'prepare');
    await run();
    const statements = prepare.mock.calls.map(([sql]) => sql).filter((sql) => /^\s*SELECT/iu.test(sql));
    prepare.mockRestore();
    const plans = statements.flatMap((sql) =>
      db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all().map(({ detail }) => String(detail)));
    return { statements, plans };
  }

  it('las etiquetas, las propiedades y los enlaces se miran por nota, no por etiqueta, clave ni destino', async () => {
    const { crowded, ctx } = await crowdedLibrary(3);
    try {
      const { target, own } = crowded.extra;
      const { db } = crowded.port as unknown as { db: DatabaseSync };
      const filters = { tag: 'joya', props: [{ key: 'piedra', value: null }, { key: 'piedra', value: 'azul' }], linksTo: ['Destino'] };
      const { statements, plans } = await queriesOf(db, async () => {
        for (const query of ['zafiro', 'afiro', '']) {
          expect((await runSearch(ctx, { query, ...filters })).results.map(({ id }) => id), query).toEqual([own]);
        }
        expect((await runListNotes(ctx, { tag: 'joya' })).notes.map(({ id }) => id)).toEqual([own]);
        expect((await runLinks(ctx, { id: target })).backlinks.map(({ id }) => id)).toEqual([own]);
        expect((await runReadNote(ctx, { title: 'Propia' })).id).toBe(own);
        expect((await runGrep(ctx, { pattern: 'zafiro', tag: 'joya' })).matches.map(({ id }) => id)).toEqual([own]);
      });
      expect(plans).toContainEqual(expect.stringContaining('(tag=? AND note_id=?)'));
      expect(plans).toContainEqual(expect.stringContaining('(src_note_id=?)'));
      const wholeLibrary = /^SCAN (?:d|l|note_tags|note_props|links)\b|(?:note_tags|note_props|links)_by_\w+ (?!.*note_id=\?)/u;
      expect(plans.filter((detail) => wholeLibrary.test(detail))).toEqual([]);
      // Los destinos ya resueltos se leen por id: por título, cada enlace pasaría por sus homónimas.
      expect(plans).not.toContainEqual(expect.stringContaining('notes_title_norm'));
      // Ni el índice de texto ni el de trozos, que son uno para toda la biblioteca.
      expect(statements.filter((sql) => /notes_fts|notes_trigram/u.test(sql))).toEqual([]);
    } finally {
      await crowded.close();
    }
  });
});
