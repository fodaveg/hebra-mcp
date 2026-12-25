/**
 * La búsqueda de una credencial de notas (SPEC.md §12.12): en un almacén de Hebra en memoria que solo
 * tiene esas notas. El índice de texto de la biblioteca es uno para todas, y buscar en él tarda según
 * lo que hay fuera, así que decía qué palabras hay en notas que la credencial no alcanza. Aquí busca
 * el propio motor, con sus índices, sus reglas y sus cursores, y lo de fuera no está.
 *
 * Vida: se abre con la primera búsqueda y se cierra a los `NOTE_INDEX_IDLE_MS` de la última, con el
 * almacén, o antes para hacer sitio. Una credencial retirada o caducada ya no busca, así que su texto
 * no pasa de ese plazo. En cada búsqueda se comparan las filas de la lista con las del almacén: entran
 * las que cambiaron y salen las que ya no están, se bloquearon o pasaron a privadas (quien llama no
 * las pasa). Nada de esto se escribe en disco.
 */
import type { DatabaseSync } from 'node:sqlite';
import {
  flushSubstringPending,
  SqliteLibraryEngine,
  type NotesScope,
  type SearchFilters,
  type SearchPage,
  type SqliteConn
} from '../hebra';
import { yieldToEventLoop } from './event-loop';
import { SerialQueue } from './serial-queue';
import { openNodeSqliteConn } from './sqlite-conn-node';
import type { SearchableNotes } from './types';

const MIB = 1024 * 1024;

/** Sin búsquedas durante este plazo, el índice se cierra. */
export const NOTE_INDEX_IDLE_MS = 60_000;
/** Texto que se indexa como mucho. El índice ocupa entre seis y nueve veces su texto, y
 *  tiene que caber en `NOTE_INDEXES_MAX_BYTES` para no construirlo en cada búsqueda. */
export const NOTE_INDEX_MAX_TEXT_BYTES = 3 * MIB;
/** Lo que guardan entre búsquedas los índices de una biblioteca; por encima, se cierra el menos usado. */
export const NOTE_INDEXES_MAX_BYTES = 32 * MIB;

/** Las notas de la credencial tienen más texto del que se indexa. */
export class NotesTextTooLargeError extends Error {
  constructor(readonly bytes: number) {
    super('Las notas tienen demasiado texto para buscar en ellas.');
  }
}

/** Una búsqueda, con los parámetros de `SqliteLibraryEngine.search`. */
export interface NoteSearch {
  query: string;
  cursor: string | null;
  limit: number | undefined;
  filters: SearchFilters | null;
  scope: NotesScope | null;
}

/** Un turno de lectura del almacén de la biblioteca. */
type ReadLibrary = <T>(operation: (db: DatabaseSync) => T) => Promise<T>;
type Row = Record<string, string | number | bigint | Uint8Array | null>;

/** Lo que Hebra deriva de cada nota y usan los filtros, con la columna de la nota. */
const DERIVED = { note_tags: 'note_id', note_props: 'note_id', links: 'src_note_id' } as const;
const DERIVED_TABLES = Object.keys(DERIVED) as Array<keyof typeof DERIVED>;

/** Cambia con todo lo que la búsqueda usa de una nota. */
const SEAL = `json_array(n.local_seq, n.folder_id, n.title, n.updated_at, n.favorite, n.archived_at, n.conflict_of,
  hex(n.body_sha256), hex(n.search_body_sha256))`;
const LIVE = 'n.deleted = 0 AND n.trashed_at IS NULL AND n.locked = 0';

// La lista entra como JSON: un solo parámetro, tenga las que tenga.
const IN_LIST = 'IN (SELECT value FROM json_each(?))';

interface NoteSeal {
  id: string;
  seal: string;
  bytes: number;
}

/** Las notas de `ids` que se pueden indexar, sin su texto. */
function readSeals(db: DatabaseSync, ids: readonly string[]): NoteSeal[] {
  const rows = db.prepare(`SELECT n.id AS id, ${SEAL} AS seal, octet_length(n.body) AS bytes
    FROM notes n WHERE n.id ${IN_LIST} AND ${LIVE}`).all(JSON.stringify(ids)) as Row[];
  return rows.map((row) => ({ id: String(row.id), seal: String(row.seal), bytes: Number(row.bytes ?? 0) }));
}

/** Las carpetas de esas notas con todas sus antecesoras, vivas o no: de ellas sale la carpeta efectiva. */
function readFolders(db: DatabaseSync, ids: readonly string[]): Row[] {
  return db.prepare(`WITH RECURSIVE above(id) AS (
      SELECT n.folder_id FROM notes n WHERE n.id ${IN_LIST}
      UNION SELECT f.parent_id FROM above JOIN folders f ON f.id = above.id WHERE f.parent_id IS NOT NULL)
    SELECT f.* FROM above CROSS JOIN folders f ON f.id = above.id`).all(JSON.stringify(ids)) as Row[];
}

interface NoteCopy {
  seal: string;
  rows: Array<[table: string, row: Row]>;
}

/** Una nota con lo que deriva de ella, o `null` si ya no se puede indexar. */
function readNote(db: DatabaseSync, id: string): NoteCopy | null {
  const found = db.prepare(`SELECT n.*, ${SEAL} AS seal FROM notes n WHERE n.id = ? AND ${LIVE}`).get(id) as Row | undefined;
  if (!found) return null;
  // El estado de la edición en tiempo real no se busca.
  const { seal, ydoc: _ydoc, base_ydoc: _baseYdoc, ...note } = found;
  const derived = DERIVED_TABLES.flatMap((table) =>
    (db.prepare(`SELECT * FROM ${table} WHERE ${DERIVED[table]} = ?`).all(id) as Row[])
      .map((row): [string, Row] => [table, row]));
  return { seal: String(seal), rows: [['notes', note], ...derived] };
}

function insertRow(db: DatabaseSync, table: string, row: Row): void {
  const columns = Object.keys(row);
  db.prepare(`INSERT INTO ${table}(${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`)
    .run(...Object.values(row));
}

/** El almacén en memoria con las notas de una credencial. */
class NoteSearchIndex {
  private readonly seals = new Map<string, string>();

  private constructor(
    private readonly db: DatabaseSync,
    private readonly conn: SqliteConn,
    private readonly engine: SqliteLibraryEngine
  ) {}

  static async open(): Promise<NoteSearchIndex> {
    const { db, conn } = openNodeSqliteConn(':memory:');
    try {
      return new NoteSearchIndex(db, conn, await SqliteLibraryEngine.open(conn, 'notes'));
    } catch (error) {
      db.close();
      throw error;
    }
  }

  /** Deja el índice con `ids` como están ahora en la biblioteca. Suelta el hilo entre dos notas. */
  async update(read: ReadLibrary, ids: readonly string[]): Promise<void> {
    const [current, folders] = await read((db) => [readSeals(db, ids), readFolders(db, ids)] as const);
    const bytes = current.reduce((sum, note) => sum + note.bytes, 0);
    if (bytes > NOTE_INDEX_MAX_TEXT_BYTES) throw new NotesTextTooLargeError(bytes);
    const wanted = new Set(current.map(({ id }) => id));
    for (const id of [...this.seals.keys()]) if (!wanted.has(id)) this.remove(id);
    this.db.exec('DELETE FROM folders');
    for (const folder of folders) insertRow(this.db, 'folders', folder);
    for (const { id, seal } of current) {
      if (this.seals.get(id) === seal) continue;
      const copy = await read((db) => readNote(db, id));
      this.remove(id);
      if (copy) this.add(id, copy);
      await yieldToEventLoop();
    }
  }

  search({ query, cursor, limit, filters, scope }: NoteSearch): SearchPage {
    return this.engine.search(query, cursor, limit, filters, scope);
  }

  get bytes(): number {
    const row = this.db.prepare('SELECT page_count * page_size AS bytes FROM pragma_page_count, pragma_page_size').get();
    return Number(row!.bytes);
  }

  close(): void {
    this.db.close();
  }

  private add(id: string, { seal, rows }: NoteCopy): void {
    for (const [table, row] of rows) insertRow(this.db, table, row);
    flushSubstringPending(this.conn);
    this.seals.set(id, seal);
  }

  private remove(id: string): void {
    if (!this.seals.delete(id)) return;
    this.db.prepare('DELETE FROM notes WHERE id = ?').run(id);
    for (const table of DERIVED_TABLES) this.db.prepare(`DELETE FROM ${table} WHERE ${DERIVED[table]} = ?`).run(id);
  }
}

interface KeptIndex {
  index: NoteSearchIndex;
  bytes: number;
  idle: NodeJS.Timeout;
}

/**
 * Los índices de las credenciales de notas de una biblioteca, uno por lista de notas. Las búsquedas van
 * de una en una: nunca se construyen dos índices a la vez.
 */
export class NoteSearchIndexes {
  private readonly queue = new SerialQueue();
  /** Del que hace más que no se usa al último. */
  private readonly kept = new Map<string, KeptIndex>();
  private closed = false;

  constructor(private readonly read: ReadLibrary, private readonly maxKeptBytes = NOTE_INDEXES_MAX_BYTES) {}

  /** Lanza `NotesTextTooLargeError` si las notas pasan de `NOTE_INDEX_MAX_TEXT_BYTES`. */
  search(notes: SearchableNotes, request: NoteSearch): Promise<SearchPage> {
    return this.queue.run(async () => {
      const key = notes.list.join(' ');
      const index = this.take(key) ?? await NoteSearchIndex.open();
      try {
        await index.update(this.read, notes.ids);
        const page = index.search(request);
        this.keep(key, index);
        return page;
      } catch (error) {
        index.close();
        throw error;
      }
    });
  }

  /** Cuántos índices hay abiertos. */
  get size(): number {
    return this.kept.size;
  }

  /** Cierra los que no se están usando; el que se use al cerrar no se guarda. */
  close(): void {
    this.closed = true;
    for (const key of [...this.kept.keys()]) this.take(key)!.close();
  }

  private take(key: string): NoteSearchIndex | undefined {
    const found = this.kept.get(key);
    if (!found) return undefined;
    clearTimeout(found.idle);
    this.kept.delete(key);
    return found.index;
  }

  private keep(key: string, index: NoteSearchIndex): void {
    const { bytes } = index;
    if (this.closed || bytes > this.maxKeptBytes) {
      index.close();
      return;
    }
    const idle = setTimeout(() => this.take(key)?.close(), NOTE_INDEX_IDLE_MS).unref();
    this.kept.set(key, { index, bytes, idle });
    let total = [...this.kept.values()].reduce((sum, one) => sum + one.bytes, 0);
    for (const [oldest, one] of this.kept) {
      if (total <= this.maxKeptBytes) return;
      total -= one.bytes;
      this.take(oldest)!.close();
    }
  }
}
