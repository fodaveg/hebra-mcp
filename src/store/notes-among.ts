/**
 * `notesPage` de unas notas concretas (`onlyIds`: las de una credencial de notas, SPEC.md §12.12).
 * El motor no admite una lista de ids, y pedirle páginas de toda la biblioteca para quedarse con unas
 * pocas tardaría según lo que hay fuera. Aquí solo se leen las filas de la lista (`noteSummary`), y
 * salen con el orden, el cursor y los campos del motor (`test/store/only-ids.node.test.ts` lo compara
 * con él), más los que `noteSummary` añade.
 */
import type { DatabaseSync } from 'node:sqlite';
import {
  decodeCursor,
  encodeCursor,
  pinnedHereInScope,
  type NotesPage,
  type NotesScope,
  type SqliteLibraryEngine
} from '../hebra';
import { FolderIndex } from '../privacy/folder-index';

type SummaryRow = ReturnType<SqliteLibraryEngine['noteSummary']>['items'][number];

/** La posición de una fila: las claves del cursor del motor y su id, todo de mayor a menor. */
interface Position {
  keys: readonly number[];
  id: string;
}

function comparePositions(left: Position, right: Position): number {
  for (const [index, key] of left.keys.entries()) {
    if (key !== right.keys[index]) return right.keys[index]! - key;
  }
  return left.id < right.id ? 1 : left.id > right.id ? -1 : 0;
}

function positionIn(scope: NotesScope, row: SummaryRow): Position {
  return scope.kind === 'archive'
    ? { keys: [row.archivedAt!], id: row.id }
    : { keys: [pinnedHereInScope(scope, row) ? 1 : 0, row.updatedAt], id: row.id };
}

/** Las de `ids` con esa etiqueta, propia o de un descendiente (`note_tags` guarda los ancestros). */
function idsWithTag(db: DatabaseSync, ids: readonly string[], tag: string): Set<string> {
  const rows = db.prepare(`SELECT t.note_id AS id FROM note_tags t
    WHERE t.note_id IN (SELECT value FROM json_each(?)) AND t.tag = ?`).all(JSON.stringify(ids), tag);
  return new Set(rows.map((row) => String(row.id)));
}

/** ¿Es de este ámbito una nota viva? Solo los que piden las herramientas; otro es un error de código. */
function membership(
  engine: SqliteLibraryEngine,
  db: DatabaseSync,
  ids: readonly string[],
  scope: NotesScope
): (row: SummaryRow) => boolean {
  if (scope.kind === 'all' || scope.kind === 'archive') return () => true;
  if (scope.kind === 'tag' && !scope.direct) {
    const tagged = idsWithTag(db, ids, scope.tag);
    return (row) => tagged.has(row.id);
  }
  if (scope.kind === 'folder') {
    const folders = new Set(scope.subfolders
      ? FolderIndex.fromList(engine.foldersList()).subtree(scope.folderId)
      : [scope.folderId]);
    return (row) => folders.has(row.effectiveFolderId);
  }
  throw new Error(`notesPageAmong: ámbito ${scope.kind} no admitido`);
}

export function notesPageAmong(
  engine: SqliteLibraryEngine,
  db: DatabaseSync,
  ids: readonly string[],
  request: { cursor: string | null; limit: number; scope: NotesScope }
): NotesPage {
  const { cursor, limit, scope } = request;
  const archived = scope.kind === 'archive';
  const isMember = membership(engine, db, ids, scope);
  const after = cursor ? decodeCursor(cursor, archived ? 1 : 2) as Position : null;
  const page = engine.noteSummary(ids).items
    .filter((row) => row.trashedAt === null && (row.archivedAt !== null) === archived && isMember(row))
    .map((row) => ({ row, position: positionIn(scope, row) }))
    .filter(({ position }) => after === null || comparePositions(after, position) < 0)
    .sort((left, right) => comparePositions(left.position, right.position))
    .slice(0, limit);
  const last = page.at(-1);
  return {
    items: page.map(({ row }) => (pinnedHereInScope(scope, row) ? { ...row, pinned: true } : row)),
    nextCursor: last && page.length === limit ? encodeCursor([...last.position.keys], last.position.id) : null
  };
}
