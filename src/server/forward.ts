/**
 * Escrituras desde cualquier sesión (SPEC.md §8): una instancia lectora reenvía sus
 * escrituras al escritor único por `writer.sock` (`src/ipc/writer-socket.ts`), y toma el
 * relevo si el escritor ya no está.
 *
 * Lado del lector, `buildRoutedWriteContext`: un `WriteContext` que
 * - en el escritor, escribe en local, como siempre;
 * - en un lector, reenvía `createNote`, `appendToNote`, `editNote`, `organize` (que
 *   incluye mandar a la papelera y sacar de ella), `restoreVersion`, desde D9 (3 oct
 *   2026), `createFolder`, `renameFolder` y `addAttachment`, desde D10 (9 oct 2026),
 *   `organizeFile` (la papelera de los ficheros sueltos), y desde D14 (10 oct 2026),
 *   `replaceInNotes` en todos sus modos (los planes viven en el escritor), y desde D15,
 *   `replaceFileText` y `fetchFile` (los bytes de un fichero suelto), y desde D17 (12 oct
 *   2026), `looseFileWrite` (crear, renombrar, mover o duplicar uno), y desde D18 (19 oct
 *   2026), `jdNewId` (simular y aplicar un ID nuevo del JDex), y desde D19, `jdMove`
 *   (mover a un ID) al escritor. Todas
 *   menos la primera vuelven ya con la ronda esperada allí (`appendAndAwaitRound`,
 *   `WriteContext.editNote`/`organize`/`restoreVersion`), así que `awaitRound` y
 *   `onConflictCopy` de este lado no tienen nada que esperar (un lector no tiene runner).
 *   Todas llevan además la configuración de privados de ESTE lector, que el escritor
 *   aplica dentro del turno en que escribe;
 * - si el escritor no responde porque no hay socket, nadie escucha o no contesta a
 *   tiempo, intenta tomar el bloqueo EN ESE MOMENTO (`checkWriter`). Si lo consigue,
 *   escribe en local como nuevo escritor; si no, `busy_other_instance`, como antes;
 * - si la conexión se cierra DESPUÉS de enviar la petición y sin respuesta, el escritor
 *   pudo ejecutarla antes de morir: no se repite (sería un texto duplicado). Se intenta
 *   el relevo para la siguiente llamada y se responde `busy_other_instance`. Las que
 *   llevan `operationId` (también `appendToNote` si lo trae, 10 oct 2026) se pueden
 *   reintentar sin duplicar;
 * - si el primer intento de relevo no toma el bloqueo y el escritor se fue (B2: un zombi
 *   tras SIGKILL todavía cuenta como vivo), se intenta otra vez a los 100 ms.
 *
 * El filtro de privados y los límites de tamaño NO están aquí: los aplica la herramienta
 * que recibe la llamada, antes de llegar a `ctx.write`, con la configuración de privados
 * de ESTA instancia. El escritor no la conoce ni la supone igual: la recibe con cada
 * escritura y la vuelve a aplicar dentro del turno en que escribe.
 *
 * Lado del escritor, `writerSocketHandlers`: lo que hace con cada petición, sobre su
 * `WriteContext` local.
 *
 * `hebra_status` de un lector (`RoutedStatusSource`) pide al escritor su estado de sync
 * y responde con `writer: "other_instance"`. Si el escritor no responde, intenta el
 * relevo igual que una escritura y responde con el estado local.
 *
 * Logs (§6.4): `write.forward` con `op`, `outcome` y códigos cerrados. Nunca cuerpos,
 * textos ni ids de nota.
 */
import {
  isWriterUnavailable,
  requestWriter,
  WriterRemoteError,
  type WriterSocketHandlers,
  type WriterSocketOp,
  type WriterSyncStatus
} from '../ipc/writer-socket';
import { logEvent } from '../log/logger';
import { ToolError } from './errors';
import type { HebraStatus, StatusSource } from '../status/status-source';
import type {
  ReplaceBodyInput,
  ReplaceBodyResult,
  TrashConflictCopiesInput,
  TrashConflictCopiesResult
} from '../store/body-writes';
import { busyOtherInstance, writeRejected } from '../store/errors';
import {
  REPLACE_APPLY_BUDGET_MS,
  type ReplaceApplyReport,
  type ReplacePlanNoteView,
  type ReplacePlanView,
  type ReplaceReportNote,
  type ReplaceRequest,
  type ReplaceSkipped,
  type ReplaceUndoNote,
  type ReplaceUndoReport
} from '../store/replace-batch';
import { REPLACE_MAX_NOTES, type ReplaceChange } from '../store/replace';
import { HEADING_PROOF_MAX_CHARS } from '../store/sections';
import { EDITS_MAX_COUNT, WRITE_PROOF_TAIL_CHARS, type AppliedEdit } from '../store/edits';
import type {
  AddAttachmentInput,
  AppendedProof,
  AppendToNoteInput,
  AppendToNoteResult,
  CreateFolderInput,
  CreateNoteInput,
  CreateNoteResult,
  EditNoteInput,
  FetchAttachmentInput,
  OrganizeFileInput,
  OrganizeInput,
  RenameFolderInput,
  RestoreVersionInput
} from '../store/writes';
import type { FetchFileInput, ReplaceFileTextInput } from '../store/file-writes';
import { RELINKED_NOTES_MAX } from '../store/file-content';
import type { LooseFileWriteInput } from '../store/file-verbs';
import { ATTACHMENT_MAX_BYTES } from '../store/attachment-content';
import {
  OFFICE_CONVERT_BUDGET_MS,
  OFFICE_HARD_CUT_GRACE_MS,
  OFFICE_QUEUE_WAIT_MS
} from '../store/office-runner';
import type { OfficeImportInput } from '../store/office-writes';
import type { DocumentOpsOutcome, DocumentOpsRequest } from '../store/document-service';
import { DOCUMENT_ERROR_CODES, type DocumentError, type WriteOut } from '../store/document-types';
import {
  BATCH_INVALID_ISSUES_MAX,
  DOCUMENT_EDIT_TIMEOUT_MS,
  DOCUMENT_QUEUE_WAIT_MS,
  EDIT_OPS_MAX
} from '../store/document-limits';
import { parseSheetEditCommands } from './tools/sheet-op-schemas';
import type { NoteStateInput } from '../store/note-state';
import type { FolderTrashInput } from '../store/folder-trash';
import type { JdNewIdRequest } from '../store/jd-new-id';
import type { JdMoveItem, JdMoveRequest } from '../store/jd-move';
import type { CreatedItem, PlanWrite } from '../jd';
import type { InstanceStatus, WriterRole } from '../sync/library-instance';
import {
  AWAIT_ROUND_TIMEOUT_MS,
  appendAndAwaitRound,
  type AddAttachmentOutcome,
  type EditNoteOutcome,
  type FileOutcome,
  type FolderOutcome,
  type JdMoveOutcome,
  type JdNewIdOutcome,
  type LooseFileOutcome,
  type NoteStateOutcome,
  type OfficeImportOutcome,
  type OrganizeOutcome,
  type ReplaceFileTextOutcome,
  type ReplaceOutcome,
  type SyncFields,
  type SyncState,
  type WriteContext
} from './write-context';

/** Tiempos de espera del reenvío. `appendToNote` incluye los 10 s de la ronda del
 *  escritor (`AWAIT_ROUND_TIMEOUT_MS`) y un margen para la escritura. */
export const FORWARD_TIMEOUT_MS: Record<WriterSocketOp, number> = {
  createNote: 15_000,
  appendToNote: AWAIT_ROUND_TIMEOUT_MS + 15_000,
  editNote: AWAIT_ROUND_TIMEOUT_MS + 15_000,
  organize: AWAIT_ROUND_TIMEOUT_MS + 15_000,
  restoreVersion: AWAIT_ROUND_TIMEOUT_MS + 15_000,
  // Bajar y descifrar un adjunto del relé (hasta el máximo de Hebra, 25 MiB).
  fetchAttachment: 60_000,
  createFolder: AWAIT_ROUND_TIMEOUT_MS + 15_000,
  renameFolder: AWAIT_ROUND_TIMEOUT_MS + 15_000,
  // Hasta 7 MB de petición, el `blobPut` (con `fsync`) y la ronda.
  addAttachment: AWAIT_ROUND_TIMEOUT_MS + 30_000,
  addAttachmentInSection: AWAIT_ROUND_TIMEOUT_MS + 30_000,
  organizeFile: AWAIT_ROUND_TIMEOUT_MS + 15_000,
  // `hebra_replace_in_notes` (D14): aplicar tiene un plazo de 20 s y espera una ronda al
  // final; la simulación, un hueco para su hilo y 2 s de recorrido.
  replaceInNotes: REPLACE_APPLY_BUDGET_MS + AWAIT_ROUND_TIMEOUT_MS + 30_000,
  // Ficheros sueltos (D15): bajar los bytes (como un adjunto) y, al reemplazar, quizá
  // bajar la base, el `blobPut` y la ronda.
  fetchFile: 60_000,
  replaceFileText: AWAIT_ROUND_TIMEOUT_MS + 60_000,
  // Crear, renombrar, mover o duplicar (D17): al duplicar, quizá bajar los bytes del
  // origen; al crear, el `blobPut`; y la ronda.
  looseFileWrite: AWAIT_ROUND_TIMEOUT_MS + 60_000,
  // D23: renombrar con las notas que lo incrustan, en una transacción, y la ronda.
  renameFileRelinking: AWAIT_ROUND_TIMEOUT_MS + 60_000,
  // C-37: la cola del hilo, la conversión con su corte duro, los `blobPut` y la ronda.
  importOffice:
    OFFICE_QUEUE_WAIT_MS + OFFICE_CONVERT_BUDGET_MS + OFFICE_HARD_CUT_GRACE_MS + AWAIT_ROUND_TIMEOUT_MS + 30_000,
  // H-177: la cola y el cálculo de un lote, los dos turnos, el punto de control y la ronda.
  documentOps: DOCUMENT_QUEUE_WAIT_MS + DOCUMENT_EDIT_TIMEOUT_MS + AWAIT_ROUND_TIMEOUT_MS + 60_000,
  noteState: AWAIT_ROUND_TIMEOUT_MS + 15_000,
  // D29: una carpeta con su contenido a la papelera (o de vuelta) y la ronda.
  organizeFolder: AWAIT_ROUND_TIMEOUT_MS + 15_000,
  // Un ID nuevo del JDex (D18): leer la biblioteca, escribir nota y carpeta y la ronda.
  jdNewId: AWAIT_ROUND_TIMEOUT_MS + 30_000,
  // Mover a un ID (D19): leer la biblioteca, crear carpetas, mover y la ronda.
  jdMove: AWAIT_ROUND_TIMEOUT_MS + 30_000,
  // Ficheros de trabajo (SPEC.md §13): sin ronda dentro (la espera `syncRound`, una vez).
  replaceBody: 15_000,
  trashConflictCopies: 15_000,
  syncRound: AWAIT_ROUND_TIMEOUT_MS + 15_000,
  status: 5_000
};

/** Lo que el reenvío necesita de la instancia (`LibraryInstance`). */
export interface ForwardingInstance {
  readonly role: WriterRole;
  readonly writerSocketPath: string;
  /** Toma el bloqueo si el escritor murió (y pasa a escritor). */
  checkWriter(): Promise<void>;
  status(): Promise<InstanceStatus>;
}

export interface ForwardOptions {
  /** Tests: tiempos de espera más cortos. */
  timeoutMs?: Partial<Record<WriterSocketOp, number>>;
  /** Tests: espera antes del segundo intento de relevo (`TAKEOVER_RETRY_MS`). */
  takeoverRetryMs?: number;
}

export type WriteOp = Exclude<WriterSocketOp, 'status'>;

/**
 * Segundo intento de relevo (B2 del audit de robustez, 10 oct 2026). Tras un SIGKILL,
 * hasta que el padre recoge al muerto, `process.kill(pid, 0)` lo da por vivo (es un
 * zombi) y el primer `checkWriter` no toma el bloqueo. Si el escritor se fue (nadie
 * escucha en el socket, o cortó la conexión tras recibir la petición), se vuelve a mirar
 * una vez pasado este tiempo. Con un escritor vivo pero lento (`timeout`) no: no se va a
 * morir en 100 ms y solo retrasaría el `busy_other_instance`.
 */
export const TAKEOVER_RETRY_MS = 100;
const TAKEOVER_RETRY_REASONS: ReadonlySet<string> = new Set(['refused', 'closed']);

const SYNC_STATES: ReadonlySet<string> = new Set<SyncState>([
  'uploaded',
  'pending',
  'error',
  'not_linked'
]);

function syncFieldsFrom(value: Record<string, unknown>): SyncFields {
  if (typeof value.sync !== 'string' || !SYNC_STATES.has(value.sync)) {
    throw new Error('writer_protocol');
  }
  const sync: SyncFields = { sync: value.sync as SyncState };
  if (typeof value.syncError === 'string') sync.syncError = value.syncError;
  return sync;
}

/** Valida el `OrganizeOutcome` que devuelve el escritor. */
function asOrganizeOutcome(value: unknown): OrganizeOutcome {
  if (!isRecord(value) || typeof value.id !== 'string') throw new Error('writer_protocol');
  const sync = syncFieldsFrom(value);
  if (
    typeof value.folderId === 'string' &&
    typeof value.favorite === 'boolean' &&
    typeof value.archived === 'boolean' &&
    typeof value.trashed === 'boolean'
  ) {
    return {
      id: value.id,
      folderId: value.folderId,
      favorite: value.favorite,
      archived: value.archived,
      trashed: value.trashed,
      ...sync
    };
  }
  throw new Error('writer_protocol');
}

/** Valida el `NoteStateOutcome` que devuelve el escritor (D23). */
function asNoteStateOutcome(value: unknown, id: string): NoteStateOutcome {
  const organized = asOrganizeOutcome(value);
  const record = value as Record<string, unknown>;
  if (
    organized.id !== id ||
    typeof record.hidden !== 'boolean' ||
    typeof record.isConflictCopy !== 'boolean' ||
    typeof record.changed !== 'boolean'
  ) {
    throw new Error('writer_protocol');
  }
  return { ...organized, hidden: record.hidden, isConflictCopy: record.isConflictCopy, changed: record.changed };
}

/** Un tamaño que viene del escritor: entero no negativo. */
function asCount(value: unknown): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
    throw new Error('writer_protocol');
  }
  return value;
}

/** Un `tail` de la prueba de lo guardado: texto de a lo sumo `WRITE_PROOF_TAIL_CHARS`. */
function asTail(value: unknown): string {
  if (typeof value !== 'string' || value.length > WRITE_PROOF_TAIL_CHARS) {
    throw new Error('writer_protocol');
  }
  return value;
}

/** Valida `applied` de una edición guardada (D11). */
function asApplied(value: unknown): AppliedEdit[] {
  if (!Array.isArray(value) || value.length > EDITS_MAX_COUNT) throw new Error('writer_protocol');
  return value.map((entry): AppliedEdit => {
    if (!isRecord(entry)) throw new Error('writer_protocol');
    const chars = asCount(entry.chars);
    if (entry.moved === true) return { chars, moved: true };
    return { chars, tail: asTail(entry.tail) };
  });
}

/** Valida el `EditNoteOutcome` que devuelve el escritor (no se fía de su forma). La
 *  prueba de lo guardado (`totalChars`, `applied`) es opcional: un escritor de una
 *  versión anterior no la manda. */
function asEditOutcome(value: unknown, id: string): EditNoteOutcome {
  if (!isRecord(value)) throw new Error('writer_protocol');
  const sync = syncFieldsFrom(value);
  const replayed = value.replayed === true ? { replayed: true as const } : {};
  if ((value.outcome === 'saved' || value.outcome === 'merged') && typeof value.revision === 'string') {
    const proof: { totalChars?: number; applied?: AppliedEdit[] } = {};
    if (value.totalChars !== undefined) proof.totalChars = asCount(value.totalChars);
    if (value.applied !== undefined) proof.applied = asApplied(value.applied);
    return { id, outcome: value.outcome, revision: value.revision, ...proof, ...replayed, ...sync };
  }
  if (value.outcome === 'conflict_copy' && typeof value.copyId === 'string') {
    return { id, outcome: 'conflict_copy', copyId: value.copyId, ...replayed, ...sync };
  }
  throw new Error('writer_protocol');
}

/** Valida el `FolderOutcome` que devuelve el escritor (D9). */
function asFolderOutcome(value: unknown): FolderOutcome {
  if (!isRecord(value) || typeof value.id !== 'string' || typeof value.changed !== 'boolean') {
    throw new Error('writer_protocol');
  }
  return { id: value.id, changed: value.changed, ...syncFieldsFrom(value) };
}

/** Valida el `FileOutcome` que devuelve el escritor (D10). */
function asFileOutcome(value: unknown): FileOutcome {
  if (
    !isRecord(value) ||
    typeof value.id !== 'string' ||
    typeof value.folderId !== 'string' ||
    typeof value.trashed !== 'boolean'
  ) {
    throw new Error('writer_protocol');
  }
  return {
    id: value.id,
    folderId: value.folderId,
    trashed: value.trashed,
    ...syncFieldsFrom(value)
  };
}

/** Valida el `ReplaceFileTextOutcome` que devuelve el escritor (D15), campo a campo. */
function asReplaceFileTextOutcome(value: unknown, id: string): ReplaceFileTextOutcome {
  if (!isRecord(value) || value.id !== id) throw new Error('writer_protocol');
  const sha = /^[0-9a-f]{64}$/;
  if (
    (value.outcome !== 'saved' && value.outcome !== 'already') ||
    typeof value.sha256 !== 'string' ||
    !sha.test(value.sha256) ||
    typeof value.previousSha256 !== 'string' ||
    !sha.test(value.previousSha256) ||
    typeof value.mimeType !== 'string' ||
    value.mimeType.length > 255
  ) {
    throw new Error('writer_protocol');
  }
  return {
    id,
    outcome: value.outcome,
    sha256: value.sha256,
    byteLength: asCount(value.byteLength),
    mimeType: value.mimeType,
    previousSha256: value.previousSha256,
    ...(value.replayed === true ? { replayed: true as const } : {}),
    ...syncFieldsFrom(value)
  };
}

const OFFICE_REASONS = ['encrypted', 'corrupt', 'too_large', 'unsupported_version'] as const;
/** Pérdidas de una conversión que se aceptan del escritor: acotadas, nunca para la respuesta
 *  sin pasar por aquí. */
const OFFICE_LOSSES_MAX = 200;

/** Un fichero que nombra el resultado de `importOffice`: id, nombre y hash. */
function asOfficeFile(value: unknown): { id: string; name: string; sha256: string } {
  const record = asRecordValue(value);
  if (typeof record.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(record.sha256)) {
    throw new Error('writer_protocol');
  }
  return { id: asString(record.id), name: asString(record.name), sha256: record.sha256 };
}

/** Valida el `OfficeImportOutcome` que devuelve el escritor (C-37), campo a campo. Con `preview`
 *  no hay estado de sync; con cualquier otro resultado, sí. */
function asOfficeOutcome(value: unknown): OfficeImportOutcome {
  const record = asRecordValue(value);
  const outcome = oneOfValues(record.outcome, ['converted', 'kept_original', 'already', 'preview'] as const);
  if (typeof record.convertible !== 'boolean') throw new Error('writer_protocol');
  const losses = asArray(record.losses);
  if (losses.length > OFFICE_LOSSES_MAX) throw new Error('writer_protocol');
  const note = record.note === undefined ? undefined : asRecordValue(record.note);
  const original = record.original === undefined ? undefined : asRecordValue(record.original);
  return {
    outcome,
    convertible: record.convertible,
    ...(record.reason !== undefined ? { reason: oneOfValues(record.reason, OFFICE_REASONS) } : {}),
    losses: losses.map((entry) => {
      const loss = asRecordValue(entry);
      return { kind: asString(loss.kind), count: asCount(loss.count), label: asString(loss.label) };
    }),
    ...(note ? { note: { id: asString(note.id), title: asString(note.title) } } : {}),
    ...(record.convertedFile !== undefined ? { convertedFile: asOfficeFile(record.convertedFile) } : {}),
    ...(original
      ? {
          original: {
            ...asOfficeFile(original),
            ...(typeof original.trashed === 'boolean' ? { trashed: original.trashed } : {})
          }
        }
      : {}),
    ...(record.replayed === true ? { replayed: true as const } : {}),
    ...(outcome === 'preview' ? {} : syncFieldsFrom(record))
  };
}

/** Estados de sync de una escritura de documento: los de siempre y, con `dryRun`, `not_applicable`. */
const DOCUMENT_SYNC_STATES: ReadonlySet<string> = new Set([...SYNC_STATES, 'not_applicable']);

function documentSyncOf(record: Record<string, unknown>): { sync: string; syncError?: string } {
  if (typeof record.sync !== 'string' || !DOCUMENT_SYNC_STATES.has(record.sync)) throw new Error('writer_protocol');
  return typeof record.syncError === 'string' ? { sync: record.sync, syncError: record.syncError } : { sync: record.sync };
}

/** Los `createdIds` del escritor: un `as` por comando como mucho. */
function asCreatedIds(value: unknown): Record<string, string> {
  const entries = Object.entries(asRecordValue(value));
  if (entries.length > EDIT_OPS_MAX || !entries.every(([, id]) => typeof id === 'string')) {
    throw new Error('writer_protocol');
  }
  return Object.fromEntries(entries) as Record<string, string>;
}

/** El error recuperable de un documento, reconstruido con solo los campos de su código. */
function asDocumentError(value: unknown): DocumentError {
  const record = asRecordValue(value);
  const code = oneOfValues(record.code, DOCUMENT_ERROR_CODES);
  switch (code) {
    case 'precondition_failed':
      return { code, opIndex: asCount(record.opIndex), target: asString(record.target) };
    case 'batch_invalid': {
      const issues = asArray(record.issues);
      if (issues.length > BATCH_INVALID_ISSUES_MAX) throw new Error('writer_protocol');
      return {
        code,
        issues: issues.map((entry) => {
          const issue = asRecordValue(entry);
          return {
            opIndex: asCount(issue.opIndex),
            path: asString(issue.path),
            reason: asString(issue.reason),
            ...(issue.expected !== undefined ? { expected: asString(issue.expected) } : {})
          };
        })
      };
    }
    case 'op_unsupported':
      return record.opIndex === undefined ? { code } : { code, opIndex: asCount(record.opIndex) };
    case 'document_busy':
      return { code, retryAfterSeconds: asCount(record.retryAfterSeconds) };
    case 'file_too_large':
      return { code, byteLength: asCount(record.byteLength), maxBytes: asCount(record.maxBytes) };
    case 'file_exists':
      return { code, id: asString(record.id) };
    default:
      // Los demás no llevan campos: lo que traigan de más no pasa.
      return { code } as DocumentError;
  }
}

/** La salida común de una escritura de documento, campo a campo. Con `id`, tiene que ser ese. */
function asWriteOut(value: unknown, id: string): WriteOut {
  const record = asRecordValue(value);
  if (record.id !== id) throw new Error('writer_protocol');
  return {
    id,
    outcome: oneOfValues(record.outcome, ['saved', 'already', 'validated'] as const),
    revision: asString(record.revision),
    ...(record.layoutRevision !== undefined ? { layoutRevision: asString(record.layoutRevision) } : {}),
    ...(record.previousRevision !== undefined ? { previousRevision: asString(record.previousRevision) } : {}),
    ...(record.createdIds !== undefined ? { createdIds: asCreatedIds(record.createdIds) } : {}),
    ...(record.undoUntil !== undefined ? { undoUntil: asString(record.undoUntil) } : {}),
    ...(typeof record.undoAvailable === 'boolean' ? { undoAvailable: record.undoAvailable } : {}),
    ...(record.replayed === true ? { replayed: true as const } : {}),
    ...documentSyncOf(record)
  };
}

/**
 * Valida el `DocumentOpsOutcome` que devuelve el escritor (H-177). El informe de un lote
 * (`report`) es propio de cada formato y viaja como objeto: lo lee la herramienta que lo pidió.
 */
function asDocumentOpsOutcome(value: unknown, request: DocumentOpsRequest): DocumentOpsOutcome {
  const record = asRecordValue(value);
  if (record.ok === false) return { ok: false, error: asDocumentError(record.error) };
  if (record.ok !== true) throw new Error('writer_protocol');
  if (request.action === 'create') {
    const created = asRecordValue(record.created);
    if (typeof created.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(created.sha256)) throw new Error('writer_protocol');
    return {
      ok: true,
      created: {
        id: asString(created.id),
        sha256: created.sha256,
        outcome: oneOfValues(created.outcome, ['saved', 'already'] as const),
        ...(created.replayed === true ? { replayed: true as const } : {}),
        ...documentSyncOf(created)
      }
    };
  }
  const out = asWriteOut(record.out, request.input.id);
  if (record.report !== undefined && !isRecord(record.report)) throw new Error('writer_protocol');
  return { ok: true, out, ...(record.report !== undefined ? { report: record.report } : {}) };
}

/** Lo que viaja por `writer.sock` en `documentOps`: los bytes de una creación, en base64. */
function documentOpsParams(request: DocumentOpsRequest): Record<string, unknown> {
  const { opsVersion, format, privacy } = request;
  if (request.action === 'create') {
    return {
      opsVersion,
      format,
      privacy,
      action: 'create',
      operationId: request.operationId,
      folderId: request.folderId,
      name: request.name,
      dataBase64: Buffer.from(request.bytes).toString('base64')
    };
  }
  return { opsVersion, format, privacy, action: request.action, input: request.input };
}

/** Los ids de las notas que arregló un renombrado (D23), acotados: para la puerta final de ESTE
 *  lector, nunca para la respuesta. */
function asRelinkedNotes(value: unknown): string[] {
  if (
    !Array.isArray(value) ||
    value.length > RELINKED_NOTES_MAX ||
    !value.every((id) => typeof id === 'string' && id.length > 0 && id.length <= 200)
  ) {
    throw new Error('writer_protocol');
  }
  return value as string[];
}

/** Valida el `LooseFileOutcome` que devuelve el escritor (D17), campo a campo. Con un
 *  `id` de origen (renombrar, mover), tiene que ser ese. */
function asLooseFileOutcome(value: unknown, id?: string): LooseFileOutcome {
  if (!isRecord(value) || typeof value.id !== 'string' || value.id.length === 0) {
    throw new Error('writer_protocol');
  }
  if (id !== undefined && value.id !== id) throw new Error('writer_protocol');
  if (
    (value.outcome !== 'saved' && value.outcome !== 'already') ||
    typeof value.name !== 'string' ||
    typeof value.folderId !== 'string' ||
    typeof value.sha256 !== 'string' ||
    !/^[0-9a-f]{64}$/.test(value.sha256) ||
    (value.mimeType !== null && (typeof value.mimeType !== 'string' || value.mimeType.length > 255))
  ) {
    throw new Error('writer_protocol');
  }
  return {
    id: value.id,
    name: value.name,
    folderId: value.folderId,
    sha256: value.sha256,
    byteLength: value.byteLength === null ? null : asCount(value.byteLength),
    mimeType: value.mimeType,
    outcome: value.outcome,
    ...(value.relinkedNotes !== undefined ? { relinkedNotes: asRelinkedNotes(value.relinkedNotes) } : {}),
    ...(value.replayed === true ? { replayed: true as const } : {}),
    ...syncFieldsFrom(value)
  };
}

/** Un elemento creado o que ya estaba de un ID nuevo del JDex (D18). */
function asJdItem(value: unknown): CreatedItem {
  const record = asRecordValue(value);
  return { kind: oneOfValues(record.kind, ['folder', 'note'] as const), id: asString(record.id), name: asString(record.name) };
}

/** Una escritura de un plan de ID nuevo (D18): la nota con su cuerpo o una carpeta. */
function asJdWrite(value: unknown): PlanWrite {
  const record = asRecordValue(value);
  if (record.kind === 'ensure_note') {
    return { kind: 'ensure_note', folderId: asString(record.folderId), title: asString(record.title), body: asString(record.body) };
  }
  if (record.kind === 'ensure_folder') {
    const parent = asRecordValue(record.parent);
    return {
      kind: 'ensure_folder',
      parent: 'folderId' in parent ? { folderId: asString(parent.folderId) } : { write: asCount(parent.write) },
      name: asString(record.name)
    };
  }
  throw new Error('writer_protocol');
}

function asJdFolder(value: unknown): { id: string; name: string } {
  const record = asRecordValue(value);
  return { id: asString(record.id), name: asString(record.name) };
}

/** Valida lo que devuelve el escritor para `hebra_jd_new_id` (D18), campo a campo. */
function asJdOutcome(value: unknown): JdNewIdOutcome {
  const record = asRecordValue(value);
  if (record.mode === 'discard') return { mode: 'discard' };
  const folderName = asNullableString(record.folderName);
  if (record.mode === 'simulate') {
    const category = asRecordValue(record.category);
    const resolved = asRecordValue(record.resolved);
    const template = asRecordValue(record.template);
    return {
      mode: 'simulate',
      planId: asString(record.planId),
      expiresAt: asString(record.expiresAt),
      id: asString(record.id),
      system: asString(record.system),
      noteName: asString(record.noteName),
      folderName,
      category: {
        number: asString(category.number),
        label: asString(category.label),
        folderId: asNullableString(category.folderId)
      },
      resolved: {
        jdex: asJdFolder(resolved.jdex),
        templates: resolved.templates === null ? null : asJdFolder(resolved.templates)
      },
      template: {
        source: oneOfValues(template.source, ['templates-folder', 'builtin'] as const),
        ...(template.noteName !== undefined ? { noteName: asString(template.noteName) } : {}),
        ...(template.noteId !== undefined ? { noteId: asString(template.noteId) } : {})
      },
      writes: asArray(record.writes).map(asJdWrite)
    };
  }
  if (record.mode === 'apply') {
    return {
      mode: 'apply',
      planId: asString(record.planId),
      id: asString(record.id),
      noteName: asString(record.noteName),
      folderName,
      created: asArray(record.created).map(asJdItem),
      existing: asArray(record.existing).map(asJdItem),
      ...(record.replayed === true ? { replayed: true as const } : {}),
      ...syncFieldsFrom(record)
    };
  }
  throw new Error('writer_protocol');
}

const JD_MOVE_KINDS = ['note', 'file', 'folder'] as const;

/** Una pieza de un informe de mover a un ID (D19). */
function asJdMoveItem(value: unknown): JdMoveItem {
  const record = asRecordValue(value);
  return {
    kind: oneOfValues(record.kind, JD_MOVE_KINDS),
    id: asString(record.id),
    fromName: asString(record.fromName),
    toName: asString(record.toName)
  };
}

function asJdMovePlace(value: unknown): { folderId: string | null; folderPath: string } {
  const record = asRecordValue(value);
  return { folderId: asNullableString(record.folderId), folderPath: asString(record.folderPath) };
}

/** Valida lo que devuelve el escritor para `hebra_jd_move` (D19), campo a campo. */
function asJdMoveOutcome(value: unknown): JdMoveOutcome {
  const record = asRecordValue(value);
  const replayed = record.replayed === true ? { replayed: true as const } : {};
  switch (record.mode) {
    case 'discard':
      return { mode: 'discard' };
    case 'simulate': {
      const jdex = asJdFolder(record.jdex);
      const destination = asRecordValue(record.destination);
      const move = asRecordValue(record.move);
      const to = asRecordValue(move.to);
      return {
        mode: 'simulate',
        planId: asString(record.planId),
        expiresAt: asString(record.expiresAt),
        id: asString(record.id),
        system: asString(record.system),
        jdex,
        destination: { folderName: asString(destination.folderName), subfolder: asNullableString(destination.subfolder) },
        move: {
          kind: oneOfValues(move.kind, JD_MOVE_KINDS),
          id: asString(move.id),
          name: asString(move.name),
          from: asJdMovePlace(move.from),
          to: { ...asJdMovePlace(to), name: asString(to.name) }
        },
        createFolders: asArray(record.createFolders).map((entry) => {
          const folder = asRecordValue(entry);
          return { name: asString(folder.name), folderPath: asString(folder.folderPath) };
        })
      };
    }
    case 'apply':
      return {
        mode: 'apply',
        planId: asString(record.planId),
        id: asString(record.id),
        created: asArray(record.created).map(asJdItem),
        existing: asArray(record.existing).map(asJdItem),
        moved: asArray(record.moved).map(asJdMoveItem),
        alreadyDone: asArray(record.alreadyDone).map(asJdMoveItem),
        ...replayed,
        ...syncFieldsFrom(record)
      };
    case 'undo':
      return {
        mode: 'undo',
        planId: asString(record.planId),
        restored: asArray(record.restored).map(asJdMoveItem),
        alreadyRestored: asArray(record.alreadyRestored).map(asJdMoveItem),
        skipped: asArray(record.skipped).map((entry) => ({
          ...asJdMoveItem(entry),
          reason: oneOfValues(asRecordValue(entry).reason, ['not_where_left', 'destination_taken', 'refused'] as const)
        })),
        ...replayed,
        ...syncFieldsFrom(record)
      };
    default:
      throw new Error('writer_protocol');
  }
}

/** Valida el `AddAttachmentOutcome` que devuelve el escritor (D9): el de una edición más
 *  el adjunto. */
function asAttachmentOutcome(value: unknown, id: string): AddAttachmentOutcome {
  const edit = asEditOutcome(value, id);
  const record = value as Record<string, unknown>;
  if (typeof record.attachmentId !== 'string' || typeof record.markdown !== 'string') {
    throw new Error('writer_protocol');
  }
  const outcome: AddAttachmentOutcome = {
    ...edit,
    attachmentId: record.attachmentId,
    markdown: record.markdown
  };
  if (record.placed !== undefined) {
    const placed = record.placed;
    if (
      !isRecord(placed) ||
      typeof placed.heading !== 'string' ||
      placed.heading.length > HEADING_PROOF_MAX_CHARS
    ) {
      throw new Error('writer_protocol');
    }
    outcome.placed = { line: asCount(placed.line), heading: placed.heading };
  }
  return outcome;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Validación de lo que devuelve el escritor para `hebra_replace_in_notes` (D14): se
 *  reconstruye campo a campo, sin dejar pasar nada que no sea del contrato. */
function asString(value: unknown): string {
  if (typeof value !== 'string') throw new Error('writer_protocol');
  return value;
}

function asNullableString(value: unknown): string | null {
  return value === null ? null : asString(value);
}

function oneOfValues<T extends string>(value: unknown, allowed: readonly T[]): T {
  if (typeof value !== 'string' || !(allowed as readonly string[]).includes(value)) {
    throw new Error('writer_protocol');
  }
  return value as T;
}

function asArray(value: unknown): unknown[] {
  if (!Array.isArray(value)) throw new Error('writer_protocol');
  return value;
}

function asRecordValue(value: unknown): Record<string, unknown> {
  if (!isRecord(value)) throw new Error('writer_protocol');
  return value;
}

function asChange(value: unknown): ReplaceChange {
  const record = asRecordValue(value);
  return {
    line: asCount(record.line),
    column: asCount(record.column),
    before: asString(record.before),
    after: asString(record.after)
  };
}

function asPlanNote(value: unknown): ReplacePlanNoteView {
  const record = asRecordValue(value);
  if (typeof record.isConflictCopy !== 'boolean') throw new Error('writer_protocol');
  return {
    id: asString(record.id),
    title: asString(record.title),
    isConflictCopy: record.isConflictCopy,
    matches: asCount(record.matches),
    changes: asArray(record.changes).map(asChange)
  };
}

/** Prueba de lo guardado de una nota del informe (opcional). */
function proofFieldsFrom(record: Record<string, unknown>): {
  revision?: string;
  totalChars?: number;
  bodySha256?: string;
} {
  const proof: { revision?: string; totalChars?: number; bodySha256?: string } = {};
  if (record.revision !== undefined) proof.revision = asString(record.revision);
  if (record.totalChars !== undefined) proof.totalChars = asCount(record.totalChars);
  if (record.bodySha256 !== undefined) proof.bodySha256 = asString(record.bodySha256);
  return proof;
}

function asReplaceOutcome(value: unknown): ReplaceOutcome {
  const record = asRecordValue(value);
  switch (record.mode) {
    case 'simulate':
    case 'preview': {
      const view: ReplacePlanView = {
        mode: record.mode,
        planId: asNullableString(record.planId),
        expiresAt: asNullableString(record.expiresAt),
        notes: asArray(record.notes).map(asPlanNote),
        nextCursor: asNullableString(record.nextCursor)
      };
      if (record.planNotes !== undefined) view.planNotes = asCount(record.planNotes);
      if (record.planMatches !== undefined) view.planMatches = asCount(record.planMatches);
      if (record.cutoff !== undefined) {
        view.cutoff = record.cutoff === null ? null : oneOfValues(record.cutoff, ['maxNotes', 'time', 'size'] as const);
      }
      if (record.continueAfter !== undefined) view.continueAfter = asNullableString(record.continueAfter);
      if (record.gateNotes !== undefined) view.gateNotes = asGateNotes(record.gateNotes);
      if (record.skipped !== undefined) {
        view.skipped = asArray(record.skipped).map((entry): ReplaceSkipped => {
          const skipped = asRecordValue(entry);
          return {
            id: asString(skipped.id),
            title: asString(skipped.title),
            reason: oneOfValues(skipped.reason, ['too_large', 'too_slow'] as const)
          };
        });
      }
      return view;
    }
    case 'apply': {
      if (typeof record.complete !== 'boolean') throw new Error('writer_protocol');
      const report: ReplaceApplyReport & SyncFields = {
        mode: 'apply',
        planId: asString(record.planId),
        complete: record.complete,
        notes: asArray(record.notes).map((entry): ReplaceReportNote => {
          const note = asRecordValue(entry);
          const out: ReplaceReportNote = {
            id: asString(note.id),
            title: asString(note.title),
            outcome: oneOfValues(note.outcome, [
              'applied',
              'already',
              'merged',
              'conflict_copy',
              'locked',
              'pending'
            ] as const),
            ...proofFieldsFrom(note)
          };
          if (note.copyId !== undefined) out.copyId = asString(note.copyId);
          return out;
        }),
        ...syncFieldsFrom(record)
      };
      if (record.replayed === true) report.replayed = true;
      if (record.undone === true) report.undone = true;
      return report;
    }
    case 'undo': {
      if (typeof record.complete !== 'boolean') throw new Error('writer_protocol');
      const report: ReplaceUndoReport & SyncFields = {
        mode: 'undo',
        planId: asString(record.planId),
        complete: record.complete,
        notes: asArray(record.notes).map((entry): ReplaceUndoNote => {
          const note = asRecordValue(entry);
          const out: ReplaceUndoNote = { id: asString(note.id), title: asString(note.title), ...proofFieldsFrom(note) };
          if (note.outcome !== undefined) {
            out.outcome = oneOfValues(note.outcome, ['restored', 'already', 'changed', 'locked', 'pending'] as const);
          }
          if (note.copyId !== undefined) out.copyId = asString(note.copyId);
          if (note.copyOutcome !== undefined) {
            out.copyOutcome = oneOfValues(note.copyOutcome, ['trashed', 'already', 'changed'] as const);
          }
          return out;
        }),
        ...syncFieldsFrom(record)
      };
      return report;
    }
    case 'discard':
      return { mode: 'discard', planId: asString(record.planId) };
    default:
      throw new Error('writer_protocol');
  }
}

/** Las notas internas de la puerta final (`gateNotes`): ids, como mucho las de un plan y una
 *  más. */
function asGateNotes(value: unknown): string[] {
  const ids = asArray(value).map(asString);
  if (ids.length > REPLACE_MAX_NOTES + 1 || ids.some((id) => id.length === 0 || id.length > 200)) {
    throw new Error('writer_protocol');
  }
  return ids;
}

/**
 * Un escritor de una versión anterior ignora `operationId` sin decirlo: el texto o la nota
 * se guardó, pero un reintento lo duplicaría. El escritor actual lo devuelve; si no vuelve,
 * queda en el log (sin texto ni id de nota) y la respuesta es la suya.
 */
function warnIfOperationIdIgnored(
  op: 'appendToNote' | 'createNote',
  operationId: string | undefined,
  value: unknown
): void {
  if (operationId === undefined) return;
  if (!isRecord(value) || value.operationId !== operationId) {
    logEvent({ event: 'forward.operation_id_ignored', op });
  }
}

function asCreateResult(value: unknown): CreateNoteResult {
  if (
    isRecord(value) &&
    typeof value.id === 'string' &&
    typeof value.title === 'string' &&
    typeof value.folderId === 'string'
  ) {
    const created = { id: value.id, title: value.title, folderId: value.folderId };
    return value.replayed === true ? { ...created, replayed: true } : created;
  }
  throw new Error('writer_protocol');
}

function asAppendResult(value: unknown, id: string): AppendToNoteResult {
  const replayed = isRecord(value) && value.replayed === true ? { replayed: true as const } : {};
  if (isRecord(value) && (value.outcome === 'saved' || value.outcome === 'merged')) {
    const saved: AppendToNoteResult & { outcome: 'saved' | 'merged' } = { id, outcome: value.outcome, ...replayed };
    if (value.revision !== undefined) {
      if (typeof value.revision !== 'string') throw new Error('writer_protocol');
      saved.revision = value.revision;
    }
    if (value.totalChars !== undefined) saved.totalChars = asCount(value.totalChars);
    if (value.appended !== undefined) {
      const appended = value.appended;
      if (!isRecord(appended)) throw new Error('writer_protocol');
      const proof: AppendedProof = {
        chars: asCount(appended.chars),
        tail: asTail(appended.tail),
        line: asCount(appended.line)
      };
      if (appended.heading !== undefined) {
        if (typeof appended.heading !== 'string' || appended.heading.length > HEADING_PROOF_MAX_CHARS) {
          throw new Error('writer_protocol');
        }
        proof.heading = appended.heading;
      }
      saved.appended = proof;
    }
    return saved;
  }
  if (isRecord(value) && value.outcome === 'conflict_copy' && typeof value.copyId === 'string') {
    return { id, outcome: 'conflict_copy', copyId: value.copyId, ...replayed };
  }
  throw new Error('writer_protocol');
}

function asWriterStatus(value: unknown): WriterSyncStatus | null {
  if (!isRecord(value)) return null;
  const { lastSyncAt, lastSyncOutcome, pendingUpload, errorsByCode, revoked } = value;
  if (lastSyncAt !== null && typeof lastSyncAt !== 'string') return null;
  if (lastSyncOutcome !== null && typeof lastSyncOutcome !== 'string') return null;
  if (typeof pendingUpload !== 'number' || typeof revoked !== 'boolean') return null;
  if (!isRecord(errorsByCode)) return null;
  const errors: Record<string, number> = {};
  for (const [code, count] of Object.entries(errorsByCode)) {
    if (typeof count !== 'number') return null;
    errors[code] = count;
  }
  return { lastSyncAt, lastSyncOutcome, pendingUpload, errorsByCode: errors, revoked };
}

/** Código cerrado de un error del escritor para el log (nunca su mensaje). */
function remoteCodeOf(error: unknown): string {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === 'string' ? code : 'unknown';
}

/**
 * Una escritura: en local si esta instancia es el escritor; si no, reenviada al escritor
 * por `writer.sock`, con el relevo de la cabecera si no responde. La usan
 * `buildRoutedWriteContext` (las herramientas) y los ficheros de trabajo
 * (`src/workdir/library.ts`, SPEC.md §13).
 */
export async function routeWrite<T>(
  instance: ForwardingInstance,
  op: WriteOp,
  params: Record<string, unknown>,
  parse: (value: unknown) => T,
  writeLocally: () => Promise<T>,
  options: ForwardOptions = {}
): Promise<T> {
  if (instance.role === 'this') return writeLocally();
  const timeoutMs = options.timeoutMs?.[op] ?? FORWARD_TIMEOUT_MS[op];
  let result: unknown;
  try {
    result = await requestWriter(instance.writerSocketPath, op, params, timeoutMs);
  } catch (error) {
    if (!isWriterUnavailable(error)) {
      logEvent({ event: 'write.forward', op, outcome: 'remote_error', code: remoteCodeOf(error) });
      throw error;
    }
    const reason = error.reason;
    // Sin escritor que responda: relevo AHORA. `checkWriter` solo toma el bloqueo si
    // su poseedor está muerto o se fue; con un escritor vivo pero lento, no cambia nada.
    await instance.checkWriter();
    if ((instance.role as WriterRole) !== 'this' && TAKEOVER_RETRY_REASONS.has(reason)) {
      await new Promise((resolve) =>
        setTimeout(resolve, options.takeoverRetryMs ?? TAKEOVER_RETRY_MS)
      );
      await instance.checkWriter();
    }
    // Releído tras `checkWriter`, que cambia el papel (TS lo daría por estrechado).
    const tookOver = (instance.role as WriterRole) === 'this';
    if (tookOver && reason !== 'closed') {
      logEvent({ event: 'write.forward', op, outcome: 'takeover', reason });
      return writeLocally();
    }
    logEvent({ event: 'write.forward', op, outcome: 'busy', reason, tookOver });
    throw busyOtherInstance();
  }
  const parsed = parse(result);
  logEvent({ event: 'write.forward', op, outcome: 'forwarded' });
  return parsed;
}

/**
 * El `WriteContext` de `serve`: local en el escritor, reenviado en un lector.
 * `local` es el de siempre, sobre la instancia (`buildWriteContext`).
 */
export function buildRoutedWriteContext(
  instance: ForwardingInstance,
  local: WriteContext,
  options: ForwardOptions = {}
): WriteContext {
  const routed = <T>(
    op: WriteOp,
    params: Record<string, unknown>,
    parse: (value: unknown) => T,
    writeLocally: () => Promise<T>
  ): Promise<T> => routeWrite(instance, op, params, parse, writeLocally, options);

  return {
    createNote: (input: CreateNoteInput) =>
      routed(
        'createNote',
        {
          body: input.body,
          folderId: input.folderId ?? null,
          // Como en `appendToNote`: con él, el reintento tras un corte no crea otra nota.
          ...(input.operationId !== undefined ? { operationId: input.operationId } : {}),
          privacy: input.privacy
        },
        (value) => {
          warnIfOperationIdIgnored('createNote', input.operationId, value);
          return asCreateResult(value);
        },
        () => local.createNote(input)
      ),
    appendToNote: (input: AppendToNoteInput) =>
      routed(
        'appendToNote',
        {
          id: input.id,
          text: input.text,
          ...(input.heading !== undefined ? { heading: input.heading } : {}),
          ...(input.headingOccurrence !== undefined
            ? { headingOccurrence: input.headingOccurrence }
            : {}),
          // Con él, el reintento tras un corte (`busy_other_instance`) no duplica el texto:
          // lo sirve el registro del escritor que lo guardó, o el del relevo (es la misma
          // SQLite).
          ...(input.operationId !== undefined ? { operationId: input.operationId } : {}),
          privacy: input.privacy
        },
        (value) => {
          const result = asAppendResult(value, input.id);
          warnIfOperationIdIgnored('appendToNote', input.operationId, value);
          return result;
        },
        () => local.appendToNote(input)
      ),
    // La edición entera (guardado, ronda y estado de sync) ocurre en el escritor. Si la
    // conexión se corta tras enviarla, no se repite (igual que las demás): el agente
    // puede reintentar con el mismo `operationId` sin duplicar nada.
    editNote: (input: EditNoteInput) =>
      routed(
        'editNote',
        {
          id: input.id,
          edits: input.edits,
          expectedRevision: input.expectedRevision,
          operationId: input.operationId,
          privacy: input.privacy
        },
        (value) => asEditOutcome(value, input.id),
        () => local.editNote(input)
      ),
    organize: (input: OrganizeInput) =>
      routed(
        'organize',
        { ...input, privacy: input.privacy },
        asOrganizeOutcome,
        () => local.organize(input)
      ),
    // Como `editNote`: todo en el escritor, y un reintento con el mismo `operationId` no
    // restaura dos veces.
    restoreVersion: (input: RestoreVersionInput) =>
      routed(
        'restoreVersion',
        {
          id: input.id,
          versionId: input.versionId,
          expectedRevision: input.expectedRevision,
          operationId: input.operationId,
          privacy: input.privacy,
          // HS-5: la versión del relé ya leída por el lector (el escritor no la vuelve a pedir).
          ...(input.serverVersion ? { serverVersion: { body: input.serverVersion.body } } : {})
        },
        (value) => asEditOutcome(value, input.id),
        () => local.restoreVersion(input)
      ),
    // Solo trae los bytes al disco compartido; el lector los lee de ahí con su filtro.
    fetchAttachment: (input: FetchAttachmentInput) =>
      routed(
        'fetchAttachment',
        { noteId: input.noteId, sha256: input.sha256, privacy: input.privacy },
        (value) => {
          if (!isRecord(value) || typeof value.available !== 'boolean') {
            throw new Error('writer_protocol');
          }
          return { available: value.available };
        },
        () => local.fetchAttachment(input)
      ),
    // Carpetas y adjuntos (D9): todo en el escritor, con la privacidad de ESTE lector.
    createFolder: (input: CreateFolderInput) =>
      routed(
        'createFolder',
        { parentId: input.parentId, name: input.name, privacy: input.privacy },
        asFolderOutcome,
        () => local.createFolder(input)
      ),
    renameFolder: (input: RenameFolderInput) =>
      routed(
        'renameFolder',
        { id: input.id, name: input.name, privacy: input.privacy },
        asFolderOutcome,
        () => local.renameFolder(input)
      ),
    // Los bytes viajan en base64 (el escritor los vuelve a validar). Como una edición, si
    // la conexión se corta tras enviarla no se repite: el agente reintenta con el mismo
    // `operationId` sin duplicar la referencia.
    //
    // Con `heading`, op propia (`addAttachmentInSection`, 11 oct 2026): un escritor anterior
    // no la conoce y la rechaza antes de escribir (`invalid_request`), en vez de ignorar el
    // apartado y poner la referencia al final de la nota. Eso se traduce a
    // `writer_outdated`: la nota queda sin tocar y el cliente sabe por qué.
    addAttachment: (input: AddAttachmentInput) => {
      const inSection = input.heading !== undefined;
      return routed(
        inSection ? 'addAttachmentInSection' : 'addAttachment',
        {
          id: input.id,
          name: input.name,
          dataBase64: Buffer.from(input.bytes).toString('base64'),
          mimeType: input.mimeType,
          ...(input.heading !== undefined ? { heading: input.heading } : {}),
          ...(input.headingOccurrence !== undefined
            ? { headingOccurrence: input.headingOccurrence }
            : {}),
          operationId: input.operationId,
          privacy: input.privacy
        },
        (value) => asAttachmentOutcome(value, input.id),
        () => local.addAttachment(input)
      ).catch((error: unknown) => {
        if (inSection && error instanceof WriterRemoteError && error.code === 'invalid_request') {
          throw new ToolError('writer_outdated');
        }
        throw error;
      });
    },
    // Ficheros sueltos (D10): como `organize`, todo en el escritor y con la privacidad de
    // ESTE lector. Solo viajan la acción y el id.
    organizeFile: (input: OrganizeFileInput) =>
      routed(
        'organizeFile',
        { action: input.action, id: input.id, privacy: input.privacy },
        asFileOutcome,
        () => local.organizeFile(input)
      ),
    // `hebra_replace_in_notes` (D14): todo en el escritor, que guarda los planes y tiene el
    // hilo de la simulación; viaja la petición entera con la privacidad de ESTE lector. Si
    // la conexión se corta tras enviar `apply`, no se repite: el agente reintenta con el
    // mismo `operationId` y el escritor sigue donde se quedó.
    ...(local.replaceInNotes
      ? {
          replaceInNotes: (request: ReplaceRequest) =>
            routed(
              'replaceInNotes',
              request as unknown as Record<string, unknown>,
              asReplaceOutcome,
              () => local.replaceInNotes!(request)
            )
        }
      : {}),
    // Ficheros sueltos (D15): bajar los bytes lo hace el escritor (el lector los lee del
    // disco compartido con su filtro); reemplazar, también, con la privacidad de ESTE
    // lector. Si la conexión se corta tras enviar el reemplazo, no se repite: el agente
    // reintenta con el mismo `operationId`.
    ...(local.fetchFile
      ? {
          fetchFile: (input: FetchFileInput) =>
            routed(
              'fetchFile',
              { id: input.id, privacy: input.privacy },
              (value) => {
                if (!isRecord(value) || typeof value.available !== 'boolean') {
                  throw new Error('writer_protocol');
                }
                return { available: value.available };
              },
              () => local.fetchFile!(input)
            )
        }
      : {}),
    ...(local.replaceFileText
      ? {
          replaceFileText: (input: ReplaceFileTextInput) =>
            routed(
              'replaceFileText',
              {
                id: input.id,
                expectedSha256: input.expectedSha256,
                ...(input.text !== undefined ? { text: input.text } : {}),
                ...(input.undoOperationId !== undefined
                  ? { undoOperationId: input.undoOperationId }
                  : {}),
                operationId: input.operationId,
                privacy: input.privacy
              },
              (value) => asReplaceFileTextOutcome(value, input.id),
              () => local.replaceFileText!(input)
            )
        }
      : {}),
    // Crear, renombrar, mover o duplicar (D17): todo en el escritor, con la privacidad de
    // ESTE lector. Si la conexión se corta tras enviarla, no se repite: el agente reintenta
    // con el mismo `operationId`.
    //
    // Renombrar, con op propia desde D23 (como `addAttachmentInSection`): un escritor anterior
    // la rechaza sin escribir (`writer_outdated`), en vez de renombrar sin arreglar las notas.
    ...(local.looseFileWrite
      ? {
          looseFileWrite: (input: LooseFileWriteInput) => {
            const renaming = input.action === 'renameFile';
            return routed(
              renaming ? 'renameFileRelinking' : 'looseFileWrite',
              { ...input },
              (value) =>
                asLooseFileOutcome(
                  value,
                  input.action === 'renameFile' || input.action === 'moveFile' ? input.id : undefined
                ),
              () => local.looseFileWrite!(input)
            ).catch((error: unknown) => {
              if (renaming && error instanceof WriterRemoteError && error.code === 'invalid_request') {
                throw new ToolError('writer_outdated');
              }
              throw error;
            });
          }
        }
      : {}),
    // `hebra_import_office` (C-37): la conversión y la escritura ocurren en el escritor, con la
    // privacidad de ESTE lector; los bytes viajan en base64 (caben 5 MiB, el tope del mensaje:
    // más es `file_too_large` sin tocar el socket). Si la conexión se corta tras enviarla, no
    // se repite: el agente reintenta con el mismo `operationId` y no duplica. Op propia: un
    // escritor anterior la rechaza sin escribir (`invalid_request`) y eso es `writer_outdated`.
    ...(local.importOffice
      ? {
          importOffice: (input: OfficeImportInput) => {
            // Con `sourceFileId` el lector manda solo el id y el escritor lee los bytes de su
            // disco (C-37b): caben hasta 25 MiB. El tope de 5 MiB es de los bytes en base64.
            const byId = input.sourceFileId !== undefined;
            if (
              instance.role !== 'this' &&
              !byId &&
              (input.bytes?.length ?? 0) > ATTACHMENT_MAX_BYTES
            ) {
              return Promise.reject(writeRejected('file_too_large'));
            }
            return routed(
              'importOffice',
              {
                fileName: input.fileName,
                format: input.format,
                mode: input.mode,
                preview: input.preview,
                folderId: input.folderId,
                ...(input.sourceFileId !== undefined ? { sourceFileId: input.sourceFileId } : {}),
                ...(input.operationId !== undefined ? { operationId: input.operationId } : {}),
                ...(byId || input.bytes === undefined
                  ? {}
                  : { dataBase64: Buffer.from(input.bytes).toString('base64') }),
                privacy: input.privacy
              },
              asOfficeOutcome,
              () => local.importOffice!(input)
            ).catch((error: unknown) => {
              if (error instanceof WriterRemoteError && error.code === 'invalid_request') {
                throw new ToolError('writer_outdated');
              }
              throw error;
            });
          }
        }
      : {}),
    // Hojas y presentaciones (H-177): crear, editar o deshacer ocurre entero en el escritor, con
    // la privacidad de ESTE lector; aquí no se escribe nada. Los bytes de una creación viajan en
    // base64 y caben 5 MiB (más, `file_too_large` sin tocar el socket). Si la conexión se corta
    // tras enviarla, no se repite: el agente reintenta con el mismo `operationId`. Un escritor que
    // no conoce la op o tiene otra `opsVersion` la rechaza sin escribir: `writer_outdated`.
    ...(local.documentOps
      ? {
          documentOps: (request: DocumentOpsRequest) => {
            if (instance.role !== 'this' && request.action === 'create' && request.bytes.length > ATTACHMENT_MAX_BYTES) {
              return Promise.reject(writeRejected('file_too_large'));
            }
            return routed(
              'documentOps',
              documentOpsParams(request),
              (value) => asDocumentOpsOutcome(value, request),
              () => local.documentOps!(request)
            ).catch((error: unknown) => {
              if (error instanceof WriterRemoteError && error.code === 'invalid_request') {
                throw new ToolError('writer_outdated');
              }
              throw error;
            });
          }
        }
      : {}),
    // Cambios de estado de una nota (D23): op propia, para fallar cerrado igual. Un escritor
    // anterior ignoraría `expectedRevision` y movería la nota sin guarda.
    ...(local.noteState
      ? {
          noteState: (input: NoteStateInput) =>
            routed(
              'noteState',
              { ...input },
              (value) => asNoteStateOutcome(value, input.id),
              () => local.noteState!(input)
            ).catch((error: unknown) => {
              if (error instanceof WriterRemoteError && error.code === 'invalid_request') {
                throw new ToolError('writer_outdated');
              }
              throw error;
            })
        }
      : {}),
    // Una carpeta a la papelera o de vuelta (D29): op propia, para fallar cerrado igual. Un
    // escritor anterior no la conoce y la rechaza sin escribir.
    ...(local.organizeFolder
      ? {
          organizeFolder: (input: FolderTrashInput) =>
            routed(
              'organizeFolder',
              { action: input.action, id: input.id, privacy: input.privacy },
              (value) => {
                const outcome = asFolderOutcome(value);
                if (outcome.id !== input.id) throw new Error('writer_protocol');
                return outcome;
              },
              () => local.organizeFolder!(input)
            ).catch((error: unknown) => {
              if (error instanceof WriterRemoteError && error.code === 'invalid_request') {
                throw new ToolError('writer_outdated');
              }
              throw error;
            })
        }
      : {}),
    // Un ID nuevo del JDex (D18): todo en el escritor, que guarda los planes, con la
    // privacidad de ESTE lector. Si la conexión se corta tras enviar `apply`, no se repite:
    // el agente reintenta con el mismo `operationId` y el escritor completa lo que falte.
    ...(local.jdNewId
      ? {
          jdNewId: (request: JdNewIdRequest) =>
            routed('jdNewId', { ...request }, asJdOutcome, () => local.jdNewId!(request))
        }
      : {}),
    // Mover a un ID (D19): como `jdNewId`. Si se corta tras enviar `apply` o `undo`, el agente
    // reintenta con el mismo `operationId`.
    ...(local.jdMove
      ? {
          jdMove: (request: JdMoveRequest) =>
            routed('jdMove', { ...request }, asJdMoveOutcome, () => local.jdMove!(request))
        }
      : {}),
    onConflictCopy: (listener) => local.onConflictCopy(listener),
    // Un lector no tiene ronda (ni copias que anotar): lo anota el escritor. Tras un
    // relevo, esta instancia ya es el escritor y lo anota en local.
    recordEditConflict: (operationId, id, copyId) =>
      local.recordEditConflict(operationId, id, copyId),
    awaitRound: (timeoutMs) => local.awaitRound(timeoutMs)
  };
}

/** Lo que el escritor necesita para atender los ficheros de trabajo (SPEC.md §13):
 *  `LibraryInstance` lo tiene. Sin ello (tests de otros lotes), esas ops responden
 *  `invalid_request`. */
export interface WorkdirWriterInstance {
  replaceBodyLocal(input: ReplaceBodyInput): Promise<ReplaceBodyResult>;
  trashConflictCopiesLocal(input: TrashConflictCopiesInput): Promise<TrashConflictCopiesResult>;
}

function hasWorkdirWrites(instance: object): instance is WorkdirWriterInstance {
  const candidate = instance as Partial<WorkdirWriterInstance>;
  return typeof candidate.replaceBodyLocal === 'function' && typeof candidate.trashConflictCopiesLocal === 'function';
}

/**
 * Un `documentOps` que llega por el socket. Un lote de hojas es UNA operación `sheet.batch` con
 * los comandos del LLM (`SheetBatchOp` de `./tools/edit-sheet.ts`): sus comandos pasan otra vez
 * por `parseSheetEditCommands`, el esquema de `hebra_edit_sheet` (con los bloques opcionales y la
 * validación por dirección, D30; antes, `parseSheetCommands`, que los rechazaba al llegar de un
 * lector), y uno que no pase es `batch_invalid` sin llegar al almacén.
 */
async function documentOpsChecked(
  run: NonNullable<WriteContext['documentOps']>,
  request: DocumentOpsRequest
): Promise<DocumentOpsOutcome> {
  if (request.format !== 'ods' || request.action !== 'edit') return run(request);
  const [batch, ...rest] = request.input.ops as unknown[];
  const envelope = isRecord(batch) ? batch : null;
  if (rest.length > 0 || !envelope || envelope.type !== 'sheet.batch' || typeof envelope.seed !== 'string') {
    return { ok: false, error: { code: 'batch_invalid', issues: [{ opIndex: 0, path: 'ops', reason: 'lote de hojas mal formado' }] } };
  }
  const parsed = parseSheetEditCommands(envelope.commands);
  if (!parsed.ok) return { ok: false, error: parsed.error };
  const batchOp: unknown = { type: 'sheet.batch', seed: envelope.seed, commands: parsed.ops };
  const ops = [batchOp] as typeof request.input.ops;
  return run({ ...request, input: { ...request.input, ops } });
}

/** Lo que hace el escritor con lo que le reenvían (`LibraryInstance.open({ writerSocket })`). */
export function writerSocketHandlers(
  local: WriteContext,
  instance: Pick<ForwardingInstance, 'status'> & Partial<WorkdirWriterInstance>
): WriterSocketHandlers {
  // Ficheros de trabajo: cuerpo entero con base comprobada y papelera de copias, en el
  // turno de ESTE escritor; la ronda la espera `syncRound`, una vez por lote.
  const workdir = hasWorkdirWrites(instance)
    ? {
        replaceBody: (input: ReplaceBodyInput) => instance.replaceBodyLocal(input),
        trashConflictCopies: (input: TrashConflictCopiesInput) =>
          instance.trashConflictCopiesLocal(input),
        syncRound: () => local.awaitRound(AWAIT_ROUND_TIMEOUT_MS)
      }
    : {};
  // `hebra_replace_in_notes` (D14): en el turno de ESTE escritor, con la privacidad del
  // lector; aplicar y deshacer esperan aquí su ronda.
  const replace = local.replaceInNotes
    ? { replaceInNotes: (request: ReplaceRequest) => local.replaceInNotes!(request) }
    : {};
  // Ficheros sueltos (D15): con la privacidad del lector y, al reemplazar, la ronda aquí.
  const files = {
    ...(local.fetchFile ? { fetchFile: (input: FetchFileInput) => local.fetchFile!(input) } : {}),
    ...(local.replaceFileText
      ? { replaceFileText: (input: ReplaceFileTextInput) => local.replaceFileText!(input) }
      : {}),
    // D17: crear, renombrar, mover o duplicar, con la privacidad del lector y la ronda aquí.
    ...(local.looseFileWrite
      ? { looseFileWrite: (input: LooseFileWriteInput) => local.looseFileWrite!(input) }
      : {}),
    // C-37: importar un Office, con la privacidad del lector y la ronda aquí.
    ...(local.importOffice
      ? { importOffice: (input: OfficeImportInput) => local.importOffice!(input) }
      : {}),
    // H-177: hojas y presentaciones, con la privacidad del lector y la ronda aquí. Los comandos
    // de un lote de hojas se vuelven a validar con el esquema de la herramienta: el escritor no
    // se fía de lo que le llega.
    ...(local.documentOps
      ? { documentOps: (request: DocumentOpsRequest) => documentOpsChecked(local.documentOps!, request) }
      : {}),
    // D23: cambios de estado de una nota, con la privacidad del lector y la ronda aquí.
    ...(local.noteState ? { noteState: (input: NoteStateInput) => local.noteState!(input) } : {}),
    // D29: una carpeta a la papelera o de vuelta, con la privacidad del lector y la ronda aquí.
    ...(local.organizeFolder ? { organizeFolder: (input: FolderTrashInput) => local.organizeFolder!(input) } : {}),
    // D18: un ID nuevo del JDex, con la privacidad del lector y, al aplicar, la ronda aquí.
    ...(local.jdNewId ? { jdNewId: (request: JdNewIdRequest) => local.jdNewId!(request) } : {}),
    // D19: mover a un ID, con la privacidad del lector y, al aplicar o deshacer, la ronda aquí.
    ...(local.jdMove ? { jdMove: (request: JdMoveRequest) => local.jdMove!(request) } : {})
  };
  return {
    ...workdir,
    ...replace,
    ...files,
    createNote: async (input) => {
      const result = await local.createNote(input);
      return input.operationId === undefined ? result : { ...result, operationId: input.operationId };
    },
    // Devuelve el `operationId` que atendió: así el lector sabe que este escritor lo
    // entiende (uno anterior lo ignoraría sin decirlo).
    appendToNote: async (input) => {
      const result = await appendAndAwaitRound(local, input);
      return input.operationId === undefined ? result : { ...result, operationId: input.operationId };
    },
    editNote: (input) => local.editNote(input),
    organize: (input) => local.organize(input),
    restoreVersion: (input) => local.restoreVersion(input),
    fetchAttachment: (input) => local.fetchAttachment(input),
    createFolder: (input) => local.createFolder(input),
    renameFolder: (input) => local.renameFolder(input),
    addAttachment: (input) => local.addAttachment(input),
    organizeFile: (input) => local.organizeFile(input),
    async status() {
      const { writer: _writer, ...sync } = await instance.status();
      return sync;
    }
  };
}

/** `hebra_status` en `serve`: el del escritor, aunque lo pregunte un lector (§5). */
export class RoutedStatusSource implements StatusSource {
  constructor(
    private readonly instance: ForwardingInstance,
    private readonly linked: boolean,
    private readonly options: ForwardOptions = {}
  ) {}

  async getStatus(): Promise<HebraStatus> {
    if (this.instance.role !== 'this') {
      try {
        const remote = asWriterStatus(
          await requestWriter(
            this.instance.writerSocketPath,
            'status',
            {},
            this.options.timeoutMs?.status ?? FORWARD_TIMEOUT_MS.status
          )
        );
        if (remote) {
          logEvent({ event: 'write.forward', op: 'status', outcome: 'forwarded' });
          return { linked: this.linked, ...remote, writer: 'other_instance' };
        }
        logEvent({ event: 'write.forward', op: 'status', outcome: 'local', reason: 'protocol' });
      } catch (error) {
        const reason = isWriterUnavailable(error) ? error.reason : remoteCodeOf(error);
        if (isWriterUnavailable(error)) await this.instance.checkWriter();
        logEvent({ event: 'write.forward', op: 'status', outcome: 'local', reason });
      }
    }
    return { linked: this.linked, ...(await this.instance.status()) };
  }
}
