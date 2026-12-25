/**
 * Las páginas de búsqueda que hebra-mcp hace con SQL propio, sobre los dos índices de Hebra: la rama
 * de subcadenas (`substringPage`) y la de texto entre unas notas concretas (`exactPageAmong`). Las
 * junta `safeTextSearch` (`./search-safe.ts`).
 */
import type { DatabaseSync } from 'node:sqlite';
import {
  decodeCursor,
  encodeCursor,
  ftsExcludedQuery,
  ftsQuery,
  ftsSnippetNeedles,
  ftsSubstringQuery,
  ROOT_FOLDER_ID,
  searchBodyInUseSql,
  SEARCH_MARK_END,
  SEARCH_MARK_START,
  substringColumn,
  substringResidualSql,
  substringSnippet,
  type NotesScope,
  type SearchFilters,
  type SearchPage,
  type SqliteLibraryEngine
} from '../hebra';
import { FolderIndex } from '../privacy/folder-index';
import { hasSearchBodyColumn } from './grep-sql';
import { readFoldedTitleTargets, readLinkSourcesAmong, type FoldedTitleTarget } from './props-sql';

export type SearchHit = SearchPage['items'][number];
type Bind = Array<string | number>;

/** Lo que pide una página. De `filters` se atienden `tags`, `props` por clave, `linksTo` y `titleOnly`. */
export interface SearchRequest {
  query: string;
  cursor: string | null;
  limit: number;
  filters: SearchFilters;
  scope: NotesScope | null;
  /** Solo estas notas (`PortSearchOptions.onlyIds`); sin ella, todas. */
  onlyIds?: readonly string[];
}

/** Los `SEARCH_SNIPPET_TOKENS` del motor, que no lo exporta. */
const SNIPPET_TOKENS = 12;
const MARKS = { start: SEARCH_MARK_START, end: SEARCH_MARK_END };

/** Predicados de carpeta que usa el MCP; las demás vistas conservan `bodyOnly` del motor. */
function folderClause(engine: SqliteLibraryEngine, scope: NotesScope | null, bind: Bind): string {
  if (!scope || scope.kind === 'all') return '';
  if (scope.kind !== 'folder') return ' AND 0';
  if (scope.subfolders && scope.folderId === ROOT_FOLDER_ID) return '';
  if (scope.subfolders) {
    const subtree = FolderIndex.fromList(engine.foldersList()).subtree(scope.folderId);
    if (subtree.length > 1) {
      bind.push(...subtree);
      return ` AND n.folder_id IN (${subtree.map(() => '?').join(', ')})`;
    }
  }
  if (scope.folderId === ROOT_FOLDER_ID) {
    return ` AND (n.folder_id = 'root' OR NOT EXISTS (
      SELECT 1 FROM folders f WHERE f.id = n.folder_id AND f.deleted = 0 AND f.trashed_at IS NULL))`;
  }
  bind.push(scope.folderId);
  return ' AND n.folder_id = ?';
}

/** Las tablas que Hebra deriva del cuerpo, con la columna por la que se filtra una nota. */
const DERIVED_COLUMN = { note_tags: 'tag', note_props: 'key' } as const;

/**
 * Que la nota tenga ese valor en la tabla derivada. Entre unas notas concretas se pregunta nota a
 * nota: reunir antes todas las que lo tienen recorrería la etiqueta o la clave en la biblioteca entera.
 */
function derivedCondition(table: keyof typeof DERIVED_COLUMN, onlyIds: readonly string[] | undefined): string {
  const matches = `d.${DERIVED_COLUMN[table]} = ?`;
  return onlyIds === undefined
    ? ` AND n.id IN (SELECT d.note_id FROM ${table} d WHERE ${matches})`
    : ` AND EXISTS (SELECT 1 FROM ${table} d WHERE d.note_id = n.id AND ${matches})`;
}

/** Que la nota enlace a alguna de `targets`; entre unas notas concretas, mirando solo sus enlaces. */
function linksCondition(
  db: DatabaseSync,
  targets: readonly FoldedTitleTarget[],
  onlyIds: readonly string[] | undefined,
  bind: Bind
): string {
  if (targets.length === 0) return ' AND 0';
  if (onlyIds !== undefined) {
    bind.push(JSON.stringify(readLinkSourcesAmong(db, targets.map(({ id }) => id), onlyIds)));
    return ' AND n.id IN (SELECT value FROM json_each(?))';
  }
  const json = JSON.stringify(targets.map((target) => [target.id, target.titleNorm]));
  bind.push(json, json);
  return ` AND n.id IN (
    SELECT l.src_note_id FROM json_each(?) t
      JOIN links l ON l.target_kind = 'id' AND l.target = json_extract(t.value, '$[0]')
      WHERE l.src_note_id <> json_extract(t.value, '$[0]')
    UNION
    SELECT l.src_note_id FROM json_each(?) t
      JOIN links l ON l.target_kind = 'title' AND l.target = json_extract(t.value, '$[1]')
      WHERE l.src_note_id <> json_extract(t.value, '$[0]'))`;
}

/**
 * `tags`, `props` y `linksTo` como condiciones, con sus `?` en `bind`: las evalúa
 * SQLite una vez por consulta. Antes se pedían al motor todas las notas que los cumplen (su búsqueda
 * sin texto, de 200 en 200, con todas sus subconsultas en cada página), lo que paraba el hilo varios
 * segundos con una biblioteca grande. Son las reglas de `searchKeyed` del motor, que no las expone
 * sueltas, y `test/store/search-safe-filters.node.test.ts` las compara con él, caso a caso:
 * - `props`: aquí solo llegan pares de clave en minúsculas (`searchCheckingValues` comprueba los
 *   valores aparte), que piden que la nota tenga la clave.
 * - `linksTo`: las notas con un enlace a alguna nota de ese título, por id o por título, sin contar
 *   el enlace de una nota a sí misma. Sin destinos, nada.
 */
function filterConditions(db: DatabaseSync, { filters, onlyIds }: SearchRequest, bind: Bind): string {
  let conditions = '';
  for (const tag of filters.tags ?? []) {
    conditions += derivedCondition('note_tags', onlyIds);
    bind.push(tag);
  }
  for (const prop of filters.props ?? []) {
    conditions += derivedCondition('note_props', onlyIds);
    bind.push(prop.key.toLowerCase());
  }
  for (const title of filters.linksTo ?? []) {
    conditions += linksCondition(db, readFoldedTitleTargets(db, title), onlyIds, bind);
  }
  return conditions;
}

/** Lo que restringe una página además del texto: ámbito, filtros y cursor. */
function noteConditions(engine: SqliteLibraryEngine, db: DatabaseSync, request: SearchRequest, bind: Bind): string {
  let conditions = folderClause(engine, request.scope, bind) + filterConditions(db, request, bind);
  if (request.cursor) {
    const after = decodeCursor(request.cursor, 1);
    conditions += ' AND (n.updated_at, n.id) < (?, ?)';
    bind.push(after.keys[0]!, after.id);
  }
  return conditions;
}

/**
 * `rowid` entre los de `onlyIds`. En un índice de texto va con `+` delante: así SQLite recorre las
 * coincidencias una vez y descarta por `rowid`, sin leer ninguna nota de fuera, en vez de repetir la
 * consulta de texto por cada id.
 */
function amongCondition(rowid: string, onlyIds: readonly string[] | undefined, bind: Bind): string {
  if (onlyIds === undefined) return '';
  bind.push(JSON.stringify(onlyIds));
  return ` AND ${rowid} IN (SELECT rowid FROM notes WHERE id IN (SELECT value FROM json_each(?)))`;
}

function hitOf(row: Record<string, unknown>, snippet: string): SearchHit {
  return {
    id: String(row.id),
    title: String(row.title ?? ''),
    updatedAt: Number(row.updated_at),
    favorite: Number(row.favorite) === 1,
    conflict: row.conflict_of !== null,
    snippet
  };
}

/** Una página de la rama de subcadenas, con el mismo orden y cursor que el motor. */
export function substringPage(engine: SqliteLibraryEngine, db: DatabaseSync, request: SearchRequest): SearchHit[] {
  const { query, filters } = request;
  const substring = ftsSubstringQuery(query);
  if (!substring.candidates) return [];
  const { query: parsed, literal } = ftsQuery(query);
  if (!parsed) return [];
  // `titleOnly`: las dos consultas y lo excluido, solo en la columna `title`. Sin él, igual.
  const titleOnly = filters.titleOnly === true;

  const bind: Bind = [substringColumn(substring.candidates, titleOnly)];
  let conditions = amongCondition('+notes_trigram.rowid', request.onlyIds, bind);
  conditions += ' AND n.rowid NOT IN (SELECT rowid FROM notes_fts WHERE notes_fts MATCH ?)';
  bind.push(substringColumn(parsed, titleOnly));
  if (substring.residual) conditions += ` AND ${substringResidualSql(substring.residual, titleOnly, bind)}`;
  const prefixExcluded = literal ? '' : ftsExcludedQuery(query);
  if (prefixExcluded) {
    conditions += ' AND n.rowid NOT IN (SELECT rowid FROM notes_fts WHERE notes_fts MATCH ?)';
    bind.push(substringColumn(prefixExcluded, titleOnly));
  }
  if (substring.excluded) {
    conditions += ' AND n.rowid NOT IN (SELECT rowid FROM notes_trigram WHERE notes_trigram MATCH ?)';
    bind.push(substringColumn(substring.excluded, titleOnly));
  }
  conditions += noteConditions(engine, db, request, bind);
  const rows = db.prepare(`SELECT n.id, n.title, n.updated_at, n.favorite, n.conflict_of,
      CASE WHEN n.locked = 1 THEN '' ELSE n.body END AS body
    FROM notes_trigram CROSS JOIN notes n ON n.rowid = notes_trigram.rowid
    WHERE notes_trigram MATCH ?
      AND n.deleted = 0 AND n.trashed_at IS NULL${conditions}
    ORDER BY n.updated_at DESC, n.id DESC LIMIT ?`).all(...bind, request.limit) as Array<Record<string, unknown>>;
  return rows.map((row) =>
    hitOf(row, substringSnippet(String(row.body ?? ''), substring.needles, MARKS, SNIPPET_TOKENS)));
}

/** Las filas de `exactPageAmong` con texto: `snippet()`, salvo en una nota indexada por su
 *  `search_body`, donde sus posiciones no casan con el cuerpo y se calcula aparte, como el motor. */
function matchingRows(engine: SqliteLibraryEngine, db: DatabaseSync, request: SearchRequest, parsed: string) {
  const indexed = hasSearchBodyColumn(db)
    ? `CASE WHEN ${searchBodyInUseSql('n')} THEN n.search_body END`
    : 'NULL';
  const bind: Bind = [MARKS.start, MARKS.end, substringColumn(parsed, request.filters.titleOnly === true)];
  const conditions = amongCondition('+notes_fts.rowid', request.onlyIds, bind) + noteConditions(engine, db, request, bind);
  return db.prepare(`SELECT n.id, n.title, n.updated_at, n.favorite, n.conflict_of, ${indexed} AS indexed_body,
      CASE WHEN n.locked = 1 THEN '' ELSE snippet(notes_fts, 1, ?, ?, '…', ${SNIPPET_TOKENS}) END AS snippet
    FROM notes_fts CROSS JOIN notes n ON n.rowid = notes_fts.rowid
    WHERE notes_fts MATCH ? AND n.deleted = 0 AND n.trashed_at IS NULL${conditions}
    ORDER BY n.updated_at DESC, n.id DESC LIMIT ?`).all(...bind, request.limit) as Array<Record<string, unknown>>;
}

/** Las filas de `exactPageAmong` sin texto: las que cumplen los filtros, con su extracto. */
function filteredRows(engine: SqliteLibraryEngine, db: DatabaseSync, request: SearchRequest) {
  const { tags, props, linksTo } = request.filters;
  if (![tags, props, linksTo].some((filter) => filter?.length)) return [];
  const bind: Bind = [];
  const conditions = amongCondition('n.rowid', request.onlyIds, bind) + noteConditions(engine, db, request, bind);
  return db.prepare(`SELECT n.id, n.title, n.updated_at, n.favorite, n.conflict_of, n.excerpt AS snippet
    FROM notes n WHERE n.deleted = 0 AND n.trashed_at IS NULL${conditions}
    ORDER BY n.updated_at DESC, n.id DESC LIMIT ?`).all(...bind, request.limit) as Array<Record<string, unknown>>;
}

/**
 * La búsqueda `bodyOnly` del motor entre las notas de `onlyIds`, que él no admite: mismos resultados,
 * orden, cursor y fragmentos (`test/store/only-ids.node.test.ts`), sin leer ninguna otra nota.
 */
export function exactPageAmong(engine: SqliteLibraryEngine, db: DatabaseSync, request: SearchRequest): SearchPage {
  const { query: parsed, literal } = ftsQuery(request.query);
  const rows = parsed ? matchingRows(engine, db, request, parsed) : filteredRows(engine, db, request);
  const needles = ftsSnippetNeedles(request.query);
  const items = rows.map((row) => hitOf(row, typeof row.indexed_body === 'string'
    ? substringSnippet(row.indexed_body, needles, MARKS, SNIPPET_TOKENS)
    : String(row.snippet ?? '')));
  const last = items.at(-1);
  return {
    ...(literal ? { literalFallback: true } : {}),
    items,
    nextCursor: last && items.length === request.limit ? encodeCursor([last.updatedAt], last.id) : null
  };
}
