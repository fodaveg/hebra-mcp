/**
 * Las consultas de `hebra_grep` (D13, SPEC.md §5), SQL propio de hebra-mcp sobre `notes`,
 * `meta` y el índice de subcadena de Hebra (`notes_trigram` y su cola
 * `notes_trigram_pending`, H5). Las llama `NodeLibraryPort` dentro de un turno de su cola;
 * aquí no hay filtro de privados: quien llama decide antes qué notas se miran, y solo de
 * esas se lee el cuerpo.
 */
import type { DatabaseSync } from 'node:sqlite';
import {
  searchBodyInUseSql,
  SUBSTRING_INDEX_VERSION,
  type FoldersList
} from '../hebra';
import type { PrivacyConfig } from '../privacy/config';
import { PrivacyFilter } from '../privacy/filter';
import { logEvent } from '../log/logger';
import { lowerFoldSafeLiteral, trigramMatchLiteral } from './grep';
import { VISIBILITY_COLUMNS, visibilityEntries } from './privacy-sql';

/** Una nota viva (ni papelera ni lápida), sin su cuerpo: lo que `hebra_grep` necesita para
 *  decidir qué recorre. `rowid` es la clave del índice de subcadena. Se leen por páginas
 *  (`grepNotePage`) o por ids (`grepNoteRowsFor`), nunca todas de golpe. */
export interface GrepNoteRow {
  rowid: number;
  id: string;
  title: string;
  locked: boolean;
  /** Si es una copia de conflicto (`notes.conflict_of`). */
  conflict: boolean;
}

/** Dónde empieza una página de `grepNotePage`: el id de nota y si ese id entra. */
export interface GrepNotesFrom {
  id: string;
  inclusive: boolean;
}

const GREP_NOTE_COLUMNS = 'rowid AS rid, id, title, locked, conflict_of IS NOT NULL AS conflict';

type GrepNoteSqlRow = {
  rid: number | bigint;
  id: string;
  title: string | null;
  locked: number | bigint;
  conflict: number | bigint;
};

function toGrepNoteRows(rows: unknown[]): GrepNoteRow[] {
  return (rows as GrepNoteSqlRow[]).map((row) => ({
    rowid: Number(row.rid),
    id: String(row.id),
    title: String(row.title ?? ''),
    locked: Number(row.locked) !== 0,
    conflict: Number(row.conflict) !== 0
  }));
}

/**
 * Una página de las notas vivas (ni papelera ni lápida), sin su cuerpo, en orden de id
 * (`ORDER BY id`, comparación BINARY de SQLite: los bytes UTF-8, que es el orden de los puntos
 * de código), desde `from` y como mucho `limit` (M2 del plan de memoria, 6 nov 2026). Paginación
 * por clave: la página siguiente empieza detrás del id de la última fila de esta
 * (`{ id, inclusive: false }`), así que ninguna llamada guarda las filas de la biblioteca entera.
 * El índice único de `notes.id` (y `notes_not_deleted`) da el orden sin ordenar en memoria. El
 * orden de `hebra_grep` y de la simulación es el de las unidades UTF-16: lo reconstruye
 * `NoteRowsById` (`./grep-notes.ts`), que es quien llama a esto.
 */
export function grepNotePage(db: DatabaseSync, from: GrepNotesFrom | null, limit: number): GrepNoteRow[] {
  const live = 'deleted = 0 AND trashed_at IS NULL';
  if (from === null) {
    return toGrepNoteRows(
      db.prepare(`SELECT ${GREP_NOTE_COLUMNS} FROM notes WHERE ${live} ORDER BY id LIMIT ?`).all(limit)
    );
  }
  return toGrepNoteRows(
    db
      .prepare(
        `SELECT ${GREP_NOTE_COLUMNS} FROM notes WHERE ${live} AND id ${from.inclusive ? '>=' : '>'} ?
         ORDER BY id LIMIT ?`
      )
      .all(from.id, limit)
  );
}

/** Las filas de `grepNotePage` de las notas de `ids` que siguen vivas, una vez cada una y sin
 *  orden: lo que la simulación con `ids` y los informes de un plan necesitan, sin recorrer la
 *  biblioteca (M2 del plan de memoria). */
export function grepNoteRowsFor(db: DatabaseSync, ids: readonly string[]): GrepNoteRow[] {
  if (ids.length === 0) return [];
  return toGrepNoteRows(
    db
      .prepare(
        `SELECT ${GREP_NOTE_COLUMNS} FROM notes
         WHERE deleted = 0 AND trashed_at IS NULL AND id IN (SELECT value FROM json_each(?))`
      )
      .all(JSON.stringify(ids))
  );
}

/**
 * `fn` en una transacción de lectura (`BEGIN` diferida, también en una conexión de solo
 * lectura): todas sus sentencias ven la MISMA instantánea de la base. En autocommit, cada
 * sentencia tiene la suya, y en un lector el escritor de otro proceso puede confirmar entre
 * dos de ellas.
 */
export function inReadTransaction<T>(db: DatabaseSync, fn: () => T): T {
  db.exec('BEGIN');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // Ya no había transacción: se propaga el error de verdad.
    }
    throw error;
  }
}

/** ¿Está `notes_trigram` completa con la versión de este submódulo? La marca la deja el
 *  relleno (`NodeLibraryPort.fillSubstringIndex`) con su última página; sin la tabla (una
 *  SQLite sin `trigram`, o un lector de una base que el escritor aún no ha abierto con
 *  H5), no. */
function substringIndexComplete(db: DatabaseSync): boolean {
  if (!substringIndexUsable(SUBSTRING_INDEX_VERSION, SUBSTRING_INDEX_VERSION)) return false;
  const table = db
    .prepare(
      `SELECT 1 AS ok FROM sqlite_master
       WHERE type = 'table' AND name IN ('notes_trigram', 'notes_trigram_pending')`
    )
    .all();
  if (table.length !== 2) return false;
  const row = db
    .prepare("SELECT CAST(value AS INTEGER) AS version FROM meta WHERE key = 'substring_index_version'")
    .get() as { version: number | bigint } | undefined;
  return row !== undefined && substringIndexUsable(SUBSTRING_INDEX_VERSION, Number(row.version));
}

/**
 * La versión del índice de subcadena de Hebra (`SUBSTRING_INDEX_VERSION`) cuyas reglas de
 * lo que NO guarda tal cual están auditadas en hebra-mcp: los delimitadores de
 * `trigramMatch` (`./grep.ts`) y las marcas de `grepSubstringCandidates`, contrastados con
 * los vectores `cases/substring-index-text.json` del submódulo
 * (`test/tools/grep.test.ts`). Si Hebra cambia lo que indexa, sube su versión, y hasta
 * revisar esas reglas el índice no se usa.
 */
export const GREP_AUDITED_SUBSTRING_INDEX_VERSION = 1;

let unauditedLogged = false;

/**
 * ¿Se puede usar el índice? Solo si la versión del submódulo y la de la marca de esta base
 * son EXACTAMENTE la auditada: con otra (más nueva o más vieja), el prefiltro podría
 * dejarse notas, así que `hebra_grep` recorre todo. La primera vez que pasa por la versión
 * del submódulo, un evento `grep.substring_index` (`unaudited_version`, solo números).
 */
export function substringIndexUsable(engineVersion: number, markerVersion: number): boolean {
  if (engineVersion !== GREP_AUDITED_SUBSTRING_INDEX_VERSION) {
    if (!unauditedLogged) {
      unauditedLogged = true;
      logEvent({
        event: 'grep.substring_index',
        result: 'unaudited_version',
        version: engineVersion,
        audited: GREP_AUDITED_SUBSTRING_INDEX_VERSION
      });
    }
    return false;
  }
  return markerVersion === GREP_AUDITED_SUBSTRING_INDEX_VERSION;
}

/**
 * Las notas de `rowids` que PUEDEN casar con un literal, según el índice de subcadena:
 * las que da `match` (`trigramMatch` de `./grep.ts`), las que siguen en la cola del índice
 * (se guardaron y aún no se indexaron) y las que tienen en el cuerpo algo que el índice no
 * guarda tal cual, donde el literal podría estar sin que el índice lo vea. `null` si el
 * índice no está completo o `match` no es una consulta de `trigramMatch`: entonces no se
 * puede usar y se recorre todo.
 *
 * Lo que el índice no guarda tal cual (TRA-C01):
 * - Un enlace con alias, un `[[id:…]]`, un `sha256:…` o un `hebra://…`: esas notas se
 *   suman SIEMPRE, como antes.
 * - Los comentarios de Obsidian `%%…%%` (TRA-18): el cuerpo indexado de una nota con
 *   comentarios es su `search_body` (`searchBodyInUseSql` de Hebra), sin ellos. Esas se
 *   miran en el cuerpo EN BRUTO con `instr(lower(cuerpo), lower(literal))`, que también ve
 *   el texto de dentro del comentario: una biblioteca sin comentarios no recorre nada más
 *   que el índice. `lower()` de SQLite solo pliega mayúsculas ASCII; si el literal trae un
 *   carácter con el que puede dejarse una variante de mayúsculas de JavaScript
 *   (`lowerFoldSafeLiteral` de `./grep.ts`: la `é` y su `É`, la `k` y el signo Kelvin…),
 *   esas notas se suman TODAS, como las de antes: el prefiltro es un superconjunto.
 * - Una base anterior a TRA-18 (un lector de solo lectura que no aplica el esquema, sin
 *   la columna `search_body`) guarda los comentarios en el índice: no hace falta nada.
 *
 * Solo se lee el cuerpo (para esto último) de las notas de `rowids`, que son las que quien
 * llama ya decidió mirar (visibles, sin bloquear): el de una nota oculta nunca. La consulta
 * al índice sí recorre sus entradas (de todas las notas, como `hebra_search`), pero solo
 * devuelve `rowid` y se cruza después con `rowids`.
 */
export function grepSubstringCandidates(
  db: DatabaseSync,
  match: string,
  rowids: readonly number[]
): Set<number> | null {
  // Todo en UNA instantánea: en un lector, en autocommit, el escritor de otro proceso podía
  // vaciar la cola entre la consulta al índice y la de la cola, y una nota que estaba en la
  // cola (aún sin indexar) no salía en ninguna de las dos.
  return inReadTransaction(db, () => substringCandidatesNow(db, match, rowids));
}

/** ¿Tiene la base la columna `search_body` de TRA-18? Sin ella (un lector sobre una base que ningún
 *  escritor abrió con TRA-18), el índice guarda el cuerpo tal cual, comentarios incluidos. */
export function hasSearchBodyColumn(db: DatabaseSync): boolean {
  return db.prepare(`SELECT 1 FROM pragma_table_info('notes') WHERE name = 'search_body'`).get() !== undefined;
}

function substringCandidatesNow(
  db: DatabaseSync,
  match: string,
  rowids: readonly number[]
): Set<number> | null {
  if (!substringIndexComplete(db)) return null;
  const literal = trigramMatchLiteral(match);
  if (literal === null) return null;
  const wanted = new Set(rowids);
  const out = new Set<number>();
  const keep = (rows: unknown[]): void => {
    for (const row of rows as Array<{ rid: number | bigint }>) {
      const rowid = Number(row.rid);
      if (wanted.has(rowid)) out.add(rowid);
    }
  };
  keep(db.prepare('SELECT rowid AS rid FROM notes_trigram WHERE notes_trigram MATCH ?').all(match));
  keep(db.prepare('SELECT rowid AS rid FROM notes_trigram_pending').all());
  keep(
    db
      .prepare(
        `SELECT n.rowid AS rid FROM json_each(?) AS wanted
         CROSS JOIN notes AS n ON n.rowid = wanted.value
         WHERE (instr(n.body, '[[') > 0 AND instr(n.body, '|') > 0)
            OR instr(n.body, '[[id:') > 0
            OR instr(n.body, 'sha256:') > 0
            OR instr(n.body, 'hebra://') > 0
            OR (? AND ${searchBodyInUseSql('n')}
                AND (instr(lower(n.body), lower(?)) > 0 OR ?))`
      )
      .all(
        JSON.stringify(rowids),
        hasSearchBodyColumn(db) ? 1 : 0,
        literal,
        lowerFoldSafeLiteral(literal) ? 0 : 1
      )
  );
  return out;
}


/**
 * Cuántas notas caben en la siguiente página del relleno del índice de subcadena
 * (`NodeLibraryPort.fillSubstringIndex`): como mucho `maxNotes`, y se corta en la nota con
 * la que el cuerpo acumulado llega a `maxBytes` (esa entra), al menos una; si no corta,
 * `maxNotes`. Mira las mismas
 * filas que la página del motor (`rowid` mayor que el punto guardado en
 * `meta.substring_index_cursor`, en orden), sin leer los cuerpos: `octet_length`. Se llama
 * en el mismo turno que la página, así que las filas son las mismas.
 */
export function substringFillPageSize(db: DatabaseSync, maxNotes: number, maxBytes: number): number {
  const rows = db
    .prepare(
      `SELECT coalesce(octet_length(body), 0) AS bytes FROM notes
       WHERE rowid > coalesce(
         (SELECT CAST(value AS INTEGER) FROM meta WHERE key = 'substring_index_cursor'), 0)
       ORDER BY rowid LIMIT ?`
    )
    .all(maxNotes) as Array<{ bytes: number | bigint }>;
  let total = 0;
  for (const [index, row] of rows.entries()) {
    total += Number(row.bytes);
    // Solo se recorta si el tope de bytes corta de verdad: si no, `maxNotes`, para que el
    // motor vea una página corta al final y deje la marca sin otra vacía detrás.
    if (total >= maxBytes && index + 1 < rows.length) return index + 1;
  }
  return maxNotes;
}

/** Lo que `grepVisibleBodies` guarda entre un lote y el siguiente de la misma llamada: el
 *  árbol de carpetas (`foldersList` del motor) y su huella, para no volver a pedirlo si
 *  no ha cambiado. */
export interface GrepBodiesSession {
  signature: string;
  folders: FoldersList;
}

export interface GrepBodiesResult {
  /** `rowid` → cuerpo, solo de las que siguen vivas, sin bloquear y VISIBLES. */
  bodies: Map<number, string>;
  /** La configuración de privados ya no se puede aplicar (una carpeta privada configurada
   *  desapareció): quien llama no devuelve nada (`privacy_config_unresolved`). */
  unresolved: boolean;
  session: GrepBodiesSession;
}

/**
 * El cuerpo de las notas de `rowids` que, AHORA, siguen vivas, sin bloquear y visibles,
 * en una sola transacción de lectura (D13, SPEC.md §6.3). El filtro de privados de la
 * herramienta es la instantánea del principio de la llamada, y entre ese turno y este (o
 * entre dos lotes) una ronda de sync puede haber movido una nota a una carpeta privada o
 * haberle puesto una etiqueta privada: por eso se rehace aquí, como el escritor dentro de
 * su turno (`PrivacyFilter.fromSnapshot`), con la carpeta efectiva y las etiquetas
 * (`note_tags`) leídas en la MISMA sentencia que el cuerpo, y el árbol de carpetas de esta
 * misma transacción. El árbol (`foldersList` del motor, que cuenta notas y recorre la
 * tabla) solo se vuelve a pedir si cambió la huella de `folders` desde el lote anterior.
 */
export function grepVisibleBodies(
  db: DatabaseSync,
  foldersList: () => FoldersList,
  rowids: readonly number[],
  privacy: PrivacyConfig,
  session: GrepBodiesSession | null
): GrepBodiesResult {
  return inReadTransaction(db, () => {
    const signature = String(
      (
        db
          .prepare(
            `SELECT json_group_array(json_array(id, parent_id, name, deleted)) AS sig
             FROM (SELECT id, parent_id, name, deleted FROM folders ORDER BY id)`
          )
          .get() as { sig: string }
      ).sig
    );
    const current =
      session && session.signature === signature ? session : { signature, folders: foldersList() };
    // Las columnas del filtro (`VISIBILITY_COLUMNS`), con la carpeta guardada de una nota
    // cuya carpeta ya no está viva, para subir por las lápidas (A2 del audit de privacidad).
    const rows = db
      .prepare(
        `SELECT n.rowid AS rid, n.id AS id, n.body AS body, ${VISIBILITY_COLUMNS},
                (SELECT GROUP_CONCAT(t.tag, char(10)) FROM note_tags AS t WHERE t.note_id = n.id) AS tags
         FROM json_each(?) AS wanted
         CROSS JOIN notes AS n ON n.rowid = wanted.value
         LEFT JOIN folders AS f ON f.id = n.folder_id
         WHERE n.deleted = 0 AND n.trashed_at IS NULL AND n.locked = 0`
      )
      .all(JSON.stringify(rowids)) as Array<{
      rid: number | bigint;
      id: string;
      body: string | null;
      folder_id: string;
      stored_folder_id: string | null;
      locked: number | bigint | null;
      tags: string | null;
    }>;
    const filter = PrivacyFilter.fromSnapshot(current.folders, visibilityEntries(db, rows), privacy);
    const bodies = new Map<number, string>();
    if (!filter.unresolved) {
      for (const row of rows) {
        if (!filter.isHiddenNote(String(row.id))) bodies.set(Number(row.rid), String(row.body ?? ''));
      }
    }
    return { bodies, unresolved: filter.unresolved, session: current };
  });
}
