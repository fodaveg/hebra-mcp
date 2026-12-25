/**
 * Una instancia de hebra-mcp sobre su directorio de datos: el almacén, el escritor único
 * (`src/lock/writer-lock.ts`) y el bucle de sync (`./runner.ts`), montados según quién
 * tenga el bloqueo (SPEC.md §8).
 *
 * - Con el bloqueo (escritor): SQLite en lectura-escritura, `SyncRunner` en marcha y
 *   escrituras permitidas.
 * - Sin él: SQLite en solo lectura (WAL), sin sync; las lecturas funcionan y las
 *   escrituras rechazan con `busy_other_instance`.
 * - Cada `checkIntervalMs` (30 s) se revisa el bloqueo: si el escritor murió, esta
 *   instancia lo toma, reabre la SQLite en lectura-escritura y arranca el sync; si el
 *   escritor descubre que el fichero ya no es suyo (`verify`), para el sync y pasa a
 *   solo lectura. `checkWriter()` también lo llama quien reenvía una escritura cuando el
 *   escritor no responde (`src/server/forward.ts`): el relevo se intenta EN ESE MOMENTO.
 * - Con `writerSocket`, el escritor escucha en `writer.sock` (`src/ipc/writer-socket.ts`)
 *   mientras tiene el papel, para que los lectores le reenvíen sus escrituras: lo abre al
 *   pasar a escritor (borrando el de un escritor muerto) y lo cierra antes de soltar el
 *   papel o al cerrar. Si no se puede abrir (ruta demasiado larga para un socket Unix,
 *   por ejemplo), sigue como escritor sin socket y lo dice en stderr: los lectores
 *   responden `busy_other_instance`, como antes de existir el reenvío.
 *
 * `port` es estable durante toda la vida de la instancia (las herramientas lo guardan
 * una vez): delega en el `NodeLibraryPort` vigente, que cambia al cambiar de papel.
 */
import { join } from 'node:path';
import { mkdir } from 'node:fs/promises';
import type {
  FoldersList,
  LibraryOpenInfo,
  LinkResolution,
  NoteRow,
  NoteSaveInput,
  NoteSaveResult,
  NotesPage,
  NotesScope,
  SearchFilters,
  SearchPage,
  TagsList,
  TitleCandidates
} from '../hebra';
import {
  WRITER_SOCKET_FILE,
  WriterSocketServer,
  type WriterSocketHandlers
} from '../ipc/writer-socket';
import { WriterLock, type WriterLockOptions } from '../lock/writer-lock';
import { logEvent } from '../log/logger';
import {
  replaceBody,
  trashConflictCopies,
  type ReplaceBodyInput,
  type ReplaceBodyResult,
  type ReplaceBodyTestHooks,
  type TrashConflictCopiesInput,
  type TrashConflictCopiesResult
} from '../store/body-writes';
import { busyOtherInstance } from '../store/errors';
import {
  prepareDocumentCopy,
  runDocumentRequest,
  type DocumentAfterCommit,
  type DocumentOpsOutcome,
  type DocumentOpsRequest
} from '../store/document-service';
import {
  fetchFileBytes,
  replaceFileText,
  type FetchFileInput,
  type ReplaceFileTextInput,
  type ReplaceFileTextSaved
} from '../store/file-writes';
import {
  importOfficeLocal,
  type OfficeConversionRunner,
  type OfficeImportInput,
  type OfficeImportSaved
} from '../store/office-writes';
import {
  writeLooseFile,
  type LooseFileSaved,
  type LooseFileWriteInput
} from '../store/file-verbs';
import { writeNoteState, type NoteStateInput, type NoteStateSaved } from '../store/note-state';
import { writeFolderTrash, type FolderTrashInput } from '../store/folder-trash';
import {
  runJdNewId,
  type JdNewIdRequest,
  type JdNewIdResult,
  type JdTestHooks
} from '../store/jd-new-id';
import { runJdMove, type JdMoveRequest, type JdMoveResult, type JdMoveTestHooks } from '../store/jd-move';
import type { GrepBodiesResult, GrepBodiesSession, GrepNoteRow, GrepNotesFrom } from '../store/grep-sql';
import {
  ReplaceBatch,
  type ReplaceLocal,
  type ReplaceRequest,
  type ReplaceTestHooks
} from '../store/replace-batch';
import type { PrivacyConfig } from '../privacy/config';
import { openNodeLibraryPort, type NodeLibraryPort, type SpaceStoreAccess } from '../store/node-port';
import type { DocumentChannelSource } from '../store/document-channel';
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
} from '../store/types';
import {
  NoteWriter,
  type AddAttachmentInput,
  type AddAttachmentSaved,
  type CreateFolderInput,
  type FileSaved,
  type FolderSaved,
  type OrganizeFileInput,
  type RenameFolderInput,
  type AppendToNoteInput,
  type AppendToNoteResult,
  type CreateNoteInput,
  type CreateNoteResult,
  type EditNoteInput,
  type EditNoteSaved,
  type LocalWrite,
  type OrganizeInput,
  type OrganizeSaved,
  type RestoreVersionInput,
  type FetchAttachmentInput,
  type NoteWriteStore,
  type NoteWriteTarget
} from '../store/writes';
import {
  retryableUploads,
  retryIsUseless,
  SHUTDOWN_ROUND_WAIT_MS,
  SyncRunner,
  STARTUP_READ_WAIT_MS,
  type SyncConflictCopy,
  type SyncRunnerOptions,
  type SyncStatusSnapshot
} from './runner';

export const WRITER_CHECK_INTERVAL_MS = 30_000;
/** Reintentos del relleno del índice de subcadena: 30 s tras el primer fallo, el doble tras
 *  cada fallo seguido, como mucho 15 min. Los mira `checkWriter` (cada 30 s). */
export const SUBSTRING_RETRY_BASE_MS = 30_000;
export const SUBSTRING_RETRY_MAX_MS = 15 * 60_000;
export const LIBRARY_SQLITE_FILE = 'library.sqlite';
const OPEN_READER_TIMEOUT_MS = 10_000;
const OPEN_READER_RETRY_MS = 100;

export type WriterRole = 'this' | 'other_instance';

/** Lo que el runner necesita además del almacén: identidad, clave y transporte. */
export type LibrarySyncConfig = Omit<SyncRunnerOptions, 'port'>;

/**
 * Qué se apunta de una biblioteca en la lista durable de subidas pendientes:
 * - `retry`: hay subidas que el barrido debe reintentar.
 * - `blocked`: las hay, pero reintentar no sirve hasta que cambie algo (credencial revocada,
 *   cliente desactualizado). Siguen en la SQLite y las sube la siguiente apertura que pueda.
 * - `clear`: no queda nada que reintentar.
 */
export type UploadLedgerState = 'retry' | 'blocked' | 'clear';

/**
 * Lo que `serve-http` da a cada biblioteca para que una escritura sobreviva a cerrar su contexto
 * (D22, §12.10; lo implementa `src/accounts/pending-sweep.ts`). `space` es el id del espacio, o
 * `null` en la biblioteca personal. Sin él (`serve` por stdio), cerrar no hace ninguna ronda: la
 * biblioteca vive lo que el proceso y el siguiente arranque la sincroniza.
 */
export interface UploadLedger {
  /** Esta instancia es el escritor: el barrido deja en paz este destino hasta `closed`. `settle`
   *  es su `settleUploads`, para que el contexto pueda pedirlo antes de cerrar sus guardias. */
  opened(space: string | null, settle: () => Promise<void>): void;
  record(space: string | null, state: UploadLedgerState): Promise<void>;
  closed(space: string | null): void;
}

export interface OpenLibraryInstanceOptions {
  /** Guardia local de la cuenta, conservada al abrir o tomar el relevo del escritor. */
  assertActive?: () => void;
  spaceAccess?: SpaceStoreAccess;
  /** Socket corto en directorio privado para bases compartidas con rutas largas. */
  socketPath?: string;
  /** Directorio de datos (se crea con 0700 si falta). */
  dataDir: string;
  /** Por defecto, `<dataDir>/library.sqlite`. */
  sqlitePath?: string;
  deviceLabel?: string;
  /** Sin él (aún sin emparejar, L2), el escritor no sincroniza. */
  sync?: LibrarySyncConfig | null;
  /** Cada cuánto se revisa el bloqueo; `null` lo desactiva (tests: `checkWriter()`). */
  checkIntervalMs?: number | null;
  /** Opciones del bloqueo para tests (`pid`, `isAlive`, `releaseOnExit`). */
  lock?: Omit<WriterLockOptions, 'dataDir'>;
  /**
   * Qué hace el escritor con lo que le reenvían los lectores (`src/server/forward.ts`).
   * Sin él, no se abre `writer.sock` (tests de L3a, `pair`). Se llama cada vez que esta
   * instancia pasa a escritor.
   */
  writerSocket?: (instance: LibraryInstance) => WriterSocketHandlers;
  /** Espera antes de reintentar el relleno del índice de subcadena tras un fallo (se dobla
   *  en cada fallo seguido, hasta `SUBSTRING_RETRY_MAX_MS`). Por defecto,
   *  `SUBSTRING_RETRY_BASE_MS`; los tests la ponen a 0. */
  substringIndexRetryMs?: number;
  /**
   * Antes de cada ronda de sync de este escritor, con su puerto: `serve` anota aquí las
   * carpetas privadas (A3 del audit de privacidad, `privacyWithMemory`). Ver
   * `SyncRunnerOptions.beforeRound`.
   */
  beforeSyncRound?: (port: HebraLibraryPort) => Promise<void>;
  /** Ver `UploadLedger`. */
  uploadLedger?: UploadLedger;
  /**
   * Clave OPACA de la cuenta dueña para el turno rotatorio de los topes de sync de proceso (B4,
   * `accountTurnKey` de `./gates`). La pasa quien conoce la cuenta (`serve-http`), la misma a la
   * biblioteca personal y a cada espacio; no se deduce del directorio. Sin ella (stdio, tests),
   * la del runner por defecto: en stdio el proceso es de una sola cuenta.
   */
  accountKey?: string;
}

export interface InstanceStatus extends SyncStatusSnapshot {
  writer: WriterRole;
}

export class LibraryInstance implements NoteWriteTarget {
  private current!: NodeLibraryPort;
  private runner: SyncRunner | null = null;
  private socket: WriterSocketServer | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private closed = false;
  private switching: Promise<void> = Promise.resolve();
  /** El relleno del índice de subcadena en curso (`fillSubstringIndex`); nunca rechaza. */
  private substringFill: Promise<void> = Promise.resolve();
  private substringFillRunning = false;
  private substringFillDone = false;
  /** Fallos seguidos del relleno, y cuándo se puede reintentar (`retrySubstringFill`). */
  private substringFillFailures = 0;
  private substringFillRetryAt = 0;
  /** `close` en curso o hecho; se borra si falla para poder reintentarlo. */
  private closePromise: Promise<void> | null = null;
  /** `settleUploads` en curso o hecho: el cierre lo pide una sola vez. */
  private settling: Promise<void> | null = null;
  /** La anotación en la lista durable de esta biblioteca, en curso o hecha (`markPending`); se
   *  borra al cerrar la ronda de `settleUploads` y si la anotación falla. */
  private ledgerMark: Promise<void> | null = null;
  private markShuttingDown!: () => void;
  /** El proceso se apaga (`beginShutdown`): la ronda final de cerrar espera menos (`SHUTDOWN_ROUND_WAIT_MS`). */
  private processShutdown = false;
  /** Resuelve al empezar el apagado (`beginShutdown`, o `close`). */
  private readonly shuttingDown = new Promise<void>((resolve) => {
    this.markShuttingDown = resolve;
  });
  private readonly conflictListeners = new Set<(copy: SyncConflictCopy) => void>();
  private readonly writer: NoteWriter;
  /** `hebra_replace_in_notes` (D14): simular, aplicar y deshacer, en este escritor. */
  private readonly replaceBatch: ReplaceBatch;
  /** Vista estable para la capa de herramientas. */
  readonly port: InstancePort;

  private constructor(
    private readonly options: OpenLibraryInstanceOptions,
    private readonly lock: WriterLock,
    private readonly sqlitePath: string
  ) {
    this.port = stablePort(() => this.current);
    this.writer = new NoteWriter(this, { onWritten: () => this.afterWrite() });
    this.replaceBatch = new ReplaceBatch(this.port, this, {
      onWritten: () => this.afterWrite()
    });
  }

  static async open(options: OpenLibraryInstanceOptions): Promise<LibraryInstance> {
    options.assertActive?.();
    await mkdir(options.dataDir, { recursive: true, mode: 0o700 });
    options.assertActive?.();
    const lock = new WriterLock({ dataDir: options.dataDir, ...options.lock });
    const sqlitePath = options.sqlitePath ?? join(options.dataDir, LIBRARY_SQLITE_FILE);
    const instance = new LibraryInstance(options, lock, sqlitePath);
    await instance.becomeFromLock();
    const interval =
      options.checkIntervalMs === undefined ? WRITER_CHECK_INTERVAL_MS : options.checkIntervalMs;
    if (interval !== null) {
      instance.timer = setInterval(() => void instance.checkWriter(), interval);
      instance.timer.unref?.();
    }
    return instance;
  }

  /** `this` si esta instancia es el escritor único. */
  get role(): WriterRole {
    return this.current.writable ? 'this' : 'other_instance';
  }

  /** El runner vigente (solo en el escritor con `sync`). */
  get syncRunner(): SyncRunner | null {
    return this.runner;
  }

  /** Ruta de `writer.sock` en el directorio de datos (la del escritor vigente). */
  get writerSocketPath(): string {
    return this.options.socketPath ?? join(this.options.dataDir, WRITER_SOCKET_FILE);
  }

  /** ¿Escucha esta instancia en `writer.sock`? (solo el escritor con `writerSocket`) */
  get servingWriterSocket(): boolean {
    return this.socket !== null;
  }

  private async openPort(mode: 'readWrite' | 'readOnly'): Promise<NodeLibraryPort> {
    this.options.assertActive?.();
    return openNodeLibraryPort({
      sqlitePath: this.sqlitePath,
      dataDir: this.options.dataDir,
      deviceLabel: this.options.deviceLabel,
      mode,
      spaceAccess: this.options.spaceAccess,
      assertActive: this.options.assertActive
    });
  }

  /**
   * Primer montaje: escritor si el bloqueo es suyo; lector si no. Un lector no puede
   * crear la base (solo lectura): si el escritor aún no la ha creado (arrancaron a la
   * vez), se reintenta hasta `OPEN_READER_TIMEOUT_MS`, volviendo a mirar el bloqueo en
   * cada intento por si el escritor murió entre medias.
   */
  private async becomeFromLock(): Promise<void> {
    const deadline = Date.now() + OPEN_READER_TIMEOUT_MS;
    for (;;) {
      if (this.lock.tryAcquire()) {
        await this.becomeWriterOrRelease(null);
        return;
      }
      try {
        this.current = await this.openPort('readOnly');
        return;
      } catch (error) {
        const missing =
          error instanceof Error && /unable to open database file/.test(error.message);
        if (!missing || Date.now() >= deadline) throw error;
      }
      await new Promise((resolve) => setTimeout(resolve, OPEN_READER_RETRY_MS));
    }
  }

  /**
   * `becomeWriter` recién tomado el bloqueo. Si no llega a abrir la SQLite en
   * lectura-escritura (M2 del audit de robustez, 10 oct 2026: otra conexión con una
   * transacción abierta más allá de `SQLITE_BUSY_TIMEOUT_MS`), suelta el bloqueo antes de
   * relanzar: un proceso que no escribe no puede quedárselo, porque los lectores verían un
   * escritor vivo que no escucha en el socket y responderían `busy_other_instance`.
   * Si falla después de abrir (el runner no se crea, por ejemplo), el montaje se deshace
   * igual: una apertura que falla no puede dejar el bloqueo cogido por una instancia que
   * `open` descarta (todas las peticiones de esa persona esperarían a un escritor que nadie
   * cierra hasta reiniciar). Ver `abandonWriter`. El error que sale es siempre el original.
   */
  private async becomeWriterOrRelease(previous: NodeLibraryPort | null): Promise<void> {
    try {
      await this.becomeWriter(previous);
    } catch (error) {
      // `current` solo pasa a la base en lectura-escritura cuando ya se abrió; antes es la
      // de solo lectura (relevo) o ninguna (primer montaje).
      if (this.current?.writable === true) await this.abandonWriter(previous);
      else this.lock.release();
      throw error;
    }
  }

  /**
   * Deshace un montaje de escritor a medias: socket, runner y conexión de lectura-escritura.
   * El bloqueo se suelta solo si la conexión se cerró de verdad (soltarlo con la SQLite aún
   * abierta dejaría entrar a otro escritor); si no se pudo cerrar, se queda y lo suelta el
   * cierre de la instancia. En un relevo se vuelve a abrir de lectora, que es lo que esta
   * instancia era. Nunca rechaza: el error que importa es el de la apertura.
   */
  private async abandonWriter(previous: NodeLibraryPort | null): Promise<void> {
    const failed = this.current;
    await this.closeWriterSocket().catch(() => undefined);
    const runner = this.runner;
    this.runner = null;
    if (runner) {
      await runner.stop().catch(() => undefined);
      this.options.uploadLedger?.closed(this.ledgerSpace);
    }
    try {
      failed.close();
    } catch {
      // Límite conocido, a propósito: la conexión no se pudo cerrar y el bloqueo se queda. En un
      // relevo, la instancia sigue viva y su `close` repite este paso. En el PRIMER montaje la
      // instancia la descarta `open` y nadie vuelve a cerrarla, así que el bloqueo (de este
      // arranque) dura hasta reiniciar. Soltarlo con la conexión abierta dejaría entrar a otro
      // escritor sobre la misma SQLite, que es peor; y cerrar una SQLite recién abierta solo
      // falla con una consulta sin finalizar, que no hay en este camino. Si algún día se mide,
      // lo correcto es que `open` conserve la instancia y reintente el cierre, no soltar el bloqueo.
      logEvent({ event: 'writer.takeover', result: 'failed', error: 'close' });
      return;
    }
    this.lock.release();
    if (!previous) return;
    try {
      previous.close();
      this.current = await this.openPort('readOnly');
    } catch {
      // Sin lectora, `current` queda cerrado: `role` dice `other_instance` y el siguiente
      // `checkWriter` vuelve a intentar el relevo.
    }
  }

  private async becomeWriter(previous: NodeLibraryPort | null): Promise<void> {
    const port = await this.openPort('readWrite');
    this.current = port;
    if (previous) await previous.closeWhenIdle();
    if (this.options.sync) {
      const beforeSyncRound = this.options.beforeSyncRound;
      const runner = await SyncRunner.create({
        emitAttachment: (outcome) => logEvent({ event: 'attachment.fetch', outcome }),
        ...(this.options.accountKey === undefined ? {} : { accountKey: this.options.accountKey }),
        ...this.options.sync,
        ...(beforeSyncRound ? { beforeRound: () => beforeSyncRound(port) } : {}),
        port: port.syncStorePort()
      });
      runner.onConflictCopy((copy) => {
        for (const listener of this.conflictListeners) listener(copy);
      });
      this.runner = runner;
      this.options.uploadLedger?.opened(this.ledgerSpace, () => this.settleUploads());
      await this.markIfUploadsPending(runner);
      runner.start();
    }
    await this.openWriterSocket();
    this.substringFill = this.fillSubstringIndex(port);
    // Planes caducados de `hebra_replace_in_notes` (D14, M3): un turno corto, en segundo
    // plano; nunca rechaza.
    void this.replaceBatch.purgeExpired();
  }

  /**
   * El relleno del índice de subcadena de Hebra (`NodeLibraryPort.fillSubstringIndex`),
   * en segundo plano: el escritor no espera a que termine para atender peticiones, y cada
   * página es un turno más de la cola. Solo lo lanza el escritor (un lector no escribe),
   * cada vez que pasa a serlo; uno a medias lo sigue el siguiente. Nunca rechaza: un fallo
   * se anota con el nombre y el código del error, sin mensaje. Mientras no termina,
   * `hebra_grep` no usa el índice y `hebra_search` busca solo por prefijo.
   */
  private async fillSubstringIndex(port: NodeLibraryPort): Promise<void> {
    this.substringFillRunning = true;
    try {
      const result = await port.fillSubstringIndex();
      if (result.done) {
        this.substringFillFailures = 0;
        this.substringFillDone = true;
      }
      if (result.ran) {
        logEvent({
          event: 'substring.index',
          result: result.done ? 'done' : 'paused',
          indexed: result.indexed
        });
      }
    } catch (error) {
      const code = (error as { code?: unknown } | null)?.code;
      logEvent({
        event: 'substring.index',
        result: 'failed',
        error: error instanceof Error ? error.name : 'unknown',
        ...(typeof code === 'string' || typeof code === 'number' ? { code } : {})
      });
      // Lo reintenta `checkWriter`, con una espera que se dobla en cada fallo seguido.
      this.substringFillFailures += 1;
      const base = this.options.substringIndexRetryMs ?? SUBSTRING_RETRY_BASE_MS;
      this.substringFillRetryAt =
        Date.now() + Math.min(base * 2 ** (this.substringFillFailures - 1), SUBSTRING_RETRY_MAX_MS);
    } finally {
      this.substringFillRunning = false;
    }
  }

  /** Desde `checkWriter`, en el escritor: si el último relleno falló (un `SQLITE_BUSY` en
   *  un relevo, por ejemplo) y ya pasó su espera, lo vuelve a lanzar. Uno a medias porque se
   *  cerró el puerto no cuenta: lo relanza el siguiente paso a escritor. */
  private retrySubstringFill(): void {
    if (this.substringFillRunning || this.substringFillDone || this.substringFillFailures === 0) {
      return;
    }
    if (Date.now() < this.substringFillRetryAt) return;
    this.substringFill = this.fillSubstringIndex(this.current);
  }

  /** Resuelve cuando termina (o se para) el relleno del índice de subcadena que lanzó el
   *  último paso a escritor; ya resuelta si no hay ninguno. Para los tests. */
  whenSubstringIndexSettled(): Promise<void> {
    return this.substringFill;
  }

  private async openWriterSocket(): Promise<void> {
    if (!this.options.writerSocket || this.socket) return;
    try {
      this.socket = await WriterSocketServer.listen({
        path: this.writerSocketPath,
        handlers: this.options.writerSocket(this)
      });
    } catch (error) {
      const code = (error as NodeJS.ErrnoException | null)?.code;
      logEvent({
        event: 'writer.socket',
        result: 'failed',
        code: typeof code === 'string' ? code : 'unknown'
      });
    }
  }

  private async closeWriterSocket(): Promise<void> {
    const socket = this.socket;
    this.socket = null;
    await socket?.close();
  }

  private async becomeReader(): Promise<void> {
    await this.closeWriterSocket();
    const runner = this.runner;
    this.runner = null;
    await runner?.stop();
    const previous = this.current;
    this.current = await this.openPort('readOnly');
    await previous.closeWhenIdle();
    this.options.uploadLedger?.closed(this.ledgerSpace);
  }

  private get ledgerSpace(): string | null {
    return this.options.spaceAccess?.spaceId ?? null;
  }

  /**
   * Apunta esta biblioteca en la lista durable, la primera vez tras abrirla o liquidarla. Con
   * ella, si el proceso muere antes de subir, el barrido del arranque siguiente encuentra esta
   * biblioteca aunque nadie vuelva a usarla. Una anotación de más se limpia sola: el barrido abre,
   * ve que no queda nada y la quita. Nunca rechaza: sin lista no hay reintento, pero la escritura
   * sigue en la SQLite.
   */
  private markPending(): Promise<void> {
    const ledger = this.options.uploadLedger;
    if (!ledger) return Promise.resolve();
    this.ledgerMark ??= ledger.record(this.ledgerSpace, 'retry').catch(() => {
      this.ledgerMark = null;
      logEvent({ event: 'pending_uploads.write', result: 'failed' });
    });
    return this.ledgerMark;
  }

  /**
   * Al abrir como escritor, reconstruye la anotación a partir de lo que dice la SQLite (MCR-02):
   * si un proceso anterior murió tras confirmar una escritura y antes de anotarla en la lista,
   * las subidas siguen ahí y esta apertura las nombra, para que otra muerte antes de subirlas no
   * las deje sin nombrar. Si el estado no se puede leer, no anota nada. Nunca rechaza.
   */
  private async markIfUploadsPending(runner: SyncRunner): Promise<void> {
    if (!this.options.uploadLedger) return;
    try {
      if (retryableUploads(await runner.syncStatus()) > 0) await this.markPending();
    } catch {
      // Sin estado legible no se anota: la ronda del arranque las sube igualmente.
    }
  }

  /** Tras cada escritura: la anotación, si faltaba, y la ronda de después (§8). */
  private afterWrite(): void {
    void this.markPending();
    void this.runner?.requestRound();
  }

  /** Subidas que un reintento aún puede sacar adelante; si no se pueden leer, se supone que sí. */
  private async uploadsLeft(runner: SyncRunner): Promise<number> {
    try {
      return retryableUploads(await runner.syncStatus());
    } catch {
      return 1;
    }
  }

  private stillActive(): boolean {
    try {
      this.options.assertActive?.();
      this.options.spaceAccess?.assertActive();
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Una escritura hecha no se pierde por cerrar el contexto (D22, §12.10): si quedan subidas
   * pendientes se intenta una ronda, con plazo, y lo que no suba queda en la lista durable. Se
   * anota ANTES de la ronda: si el proceso muere durante ella, la lista ya lo sabe. Con la cuenta
   * retirada o el espacio denegado no hay ronda; la entrada la descarta el barrido cuando lo
   * compruebe. Nunca rechaza.
   */
  settleUploads(): Promise<void> {
    this.settling ??= this.runSettle();
    return this.settling;
  }

  private async runSettle(): Promise<void> {
    const ledger = this.options.uploadLedger;
    const runner = this.runner;
    if (!ledger || !runner) return;
    const space = this.ledgerSpace;
    try {
      // Las escrituras ya en la cola cuentan como pendientes: se espera su turno.
      await this.current.writeExclusive(async () => undefined).catch(() => undefined);
      if ((await this.uploadsLeft(runner)) === 0) {
        await ledger.record(space, 'clear');
        return;
      }
      await ledger.record(space, 'retry');
      const round = this.stillActive() ? await runner.finalRound(this.processShutdown ? SHUTDOWN_ROUND_WAIT_MS : undefined) : null;
      const left = await this.uploadsLeft(runner);
      const blocked = runner.clientOutdated() !== null || retryIsUseless(await runner.syncStatus());
      await ledger.record(space, left === 0 ? 'clear' : blocked ? 'blocked' : 'retry');
      logEvent({
        event: 'sync.close_round',
        result: round === null ? 'skipped' : round === 'timeout' ? 'timeout' : round.result,
        pending: left > 0
      });
    } catch {
      // Sin lista no hay reintento, pero la escritura sigue en la SQLite y sube al volver a abrir.
      logEvent({ event: 'pending_uploads.write', result: 'failed' });
    } finally {
      this.ledgerMark = null;
    }
  }

  /**
   * Revisa el bloqueo (lo llama el temporizador cada 30 s; los tests, a mano): toma el
   * relevo si el escritor murió y suelta el papel si el fichero ya no es suyo.
   */
  checkWriter(): Promise<void> {
    const next = this.switching.then(async () => {
      if (this.closed) return;
      if (this.current.writable) {
        if (!this.lock.verify()) {
          await this.becomeReader();
        } else {
          this.retrySubstringFill();
          // M3 (D14): los planes caducados se van también sin otra operación de plan.
          await this.replaceBatch.purgeExpired();
        }
        return;
      }
      if (!this.lock.tryAcquire()) return;
      try {
        await this.becomeWriterOrRelease(this.current);
      } catch (error) {
        // Relevo fallido (M2): el bloqueo ya está suelto y esta instancia sigue de lectora;
        // lo intentará otra vez la siguiente escritura o el temporizador. No se relanza:
        // quien reenvía responde `busy_other_instance` y el temporizador (`void`) no deja
        // un rechazo sin atender. Solo el nombre y el código del error, nunca su mensaje.
        const code = (error as { code?: unknown } | null)?.code;
        logEvent({
          event: 'writer.takeover',
          result: 'failed',
          error: error instanceof Error ? error.name : 'unknown',
          ...(typeof code === 'string' ? { code } : {})
        });
      }
    });
    this.switching = next.catch(() => undefined);
    return next;
  }

  /** Lecturas: espera a la primera ronda de sync como mucho `maxWaitMs` (§8). */
  async whenReady(maxWaitMs = STARTUP_READ_WAIT_MS): Promise<void> {
    await this.runner?.whenReady(maxWaitMs);
  }

  /** Avisa de las copias de conflicto de las rondas del escritor. */
  onConflictCopy(listener: (copy: SyncConflictCopy) => void): () => void {
    this.conflictListeners.add(listener);
    return () => this.conflictListeners.delete(listener);
  }

  /**
   * Rechaza con `busy_other_instance` si esta instancia no es el escritor. NO anota la biblioteca
   * en la lista durable antes del turno (MCR-02): `writeExclusive` también lo usan lecturas con
   * guardia, vistas previas, el mantenimiento al abrir y el cierre, y anotar ahí rompe el
   * contrato «sin escribir no se anota» (`forward.office-source`, `pending-sweep`,
   * `pending-uploads`). La anotación va en `afterWrite` y, al abrir, en `markIfUploadsPending`.
   */
  writeExclusive<T>(operation: (store: NoteWriteStore) => Promise<T>): Promise<T> {
    if (this.closed) return Promise.reject(busyOtherInstance());
    return this.current.writeExclusive(operation);
  }

  createNote(input: CreateNoteInput): Promise<CreateNoteResult> {
    return this.writer.createNote(input);
  }

  appendToNote(input: AppendToNoteInput): Promise<AppendToNoteResult> {
    return this.writer.appendToNote(input);
  }

  editNote(input: EditNoteInput): Promise<EditNoteSaved> {
    return this.writer.editNote(input);
  }

  /** `editNote` diciendo si escribió (`NoteWriter.editNoteLocal`). */
  editNoteLocal(input: EditNoteInput): Promise<LocalWrite<EditNoteSaved>> {
    return this.writer.editNoteLocal(input);
  }

  /** `organize` diciendo si escribió (`NoteWriter.organizeLocal`). */
  organizeLocal(input: OrganizeInput): Promise<LocalWrite<OrganizeSaved>> {
    return this.writer.organizeLocal(input);
  }

  /** `restoreVersion` diciendo si escribió (`NoteWriter.restoreVersionLocal`). */
  restoreVersionLocal(input: RestoreVersionInput): Promise<LocalWrite<EditNoteSaved>> {
    return this.writer.restoreVersionLocal(input);
  }

  recordEditConflict(operationId: string, id: string, copyId: string): Promise<void> {
    return this.writer.recordEditConflict(operationId, id, copyId);
  }

  organize(input: OrganizeInput): Promise<OrganizeSaved> {
    return this.writer.organize(input);
  }

  restoreVersion(input: RestoreVersionInput): Promise<EditNoteSaved> {
    return this.writer.restoreVersion(input);
  }

  /** Crear una carpeta (D9, `NoteWriter.createFolderLocal`). */
  createFolderLocal(input: CreateFolderInput): Promise<LocalWrite<FolderSaved>> {
    return this.writer.createFolderLocal(input);
  }

  /** Renombrar una carpeta (D9, `NoteWriter.renameFolderLocal`). */
  renameFolderLocal(input: RenameFolderInput): Promise<LocalWrite<FolderSaved>> {
    return this.writer.renameFolderLocal(input);
  }

  /** Añadir un adjunto (D9, `NoteWriter.addAttachmentLocal`); lo sube la ronda. */
  addAttachmentLocal(input: AddAttachmentInput): Promise<LocalWrite<AddAttachmentSaved>> {
    return this.writer.addAttachmentLocal(input);
  }

  /** Mandar un fichero suelto a la papelera o sacarlo (D10,
   *  `NoteWriter.organizeFileLocal`). */
  organizeFileLocal(input: OrganizeFileInput): Promise<LocalWrite<FileSaved>> {
    return this.writer.organizeFileLocal(input);
  }

  /** Reescribir el cuerpo entero con la base comprobada: SOLO los ficheros de trabajo
   *  (`hebra-mcp apply`/`undo`, SPEC.md §13; `../store/body-writes.ts`). Pide la ronda de
   *  después sin esperarla. */
  replaceBodyLocal(input: ReplaceBodyInput, hooks?: ReplaceBodyTestHooks): Promise<ReplaceBodyResult> {
    return replaceBody(this, input, () => this.afterWrite(), hooks);
  }

  /** `hebra_replace_in_notes` (D14, `../store/replace-batch.ts`): simular, una página del
   *  plan, aplicar o deshacer, en este escritor. Cada escritura pide su ronda sin esperarla
   *  (la espera `WriteContext`, una vez por llamada). `hooks`, solo en tests. Rechaza con
   *  `busy_other_instance` en un lector (lo reenvía `src/server/forward.ts`). */
  replaceInNotesLocal(request: ReplaceRequest, hooks?: ReplaceTestHooks): Promise<ReplaceLocal> {
    return this.replaceBatch.run(request, hooks);
  }

  /** Mandar a la papelera las copias de conflicto de un lote que se deshace (SPEC.md §13). */
  trashConflictCopiesLocal(input: TrashConflictCopiesInput): Promise<TrashConflictCopiesResult> {
    return trashConflictCopies(this, input, () => this.afterWrite());
  }

  /** Trae al disco los bytes de un adjunto (`NoteWriter.fetchAttachment`) con el motor
   *  de sync de ESTE escritor; sin sync, solo dice si ya estaban. Rechaza con
   *  `busy_other_instance` en un lector (lo reenvía `src/server/forward.ts`). */
  fetchAttachment(input: FetchAttachmentInput): Promise<boolean> {
    const runner = this.runner;
    return this.writer.fetchAttachment(input, runner ? (sha256) => runner.readBlob(sha256) : null);
  }

  /** Trae al disco los bytes de un fichero suelto visible (D15,
   *  `../store/file-writes.ts`), como `fetchAttachment`. */
  fetchFile(input: FetchFileInput): Promise<boolean> {
    const runner = this.runner;
    return fetchFileBytes(this, input, runner ? (sha256) => runner.readBlob(sha256) : null);
  }

  /** Reemplaza el texto de un fichero suelto con la base comprobada (D15,
   *  `../store/file-writes.ts`). Si este escritor no tiene aún los bytes de la base, los
   *  baja antes con su motor de sync. Pide la ronda de después sin esperarla. */
  replaceFileTextLocal(input: ReplaceFileTextInput): Promise<LocalWrite<ReplaceFileTextSaved>> {
    const runner = this.runner;
    return replaceFileText(
      this,
      input,
      runner ? (sha256) => runner.readBlob(sha256) : null,
      () => this.afterWrite()
    );
  }

  /** `hebra_import_office` (C-37b, `../store/office-writes.ts`). Si escribió algo, anota la
   *  subida pendiente (`uploadLedger`) y pide la ronda de después sin esperarla. Sin `bytes`,
   *  con `sourceFileId`, lee el fichero de su disco y, si no lo tiene, lo baja con su motor
   *  de sync. */
  importOfficeLocal(
    input: OfficeImportInput,
    converter: OfficeConversionRunner
  ): Promise<LocalWrite<OfficeImportSaved>> {
    const runner = this.runner;
    return importOfficeLocal(
      this,
      input,
      { converter, download: runner ? (sha256) => runner.readBlob(sha256) : null },
      () => this.afterWrite()
    );
  }

  /** Hojas y presentaciones (H-177, `../store/document-service.ts`): crear, editar con un lote o
   *  deshacer, sobre el almacén vigente de esta instancia y en su turno. Si escribió, anota la
   *  subida pendiente y pide la ronda sin esperarla; `afterCommit` es la espera de quien llama.
   *  Rechaza con `busy_other_instance` en un lector (lo reenvía `src/server/forward.ts`). */
  documentOpsLocal(request: DocumentOpsRequest, afterCommit: DocumentAfterCommit): Promise<DocumentOpsOutcome> {
    return runDocumentRequest(
      {
        port: { documentSource: () => this.current.documentSource() },
        writeExclusive: (operation) => this.writeExclusive(operation)
      },
      request,
      { onWritten: () => this.afterWrite(), afterCommit }
    );
  }

  /** Crea, renombra, mueve o duplica un fichero suelto (D17, `../store/file-verbs.ts`). Al
   *  duplicar, si este escritor no tiene aún los bytes del origen, los baja antes con su
   *  motor de sync. Pide la ronda de después sin esperarla.
   *
   *  Duplicar un documento con cabecera (`.ods`, `.odp`): antes, su punto de control al día
   *  (`prepareDocumentCopy`, D17 y D28 protección 12), para que la copia lleve la última
   *  edición y no la última versión guardada. Sin poder exportar, `file_unavailable`. */
  async looseFileWriteLocal(input: LooseFileWriteInput): Promise<LocalWrite<LooseFileSaved>> {
    if (input.action === 'duplicateFile') {
      await prepareDocumentCopy(
        {
          port: { documentSource: () => this.current.documentSource() },
          writeExclusive: (operation) => this.writeExclusive(operation)
        },
        input.id,
        input.privacy
      );
    }
    const runner = this.runner;
    return writeLooseFile(
      this,
      input,
      runner ? (sha256) => runner.readBlob(sha256) : null,
      () => this.afterWrite()
    );
  }

  /** Cambios de estado de una nota de D23 (`../store/note-state.ts`): ocultar del listado
   *  general, quitar la marca de conflicto, y mover, mandar a la papelera o sacar con guarda.
   *  Pide la ronda de después sin esperarla. */
  noteStateLocal(input: NoteStateInput): Promise<LocalWrite<NoteStateSaved>> {
    return writeNoteState(this, input, () => this.afterWrite());
  }

  /** Mandar una carpeta a la papelera, con su contenido, o sacarla (D29,
   *  `../store/folder-trash.ts`). Pide la ronda de después sin esperarla. */
  organizeFolderLocal(input: FolderTrashInput): Promise<LocalWrite<FolderSaved>> {
    return writeFolderTrash(this, input, () => this.afterWrite());
  }

  /** `hebra_jd_new_id` (D18, `../store/jd-new-id.ts`): simular, aplicar o descartar un plan
   *  de ID nuevo del JDex en este escritor. Aplicar pide la ronda de después sin esperarla
   *  (la espera `WriteContext`) si creó algo. `hooks`, solo en tests. Rechaza con
   *  `busy_other_instance` en un lector (lo reenvía `src/server/forward.ts`). */
  jdNewIdLocal(request: JdNewIdRequest, hooks?: JdTestHooks): Promise<LocalWrite<JdNewIdResult>> {
    return runJdNewId(this, request, () => this.afterWrite(), hooks);
  }

  /** `hebra_jd_move` (D19, `../store/jd-move.ts`): simular, aplicar, deshacer o descartar un
   *  plan de mover a un ID en este escritor. Pide la ronda de después sin esperarla si cambió
   *  algo. `hooks`, solo en tests. Rechaza con `busy_other_instance` en un lector. */
  jdMoveLocal(request: JdMoveRequest, hooks?: JdMoveTestHooks): Promise<LocalWrite<JdMoveResult>> {
    return runJdMove(this, request, () => this.afterWrite(), hooks);
  }

  /** Estado para `hebra_status` sin `linked` (L2). En un lector, `pendingUpload` y
   *  `errorsByCode` se leen igual de la base; las rondas son del otro proceso. */
  async status(): Promise<InstanceStatus> {
    const role = this.role;
    if (this.runner) return { ...(await this.runner.syncStatus()), writer: role };
    const counts = await this.current.syncStorePort().syncStatus();
    const errorsByCode: Record<string, number> = {};
    for (const entry of counts.errors) {
      errorsByCode[entry.code] = (errorsByCode[entry.code] ?? 0) + entry.count;
    }
    return {
      lastSyncAt: null,
      lastSyncOutcome: null,
      pendingUpload: counts.dirty + counts.blobsPending,
      errorsByCode,
      revoked: false,
      writer: role
    };
  }

  /**
   * El proceso tiene su propio apagado con señal, que acaba en `close()` (M1 del audit de
   * robustez, 10 oct 2026): el bloqueo no se suelta al llegar la señal sino al terminar de
   * vaciar (`WriterLock.deferSignalRelease`). Lo llaman `serve` y `serve-http` al
   * registrar su apagado, sea esta instancia escritora o lectora (un relevo posterior lo
   * hereda).
   */
  deferSignalRelease(): void {
    this.lock.deferSignalRelease();
  }

  /**
   * Empieza el apagado (A1 del audit de robustez): las esperas de ronda de las escrituras
   * en curso (`whenShuttingDown`, `buildWriteContext`) dejan de esperar y la respuesta sale
   * ya, sin que la ronda la retenga. `serve-http` lo llama antes de esperar a las peticiones
   * en curso; `close()` lo llama siempre. Idempotente; no cierra nada.
   */
  beginShutdown(): void {
    this.processShutdown = true;
    this.markShuttingDown();
  }

  /** ¿Ya empezó el apagado del proceso (`beginShutdown`)? */
  get processShuttingDown(): boolean {
    return this.processShutdown;
  }

  /** Resuelve cuando empieza el apagado (`beginShutdown`). */
  whenShuttingDown(): Promise<void> {
    return this.shuttingDown;
  }

  /**
   * Para el sync, cierra la SQLite y suelta el bloqueo. Se puede repetir si falla: cada paso es
   * idempotente, se sigue por donde se quedó, y el bloqueo solo se suelta tras cerrar todo lo
   * anterior (soltarlo con la SQLite aún abierta dejaría entrar a otro escritor). Es lo que
   * permite al ciclo de vida de `serve-http` reintentar un cierre fallido (`ResourceLifecycle`)
   * en vez de dejar la cuenta sin biblioteca. Dos llamadas a la vez comparten el mismo cierre.
   */
  close(): Promise<void> {
    this.closed = true;
    this.markShuttingDown();
    if (this.timer) clearInterval(this.timer);
    this.closePromise ??= this.runClose().catch((error: unknown) => {
      this.closePromise = null;
      throw error;
    });
    return this.closePromise;
  }

  private async runClose(): Promise<void> {
    await this.switching;
    await this.closeWriterSocket();
    await this.settleUploads();
    const runner = this.runner;
    await runner?.stop();
    if (this.runner === runner) this.runner = null;
    await this.current.closeWhenIdle();
    this.lock.release();
    this.options.uploadLedger?.closed(this.ledgerSpace);
  }
}

/** El puerto estable de una instancia: `HebraLibraryPort` y el canal de documentos (H-177). */
export type InstancePort = HebraLibraryPort & { documentSource(): DocumentChannelSource };

/** `HebraLibraryPort` que delega en el puerto vigente en cada llamada. */
function stablePort(current: () => NodeLibraryPort): InstancePort {
  return {
    libraryOpen: (): Promise<LibraryOpenInfo> => current().libraryOpen(),
    libraryId: (): Promise<string> => current().libraryId(),
    noteCreate: (folderId?: string | null): Promise<NoteRow> => current().noteCreate(folderId),
    noteRead: (id: string): Promise<NoteRow | null> => current().noteRead(id),
    noteSave: (input: NoteSaveInput): Promise<NoteSaveResult> => current().noteSave(input),
    notesPage: (
      cursor: string | null,
      limit: number,
      scope?: NotesScope,
      onlyIds?: readonly string[]
    ): Promise<NotesPage> => current().notesPage(cursor, limit, scope, onlyIds),
    foldersList: (): Promise<FoldersList> => current().foldersList(),
    tagsList: (): Promise<TagsList> => current().tagsList(),
    resolveLink: (ref: string): Promise<LinkResolution> => current().resolveLink(ref),
    resolveLinks: (refs: readonly string[]): Promise<LinkResolution[]> =>
      current().resolveLinks(refs),
    backlinks: (
      id: string,
      cursor?: string | null,
      limit?: number,
      onlyIds?: readonly string[]
    ): Promise<NotesPage> => current().backlinks(id, cursor ?? null, limit, onlyIds),
    search: (
      q: string,
      cursor: string | null,
      limit?: number,
      filters?: SearchFilters | null,
      scope?: NotesScope | null,
      options?: PortSearchOptions
    ): Promise<SearchPage> => current().search(q, cursor, limit, filters, scope, options),
    notesByTitlePrefix: (prefix: string, limit?: number): Promise<TitleCandidates> =>
      current().notesByTitlePrefix(prefix, limit),
    notesByExactTitle: (title: string, onlyIds?: readonly string[]): Promise<TitleCandidates> =>
      current().notesByExactTitle(title, onlyIds),
    propCounts: (request) => current().propCounts(request),
    propsMatches: (request) => current().propsMatches(request),
    visitPropValues: (key, scope, visit) => current().visitPropValues(key, scope, visit),
    visibleTagCounts: (scope) => current().visibleTagCounts(scope),
    visibleFolderCounts: (scope) => current().visibleFolderCounts(scope),
    titlesInFolder: (folderId) => current().titlesInFolder(folderId),
    propValuesOfNotes: (notes, keys, maxChars) => current().propValuesOfNotes(notes, keys, maxChars),
    notesByFoldedTitle: (title, onlyIds) => current().notesByFoldedTitle(title, onlyIds),
    linkSources: (noteIds, onlyIds) => current().linkSources(noteIds, onlyIds),
    notesVisibilityIndex: (): Promise<NoteVisibilityEntry[]> => current().notesVisibilityIndex(),
    notesVisibilityIndexFor: (ids: readonly string[]): Promise<NoteVisibilityEntry[]> =>
      current().notesVisibilityIndexFor(ids),
    lockedLiveNoteIds: (): Promise<string[]> => current().lockedLiveNoteIds(),
    privacyRecheck: (request: PrivacyRecheckRequest): Promise<PrivacyRecheckSnapshot> =>
      current().privacyRecheck(request),
    privacyEpoch: (): Promise<string> => current().privacyEpoch(),
    trashIndex: (): Promise<TrashIndex> => current().trashIndex(),
    filesIndex: (): Promise<FilesIndex> => current().filesIndex(),
    notesLinkingBlobs: (sha256s: readonly string[]): Promise<BlobNoteRef[][]> =>
      current().notesLinkingBlobs(sha256s),
    rememberedPrivateFolders: (): Promise<RememberedPrivateFolder[]> =>
      current().rememberedPrivateFolders(),
    rememberPrivateFolders: (
      fresh: readonly RememberedPrivateFolder[],
      configured: readonly string[]
    ): Promise<void> => current().rememberPrivateFolders(fresh, configured),
    noteVersionsList: (noteId: string): Promise<NoteVersionsList> =>
      current().noteVersionsList(noteId),
    noteVersionRead: (versionId: number): Promise<NoteVersion | null> =>
      current().noteVersionRead(versionId),
    noteVersionsRead: (versionIds: readonly number[]): Promise<Array<NoteVersion | null>> =>
      current().noteVersionsRead(versionIds),
    noteVersionsLocked: (versionIds: readonly number[]): Promise<Array<boolean | null>> =>
      current().noteVersionsLocked(versionIds),
    noteAttachments: (noteId: string): Promise<NoteAttachmentRow[]> =>
      current().noteAttachments(noteId),
    blobRead: (sha256: string): Promise<Uint8Array | null> => current().blobRead(sha256),
    folderDirty: (id: string): Promise<boolean | null> => current().folderDirty(id),
    blobUploaded: (sha256: string): Promise<boolean | null> => current().blobUploaded(sha256),
    looseFileDirty: (id: string): Promise<boolean | null> => current().looseFileDirty(id),
    // D23 (`src/store/state-reads.ts`): estado de notas, carpetas de la papelera y autores.
    noteStates: (ids: readonly string[]) => current().noteStates(ids),
    foldersTrash: () => current().foldersTrash(),
    noteAuthors: (id: string) => current().noteAuthors(id),
    grepNotesPage: (from: GrepNotesFrom | null, limit: number): Promise<GrepNoteRow[]> =>
      current().grepNotesPage(from, limit),
    grepNotesFor: (ids: readonly string[]): Promise<GrepNoteRow[]> => current().grepNotesFor(ids),
    grepCandidates: (match: string, rowids: readonly number[]): Promise<Set<number> | null> =>
      current().grepCandidates(match, rowids),
    grepBodies: (
      rowids: readonly number[],
      privacy: PrivacyConfig,
      session: GrepBodiesSession | null
    ): Promise<GrepBodiesResult> => current().grepBodies(rowids, privacy, session),
    // H-177: el canal de documentos del puerto vigente. Lo buscan las herramientas de hojas
    // (`hebra_read_sheet`, `hebra_edit_sheet`, `hebra_render_sheet`): sin él, en un `serve`
    // la lectura respondía `file_unavailable` aunque los bytes estuvieran en el disco.
    documentSource: (): DocumentChannelSource => current().documentSource(),
    close: (): void => current().close()
  };
}
