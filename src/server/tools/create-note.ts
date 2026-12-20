/**
 * `hebra_create_note` (SPEC.md §5, D2): crea una nota nueva con `body` (Markdown; el
 * primer H1 es el título, como en Hebra) en una carpeta existente por `folder?` (ruta) o
 * en la raíz por defecto. Límite de 100 000 caracteres (SPEC.md §5, «Detalle de las
 * escrituras»), comprobado ANTES de tocar el almacén: un cuerpo de sobra no debe abrir
 * siquiera la escritura.
 *
 * En una instancia lectora, `ctx.write` reenvía la creación al escritor único
 * (`../forward.ts`): el límite y la carpeta privada se comprueban aquí ANTES, con la
 * configuración de privados de ESTA instancia, y el escritor lo vuelve a comprobar con
 * esa misma configuración dentro del turno en que escribe.
 *
 * Decisión 4 de David (28 sep 2026): el MCP no le pone una etiqueta privada a ninguna
 * nota. Un cuerpo con una etiqueta privada (o descendiente) se rechaza sin crear nada,
 * con `not_found`, como una carpeta privada o inexistente. Antes de esa decisión la nota
 * se creaba y la salida decía `hidden: true`.
 *
 * `operationId` opcional (MCP-01, 20 dic 2026): el mismo registro que `hebra_append_to_note`. Con
 * él, reintentar tras un corte (`busy_other_instance`) no crea otra nota y devuelve la primera con
 * `replayed: true`; con otra petición, `operation_id_reused`. Sin él, cada llamada crea una.
 *
 * Perezosa (A5 del plan de memoria, 6 nov 2026): se registra con `privacyLoad: 'lazy'` sin
 * cargar ninguna nota en el filtro, porque no juzga ninguna: decide solo con carpetas
 * (`folderIdForPath`, `isFolderHidden`, `folderPath`), la etiqueta privada la rechaza el
 * escritor con su propia instantánea (`fromSnapshot`) y la nota nueva la juzga la puerta final.
 * Su equivalencia con `'all'`, sobre dos copias de la biblioteca, está en
 * `test/tools/note-reads-lazy.test.ts`.
 */
import { ROOT_FOLDER_ID } from '../../hebra';
import { logEvent } from '../../log/logger';
import { ToolError, tooLarge } from '../errors';
import { usageOf, type ToolContext } from '../context';
import { jsonTextBytes, NOTE_BODY_MAX_BYTES } from '../../store/writes';
import { requireValidOperationId } from './guards';
import { mapWriteError } from './write-errors';

export interface CreateNoteOutput {
  id: string;
  title: string;
  folderPath: string;
  /** Reintento con el mismo `operationId`: la nota que se creó la primera vez. */
  replayed?: true;
}

export async function runCreateNote(
  ctx: ToolContext,
  input: { body: string; folder?: string; operationId?: string }
): Promise<CreateNoteOutput> {
  if (!ctx.write) throw new ToolError('invalid_input');
  // Antes de mirar carpetas: el tope honesto de una nota, en bytes del sobre (`NOTE_BODY_MAX_BYTES`).
  const bodyBytes = jsonTextBytes(input.body);
  if (bodyBytes > NOTE_BODY_MAX_BYTES) throw tooLarge('body', NOTE_BODY_MAX_BYTES, bodyBytes, 'bytes');

  if (input.operationId !== undefined) requireValidOperationId(input.operationId);

  const folderId =
    input.folder === undefined ? ROOT_FOLDER_ID : ctx.privacy.folderIdForPath(input.folder);
  if (!folderId || ctx.privacy.isFolderHidden(folderId)) throw new ToolError('not_found');

  let result;
  try {
    result = await ctx.write.createNote({
      body: input.body,
      folderId,
      ...(input.operationId !== undefined ? { operationId: input.operationId } : {}),
      privacy: ctx.privacyConfig
    });
  } catch (error) {
    throw mapWriteError(error);
  }

  logEvent({ event: 'note.create', id: result.id });

  // Tras la ronda, la puerta final (`../privacy-gate.ts`) la juzga con el almacén de AHORA: si
  // la nota nueva ya no se ve (su carpeta pasó a privada), la respuesta de una que no existe
  // (C3 de la revisión de Codex). La carpeta es la que dice el escritor, visible al pedirla.
  const folderPath = ctx.privacy.folderPath(result.folderId);
  const used = usageOf(ctx);
  // Solo por estar visible: el filtro de la llamada se hizo ANTES de crearla y no tiene su
  // fila, así que con `note` el sello por defecto (`sealOf`) era siempre `undefined`, lo mismo
  // que `noteVisible`; y con `privacyLoad: 'lazy'` esa pregunta por una nota no cargada dejaría
  // rastro (A5).
  used.noteVisible(result.id);
  used.folder(result.folderId, folderPath);
  return {
    id: result.id,
    title: result.title,
    folderPath,
    ...(result.replayed === true ? { replayed: true as const } : {})
  };
}
