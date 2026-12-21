/**
 * Socket del escritor (SPEC.md §8): cómo una instancia lectora de hebra-mcp le pide al
 * escritor único que escriba por ella.
 *
 * Claude Code lanza un proceso `serve` por sesión. Solo el que tiene `writer.lock`
 * (`src/lock/writer-lock.ts`) abre la SQLite en lectura-escritura y sincroniza; los demás
 * la leen en solo lectura. Para que cualquier sesión pueda crear o ampliar notas, el
 * escritor escucha en un socket Unix `writer.sock` del directorio de datos y los lectores
 * le reenvían ahí las escrituras (`src/server/forward.ts`).
 *
 * Protocolo: JSON por líneas (`\n`), una petición y una respuesta por línea, emparejadas
 * por `id` de petición. Cada petición lleva `op` y `params`. Todas las escrituras llevan
 * `privacy`, la configuración de privados del LECTOR, que el escritor aplica dentro del
 * turno de la escritura (D2 ampliada, 28 sep 2026); sin ella, `invalid_request`:
 * - `createNote` `{body, folderId, operationId?, privacy}` → `{id, title, folderId,
 *   replayed?, operationId?}` (MCP-01: `operationId` con el registro de `appendToNote`).
 * - `appendToNote` `{id, text, heading?, headingOccurrence?, operationId?, privacy}` →
 *   `{id, outcome, copyId?, revision?, totalChars?, appended?, replayed?, operationId?}`,
 *   ya con la ronda de sync esperada en el escritor (como `hebra_append_to_note` con
 *   `awaitRound`). Con `heading` (D11) el apartado se resuelve en el escritor, dentro del
 *   turno; con `operationId` (10 oct 2026), el reintento lo sirve el registro
 *   (`replayed`) y la respuesta lo devuelve (un escritor anterior no lo hace: el lector lo
 *   registra como `forward.operation_id_ignored`).
 * - `status` `{}` → el estado de sync del escritor, sin `writer` ni `linked`.
 * - `editNote` `{id, edits, expectedRevision, operationId, privacy}` → el resultado
 *   completo de `hebra_edit_note` (`EditNoteOutcome`), con la ronda ya esperada en el
 *   escritor.
 * - `organize` `{action, …, privacy}` → `OrganizeOutcome` (mover nota, favorita,
 *   archivar y, desde el 30 sep 2026, `trashNote`/`restoreNote`), igual: ronda esperada
 *   y privacidad del lector. Sin acciones de carpetas (opción A de David, 28 sep 2026)
 *   ni de purga: una acción desconocida es `invalid_request`.
 * - `restoreVersion` `{id, versionId, expectedRevision, operationId, privacy,
 *   serverVersion?}` → lo mismo que `editNote` (`EditNoteOutcome`), restaurando una versión
 *   anterior (con `serverVersion: {body}`, una del historial del espacio en el relé, HS-5).
 * - `fetchAttachment` `{noteId, sha256, privacy}` → `{available}`: el escritor baja al
 *   disco compartido los bytes de un adjunto de una nota visible (adjuntos en solo
 *   lectura, 30 sep 2026). La respuesta NUNCA lleva los bytes: el lector los lee del
 *   disco, con su filtro.
 * - `createFolder` `{parentId, name, privacy}` y `renameFolder` `{id, name, privacy}` (D9,
 *   3 oct 2026) → `FolderOutcome` (`{id, changed, sync, syncError?}`), con la ronda ya
 *   esperada. Sin acciones de mover carpetas.
 * - `organizeFolder` `{action: "trashFolder" | "restoreFolder", id, privacy}` (D29, 28 nov 2026) →
 *   `FolderOutcome`, con la ronda ya esperada: mandar una carpeta a la papelera, con lo que tiene,
 *   o sacarla (`../store/folder-trash.ts`). Op propia: un escritor anterior la rechaza sin
 *   escribir (`invalid_request`, que el lector traduce a `writer_outdated`). Nunca purga.
 * - `addAttachment` `{id, name, dataBase64, mimeType, operationId, privacy}` (D9) y
 *   `addAttachmentInSection` (11 oct 2026), lo mismo más `heading` y `headingOccurrence?`
 *   → `AddAttachmentOutcome` (con `placed` en la segunda), con la ronda ya esperada. Son
 *   dos ops para fallar cerrado: `addAttachment` con `heading` es `invalid_request`, y un
 *   escritor anterior, que no conoce la segunda, la rechaza en `parseEnvelope` antes de
 *   escribir (el lector lo traduce a `writer_outdated`). Los bytes van en base64 del lector
 *   al escritor, nunca de vuelta, y el escritor los decodifica con la misma regla
 *   estricta que la herramienta.
 * - `organizeFile` `{action, id, privacy}` (D10, 9 oct 2026) → `FileOutcome`
 *   (`{id, folderId, trashed, sync, syncError?}`), con la ronda ya esperada: mandar un
 *   fichero suelto a la papelera (`trashFile`) o sacarlo (`restoreFile`). Es una op
 *   propia y no una acción de `organize`, que solo admite acciones de nota. Ninguna otra
 *   acción cabe aquí (purgar no existe; reemplazar, crear, renombrar, mover y duplicar
 *   tienen sus propias ops): una acción desconocida es `invalid_request`.
 * - `replaceInNotes` `{mode, …, privacy}` (D14, 10 oct 2026) → el resultado de
 *   `hebra_replace_in_notes`: `simulate` `{pattern, regex, caseSensitive, replacement,
 *   scope, maxNotes, after?, limit}`, `preview` `{planId, cursor, limit}`, `apply`
 *   `{planId, operationId}` (ronda ya esperada) o `undo` `{planId}` (igual). Todo ocurre
 *   en el escritor: los planes viven en su base y la simulación usa su hilo. Un escritor
 *   sin él (o de una versión anterior) responde `invalid_request`.
 * - `fetchFile` `{id, privacy}` (D15, 10 oct 2026) → `{available}`: el escritor baja al
 *   disco compartido los bytes de un fichero suelto visible y vivo; nunca los devuelve.
 * - `replaceFileText` `{id, expectedSha256, text | undoOperationId, operationId, privacy}`
 *   (D15) → `ReplaceFileTextOutcome`, con la ronda ya esperada: el texto entero de un
 *   fichero suelto de texto, con la base comprobada en el turno del escritor. El texto va
 *   del lector al escritor, nunca de vuelta. Un escritor sin ellas responde
 *   `invalid_request`.
 * - `looseFileWrite` `{action, …, operationId, privacy}` (D17, 12 oct 2026) →
 *   `LooseFileOutcome`, con la ronda ya esperada: `createFile` `{folderId, name, text}`,
 *   `renameFile` `{id, name}`, `moveFile` `{id, folderId}` o `duplicateFile`
 *   `{id, name, folderId?}`. Ninguna otra acción (purgar no existe): `invalid_request`. Un
 *   `file_exists` vuelve con el id del fichero que choca (`existing`). Un escritor sin
 *   ella (o de una versión anterior) responde `invalid_request`.
 * - `renameFileRelinking` (D23, 5 nov 2026): `looseFileWrite` con `renameFile` y nada más, que
 *   además arregla las notas que incrustan el fichero y devuelve sus ids (`relinkedNotes`,
 *   acotados, para la puerta final del lector; nunca salen en la respuesta MCP). Op propia para fallar
 *   cerrado: un escritor anterior la rechaza sin escribir (el lector lo traduce a
 *   `writer_outdated`), en vez de renombrar sin arreglarlas. Un lector anterior sigue mandando
 *   `looseFileWrite`, y este escritor también las arregla.
 * - `noteState` `{action, id, …, privacy}` (D23) → `NoteStateOutcome`, con la ronda ya
 *   esperada: `moveNote` `{folderId, expectedRevision}`, `trashNote` y `restoreNote`
 *   `{expectedRevision}`, `setHidden` `{hidden}` o `clearConflict`. Op propia por lo mismo: un
 *   escritor anterior ignoraría `expectedRevision` y movería la nota sin guarda.
 * - `jdNewId` `{mode, …, privacy}` (D18, 19 oct 2026) → el resultado de `hebra_jd_new_id`:
 *   `simulate` `{category, title, systemId?, createFolder?, jdexFolderId?,
 *   templatesFolderId?}` (guarda el plan en la base del escritor), `apply` `{planId,
 *   operationId}` (ronda ya esperada) o `discard` `{planId}`. El plan nunca viaja del lector
 *   al escritor: solo su id. Un escritor sin ella responde `invalid_request`.
 * - `jdMove` `{mode, …, privacy}` (D19, 19 oct 2026) → el resultado de `hebra_jd_move`:
 *   `simulate` `{source: {kind, id}, toId, subfolder?, as?, systemId?, jdexFolderId?}`,
 *   `apply` y `undo` `{planId, operationId}` (ronda ya esperada) o `discard` `{planId}`. Como
 *   `jdNewId`: el plan no viaja, y un escritor sin ella responde `invalid_request`.
 * - `importOffice` `{fileName, format, mode, preview, folderId, sourceFileId?, operationId?,
 *   dataBase64?, privacy}` (C-37, 21 nov 2026) → `OfficeImportOutcome` (`src/store/office-writes.ts`
 *   más el estado de sync si escribió, ronda ya esperada). La conversión corre en el escritor,
 *   fuera de su turno (hilo con reserva en el `CapacityGate`). Los bytes van en base64 del
 *   lector al escritor: caben 5 MiB; más es `file_too_large`. Con `sourceFileId` (C-37b) no
 *   hay `dataBase64`: el escritor lee el fichero de su disco, hasta 25 MiB. Op propia: un escritor
 *   anterior la rechaza en `parseEnvelope` y el lector lo traduce a `writer_outdated`.
 * - `documentOps` `{opsVersion, format, action, privacy, …}` (H-177, 22 nov 2026) →
 *   `DocumentOpsOutcome` (`src/store/document-service.ts`), con la ronda ya esperada: crear un
 *   `.ods` u `.odp` (`create` `{operationId, folderId, name, dataBase64}`), editarlo con un lote
 *   (`edit` `{input: {id, operationId, ops, expectedRevision?, expectedLayout?, dryRun?}}`) o
 *   deshacer un lote (`undo` `{input: {id, operationId, undoOperationId}}`). Las tres fases del
 *   lote corren en el escritor, con la privacidad del lector. Los bytes de una creación van en
 *   base64 del lector al escritor (caben 5 MiB; más, `file_too_large`). Un `opsVersion` distinto
 *   de `DOCUMENT_OPS_VERSION` es `invalid_request` sin escribir, como un escritor que no conoce la
 *   op: el lector lo traduce a `writer_outdated`.
 * - Ficheros de trabajo (SPEC.md §13, 10 oct 2026), la vía LOCAL de `hebra-mcp apply` y
 *   `undo` cuando otro proceso es el escritor. Ninguna herramienta MCP las usa:
 *   - `replaceBody` `{id, body, baseBodySha256, onConflict, privacy}` →
 *     `ReplaceBodyResult` (`src/store/body-writes.ts`): el cuerpo entero con la base
 *     comprobada en el turno del escritor, sin esperar la ronda;
 *   - `trashConflictCopies` `{originalId, bodySha256, copyId?, notBefore?, exclude?, privacy}` → recuentos:
 *     solo copias de conflicto de esa nota con ese cuerpo;
 *   - `syncRound` `{}` → `RoundWait`: pide una ronda y la espera como mucho
 *     `AWAIT_ROUND_TIMEOUT_MS` (antes de `checkout`, después de `apply` y `undo`).
 *   Un escritor sin estos manejadores (o de una versión anterior) responde
 *   `invalid_request`.
 * Respuesta: `{id, ok: true, result}` o
 * `{id, ok: false, error, edit?, candidates?, target?, existing?}`
 * con un código cerrado (`WriterSocketErrorCode`), en los rechazos de una sustitución su
 * índice, en `ambiguous_heading` (D11) los candidatos (títulos y posiciones) y, en
 * `operation_id_reused`, lo que nombra el registro (un id: la puerta final del lector lo
 * juzga y no sale en ninguna respuesta; R3-2 de la 3.ª revisión de Codex). Nunca viaja el
 * mensaje de una excepción.
 *
 * Seguridad:
 * - El directorio de datos ya es 0700; el socket queda además en 0600 (umask acotado a
 *   `listen` y `chmod` después, por si el umask no se puede tocar en este hilo).
 * - Solo lo abre quien tiene el bloqueo: cualquier `writer.sock` que haya al arrancar es
 *   de un escritor muerto y se sustituye (`bind` en una ruta temporal y `rename`).
 * - Al cerrar se borra solo si sigue siendo el suyo (mismo inodo), para no llevarse el
 *   de un escritor nuevo que ya tomó el relevo. Por eso el `bind` no se hace sobre
 *   `writer.sock`: libuv borra al cerrar la ruta del `bind` sin mirar de quién es
 *   (medido: sin el `rename`, el test del socket ajeno lo pierde).
 * - Límite por mensaje (`MAX_MESSAGE_BYTES`): el cuerpo máximo de §5 escapado en JSON en
 *   el peor caso, más un margen. Lo que lo pase se rechaza y se cierra la conexión, sin
 *   leer más. El escritor vuelve a comprobar los límites de §5 aunque el lector ya lo
 *   hiciera: no se fía de lo que le llega.
 *
 * Logs (§6.4): eventos cerrados (`writer.socket`, `writer.socket.request`) con la
 * operación y códigos. Ni cuerpos, ni textos, ni ids de nota.
 */
import { randomBytes } from 'node:crypto';
import { chmodSync, renameSync, statSync, unlinkSync } from 'node:fs';
import { createConnection, createServer, type Server, type Socket } from 'node:net';
import { dirname, join } from 'node:path';
import { LibraryError } from '../hebra';
import { logEvent } from '../log/logger';
import type { PrivacyConfig } from '../privacy/config';
import type {
  AddAttachmentOutcome,
  EditNoteOutcome,
  FileOutcome,
  FolderOutcome,
  JdMoveOutcome,
  JdNewIdOutcome,
  LooseFileOutcome,
  NoteStateOutcome,
  OfficeImportOutcome,
  OrganizeOutcome,
  ReplaceFileTextOutcome,
  ReplaceOutcome,
  RoundWait
} from '../server/write-context';
import { JD_PLAN_ID_MAX_LENGTH, JD_TITLE_MAX_LENGTH, type JdNewIdRequest } from '../store/jd-new-id';
import { JD_MOVE_NAME_MAX_LENGTH, type JdMoveRequest } from '../store/jd-move';
import { GREP_PATTERN_MAX_CHARS } from '../store/grep';
import { REPLACE_SCOPE_MAX_IDS, REPLACEMENT_MAX_CHARS } from '../store/replace';
import { PLAN_ID_MAX_LENGTH, type ReplaceRequest, type ReplaceScope } from '../store/replace-batch';
import type {
  ReplaceBodyInput,
  ReplaceBodyResult,
  TrashConflictCopiesInput,
  TrashConflictCopiesResult
} from '../store/body-writes';
import { decodeAttachmentBase64 } from '../store/attachment-content';
import { editsWithinLimits, type TextEdit } from '../store/edits';
import { HEADING_PROOF_MAX_CHARS, type SectionRef } from '../store/sections';
import {
  busyOtherInstance,
  isBusyOtherInstance,
  isWriteRejectionCode,
  StoreError,
  WRITE_REJECTION_CODES,
  writeRejected,
  type StoreSizeDetail,
  type WriteRejectionCode
} from '../store/errors';
import { OPERATION_ID_MAX_LENGTH } from '../store/operations';
import { REVISION_MAX_LENGTH } from '../store/revision';
import { FILE_TEXT_REPLACE_MAX_BYTES } from '../store/file-content';
import type { FetchFileInput, ReplaceFileTextInput } from '../store/file-writes';
import type { LooseFileWriteInput } from '../store/file-verbs';
import type { OfficeImportInput } from '../store/office-writes';
import type { DocumentOpsOutcome, DocumentOpsRequest } from '../store/document-service';
import { DOCUMENT_OPS_VERSION } from '../store/document-types';
import { EDIT_OPS_MAX, EDIT_OPS_MAX_BYTES } from '../store/document-limits';
import type { OfficeFormat, OfficeImportMode } from '../../vendor/hebra/src/lib/office-import/types';
import type { NoteStateInput } from '../store/note-state';
import type { FolderTrashInput } from '../store/folder-trash';
import {
  APPEND_TEXT_MAX_LENGTH,
  CREATE_BODY_MAX_LENGTH,
  MAX_WRITE_MESSAGE_BYTES,
  type AddAttachmentInput,
  type AppendToNoteInput,
  type AppendToNoteResult,
  type CreateFolderInput,
  type CreateNoteInput,
  type CreateNoteResult,
  type EditNoteInput,
  type FetchAttachmentInput,
  type OrganizeFileInput,
  type OrganizeInput,
  type RenameFolderInput,
  type RestoreVersionInput
} from '../store/writes';

export const WRITER_SOCKET_FILE = 'writer.sock';

/**
 * Tamaño máximo de una línea del protocolo, en bytes (`MAX_WRITE_MESSAGE_BYTES`, ver su
 * cálculo): lo mayor entre el cuerpo de `createNote` con el peor escape JSON (`\uXXXX`, 6
 * bytes por unidad UTF-16; las sustituciones de `editNote` suman como mucho lo mismo) y
 * el base64 de un adjunto de 5 MiB de `addAttachment` (D9), más el margen del sobre y de
 * la configuración de privados del lector.
 */
export const MAX_MESSAGE_BYTES = MAX_WRITE_MESSAGE_BYTES;

/** Longitud máxima, sin recortar, del nombre de una carpeta o de un adjunto que llega por
 *  el socket. El escritor lo valida después con la regla de cada uno (255 tras recortar);
 *  esto solo corta lo desmedido antes de mirarlo. */
const MAX_NAME_INPUT_LENGTH = 1024;

/** Longitud máxima del título de un apartado (D11) que llega por el socket. */
const HEADING_MAX_LENGTH = 1024;

/** Longitud máxima del `mimeType` declarado de un adjunto. */
const MAX_MIME_LENGTH = 255;

/** Una respuesta nunca lleva cuerpos, pero desde D11 lleva la prueba de lo guardado: hasta
 *  50 `tail` de 200 caracteres, que con el peor escape JSON (6 bytes por unidad) pasan de
 *  64 KiB. Desde D14, `replaceInNotes`: una página de la simulación (hasta
 *  `REPLACE_RESPONSE_MAX_CHARS`, 100 000 caracteres de JSON ya escapado) o el informe de
 *  hasta 200 notas, con títulos cortados a 200 caracteres (unos 1 600 por nota con el peor
 *  escape): por debajo de 1 MiB. Se mide en unidades UTF-16 de la línea ya decodificada. */
const MAX_RESPONSE_BYTES = 1024 * 1024;

/** Longitud máxima de un id de nota o de carpeta (son UUID; el margen es de sobra). */
const MAX_ID_LENGTH = 200;

/** Longitud máxima, SIN recortar, del nombre de un fichero suelto que llega por el socket
 *  (D17). El escritor lo recorta y lo valida (255 caracteres como mucho, `invalid_input`):
 *  aquí solo se acota lo que se acepta leer. */
const MAX_FILE_NAME_LENGTH = 4_096;

/** Copias que un `trashConflictCopies` puede excluir (las de otros lotes de esa nota). */
const MAX_EXCLUDED_COPIES = 1_000;

export type WriterSocketOp =
  | 'createNote'
  | 'appendToNote'
  | 'editNote'
  | 'organize'
  | 'restoreVersion'
  | 'fetchAttachment'
  | 'createFolder'
  | 'renameFolder'
  | 'addAttachment'
  | 'addAttachmentInSection'
  | 'organizeFile'
  | 'replaceInNotes'
  | 'fetchFile'
  | 'replaceFileText'
  | 'looseFileWrite'
  | 'renameFileRelinking'
  | 'importOffice'
  | 'documentOps'
  | 'noteState'
  | 'organizeFolder'
  | 'jdNewId'
  | 'jdMove'
  | 'replaceBody'
  | 'trashConflictCopies'
  | 'syncRound'
  | 'status';

const OPS: ReadonlySet<string> = new Set<WriterSocketOp>([
  'fetchFile',
  'replaceFileText',
  'looseFileWrite',
  'renameFileRelinking',
  'importOffice',
  'documentOps',
  'noteState',
  'organizeFolder',
  'jdNewId',
  'jdMove',
  'createNote',
  'appendToNote',
  'editNote',
  'organize',
  'restoreVersion',
  'fetchAttachment',
  'createFolder',
  'renameFolder',
  'addAttachment',
  'addAttachmentInSection',
  'organizeFile',
  'replaceInNotes',
  'replaceBody',
  'trashConflictCopies',
  'syncRound',
  'status'
]);

const SHA256_HEX = /^[0-9a-f]{64}$/;

/** Códigos de error del protocolo: cerrados, sin texto libre. Los de
 *  `WriteRejectionCode` son los rechazos de la edición y la organización
 *  (`src/store/errors.ts`), que viajan tal cual. */
export type WriterSocketErrorCode =
  | 'busy_other_instance'
  | 'note_not_found'
  | 'folder_not_found'
  | 'invalid_request'
  | 'message_too_large'
  | 'internal'
  | WriteRejectionCode;

const REMOTE_LIBRARY_CODES = new Set(['note_not_found', 'folder_not_found']);

/** Estado de sync del escritor para `hebra_status` de un lector (SPEC.md §5). */
export interface WriterSyncStatus {
  lastSyncAt: string | null;
  lastSyncOutcome: string | null;
  pendingUpload: number;
  errorsByCode: Record<string, number>;
  revoked: boolean;
}

/** Lo que el escritor hace con cada operación (lo monta `src/server/forward.ts`). */
export interface WriterSocketHandlers {
  createNote(input: CreateNoteInput): Promise<CreateNoteResult>;
  /** Escribe y espera la ronda de sync (con su copia de conflicto, si la hubo). */
  appendToNote(input: AppendToNoteInput): Promise<AppendToNoteResult>;
  /** Edita, espera la ronda y devuelve el estado de sync (`hebra_edit_note`). */
  editNote(input: EditNoteInput): Promise<EditNoteOutcome>;
  /** Organiza, espera la ronda y devuelve el estado de sync. */
  organize(input: OrganizeInput): Promise<OrganizeOutcome>;
  /** Restaura una versión, espera la ronda y devuelve el estado de sync. */
  restoreVersion(input: RestoreVersionInput): Promise<EditNoteOutcome>;
  /** Trae al disco los bytes de un adjunto; nunca los devuelve. */
  fetchAttachment(input: FetchAttachmentInput): Promise<{ available: boolean }>;
  /** Crea o renombra una carpeta (D9), espera la ronda y devuelve el estado de sync. */
  createFolder(input: CreateFolderInput): Promise<FolderOutcome>;
  renameFolder(input: RenameFolderInput): Promise<FolderOutcome>;
  /** Añade un adjunto (D9), espera la ronda y devuelve el estado de sync. */
  addAttachment(input: AddAttachmentInput): Promise<AddAttachmentOutcome>;
  /** Manda un fichero suelto a la papelera o lo saca (D10), espera la ronda y devuelve el
   *  estado de sync. */
  organizeFile(input: OrganizeFileInput): Promise<FileOutcome>;
  /** `hebra_replace_in_notes` (D14): simular, una página del plan, aplicar o deshacer, en
   *  el escritor, con la privacidad del lector; aplicar y deshacer, con la ronda ya
   *  esperada. Opcional: un escritor sin él responde `invalid_request`. */
  replaceInNotes?(request: ReplaceRequest): Promise<ReplaceOutcome>;
  /** Ficheros sueltos (D15, 10 oct 2026): traer al disco los bytes de uno visible (nunca
   *  los devuelve) y reemplazar el texto de uno, con la ronda ya esperada. Opcionales: un
   *  escritor sin ellos responde `invalid_request`. */
  fetchFile?(input: FetchFileInput): Promise<{ available: boolean }>;
  replaceFileText?(input: ReplaceFileTextInput): Promise<ReplaceFileTextOutcome>;
  /** Crear, renombrar, mover o duplicar un fichero suelto (D17, 12 oct 2026), con la ronda
   *  ya esperada. Opcional: un escritor sin él responde `invalid_request`. */
  looseFileWrite?(input: LooseFileWriteInput): Promise<LooseFileOutcome>;
  /** `hebra_import_office` (C-37): convertir un Office y guardarlo, con la ronda ya esperada.
   *  Opcional: un escritor sin él responde `invalid_request` (el lector lo traduce a
   *  `writer_outdated`). */
  importOffice?(input: OfficeImportInput): Promise<OfficeImportOutcome>;
  /** Hojas y presentaciones (H-177): crear, editar con un lote o deshacer, en el escritor y con
   *  la ronda ya esperada. Opcional: un escritor sin él responde `invalid_request` (el lector lo
   *  traduce a `writer_outdated`). */
  documentOps?(request: DocumentOpsRequest): Promise<DocumentOpsOutcome>;
  /** Cambios de estado de una nota de D23, con la ronda ya esperada. Opcional: un escritor
   *  sin él responde `invalid_request`. */
  noteState?(input: NoteStateInput): Promise<NoteStateOutcome>;
  /** Mandar una carpeta a la papelera o sacarla (D29), con la ronda ya esperada. Opcional: un
   *  escritor sin él responde `invalid_request`. */
  organizeFolder?(input: FolderTrashInput): Promise<FolderOutcome>;
  /** Un ID nuevo del JDex (D18, 19 oct 2026): simular, aplicar (con la ronda ya esperada) o
   *  descartar un plan. Opcional: un escritor sin él responde `invalid_request`. */
  jdNewId?(request: JdNewIdRequest): Promise<JdNewIdOutcome>;
  /** Mover a un ID (D19, 19 oct 2026): simular, aplicar o deshacer (con la ronda ya esperada)
   *  o descartar un plan. Opcional: un escritor sin él responde `invalid_request`. */
  jdMove?(request: JdMoveRequest): Promise<JdMoveOutcome>;
  /**
   * Ficheros de trabajo (SPEC.md §13, 10 oct 2026): reescribir el cuerpo entero con la
   * base comprobada, mandar a la papelera las copias de conflicto de un lote que se
   * deshace y esperar una ronda de sync. Opcionales: un escritor que no los tiene responde
   * `invalid_request`, igual que uno de una versión anterior que no conoce la op.
   * `replaceBody` y `trashConflictCopies` NO esperan la ronda (la pide el escritor y la
   * espera `syncRound`, una vez por lote).
   */
  replaceBody?(input: ReplaceBodyInput): Promise<ReplaceBodyResult>;
  trashConflictCopies?(input: TrashConflictCopiesInput): Promise<TrashConflictCopiesResult>;
  syncRound?(): Promise<RoundWait>;
  status(): Promise<WriterSyncStatus>;
}

interface RequestEnvelope {
  id: number | string;
  op: WriterSocketOp;
  params: Record<string, unknown>;
}

type ResponseEnvelope =
  | { id: number | string | null; ok: true; result: unknown }
  | {
      id: number | string | null;
      ok: false;
      error: WriterSocketErrorCode;
      edit?: number;
      candidates?: readonly SectionRef[];
      target?: string;
      existing?: string;
      size?: StoreSizeDetail;
    };

class InvalidRequest extends Error {
  constructor() {
    super('invalid_request');
  }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseEnvelope(line: string): RequestEnvelope {
  let value: unknown;
  try {
    value = JSON.parse(line);
  } catch {
    throw new InvalidRequest();
  }
  if (!isPlainObject(value)) throw new InvalidRequest();
  const { id, op, params } = value;
  if (typeof id !== 'number' && typeof id !== 'string') throw new InvalidRequest();
  if (typeof op !== 'string' || !OPS.has(op)) throw new InvalidRequest();
  if (params !== undefined && !isPlainObject(params)) throw new InvalidRequest();
  return { id, op: op as WriterSocketOp, params: params ?? {} };
}

function isId(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= MAX_ID_LENGTH;
}

function createInputOf(params: Record<string, unknown>): CreateNoteInput {
  const { body, folderId } = params;
  if (typeof body !== 'string' || body.length > CREATE_BODY_MAX_LENGTH) throw new InvalidRequest();
  if (folderId !== null && folderId !== undefined && !isId(folderId)) throw new InvalidRequest();
  const idempotency =
    params.operationId === undefined ? {} : { operationId: operationIdOf(params.operationId) };
  return { body, folderId: folderId ?? null, ...idempotency, privacy: privacyOf(params.privacy) };
}

/** `heading`/`headingOccurrence` de `appendToNote` y `addAttachment` (D11): sin `heading`,
 *  `headingOccurrence` es `invalid_request`. */
function headingFieldsOf(
  heading: unknown,
  headingOccurrence: unknown
): { heading?: string; headingOccurrence?: number } {
  if (heading === undefined) {
    if (headingOccurrence !== undefined) throw new InvalidRequest();
    return {};
  }
  if (typeof heading !== 'string' || heading.length > HEADING_MAX_LENGTH) throw new InvalidRequest();
  if (headingOccurrence === undefined) return { heading };
  if (
    typeof headingOccurrence !== 'number' ||
    !Number.isSafeInteger(headingOccurrence) ||
    headingOccurrence < 1
  ) {
    throw new InvalidRequest();
  }
  return { heading, headingOccurrence };
}

function appendInputOf(params: Record<string, unknown>): AppendToNoteInput {
  const { id, text, heading, headingOccurrence, operationId } = params;
  if (!isId(id) || typeof text !== 'string' || text.length > APPEND_TEXT_MAX_LENGTH) {
    throw new InvalidRequest();
  }
  const privacy = privacyOf(params.privacy);
  const idempotency =
    operationId === undefined ? {} : { operationId: operationIdOf(operationId) };
  return { id, text, ...headingFieldsOf(heading, headingOccurrence), ...idempotency, privacy };
}

/** Un `operationId`: texto de 1 a `OPERATION_ID_MAX_LENGTH` caracteres. */
function operationIdOf(value: unknown): string {
  if (typeof value !== 'string' || value.length === 0 || value.length > OPERATION_ID_MAX_LENGTH) {
    throw new InvalidRequest();
  }
  return value;
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((entry) => typeof entry === 'string');
}

/** La configuración de privados del lector: obligatoria en las operaciones que la llevan
 *  (sin ella el escritor no sabría qué ocultar, y no supone la suya). */
function privacyOf(value: unknown): PrivacyConfig {
  if (!isPlainObject(value)) throw new InvalidRequest();
  const { privateFolders, privateTags } = value;
  if (!Array.isArray(privateFolders) || !privateFolders.every(isStringArray)) {
    throw new InvalidRequest();
  }
  if (!isStringArray(privateTags)) throw new InvalidRequest();
  // La memoria de las carpetas privadas del lector (A3 del audit de privacidad), opcional.
  const { knownPrivateFolderIds } = value;
  if (knownPrivateFolderIds === undefined) return { privateFolders, privateTags };
  if (!isStringArray(knownPrivateFolderIds)) throw new InvalidRequest();
  return { privateFolders, privateTags, knownPrivateFolderIds };
}

/** `operationId` y `expectedRevision` de `editNote` y `restoreVersion`. */
function revisionFieldsOf(params: Record<string, unknown>): {
  expectedRevision: string;
  operationId: string;
} {
  const { expectedRevision } = params;
  const operationId = operationIdOf(params.operationId);
  if (typeof expectedRevision !== 'string' || expectedRevision.length > REVISION_MAX_LENGTH) {
    throw new InvalidRequest();
  }
  return { expectedRevision, operationId };
}

function fetchAttachmentInputOf(params: Record<string, unknown>): FetchAttachmentInput {
  const { noteId, sha256 } = params;
  if (!isId(noteId) || typeof sha256 !== 'string' || !SHA256_HEX.test(sha256)) {
    throw new InvalidRequest();
  }
  return { noteId, sha256, privacy: privacyOf(params.privacy) };
}

function isName(value: unknown): value is string {
  return typeof value === 'string' && value.length <= MAX_NAME_INPUT_LENGTH;
}

function createFolderInputOf(params: Record<string, unknown>): CreateFolderInput {
  const { parentId, name } = params;
  if (!isId(parentId) || !isName(name)) throw new InvalidRequest();
  return { parentId, name, privacy: privacyOf(params.privacy) };
}

function renameFolderInputOf(params: Record<string, unknown>): RenameFolderInput {
  const { id, name } = params;
  if (!isId(id) || !isName(name)) throw new InvalidRequest();
  return { id, name, privacy: privacyOf(params.privacy) };
}

/** `organizeFolder` (D29): una de sus dos acciones y el id, nada más. */
function organizeFolderInputOf(params: Record<string, unknown>): FolderTrashInput {
  const { action, id } = params;
  if ((action !== 'trashFolder' && action !== 'restoreFolder') || !isId(id)) throw new InvalidRequest();
  return { action, id, privacy: privacyOf(params.privacy) };
}

/** `addAttachment` (D9): el base64 se decodifica aquí con la regla estricta de la
 *  herramienta (`decodeAttachmentBase64`); uno mal formado es `invalid_request`, y uno
 *  de más de 5 MiB, `attachment_too_large` (el rechazo de siempre del escritor). Nombre,
 *  tipo y tamaño los vuelve a comprobar `NoteWriter.addAttachment`. */
function addAttachmentInputOf(
  params: Record<string, unknown>,
  inSection: boolean
): AddAttachmentInput {
  const { id, name, dataBase64, mimeType, operationId, heading, headingOccurrence } = params;
  if (!isId(id) || !isName(name) || typeof dataBase64 !== 'string') throw new InvalidRequest();
  // Falla cerrado: `addAttachment` no admite apartado (un escritor anterior lo ignoraría y
  // pondría la referencia al final de la nota) y `addAttachmentInSection` lo exige.
  if (inSection !== (heading !== undefined)) throw new InvalidRequest();
  const section = headingFieldsOf(heading, headingOccurrence);
  if (
    mimeType !== null &&
    mimeType !== undefined &&
    (typeof mimeType !== 'string' || mimeType.length > MAX_MIME_LENGTH)
  ) {
    throw new InvalidRequest();
  }
  const validOperationId = operationIdOf(operationId);
  const privacy = privacyOf(params.privacy);
  const decoded = decodeAttachmentBase64(dataBase64);
  if (!decoded.ok) {
    if (decoded.code === 'attachment_too_large') throw writeRejected('attachment_too_large');
    throw new InvalidRequest();
  }
  return {
    id,
    name,
    bytes: decoded.bytes,
    mimeType: mimeType ?? null,
    ...section,
    operationId: validOperationId,
    privacy
  };
}

function restoreVersionInputOf(params: Record<string, unknown>): RestoreVersionInput {
  const { id, versionId } = params;
  if (!isId(id)) throw new InvalidRequest();
  if (typeof versionId !== 'number' || !Number.isSafeInteger(versionId) || versionId < 1) {
    throw new InvalidRequest();
  }
  const restore: RestoreVersionInput = {
    id,
    versionId,
    ...revisionFieldsOf(params),
    privacy: privacyOf(params.privacy)
  };
  // HS-5: una versión del historial del espacio, ya leída por el lector. Su tamaño lo acota
  // `MAX_WRITE_MESSAGE_BYTES`, como el resto del mensaje.
  const { serverVersion } = params;
  if (serverVersion !== undefined) {
    if (!isPlainObject(serverVersion) || typeof serverVersion.body !== 'string') throw new InvalidRequest();
    restore.serverVersion = { body: serverVersion.body };
  }
  return restore;
}

function editInputOf(params: Record<string, unknown>): EditNoteInput {
  const { id, edits, privacy } = params;
  if (!isId(id)) throw new InvalidRequest();
  const { expectedRevision, operationId } = revisionFieldsOf(params);
  if (!Array.isArray(edits)) throw new InvalidRequest();
  const parsed: TextEdit[] = edits.map((edit: unknown) => {
    if (!isPlainObject(edit) || typeof edit.find !== 'string' || typeof edit.replace !== 'string') {
      throw new InvalidRequest();
    }
    return { find: edit.find, replace: edit.replace };
  });
  if (!editsWithinLimits(parsed)) throw new InvalidRequest();
  return { id, edits: parsed, expectedRevision, operationId, privacy: privacyOf(privacy) };
}

function organizeInputOf(params: Record<string, unknown>): OrganizeInput {
  const privacy = privacyOf(params.privacy);
  const { id } = params;
  switch (params.action) {
    case 'moveNote':
      if (!isId(id) || !isId(params.folderId)) throw new InvalidRequest();
      return { action: 'moveNote', id, folderId: params.folderId, privacy };
    case 'setFavorite':
      if (!isId(id) || typeof params.favorite !== 'boolean') throw new InvalidRequest();
      return { action: 'setFavorite', id, favorite: params.favorite, privacy };
    case 'setArchived':
      if (!isId(id) || typeof params.archived !== 'boolean') throw new InvalidRequest();
      return { action: 'setArchived', id, archived: params.archived, privacy };
    case 'trashNote':
    case 'restoreNote':
      if (!isId(id)) throw new InvalidRequest();
      return { action: params.action, id, privacy };
    default:
      throw new InvalidRequest();
  }
}

/** `organizeFile` (D10): solo `trashFile` y `restoreFile`. Cualquier otra acción (de
 *  purga, de nota, de carpeta) es `invalid_request`, y sin `privacy` también. */
function organizeFileInputOf(params: Record<string, unknown>): OrganizeFileInput {
  const privacy = privacyOf(params.privacy);
  const { id } = params;
  switch (params.action) {
    case 'trashFile':
    case 'restoreFile':
      if (!isId(id)) throw new InvalidRequest();
      return { action: params.action, id, privacy };
    default:
      throw new InvalidRequest();
  }
}

const OFFICE_FORMATS: readonly OfficeFormat[] = ['xlsx', 'pptx', 'docx'];
const OFFICE_MODES: readonly OfficeImportMode[] = ['convert-and-keep', 'convert-only', 'keep-only'];

/** `importOffice` (C-37): los bytes van en base64 con la regla estricta de los adjuntos, así
 *  que por el socket caben 5 MiB (el mensaje máximo, `MAX_MESSAGE_BYTES`); uno mayor es
 *  `file_too_large`. Con `sourceFileId` (C-37b) pueden faltar: el escritor lee el fichero de su
 *  disco, hasta 25 MiB, con la privacidad de quien pide. Lo demás lo vuelve a comprobar `importOfficeLocal` dentro de su turno
 *  (nombre, tamaño, `operationId`, privacidad); aquí solo se acota la forma. */
function officeImportInputOf(params: Record<string, unknown>): OfficeImportInput {
  const { fileName, format, mode, preview, folderId, sourceFileId, operationId, dataBase64 } = params;
  if (!isName(fileName) || fileName.length === 0) throw new InvalidRequest();
  // Sin `dataBase64` el contenido es el del `sourceFileId`, que el escritor lee de su disco.
  // Un escritor anterior exige `dataBase64` y responde `invalid_request` (`writer_outdated`).
  if (dataBase64 === undefined ? sourceFileId === undefined : typeof dataBase64 !== 'string') {
    throw new InvalidRequest();
  }
  if (!OFFICE_FORMATS.includes(format as OfficeFormat) || !OFFICE_MODES.includes(mode as OfficeImportMode)) {
    throw new InvalidRequest();
  }
  if (typeof preview !== 'boolean' || !isId(folderId)) throw new InvalidRequest();
  if (sourceFileId !== undefined && !isId(sourceFileId)) throw new InvalidRequest();
  // Sin `operationId` solo se puede analizar: una escritura sin él no se podría reintentar.
  if (operationId === undefined && !preview) throw new InvalidRequest();
  const validOperationId = operationId === undefined ? undefined : operationIdOf(operationId);
  const privacy = privacyOf(params.privacy);
  let bytes: Uint8Array | undefined;
  if (dataBase64 !== undefined) {
    const decoded = decodeAttachmentBase64(dataBase64 as string);
    if (!decoded.ok) {
      if (decoded.code === 'attachment_too_large') throw writeRejected('file_too_large');
      throw new InvalidRequest();
    }
    bytes = decoded.bytes;
  }
  return {
    ...(bytes !== undefined ? { bytes } : {}),
    fileName,
    format: format as OfficeFormat,
    mode: mode as OfficeImportMode,
    preview,
    folderId,
    ...(sourceFileId !== undefined ? { sourceFileId } : {}),
    ...(validOperationId !== undefined ? { operationId: validOperationId } : {}),
    privacy
  };
}

const DOCUMENT_FORMATS: readonly string[] = ['ods', 'odp'];

/** Las operaciones de un lote tal como las espera `runDocumentRequest`: las valida el formato. */
type DocumentOpsInputOps = Extract<DocumentOpsRequest, { action: 'edit' }>['input']['ops'];

/** Una revisión o una disposición leídas: texto acotado, opcional. */
function optionalRevisionOf(value: unknown): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'string' || value.length === 0 || value.length > REVISION_MAX_LENGTH) {
    throw new InvalidRequest();
  }
  return value;
}

/**
 * `documentOps` (H-177). Solo la forma y los topes: la privacidad, el `operationId`, el tipo del
 * fichero y cada operación los vuelve a comprobar el escritor en sus turnos
 * (`runDocumentRequest`), y los comandos de un lote de hojas, `writerSocketHandlers` con el mismo
 * esquema que la herramienta. Otra `opsVersion` es `invalid_request`: un lote cuyo significado
 * cambió no se aplica nunca a medias.
 */
function documentOpsRequestOf(params: Record<string, unknown>): DocumentOpsRequest {
  const { opsVersion, format, action } = params;
  if (opsVersion !== DOCUMENT_OPS_VERSION) throw new InvalidRequest();
  if (typeof format !== 'string' || !DOCUMENT_FORMATS.includes(format)) throw new InvalidRequest();
  const privacy = privacyOf(params.privacy);
  const docFormat = format as DocumentOpsRequest['format'];
  if (action === 'create') {
    const { folderId, name, dataBase64 } = params;
    if (!isId(folderId) || !isName(name) || name.length === 0 || typeof dataBase64 !== 'string') {
      throw new InvalidRequest();
    }
    const operationId = operationIdOf(params.operationId);
    const decoded = decodeAttachmentBase64(dataBase64);
    if (!decoded.ok) {
      if (decoded.code === 'attachment_too_large') throw writeRejected('file_too_large');
      throw new InvalidRequest();
    }
    return { opsVersion, format: docFormat, privacy, action, operationId, folderId, name, bytes: decoded.bytes };
  }
  if (!isPlainObject(params.input)) throw new InvalidRequest();
  const input = params.input;
  if (!isId(input.id)) throw new InvalidRequest();
  const operationId = operationIdOf(input.operationId);
  if (action === 'undo') {
    const undoOperationId = operationIdOf(input.undoOperationId);
    return { opsVersion, format: docFormat, privacy, action, input: { id: input.id, operationId, undoOperationId } };
  }
  if (action !== 'edit') throw new InvalidRequest();
  const { ops, dryRun } = input;
  if (!Array.isArray(ops) || ops.length === 0 || ops.length > EDIT_OPS_MAX) throw new InvalidRequest();
  // El lote ya pasó el tope en el lector; aquí se vuelve a medir con el margen de su envoltorio.
  if (JSON.stringify(ops).length > EDIT_OPS_MAX_BYTES * 2) throw new InvalidRequest();
  if (dryRun !== undefined && typeof dryRun !== 'boolean') throw new InvalidRequest();
  const expectedRevision = optionalRevisionOf(input.expectedRevision);
  const expectedLayout = optionalRevisionOf(input.expectedLayout);
  return {
    opsVersion,
    format: docFormat,
    privacy,
    action,
    input: {
      id: input.id,
      operationId,
      ops: ops as DocumentOpsInputOps,
      ...(expectedRevision !== undefined ? { expectedRevision } : {}),
      ...(expectedLayout !== undefined ? { expectedLayout } : {}),
      ...(dryRun === true ? { dryRun: true } : {})
    }
  };
}

/** `fetchFile` (D15): solo el id del fichero; el escritor decide qué bytes con su filtro. */
function fetchFileInputOf(params: Record<string, unknown>): FetchFileInput {
  const { id } = params;
  if (!isId(id)) throw new InvalidRequest();
  return { id, privacy: privacyOf(params.privacy) };
}

/** `replaceFileText` (D15): `text` O `undoOperationId`, exactamente uno. El escritor vuelve
 *  a comprobar el texto (codificable, sin NUL y dentro del tope) y el SHA-256 esperado. */
function replaceFileTextInputOf(params: Record<string, unknown>): ReplaceFileTextInput {
  const { id, expectedSha256, text, undoOperationId } = params;
  if (!isId(id) || typeof expectedSha256 !== 'string' || !SHA256_HEX.test(expectedSha256)) {
    throw new InvalidRequest();
  }
  const operationId = operationIdOf(params.operationId);
  const privacy = privacyOf(params.privacy);
  if (text !== undefined && undoOperationId === undefined) {
    // Unidades UTF-16: nunca más que los bytes UTF-8 del tope.
    if (typeof text !== 'string' || text.length > FILE_TEXT_REPLACE_MAX_BYTES) {
      throw new InvalidRequest();
    }
    return { id, expectedSha256, text, operationId, privacy };
  }
  if (text === undefined && undoOperationId !== undefined) {
    return { id, expectedSha256, undoOperationId: operationIdOf(undoOperationId), operationId, privacy };
  }
  throw new InvalidRequest();
}

/**
 * `looseFileWrite` (D17): una de las cuatro acciones, con sus campos y nada más (otra
 * acción, de purga incluida, es `invalid_request`). El escritor vuelve a comprobar el
 * nombre, la extensión y el texto con las mismas reglas que la herramienta.
 */
function looseFileWriteInputOf(params: Record<string, unknown>): LooseFileWriteInput {
  const privacy = privacyOf(params.privacy);
  const operationId = operationIdOf(params.operationId);
  const { id, name, folderId, text } = params;
  const nameOf = (value: unknown): string => {
    if (typeof value !== 'string' || value.length > MAX_FILE_NAME_LENGTH) throw new InvalidRequest();
    return value;
  };
  switch (params.action) {
    case 'createFile':
      if (!isId(folderId)) throw new InvalidRequest();
      // Unidades UTF-16: nunca más que los bytes UTF-8 del tope.
      if (typeof text !== 'string' || text.length > FILE_TEXT_REPLACE_MAX_BYTES) throw new InvalidRequest();
      return { action: 'createFile', folderId, name: nameOf(name), text, operationId, privacy };
    case 'renameFile':
      if (!isId(id)) throw new InvalidRequest();
      return { action: 'renameFile', id, name: nameOf(name), operationId, privacy };
    case 'moveFile':
      if (!isId(id) || !isId(folderId)) throw new InvalidRequest();
      return { action: 'moveFile', id, folderId, operationId, privacy };
    case 'duplicateFile':
      if (!isId(id) || (folderId !== undefined && !isId(folderId))) throw new InvalidRequest();
      return {
        action: 'duplicateFile',
        id,
        name: nameOf(name),
        ...(folderId !== undefined ? { folderId } : {}),
        operationId,
        privacy
      };
    default:
      throw new InvalidRequest();
  }
}

/** `noteState` (D23): una de sus acciones, con sus campos y nada más; la revisión es
 *  obligatoria en mover, mandar a la papelera y sacar (sin ella van por `organize`). */
function noteStateInputOf(params: Record<string, unknown>): NoteStateInput {
  const privacy = privacyOf(params.privacy);
  const { id, folderId, hidden, expectedRevision } = params;
  if (!isId(id)) throw new InvalidRequest();
  const revision = (): string => {
    if (typeof expectedRevision !== 'string' || expectedRevision.length > REVISION_MAX_LENGTH) {
      throw new InvalidRequest();
    }
    return expectedRevision;
  };
  switch (params.action) {
    case 'moveNote':
      if (!isId(folderId)) throw new InvalidRequest();
      return { action: 'moveNote', id, folderId, expectedRevision: revision(), privacy };
    case 'trashNote':
    case 'restoreNote':
      return { action: params.action, id, expectedRevision: revision(), privacy };
    case 'setHidden':
      if (typeof hidden !== 'boolean') throw new InvalidRequest();
      return { action: 'setHidden', id, hidden, privacy };
    case 'clearConflict':
      return { action: 'clearConflict', id, privacy };
    default:
      throw new InvalidRequest();
  }
}

/**
 * `jdNewId` (D18): `simulate` `{category, title, systemId?, createFolder?, jdexFolderId?,
 * templatesFolderId?}`, `apply` `{planId, operationId}` o `discard` `{planId}` (interno: la
 * simulación que la puerta final del lector descartó). El plan nunca viaja: solo su id. El
 * escritor vuelve a comprobar todo con el motor.
 */
function jdNewIdRequestOf(params: Record<string, unknown>): JdNewIdRequest {
  const privacy = privacyOf(params.privacy);
  switch (params.mode) {
    case 'simulate': {
      const { category, title, systemId, createFolder, jdexFolderId, templatesFolderId } = params;
      if (typeof category !== 'string' || category.length === 0 || category.length > 16) throw new InvalidRequest();
      if (typeof title !== 'string' || title.length > JD_TITLE_MAX_LENGTH) throw new InvalidRequest();
      if (systemId !== undefined && (typeof systemId !== 'string' || systemId.length > 16)) throw new InvalidRequest();
      if (createFolder !== undefined && typeof createFolder !== 'boolean') throw new InvalidRequest();
      if (jdexFolderId !== undefined && !isId(jdexFolderId)) throw new InvalidRequest();
      if (templatesFolderId !== undefined && !isId(templatesFolderId)) throw new InvalidRequest();
      return {
        mode: 'simulate',
        category,
        title,
        ...(systemId !== undefined ? { systemId } : {}),
        ...(createFolder !== undefined ? { createFolder } : {}),
        ...(jdexFolderId !== undefined ? { jdexFolderId } : {}),
        ...(templatesFolderId !== undefined ? { templatesFolderId } : {}),
        privacy
      };
    }
    case 'apply':
      return {
        mode: 'apply',
        planId: boundedText(params.planId, JD_PLAN_ID_MAX_LENGTH),
        operationId: operationIdOf(params.operationId),
        privacy
      };
    case 'discard':
      return { mode: 'discard', planId: boundedText(params.planId, JD_PLAN_ID_MAX_LENGTH), privacy };
    default:
      throw new InvalidRequest();
  }
}

/**
 * `jdMove` (D19): `simulate` `{source: {kind, id}, toId, subfolder?, as?, systemId?,
 * jdexFolderId?}`, `apply` y `undo` `{planId, operationId}` o `discard` `{planId}`. El plan
 * nunca viaja: solo su id. El escritor vuelve a comprobar todo con el motor.
 */
function jdMoveRequestOf(params: Record<string, unknown>): JdMoveRequest {
  const privacy = privacyOf(params.privacy);
  const text = (value: unknown, max: number): string => {
    if (typeof value !== 'string' || value.length > max) throw new InvalidRequest();
    return value;
  };
  switch (params.mode) {
    case 'simulate': {
      const { source, toId, subfolder, as, systemId, jdexFolderId } = params;
      if (!isPlainObject(source) || !isId(source.id)) throw new InvalidRequest();
      if (source.kind !== 'note' && source.kind !== 'file' && source.kind !== 'folder') throw new InvalidRequest();
      if (jdexFolderId !== undefined && !isId(jdexFolderId)) throw new InvalidRequest();
      return {
        mode: 'simulate',
        source: { kind: source.kind, id: source.id },
        toId: text(toId, 32),
        ...(subfolder !== undefined ? { subfolder: text(subfolder, JD_MOVE_NAME_MAX_LENGTH) } : {}),
        ...(as !== undefined ? { as: text(as, JD_MOVE_NAME_MAX_LENGTH) } : {}),
        ...(systemId !== undefined ? { systemId: text(systemId, 16) } : {}),
        ...(typeof jdexFolderId === 'string' ? { jdexFolderId } : {}),
        privacy
      };
    }
    case 'apply':
    case 'undo':
      return {
        mode: params.mode,
        planId: boundedText(params.planId, JD_PLAN_ID_MAX_LENGTH),
        operationId: operationIdOf(params.operationId),
        privacy
      };
    case 'discard':
      return { mode: 'discard', planId: boundedText(params.planId, JD_PLAN_ID_MAX_LENGTH), privacy };
    default:
      throw new InvalidRequest();
  }
}

/** Un entero en `[min, max]`. */
function boundedInt(value: unknown, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < min || value > max) {
    throw new InvalidRequest();
  }
  return value;
}

/** Texto acotado (un cursor, un `planId`, un patrón): ni vacío ni más largo que `max`. */
function boundedText(value: unknown, max: number): string {
  if (typeof value !== 'string' || value.length === 0 || value.length > max) throw new InvalidRequest();
  return value;
}

/** Un cursor de `hebra_replace_in_notes` (el escritor lo descifra y lo vuelve a validar). */
const REPLACE_CURSOR_MAX_LENGTH = 2_048;

/** El ámbito de una simulación: carpeta, `subfolders`, etiqueta e ids, todos opcionales. */
function replaceScopeOf(value: unknown): ReplaceScope {
  if (!isPlainObject(value)) throw new InvalidRequest();
  const { folder, subfolders, tag, ids } = value;
  const scope: ReplaceScope = {};
  if (folder !== undefined) {
    if (!isName(folder)) throw new InvalidRequest();
    scope.folder = folder;
  }
  if (subfolders !== undefined) {
    if (typeof subfolders !== 'boolean') throw new InvalidRequest();
    scope.subfolders = subfolders;
  }
  if (tag !== undefined) {
    if (!isName(tag)) throw new InvalidRequest();
    scope.tag = tag;
  }
  if (ids !== undefined) {
    if (!Array.isArray(ids) || ids.length > REPLACE_SCOPE_MAX_IDS || !ids.every(isId)) throw new InvalidRequest();
    scope.ids = ids as string[];
  }
  return scope;
}

/** `replaceInNotes` (D14): la petición de cada modo con sus topes; el escritor vuelve a
 *  comprobar el patrón, el reemplazo y los cursores. Un campo de otro modo no viaja: se
 *  ignora. */
function replaceRequestOf(params: Record<string, unknown>): ReplaceRequest {
  const privacy = privacyOf(params.privacy);
  switch (params.mode) {
    case 'simulate': {
      const { pattern, regex, caseSensitive, replacement, after } = params;
      if (typeof regex !== 'boolean' || typeof caseSensitive !== 'boolean') throw new InvalidRequest();
      if (typeof replacement !== 'string' || replacement.length > REPLACEMENT_MAX_CHARS) throw new InvalidRequest();
      const request: Extract<ReplaceRequest, { mode: 'simulate' }> = {
        mode: 'simulate',
        pattern: boundedText(pattern, GREP_PATTERN_MAX_CHARS),
        regex,
        caseSensitive,
        replacement,
        scope: replaceScopeOf(params.scope),
        maxNotes: boundedInt(params.maxNotes, 1, 1_000),
        limit: boundedInt(params.limit, 1, 1_000),
        privacy
      };
      if (after !== undefined) request.after = boundedText(after, REPLACE_CURSOR_MAX_LENGTH);
      return request;
    }
    case 'preview':
      return {
        mode: 'preview',
        planId: boundedText(params.planId, PLAN_ID_MAX_LENGTH),
        cursor: boundedText(params.cursor, REPLACE_CURSOR_MAX_LENGTH),
        limit: boundedInt(params.limit, 1, 1_000),
        privacy
      };
    case 'apply':
      return {
        mode: 'apply',
        planId: boundedText(params.planId, PLAN_ID_MAX_LENGTH),
        operationId: operationIdOf(params.operationId),
        privacy
      };
    case 'undo':
      return { mode: 'undo', planId: boundedText(params.planId, PLAN_ID_MAX_LENGTH), privacy };
    case 'discard':
      // Interno: el plan de una simulación que la puerta final del lector descartó.
      return { mode: 'discard', planId: boundedText(params.planId, PLAN_ID_MAX_LENGTH), privacy };
    default:
      throw new InvalidRequest();
  }
}

/** `replaceBody` (ficheros de trabajo, SPEC.md §13): el cuerpo con la cota del de una nota
 *  (como `createNote`; el tope en bytes, con el tamaño, lo da el escritor), la base que se
 *  sacó (SHA-256 y `local_seq`) y qué hacer con un conflicto. */
function replaceBodyInputOf(params: Record<string, unknown>): ReplaceBodyInput {
  const { id, body, baseBodySha256, onConflict } = params;
  if (!isId(id) || typeof body !== 'string' || body.length > CREATE_BODY_MAX_LENGTH) {
    throw new InvalidRequest();
  }
  if (typeof baseBodySha256 !== 'string' || !SHA256_HEX.test(baseBodySha256)) throw new InvalidRequest();
  if (onConflict !== 'copy' && onConflict !== 'reject') throw new InvalidRequest();
  return { id, body, baseBodySha256, onConflict, privacy: privacyOf(params.privacy) };
}

/** `trashConflictCopies` (SPEC.md §13): solo copias de conflicto de `originalId` con ese
 *  cuerpo. */
function trashConflictCopiesInputOf(params: Record<string, unknown>): TrashConflictCopiesInput {
  const { originalId, bodySha256, copyId, notBefore, exclude } = params;
  if (!isId(originalId) || typeof bodySha256 !== 'string' || !SHA256_HEX.test(bodySha256)) {
    throw new InvalidRequest();
  }
  if (copyId !== undefined && !isId(copyId)) throw new InvalidRequest();
  if (notBefore !== undefined && (typeof notBefore !== 'number' || !Number.isSafeInteger(notBefore) || notBefore < 0)) {
    throw new InvalidRequest();
  }
  if (exclude !== undefined && (!Array.isArray(exclude) || exclude.length > MAX_EXCLUDED_COPIES || !exclude.every(isId))) {
    throw new InvalidRequest();
  }
  const privacy = privacyOf(params.privacy);
  return {
    originalId,
    bodySha256,
    ...(copyId === undefined ? {} : { copyId }),
    ...(notBefore === undefined ? {} : { notBefore }),
    ...(exclude === undefined ? {} : { exclude: exclude as string[] }),
    privacy
  };
}

/** Código cerrado de un fallo del escritor; nunca el mensaje. */
function errorCodeOf(error: unknown): WriterSocketErrorCode {
  if (error instanceof InvalidRequest) return 'invalid_request';
  if (isBusyOtherInstance(error)) return 'busy_other_instance';
  if (error instanceof StoreError && isWriteRejectionCode(error.code)) return error.code;
  if (error instanceof LibraryError && REMOTE_LIBRARY_CODES.has(error.code)) {
    return error.code as WriterSocketErrorCode;
  }
  return 'internal';
}

/** Índice de la sustitución que falló, si el rechazo lo trae. */
function editIndexOf(error: unknown): number | undefined {
  return error instanceof StoreError ? error.editIndex : undefined;
}

/** Candidatos de `ambiguous_heading`, si el rechazo los trae. */
function candidatesOf(error: unknown): readonly SectionRef[] | undefined {
  return error instanceof StoreError ? error.candidates : undefined;
}

/** Lo que nombra el registro de `operation_id_reused`, si el rechazo lo trae. */
function operationTargetOf(error: unknown): string | undefined {
  return error instanceof StoreError ? error.operationTarget : undefined;
}

function errnoOf(error: unknown): string {
  const code = (error as NodeJS.ErrnoException | null)?.code;
  return typeof code === 'string' ? code : 'unknown';
}

function inodeOf(path: string): number | null {
  try {
    return statSync(path).ino;
  } catch {
    return null;
  }
}

/**
 * Una conexión sin petición en curso que pasa este tiempo sin mandar nada se cierra (B4
 * del audit de robustez, 10 oct 2026): un cliente que conecta y calla, o que deja una
 * línea a medias, retenía la conexión (y hasta `MAX_MESSAGE_BYTES` de línea pendiente)
 * para siempre. El lector de verdad manda su línea nada más conectar; mientras el
 * escritor atiende una petición (hasta `FORWARD_TIMEOUT_MS` del lector) el plazo no corre.
 */
export const WRITER_SOCKET_IDLE_MS = 30_000;

export interface WriterSocketServerOptions {
  /** Ruta del socket (`<dataDir>/writer.sock`). */
  path: string;
  handlers: WriterSocketHandlers;
  /** Tope por línea (tests). Por defecto, `MAX_MESSAGE_BYTES`. */
  maxMessageBytes?: number;
  /** Plazo de una conexión ociosa (tests). Por defecto, `WRITER_SOCKET_IDLE_MS`. */
  idleTimeoutMs?: number;
}

/**
 * El lado del escritor. Se crea con `WriterSocketServer.listen` SOLO teniendo el
 * bloqueo; `close` lo cierra y borra el fichero si sigue siendo el suyo.
 */
export class WriterSocketServer {
  private readonly connections = new Set<Socket>();
  private readonly server: Server;
  private inode: number | null = null;
  private closed = false;
  private readonly onExit = (): void => this.unlinkIfOurs();

  private constructor(
    readonly path: string,
    handlers: WriterSocketHandlers,
    maxBytes: number,
    idleMs: number
  ) {
    this.server = createServer((socket) => this.accept(socket, handlers, maxBytes, idleMs));
  }

  static async listen(options: WriterSocketServerOptions): Promise<WriterSocketServer> {
    const { path } = options;
    const holder = new WriterSocketServer(
      path,
      options.handlers,
      options.maxMessageBytes ?? MAX_MESSAGE_BYTES,
      options.idleTimeoutMs ?? WRITER_SOCKET_IDLE_MS
    );
    const { server } = holder;
    // `bind` en una ruta temporal y `rename` a `writer.sock`, por dos motivos:
    // - libuv borra al cerrar el servidor la ruta en la que hizo `bind`, sin mirar de
    //   quién es. Si fuera `writer.sock`, un escritor que suelta el papel se llevaría el
    //   socket del escritor nuevo. Así borra la temporal, que ya no existe, y
    //   `writer.sock` solo lo borra `unlinkIfOurs` (mismo inodo).
    // - `rename` sustituye de forma atómica el `writer.sock` de un escritor muerto
    //   (SIGKILL, sin limpieza): quien llama tiene el bloqueo, así que ese fichero no es
    //   de nadie vivo. Y el socket ya está en 0600 antes de aparecer con su nombre.
    const bindPath = join(dirname(path), `.ws-${randomBytes(4).toString('hex')}`);
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      // El `bind` de un socket Unix ocurre dentro de `listen`, de forma síncrona: el
      // umask solo afecta a esta llamada. En un worker thread `process.umask` lanza;
      // entonces queda el `chmod` de después (y el 0700 del directorio).
      let previous: number | null = null;
      try {
        previous = process.umask(0o177);
      } catch {
        previous = null;
      }
      try {
        server.listen(bindPath, () => {
          server.removeListener('error', reject);
          resolve();
        });
      } finally {
        if (previous !== null) process.umask(previous);
      }
    });
    try {
      chmodSync(bindPath, 0o600);
      renameSync(bindPath, path);
    } catch (error) {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      throw error;
    }
    // Un servidor escuchando no mantiene vivo el proceso: lo mantiene el transporte MCP.
    // Sin esto, un escritor cuya sesión cerró stdin seguiría vivo con el bloqueo.
    server.unref();
    holder.inode = inodeOf(path);
    process.once('exit', holder.onExit);
    logEvent({ event: 'writer.socket', result: 'listening' });
    return holder;
  }

  private accept(
    socket: Socket,
    handlers: WriterSocketHandlers,
    maxBytes: number,
    idleMs: number
  ): void {
    if (this.closed) {
      socket.destroy();
      return;
    }
    this.connections.add(socket);
    socket.once('close', () => this.connections.delete(socket));
    socket.on('error', () => undefined);
    // Conexión ociosa (B4): sin petición en curso, `idleMs` sin datos la cierra. Mientras
    // hay una en curso el plazo se apaga (`pump`), para no cortar una escritura larga.
    socket.setTimeout(idleMs);
    socket.on('timeout', () => {
      if (!busy) socket.destroy();
    });
    let pending: Buffer[] = [];
    let pendingBytes = 0;
    const reject = (error: WriterSocketErrorCode): void => {
      logEvent({ event: 'writer.socket.request', outcome: 'rejected', code: error });
      socket.end(`${JSON.stringify({ id: null, ok: false, error } satisfies ResponseEnvelope)}\n`);
    };
    // Como mucho UNA petición en vuelo por conexión: las líneas se atienden en orden y,
    // mientras haya una en curso o en cola, la conexión deja de leer (`pause`). Así una
    // conexión no acumula N mensajes de hasta `maxBytes` (7 MB desde D9) en memoria: lo
    // que el cliente siga mandando espera en el búfer del socket del sistema, y lo único
    // que puede quedar en cola son las líneas que ya venían en el mismo trozo leído.
    const queue: RequestEnvelope[] = [];
    let busy = false;
    const pump = async (): Promise<void> => {
      if (busy) return;
      busy = true;
      socket.setTimeout(0);
      try {
        while (queue.length > 0 && !socket.destroyed) {
          await this.dispatch(socket, queue.shift()!, handlers);
        }
      } finally {
        busy = false;
      }
      if (!socket.destroyed) {
        socket.setTimeout(idleMs);
        socket.resume();
      }
    };
    socket.on('data', (chunk: Buffer) => {
      let start = 0;
      for (let index = chunk.indexOf(0x0a); index !== -1; index = chunk.indexOf(0x0a, start)) {
        const part = chunk.subarray(start, index);
        if (pendingBytes + part.length > maxBytes) {
          reject('message_too_large');
          socket.removeAllListeners('data');
          return;
        }
        const line = Buffer.concat([...pending, part]).toString('utf8');
        pending = [];
        pendingBytes = 0;
        start = index + 1;
        let envelope: RequestEnvelope;
        try {
          envelope = parseEnvelope(line);
        } catch {
          reject('invalid_request');
          socket.removeAllListeners('data');
          return;
        }
        queue.push(envelope);
      }
      const rest = chunk.subarray(start);
      if (pendingBytes + rest.length > maxBytes) {
        reject('message_too_large');
        socket.removeAllListeners('data');
        return;
      }
      if (rest.length > 0) {
        pending.push(rest);
        pendingBytes += rest.length;
      }
      if (queue.length > 0) {
        socket.pause();
        void pump();
      }
    });
  }

  private async dispatch(
    socket: Socket,
    envelope: RequestEnvelope,
    handlers: WriterSocketHandlers
  ): Promise<void> {
    let response: ResponseEnvelope;
    try {
      let result: unknown;
      switch (envelope.op) {
        case 'createNote':
          result = await handlers.createNote(createInputOf(envelope.params));
          break;
        case 'appendToNote':
          result = await handlers.appendToNote(appendInputOf(envelope.params));
          break;
        case 'editNote':
          result = await handlers.editNote(editInputOf(envelope.params));
          break;
        case 'organize':
          result = await handlers.organize(organizeInputOf(envelope.params));
          break;
        case 'restoreVersion':
          result = await handlers.restoreVersion(restoreVersionInputOf(envelope.params));
          break;
        case 'fetchAttachment':
          result = await handlers.fetchAttachment(fetchAttachmentInputOf(envelope.params));
          break;
        case 'createFolder':
          result = await handlers.createFolder(createFolderInputOf(envelope.params));
          break;
        case 'renameFolder':
          result = await handlers.renameFolder(renameFolderInputOf(envelope.params));
          break;
        case 'addAttachment':
          result = await handlers.addAttachment(addAttachmentInputOf(envelope.params, false));
          break;
        case 'addAttachmentInSection':
          result = await handlers.addAttachment(addAttachmentInputOf(envelope.params, true));
          break;
        case 'organizeFile':
          result = await handlers.organizeFile(organizeFileInputOf(envelope.params));
          break;
        case 'replaceInNotes': {
          const input = replaceRequestOf(envelope.params);
          if (!handlers.replaceInNotes) throw new InvalidRequest();
          result = await handlers.replaceInNotes(input);
          break;
        }
        case 'fetchFile': {
          const input = fetchFileInputOf(envelope.params);
          if (!handlers.fetchFile) throw new InvalidRequest();
          result = await handlers.fetchFile(input);
          break;
        }
        case 'replaceFileText': {
          const input = replaceFileTextInputOf(envelope.params);
          if (!handlers.replaceFileText) throw new InvalidRequest();
          result = await handlers.replaceFileText(input);
          break;
        }
        case 'looseFileWrite': {
          const input = looseFileWriteInputOf(envelope.params);
          if (!handlers.looseFileWrite) throw new InvalidRequest();
          result = await handlers.looseFileWrite(input);
          break;
        }
        case 'renameFileRelinking': {
          const input = looseFileWriteInputOf(envelope.params);
          if (input.action !== 'renameFile' || !handlers.looseFileWrite) throw new InvalidRequest();
          result = await handlers.looseFileWrite(input);
          break;
        }
        case 'importOffice': {
          const input = officeImportInputOf(envelope.params);
          if (!handlers.importOffice) throw new InvalidRequest();
          result = await handlers.importOffice(input);
          break;
        }
        case 'documentOps': {
          const input = documentOpsRequestOf(envelope.params);
          if (!handlers.documentOps) throw new InvalidRequest();
          result = await handlers.documentOps(input);
          break;
        }
        case 'noteState': {
          const input = noteStateInputOf(envelope.params);
          if (!handlers.noteState) throw new InvalidRequest();
          result = await handlers.noteState(input);
          break;
        }
        case 'organizeFolder': {
          const input = organizeFolderInputOf(envelope.params);
          if (!handlers.organizeFolder) throw new InvalidRequest();
          result = await handlers.organizeFolder(input);
          break;
        }
        case 'jdNewId': {
          const input = jdNewIdRequestOf(envelope.params);
          if (!handlers.jdNewId) throw new InvalidRequest();
          result = await handlers.jdNewId(input);
          break;
        }
        case 'jdMove': {
          const input = jdMoveRequestOf(envelope.params);
          if (!handlers.jdMove) throw new InvalidRequest();
          result = await handlers.jdMove(input);
          break;
        }
        case 'replaceBody': {
          const input = replaceBodyInputOf(envelope.params);
          if (!handlers.replaceBody) throw new InvalidRequest();
          result = await handlers.replaceBody(input);
          break;
        }
        case 'trashConflictCopies': {
          const input = trashConflictCopiesInputOf(envelope.params);
          if (!handlers.trashConflictCopies) throw new InvalidRequest();
          result = await handlers.trashConflictCopies(input);
          break;
        }
        case 'syncRound':
          if (!handlers.syncRound) throw new InvalidRequest();
          result = await handlers.syncRound();
          break;
        case 'status':
          result = await handlers.status();
          break;
      }
      response = { id: envelope.id, ok: true, result };
      logEvent({ event: 'writer.socket.request', op: envelope.op, outcome: 'ok' });
    } catch (error) {
      const code = errorCodeOf(error);
      const edit = editIndexOf(error);
      const candidates = candidatesOf(error);
      const target = operationTargetOf(error);
      const existing = error instanceof StoreError ? error.existingId : undefined;
      response = { id: envelope.id, ok: false, error: code };
      if (edit !== undefined) response.edit = edit;
      if (candidates !== undefined) response.candidates = candidates;
      if (target !== undefined) response.target = target;
      if (existing !== undefined) response.existing = existing;
      if (error instanceof StoreError && error.size !== undefined) response.size = error.size;
      logEvent({ event: 'writer.socket.request', op: envelope.op, outcome: 'error', code });
    }
    if (!socket.destroyed && socket.writable) socket.write(`${JSON.stringify(response)}\n`);
  }

  /** Deja de aceptar, corta las conexiones abiertas y borra el socket si es el suyo. */
  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    process.removeListener('exit', this.onExit);
    for (const socket of this.connections) socket.destroy();
    await new Promise<void>((resolve) => this.server.close(() => resolve()));
    this.unlinkIfOurs();
    logEvent({ event: 'writer.socket', result: 'closed' });
  }

  /** Síncrono: vale dentro de un manejador de `exit`. */
  private unlinkIfOurs(): void {
    if (this.inode === null || inodeOf(this.path) !== this.inode) return;
    try {
      unlinkSync(this.path);
    } catch {
      // Ya no estaba.
    }
  }
}

/** Por qué no se pudo hablar con el escritor. */
export type WriterUnavailableReason =
  /** No hay `writer.sock`: no hay escritor, o murió y aún no se recuperó el huérfano. */
  | 'no_socket'
  /** Hay fichero pero nadie escucha (escritor muerto con SIGKILL) u otro fallo al conectar. */
  | 'refused'
  /** Conectó pero no respondió a tiempo. */
  | 'timeout'
  /** La conexión se cerró tras enviar la petición y sin respuesta: puede que el escritor
   *  la ejecutara antes de morir. */
  | 'closed'
  /** Respondió algo que no es el protocolo. */
  | 'protocol';

export class WriterUnavailableError extends Error {
  constructor(readonly reason: WriterUnavailableReason) {
    super(`writer_unavailable:${reason}`);
    this.name = 'WriterUnavailableError';
  }
}

export function isWriterUnavailable(error: unknown): error is WriterUnavailableError {
  return error instanceof WriterUnavailableError;
}

/** El escritor respondió con un error que no tiene traducción propia aquí. */
export class WriterRemoteError extends Error {
  constructor(readonly code: WriterSocketErrorCode) {
    super(code);
    this.name = 'WriterRemoteError';
  }
}

/** Traduce el código remoto al mismo error que habría lanzado una escritura local, para
 *  que `mapWriteError` (`src/server/tools/write-errors.ts`) no distinga el camino. */
function remoteError(
  code: WriterSocketErrorCode,
  edit?: number,
  candidates?: readonly SectionRef[],
  target?: string,
  existing?: string,
  size?: StoreSizeDetail
): Error {
  if (code === 'busy_other_instance') return busyOtherInstance();
  if (REMOTE_LIBRARY_CODES.has(code)) return new LibraryError(code);
  if (isWriteRejectionCode(code)) {
    return new StoreError(
      code,
      edit,
      code === 'ambiguous_heading' ? candidates : undefined,
      code === 'operation_id_reused' ? target : undefined,
      code === 'file_exists' ? existing : undefined,
      code === 'invalid_input' ? size : undefined
    );
  }
  return new WriterRemoteError(code);
}

/** El `size` de una respuesta de error: un campo corto y dos enteros no negativos, o nada. */
function sizeOf(value: unknown): StoreSizeDetail | undefined {
  if (!isPlainObject(value)) return undefined;
  const { field, limit, received } = value;
  const count = (n: unknown): n is number => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0;
  if (typeof field !== 'string' || !/^[A-Za-z]{1,32}$/u.test(field) || !count(limit) || !count(received)) return undefined;
  return { field, limit, received };
}

const KNOWN_ERROR_CODES = new Set<WriterSocketErrorCode>([
  'busy_other_instance',
  'note_not_found',
  'folder_not_found',
  'invalid_request',
  'message_too_large',
  'internal',
  ...WRITE_REJECTION_CODES
]);

/** Candidatos que llegan del escritor, validados (no se fía de su forma); los que no
 *  casan se descartan. */
function sectionRefsOf(value: unknown): SectionRef[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const refs: SectionRef[] = [];
  for (const entry of value.slice(0, 50)) {
    if (
      isPlainObject(entry) &&
      typeof entry.heading === 'string' &&
      entry.heading.length <= HEADING_PROOF_MAX_CHARS &&
      Number.isSafeInteger(entry.level) &&
      Number.isSafeInteger(entry.line) &&
      Number.isSafeInteger(entry.occurrence)
    ) {
      refs.push({
        heading: entry.heading,
        level: entry.level as number,
        line: entry.line as number,
        occurrence: entry.occurrence as number
      });
    }
  }
  return refs;
}

let nextRequestId = 1;

/**
 * El lado del lector: una conexión por petición. Resuelve con `result`; rechaza con
 * `WriterUnavailableError` si no se pudo hablar con el escritor, o con el error
 * traducido de `remoteError` si el escritor respondió que no.
 */
export function requestWriter(
  path: string,
  op: WriterSocketOp,
  params: Record<string, unknown>,
  timeoutMs: number
): Promise<unknown> {
  const id = nextRequestId++;
  return new Promise((resolve, reject) => {
    let settled = false;
    let sent = false;
    let buffered = '';
    const socket = createConnection(path);
    const finish = (outcome: { value: unknown } | { error: Error }): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      socket.destroy();
      if ('error' in outcome) reject(outcome.error);
      else resolve(outcome.value);
    };
    const timer = setTimeout(() => finish({ error: new WriterUnavailableError('timeout') }), timeoutMs);
    socket.setEncoding('utf8');
    socket.once('connect', () => {
      sent = true;
      socket.write(`${JSON.stringify({ id, op, params })}\n`);
    });
    socket.on('error', (error) => {
      if (sent) {
        finish({ error: new WriterUnavailableError('closed') });
        return;
      }
      const reason = errnoOf(error) === 'ENOENT' ? 'no_socket' : 'refused';
      finish({ error: new WriterUnavailableError(reason) });
    });
    socket.once('close', () => {
      finish({ error: new WriterUnavailableError(sent ? 'closed' : 'refused') });
    });
    socket.on('data', (chunk: string) => {
      buffered += chunk;
      const newline = buffered.indexOf('\n');
      if (newline === -1) {
        if (buffered.length > MAX_RESPONSE_BYTES) {
          finish({ error: new WriterUnavailableError('protocol') });
        }
        return;
      }
      let response: unknown;
      try {
        response = JSON.parse(buffered.slice(0, newline));
      } catch {
        finish({ error: new WriterUnavailableError('protocol') });
        return;
      }
      // `id: null` = el escritor rechazó la línea entera (demasiado grande o ilegible)
      // antes de poder leer su `id`: es una respuesta, no un escritor caído.
      if (!isPlainObject(response) || (response.id !== id && response.id !== null)) {
        finish({ error: new WriterUnavailableError('protocol') });
        return;
      }
      if (response.ok === true && response.id === id) {
        finish({ value: response.result });
        return;
      }
      const code = response.error as WriterSocketErrorCode;
      const edit =
        typeof response.edit === 'number' && Number.isSafeInteger(response.edit) && response.edit >= 0
          ? response.edit
          : undefined;
      const target =
        typeof response.target === 'string' && response.target.length > 0 && response.target.length <= MAX_ID_LENGTH
          ? response.target
          : undefined;
      const existing =
        typeof response.existing === 'string' && response.existing.length > 0 && response.existing.length <= MAX_ID_LENGTH
          ? response.existing
          : undefined;
      finish({
        error: remoteError(
          KNOWN_ERROR_CODES.has(code) ? code : 'internal',
          edit,
          sectionRefsOf(response.candidates),
          target,
          existing,
          sizeOf(response.size)
        )
      });
    });
  });
}
