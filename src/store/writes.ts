/**
 * Las escrituras de hebra-mcp (D2, SPEC.md §5 «Detalle de las escrituras», ampliada el
 * 28 sep 2026 con la edición), sobre el almacén. NO son las herramientas MCP: aquí no
 * hay esquema de salida ni límites de longitud de la herramienta. Nada de borrar.
 *
 * - `createNote`: `noteCreate(folderId)` + `noteSave` con los derivados de
 *   `deriveNote(body)`, en UN turno de la cola del almacén (`writeExclusive`): una ronda
 *   de sync no puede colarse entre los dos pasos y subir la nota vacía.
 * - `appendToNote`: `noteRead` → `body + "\n\n" + text` (o, con `heading` (D11), al final
 *   de ese apartado: `./sections.ts`) → `noteSave` con
 *   `expectedLocalSeq` y `baseBodySha256` de lo leído. Si el almacén responde
 *   `redirected` (la nota cambió o es una lápida), el texto quedó en una copia de
 *   conflicto visible: `conflict_copy` con su id. Si el choque llega después, con la
 *   ronda (otro dispositivo editó la misma nota), lo resuelve la tabla de §7 del almacén
 *   con otra copia, y el motor lo avisa con `sync.conflict_copy` (`SyncRunner`). Con
 *   `operationId` (opcional, 10 oct 2026) usa la idempotencia de `editNote`: el reintento
 *   no vuelve a añadir el texto.
 * - `editNote`: sustituciones puntuales (`./edits.ts`) sobre la versión que el agente
 *   leyó (`./revision.ts`), con el filtro de privados construido DENTRO del turno y la
 *   idempotencia de `./operations.ts`. Una tarea que las sustituciones marcan o desmarcan
 *   se coloca en su lista como en el editor, en el mismo guardado (`reorderToggledTasks`
 *   de Hebra). Ver su comentario.
 * - `organize`: mover, favorita, archivar y, desde el 30 sep 2026, mandar a la papelera
 *   y sacar de ella (`noteTrash`/`noteRestore`, reversibles). Nunca purga ni vacía la
 *   papelera.
 * - `restoreVersion` (30 sep 2026): restaurar una «versión anterior» es una edición
 *   nueva, con la revisión, la idempotencia y la copia de conflicto de `editNote`.
 * - `createFolder`/`renameFolder` (D9, 3 oct 2026): `folderCreate`/`folderRename` del
 *   motor, con el plan de `./folders.ts` rehecho dentro del turno.
 * - `addAttachment` (D9): `blobPut` del motor y la referencia `![[sha256:H|nombre]]` al
 *   final del cuerpo, como `appendToNote`, con la idempotencia de `editNote`.
 * - `organizeFileLocal` (D10, 9 oct 2026): mandar un fichero suelto a la papelera y
 *   sacarlo (`fileTrash`/`fileRestore` del motor, reversibles), con el filtro de los
 *   ficheros (`../privacy/file-filter.ts`) dentro del turno. Nunca lo purga. Leer su
 *   contenido y reemplazar el de uno de texto (D15, 10 oct 2026) van por
 *   `./file-writes.ts`, y crearlo, renombrarlo, moverlo y duplicarlo (D17, 12 oct 2026),
 *   por `./file-verbs.ts`, sobre este mismo turno.
 *
 * Después de cada escritura, `onWritten` (la instancia lo conecta a
 * `SyncRunner.requestRound`, SPEC.md §8: «una ronda justo después de cada escritura»).
 */
import { createHash } from 'node:crypto';
import {
  deriveNote,
  LibraryError,
  reorderToggledTasks,
  ROOT_FOLDER_ID,
  type FoldersList,
  type LibraryPort,
  type NoteMutationGuard,
  type FolderMutationGuard,
  type NoteRow,
  type NoteSaveInput,
  type NoteSaveResult,
  type SqliteLibraryEngine
} from '../hebra';
import type { PrivacyConfig } from '../privacy/config';
import { FileFilter } from '../privacy/file-filter';
import { PrivacyFilter } from '../privacy/filter';
import { TrashFilter } from '../privacy/trash-filter';
import {
  ATTACHMENT_BASE64_MAX_CHARS,
  ATTACHMENT_MAX_BYTES,
  attachmentMarkdown,
  detectAttachmentType,
  validAttachmentName
} from './attachment-content';
import {
  applyEdits,
  editProof,
  proofTail,
  type AppliedEdit,
  type TextEdit
} from './edits';
import { headingRejected, operationReused, StoreError, writeRejected } from './errors';
import { planCreateFolder, planRenameFolder } from './folders';
import type { OperationRecord, OperationStore } from './operations';
import type { NoteStateEngine } from './note-state-engine';
import type { ReplacePlanStore } from './replace-plans';
import type { JdPlanStore } from './jd-plans';
import { privacyFingerprint } from './replace';
import { decodeRevision, encodeRevision } from './revision';
import {
  capHeading,
  insertAtEnd,
  insertIntoSection,
  lineAt,
  parseHeadings,
  selectSection,
  type HeadingInfo,
  type Insertion
} from './sections';
import { FILE_TEXT_REPLACE_MAX_BYTES } from './file-content';
import type { FilePreviousStore } from './file-previous';
import type { DocumentUndoStore } from './document-undo';
import type { DocSessionLike } from './document-types';
import type { DocFormatAdapter, DocHeadRecord } from '../../vendor/hebra/src/lib/documents/contract';
import type { FolderNoteTitle } from './visible-sql';
import type { FolderTrashEntry } from './state-reads';
import type {
  BlobNoteRef,
  FilesIndex,
  NoteAttachmentRow,
  NoteVersion,
  NoteVisibilityEntry,
  TrashIndex
} from './types';

/** Tipos de carpeta, de fichero suelto y de blob del motor (`library/types.ts`):
 *  `node.ts` no los reexporta, así que salen de la firma de `SqliteLibraryEngine`. */
export type FolderRow = Awaited<ReturnType<SqliteLibraryEngine['folderCreate']>>;
export type FileRow = Awaited<ReturnType<SqliteLibraryEngine['fileTrash']>>;
/** El recibo de mandar una carpeta a la papelera y lo que cambió al sacarla (D29), como los tipa
 *  el motor (`library/types.ts`; `node.ts` no los reexporta). Por el módulo de tipos y no por la
 *  firma de `SqliteLibraryEngine`: así ningún texto de aquí nombra el método
 *  (`test/store/surface.node.test.ts`). */
import type { FolderChangeResult, FolderTrashResult } from '../../vendor/hebra/src/lib/library/types';
export type { FolderChangeResult, FolderTrashResult };
export type BlobPutOptions = NonNullable<Parameters<SqliteLibraryEngine['blobPut']>[1]>;
export type BlobPutResult = Awaited<ReturnType<SqliteLibraryEngine['blobPut']>>;
/** Las guardas de las mutaciones de mover a un ID (D19), como las tipa el motor
 *  (`NoteMutationGuard`, `FolderMutationGuard` de `library/types.ts`, que `node.ts` no
 *  reexporta): la revisión y la carpeta de la nota, o el nombre y el padre GUARDADO de la
 *  carpeta. */
export type { NoteMutationGuard, FolderMutationGuard } from '../hebra';

/** Acceso directo del motor dentro de un turno de la cola (`NodeLibraryPort`). D23, en
 *  `NoteStateEngine`. */
export interface NoteWriteStore extends Pick<LibraryPort, 'noteCreate' | 'noteRead' | 'noteSave'>, NoteStateEngine {
  /** ¿Es la biblioteca de un ESPACIO compartido? (D25.) Solo ahí el motor combina una
   *  edición con `baseBody` (§27.3 punto 5): quien necesite guardar el texto de una base
   *  para usarlo después lo hace solo si es `true`. Ausente (dobles de test), `false`. */
  isSpaceLibrary?(): boolean;
  /** Las notas vivas de una carpeta efectiva con su título, sin leer su cuerpo ni filtrar:
   *  `listNotes` del puerto del motor JD (`./jd-port.ts`, `titlesInFolderRows`). */
  titlesInFolder(folderId: string): FolderNoteTitle[];
  /** Lo mismo para varias carpetas efectivas a la vez (`titlesInFoldersRows`): las candidatas de
   *  `hasHidden` del JDex (D18, `./jd-port.ts`; pieza A9a del plan de memoria), solo títulos. */
  titlesInFolders(folderIds: readonly string[]): FolderNoteTitle[];
  /** Carpetas (D9, 3 oct 2026): crear y renombrar, solo desde `NoteWriter` y con el plan
   *  de `./folders.ts` rehecho en el turno. Mover carpetas a secas (`folderMove`) NO está, ni
   *  aquí ni en ningún sitio de hebra-mcp (`test/store/surface.node.test.ts`). */
  folderCreate(parentId: string, name: string): Promise<FolderRow>;
  folderRename(id: string, name: string): Promise<FolderRow>;
  /** Mandar una carpeta a la papelera y sacarla (D29, 28 nov 2026): los métodos del mismo nombre
   *  del motor, con su contenido, como la app. Solo los llama `./folder-trash.ts`, con el plan
   *  rehecho en el turno; `foldersTrash` es la lista de la papelera de ese turno. Purgar
   *  (`folderPurge`, `folderUndoTrash`, `folderTrashEmpty`) sigue sin estar. */
  folderTrash(id: string): Promise<FolderTrashResult>;
  folderRestore(id: string): Promise<FolderChangeResult>;
  foldersTrash(): FolderTrashEntry[];
  /** Mover a un ID (D19, 19 oct 2026): las versiones con guarda del motor (`null` si la
   *  nota o la carpeta ya no está como se esperaba). Solo las llama `./jd-move-port.ts`,
   *  dentro del turno y con el filtro aplicado; mover carpetas no tiene otra vía en el MCP. */
  noteMoveIfUnchanged(id: string, folderId: string, expected: NoteMutationGuard): Promise<NoteRow | null>;
  folderMoveIfUnchanged(id: string, parentId: string, expected: FolderMutationGuard): Promise<FolderRow | null>;
  folderRenameIfUnchanged(id: string, name: string, expected: FolderMutationGuard): Promise<FolderRow | null>;
  /** Guardar los bytes de un adjunto que se añade (D9): el `blobPut` del motor (fichero y
   *  fila de `blobs`). Solo lo llama `NoteWriter.addAttachment`, en el mismo turno en que
   *  la nota pasa a referenciarlo. */
  blobPut(bytes: Uint8Array, options: BlobPutOptions): Promise<BlobPutResult>;
  /** Importación idempotente del motor (`libraryImportBatch`, §9): una nota con SU id y su cuerpo
   *  en una sola transacción, y un reintento con el mismo id no duplica. Solo la llama
   *  `./office-writes.ts` (C-26), con el id que sale del `operationId`. */
  libraryImportBatch: SqliteLibraryEngine['libraryImportBatch'];
  /** Ficheros sueltos (D10, 9 oct 2026): mandar a la papelera y sacar, los métodos del
   *  mismo nombre del motor, reversibles. Solo los llama `NoteWriter.organizeFileLocal`,
   *  que corta antes si el fichero ya está en ese estado: el motor los marca sucios y
   *  sube su `local_seq` SIEMPRE, también al repetir. Purgar un fichero NO está, ni aquí
   *  ni en ningún sitio de hebra-mcp (`test/store/surface.node.test.ts`); reemplazarlo
   *  (D15), crearlo, renombrarlo y moverlo (D17) van más abajo. */
  fileTrash(id: string): Promise<FileRow>;
  fileRestore(id: string): Promise<FileRow>;
  /** Reemplazar el contenido de un fichero suelto (D15, 10 oct 2026): `fileReplace` del
   *  motor, que comprueba en su transacción que el fichero sigue con `baseSha256` (si no,
   *  `file_stale` sin escribir) y que el blob nuevo ya está. Solo lo llama
   *  `./file-writes.ts`, en el mismo turno en que guarda el blob y el contenido anterior.
   *  Purgar un fichero sigue sin estar. */
  fileReplace(id: string, sha256: string, baseSha256: string): Promise<FileRow>;
  /** Crear, renombrar y mover un fichero suelto (D17, 12 oct 2026): los métodos del mismo
   *  nombre del motor. Solo los llama `./file-verbs.ts`, que antes aplica en el mismo turno
   *  el filtro de los ficheros, el choque de nombres (el motor no lo impide) y la regla de
   *  que el resultado no quede oculto. `fileCreate` necesita el blob ya presente. */
  fileCreate(folderId: string, name: string, sha256: string): Promise<FileRow>;
  fileRename(id: string, name: string): Promise<FileRow>;
  fileMove(id: string, folderId: string): Promise<FileRow>;
  /** Bytes de un blob de este dispositivo (`blobRead` del motor, que verifica el hash), o
   *  `null`. Para leer el contenido actual de un fichero suelto antes de reemplazarlo y la
   *  prueba de lo guardado (D15). */
  blobRead(sha256: string): Promise<Uint8Array | null>;
  /** Las notas que enlazan unos bytes por su SHA-256 (`./file-sql.ts`): si alguna es
   *  oculta, el contenido nuevo dejaría el fichero oculto por la regla (b) de D10. */
  notesLinkingBlob(sha256: string): BlobNoteRef[];
  /** Las notas que enlazan un fichero por su nombre exacto (`./file-sql.ts`, D17): con
   *  `notesLinkingBlob`, si alguna es oculta, el fichero creado, renombrado o duplicado
   *  quedaría oculto por la regla (b) de D10. */
  notesLinkingFileName(name: string): BlobNoteRef[];
  /** El contenido anterior de los ficheros reemplazados (`./file-previous.ts`). */
  looseFilePrevious: FilePreviousStore;
  /** Organización de notas (D2 ampliada): los métodos del mismo nombre de
   *  `SqliteLibraryEngine`. */
  noteMove(id: string, folderId: string): Promise<NoteRow>;
  noteSetFavorite(id: string, favorite: boolean): Promise<NoteRow>;
  noteArchive(id: string): Promise<NoteRow>;
  noteUnarchive(id: string): Promise<NoteRow>;
  /** Papelera (ampliación de D2, 30 sep 2026): mandar y sacar, las dos reversibles e
   *  idempotentes en el motor. Purgar y vaciar la papelera NO están, ni aquí ni en
   *  ningún sitio de hebra-mcp (`test/store/surface.node.test.ts`). */
  noteTrash(id: string): Promise<NoteRow>;
  noteRestore(id: string): Promise<NoteRow>;
  /** «Versiones anteriores»: leer una, y la instantánea forzada del cuerpo actual que
   *  Hebra pide antes de restaurar (`noteVersionSnapshot`, no toca la fila de la nota). */
  noteVersionRead(versionId: number): NoteVersion | null;
  noteVersionSnapshot(noteId: string): Promise<void>;
  /** `meta.library_id` del almacén (para la revisión). */
  libraryId(): string;
  /** Lo que lee el filtro de privados, en este mismo turno. */
  foldersList(): FoldersList;
  /** La visibilidad de TODAS las notas vivas: solo para quien recorre la biblioteca
   *  (`privacyInTurn`, que desde la pieza A9a del plan de memoria ya no usa ningún escritor: el
   *  JDex también decide sobre notas concretas). Quien decide sobre unas notas concretas usa
   *  `notesVisibilityIndexFor` (`privacyInTurnFor`, pieza A8 del plan de memoria). */
  notesVisibilityIndex(): NoteVisibilityEntry[];
  /** Las filas de `notesVisibilityIndex()` solo de las notas de `ids` (`noteVisibilityRowsFor`
   *  de `./privacy-sql.ts`): un id desconocido, de la papelera o lápida no sale. */
  notesVisibilityIndexFor(ids: readonly string[]): NoteVisibilityEntry[];
  /** Ids de las notas vivas bloqueadas (`lockedLiveNoteIds`): las que recorre
   *  `PrivacyFilter.hasHiddenLockedNote`, que `FileFilter` pregunta siempre. */
  lockedLiveNoteIds(): string[];
  /** Lo que lee el filtro de la papelera (`src/privacy/trash-filter.ts`). */
  trashIndex(): TrashIndex;
  /** Lo que lee el filtro de los ficheros sueltos (`src/privacy/file-filter.ts`). */
  filesIndex(): FilesIndex;
  /** Adjuntos de una nota (`note_blob_refs`), para `fetchAttachment`. */
  noteAttachments(noteId: string): NoteAttachmentRow[];
  /** Ids de las copias de conflicto vivas (no lápidas) de una nota, en la papelera o no.
   *  Solo las usa `./body-writes.ts` (ficheros de trabajo, SPEC.md §13): no repetir una
   *  copia al reintentar y mandar a la papelera las de un lote que se deshace. */
  conflictCopyIds(noteId: string): string[];
  /** Registro de idempotencia de las escrituras con `operationId`. */
  operations: OperationStore;
  /** Registro de deshacer de los lotes de documentos (`./document-undo.ts`, B-M04b). */
  documentUndo: DocumentUndoStore;
  /** Abre la sesión de un documento atada a ESTE turno (`openSessionInTurn`, B-M04b): su
   *  `docAppendWith` va directo al motor, en la conexión del turno, sin entrar en la cola. */
  openDocumentSession<Model, Op>(
    fileId: string,
    adapter: DocFormatAdapter<Model, Op>,
    signal: AbortSignal
  ): Promise<DocSessionLike<Model, Op>>;
  /** La cabecera `/h` de un documento leída en la conexión de ESTE turno, sin entrar en la
   *  cola (B-N21, `./document-blob-cleanup.ts`): la limpieza lee y borra en el mismo turno. */
  documentHead(fileId: string): Promise<DocHeadRecord | null>;
  /** Los hashes que fijan en `doc_pins` los DEMÁS documentos de este contexto, leídos en la
   *  conexión de este turno (B-N21): un pin que entre después espera a que el turno acabe. */
  documentPinsOfOthers(fileId: string): ReadonlySet<string>;
  /** Planes de `hebra_replace_in_notes` (D14, `./replace-plans.ts`): solo los usa
   *  `./replace-batch.ts`. */
  replacePlans: ReplacePlanStore;
  /** Planes de `hebra_jd_new_id` (D18, `./jd-plans.ts`): solo los usa `./jd-new-id.ts`. */
  jdPlans: JdPlanStore;
}

/** Lo que `NoteWriter` necesita del almacén: un turno exclusivo de la cola. Rechaza con
 *  `busy_other_instance` si esta instancia no es el escritor único. */
export interface NoteWriteTarget {
  writeExclusive<T>(operation: (store: NoteWriteStore) => Promise<T>): Promise<T>;
}

export interface CreateNoteInput {
  /** Markdown; el primer H1 es el título, como en Hebra. */
  body: string;
  /** Carpeta existente; `null`/ausente = la raíz. */
  folderId?: string | null;
  /** Idempotencia opcional (MCP-01, 20 dic 2026), con el MISMO registro que `appendToNote`:
   *  reintentar con el mismo id y la misma petición no crea otra nota y devuelve la
   *  primera (`replayed`). Sin él, cada llamada crea una, como siempre. */
  operationId?: string;
  /** Igual que `EditNoteInput.privacy`: la configuración de quien pide, aplicada dentro
   *  del turno de la escritura. */
  privacy: PrivacyConfig;
}

export interface CreateNoteResult {
  id: string;
  title: string;
  folderId: string;
  /** Reintento con el mismo `operationId`: la nota que se creó la primera vez. */
  replayed?: true;
}

export interface AppendToNoteInput {
  id: string;
  text: string;
  /** Título de un apartado (D11): el texto va al FINAL de ese apartado, subapartados
   *  incluidos. Se resuelve dentro del turno, sobre el cuerpo de ese momento. */
  heading?: string;
  /** Aparición (1-based) entre los apartados con ese título; solo con `heading`. */
  headingOccurrence?: number;
  /** Idempotencia opcional (10 oct 2026, ampliación de D2 y D11): el mismo id con la misma
   *  petición no vuelve a añadir el texto y devuelve lo que se guardó (`replayed`). Sin
   *  él, cada llamada añade, como siempre. Mismo registro que `EditNoteInput.operationId`. */
  operationId?: string;
  /** Igual que `EditNoteInput.privacy`. */
  privacy: PrivacyConfig;
}

/** Prueba de lo que `hebra_append_to_note` guardó (D11), leída del cuerpo GUARDADO. */
export interface AppendedProof {
  /** Tamaño del texto insertado. */
  chars: number;
  /** Sus últimos `WRITE_PROOF_TAIL_CHARS` caracteres, como quedaron en la nota. */
  tail: string;
  /** Línea (1-based) donde empieza el texto insertado. */
  line: number;
  /** Título del apartado, solo si se pidió. */
  heading?: string;
}

/** `revision`, `totalChars` y `appended` los trae todo `saved` de esta versión; son
 *  opcionales en el tipo porque un escritor de una versión anterior (otra sesión) no los
 *  manda. Con `conflict_copy` no hay prueba: el texto fue a la copia. `replayed`: un
 *  reintento con el mismo `operationId`, devuelto del registro sin volver a escribir (si el
 *  registro se quedó a medias, `started`, sin `appended`: no consta dónde quedó el texto). */
export type AppendToNoteResult =
  | {
      id: string;
      /** `merged` (D25): nota de espacio que cambió por debajo; el texto se combinó con el
       *  actual en la MISMA nota (sin copia). `revision`, `totalChars` y `appended` salen del
       *  cuerpo guardado, que ya no es el que se calculó. */
      outcome: 'saved' | 'merged';
      revision?: string;
      totalChars?: number;
      appended?: AppendedProof;
      replayed?: true;
    }
  | { id: string; outcome: 'conflict_copy'; copyId: string; replayed?: true };

/** Separador entre el cuerpo existente y lo añadido (SPEC.md §5). */
export const APPEND_SEPARATOR = '\n\n';

/**
 * Bytes que ocupa `text` dentro del JSON de un sobre: UTF-8, comillas y escapes incluidos
 * (`JSON.stringify`), igual que cuenta el cuerpo `estimateEnvelopeBytes` de Hebra
 * (`vendor/hebra/src/lib/library/space-crdt.ts`). Nunca es menor que `text.length`.
 */
export function jsonTextBytes(text: string): number {
  return Buffer.byteLength(JSON.stringify(text), 'utf8');
}

/**
 * Tope honesto del cuerpo de una nota (David, 27 nov 2026: «se más permisivo con esas cosas,
 * pon un límite honesto»): lo que cabe en un sobre del relé. Lumbre y hebra-server rechazan un
 * registro cifrado de más de 2 MiB (`MAX_HEBRA_LIBRARY_RECORD_ENVELOPE_BYTES`, `protocol.ts` de
 * `hebra-library`, medido sobre `nonce || ciphertext || tag`), sin comprimir. Hebra reserva
 * 28 bytes de AES-GCM y 64 KiB para el resto de campos del sobre (`ENVELOPE_CRYPTO_OVERHEAD_BYTES`
 * y `ENVELOPE_OTHER_FIELDS_BYTES` de `space-crdt.ts`); lo que queda es para el cuerpo, en
 * `jsonTextBytes`. Una nota mayor no subiría nunca (`record_too_large` en cada ronda). En un
 * espacio el sobre lleva además el `ydoc`; si no cabe, Hebra sube el cuerpo solo (§27.4 fila 6),
 * así que el tope es el mismo. Antes: 100 000 unidades UTF-16 solo al crear.
 */
export const NOTE_BODY_MAX_BYTES = 2 * 1024 * 1024 - 28 - 64 * 1024;

/** Tope del texto de una sola llamada a `hebra_append_to_note`, en `jsonTextBytes` (antes,
 *  20 000 unidades UTF-16). Solo frena un abuso: el cuerpo resultante sigue sujeto a
 *  `NOTE_BODY_MAX_BYTES`, que comprueba el escritor. */
export const APPEND_TEXT_MAX_BYTES = 1024 * 1024;

/** `body` como mucho `NOTE_BODY_MAX_BYTES`; si no, `invalid_input` con el tamaño, sin escribir.
 *  Lo mira el escritor sobre el cuerpo que va a guardar (crear, añadir y editar). */
export function requireNoteBodyFits(body: string): void {
  const received = jsonTextBytes(body);
  if (received > NOTE_BODY_MAX_BYTES) {
    throw new StoreError('invalid_input', undefined, undefined, undefined, undefined, {
      field: 'body',
      limit: NOTE_BODY_MAX_BYTES,
      received
    });
  }
}

/** Cotas en unidades UTF-16 para `MAX_WRITE_MESSAGE_BYTES` y el socket: como `jsonTextBytes`
 *  nunca es menor que `string.length`, un texto dentro del tope en bytes cabe en ellas. */
export const CREATE_BODY_MAX_LENGTH = NOTE_BODY_MAX_BYTES;
export const APPEND_TEXT_MAX_LENGTH = APPEND_TEXT_MAX_BYTES;

/** `body` no cabe en una nota y además crece respecto de `previous`: la regla de editar
 *  (`editNoteLocal`), que comparten los ficheros de trabajo (`replaceBody`, SPEC.md §13).
 *  Una nota que ya pasaba del tope (escrita en la app) se puede devolver si no crece. */
export function noteBodyGrowsPastLimit(body: string, previous: string): boolean {
  const received = jsonTextBytes(body);
  return received > NOTE_BODY_MAX_BYTES && received > jsonTextBytes(previous);
}

/** Tope del cuerpo resultante de una nota en `hebra_replace_in_notes` (`./replace-batch.ts`),
 *  en unidades UTF-16. Hasta el 27 nov 2026 era también el de los ficheros de trabajo, que
 *  ahora siguen `NOTE_BODY_MAX_BYTES`. Vive aquí para entrar en `MAX_WRITE_MESSAGE_BYTES`
 *  sin una importación circular. Con el peor escape JSON son 6 000 000 bytes: por debajo del
 *  base64 de un adjunto, así que el tope de la línea no cambia. */
export const REPLACE_BODY_MAX_LENGTH = 1_000_000;

/**
 * Tope, en bytes, de una petición de escritura: una línea de `writer.sock`
 * (`MAX_MESSAGE_BYTES`, `src/ipc/writer-socket.ts`) y el cuerpo de `POST /mcp`
 * (`MAX_MCP_BODY_BYTES`, `src/http/app.ts`). Lo mayor entre:
 * - el cuerpo de `hebra_create_note`, que desde el 27 nov 2026 se mide ya en bytes del JSON
 *   (`NOTE_BODY_MAX_BYTES`, escapes incluidos: no hace falta el ×6 del peor escape), y el de
 *   las sustituciones de `editNote` con su peor escape (100 000 unidades, ×6), y
 * - el base64 de un adjunto de 5 MiB (`hebra_add_attachment`, D9), que JSON no escapa;
 * más un margen de 512 KiB (`WRITE_MESSAGE_MARGIN_BYTES`) para el sobre (ids, nombre,
 * `operationId`), la configuración de privados y los saltos de línea de un base64
 * partido como lo parte un `base64` de terminal: cada 76 caracteres, 91 981 líneas en el
 * peor caso, que en JSON son `\n` (2 bytes, 183 962) o `\r\n` (4 bytes, 367 924).
 * Desde D9 manda el adjunto: 6 990 508 + 524 288 = 7 514 796 bytes (antes, 665 536 con
 * un margen de 64 KiB, que no dejaba pasar ese base64 partido). El texto de
 * `hebra_replace_file_text` (D15, como mucho `FILE_TEXT_REPLACE_MAX_BYTES` bytes UTF-8, que
 * nunca son más unidades UTF-16) entra igual: 6 000 000 con el peor escape.
 */
export const WRITE_MESSAGE_MARGIN_BYTES = 512 * 1024;
export const MAX_WRITE_MESSAGE_BYTES =
  Math.max(
    NOTE_BODY_MAX_BYTES,
    REPLACE_BODY_MAX_LENGTH * 6,
    FILE_TEXT_REPLACE_MAX_BYTES * 6,
    ATTACHMENT_BASE64_MAX_CHARS
  ) + WRITE_MESSAGE_MARGIN_BYTES;

export interface EditNoteInput {
  id: string;
  /** Sustituciones puntuales sobre el cuerpo LEÍDO (`./edits.ts`). */
  edits: TextEdit[];
  /** La `revision` que devolvió `hebra_read_note` (`./revision.ts`). */
  expectedRevision: string;
  /** Idempotencia (`./operations.ts`): el mismo id con la misma petición no se repite. */
  operationId: string;
  /**
   * Configuración de privados de QUIEN pide la edición: la herramienta que la recibe o,
   * por `writer.sock`, la del lector (el escritor no la conoce ni la supone igual). Se
   * evalúa dentro del turno de la escritura. Obligatoria en el tipo (revisión del 28 sep
   * 2026): sin un valor por defecto, una llamada nueva que se olvide de pasarla no compila
   * en vez de escribir sin filtro. Quien de verdad no tenga privados pasa una
   * configuración vacía, explícita.
   */
  privacy: PrivacyConfig;
}

/** Resultado del guardado LOCAL de una edición (el estado de sync lo añade quien espera
 *  la ronda, `src/server/write-context.ts`). `replayed`: devuelto del registro de
 *  idempotencia, sin volver a escribir. */
export type EditNoteSaved =
  | {
      id: string;
      /** `merged` (D25, RT-4 de Hebra): nota de espacio que cambió por debajo; el motor
       *  combinó la edición con el texto actual en la MISMA nota, sin copia. Lo demás, como
       *  `saved`, leído del cuerpo guardado (que es la combinación). */
      outcome: 'saved' | 'merged';
      revision: string;
      /** Prueba de lo guardado (D11): tamaño del cuerpo guardado y una entrada por
       *  sustitución. Ausentes en restaurar una versión, en añadir un adjunto, en una
       *  entrada anterior a D11 del registro de idempotencia y en un reintento
       *  recuperado del estado `started` (`applied`). */
      totalChars?: number;
      applied?: AppliedEdit[];
      replayed?: true;
    }
  | { id: string; outcome: 'conflict_copy'; copyId: string; replayed?: true };

/**
 * Organización de notas (D2 ampliada, 28 sep 2026): mover una nota a una carpeta que ya
 * existe, favorita, archivar y desarchivar. Todo por id; la raíz es `ROOT_FOLDER_ID`
 * (`"root"`, la que lista `hebra_list_folders` con ruta vacía). Desde el 30 sep 2026
 * (ampliación de D2), también mandar una nota a la papelera (`trashNote`) y sacarla
 * (`restoreNote`): cada una se deshace con la otra, desde Hebra o desde el MCP. Sin
 * nada irreversible: ni purga ni vaciar la papelera.
 *
 * Crear y renombrar CARPETAS (D9, 3 oct 2026) no son acciones de nota: van por
 * `createFolderLocal`/`renameFolderLocal`. Mandar una carpeta a la papelera y sacarla (D29)
 * va por `./folder-trash.ts`; moverlas a secas y purgarlas siguen fuera del MCP.
 */
export type OrganizeAction =
  | { action: 'moveNote'; id: string; folderId: string }
  | { action: 'setFavorite'; id: string; favorite: boolean }
  | { action: 'setArchived'; id: string; archived: boolean }
  | { action: 'trashNote'; id: string }
  | { action: 'restoreNote'; id: string };

export type OrganizeActionName = OrganizeAction['action'];

/** Igual que `EditNoteInput.privacy`: la configuración de quien pide. */
export type OrganizeInput = OrganizeAction & { privacy: PrivacyConfig };

/** Lo que queda tras organizar una nota: carpeta efectiva, favorita, archivada y si está
 *  en la papelera. La ruta para enseñar la calcula la herramienta con SU filtro. */
export interface OrganizeSaved {
  id: string;
  folderId: string;
  favorite: boolean;
  archived: boolean;
  trashed: boolean;
}

/**
 * Ficheros sueltos (D10, 9 oct 2026): mandar uno a la papelera (`trashFile`) y sacarlo
 * (`restoreFile`), por id. Cada una se deshace con la otra, desde Hebra o desde el MCP, y
 * las dos son idempotentes por estado (sin `operationId`). Purgar no existe; reemplazar
 * (D15) y crear, renombrar, mover o duplicar (D17) llevan `operationId` y van por
 * `./file-writes.ts` y `./file-verbs.ts`. No son acciones de `OrganizeAction`, que es solo
 * de notas.
 */
export type OrganizeFileAction =
  | { action: 'trashFile'; id: string }
  | { action: 'restoreFile'; id: string };

export type OrganizeFileActionName = OrganizeFileAction['action'];

/** Igual que `EditNoteInput.privacy`: la configuración de quien pide. */
export type OrganizeFileInput = OrganizeFileAction & { privacy: PrivacyConfig };

/** Lo que queda tras mandar o sacar un fichero suelto. `folderId` es la carpeta donde
 *  está o quedaría según el filtro del turno (viva y visible, o la raíz), nunca la
 *  guardada. La ruta para enseñar la calcula la herramienta con SU filtro. */
export interface FileSaved {
  id: string;
  folderId: string;
  trashed: boolean;
}

/**
 * Traer al disco los bytes de un adjunto (adjuntos en solo lectura, ampliación de D2 del
 * 30 sep 2026). No devuelve los bytes: los lee quien pide, del almacén compartido, con
 * su propio filtro. Lo hace el escritor porque bajar un blob escribe (`blobPut` del
 * motor guarda los bytes y su fila): un lector se lo pide por `writer.sock`.
 */
export interface FetchAttachmentInput {
  /** La nota VISIBLE que lo adjunta. */
  noteId: string;
  /** SHA-256 en hexadecimal, uno de los `note_blob_refs` de esa nota. */
  sha256: string;
  /** Igual que `EditNoteInput.privacy`. */
  privacy: PrivacyConfig;
}

export interface RestoreVersionInput {
  id: string;
  /** Id de la versión (`hebra_list_versions`). Tiene que ser de ESTA nota. */
  versionId: number;
  /** Igual que en `EditNoteInput`: la `revision` que el agente leyó. */
  expectedRevision: string;
  /** Igual que en `EditNoteInput`: idempotencia, en el mismo registro. */
  operationId: string;
  /** Igual que `EditNoteInput.privacy`. */
  privacy: PrivacyConfig;
  /**
   * HS-5: una versión del historial del ESPACIO en el relé (`versionId` es entonces su `rev`),
   * ya leída y descifrada por la herramienta (`src/server/tools/space-versions.ts`). Sin él,
   * `versionId` es una versión local (`note_versions`). El cuerpo pasa por las mismas
   * comprobaciones que el de una local (bloqueado, etiquetas privadas) dentro del turno.
   */
  serverVersion?: { body: string };
}

/** Crear una carpeta (D9): dentro de `parentId` (`ROOT_FOLDER_ID` es la raíz). */
export interface CreateFolderInput {
  parentId: string;
  /** Sin recortar: el plan (`./folders.ts`) lo valida y lo recorta. */
  name: string;
  /** Igual que `EditNoteInput.privacy`. */
  privacy: PrivacyConfig;
}

/** Renombrar una carpeta (D9). */
export interface RenameFolderInput {
  id: string;
  name: string;
  /** Igual que `EditNoteInput.privacy`. */
  privacy: PrivacyConfig;
}

/** La carpeta creada (o la visible que ya estaba) o renombrada, y si se escribió algo.
 *  La ruta para enseñar la calcula la herramienta con SU filtro. */
export interface FolderSaved {
  id: string;
  changed: boolean;
}

/** Añadir un adjunto a una nota (D9). */
export interface AddAttachmentInput {
  id: string;
  /** Sin recortar: se valida con `validAttachmentName`. */
  name: string;
  bytes: Uint8Array;
  /** El que declara el agente: solo decide entre los tipos de texto (`detectAttachmentType`). */
  mimeType: string | null;
  /** Igual que en `EditNoteInput`: idempotencia, en el mismo registro. */
  operationId: string;
  /** Apartado (D11, ampliado el 11 oct 2026): la referencia va al final de ese apartado,
   *  subapartados incluidos, como `appendToNote`. Sin él, al final de la nota. */
  heading?: string;
  /** Aparición (1-based) entre los apartados con ese título; solo con `heading`. */
  headingOccurrence?: number;
  /** Igual que `EditNoteInput.privacy`. */
  privacy: PrivacyConfig;
}

/** Dónde quedó la referencia, con `heading`: su línea (1-based, en el cuerpo guardado) y
 *  el título del apartado, recortado. */
export interface AttachmentPlacement {
  line: number;
  heading: string;
}

/** El guardado de la nota (como el de una edición: `revision` o copia de conflicto, y
 *  `replayed`) y el adjunto añadido: su SHA-256 y la referencia que quedó en el cuerpo.
 *  `placed` solo con `heading` y un guardado nuevo (un reintento servido por el registro
 *  no lo trae, como el `appended` de un append a medias). */
export interface AddAttachmentSaved {
  note: EditNoteSaved;
  attachmentId: string;
  markdown: string;
  placed?: AttachmentPlacement;
}

/**
 * Resultado de una escritura que dice si de verdad escribió (`wrote`). Sin escritura (una
 * edición sin cambios, un reintento con el mismo `operationId`, una organización que ya
 * estaba en el estado pedido) no se pide ronda de sync ni se espera: no hay nada nuevo que
 * subir (`src/server/write-context.ts`).
 */
export interface LocalWrite<T> {
  result: T;
  wrote: boolean;
}

/** Los errores del motor de Hebra que la organización de notas puede dar. */
function organizeRejection(error: unknown): unknown {
  if (!(error instanceof LibraryError)) return error;
  if (error.code === 'note_not_found' || error.code === 'folder_not_found') {
    return writeRejected('not_found');
  }
  return error;
}

/** El error del motor que mandar o sacar un fichero suelto puede dar: el fichero dejó de
 *  existir (o es una lápida). `not_found`, como uno oculto. */
function organizeFileRejection(error: unknown): unknown {
  if (error instanceof LibraryError && error.code === 'file_not_found') {
    return writeRejected('not_found');
  }
  return error;
}

/** Vuelve a leer una nota en el mismo turno de escritura, para sacar la prueba del cuerpo GUARDADO. */
function readNoteRow(store: NoteWriteStore, id: string) {
  return store.noteRead(id);
}

function noteSaved(row: NoteRow): OrganizeSaved {
  return {
    id: row.id,
    folderId: row.effectiveFolderId,
    favorite: row.favorite,
    archived: row.archivedAt !== null,
    trashed: row.trashedAt !== null
  };
}

/** Prefijo de un cuerpo bloqueado (`LOCKED_MARK` de `sqlite-engine.ts`, Paridad Bear L
 *  §17). Una nota cuyo cuerpo empieza así no se edita, y una edición no puede producirlo. */
export const LOCKED_BODY_PREFIX = 'hebra-locked:';

function sha256Hex(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

function bytesSha256Hex(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

/** Los errores del motor de Hebra que crear o renombrar una carpeta pueden dar. Un
 *  `folder_name_taken` que se escape del plan (`./folders.ts` ya mira las hermanas)
 *  sería una carpeta que este filtro no ve: `folder_unavailable`, nunca el del motor.
 *  También lo usa la carpeta de un ID nuevo del JDex (`./jd-port.ts`, D18). */
export function folderRejection(error: unknown): unknown {
  if (!(error instanceof LibraryError)) return error;
  switch (error.code) {
    case 'folder_name_taken':
      return writeRejected('folder_unavailable');
    case 'folder_not_found':
      return writeRejected('not_found');
    case 'invalid_name':
    case 'root_folder_immutable':
      return writeRejected('invalid_input');
    default:
      return error;
  }
}

/** Cierres de bloque de código que se prueban, en este orden, cuando el cuerpo termina
 *  dentro de un bloque sin cerrar (``` o ~~~, de 3 a 5 marcas). */
const FENCE_CLOSERS = ['```', '~~~', '````', '~~~~', '`````', '~~~~~'] as const;

/**
 * El cuerpo con la referencia de un adjunto al final (`cuerpo + "\n\n" + markdown`, como
 * `appendToNote`) y sus derivados, comprobando con `deriveNote` (el mismo análisis que
 * guarda `note_blob_refs`) que la referencia CUENTA como adjunto. Si el cuerpo termina
 * dentro de un bloque de código sin cerrar, el texto añadido sería código y no adjunto:
 * se cierra el bloque antes (`\n` + la marca que lo cierre) y se vuelve a comprobar. Si
 * ninguna marca vale, `null`. (Si la nota ya referenciaba ese mismo blob en otro sitio,
 * cuenta igual: lo que importa es que el blob quede referenciado y suba.)
 */
function bodyReferencing(
  body: string,
  markdown: string,
  sha256: string,
  section?: HeadingInfo
): { body: string; derived: ReturnType<typeof deriveNote>; referenceStart: number } | null {
  for (const closer of ['', ...FENCE_CLOSERS]) {
    let candidate: string;
    let referenceStart: number;
    if (section && !closer) {
      // Al final del apartado (D11), con la regla de `appendToNote`.
      const insertion = insertIntoSection(body, section, markdown);
      candidate = insertion.body;
      referenceStart = insertion.end - markdown.length;
    } else {
      // Cerrar un bloque sin cerrar solo es seguro al final de la nota: a mitad, la marca
      // de cierre quedaría entre apartados y convertiría en Markdown vivo lo que seguía.
      if (section && closer && section.end !== body.length) return null;
      candidate = closer
        ? `${body}\n${closer}${APPEND_SEPARATOR}${markdown}`
        : `${body}${APPEND_SEPARATOR}${markdown}`;
      referenceStart = candidate.length - markdown.length;
    }
    const derived = deriveNote(candidate);
    if (!(derived.blobRefs ?? []).includes(sha256)) continue;
    // Con apartado, la referencia NUEVA es la que tiene que contar: si la nota ya citaba
    // ese blob en otro sitio, el hash en `blobRefs` no lo prueba. Se cambia la nueva por
    // una de otro blob y se mira si esa cuenta.
    if (section) {
      const probe = '0'.repeat(64);
      const probed =
        candidate.slice(0, referenceStart) +
        attachmentMarkdown(probe, 'x') +
        candidate.slice(referenceStart + markdown.length);
      if (!(deriveNote(probed).blobRefs ?? []).includes(probe)) continue;
    }
    return { body: candidate, derived, referenceStart };
  }
  return null;
}

/** Igual que `editFingerprint` (comparten registro): la operación va en la huella, así
 *  que un `operationId` de una edición no vale para añadir un adjunto. Los bytes, por su
 *  SHA-256. */
function addAttachmentFingerprint(
  input: AddAttachmentInput,
  sha256: string,
  name: string,
  mimeType: string
): string {
  // El apartado solo entra en la huella si viene: un registro anterior a esta ampliación
  // (24 h) sigue valiendo para el reintento sin `heading`.
  return sha256Hex(
    JSON.stringify([
      'addAttachment',
      input.id,
      sha256,
      name,
      mimeType,
      ...(input.heading === undefined ? [] : [input.heading, input.headingOccurrence ?? null])
    ])
  );
}

/** Huella de la petición: el mismo `operationId` con otra petición es un error. */
function editFingerprint(input: EditNoteInput): string {
  return sha256Hex(
    JSON.stringify([
      'editNote',
      input.id,
      input.expectedRevision,
      input.edits.map((edit) => [edit.find, edit.replace])
    ])
  );
}

/** Igual que `editFingerprint` (comparten registro): un `operationId` de una edición o de
 *  un adjunto no vale para añadir texto. El apartado va en la huella: el mismo texto en
 *  otro apartado es otra petición. */
function appendFingerprint(input: AppendToNoteInput): string {
  return sha256Hex(
    JSON.stringify([
      'appendToNote',
      input.id,
      input.text,
      input.heading ?? null,
      input.headingOccurrence ?? null
    ])
  );
}

/** Igual que `appendFingerprint` (mismo registro): la carpeta va en la huella, porque el
 *  mismo cuerpo en otra carpeta es otra petición. */
function createFingerprint(input: CreateNoteInput): string {
  return sha256Hex(JSON.stringify(['createNote', input.body, input.folderId ?? ROOT_FOLDER_ID]));
}

/** La operación idempotente de una creación: el `operationId` y la huella de su petición. */
interface CreateClaim {
  operationId: string;
  fingerprint: string;
}

/** Cómo sigue una creación con registro previo (MCP-01): devolver la nota ya creada, o
 *  guardar en la que quedó vacía. Sin registro aprovechable (`null`), se crea de nuevo. */
type CreateResume = { kind: 'replay'; result: CreateNoteResult } | { kind: 'fill'; note: NoteRow };

/**
 * Lo que `createNote` hace con el registro de su `operationId`. `done`: devuelve la nota creada.
 * `started` (el proceso murió después de `noteCreate`): si la nota tiene cuerpo es la creada,
 * aunque cambiara desde entonces (se cierra el registro y se devuelve); si sigue vacía, se
 * guarda en ella en vez de crear otra, como los adjuntos. Una nota que ya no se ve es
 * `not_found`, y una de la papelera `note_not_found`, como en `appendToNote`: nunca se devuelve
 * el id de algo que el agente no puede ver. El corte entre `noteCreate` y `begin` no deja
 * registro: el reintento crea otra nota y la vacía queda huérfana (límite conocido, SPEC.md).
 */
async function resumeCreate(
  store: NoteWriteStore,
  input: CreateNoteInput,
  claim: CreateClaim,
  now: number
): Promise<CreateResume | null> {
  const filter = privacyInTurnFor(store, input.privacy, []);
  const previous = priorOperation(
    store.operations,
    claim.operationId,
    claim.fingerprint,
    now,
    hiddenOperationTarget(store, filter, input.privacy)
  );
  if (!previous) return null;
  const note = await store.noteRead(previous.noteId);
  if (!note || note.trashedAt !== null) throw new LibraryError('note_not_found');
  // También para rellenar: no se escribe en una nota que ya está oculta.
  if (privacyInTurnFor(store, input.privacy, [note.id]).isHiddenNote(note.id)) {
    throw writeRejected('not_found');
  }
  if (previous.state === 'started' && note.body === '') return { kind: 'fill', note };
  const created = { id: note.id, title: note.title, folderId: note.folderId };
  if (previous.state === 'started') store.operations.finish(claim.operationId, created);
  return { kind: 'replay', result: { ...created, replayed: true } };
}

/** Las comprobaciones de una creación, dentro del turno; la carpeta y lo derivado del cuerpo. */
function checkCreateInput(store: NoteWriteStore, input: CreateNoteInput) {
  // Antes de `noteCreate`, que confirma su propia transacción: si `noteSave` fallara
  // después (`invalid_locked_body`), quedaría una nota vacía huérfana; y con una
  // cabecera v1 válida, una nota «bloqueada» con lo que el agente escribió. El MCP
  // nunca crea notas bloqueadas.
  if (input.body.startsWith(LOCKED_BODY_PREFIX)) throw writeRejected('invalid_input');
  requireNoteBodyFits(input.body);
  // Solo carpetas y configuración: no juzga ninguna nota (A8).
  const filter = privacyInTurnFor(store, input.privacy, []);
  const folderId = input.folderId ?? ROOT_FOLDER_ID;
  if (!filter.folderExists(folderId) || filter.isFolderHidden(folderId)) throw writeRejected('not_found');
  const derived = deriveNote(input.body);
  if (filter.hidesAnyTag((derived.tags ?? []).map(({ tag }) => tag))) throw writeRejected('not_found');
  return { folderId, derived };
}

/** Un turno de `createNote`: reanuda, o crea la nota y guarda su cuerpo. */
async function createInTurn(
  store: NoteWriteStore,
  input: CreateNoteInput,
  claim: CreateClaim | null
): Promise<CreateNoteResult> {
  const now = Date.now();
  const resumed = claim ? await resumeCreate(store, input, claim, now) : null;
  if (resumed?.kind === 'replay') return resumed.result;
  const { folderId, derived } = checkCreateInput(store, input);
  const note = resumed?.note ?? (await store.noteCreate(folderId));
  if (claim) {
    store.operations.begin({
      operationId: claim.operationId,
      fingerprint: claim.fingerprint,
      noteId: note.id,
      targetBodySha256: sha256Hex(input.body),
      now
    });
  }
  const saved = await store.noteSave(saveInputFor(note, input.body, note, derived));
  // Recién creada, nadie más la conoce: `redirected` aquí sería un fallo del motor,
  // no un conflicto. Se devuelve igual el id donde quedó el texto.
  const id = saved.outcome === 'redirected' ? saved.redirectedTo : note.id;
  const row = await store.noteRead(id);
  const created = { id, title: row?.title ?? '', folderId: row?.folderId ?? note.folderId };
  if (claim) store.operations.finish(claim.operationId, created);
  return created;
}

/**
 * Primer paso de toda escritura con `operationId` (`editNote`, `restoreVersion`,
 * `addAttachment` y, desde el 10 oct 2026, `appendToNote`), dentro del turno: purga lo
 * caducado y busca el registro. El mismo `operationId` con otra huella es
 * `operation_id_reused`, antes de mirar la nota. Lo que haya que hacer con un registro
 * `done` o `started` lo decide cada escritura (la prueba de lo guardado es distinta).
 * Desde D15 también lo usa el reemplazo de ficheros sueltos (`./file-writes.ts`).
 */
export function priorOperation(
  log: OperationStore,
  operationId: string,
  fingerprint: string,
  now: number,
  isHiddenTarget: (id: string) => boolean = () => false
): OperationRecord | null {
  log.purgeExpired(now);
  const previous = log.lookup(operationId);
  if (previous && previous.fingerprint !== fingerprint) {
    // Un registro de algo que ya no se ve se trata como si no existiera (C12 de la revisión
    // de Codex, 11 oct 2026): `operation_id_reused` delataba que ese `operationId` escribió
    // en una nota (o fichero) hoy oculta. La escritura nueva sigue como con un `operationId`
    // nunca usado y, al empezar, su registro SUSTITUYE al viejo (`begin` es INSERT OR
    // REPLACE): un reintento de la operación vieja ya no se reconoce. Con la nota oculta da
    // igual (responde `not_found`); si volviera a verse antes de caducar el registro (24 h),
    // ese reintento escribiría otra vez. Con la misma huella, el registro es de la misma
    // nota que se pide, y esa decide sola (oculta, `not_found`).
    if (isHiddenTarget(previous.noteId)) return null;
    throw operationReused(previous.noteId);
  }
  return previous;
}

/**
 * Para `priorOperation`: ¿es `id` una nota (viva o de la papelera), un fichero suelto o, desde
 * D19, una carpeta que con la configuración de quien pide NO se ve? Los planes comparten el registro: se juzgan
 * por TODAS sus notas y por la configuración con que fueron simulados. Un destino ya
 * purgado se trata como oculto para no revelar que antes existió.
 *
 * De `filter` solo se usan las carpetas y la configuración: las notas que juzga (el destino,
 * las que enlazan los ficheros, las bloqueadas, las de un plan) las lee aquí, en el mismo
 * turno y solo cuando se llama, con `privacyInTurnFor` (pieza A8 del plan de memoria: antes
 * miraba la biblioteca entera con `notesVisibilityIndex()`). Así `filter` puede ser uno
 * hecho solo con las notas de quien llama.
 */
export function hiddenOperationTarget(
  store: NoteWriteStore,
  filter: PrivacyFilter,
  privacy: PrivacyConfig
): (id: string) => boolean {
  return (id) => {
    const live = privacyInTurnFor(store, privacy, [id]);
    if (live.visibleMeta(id)) return false;
    const trash = store.trashIndex();
    if (trash.notes.some((note) => note.id === id)) {
      return !TrashFilter.fromSnapshot(live, trash, privacy).isVisible(id);
    }
    if (store.notesVisibilityIndexFor([id]).length > 0) return true;
    const files = store.filesIndex();
    if (files.files.some((file) => file.id === id)) {
      return !looseFilesFilterInTurn(store, privacy, files).files.isVisible(id);
    }
    // Una carpeta (la pieza de un `hebra_jd_move` de carpeta, D19), con el filtro.
    if (filter.folderExists(id)) return filter.isFolderHidden(id);
    const plan = store.replacePlans.plan(id);
    if (plan) {
      const notes = store.replacePlans.notes(id);
      const planFilter = privacyInTurnFor(store, privacy, notes.map((note) => note.noteId));
      return plan.libraryId !== store.libraryId() || plan.privacySha256 !== privacyFingerprint(privacy) ||
        plan.state === 'expired' || notes.length === 0 || notes.some((note) => !planFilter.visibleMeta(note.noteId));
    }
    return true;
  };
}

/** Igual que `editFingerprint`: comparten registro, así que la operación va en la huella
 *  y un `operationId` de una edición no vale para restaurar (`operation_id_reused`). */
function restoreVersionFingerprint(input: RestoreVersionInput): string {
  // HS-5: una versión del relé lleva su cuerpo en la huella; la de una local no cambia.
  return sha256Hex(
    JSON.stringify(
      input.serverVersion
        ? ['restoreVersion', input.id, input.expectedRevision, 'server', input.versionId, sha256Hex(input.serverVersion.body)]
        : ['restoreVersion', input.id, input.expectedRevision, input.versionId]
    )
  );
}

/** Un `AppendToNoteResult` del registro: la misma forma mínima que una edición (`id` y
 *  `revision` o `copyId`); la prueba de lo guardado viaja tal cual se anotó. */
function isAppendResult(value: unknown): value is AppendToNoteResult {
  return isEditNoteSaved(value);
}

function isEditNoteSaved(value: unknown): value is EditNoteSaved {
  if (typeof value !== 'object' || value === null) return false;
  const record = value as Record<string, unknown>;
  if (typeof record.id !== 'string') return false;
  if (record.outcome === 'saved' || record.outcome === 'merged') return typeof record.revision === 'string';
  return record.outcome === 'conflict_copy' && typeof record.copyId === 'string';
}

/**
 * El filtro de privados sobre el almacén TAL COMO ESTÁ en este turno de la cola (ni el
 * sync ni otra escritura pueden cambiarlo hasta que el turno acabe). Cerrado ante la
 * duda: una configuración que no se puede aplicar rechaza sin escribir.
 */
export function privacyInTurn(store: NoteWriteStore, config: PrivacyConfig): PrivacyFilter {
  const filter = PrivacyFilter.fromSnapshot(store.foldersList(), store.notesVisibilityIndex(), config);
  if (filter.unresolved) throw writeRejected('privacy_config_unresolved');
  return filter;
}

/**
 * `privacyInTurn` con SOLO las notas de `ids` (pieza A8 del plan de memoria, 6 nov 2026).
 * `privacyInTurn` lee la visibilidad de todas las notas vivas en cada escritura: a 30 000
 * notas, unos 60 MiB de basura y 0,2-0,3 s por llamada, aunque la escritura toque una nota
 * (y `replace_in_notes` lo repetía dos veces por nota del plan). Las carpetas y la
 * configuración se leen igual, así que `unresolved`, `isFolderHidden`, `hidesAnyTag`,
 * `folderPath`… dan lo mismo; y cada nota de `ids` se juzga con su fila, igual que con la
 * biblioteca entera (la subida por las lápidas va en la propia fila).
 *
 * FALLA CERRANDO: una nota que no está en `ids` es desconocida para este filtro, y
 * desconocida es OCULTA (`isHiddenNote`, `visibleMeta`). Por eso quien lo usa tiene que pasar
 * TODAS las notas que va a juzgar, y nunca puede dárselo a quien recorre la biblioteca:
 * - `visibleNotes()` devolvería solo las de `ids` (el JDex ya no recorre: `hasHidden` lee las
 *   candidatas de sus carpetas y juzga solo esas, pieza A9a);
 * - `FileFilter` pregunta `hasHiddenLockedNote()`, que recorre las bloqueadas: con él, `ids`
 *   tiene que llevar `looseFilesNoteIds` (las que enlazan ficheros y TODAS las bloqueadas),
 *   el mismo criterio que la puerta final (`privacyRecheck` de `./node-port.ts`).
 * `TrashFilter` solo le pregunta la configuración (`hidesAnyTag`, `hasPrivateTags`).
 */
export function privacyInTurnFor(
  store: NoteWriteStore,
  config: PrivacyConfig,
  ids: Iterable<string>
): PrivacyFilter {
  // Sin ids, `noteVisibilityRowsFor` ya vuelve sin consultar nada.
  const rows = store.notesVisibilityIndexFor([...new Set(ids)]);
  const filter = PrivacyFilter.fromSnapshot(store.foldersList(), rows, config);
  if (filter.unresolved) throw writeRejected('privacy_config_unresolved');
  return filter;
}

/**
 * Las notas vivas que `FileFilter` juzga con el filtro de privados, para `privacyInTurnFor`:
 * las que enlazan algún fichero suelto de `files` (regla (b) de D10, `isHiddenReference`) y
 * todas las bloqueadas (`hasHiddenLockedNote`, la variante de A1). Quien además juzga otras
 * referencias (las que enlazan unos bytes o un nombre, `notesLinkingBlob`,
 * `notesLinkingFileName`) añade sus `noteId`.
 */
export function looseFilesNoteIds(store: NoteWriteStore, files: FilesIndex): string[] {
  return [...files.refs.map((ref) => ref.noteId), ...store.lockedLiveNoteIds()];
}

/**
 * El filtro de los ficheros sueltos del turno sobre `index`, con un filtro de privados de
 * SOLO las notas que juzga (`looseFilesNoteIds` y `extraNoteIds`, A8). `extraNoteIds`: las
 * notas de las referencias que quien llama va a pasar a `isHiddenReference` o `wouldHide`
 * (las de `notesLinkingBlob`, `notesLinkingFileName`); una que falte contaría como oculta.
 * Devuelve también el filtro de privados, para las carpetas.
 */
export function looseFilesFilterInTurn(
  store: NoteWriteStore,
  privacy: PrivacyConfig,
  index: FilesIndex,
  extraNoteIds: Iterable<string> = []
): { live: PrivacyFilter; files: FileFilter } {
  const live = privacyInTurnFor(store, privacy, [...looseFilesNoteIds(store, index), ...extraNoteIds]);
  return { live, files: FileFilter.fromSnapshot(live, index, privacy) };
}

/**
 * `NoteSaveInput` completo para `body`: TODOS los derivados de `deriveNote` y la base.
 * Se pasan todos, no una lista a mano: el almacén de Hebra reemplaza cada conjunto
 * derivado en cada guardado (`replaceNoteTasks` borra e inserta `tasks ?? []`), así que
 * uno que falte aquí vacía su índice (bug medido el 28 sep 2026 con `tasks`,
 * `hasOpenTasks` y `titleSort`; `test/store/writes-derived.node.test.ts`). `locked` viaja
 * también, aunque `noteSave` lo recalcula del cuerpo y no se fía de él.
 *
 * `base`: la versión sobre la que se escribe. Por defecto, la de `note` (lo recién
 * leído); `editNote` pasa la de la revisión que trae el agente. `base.baseBody` es el texto
 * de esa versión (D25): quien lo tiene lo pasa para que, en una nota de espacio, el motor
 * combine en vez de crear una copia si la nota cambió por debajo.
 *
 * `derived`: lo que ya devolvió `deriveNote(body)`, si quien llama lo analizó antes (para
 * mirar sus etiquetas) y no quiere pagar el análisis dos veces. Tiene que ser el resultado
 * COMPLETO de `deriveNote` sobre ESTE `body`, no una selección de campos.
 */
export function saveInputFor(
  note: NoteRow,
  body: string,
  base: { localSeq: number; bodySha256: string; baseBody?: string | null } = note,
  derived: ReturnType<typeof deriveNote> = deriveNote(body)
): NoteSaveInput {
  return {
    ...derived,
    id: note.id,
    body,
    expectedLocalSeq: base.localSeq,
    baseBodySha256: base.bodySha256,
    // D25 (RT-4 de Hebra, §27.3 punto 5): el TEXTO que leyó quien escribe, al lado de su
    // SHA. Solo cuenta en una nota de espacio (en la personal el motor lo ignora). Sin él,
    // el guardado es el de siempre.
    ...(base.baseBody !== undefined ? { baseBody: base.baseBody } : {})
  };
}

export interface NoteWriterOptions {
  /** Tras cada escritura confirmada. Un fallo aquí no deshace ni oculta la escritura. */
  onWritten?: () => void;
}

export class NoteWriter {
  constructor(
    private readonly target: NoteWriteTarget,
    private readonly options: NoteWriterOptions = {}
  ) {}

  private written(): void {
    try {
      this.options.onWritten?.();
    } catch {
      // La escritura ya está en disco; la ronda periódica la subirá.
    }
  }

  /**
   * Crea una nota. Dentro del turno, con la configuración de privados de quien pide: la
   * carpeta tiene que existir y ser visible, y el cuerpo no puede llevar una etiqueta
   * privada (decisión 4 de David, 28 sep 2026: el MCP no le pone una etiqueta privada a
   * ninguna nota). Si no, `not_found` sin crear nada.
   *
   * Con `operationId` (MCP-01, 20 dic 2026), el mismo registro que `appendToNote`: el mismo
   * id con otra petición, `operation_id_reused`; con la misma, si ya se creó se devuelve esa
   * nota con `replayed` sin crear otra ni pedir ronda (`resumeCreate`). El registro se abre tras
   * `noteCreate` (necesita el id de la nota) y antes de `noteSave`.
   */
  async createNote(input: CreateNoteInput): Promise<CreateNoteResult> {
    const claim: CreateClaim | null =
      input.operationId === undefined
        ? null
        : { operationId: input.operationId, fingerprint: createFingerprint(input) };
    const result = await this.target.writeExclusive((store) => createInTurn(store, input, claim));
    // Un reintento servido por el registro no creó nada: ni ronda que pedir.
    if (result.replayed !== true) this.written();
    return result;
  }

  /**
   * Añade `text` al final de la nota `id`. `note_not_found` (`LibraryError` de Hebra) si
   * no existe o está en la papelera: las herramientas nunca devuelven notas de la
   * papelera (SPEC.md §5), así que tampoco se escribe en ellas. Dentro del turno, con la
   * configuración de privados de quien pide: una nota oculta, o un texto que la dejaría
   * con una etiqueta privada (decisión 4), es `not_found` sin escribir; una nota
   * bloqueada, `note_locked`.
   *
   * Con `operationId` (10 oct 2026, ampliación de D2 y D11 decidida por delegación de
   * David), la idempotencia de `editNote` en el mismo registro y el mismo turno: el mismo
   * id con otra petición, `operation_id_reused`; ya terminado, se devuelve lo anotado
   * (prueba de lo guardado incluida) con `replayed` y sin volver a escribir ni pedir
   * ronda; a medias (`started`), si el cuerpo actual es el que se iba a guardar, se dio
   * por guardado: se cierra el registro y responde `replayed` con `revision` y
   * `totalChars` del cuerpo actual, sin `appended` (no consta dónde quedó el texto). Si
   * el cuerpo ya no es ese (murió antes de guardar, o algo cambió la nota entre la muerte
   * y el reintento), se añade.
   */
  async appendToNote(input: AppendToNoteInput): Promise<AppendToNoteResult> {
    const { operationId } = input;
    const fingerprint = operationId === undefined ? null : appendFingerprint(input);
    const { result, wrote } = await this.target.writeExclusive(async (store) => {
      const now = Date.now();
      const log = store.operations;
      const filter = privacyInTurnFor(store, input.privacy, [input.id]);
      const previous =
        operationId === undefined || fingerprint === null
          ? null
          : priorOperation(log, operationId, fingerprint, now, hiddenOperationTarget(store, filter, input.privacy));
      const note = await store.noteRead(input.id);
      if (!note || note.trashedAt !== null) throw new LibraryError('note_not_found');
      if (filter.isHiddenNote(note.id)) throw writeRejected('not_found');
      const revisionOf = (row: { localSeq: number; bodySha256: string }): string =>
        encodeRevision({
          libraryId: store.libraryId(),
          noteId: input.id,
          localSeq: row.localSeq,
          bodySha256: row.bodySha256
        });
      if (previous?.state === 'done' && isAppendResult(previous.result)) {
        return { result: { ...previous.result, replayed: true as const }, wrote: false };
      }
      if (previous?.state === 'started' && note.bodySha256 === previous.targetBodySha256) {
        const saved: AppendToNoteResult = {
          id: input.id,
          outcome: 'saved',
          revision: revisionOf(note),
          totalChars: note.body.length
        };
        log.finish(previous.operationId, saved);
        return { result: { ...saved, replayed: true as const }, wrote: false };
      }
      if (note.body.startsWith(LOCKED_BODY_PREFIX)) throw writeRejected('note_locked');
      let insertion: Insertion;
      let sectionTitle: string | undefined;
      if (input.heading === undefined) {
        insertion = insertAtEnd(note.body, input.text, APPEND_SEPARATOR);
      } else {
        // El apartado se resuelve AQUÍ, sobre el cuerpo de este turno: el que leyó el
        // agente pudo cambiar, y un apartado que ya no está no se adivina (D11).
        const picked = selectSection(
          parseHeadings(note.body),
          input.heading,
          input.headingOccurrence
        );
        if (!picked.ok) {
          throw headingRejected(picked.code, picked.code === 'ambiguous_heading' ? picked.candidates : undefined);
        }
        sectionTitle = picked.section.heading;
        insertion = insertIntoSection(note.body, picked.section, input.text);
      }
      requireNoteBodyFits(insertion.body);
      const saveInput = saveInputFor(note, insertion.body, {
        localSeq: note.localSeq,
        bodySha256: note.bodySha256,
        baseBody: note.body
      });
      if (filter.hidesAnyTag((saveInput.tags ?? []).map(({ tag }) => tag))) {
        throw writeRejected('not_found');
      }
      if (operationId !== undefined && fingerprint !== null) {
        log.begin({
          operationId,
          fingerprint,
          noteId: input.id,
          targetBodySha256: sha256Hex(insertion.body),
          now
        });
      }
      const saved = await store.noteSave(saveInput);
      let outcome: AppendToNoteResult;
      if (saved.outcome === 'redirected') {
        outcome = { id: input.id, outcome: 'conflict_copy', copyId: saved.redirectedTo };
      } else {
        // La prueba sale del cuerpo GUARDADO (se vuelve a leer en este mismo turno), no de
        // la entrada: si el almacén cambiara algo, se vería aquí.
        const row = await readNoteRow(store, input.id);
        const savedBody = row?.body ?? insertion.body;
        // Con `merged` (D25) el cuerpo guardado es la combinación: el texto insertado se
        // busca en él por su posición calculada sobre el cuerpo leído, que ya no vale, así
        // que la prueba (`tail`, `line`) se toma de donde esté el texto añadido.
        const at = saved.outcome === 'merged' ? Math.max(0, savedBody.lastIndexOf(input.text)) : insertion.start;
        const end = saved.outcome === 'merged' ? at + (insertion.end - insertion.start) : insertion.end;
        const appended: AppendedProof = {
          chars: input.text.length,
          tail: proofTail(savedBody.slice(at, end)),
          line: lineAt(savedBody, at)
        };
        if (sectionTitle !== undefined) appended.heading = capHeading(sectionTitle);
        outcome = {
          id: input.id,
          outcome: saved.outcome,
          revision: revisionOf(saved),
          totalChars: savedBody.length,
          appended
        };
      }
      if (operationId !== undefined) log.finish(operationId, outcome);
      return { result: outcome, wrote: true };
    });
    // Un reintento servido por el registro no escribió nada: ni ronda que pedir.
    if (wrote) this.written();
    return result;
  }

  /**
   * Sustituciones puntuales sobre la versión que el agente leyó (D2 ampliada, 28 sep
   * 2026). Todo en UN turno de la cola del almacén, así que ni una ronda de sync ni otra
   * escritura se cuelan entre la comprobación y el guardado:
   * 1. Registro de idempotencia: el mismo `operationId` ya terminado devuelve lo que
   *    devolvió (`replayed`); con otra petición, `operation_id_reused`; a medias
   *    (`started`), el SHA-256 del cuerpo dice si llegó a guardarse.
   * 2. Filtro de privados del que pide, sobre el almacén de ESTE turno: una nota oculta,
   *    en la papelera o inexistente es `not_found`, las tres igual.
   * 3. Nota bloqueada: `note_locked`.
   * 4. Revisión: tiene que ser de esta nota (si no, `invalid_input`) y de esta biblioteca
   *    con el MISMO cuerpo que hay ahora (si no, `revision_conflict`). La base del guardado
   *    es la de la revisión, no la de la nota actual.
   * 5. Sustituciones (`applyEdits`): cualquier fallo rechaza sin escribir.
   * 6. Resultado: si dejaría la nota con una etiqueta privada, `not_found` sin escribir
   *    (decisión 4 de David).
   * 7. `begin` → `noteSave` → `finish` (`./operations.ts`).
   * Un conflicto con otro dispositivo llega DESPUÉS, en la ronda: lo resuelve el motor
   * con una copia visible, y quien espera la ronda lo anota con `recordEditConflict`.
   */
  async editNote(input: EditNoteInput): Promise<EditNoteSaved> {
    return (await this.editNoteLocal(input)).result;
  }

  /** `editNote` diciendo si escribió (`LocalWrite`): lo usa `WriteContext` para no
   *  esperar una ronda cuando no hubo nada que subir. */
  async editNoteLocal(input: EditNoteInput): Promise<LocalWrite<EditNoteSaved>> {
    const { result, wrote } = await this.target.writeExclusive(async (store) => {
      const now = Date.now();
      const log = store.operations;
      const fingerprint = editFingerprint(input);
      const filter = privacyInTurnFor(store, input.privacy, [input.id]);
      const previous = priorOperation(
        log,
        input.operationId,
        fingerprint,
        now,
        hiddenOperationTarget(store, filter, input.privacy)
      );
      const note = await store.noteRead(input.id);
      if (!note || note.trashedAt !== null || filter.isHiddenNote(note.id)) {
        throw writeRejected('not_found');
      }
      const libraryId = store.libraryId();
      const revisionOf = (row: { localSeq: number; bodySha256: string }): string =>
        encodeRevision({
          libraryId,
          noteId: input.id,
          localSeq: row.localSeq,
          bodySha256: row.bodySha256
        });

      if (previous?.state === 'done' && isEditNoteSaved(previous.result)) {
        return { result: { ...previous.result, replayed: true as const }, wrote: false };
      }
      if (previous?.state === 'started' && note.bodySha256 === previous.targetBodySha256) {
        // Murió entre el guardado y `finish`: se guardó. Se completa el registro. Sin
        // `applied`: no se sabe dónde quedó cada sustitución (D11).
        const saved: EditNoteSaved = {
          id: input.id,
          outcome: 'saved',
          revision: revisionOf(note),
          totalChars: note.body.length
        };
        log.finish(input.operationId, saved);
        return { result: { ...saved, replayed: true as const }, wrote: false };
      }

      if (note.body.startsWith(LOCKED_BODY_PREFIX)) throw writeRejected('note_locked');
      const revision = decodeRevision(input.expectedRevision);
      if (!revision || revision.noteId !== input.id) throw writeRejected('invalid_input');
      if (revision.libraryId !== libraryId || revision.bodySha256 !== note.bodySha256) {
        throw writeRejected('revision_conflict');
      }
      const applied = applyEdits(note.body, input.edits);
      if (!applied.ok) throw writeRejected(applied.code, applied.editIndex);
      // Las tareas que estas sustituciones marcan o desmarcan se colocan en su lista como
      // en el editor de Hebra, en este mismo guardado (David, 4 oct 2026).
      const body = reorderToggledTasks(note.body, applied.body);
      if (body.startsWith(LOCKED_BODY_PREFIX)) throw writeRejected('invalid_input');
      // Una nota que ya pasaba del tope se puede recortar; lo que no se deja es crecer por encima.
      if (jsonTextBytes(body) > jsonTextBytes(note.body)) requireNoteBodyFits(body);
      if (body === note.body) {
        // Nada que guardar: ni sube `local_seq` ni hay ronda que pedir.
        const unchanged: EditNoteSaved = {
          id: input.id,
          outcome: 'saved',
          revision: revisionOf(note),
          totalChars: note.body.length,
          applied: editProof(input.edits, applied.placed, applied.body, note.body)
        };
        return { result: unchanged, wrote: false };
      }

      // `revision.bodySha256` ya se comprobó igual al cuerpo de este turno: el texto que
      // leyó el agente es `note.body` (D25: se pasa como `baseBody`).
      const saveInput = saveInputFor(note, body, { ...revision, baseBody: note.body });
      if (filter.hidesAnyTag((saveInput.tags ?? []).map(({ tag }) => tag))) {
        throw writeRejected('not_found');
      }
      const { operationId } = input;
      log.begin({
        operationId,
        fingerprint,
        noteId: input.id,
        targetBodySha256: sha256Hex(body),
        now
      });
      const saved = await store.noteSave(saveInput);
      let outcome: EditNoteSaved;
      if (saved.outcome === 'saved' || saved.outcome === 'merged') {
        // La prueba sale del cuerpo GUARDADO (se vuelve a leer en este turno), no de las
        // sustituciones pedidas (D11). Con `merged` (D25) es la combinación con lo que
        // cambió por debajo, y `editProof` ya sabe ubicar un `replace` que se desplazó.
        const row = await readNoteRow(store, input.id);
        const savedBody = row?.body ?? body;
        outcome = {
          id: input.id,
          outcome: saved.outcome,
          revision: revisionOf(saved),
          totalChars: savedBody.length,
          applied: editProof(input.edits, applied.placed, applied.body, savedBody)
        };
      } else {
        outcome = { id: input.id, outcome: 'conflict_copy', copyId: saved.redirectedTo };
      }
      log.finish(input.operationId, outcome);
      return { result: outcome, wrote: true };
    });
    if (wrote) this.written();
    return { result, wrote };
  }

  /**
   * Restaurar una «versión anterior» (ampliación de D2, 30 sep 2026): una edición NUEVA
   * que deja el cuerpo de la versión, como «Restaurar» en Hebra (`restoreVersion` de
   * `LibraryEditor.svelte`: instantánea YA del cuerpo actual y guardado normal). Mismo
   * turno y mismos pasos que `editNote`, con la versión en lugar de las sustituciones:
   * 1. Idempotencia, en el mismo registro (huella propia, `restoreVersionFingerprint`).
   * 2. Nota visible para quien pide (oculta, en la papelera o inexistente: `not_found`).
   * 3. Nota bloqueada: `note_locked`.
   * 4. Revisión: igual que `editNote` (`invalid_input` / `revision_conflict`).
   * 5. La versión tiene que existir y ser de ESTA nota; si su cuerpo lleva una etiqueta
   *    privada (o descendiente), tampoco vale: `not_found` en los tres casos, igual que
   *    una versión que no existe (regla 4 de D2: nunca llevar una nota a una etiqueta
   *    privada por ninguna vía, y sin delatar que la versión era privada).
   * 6. Instantánea forzada del cuerpo actual (`noteVersionSnapshot`), para que lo que
   *    había se pueda recuperar, y `noteSave` con la base de la revisión: si otro
   *    dispositivo la cambió a la vez, copia de conflicto visible, como `editNote`.
   */
  async restoreVersion(input: RestoreVersionInput): Promise<EditNoteSaved> {
    return (await this.restoreVersionLocal(input)).result;
  }

  /** `restoreVersion` diciendo si escribió (`LocalWrite`), como `editNoteLocal`. */
  async restoreVersionLocal(input: RestoreVersionInput): Promise<LocalWrite<EditNoteSaved>> {
    const { result, wrote } = await this.target.writeExclusive(async (store) => {
      const now = Date.now();
      const log = store.operations;
      const fingerprint = restoreVersionFingerprint(input);
      const filter = privacyInTurnFor(store, input.privacy, [input.id]);
      const previous = priorOperation(
        log,
        input.operationId,
        fingerprint,
        now,
        hiddenOperationTarget(store, filter, input.privacy)
      );
      const note = await store.noteRead(input.id);
      if (!note || note.trashedAt !== null || filter.isHiddenNote(note.id)) {
        throw writeRejected('not_found');
      }
      const libraryId = store.libraryId();
      const revisionOf = (row: { localSeq: number; bodySha256: string }): string =>
        encodeRevision({
          libraryId,
          noteId: input.id,
          localSeq: row.localSeq,
          bodySha256: row.bodySha256
        });

      if (previous?.state === 'done' && isEditNoteSaved(previous.result)) {
        return { result: { ...previous.result, replayed: true as const }, wrote: false };
      }
      if (previous?.state === 'started' && note.bodySha256 === previous.targetBodySha256) {
        const saved: EditNoteSaved = { id: input.id, outcome: 'saved', revision: revisionOf(note) };
        log.finish(input.operationId, saved);
        return { result: { ...saved, replayed: true as const }, wrote: false };
      }

      if (note.body.startsWith(LOCKED_BODY_PREFIX)) throw writeRejected('note_locked');
      const revision = decodeRevision(input.expectedRevision);
      if (!revision || revision.noteId !== input.id) throw writeRejected('invalid_input');
      if (revision.libraryId !== libraryId || revision.bodySha256 !== note.bodySha256) {
        throw writeRejected('revision_conflict');
      }
      const version = input.serverVersion
        ? { noteId: input.id, body: input.serverVersion.body }
        : store.noteVersionRead(input.versionId);
      if (!version || version.noteId !== input.id) throw writeRejected('not_found');
      if (version.body.startsWith(LOCKED_BODY_PREFIX)) throw writeRejected('invalid_input');
      const saveInput = saveInputFor(note, version.body, { ...revision, baseBody: note.body });
      if (filter.hidesAnyTag((saveInput.tags ?? []).map(({ tag }) => tag))) {
        throw writeRejected('not_found');
      }
      if (version.body === note.body) {
        const unchanged: EditNoteSaved = { id: input.id, outcome: 'saved', revision: revisionOf(note) };
        return { result: unchanged, wrote: false };
      }

      const { operationId } = input;
      log.begin({
        operationId,
        fingerprint,
        noteId: input.id,
        targetBodySha256: sha256Hex(version.body),
        now
      });
      await store.noteVersionSnapshot(input.id);
      const saved = await store.noteSave(saveInput);
      const outcome: EditNoteSaved =
        saved.outcome === 'redirected'
          ? { id: input.id, outcome: 'conflict_copy', copyId: saved.redirectedTo }
          : { id: input.id, outcome: saved.outcome, revision: revisionOf(saved) };
      log.finish(input.operationId, outcome);
      return { result: outcome, wrote: true };
    });
    if (wrote) this.written();
    return { result, wrote };
  }

  /**
   * Organización de notas (D2 ampliada, 28 sep 2026), en UN turno de la cola del
   * almacén, con el filtro de privados de quien pide construido sobre el almacén de ESTE
   * turno:
   * - La nota tiene que ser visible: oculta, en la papelera o inexistente es
   *   `not_found`, las tres igual.
   * - La carpeta de destino de `moveNote` también: una carpeta privada responde
   *   `not_found`, igual que una que no existe (decisión 4 de David: sin revelar que el
   *   destino es privado).
   * Favorita y archivar son idempotentes (fijan un estado). Una nota bloqueada se puede
   * organizar: nada de esto toca su cuerpo.
   *
   * Papelera (ampliación de D2, 30 sep 2026), también idempotentes:
   * - `trashNote`: una nota visible va a la papelera; una que ya está en la papelera y
   *   el filtro de la papelera deja ver (`TrashFilter`) se queda como está.
   * - `restoreNote`: una nota de la papelera visible para el filtro de la papelera sale
   *   de ella; una nota viva y visible se queda como está. El filtro de la papelera ya
   *   comprueba el DESTINO (su carpeta si sigue viva, si no la raíz): nunca deja la nota
   *   en una carpeta privada ni con una etiqueta privada.
   * Lo demás (oculta, inexistente, lápida), `not_found`, sin distinguir.
   */
  async organize(input: OrganizeInput): Promise<OrganizeSaved> {
    return (await this.organizeLocal(input)).result;
  }

  /**
   * `organize` diciendo si escribió (`LocalWrite`). Una nota que ya está en el estado
   * pedido (favorita ya puesta, ya archivada, ya en esa carpeta, ya en la papelera, ya
   * fuera de ella) se devuelve tal cual: sin llamar al motor (que subiría `local_seq` y
   * la dejaría sucia sin nada nuevo que subir) y sin ronda de sync. La visibilidad y el
   * destino se comprueban igual antes, así que un `not_found` no cambia.
   */
  async organizeLocal(input: OrganizeInput): Promise<LocalWrite<OrganizeSaved>> {
    const outcome = await this.target.writeExclusive(async (store): Promise<LocalWrite<OrganizeSaved>> => {
      const filter = privacyInTurnFor(store, input.privacy, [input.id]);

      const requireVisibleFolder = (id: string): void => {
        if (!filter.folderExists(id) || filter.isFolderHidden(id)) throw writeRejected('not_found');
      };
      const requireVisibleNote = async (id: string): Promise<NoteRow> => {
        const row = await store.noteRead(id);
        if (!row || row.trashedAt !== null || filter.isHiddenNote(id)) {
          throw writeRejected('not_found');
        }
        return row;
      };
      const unchanged = (row: NoteRow): LocalWrite<OrganizeSaved> => ({
        result: noteSaved(row),
        wrote: false
      });
      const written = (row: NoteRow): LocalWrite<OrganizeSaved> => ({
        result: noteSaved(row),
        wrote: true
      });
      /** La nota, viva y visible, o en la papelera y visible para el filtro de la
       *  papelera; si no, `not_found`. */
      const visibleLiveOrTrashed = async (id: string): Promise<NoteRow> => {
        const row = await store.noteRead(id);
        if (!row) throw writeRejected('not_found');
        const visible =
          row.trashedAt === null
            ? !filter.isHiddenNote(id)
            : TrashFilter.fromSnapshot(filter, store.trashIndex(), input.privacy).isVisible(id);
        if (!visible) throw writeRejected('not_found');
        return row;
      };

      try {
        switch (input.action) {
          case 'moveNote': {
            const row = await requireVisibleNote(input.id);
            requireVisibleFolder(input.folderId);
            if (row.folderId === input.folderId) return unchanged(row);
            return written(await store.noteMove(input.id, input.folderId));
          }
          case 'setFavorite': {
            const row = await requireVisibleNote(input.id);
            if (row.favorite === input.favorite) return unchanged(row);
            return written(await store.noteSetFavorite(input.id, input.favorite));
          }
          case 'setArchived': {
            const row = await requireVisibleNote(input.id);
            if ((row.archivedAt !== null) === input.archived) return unchanged(row);
            return written(
              input.archived ? await store.noteArchive(input.id) : await store.noteUnarchive(input.id)
            );
          }
          case 'trashNote': {
            const row = await visibleLiveOrTrashed(input.id);
            return row.trashedAt === null ? written(await store.noteTrash(input.id)) : unchanged(row);
          }
          case 'restoreNote': {
            const row = await visibleLiveOrTrashed(input.id);
            return row.trashedAt === null ? unchanged(row) : written(await store.noteRestore(input.id));
          }
        }
      } catch (error) {
        throw organizeRejection(error);
      }
    });
    if (outcome.wrote) this.written();
    return outcome;
  }

  /**
   * Manda un fichero suelto a la papelera o lo saca (D10, 9 oct 2026), en UN turno de la
   * cola del almacén y diciendo si escribió (`LocalWrite`):
   * 1. El filtro de privados de quien pide y el de los ficheros (`FileFilter`), los dos
   *    sobre el almacén de ESTE turno. Se construyen siempre, exista o no el fichero: las
   *    mismas lecturas para un acierto y para un fallo.
   * 2. El fichero tiene que ser visible, vivo o en la papelera. Oculto (por su carpeta o
   *    porque lo enlaza una nota oculta), inexistente, lápida o un id que no es de un
   *    fichero suelto, `not_found`, todos igual.
   * 3. Si ya está en el estado pedido se devuelve tal cual, SIN llamar al motor:
   *    `fileTrash` y `fileRestore` marcan la fila sucia y suben su `local_seq` siempre,
   *    así que repetirlas la ensuciaría sin nada nuevo que subir. Tampoco hay ronda.
   * 4. `fileTrash` o `fileRestore` del motor. Restaurar no cambia la carpeta guardada:
   *    el fichero queda en la que el filtro ya comprobó (la suya si sigue viva; si no,
   *    la raíz), que nunca es una privada.
   */
  async organizeFileLocal(input: OrganizeFileInput): Promise<LocalWrite<FileSaved>> {
    const outcome = await this.target.writeExclusive(async (store): Promise<LocalWrite<FileSaved>> => {
      const { files } = looseFilesFilterInTurn(store, input.privacy, store.filesIndex());
      const file = files.visibleMeta(input.id);
      if (!file) throw writeRejected('not_found');

      const wantTrashed = input.action === 'trashFile';
      const saved = (trashed: boolean): FileSaved => ({
        id: file.id,
        folderId: file.folderId,
        trashed
      });
      if ((file.trashedAt !== null) === wantTrashed) {
        return { result: saved(wantTrashed), wrote: false };
      }
      try {
        const row = wantTrashed
          ? await store.fileTrash(file.id)
          : await store.fileRestore(file.id);
        return { result: saved(row.trashedAt !== null), wrote: true };
      } catch (error) {
        throw organizeFileRejection(error);
      }
    });
    if (outcome.wrote) this.written();
    return outcome;
  }

  /**
   * Crea una carpeta (D9, 3 oct 2026). En UN turno de la cola, con el filtro de privados
   * de quien pide sobre el almacén de ESTE turno, rehace el plan de `./folders.ts`
   * (nombre, padre visible, ruta privada desde la configuración, hermanas homónimas):
   * una hermana VISIBLE con ese nombre se devuelve tal cual (`changed: false`, sin ronda),
   * y cualquier rechazo sale sin escribir. Solo entonces `folderCreate` del motor.
   */
  async createFolderLocal(input: CreateFolderInput): Promise<LocalWrite<FolderSaved>> {
    const outcome = await this.target.writeExclusive(async (store): Promise<LocalWrite<FolderSaved>> => {
      const plan = planCreateFolder(privacyInTurnFor(store, input.privacy, []), input.parentId, input.name);
      switch (plan.kind) {
        case 'reject':
          throw writeRejected(plan.code);
        case 'existing':
          return { result: { id: plan.id, changed: false }, wrote: false };
        case 'create':
          try {
            const row = await store.folderCreate(plan.parentId, plan.name);
            return { result: { id: row.id, changed: true }, wrote: true };
          } catch (error) {
            throw folderRejection(error);
          }
      }
    });
    if (outcome.wrote) this.written();
    return outcome;
  }

  /**
   * Renombra una carpeta (D9), igual que `createFolderLocal`: plan rehecho en el turno
   * (carpeta visible, ninguna privada debajo, ruta nueva no privada, hermanas) y después
   * `folderRename`. El nombre que ya tiene no escribe (`changed: false`).
   */
  async renameFolderLocal(input: RenameFolderInput): Promise<LocalWrite<FolderSaved>> {
    const outcome = await this.target.writeExclusive(async (store): Promise<LocalWrite<FolderSaved>> => {
      const plan = planRenameFolder(privacyInTurnFor(store, input.privacy, []), input.id, input.name);
      switch (plan.kind) {
        case 'reject':
          throw writeRejected(plan.code);
        case 'unchanged':
          return { result: { id: input.id, changed: false }, wrote: false };
        case 'rename':
          try {
            await store.folderRename(plan.id, plan.name);
            return { result: { id: plan.id, changed: true }, wrote: true };
          } catch (error) {
            throw folderRejection(error);
          }
      }
    });
    if (outcome.wrote) this.written();
    return outcome;
  }

  /**
   * Añade un adjunto al final de una nota (D9, 3 oct 2026). Antes del turno, lo que no
   * depende del almacén, otra vez aunque la herramienta ya lo mirara (puede llegar de un
   * lector por `writer.sock`): nombre (`invalid_input`), tamaño
   * (`attachment_too_large`) y tipo por el contenido (`attachment_type_not_allowed`), con
   * la misma detección que la lectura. Después, en UN turno de la cola, los pasos de
   * `editNote` con la base de `appendToNote`:
   * 1. Registro de idempotencia (huella propia: un `operationId` de otra operación da
   *    `operation_id_reused`); ya terminado, se devuelve con `replayed`; a medias, el
   *    SHA-256 del cuerpo dice si se guardó.
   * 2. Nota visible para quien pide, viva (`not_found`) y no bloqueada (`note_locked`).
   * 3. `blobPut` de los bytes con el tipo DETECTADO (no el declarado) y, en el mismo
   *    turno, `noteSave` de `cuerpo + "\n\n" + ![[sha256:H|nombre]]` con la base recién
   *    leída. El blob va antes que la nota: una nota nunca referencia un blob que no está;
   *    si el proceso muere entre los dos, queda un blob local sin referencia, que el sync
   *    no sube (solo sube los referenciados) y el reintento reutiliza.
   * Un `redirected` deja la referencia en una copia de conflicto visible (`conflict_copy`).
   * Un choque con otro dispositivo llega en la ronda, y lo anota quien la espera con
   * `recordEditConflict`, como en una edición.
   */
  async addAttachmentLocal(input: AddAttachmentInput): Promise<LocalWrite<AddAttachmentSaved>> {
    const name = validAttachmentName(input.name);
    if (name === null || input.bytes.length === 0) throw writeRejected('invalid_input');
    if (input.bytes.length > ATTACHMENT_MAX_BYTES) throw writeRejected('attachment_too_large');
    const detected = detectAttachmentType(input.bytes, input.mimeType, name);
    if (!detected.allowed) throw writeRejected('attachment_type_not_allowed');
    const attachmentId = bytesSha256Hex(input.bytes);
    const markdown = attachmentMarkdown(attachmentId, name);
    const fingerprint = addAttachmentFingerprint(input, attachmentId, name, detected.mimeType);
    const added = (note: EditNoteSaved): AddAttachmentSaved => ({ note, attachmentId, markdown });

    const { result, wrote } = await this.target.writeExclusive(async (store) => {
      const now = Date.now();
      const log = store.operations;
      const filter = privacyInTurnFor(store, input.privacy, [input.id]);
      const previous = priorOperation(
        log,
        input.operationId,
        fingerprint,
        now,
        hiddenOperationTarget(store, filter, input.privacy)
      );
      const note = await store.noteRead(input.id);
      if (!note || note.trashedAt !== null || filter.isHiddenNote(note.id)) {
        throw writeRejected('not_found');
      }
      const libraryId = store.libraryId();
      const revisionOf = (row: { localSeq: number; bodySha256: string }): string =>
        encodeRevision({
          libraryId,
          noteId: input.id,
          localSeq: row.localSeq,
          bodySha256: row.bodySha256
        });

      if (previous?.state === 'done' && isEditNoteSaved(previous.result)) {
        return { result: added({ ...previous.result, replayed: true as const }), wrote: false };
      }
      if (
        previous?.state === 'started' &&
        (note.bodySha256 === previous.targetBodySha256 || note.body.includes(markdown))
      ) {
        // Murió entre el guardado y `finish`: se guardó (y el blob, antes). Se completa.
        // No basta el SHA-256 del cuerpo: si después otra escritura (o el sync) cambió la
        // nota, la referencia sigue ahí y volver a añadirla la duplicaría. (Si el guardado
        // acabó en una copia de conflicto, en `started` no consta cuál: esa vía, la de un
        // `redirected` dentro del turno, solo se da con una lápida.)
        const saved: EditNoteSaved = { id: input.id, outcome: 'saved', revision: revisionOf(note) };
        log.finish(input.operationId, saved);
        return { result: added({ ...saved, replayed: true as const }), wrote: false };
      }

      if (note.body.startsWith(LOCKED_BODY_PREFIX)) throw writeRejected('note_locked');
      let section: HeadingInfo | undefined;
      if (input.heading !== undefined) {
        // Como en `appendToNote`: el apartado se resuelve AQUÍ, sobre el cuerpo de este turno.
        const picked = selectSection(
          parseHeadings(note.body),
          input.heading,
          input.headingOccurrence
        );
        if (!picked.ok) {
          throw headingRejected(picked.code, picked.code === 'ambiguous_heading' ? picked.candidates : undefined);
        }
        section = picked.section;
      }
      const withAttachment = bodyReferencing(note.body, markdown, attachmentId, section);
      // Ni cerrando un bloque de código la referencia cuenta como adjunto (otra construcción
      // sin cerrar se la traga): no se guarda un blob que ninguna nota referenciaría.
      if (!withAttachment) throw writeRejected('invalid_input');
      const { body, derived } = withAttachment;
      const saveInput = saveInputFor(note, body, note, derived);
      if (filter.hidesAnyTag((saveInput.tags ?? []).map(({ tag }) => tag))) {
        throw writeRejected('not_found');
      }
      const { operationId } = input;
      log.begin({
        operationId,
        fingerprint,
        noteId: input.id,
        targetBodySha256: sha256Hex(body),
        now
      });
      await store.blobPut(input.bytes, { mime: detected.mimeType, expectedSha256: attachmentId });
      const saved = await store.noteSave(saveInput);
      const outcome: EditNoteSaved =
        saved.outcome === 'redirected'
          ? { id: input.id, outcome: 'conflict_copy', copyId: saved.redirectedTo }
          : { id: input.id, outcome: saved.outcome, revision: revisionOf(saved) };
      log.finish(input.operationId, outcome);
      let placed: AttachmentPlacement | undefined;
      if (section && saved.outcome === 'saved') {
        // Como en `appendToNote`: la línea sale del cuerpo GUARDADO (se vuelve a leer en
        // este turno), no del candidato.
        const row = await readNoteRow(store, input.id);
        placed = {
          line: lineAt(row?.body ?? body, withAttachment.referenceStart),
          heading: capHeading(section.heading)
        };
      }
      return { result: { ...added(outcome), ...(placed ? { placed } : {}) }, wrote: true };
    });
    if (wrote) this.written();
    return { result, wrote };
  }

  /**
   * Trae al disco los bytes de un adjunto, sin devolverlos (`FetchAttachmentInput`).
   * Primero, en UN turno de la cola y con la configuración de privados de quien pide:
   * la nota tiene que ser visible (oculta, en la papelera o inexistente: `not_found`), no
   * estar bloqueada (`note_locked`: sus adjuntos van cifrados con ella) y adjuntar ESE
   * SHA-256 (si no, `not_found`). Después, fuera del turno (la descarga pasa por la misma
   * cola cuando guarda), `download`: `readBlob` del motor de sync, que baja el objeto de
   * Blob V2, lo descifra, verifica el hash y lo guarda en su almacén de adjuntos, la
   * única caché que hay. Devuelve si los bytes quedaron aquí. Nunca escribe en la nota
   * ni crea, cambia o borra adjuntos.
   */
  async fetchAttachment(
    input: FetchAttachmentInput,
    download: ((sha256: string) => Promise<boolean>) | null
  ): Promise<boolean> {
    const sha256 = input.sha256.toLowerCase();
    const found = await this.target.writeExclusive(async (store) => {
      // Las notas que se juzgan (A8): la pedida, las que enlazan esos bytes y las de
      // `FileFilter` (las que enlazan ficheros y las bloqueadas).
      const linking = store.notesLinkingBlob(sha256);
      const { live: filter, files } = looseFilesFilterInTurn(store, input.privacy, store.filesIndex(), [
        input.noteId,
        ...linking.map((ref) => ref.noteId)
      ]);
      const note = await store.noteRead(input.noteId);
      if (!note || note.trashedAt !== null || filter.isHiddenNote(note.id)) {
        throw writeRejected('not_found');
      }
      if (note.body.startsWith(LOCKED_BODY_PREFIX)) throw writeRejected('note_locked');
      const row = store.noteAttachments(note.id).find((entry) => entry.sha256 === sha256);
      if (!row) throw writeRejected('not_found');
      // Bytes que son también de algo oculto (M6 del audit de privacidad): no se bajan, y
      // se responde como si no estuvieran (lo mismo que la herramienta).
      const hidden = linking.some((ref) => files.isHiddenReference(ref)) || files.hidesContent(sha256);
      return { present: row.present, hidden };
    });
    if (found.hidden) return false;
    // `readBlob` mira primero lo local (y verifica el hash): se le pide aunque la fila
    // diga que está, por si el fichero se quedó a medias.
    return download ? download(sha256) : found.present;
  }

  /**
   * La ronda de después de una edición produjo una copia de conflicto para esa nota (otro
   * dispositivo la cambió a la vez): se anota en el registro de idempotencia, para que un
   * reintento con el mismo `operationId` devuelva `conflict_copy` y no un `saved` con una
   * revisión que ya no casa. Si el registro no existe o no terminó, no hace nada.
   */
  async recordEditConflict(operationId: string, id: string, copyId: string): Promise<void> {
    await this.target.writeExclusive(async (store) => {
      const record = store.operations.lookup(operationId);
      if (record?.state !== 'done' || record.noteId !== id) return;
      const conflict: EditNoteSaved = { id, outcome: 'conflict_copy', copyId };
      store.operations.finish(operationId, conflict);
    });
  }
}
