/**
 * `HebraLibraryPort` (`./types.ts`) en proceso, sobre `SqliteLibraryEngine` de Hebra y el
 * adaptador `node:sqlite` de `./sqlite-conn-node.ts`. Deliberadamente NO reutiliza
 * `LocalLibraryPort` (`library/local-port` de Hebra): ese puerto implementa el
 * `LibraryStorePort` completo (`tagRename`, `noteMove`, `folder*`, `file*`…), y D2
 * (SPEC.md §3) prohíbe que nada de eso sea alcanzable desde las herramientas. Este puerto
 * usa `SqliteLibraryEngine` directamente y expone solo lo que D2 permite. De los ficheros
 * sueltos (D10, 9 oct 2026) solo tiene una LECTURA propia (`filesIndex`); mandarlos a la
 * papelera y sacarlos (`fileTrash`/`fileRestore` del motor) solo existe dentro del turno
 * de escritura, y lo mismo reemplazar su contenido (`fileReplace`, D15, 10 oct 2026) y
 * crearlos, renombrarlos y moverlos (`fileCreate`/`fileRename`/`fileMove`, D17, 12 oct
 * 2026).
 *
 * Del mismo almacén salen tres vistas, todas por la MISMA cola (`SerialQueue`, ver su
 * cabecera) para que una ronda de sync y una escritura nunca se crucen en la conexión:
 * - `HebraLibraryPort` (esta clase): lo que ve la capa de herramientas.
 * - `SyncStorePort` (`syncStorePort()`, `./sync-port.ts`): el `LibraryPort` de Hebra
 *   que necesita `LibrarySyncEngine`; solo lo usa `src/sync/runner.ts`.
 * - `NoteWriteStore` (`writeExclusive()`): noteCreate/noteRead/noteSave en UN turno de
 *   la cola, para `./writes.ts` (crear = crear + guardar sin que una ronda se cuele en
 *   medio y suba una nota vacía). También lo demás que escribe `NoteWriter`: organizar,
 *   papelera, carpetas, adjuntos y, desde D10, la papelera de los ficheros sueltos.
 *
 * Solo lectura (SPEC.md §8, escritor único): con `mode: 'readOnly'` la SQLite se abre
 * con `readOnly: true` y toda escritura rechaza con `busy_other_instance`
 * (`./errors.ts`) antes de llegar al motor.
 *
 * Derivados: este fichero solo importa de `derive.ts` lo que no toca el analizador de
 * Markdown (`parseLinkRef`, `canonicalTitle`). `deriveNote` (que arrastra
 * `@codemirror/lang-markdown`) entra por `./writes.ts` y por el motor de sync de Hebra,
 * que deriva los registros entrantes él mismo (`decodeSnapshot` en `sync-engine.ts`).
 * El check del bundle que lo admite es `scripts/check-bundle.mjs`.
 */
import { chmod, mkdir } from 'node:fs/promises';
import { dirname } from 'node:path';
import type { DatabaseSync, StatementSync } from 'node:sqlite';
import {
  canonicalTitle,
  cleanSearchPage,
  parseLinkRef,
  SqliteLibraryEngine,
  SUBSTRING_INDEX_VERSION,
  type FoldersList,
  type LibraryOpenInfo,
  type LinkResolution,
  type NoteAuthors,
  type NoteRow,
  type NoteSaveInput,
  type NoteSaveResult,
  type NotesPage,
  type NotesScope,
  type SearchFilters,
  type SearchPage,
  type SqliteConn,
  type TagsList,
  type TitleCandidates
} from '../hebra';
import { existsSync } from 'node:fs';
import { applyConnectionMemoryPragmas, LIBRARY_CACHE_SIZE_KIB, openNodeSqliteConn, type NodeSqliteMode } from './sqlite-conn-node';
import {
  readFoldedTitleTargets,
  readFoldedTitleTargetsAmong,
  readLinkSources,
  readLinkSourcesAmong,
  readPropCounts,
  readPropsMatches,
  readPropValuesOfNotes,
  visitPropValues,
  type NotePropValues,
  type NoteValuesRequest,
  type PropCountsPage,
  type PropCountsRequest,
  type PropsMatch,
  type PropsMatchesRequest
} from './props-sql';
import {
  titlesInFolderRows,
  titlesInFoldersRows,
  visibleFolderCounts,
  visibleTagCounts,
  type FolderNoteTitle,
  type VisibleNotesScope
} from './visible-sql';
import { NoteSearchIndexes } from './note-search-index';
import { notesPageAmong } from './notes-among';
import { hasValuedProps, safeTextSearch, searchCheckingValues } from './search-safe';
import { FsBlobStore } from './blob-store-fs';
import {
  grepNotePage,
  grepNoteRowsFor,
  grepSubstringCandidates,
  grepVisibleBodies,
  inReadTransaction,
  substringFillPageSize,
  type GrepBodiesResult,
  type GrepBodiesSession,
  type GrepNoteRow,
  type GrepNotesFrom
} from './grep-sql';
import type { PrivacyConfig } from '../privacy/config';
import { busyOtherInstance, StoreError } from './errors';
import { ensureOperationsTable, sqliteOperationStore, type OperationStore } from './operations';
import {
  hasLegacyReplacePlans,
  migrateReplacePlansFromLibrary,
  openReplacePlansDatabase,
  replacePlansPathOf,
  readReplacePlanTargets,
  sqliteReplacePlanStore,
  type ReplacePlanStore
} from './replace-plans';
import { ensureFilePreviousTable, sqliteFilePreviousStore, type FilePreviousStore } from './file-previous';
import { ensureDocumentUndoTable, sqliteDocumentUndoStore, type DocumentUndoStore } from './document-undo';
import { openSessionInTurn } from './document-channel';
import { openJdPlansDatabase, sqliteJdPlanStore, type JdPlanStore } from './jd-plans';
import { blobNoteRefRows, nameLinkNoteRefRows } from './file-sql';
import { noteStateEngineOf } from './note-state-engine';
import {
  ensurePrivacyEpochIndexes,
  lockedLiveNoteIds,
  noteStamps,
  noteVisibilityRows,
  noteVisibilityRowsFor,
  privacyEpochOf,
  trashIndexRows
} from './privacy-sql';
import { ensurePrivateFoldersTable, readPrivateFolders, writePrivateFolders } from './private-folders';
import { SerialQueue } from './serial-queue';
import {
  foldersTrashOf,
  noteAuthorsOf,
  noteStatesOf,
  type FolderTrashEntry,
  type NoteStateRow
} from './state-reads';
import { createSyncStorePort, type SyncStorePort } from './sync-port';
import {
  attachDocumentSource,
  createDocumentSource,
  otherDocumentPins,
  type DocumentChannelSource
} from './document-channel';
import type {
  BlobNoteRef,
  FilesIndex,
  HebraLibraryPort,
  NoteAttachmentRow,
  NoteVersion,
  NoteVersionsList,
  NoteVisibilityEntry,
  PortSearchOptions,
  PrivacyRecheckRequest,
  PrivacyRecheckSnapshot,
  RememberedPrivateFolder,
  TrashIndex
} from './types';
import type { NoteWriteStore, NoteWriteTarget } from './writes';

/** Prefijo de un cuerpo bloqueado (`LOCKED_MARK` de `sqlite-engine.ts`). */
const LOCKED_BODY_PREFIX = 'hebra-locked:';

/** Notas por página del relleno del índice de subcadena (`fillSubstringIndex`): el tope
 *  del motor (`SUBSTRING_INDEX_BATCH_MAX`, 250), que no exporta `node.ts`. Si se pide
 *  más, el motor lo recorta igual. */
export const SUBSTRING_FILL_PAGE = 250;

/** Y bytes de cuerpo por página, más o menos: la página se corta en la nota con la que el
 *  cuerpo acumulado llega a esto (`substringFillPageSize`). El motor calcula el texto
 *  visible de cada nota en JS dentro de su transacción, así que 250 notas de 1 MB serían un
 *  turno de la cola de segundos; con este tope, una página es de unas decenas de ms. */
export const SUBSTRING_FILL_PAGE_BYTES = 2 * 1024 * 1024;

/** Lo que hizo `fillSubstringIndex`: si había algo pendiente (`ran`), cuántas notas
 *  indexó y si el índice quedó completo (`done`). */
export interface SubstringFillResult {
  ran: boolean;
  indexed: number;
  done: boolean;
}

/** Una ref de enlace resuelta con el motor; lo que no es un enlace, `missing`. */
function resolveRef(engine: SqliteLibraryEngine, ref: string): LinkResolution {
  const parsed = parseLinkRef(ref);
  if (!parsed) return { status: 'missing', candidates: [] };
  return engine.resolveLink(parsed);
}

/** Autoridad de una apertura compartida, nunca deducida de la SQLite ni del path. */
export interface SpaceStoreAccess {
  spaceId: string;
  scope: string;
  /** Validación fresca contra el relé: solo al abrir, nunca dentro del turno FIFO. */
  authorize(): Promise<void>;
  /** Sin red y síncrona: lanza si una revocación ya se vio (en este proceso o marcada en
   *  disco por otro). Es la que se mira dentro del turno FIFO antes de cada mutación, para
   *  que una latencia del relé no bloquee la cola de escrituras. */
  assertActive(): void;
}

export interface OpenNodeLibraryOptions {
  /** Guardia local de la cuenta dueña, también dentro del turno de escritura. */
  assertActive?: () => void;
  spaceAccess?: SpaceStoreAccess;
  /** Ruta del fichero SQLite, o `:memory:` (tests). */
  sqlitePath: string;
  /** Directorio de datos, donde cuelga `blobs/`. Sin él, los adjuntos se guardan en
   *  memoria (`MemoryBlobStore` de Hebra): basta para los tests, v1 no sirve adjuntos. */
  dataDir?: string;
  deviceLabel?: string;
  /** `readWrite` (por defecto): el escritor único. `readOnly`: otra instancia tiene el
   *  bloqueo (SPEC.md §8); la base tiene que existir ya. */
  mode?: NodeSqliteMode;
}

export async function openNodeLibraryPort(
  options: OpenNodeLibraryOptions
): Promise<NodeLibraryPort> {
  const mode = options.mode ?? 'readWrite';
  if (options.sqlitePath !== ':memory:' && mode === 'readWrite') {
    await mkdir(dirname(options.sqlitePath), { recursive: true, mode: 0o700 });
  }
  const { db, conn } = openNodeSqliteConn(options.sqlitePath, mode);
  const blobs = options.dataDir ? new FsBlobStore(options.dataDir) : undefined;
  let engine: SqliteLibraryEngine;
  try {
    // Escritor único (SPEC.md §8): `journalMode: 'WAL'` para que los lectores de las
    // demás instancias (`openReadOnly`, cada uno su propia conexión `node:sqlite` con
    // `readOnly: true`) convivan con esta sin bloquearse. El lector no toca pragmas ni
    // esquema (`openReadOnly` de `SqliteLibraryEngine`: la base ya existe, la creó el
    // escritor).
    engine =
      mode === 'readWrite'
        ? await SqliteLibraryEngine.open(conn, options.deviceLabel ?? 'Claude', {
            journalMode: 'WAL',
            ...(blobs ? { blobs } : {})
          })
        : await SqliteLibraryEngine.openReadOnly(conn, options.deviceLabel ?? 'Claude', {
            ...(blobs ? { blobs } : {})
          });
  } catch (error) {
    db.close();
    throw error;
  }
  // Caché de páginas pequeña (por defecto SQLite da 2 MB a cada conexión) y sin `mmap`: las
  // páginas mapeadas contarían en el cgroup. Medido el 6 nov: un contexto ocioso baja de ~3,0
  // a ~1,6 MiB. Se aplica también al lector.
  applyConnectionMemoryPragmas(db, LIBRARY_CACHE_SIZE_KIB);
  try {
    const savedSpace = db.prepare("SELECT value FROM meta WHERE key = 'space_id'").get() as { value: string } | undefined;
    const savedScope = db.prepare("SELECT value FROM meta WHERE key = 'mcp_agent_scope'").get() as { value: string } | undefined;
    const access = options.spaceAccess;
    if (savedSpace && (!access || savedSpace.value !== access.spaceId || savedScope?.value !== access.scope)) {
      throw new StoreError('space_access_denied');
    }
    if (access) {
      await access.authorize();
      if (!savedSpace) {
        if (mode !== 'readWrite' || engine.libraryOpen().notesCount !== 0 || savedScope) throw new StoreError('space_access_denied');
        db.prepare('INSERT INTO meta(key,value) VALUES (?,?)').run('space_id', access.spaceId);
        db.prepare('INSERT INTO meta(key,value) VALUES (?,?)').run('mcp_agent_scope', access.scope);
      }
    }
  } catch (error) { db.close(); throw error; }
  if (options.sqlitePath !== ':memory:' && mode === 'readWrite') {
    await secureSqliteFileModes(options.sqlitePath);
  }
  // Registro de idempotencia de `hebra_edit_note` (`./operations.ts`): tabla propia de
  // hebra-mcp; solo la crea (y la escribe) el escritor.
  if (mode === 'readWrite') ensureOperationsTable(db);
  // Contenido anterior de los ficheros sueltos reemplazados (D15, `./file-previous.ts`).
  if (mode === 'readWrite') ensureFilePreviousTable(db);
  // Inversas de los lotes de documentos, para deshacer (B-M04, `./document-undo.ts`).
  if (mode === 'readWrite') ensureDocumentUndoTable(db);
  // Memoria de las carpetas privadas (A3 del audit de privacidad, `./private-folders.ts`).
  if (mode === 'readWrite') ensurePrivateFoldersTable(db);
  // Índices de la época de privacidad de la puerta final (`./privacy-sql.ts`).
  if (mode === 'readWrite') ensurePrivacyEpochIndexes(db);
  // Planes de `hebra_jd_new_id` (D18, `./jd-plans.ts`): solo el escritor, y en su propio
  // fichero, para no mover la época de privacidad de un lector al simular.
  // Las dos bases de planes (también los de `hebra_replace_in_notes`, D14, `./replace-plans.ts`)
  // se abren AL PRIMER USO (`jdPlansHandle`, `replacePlansHandle`), no aquí: cada conexión
  // ociosa cuesta memoria y la mayoría de los contextos no usan planes. Única excepción: si
  // `library.sqlite` aún guarda los planes de replace de una versión anterior, se abre y se
  // migra ya (solo el escritor), como antes.
  let replacePlansDb: DatabaseSync | null = null;
  if (mode === 'readWrite') {
    try {
      if (hasLegacyReplacePlans(db)) {
        replacePlansDb = openReplacePlansDatabase(options.sqlitePath);
        migrateReplacePlansFromLibrary(db, replacePlansDb, options.sqlitePath);
      }
    } catch (error) {
      replacePlansDb?.close();
      db.close();
      throw error;
    }
  }
  return new NodeLibraryPort(engine, db, mode, conn, null, replacePlansDb, options.sqlitePath, options.spaceAccess, options.assertActive, options.dataDir);
}

/**
 * SPEC.md §6.1: ficheros de datos en 0600 (el directorio ya se crea 0700, arriba).
 * `node:sqlite` crea `library.sqlite` con `open(2)` y el modo por defecto del SO
 * (`0666` menos umask, típicamente 0644): no acepta un modo propio al crear el fichero.
 * `journalMode: 'WAL'` (`SqliteLibraryEngine.open`, más arriba) añade `-wal`/`-shm` con
 * el mismo problema, y para cuando esta función corre ya existen los tres: `open()` ya
 * ejecutó `PRAGMA journal_mode=WAL` y escribió el esquema (`SCHEMA_SQL` +
 * `bootstrapLibraryId`), que en WAL crea `-wal`/`-shm` de inmediato, sin esperar a la
 * primera escritura del llamante. Se prefiere corregir aquí (en vez de
 * `process.umask(0o077)` al arrancar el proceso) para no afectar a nada más que abra
 * ficheros en el mismo proceso sin necesidad. `chmod` no distingue si el fichero es
 * nuevo o ya existía con permisos más abiertos (el bug medido: 0644): lo deja en 0600
 * en los dos casos.
 */
async function secureSqliteFileModes(sqlitePath: string): Promise<void> {
  await chmod(sqlitePath, 0o600);
  for (const suffix of ['-wal', '-shm']) {
    try {
      await chmod(`${sqlitePath}${suffix}`, 0o600);
    } catch (error) {
      // El checkpoint pudo truncar y borrar el `-wal` (o nunca hubo escritura que
      // activara `-shm`): sin ficheros que corregir, no es un fallo.
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
  }
}

export class NodeLibraryPort implements HebraLibraryPort, NoteWriteTarget {
  private readonly queue = new SerialQueue();
  private syncView: SyncStorePort | null = null;
  private documents: DocumentChannelSource | null = null;
  private jdPlanStore: JdPlanStore | null = null;
  private closed = false;
  /** Consultas propias ya preparadas (una vez por conexión; `close` las suelta). */
  private readonly statements = new Map<string, StatementSync>();
  private operationStore: OperationStore | null = null;
  private replacePlanStore: ReplacePlanStore | null = null;
  private looseFilePreviousStore: FilePreviousStore | null = null;
  private documentUndoStore: DocumentUndoStore | null = null;
  /** `meta.library_id`: lo escribe `bootstrapLibraryId` al abrir y nada lo cambia
   *  mientras la conexión vive (`libraryReset` solo borra `binding` y `since_seq`). */
  private libraryIdCache: string | null = null;
  /** Carpetas privadas que este proceso anotó (A3): un lector no puede escribirlas en la
   *  tabla, y las recuerda mientras viva este puerto. Clave `ruta\0id`. */
  private readonly privateFoldersInProcess = new Map<string, RememberedPrivateFolder>();
  /** Vaciados de la biblioteca (`libraryReset`) hechos por esta conexión: parte de la época
   *  de privacidad (`epochRow`). */
  private resets = 0;
  /** Recorridos de varios turnos en curso (`walking`), y quien espera a que acaben. */
  private walks = 0;
  private readonly walksDone: Array<() => void> = [];
  /** Donde buscan las credenciales de notas (`PortSearchOptions.among`). */
  private readonly noteIndexes = new NoteSearchIndexes((operation) => this.readOpen(() => operation(this.db)));

  constructor(
    private readonly engine: SqliteLibraryEngine,
    private readonly db: DatabaseSync,
    readonly mode: NodeSqliteMode = 'readWrite',
    private readonly conn?: SqliteConn,
    /** La base de los planes de `hebra_jd_new_id` (D18, `./jd-plans.ts`): solo el escritor. */
    private jdPlansDb: DatabaseSync | null = null,
    /** La base de los planes de `hebra_replace_in_notes` (D14, `./replace-plans.ts`): solo el escritor. */
    private replacePlansDb: DatabaseSync | null = null,
    /** Ruta de `library.sqlite` (o `:memory:`): de ella cuelga el fichero de los planes que lee un lector. */
    private readonly librarySqlitePath: string = ':memory:',
    private readonly spaceAccess?: SpaceStoreAccess,
    private readonly assertAccountActive?: () => void,
    /** Directorio de datos, de donde cuelgan `blobs/` y el diario de blobs sustituidos (B-N21). */
    private readonly dataDir?: string
  ) {}

  /** `true` si esta instancia es el escritor único y la conexión sigue abierta. */
  get writable(): boolean {
    return this.mode === 'readWrite' && !this.closed;
  }

  private read<T>(operation: () => T | Promise<T>): Promise<T> {
    return this.queue.run(operation);
  }

  private write<T>(operation: () => T | Promise<T>): Promise<T> {
    return this.writable ? this.queue.run(operation) : Promise.reject(busyOtherInstance());
  }

  /** Se ejecuta dentro del turno FIFO, después de cualquier página de sync pendiente. Sin
   *  red: la validación fresca va antes y después de la invocación, fuera de la cola. */
  private assertSpaceUserWrite(): void {
    this.assertAccountActive?.();
    this.spaceAccess?.assertActive();
    try {
      this.engine.assertSpaceUserWrite();
    } catch (error) {
      if (error instanceof Error && error.message === 'library_space_read_only') {
        throw new StoreError('client_outdated');
      }
      if (error instanceof Error && error.message === 'library_space_not_ready') {
        throw new StoreError('space_not_ready');
      }
      throw error;
    }
  }

  /** Consulta propia preparada una sola vez por conexión (como `statementFor` de
   *  `./sqlite-conn-node.ts`). La conexión es de `readBigInts`: igual que antes. */
  private prepared(sql: string): StatementSync {
    let statement = this.statements.get(sql);
    if (!statement) {
      statement = this.db.prepare(sql);
      this.statements.set(sql, statement);
    }
    return statement;
  }

  /** El id de la biblioteca, sin turno de cola tras la primera vez. Solo dentro de un
   *  turno de la cola (la primera llamada lee del motor). */
  private libraryIdSync(): string {
    this.libraryIdCache ??= this.engine.libraryOpen().libraryId;
    return this.libraryIdCache;
  }

  async libraryOpen(): Promise<LibraryOpenInfo> {
    return this.read(() => this.engine.libraryOpen());
  }

  async libraryId(): Promise<string> {
    if (this.libraryIdCache !== null) return this.libraryIdCache;
    return this.read(() => this.libraryIdSync());
  }

  async noteCreate(folderId?: string | null): Promise<NoteRow> {
    return this.write(() => {
      this.assertSpaceUserWrite();
      return this.engine.noteCreate(folderId ?? null);
    });
  }

  async noteRead(id: string): Promise<NoteRow | null> {
    return this.read(() => this.engine.noteRead(id));
  }

  async noteSave(input: NoteSaveInput): Promise<NoteSaveResult> {
    return this.write(() => {
      this.assertSpaceUserWrite();
      return this.engine.noteSave(input);
    });
  }

  async notesPage(
    cursor: string | null,
    limit: number,
    scope: NotesScope = { kind: 'all' },
    onlyIds?: readonly string[]
  ): Promise<NotesPage> {
    return this.read(() => onlyIds === undefined
      ? this.engine.notesPage(cursor, limit, scope)
      : notesPageAmong(this.engine, this.db, onlyIds, { cursor, limit, scope }));
  }

  async foldersList(): Promise<FoldersList> {
    return this.read(() => this.engine.foldersList());
  }

  async tagsList(): Promise<TagsList> {
    return this.read(() => this.engine.tagsList());
  }

  async resolveLink(ref: string): Promise<LinkResolution> {
    const [resolution] = await this.resolveLinks([ref]);
    return resolution;
  }

  /** `resolveLink` de varias refs en UN turno de la cola, en el mismo orden. Una ref que
   *  no es un enlace (`parseLinkRef` da `null`) sale `missing` sin preguntar al motor. */
  async resolveLinks(refs: readonly string[]): Promise<LinkResolution[]> {
    return this.read(() => refs.map((ref) => resolveRef(this.engine, ref)));
  }

  async backlinks(
    id: string,
    cursor: string | null = null,
    limit?: number,
    onlyIds?: readonly string[]
  ): Promise<NotesPage> {
    return this.read(() => this.engine.backlinks(id, cursor, limit, onlyIds));
  }

  /** Con `options.embedded`, la búsqueda entera del motor (también por ficheros
   *  incrustados); con `options.among`, en el índice aparte de esas notas
   *  (`./note-search-index.ts`); si no, la de solo título y cuerpo (`./search-safe.ts`, M6). Quien llama
   *  decide con la configuración de privados de la llamada (`hasPrivates`). */
  async search(
    q: string,
    cursor: string | null,
    limit?: number,
    filters?: SearchFilters | null,
    scope?: NotesScope | null,
    options?: PortSearchOptions
  ): Promise<SearchPage> {
    const among = options?.among;
    if (among) {
      const request = { query: q, cursor, limit, filters: filters ?? null, scope: scope ?? null };
      return cleanSearchPage(await this.walking(() => this.noteIndexes.search(among, request)));
    }
    const alive = (): void => {
      // Un `close()` forzado mientras se cedía el hilo: error con código, no una consulta sobre una conexión cerrada.
      if (this.closed) throw busyOtherInstance();
    };
    const page = async (from: string | null, size: number | undefined, used: SearchFilters | null): Promise<SearchPage> => cleanSearchPage(
      options?.embedded === true
        ? this.engine.search(q, from, size, used, scope ?? null)
        : await safeTextSearch(this.engine, this.db, q, from, size, used, scope ?? null, this.conn, this.writable, alive)
    );
    if (filters && hasValuedProps(filters)) {
      return this.walking(() => searchCheckingValues({
        db: this.db,
        cursor,
        limit,
        filters,
        page: (from, used) => page(from, 200, used),
        turn: (operation) => this.readOpen(operation)
      }));
    }
    return this.read(() => page(cursor, limit, filters ?? null));
  }

  /** Un turno de un recorrido (`walking`): con un `close()` forzado a mitad, un error con código, no una
   *  consulta sobre una conexión cerrada. `closeWhenIdle` espera a que termine: ahí no pasa. */
  private readOpen<T>(operation: () => T): Promise<T> {
    return this.read(() => {
      if (this.closed) throw busyOtherInstance();
      return operation();
    });
  }

  /**
   * Un recorrido de varios turnos de la cola: entre dos no hay nada encolado, así que
   * `closeWhenIdle` no lo vería. Cuenta hasta que termina, también si lanza un error.
   */
  private async walking<T>(run: () => Promise<T>): Promise<T> {
    this.walks += 1;
    try {
      return await run();
    } finally {
      this.walks -= 1;
      if (this.walks === 0) {
        for (const resolve of this.walksDone.splice(0)) resolve();
      }
    }
  }

  async notesByTitlePrefix(prefix: string, limit?: number): Promise<TitleCandidates> {
    return this.read(() => this.engine.notesByTitlePrefix(canonicalTitle(prefix), limit));
  }

  /**
   * TODAS las notas vivas cuyo título normalizado (`canonicalTitle`) es exactamente
   * `title`, por id. `notesByTitlePrefix` del motor corta a 50 por prefijo: con más de 50
   * notas del mismo título (o 50 ocultas por privacidad delante de la visible), las que
   * quedan fuera no se veían. SQL propio sobre `notes`/`folders` de `schema.sql`, con la
   * misma carpeta efectiva que `notesByTitlePrefix`; el filtro de privados lo aplica
   * quien llama, sobre TODAS, antes de decidir nada.
   */
  async notesByExactTitle(title: string, onlyIds?: readonly string[]): Promise<TitleCandidates> {
    const normalized = canonicalTitle(title);
    // Con `onlyIds`, `+` deja sin usar el índice de títulos, que es de toda la biblioteca.
    const titled = onlyIds === undefined
      ? { where: 'n.title_norm = ?', bind: [normalized] }
      : { where: '+n.title_norm = ? AND n.id IN (SELECT value FROM json_each(?))', bind: [normalized, JSON.stringify(onlyIds)] };
    return this.read(() => {
      const rows = this.prepared(
        `SELECT n.id AS id, n.title AS title,
                CASE WHEN f.id IS NOT NULL AND f.deleted = 0 THEN n.folder_id ELSE 'root' END AS folder_id
         FROM notes n LEFT JOIN folders f ON f.id = n.folder_id
         WHERE ${titled.where} AND n.deleted = 0 AND n.trashed_at IS NULL
         ORDER BY n.id`
      ).all(...titled.bind) as Array<{ id: string; title: string | null; folder_id: string }>;
      return {
        items: rows.map((row) => ({
          id: String(row.id),
          title: String(row.title ?? ''),
          folderId: String(row.folder_id)
        }))
      };
    });
  }

  /** Propiedades del frontmatter, solo de las notas visibles de las reglas que se pasan: SQL
   *  propio en `./props-sql.ts` y `./visible-sql.ts`. */
  async propCounts(request: PropCountsRequest): Promise<PropCountsPage> {
    return this.read(() => readPropCounts(this.db, request));
  }

  async propsMatches(request: PropsMatchesRequest): Promise<PropsMatch[]> {
    const conn = this.conn;
    if (!conn) throw new Error('propsMatches: puerto sin conexión del motor');
    return this.read(() => readPropsMatches(this.db, conn, request));
  }

  async visitPropValues(
    key: string,
    scope: VisibleNotesScope,
    visit: (noteId: string, value: string) => void
  ): Promise<void> {
    return this.read(() => visitPropValues(this.db, key, scope, visit));
  }

  /** Recuentos sobre visibles de `hebra_list_tags` y `hebra_list_folders`, y las notas de una
   *  carpeta para el motor JD: SQL propio en `./visible-sql.ts`. */
  async visibleTagCounts(scope: VisibleNotesScope): Promise<Map<string, number>> {
    return this.read(() => visibleTagCounts(this.db, scope));
  }

  async visibleFolderCounts(scope: VisibleNotesScope): Promise<Map<string, number>> {
    return this.read(() => visibleFolderCounts(this.db, scope));
  }

  async titlesInFolder(folderId: string): Promise<FolderNoteTitle[]> {
    return this.read(() => titlesInFolderRows(this.db, folderId));
  }

  async propValuesOfNotes(notes: readonly NoteValuesRequest[], keys: readonly string[], maxChars: number): Promise<NotePropValues> {
    return this.read(() => readPropValuesOfNotes(this.db, notes, keys, maxChars));
  }

  async notesByFoldedTitle(title: string, onlyIds?: readonly string[]): Promise<string[]> {
    return this.read(() => (onlyIds === undefined
      ? readFoldedTitleTargets(this.db, title)
      : readFoldedTitleTargetsAmong(this.db, title, onlyIds)).map((target) => target.id));
  }

  async linkSources(noteIds: readonly string[], onlyIds?: readonly string[]): Promise<string[]> {
    return this.read(() => onlyIds === undefined
      ? readLinkSources(this.db, noteIds)
      : readLinkSourcesAmong(this.db, noteIds, onlyIds));
  }

  /**
   * Carpeta efectiva (y la guardada, si no está viva), si está bloqueada y etiquetas de cada
   * nota viva, en UNA consulta (comentario de `./types.ts`). SQL propio de hebra-mcp en
   * `./privacy-sql.ts`, sobre `this.db` (el mismo `DatabaseSync` del adaptador) y por la
   * cola serie como cualquier otra lectura.
   */
  async notesVisibilityIndex(): Promise<NoteVisibilityEntry[]> {
    return this.read(() => noteVisibilityRows(this.db));
  }

  /** `notesVisibilityIndex()` solo de las notas de `ids` (`noteVisibilityRowsFor`,
   *  `./privacy-sql.ts`), por la cola serie como cualquier otra lectura. */
  async notesVisibilityIndexFor(ids: readonly string[]): Promise<NoteVisibilityEntry[]> {
    return this.read(() => noteVisibilityRowsFor(this.db, ids, (sql) => this.prepared(sql)));
  }

  /** Ids de las notas vivas bloqueadas (`lockedLiveNoteIds`, `./privacy-sql.ts`), por la cola
   *  serie como cualquier otra lectura. */
  async lockedLiveNoteIds(): Promise<string[]> {
    return this.read(() => lockedLiveNoteIds(this.db, (sql) => this.prepared(sql)));
  }

  /** Lo que lee la puerta final (`src/server/privacy-gate.ts`): árbol de carpetas, índice
   *  de visibilidad, memoria de las carpetas privadas (la tabla y lo que este proceso anotó
   *  sin poder escribirla), sellos y, si se piden, papelera, ficheros sueltos y quién enlaza
   *  cada SHA-256, en una transacción de lectura dentro de un turno de la cola.
   *
   *  El índice de visibilidad no es el de la biblioteca entera (pieza A2 del plan de memoria,
   *  6 nov 2026: eran todas las notas vivas en cada llamada), sino el de las notas que la
   *  puerta juzga: `request.visibility` y las que salen de lo leído aquí mismo, en la misma
   *  transacción. De lo que se juzga con `PrivacyFilter`, solo eso depende de otras notas:
   *  - las notas de cada plan de `operationTargets` (`passGate`, todas tienen que verse);
   *  - las notas que enlazan cada fichero suelto (`FilesIndex.refs`) y cada SHA-256
   *    (`blobRefs`), por la regla (b) de `FileFilter.isHiddenReference`;
   *  - con ficheros, TODAS las bloqueadas vivas: `PrivacyFilter.hasHiddenLockedNote` las
   *    recorre (variante de A1 de `FileFilter`).
   *  El resto (carpetas, etiquetas, la subida por las lápidas de cada nota, que va en su
   *  propia fila) no mira otras notas. Una nota que falte cuenta como oculta. */
  async privacyRecheck(request: PrivacyRecheckRequest): Promise<PrivacyRecheckSnapshot> {
    return this.read(() =>
      inReadTransaction(this.db, () => {
        const remembered = this.rememberedRows();
        const snapshot: PrivacyRecheckSnapshot = {
          folders: this.engine.foldersList(),
          notes: [],
          remembered,
          epoch: this.epochRow(remembered),
          stamps: noteStamps(this.db, request.notes),
          check: request.check ? request.check() : true
        };
        const visibility = new Set(request.visibility);
        const prepare = (sql: string): StatementSync => this.prepared(sql);
        if (request.operationTargets?.length) {
          // Los planes viven en su propio fichero (`./replace-plans.ts`): el escritor usa su
          // conexión y un lector abre el fichero en solo lectura, sin tocar la biblioteca.
          const plans = new Map<string, { privacySha256: string; noteIds: string[] }>();
          // Un escritor sin la base abierta solo la abre si el fichero ya existe: sin él no hay planes.
          const plansDb = this.replacePlansDb ?? this.replacePlansHandleIfExists();
          if (plansDb) {
            const store = this.replacePlanStore ??= sqliteReplacePlanStore(plansDb);
            for (const id of request.operationTargets) {
              const plan = store.plan(id);
              if (plan && plan.libraryId === this.libraryIdSync() && plan.state !== 'expired') {
                plans.set(id, { privacySha256: plan.privacySha256, noteIds: store.notes(id).map((note) => note.noteId) });
              }
            }
          } else {
            for (const [id, plan] of readReplacePlanTargets(this.librarySqlitePath, request.operationTargets, this.libraryIdSync())) {
              plans.set(id, plan);
            }
          }
          snapshot.operationPlans = plans;
          for (const plan of plans.values()) for (const noteId of plan.noteIds) visibility.add(noteId);
        }
        if (request.files || request.blobs.length > 0) {
          snapshot.files = this.filesRows();
          for (const ref of snapshot.files.refs) visibility.add(ref.noteId);
          for (const noteId of lockedLiveNoteIds(this.db, prepare)) visibility.add(noteId);
        } else if (request.trash) snapshot.trash = trashIndexRows(this.db);
        if (request.blobs.length > 0) {
          snapshot.blobRefs = request.blobs.map((sha256) => blobNoteRefRows(this.db, sha256.toLowerCase()));
          for (const refs of snapshot.blobRefs) for (const ref of refs) visibility.add(ref.noteId);
        }
        snapshot.notes = noteVisibilityRowsFor(this.db, [...visibility], prepare);
        return snapshot;
      })
    );
  }

  /** La época de privacidad (`privacyEpochOf`, `./privacy-sql.ts`), en una transacción de
   *  lectura dentro de un turno de la cola. */
  async privacyEpoch(): Promise<string> {
    return this.read(() => inReadTransaction(this.db, () => this.epochRow(this.rememberedRows())));
  }

  /** La época (`privacyEpochOf`) con lo que solo sabe este puerto: los vaciados de la
   *  biblioteca que hizo esta conexión (`libraryReset` del sync), que dejan las sumas como
   *  estaban si se vuelve a bajar lo mismo. Los de otra conexión los ve `data_version`. */
  private epochRow(remembered: readonly RememberedPrivateFolder[]): string {
    return `${privacyEpochOf(this.db, remembered)}:${this.resets}`;
  }

  /** Notas de la papelera y todas las filas de carpeta (`trashIndexRows`, `./privacy-sql.ts`),
   *  de una misma transacción de lectura. */
  async trashIndex(): Promise<TrashIndex> {
    return this.read(() => inReadTransaction(this.db, () => trashIndexRows(this.db)));
  }

  async notesLinkingBlobs(sha256s: readonly string[]): Promise<BlobNoteRef[][]> {
    return this.read(() => sha256s.map((sha256) => blobNoteRefRows(this.db, sha256.toLowerCase())));
  }

  /** La tabla (si existe) y lo que este proceso anotó sin poder escribirla, sin repetir. */
  async rememberedPrivateFolders(): Promise<RememberedPrivateFolder[]> {
    return this.read(() => this.rememberedRows());
  }

  /** `rememberedPrivateFolders` sin cola (también la usa `privacyRecheck`). */
  private rememberedRows(): RememberedPrivateFolder[] {
    const all = new Map<string, RememberedPrivateFolder>();
    for (const entry of [...readPrivateFolders(this.db), ...this.privateFoldersInProcess.values()]) {
      all.set(`${entry.pathKey}\u0000${entry.folderId}`, entry);
    }
    return [...all.values()];
  }

  async rememberPrivateFolders(
    fresh: readonly RememberedPrivateFolder[],
    configured: readonly string[]
  ): Promise<void> {
    const keep = new Set(configured);
    for (const [key, entry] of this.privateFoldersInProcess) {
      if (!keep.has(entry.pathKey)) this.privateFoldersInProcess.delete(key);
    }
    for (const entry of fresh) {
      if (keep.has(entry.pathKey)) this.privateFoldersInProcess.set(`${entry.pathKey}\u0000${entry.folderId}`, entry);
    }
    // El escritor la deja también en la tabla; un lector no puede, y se queda con lo suyo.
    if (!this.writable) return;
    await this.write(() => writePrivateFolders(this.db, fresh, configured, Date.now()));
  }

  /** Las tres consultas de `filesRows` en una misma transacción de lectura: ficheros,
   *  referencias y papelera del mismo instante. */
  async filesIndex(): Promise<FilesIndex> {
    return this.read(() => inReadTransaction(this.db, () => this.filesRows()));
  }

  /**
   * La consulta de `filesIndex`, sin cola (también la usa `writeExclusive`). SQL propio de
   * hebra-mcp sobre `files`, `blobs`, `links`, `note_blob_refs` y `notes` de `schema.sql`,
   * como `trashIndexRows` (`./privacy-sql.ts`),
   * y no `filesPage` ni `filesFindByName` del motor: esos no paginan con un cursor que
   * se pueda usar desde fuera y su aviso de que quedan más delataría una cola de ficheros
   * ocultos (D10, SPEC.md §5 y §6.3).
   * - Ficheros: todos los que no son lápida, vivos y de la papelera, con la carpeta
   *   GUARDADA y lo que su fila de `blobs` sepa (puede no haberla).
   * - Referencias: qué notas (que no sean lápida, vivas o de la papelera) enlazan cada
   *   fichero. Tres ramas:
   *   1. `links` con un enlace `file` y su nombre exacto, y
   *   2. `links` con un enlace `blob` y el SHA-256 de sus bytes: las dos, la definición
   *      del motor (`backlinks` de `sqlite-engine.ts`);
   *   3. `note_blob_refs` con ese SHA-256. Hace falta porque una nota BLOQUEADA no
   *      deriva enlaces (`lockedDerived` de `derive.ts` deja `links` vacía, saldrían del
   *      texto cifrado) y sí conserva sus adjuntos, que van en claro en la cabecera: sin
   *      esta rama, el adjunto de una nota bloqueada y oculta no ocultaba el fichero
   *      suelto con esos mismos bytes.
   *   La ruta del enlace (`target_path`) no se mira, así que un homónimo cuenta: de más,
   *   nunca de menos. El hash se compara en minúsculas, que es como lo guardan `links` y
   *   `note_blob_refs`; el motor da por hecho que `files` lo guarda igual, aquí no. Por
   *   ese `lower()` las dos ramas del hash llevan `CROSS JOIN`, que en SQLite fija el
   *   orden: manda `files` y cada fichero sondea `links_by_target` o
   *   `note_blob_refs_by_sha256`. Sin él, el planificador recorría todos los enlaces
   *   `blob` (uno por adjunto de cada nota) y, por cada uno, `files` entera, porque
   *   `lower()` no deja usar `files_by_sha256` (medido con `EXPLAIN QUERY PLAN`).
   * - El índice de la papelera, del mismo turno: el filtro lo necesita para saber si una
   *   nota de la papelera que enlaza un fichero se ve, y para subir por las carpetas ya
   *   borradas.
   */
  private filesRows(): FilesIndex {
    const files = this.prepared(
        `SELECT fl.id AS id, fl.folder_id AS folder_id, fl.name AS name,
                lower(fl.sha256) AS content_sha,
                coalesce(fl.updated_at, fl.created_at, 0) AS updated_at,
                fl.trashed_at AS trashed_at, b.byte_length AS byte_length, b.mime AS mime,
                fl.local_seq AS local_seq
         FROM files fl
         LEFT JOIN blobs b ON b.sha256 = fl.sha256
         WHERE fl.deleted = 0`
    ).all() as Array<{
      id: string;
      folder_id: string;
      name: string;
      content_sha: string;
      updated_at: number | bigint;
      trashed_at: number | bigint | null;
      byte_length: number | bigint | null;
      mime: string | null;
      local_seq: number | bigint;
    }>;
    const refs = this.prepared(
        `SELECT fl.id AS file_id, n.id AS note_id, n.trashed_at IS NOT NULL AS note_trashed
         FROM files fl
         JOIN links l ON l.target_kind = 'file' AND l.target = fl.name
         JOIN notes n ON n.id = l.src_note_id
         WHERE fl.deleted = 0 AND n.deleted = 0
         UNION
         SELECT fl.id AS file_id, n.id AS note_id, n.trashed_at IS NOT NULL AS note_trashed
         FROM files fl
         CROSS JOIN links l ON l.target_kind = 'blob' AND l.target = lower(fl.sha256)
         JOIN notes n ON n.id = l.src_note_id
         WHERE fl.deleted = 0 AND n.deleted = 0
         UNION
         SELECT fl.id AS file_id, n.id AS note_id, n.trashed_at IS NOT NULL AS note_trashed
         FROM files fl
         CROSS JOIN note_blob_refs r ON r.sha256 = lower(fl.sha256)
         JOIN notes n ON n.id = r.note_id
         WHERE fl.deleted = 0 AND n.deleted = 0`
    ).all() as Array<{ file_id: string; note_id: string; note_trashed: number | bigint }>;
    return {
      files: files.map((row) => ({
        id: String(row.id),
        folderId: String(row.folder_id),
        name: String(row.name),
        sha256: String(row.content_sha),
        byteLength: row.byte_length === null ? null : Number(row.byte_length),
        mime: row.mime ?? null,
        updatedAt: Number(row.updated_at),
        trashedAt: row.trashed_at === null ? null : Number(row.trashed_at),
        localSeq: Number(row.local_seq)
      })),
      refs: refs.map((row) => ({
        fileId: String(row.file_id),
        noteId: String(row.note_id),
        noteTrashed: Number(row.note_trashed) !== 0
      })),
      trash: trashIndexRows(this.db)
    };
  }

  /** D23: ver `./state-reads.ts`. */
  async noteStates(ids: readonly string[]): Promise<NoteStateRow[]> {
    return this.read(() => noteStatesOf(this.engine, ids));
  }

  async foldersTrash(): Promise<FolderTrashEntry[]> {
    return this.read(() => foldersTrashOf(this.engine));
  }

  async noteAuthors(id: string): Promise<NoteAuthors> {
    return this.read(() => noteAuthorsOf(this.engine, id));
  }

  async noteVersionsList(noteId: string): Promise<NoteVersionsList> {
    return this.read(() => this.engine.noteVersionsList(noteId));
  }

  async noteVersionRead(versionId: number): Promise<NoteVersion | null> {
    return this.read(() => this.engine.noteVersionRead(versionId));
  }

  /** Varias versiones con su cuerpo en UN turno de la cola, en el orden pedido; `null` si
   *  ya no existe. */
  async noteVersionsRead(versionIds: readonly number[]): Promise<Array<NoteVersion | null>> {
    return this.read(() => versionIds.map((versionId) => this.engine.noteVersionRead(versionId)));
  }

  /** Si cada versión es el cuerpo de una nota BLOQUEADA, mirando solo el principio del
   *  cuerpo (sin leerlo entero), en UN turno de la cola; `null` si ya no existe. SQL propio
   *  sobre `note_versions` de `schema.sql`; el prefijo es `LOCKED_MARK` de Hebra. */
  async noteVersionsLocked(versionIds: readonly number[]): Promise<Array<boolean | null>> {
    return this.read(() =>
      versionIds.map((versionId) => {
        const row = this.prepared(
          `SELECT substr(body, 1, ${LOCKED_BODY_PREFIX.length}) = '${LOCKED_BODY_PREFIX}' AS locked
           FROM note_versions WHERE id = ?`
        ).get(versionId) as { locked: number | bigint } | undefined;
        return row === undefined ? null : Number(row.locked) !== 0;
      })
    );
  }

  async noteAttachments(noteId: string): Promise<NoteAttachmentRow[]> {
    return this.read(() => this.attachmentRows(noteId));
  }

  /**
   * La consulta de `noteAttachments`, sin cola (también la usa `writeExclusive`). SQL
   * propio de hebra-mcp sobre `note_blob_refs` y `blobs` de `schema.sql`: la fila de
   * `blobs` puede no existir (un `![[sha256:…]]` de otro dispositivo cuyos bytes nunca
   * bajaron) y entonces no se sabe ni el tamaño ni el tipo hasta leerlo.
   */
  private attachmentRows(noteId: string): NoteAttachmentRow[] {
    const rows = this.prepared(
        `SELECT lower(r.sha256) AS sha256, r.ordinal AS ordinal, b.byte_length AS byte_length,
                b.mime AS mime, coalesce(b.present, 0) AS present
         FROM note_blob_refs r
         LEFT JOIN blobs b ON b.sha256 = r.sha256
         WHERE r.note_id = ?
         ORDER BY r.ordinal, r.sha256`
    ).all(noteId) as Array<{
      sha256: string;
      ordinal: number;
      byte_length: number | null;
      mime: string | null;
      present: number;
    }>;
    return rows.map((row) => ({
      sha256: String(row.sha256),
      ordinal: Number(row.ordinal),
      byteLength: row.byte_length === null ? null : Number(row.byte_length),
      mime: row.mime ?? null,
      present: Number(row.present) !== 0
    }));
  }

  /** Copias de conflicto vivas de `noteId` (`notes.conflict_of`), en la papelera o no: el
   *  turno de escritura de los ficheros de trabajo (`./body-writes.ts`). SQL propio. */
  private conflictCopyRows(noteId: string): string[] {
    const rows = this.prepared(
      'SELECT id FROM notes WHERE conflict_of = ? AND deleted = 0 ORDER BY id'
    ).all(noteId) as Array<{ id: string }>;
    return rows.map((row) => String(row.id));
  }

  async blobRead(sha256: string): Promise<Uint8Array | null> {
    return this.read(() => this.engine.blobRead(sha256));
  }

  /** Si una carpeta viva sigue sucia (sin subir), para el estado de sync de crear y
   *  renombrar (D9); `null` si no existe. SQL propio sobre `folders` de `schema.sql`:
   *  `FolderRow` del motor no trae `dirty`. */
  async folderDirty(id: string): Promise<boolean | null> {
    return this.read(() => {
      const row = this.prepared('SELECT dirty FROM folders WHERE id = ? AND deleted = 0').get(id) as
        | { dirty: number | bigint }
        | undefined;
      return row === undefined ? null : Number(row.dirty) !== 0;
    });
  }

  /** `hebra_grep` (D13): SQL propio en `./grep-sql.ts`, cada uno en un turno de la cola. */
  async grepNotesPage(from: GrepNotesFrom | null, limit: number): Promise<GrepNoteRow[]> {
    return this.read(() => grepNotePage(this.db, from, limit));
  }

  async grepNotesFor(ids: readonly string[]): Promise<GrepNoteRow[]> {
    return this.read(() => grepNoteRowsFor(this.db, ids));
  }

  /** El prefiltro de subcadena (`grepSubstringCandidates`): el índice, y también el cuerpo
   *  en bruto de las notas con comentarios de Obsidian, que el índice no guarda (TRA-18). */
  async grepCandidates(match: string, rowids: readonly number[]): Promise<Set<number> | null> {
    return this.read(() => grepSubstringCandidates(this.db, match, rowids));
  }

  async grepBodies(
    rowids: readonly number[],
    privacy: PrivacyConfig,
    session: GrepBodiesSession | null
  ): Promise<GrepBodiesResult> {
    return this.read(() =>
      grepVisibleBodies(this.db, () => this.engine.foldersList(), rowids, privacy, session)
    );
  }

  /** Si un blob ya está en el relé (`blobs.uploaded`), para el estado de sync de un
   *  adjunto añadido (D9); `null` si no hay fila. */
  async blobUploaded(sha256: string): Promise<boolean | null> {
    return this.read(() => {
      const row = this.prepared('SELECT uploaded FROM blobs WHERE sha256 = ?').get(sha256) as
        | { uploaded: number | bigint }
        | undefined;
      return row === undefined ? null : Number(row.uploaded) !== 0;
    });
  }

  /** Si un fichero suelto sigue sucio (sin subir), para el estado de sync de mandarlo a
   *  la papelera o sacarlo (D10); `null` si no existe o es una lápida. SQL propio sobre
   *  `files` de `schema.sql`, como `folderDirty`. */
  async looseFileDirty(id: string): Promise<boolean | null> {
    return this.read(() => {
      const row = this.prepared('SELECT dirty FROM files WHERE id = ? AND deleted = 0').get(id) as
        | { dirty: number | bigint }
        | undefined;
      return row === undefined ? null : Number(row.dirty) !== 0;
    });
  }

  /**
   * Ejecuta `operation` en UN turno de la cola, con acceso directo (sin cola) al motor:
   * las operaciones de nota, lo que lee el filtro de privados y el registro de
   * idempotencia. Solo para `./writes.ts`: dentro de `operation` no se puede llamar a
   * ningún otro método de este puerto (esperaría detrás de sí mismo).
   */
  writeExclusive<T>(operation: (store: NoteWriteStore) => Promise<T>): Promise<T> {
    return this.write(() => {
      // H-L7: dentro del mismo turno que la mutación, también tras reiniciar o al
      // recibir una escritura por writer.sock. No basta con parar la subida.
      this.assertSpaceUserWrite();
      const replacePlans = () => (this.replacePlanStore ??= sqliteReplacePlanStore(this.replacePlansHandle() ?? this.db));
      const jdPlans = () => (this.jdPlanStore ??= sqliteJdPlanStore(this.jdPlansHandle() ?? this.db));
      const store: NoteWriteStore = {
        noteCreate: (folderId) => this.engine.noteCreate(folderId ?? null),
        noteRead: async (id) => this.engine.noteRead(id),
        noteSave: (input) => this.engine.noteSave(input),
        // D25: un espacio compartido es una base abierta con `spaceAccess` (la concesión).
        isSpaceLibrary: () => this.spaceAccess !== undefined,
        // A7: las notas de una carpeta, sin cuerpo (`./jd-port.ts`, `listNotes`).
        titlesInFolder: (folderId) => titlesInFolderRows(this.db, folderId),
        // D18 y A9a: las candidatas de `hasHidden`, solo títulos (`./jd-port.ts`).
        titlesInFolders: (folderIds) => titlesInFoldersRows(this.db, folderIds),
        // D23: ocultar, quitar la marca de conflicto, guardas y renombrar con los enlaces.
        ...noteStateEngineOf(this.engine, this.db),
        // D9: solo aquí, dentro del turno, y solo para `NoteWriter`.
        folderCreate: (parentId, name) => this.engine.folderCreate(parentId, name),
        folderRename: (id, name) => this.engine.folderRename(id, name),
        // D29: mandar una carpeta a la papelera y sacarla, con su contenido. Solo para
        // `./folder-trash.ts`, que antes aplica el filtro en el turno.
        folderTrash: (id) => this.engine.folderTrash(id),
        folderRestore: (id) => this.engine.folderRestore(id),
        foldersTrash: () => foldersTrashOf(this.engine),
        // D19: mover a un ID, con las guardas del motor. Solo para `./jd-move-port.ts`.
        noteMoveIfUnchanged: (id, folderId, expected) => this.engine.noteMoveIfUnchanged(id, folderId, expected),
        folderMoveIfUnchanged: (id, parentId, expected) => this.engine.folderMoveIfUnchanged(id, parentId, expected),
        folderRenameIfUnchanged: (id, name, expected) => this.engine.folderRenameIfUnchanged(id, name, expected),
        blobPut: (bytes, options) => this.engine.blobPut(bytes, options),
        // C-26: una nota importada con id fijo, en una transacción (`./office-writes.ts`).
        libraryImportBatch: (batch) => this.engine.libraryImportBatch(batch),
        // D10: mandar un fichero suelto a la papelera y sacarlo, igual: solo aquí. Purgar
        // (`filePurge`) no está en ningún sitio.
        fileTrash: (id) => this.engine.fileTrash(id),
        fileRestore: (id) => this.engine.fileRestore(id),
        // D17: crear, renombrar y mover un fichero suelto, y las notas que enlazan un
        // nombre. Solo para `./file-verbs.ts`, que antes aplica el filtro en el turno.
        fileCreate: (folderId, name, sha) => this.engine.fileCreate(folderId, name, sha),
        fileRename: (fileId, name) => this.engine.fileRename(fileId, name),
        fileMove: (fileId, folderId) => this.engine.fileMove(fileId, folderId),
        notesLinkingFileName: (name) => nameLinkNoteRefRows(this.db, name),
        // D15: reemplazar el contenido de un fichero suelto con la base comprobada del
        // motor (`file_stale`), y lo que ese reemplazo lee y guarda en el mismo turno.
        // Solo para `./file-writes.ts`.
        fileReplace: (fileId, nextSha, baseSha) => this.engine.fileReplace(fileId, nextSha, baseSha),
        blobRead: (sha) => this.engine.blobRead(sha),
        notesLinkingBlob: (sha) => blobNoteRefRows(this.db, sha),
        looseFilePrevious: (this.looseFilePreviousStore ??= sqliteFilePreviousStore(this.db)),
        noteMove: (id, folderId) => this.engine.noteMove(id, folderId),
        noteSetFavorite: (id, favorite) => this.engine.noteSetFavorite(id, favorite),
        noteArchive: (id) => this.engine.noteArchive(id),
        noteUnarchive: (id) => this.engine.noteUnarchive(id),
        noteTrash: (id) => this.engine.noteTrash(id),
        noteRestore: (id) => this.engine.noteRestore(id),
        noteVersionRead: (versionId) => this.engine.noteVersionRead(versionId),
        noteVersionSnapshot: async (noteId) => {
          await this.engine.noteVersionSnapshot(noteId);
        },
        libraryId: () => this.libraryIdSync(),
        foldersList: () => this.engine.foldersList(),
        notesVisibilityIndex: () => noteVisibilityRows(this.db),
        // A8 del plan de memoria: el escritor juzga solo las notas que decide.
        notesVisibilityIndexFor: (ids) => noteVisibilityRowsFor(this.db, ids, (sql) => this.prepared(sql)),
        lockedLiveNoteIds: () => lockedLiveNoteIds(this.db, (sql) => this.prepared(sql)),
        trashIndex: () => trashIndexRows(this.db),
        filesIndex: () => this.filesRows(),
        noteAttachments: (noteId) => this.attachmentRows(noteId),
        conflictCopyIds: (noteId) => this.conflictCopyRows(noteId),
        operations: (this.operationStore ??= sqliteOperationStore(this.db)),
        documentUndo: (this.documentUndoStore ??= sqliteDocumentUndoStore(this.db)),
        // B-M04b: la sesión del documento escribe en la conexión de ESTE turno, sin entrar en
        // la cola (entrar desde dentro se esperaría a sí misma), y avisa al canal tras el commit.
        openDocumentSession: (fileId, adapter, signal) =>
          openSessionInTurn(
            {
              engine: this.engine,
              guard: () => this.assertSpaceUserWrite(),
              notify: (id) => this.documents?.wiring?.channel.notifyLocalChange(id)
            },
            fileId,
            adapter,
            signal
          ),
        // B-N21: lo que lee la limpieza de blobs, en la conexión de ESTE turno. Por la cola
        // (`documentSource().port`) se esperaría a sí misma; fuera del turno, un pin podría
        // entrar entre la lectura y el borrado.
        documentHead: async (fileId) => (await this.engine.docRead(fileId)).head,
        documentPinsOfOthers: (fileId) => otherDocumentPins(this.db, fileId),
        // Con getters: la base de cada registro se abre cuando alguien lo toca, no en cada turno.
        get replacePlans() { return replacePlans(); },
        // En un escritor siempre está; `writeExclusive` ya rechaza en un lector.
        get jdPlans() { return jdPlans(); }
      };
      // Revalidación (local, sin red) al ejecutar cada mutación, también si el turno esperó
      // bytes de un blob. Los cuatro registros propios del MCP (idempotencia, planes de
      // sustitución y del JDex, contenido anterior de un fichero) pasan por la misma guarda
      // en TODOS sus métodos: guardan y devuelven resultados, cuerpos y contenido anterior,
      // y tras una revocación ya vista no se registra ni se repite nada de esa base.
      if (this.spaceAccess || this.assertAccountActive) {
        const mutations = new Set(['noteCreate', 'noteSave', 'folderCreate', 'folderRename',
          'noteMoveIfUnchanged', 'folderMoveIfUnchanged', 'folderRenameIfUnchanged', 'blobPut', 'libraryImportBatch',
          'fileTrash', 'fileRestore', 'fileCreate', 'fileRename', 'fileMove', 'fileReplace',
          'noteMove', 'noteSetFavorite', 'noteArchive', 'noteUnarchive', 'noteTrash', 'noteRestore', 'noteVersionSnapshot',
          'noteHide', 'noteUnhide', 'noteClearConflict', 'noteTrashIfUnchanged', 'noteRestoreRowIfUnchanged', 'fileRenameAndRelink', 'openDocumentSession',
          'folderTrash', 'folderRestore']);
        const records = new Set(['operations', 'replacePlans', 'jdPlans', 'looseFilePrevious', 'documentUndo']);
        // Síncrona: no cambia el tipo de lo que devuelve cada método (los registros lo son).
        const guard = <T extends object>(target: T, all: boolean): T => new Proxy(target, { get: (object, property) => {
          const value = Reflect.get(object, property);
          if (typeof property === 'string' && records.has(property) && value && typeof value === 'object') {
            return guard(value, true);
          }
          if (typeof property !== 'string' || typeof value !== 'function' || (!all && !mutations.has(property))) return value;
          return (...args: unknown[]) => { this.assertSpaceUserWrite(); return Reflect.apply(value, object, args); };
        } });
        return operation(guard(store, false));
      }
      return operation(store);
    });
  }

  /**
   * Rellena el índice de subcadena de Hebra (`notes_trigram`, H5 del audit de buscadores)
   * con las notas guardadas antes de que existiera. Es la obligación de un escritor Node
   * que abre la biblioteca sin la app (`docs/FACHADA-NODE.md` §3 del submódulo): el motor
   * crea la tabla al abrir, pero en una base con notas la deja vacía y sin la marca de
   * completo hasta que alguien recorra `substringIndexPage` hasta el final.
   *
   * Una página (como mucho `SUBSTRING_FILL_PAGE` notas, en su transacción) por turno de la
   * cola y cediendo el hilo entre una y otra: las herramientas, las escrituras y el sync se
   * cuelan entre medias, y el arranque no espera. Con el índice ya completo cuesta una
   * lectura de `meta`. Lo que se guarda después lo mantiene el propio motor (disparadores y
   * la cola `notes_trigram_pending`, que vacía cada transacción suya).
   *
   * Solo el escritor: un lector (`readOnly`) no escribe y vuelve sin intentarlo
   * (`ran: false`). Si el puerto se cierra o deja de ser el escritor a medias, se para sin
   * error (`done: false`): el siguiente escritor sigue donde se quedó, porque el motor
   * guarda el último `rowid` hecho en `meta`.
   */
  async fillSubstringIndex(
    options: { pageSize?: number; pageBytes?: number; yieldControl?: () => Promise<void> } = {}
  ): Promise<SubstringFillResult> {
    if (!this.writable) return { ran: false, indexed: 0, done: false };
    const pageSize = options.pageSize ?? SUBSTRING_FILL_PAGE;
    const pageBytes = options.pageBytes ?? SUBSTRING_FILL_PAGE_BYTES;
    const yieldControl =
      options.yieldControl ?? (() => new Promise<void>((resolve) => setTimeout(resolve, 0)));
    let indexed = 0;
    let ran = false;
    for (;;) {
      let page: { pending: boolean; indexed: number; done: boolean };
      try {
        page = await this.write(() =>
          this.engine.substringIndexPage(
            SUBSTRING_INDEX_VERSION,
            substringFillPageSize(this.db, pageSize, pageBytes)
          )
        );
      } catch (error) {
        // Cerrado o relevado entre dos páginas: no es un fallo, lo sigue otro escritor.
        if (!this.writable) return { ran, indexed, done: false };
        throw error;
      }
      if (!page.pending) return { ran, indexed, done: page.done };
      ran = true;
      indexed += page.indexed;
      if (page.done) return { ran, indexed, done: true };
      await yieldControl();
    }
  }

  /** La vista `LibraryPort` del motor de sync (`./sync-port.ts`). Una por puerto. */
  syncStorePort(): SyncStorePort {
    this.syncView ??= createSyncStorePort(
      this.engine,
      this.queue,
      () => this.writable,
      () => {
        this.resets += 1;
      }
    );
    // B-D15: el runner del escritor monta el canal de documentos con esta fuente (una por contexto).
    if (this.mode === 'readWrite') attachDocumentSource(this.syncView, this.documentSource());
    return this.syncView;
  }

  /** Una escritura del cableado de documentos: un turno de la cola con la cuenta revalidada. */
  private guardedWrite<T>(operation: () => T | Promise<T>): Promise<T> {
    return this.write(() => {
      this.assertSpaceUserWrite();
      return operation();
    });
  }

  /**
   * El canal de documentos de este contexto (`./document-channel.ts`): su puerto del almacén,
   * el `Storage` del vínculo sobre `meta` y las sesiones abiertas. Una por puerto. No es una
   * vista para las herramientas: lo usan el runner y, después, la capa de documentos.
   */
  documentSource(): DocumentChannelSource {
    this.documents ??= createDocumentSource({
      libraryId: this.spaceAccess?.spaceId ?? 'personal',
      engine: this.engine,
      db: this.db,
      conn: this.conn,
      read: (operation) => this.read(operation),
      write: (operation) => this.write(operation),
      guard: () => this.assertSpaceUserWrite(),
      // Solo el escritor limpia blobs, y solo si los guarda en disco.
      cleanup:
        this.mode === 'readWrite' && this.dataDir
          ? { blobs: new FsBlobStore(this.dataDir), root: this.dataDir }
          : null,
      // Las escrituras de ficheros del cableado, con la revalidación de la cuenta en el turno.
      files: {
        create: (folderId, name, sha256, options) => this.guardedWrite(() => this.engine.fileCreate(folderId, name, sha256, options)),
        replace: (id, sha256, expected) => this.guardedWrite(() => this.engine.fileReplace(id, sha256, expected)),
        trash: (id) => this.guardedWrite(() => this.engine.fileTrash(id)),
        restore: (id) => this.guardedWrite(() => this.engine.fileRestore(id)),
        putBlob: (bytes, options) => this.guardedWrite(() => this.engine.blobPut(bytes, options))
      }
    });
    return this.documents;
  }

  /** Espera a que terminen los recorridos en curso y lo que haya en cola, y cierra la conexión. No
   *  ocupa la cola mientras espera: un turno de un recorrido sigue pudiendo entrar. */
  async closeWhenIdle(): Promise<void> {
    if (this.closed) return;
    do {
      if (this.walks > 0) await new Promise<void>((resolve) => this.walksDone.push(resolve));
      await this.queue.whenIdle();
    } while (this.walks > 0);
    this.close();
  }

  /** Base de los planes de JD: se abre la primera vez que se pide (solo el escritor). */
  private jdPlansHandle(): DatabaseSync | null {
    if (!this.jdPlansDb && this.mode === 'readWrite' && !this.closed) this.jdPlansDb = openJdPlansDatabase(this.librarySqlitePath);
    return this.jdPlansDb;
  }

  /** Base de los planes de replace: se abre la primera vez que se pide (solo el escritor). */
  private replacePlansHandle(): DatabaseSync | null {
    if (!this.replacePlansDb && this.mode === 'readWrite' && !this.closed) this.replacePlansDb = openReplacePlansDatabase(this.librarySqlitePath);
    return this.replacePlansDb;
  }

  /** Como `replacePlansHandle`, pero sin crear el fichero: solo abre uno que ya exista. */
  private replacePlansHandleIfExists(): DatabaseSync | null {
    const path = replacePlansPathOf(this.librarySqlitePath);
    return path && existsSync(path) ? this.replacePlansHandle() : null;
  }

  /** Cierra la conexión SQLite ya (sin esperar a la cola). */
  /**
   * `closed` solo pasa a true cuando las tres conexiones están cerradas de verdad: si una
   * `close()` lanza a medias, el reintento (`closeWhenIdle` de `LibraryInstance.close`) no
   * puede darlo por cerrado y soltar el bloqueo del escritor con la conexión abierta. Se
   * intentan las tres siempre y se relanza el primer error; `isOpen` hace que repetir sea
   * seguro (cerrar dos veces una `DatabaseSync` lanza).
   */
  close(): void {
    if (this.closed) return;
    this.noteIndexes.close();
    this.statements.clear();
    this.operationStore = null;
    this.replacePlanStore = null;
    this.jdPlanStore = null;
    let failure: unknown = null;
    for (const conn of [this.jdPlansDb, this.replacePlansDb, this.db]) {
      try {
        if (conn?.isOpen) conn.close();
      } catch (error) {
        failure ??= error;
      }
    }
    if (failure !== null) throw failure;
    this.closed = true;
  }
}
