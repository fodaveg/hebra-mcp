/**
 * Esquemas de entrada de las herramientas de lectura (SPEC.md §5), con los límites de la
 * tabla. Los tramos por defecto (`limit`) se aplican en cada `tools/*.ts`, no aquí: así
 * el esquema deja el campo opcional y el JSON Schema publicado no promete un valor fijo
 * que luego se recorta.
 */
import { z } from 'zod';

/** Paginación común (SPEC.md §5): `limit` acotado por herramienta y `cursor` opaco, el
 *  `nextCursor` de la página anterior. */
const cursorField = z
  .string()
  .optional()
  .describe('`nextCursor` de la página anterior (opaco). Ausente: primera página.');

/** Campos que se pueden pedir con `fields` (`id` sale siempre). */
export const SEARCH_FIELDS = [
  'title',
  'folderPath',
  'tags',
  'snippet',
  'heading',
  'updatedAt',
  'isConflictCopy'
] as const;
export const LIST_NOTES_FIELDS = [
  'title',
  'folderPath',
  'tags',
  'excerpt',
  'updatedAt',
  'isConflictCopy',
  'favorite',
  'archivedAt',
  'generalHidden'
] as const;

export const QUERY_PROPERTIES_FIELDS = ['title', 'folderPath', 'properties'] as const;

/** Filtros de propiedad por llamada (D23); el motor admite 64 en total. */
export const PROPS_FILTERS_MAX = 32;
/** Títulos de `linksTo` de `hebra_search` por llamada (D23). */
export const LINKS_TO_MAX = 8;

export const searchInputShape = {
  query: z.string().min(1),
  limit: z.number().int().min(1).max(50).optional(),
  cursor: cursorField,
  folder: z.string().optional()
    .describe('Ruta de carpeta, como `path` de hebra_list_folders.'),
  /** Igual que en `hebra_list_notes`: con `folder`, incluye su subárbol. */
  subfolders: z.boolean().optional(),
  tag: z.string().optional(),
  props: z
    .array(z.object({ key: z.string().min(1), value: z.string().nullable() }))
    .min(1)
    .max(PROPS_FILTERS_MAX)
    .optional()
    .describe('Solo notas con estas propiedades del frontmatter (todas a la vez). `value`: el valor entero, sin distinguir mayúsculas ni tildes; `null`: que tenga la clave, con cualquier valor.'),
  linksTo: z
    .array(z.string())
    .min(1)
    .max(LINKS_TO_MAX)
    .optional()
    .describe('Solo notas con un enlace a una nota con este título ENTERO, no un id (sin distinguir mayúsculas ni tildes; varios, todos a la vez). Sin nota con ese título, lista vacía.'),
  titleOnly: z.boolean().optional().describe('Buscar `query` solo en el título. Def. `false`.'),
  fields: z
    .array(z.enum(SEARCH_FIELDS))
    .min(1)
    .optional()
    .describe('Solo estos campos de cada resultado (`id` siempre). Ausente: todos.')
};

/** `hebra_list_properties` (D23). */
export const listPropertiesInputShape = {
  key: z
    .string()
    .min(1)
    .optional()
    .describe('Una clave de propiedad: da sus valores con su recuento. Ausente: las claves con su recuento.'),
  limit: z.number().int().min(1).max(500).optional(),
  cursor: cursorField
};

/** Los operadores de `PropsFilterOp` del motor, ni uno más. */
const PROPS_FILTER_OPS = [
  'equals',
  'not-equals',
  'contains',
  'not-contains',
  'greater-than',
  'greater-or-equal',
  'less-than',
  'less-or-equal',
  'exists',
  'missing'
] as const;

/** `hebra_query_properties` (D23). Un operador de comparación sin `value` lo rechaza la
 *  herramienta con `invalid_input`. */
export const queryPropertiesInputShape = {
  filters: z
    .array(
      z.object({
        key: z.string().min(1),
        op: z.enum(PROPS_FILTER_OPS),
        value: z.string().nullable().optional()
      })
    )
    .max(PROPS_FILTERS_MAX)
    .optional()
    .describe('Todos a la vez. `exists` y `missing` no llevan `value`; los demás, sí. `equals` y `contains` no distinguen mayúsculas ASCII; `greater-*` y `less-*` comparan como número si los dos lados lo son y si no como texto, así que valen para fechas ISO. `not-equals` y `not-contains` exigen que la nota tenga la propiedad. `null` y `~` de YAML cuentan como sin valor. Sin `filters`, todas las notas.'),
  folder: z.string().optional()
    .describe('Ruta de carpeta, como `path` de hebra_list_folders.'),
  subfolders: z.boolean().optional(),
  sort: z
    .object({
      key: z.string().min(1).nullable().optional(),
      direction: z.enum(['ascending', 'descending']).optional(),
      empty: z.enum(['first', 'last']).optional()
    })
    .optional()
    .describe('`key`: la propiedad por la que ordenar; ausente o `null`, por título. `direction`: def. `ascending`. `empty`: dónde van las notas sin esa propiedad, por título; def. `last`.'),
  properties: z
    .array(z.string().min(1))
    .max(PROPS_FILTERS_MAX)
    .optional()
    .describe('Las claves cuyos valores devolver en cada nota. Ausente: las de `filters` y `sort`.'),
  limit: z.number().int().min(1).max(100).optional(),
  cursor: cursorField,
  fields: z
    .array(z.enum(QUERY_PROPERTIES_FIELDS))
    .min(1)
    .optional()
    .describe('Solo estos campos de cada nota (`id` siempre). Ausente: todos.')
};

export const listNotesInputShape = {
  folder: z.string().optional()
    .describe('Ruta de carpeta, como `path` de hebra_list_folders.'),
  /** Con `folder`, incluye también las notas de sus subcarpetas (carpetas reales,
   *  decisión de David del 27 sep 2026). Ausente o `false`: solo las directas, como
   *  siempre. Sin `folder`, no tiene efecto. */
  subfolders: z.boolean().optional(),
  tag: z.string().optional(),
  /** D23: `true` lista las notas archivadas (de la última archivada a la primera); no se
   *  combina con `folder` ni `tag` (`invalid_input`). Ausente o `false`: las no archivadas. */
  archived: z.boolean().optional()
    .describe('`true`: las notas archivadas, la última archivada primero. No se combina con `folder` ni `tag`. Ausente o `false`: las no archivadas.'),
  cursor: cursorField,
  limit: z.number().int().min(1).max(100).optional(),
  fields: z
    .array(z.enum(LIST_NOTES_FIELDS))
    .min(1)
    .optional()
    .describe('Solo estos campos de cada nota (`id` siempre). Ausente: todos.')
};

/** Apartado de una nota (D11). Sin `.min()`/`.max()`: los límites los aplica la herramienta
 *  con `invalid_input`, sin eco de la entrada. `headingOccurrence` sin `heading` es
 *  `invalid_input`. */
const headingField = z
  .string()
  .optional()
  .describe('Título de un apartado (de hebra_note_outline). Con él, solo ese apartado.');
const headingOccurrenceField = z
  .number()
  .int()
  .min(1)
  .optional()
  .describe('Si el título se repite, cuál (`occurrence` de hebra_note_outline). Solo con `heading`.');

export const readNoteInputShape = {
  id: z.string().optional(),
  title: z.string().optional(),
  heading: headingField,
  headingOccurrence: headingOccurrenceField,
  /** D13: un tramo de líneas; no se combina con `heading` (`invalid_input`). */
  lines: z
    .object({
      from: z.number().int().min(1).describe('Primera línea (1-based), como `line` de hebra_grep.'),
      to: z
        .number()
        .int()
        .min(1)
        .optional()
        .describe('Última línea, incluida. Ausente o más allá del tope: hasta el tope de líneas por lectura.')
    })
    .optional()
    .describe('Solo esas líneas de la nota (numeración de la nota entera). No con `heading`.')
};

/**
 * `hebra_grep` (D13). Sin `.min()`/`.max()` en `pattern`: los límites los aplica la
 * herramienta con `invalid_input`, sin eco de la entrada (como `heading`).
 */
export const grepInputShape = {
  pattern: z
    .string()
    .describe('Texto literal o, con `regex: true`, expresión regular de JavaScript (bandera `u`). Por líneas: nada casa a través de un salto de línea.'),
  regex: z.boolean().optional().describe('`pattern` es una expresión regular. Def. `false` (literal).'),
  caseSensitive: z
    .boolean()
    .optional()
    .describe('Distinguir mayúsculas. Def. `false`. Las tildes cuentan siempre.'),
  folder: z.string().optional().describe('Ruta de carpeta, como `path` de hebra_list_folders.'),
  subfolders: z.boolean().optional(),
  tag: z.string().optional(),
  contextLines: z
    .number()
    .int()
    .min(0)
    .max(5)
    .optional()
    .describe('Líneas de contexto antes y después de cada coincidencia (0-5). Def. 0.'),
  limit: z.number().int().min(1).max(100).optional(),
  cursor: cursorField
};

/** `hebra_note_outline` (D11): como `hebra_read_note` para elegir la nota. */
export const noteOutlineInputShape = {
  id: z.string().optional(),
  title: z.string().optional(),
  maxLevel: z
    .number()
    .int()
    .min(1)
    .max(6)
    .optional()
    .describe('Solo los encabezados de este nivel (1-6) o menor.'),
  limit: z.number().int().min(1).max(500).optional(),
  cursor: cursorField
};

/** `hebra_note_authors` (D23): la nota, por su `id`. */
export const noteAuthorsInputShape = {
  id: z.string().describe('Id de la nota.')
};

/** `limit` y `cursor` valen para `outgoing` y `backlinks` a la vez; `nextCursor` existe
 *  si a alguna de las dos le queda algo. Sin `limit`, todo. */
export const linksInputShape = {
  id: z.string(),
  limit: z.number().int().min(1).max(200).optional(),
  cursor: cursorField
};

/** Sin `limit`, todas (como antes de paginar). */
export const listTagsInputShape = {
  limit: z.number().int().min(1).max(500).optional(),
  cursor: cursorField
};

export const listFoldersInputShape = {
  limit: z.number().int().min(1).max(500).optional(),
  cursor: cursorField
};

/** Sin `.max()` a propósito (SPEC.md §5, L3b): el límite de `body` lo aplica
 *  `create-note.ts` con `invalid_input`, sin eco de la entrada. */
export const createNoteInputShape = {
  body: z.string(),
  folder: z.string().optional()
    .describe('Ruta de carpeta, como `path` de hebra_list_folders.'),
  operationId: z
    .string()
    .optional()
    .describe('Opcional: id único de esta creación (un UUID). Reintentar con el mismo (p. ej. tras busy_other_instance o una respuesta perdida) no crea otra nota (durante 24 h) y devuelve la primera con `replayed: true`.')
};

/** Sin `.max()`: el límite de `text` y el de `operationId` los aplica `append-to-note.ts`. */
export const appendToNoteInputShape = {
  id: z.string(),
  text: z.string(),
  heading: z
    .string()
    .optional()
    .describe('Título de un apartado (de hebra_note_outline): el texto va al final de ese apartado, subapartados incluidos. Sin él, al final de la nota.'),
  headingOccurrence: headingOccurrenceField,
  operationId: z
    .string()
    .optional()
    .describe('Opcional: id único de este añadido (un UUID). Reintentar con el mismo no vuelve a añadir el texto (durante 24 h) y devuelve la misma respuesta con `replayed: true`.')
};

/** Sin `.min()`/`.max()`: número de sustituciones, tamaños y `operationId` los aplica
 *  `edit-note.ts` con `invalid_input`, sin eco de la entrada. */
export const editNoteInputShape = {
  id: z.string(),
  edits: z.array(
    z.object({
      find: z.string().describe('Texto EXACTO del cuerpo leído; tiene que aparecer una sola vez.'),
      replace: z.string()
    })
  ),
  expectedRevision: z.string().describe('La `revision` que devolvió hebra_read_note.'),
  operationId: z
    .string()
    .describe('Id único de esta edición (un UUID). Reintentar con el mismo no la repite.')
};

/** Organización de notas (D2 ampliada): todo por id, los de `hebra_list_notes`/
 *  `hebra_list_folders`. La raíz es la carpeta `"root"`. */
const FOLDER_ID_HINT = 'Id de carpeta de hebra_list_folders ("root" es la raíz).';

/** Carpetas (D9, 3 oct 2026): crear y renombrar. Sin `.max()` en `name`: el nombre lo
 *  valida `src/store/folders.ts` con `invalid_input`, sin eco de la entrada. */
const FOLDER_NAME_HINT =
  'Nombre de la carpeta (hasta 255 caracteres, sin "/"; se recortan los espacios de los extremos).';

export const createFolderInputShape = {
  name: z.string().describe(FOLDER_NAME_HINT),
  parent: z
    .string()
    .optional()
    .describe('Ruta de la carpeta padre, como `path` de hebra_list_folders. Sin `parent` ni `parentId`, la raíz.'),
  parentId: z
    .string()
    .optional()
    .describe('Id de la carpeta padre (hebra_list_folders; "root" es la raíz), en vez de `parent`.')
};

export const renameFolderInputShape = {
  folderId: z.string().describe(FOLDER_ID_HINT),
  name: z.string().describe(FOLDER_NAME_HINT)
};

/** Mandar una carpeta a la papelera y sacarla (D29, 28 nov 2026). */
export const trashFolderInputShape = {
  folderId: z.string().max(200).describe('Id de carpeta de hebra_list_folders (no la raíz).')
};

export const restoreFolderInputShape = {
  folderId: z
    .string()
    .max(200)
    .describe('Id de una carpeta de la papelera: hebra_list_trash con kind "folders".')
};

/** Añadir un adjunto (D9). Sin `.max()`: el tamaño (5 MiB decodificados), el nombre y
 *  `operationId` los aplica `add-attachment.ts` con sus códigos, sin eco de la entrada. */
export const addAttachmentInputShape = {
  id: z.string(),
  name: z
    .string()
    .describe('Nombre del fichero, con extensión (p. ej. `captura.png`). Sin | [ ] \\ # ni saltos de línea.'),
  dataBase64: z
    .string()
    .describe('Contenido en base64 estándar (como mucho 5 MiB decodificados); se ignoran espacios y saltos de línea.'),
  heading: z
    .string()
    .optional()
    .describe('Título de un apartado (de hebra_note_outline): la referencia al adjunto va al final de ese apartado, subapartados incluidos. Sin él, al final de la nota.'),
  headingOccurrence: headingOccurrenceField,
  mimeType: z
    .string()
    .optional()
    .describe('Tipo declarado. Las imágenes y el PDF se reconocen por su contenido; para texto, Markdown, CSV o JSON basta este tipo o la extensión del nombre.'),
  operationId: z
    .string()
    .describe('Id único de esta operación (un UUID). Reintentar con el mismo no vuelve a añadir el adjunto.')
};

/** D23: lo que exige, opcional, mover, mandar a la papelera y sacar. */
const GUARD_REVISION_HINT =
  'Opcional: la `revision` que devolvió hebra_read_note o una edición. Si el texto de la nota cambió desde entonces, revision_conflict sin escribir.';

export const moveNoteInputShape = {
  id: z.string(),
  folderId: z.string().describe(FOLDER_ID_HINT),
  expectedRevision: z.string().optional().describe(GUARD_REVISION_HINT)
};

export const setFavoriteInputShape = {
  id: z.string(),
  favorite: z.boolean()
};

export const setArchivedInputShape = {
  id: z.string(),
  archived: z.boolean()
};

/** Papelera (ampliación de D2, 30 sep 2026): mandar y sacar, por id. Nada de purgar ni
 *  vaciar la papelera. */
export const trashNoteInputShape = {
  id: z.string(),
  expectedRevision: z.string().optional().describe(GUARD_REVISION_HINT)
};

export const restoreNoteInputShape = {
  id: z.string().describe('Id de una nota de hebra_list_trash.'),
  expectedRevision: z
    .string()
    .optional()
    .describe(
      `${GUARD_REVISION_HINT} Solo la que leíste ANTES de mandarla a la papelera: hebra_list_trash no da revisión y hebra_read_note no lee una nota de la papelera.`
    )
};

/** D23: ocultar del listado general y quitar la marca de conflicto, por id. */
export const setHiddenInputShape = {
  id: z.string(),
  hidden: z.boolean().describe('true la oculta del listado general; false la vuelve a mostrar.')
};

export const clearConflictInputShape = {
  id: z.string().describe('Id de una copia de conflicto (`isConflictCopy: true`).')
};

export const listTrashInputShape = {
  /** D23: `folders` lista las carpetas de la papelera; `notes` o ausente, las notas. */
  kind: z.enum(['notes', 'folders']).optional()
    .describe('`folders`: las carpetas de la papelera. `notes` o ausente: las notas.'),
  cursor: cursorField,
  limit: z.number().int().min(1).max(100).optional()
};

/** Ficheros sueltos (D10, 9 oct 2026): listar, mandar a la papelera y sacar, por id. Nada
 *  de purgar (leer y reemplazar el texto, D15, y crear, renombrar, mover y duplicar, D17,
 *  abajo). Sin
 *  `.min()`/`.max()` en `name`: su longitud (1–255) la aplica `files.ts` con
 *  `invalid_input`, sin eco de la entrada. */
export const listFilesInputShape = {
  folder: z.string().optional()
    .describe('Ruta de carpeta, como `path` de hebra_list_folders.'),
  /** Igual que en `hebra_list_notes`: con `folder`, incluye su subárbol. */
  subfolders: z.boolean().optional(),
  name: z
    .string()
    .optional()
    .describe('Solo los ficheros cuyo nombre contiene este texto, sin distinguir mayúsculas (1 a 255 caracteres).'),
  trashed: z
    .boolean()
    .optional()
    .describe('`true`: los ficheros de la papelera, el último en entrar primero. Ausente o `false`: los vivos, por nombre.'),
  limit: z.number().int().min(1).max(100).optional(),
  cursor: cursorField
};

/** `hebra_list_organizations` (D22): sin `space`, una organización no es un selector. */
export const listOrganizationsInputShape = {
  limit: z.number().int().min(1).max(100).optional(),
  cursor: cursorField
};

export const trashFileInputShape = {
  id: z.string().describe('Id de un fichero de hebra_list_files.')
};

export const restoreFileInputShape = {
  id: z.string().describe('Id de un fichero de hebra_list_files con `trashed: true`.')
};

/** Leer y reemplazar el contenido de un fichero suelto (D15, 10 oct 2026). */
export const readFileInputShape = {
  id: z.string().describe('Id de un fichero de hebra_list_files (vivo, no de la papelera).'),
  offset: z
    .number()
    .int()
    .min(0)
    .optional()
    .describe('Solo ficheros de texto: carácter por el que empezar. Por defecto 0.'),
  maxChars: z
    .number()
    .int()
    .min(1)
    .max(100_000)
    .optional()
    .describe('Solo ficheros de texto: cuántos caracteres devolver. Por defecto y máximo 100 000.')
};

/** Sin `.max()` en `text` ni en los ids: los topes los aplica `replace-file-text.ts` con
 *  `file_too_large` o `invalid_input`, sin eco, y otra vez el escritor. */
export const replaceFileTextInputShape = {
  id: z.string().describe('Id de un fichero de texto de hebra_list_files.'),
  expectedSha256: z
    .string()
    .describe('`sha256` que dio hebra_read_file: el contenido sobre el que se escribe. Si el fichero cambió desde entonces, file_changed.'),
  text: z
    .string()
    .optional()
    .describe('El contenido nuevo ENTERO (UTF-8, hasta 1 000 000 bytes). Exactamente uno de `text` y `undoOperationId`.'),
  undoOperationId: z
    .string()
    .optional()
    .describe('En vez de `text`: el operationId de un reemplazo anterior de este fichero (7 días) para volver al contenido que tenía antes.'),
  operationId: z
    .string()
    .describe('Id único de esta operación (un UUID). Reintentar con el mismo no vuelve a escribir.')
};

/** Crear, renombrar, mover y duplicar un fichero suelto (D17, 12 oct 2026). Sin `.max()`
 *  en los textos: el nombre (1–255 tras recortar), el texto (1 000 000 bytes) y
 *  `operationId` los aplica `loose-files.ts` con sus códigos, sin eco, y otra vez el
 *  escritor. */
const FILE_NAME_HINT =
  'Nombre del fichero CON extensión (hasta 255 caracteres; sin / | [ ] \\ # ni saltos de línea; se recortan los espacios de los extremos).';
const FILE_FOLDER_HINT = 'Ruta de la carpeta de destino, como `path` de hebra_list_folders.';
const FILE_FOLDER_ID_HINT =
  'Id de la carpeta de destino (hebra_list_folders), en vez de `folder`. "root" (la raíz) se rechaza con folder_required: no se ve en la app.';
const FILE_OPERATION_ID = z
  .string()
  .describe('Id único de esta operación (un UUID). Reintentar con el mismo no vuelve a escribir.');

export const createFileInputShape = {
  folder: z.string().optional().describe(`${FILE_FOLDER_HINT} Obligatoria \`folder\` o \`folderId\`: la raíz no se ve en la app (folder_required).`),
  folderId: z.string().optional().describe(FILE_FOLDER_ID_HINT),
  name: z
    .string()
    .describe(`${FILE_NAME_HINT} Extensión .base, .yaml, .yml, .json, .csv o .txt (un .md es una nota: hebra_create_note).`),
  text: z.string().describe('Contenido entero, UTF-8 (hasta 1 000 000 bytes).'),
  operationId: FILE_OPERATION_ID
};

export const renameFileInputShape = {
  id: z.string().describe('Id de un fichero de hebra_list_files (vivo).'),
  name: z.string().describe(`${FILE_NAME_HINT} La extensión no puede cambiar.`),
  operationId: FILE_OPERATION_ID
};

export const moveFileInputShape = {
  id: z.string().describe('Id de un fichero de hebra_list_files (vivo).'),
  folder: z.string().optional().describe(`${FILE_FOLDER_HINT} Obligatoria \`folder\` o \`folderId\`: la raíz no se ve en la app (folder_required).`),
  folderId: z.string().optional().describe(FILE_FOLDER_ID_HINT),
  operationId: FILE_OPERATION_ID
};

export const duplicateFileInputShape = {
  id: z.string().describe('Id del fichero de hebra_list_files (vivo) que se copia.'),
  name: z.string().describe(`${FILE_NAME_HINT} Con la misma extensión que el original.`),
  folder: z
    .string()
    .optional()
    .describe(`${FILE_FOLDER_HINT} Sin \`folder\` ni \`folderId\`, la carpeta del original (si es la raíz, folder_required).`),
  folderId: z.string().optional().describe(FILE_FOLDER_ID_HINT),
  operationId: FILE_OPERATION_ID
};

/** Versiones anteriores (ampliación de D2, 30 sep 2026). */
const VERSION_ID = z.number().int().min(1).describe('versionId de hebra_list_versions.');

export const listVersionsInputShape = {
  id: z.string(),
  limit: z.number().int().min(1).max(200).optional().describe('Máximo de resultados por página.'),
  cursor: cursorField
};

/** HS-5: de dónde sale la versión en un espacio compartido. */
const VERSION_SOURCE = z
  .enum(['server', 'local'])
  .optional()
  .describe(
    'Solo con `space`: `server` (por defecto), el historial del espacio en el servidor; `local`, las versiones de este dispositivo. Pasa el `source` que devolvió hebra_list_versions: restaurar solo usa una local con `local` explícito.'
  );

export const readVersionInputShape = {
  id: z.string(),
  versionId: VERSION_ID,
  authors: z
    .boolean()
    .optional()
    .describe(
      'Solo con `space` y una versión del servidor: devuelve además `authorRuns`, el texto de la versión en tramos con su autor. Lee todas las versiones de la nota: más lento, y con demasiadas (o una a la vez ya en curso) sale `authorRuns: null` con `authorsReason`.'
    ),
  source: VERSION_SOURCE
};

/** Sin `.min()`/`.max()` en `operationId`: como `editNoteInputShape`, lo aplica
 *  `versions.ts` con `invalid_input`. */
export const restoreVersionInputShape = {
  id: z.string(),
  versionId: VERSION_ID,
  expectedRevision: z.string().describe('La `revision` que devolvió hebra_read_note.'),
  operationId: z
    .string()
    .describe('Id único de esta restauración (un UUID). Reintentar con el mismo no la repite.'),
  source: VERSION_SOURCE
};

/** Adjuntos en solo lectura (ampliación de D2, 30 sep 2026). */
export const listAttachmentsInputShape = {
  id: z.string(),
  limit: z.number().int().min(1).max(200).optional().describe('Máximo de resultados por página.'),
  cursor: cursorField
};

export const readAttachmentInputShape = {
  id: z.string(),
  attachmentId: z.string().describe('attachmentId de hebra_list_attachments (SHA-256).'),
  offset: z
    .number()
    .int()
    .min(0)
    .optional()
    .describe('Solo adjuntos de texto: carácter por el que empezar. Por defecto 0.'),
  maxChars: z
    .number()
    .int()
    .min(1)
    .max(100_000)
    .optional()
    .describe('Solo adjuntos de texto: cuántos caracteres devolver. Por defecto y máximo 100 000.')
};

/** `hebra_replace_in_notes` (D14, 10 oct 2026): una herramienta con `mode`. Cada modo
 *  admite solo sus campos; el resto lo rechaza `replace-in-notes.ts` con `invalid_input`,
 *  sin eco. Sin `.max()` en los textos: los topes los aplica el escritor, igual. */
export const replaceInNotesInputShape = {
  mode: z
    .enum(['simulate', 'preview', 'apply', 'undo'])
    .describe('`simulate` (obligatorio primero), `preview` (más páginas del plan), `apply` o `undo`.'),
  pattern: z
    .string()
    .optional()
    .describe('simulate: texto literal o, con `regex: true`, expresión regular de JavaScript (bandera `u`), como en hebra_grep: línea a línea.'),
  regex: z.boolean().optional().describe('simulate: `pattern` es una expresión regular. Def. `false`.'),
  caseSensitive: z.boolean().optional().describe('simulate: distinguir mayúsculas. Def. `false`.'),
  replacement: z
    .string()
    .optional()
    .describe('simulate: el texto que sustituye cada coincidencia. Literal; con `regex`, `$1`…`$99`, `$<nombre>`, `$&` y `$$` (un `$`).'),
  folder: z.string().optional().describe('simulate: ruta de carpeta, como `path` de hebra_list_folders.'),
  subfolders: z.boolean().optional().describe('simulate: con `folder`, también sus subcarpetas.'),
  tag: z.string().optional().describe('simulate: solo notas con esta etiqueta (o una descendiente).'),
  ids: z.array(z.string()).optional().describe('simulate: solo estas notas (hasta 200 ids).'),
  maxNotes: z.number().int().min(1).max(200).optional().describe('simulate: notas como mucho en el plan (1-200). Def. 200.'),
  after: z.string().optional().describe('simulate: `continueAfter` de una simulación anterior, para seguir el ámbito.'),
  planId: z.string().optional().describe('preview, apply, undo: el `planId` de la simulación.'),
  cursor: z.string().optional().describe('preview: `nextCursor` de la página anterior del plan.'),
  limit: z.number().int().min(1).max(200).optional().describe('simulate, preview: notas por página (1-200). Def. 50.'),
  operationId: z
    .string()
    .optional()
    .describe('apply: id único de esta aplicación (un UUID). Reintentar con el mismo no repite nada y sigue lo pendiente.')
};

/** Un ID nuevo del JDex y la auditoría Johnny.Decimal (D18, 19 oct 2026). */
const JD_JDEX_FOLDER_HINT =
  'Id de la carpeta del JDex (00.00), de hebra_list_folders, si no es la que se detecta en 00-09/00.';
const JD_TEMPLATES_FOLDER_HINT =
  'Id de la carpeta de plantillas (00.03), de hebra_list_folders, si no es la que se detecta en 00-09/00.';

export const jdNewIdInputShape = {
  mode: z.enum(['simulate', 'apply']).describe('`simulate` (obligatorio primero) o `apply`.'),
  category: z.string().max(16).optional().describe('simulate: número de una categoría que ya existe, dos cifras («21»).'),
  title: z.string().max(1_000).optional().describe('simulate: título del ID nuevo, sin número delante.'),
  // Los topes son los del socket del escritor (`jdNewIdRequestOf`).
  systemId: z
    .string()
    .max(16)
    .optional()
    .describe('simulate: sistema de la categoría con varios sistemas («D01»). Ausente: el de por defecto.'),
  createFolder: z
    .boolean()
    .optional()
    .describe('simulate: crear también la carpeta del ID dentro de la de la categoría. Def. `true`.'),
  jdexFolderId: z.string().max(200).optional().describe(`simulate: ${JD_JDEX_FOLDER_HINT}`),
  templatesFolderId: z.string().max(200).optional().describe(`simulate: ${JD_TEMPLATES_FOLDER_HINT}`),
  planId: z.string().max(200).optional().describe('apply: el `planId` de la simulación (vale una hora).'),
  operationId: z
    .string()
    .max(200)
    .optional()
    .describe('apply: id único de esta aplicación (un UUID). Reintentar con el mismo completa lo que falte sin duplicar.')
};

/** Mover a un ID del JDex (D19, 19 oct 2026). Topes como los del socket del escritor. */
export const jdMoveInputShape = {
  mode: z.enum(['simulate', 'apply', 'undo']).describe('`simulate` (obligatorio primero), `apply` o `undo`.'),
  kind: z.enum(['note', 'file', 'folder']).optional().describe('simulate: qué se mueve: una nota, un fichero suelto o una carpeta.'),
  id: z.string().max(200).optional().describe('simulate: id de la nota, del fichero (hebra_list_files) o de la carpeta (hebra_list_folders).'),
  toId: z.string().max(32).optional().describe('simulate: ID de destino del JDex («21.34»); tiene que tener su nota en el JDex.'),
  subfolder: z.string().max(1_000).optional().describe('simulate: una subcarpeta dentro de la del ID (un nivel); se crea si falta.'),
  as: z.string().max(1_000).optional().describe('simulate: nombre nuevo (el título, en una nota; la misma extensión, en un fichero).'),
  systemId: z.string().max(16).optional().describe('simulate: sistema del ID de destino con varios sistemas («D01»).'),
  jdexFolderId: z.string().max(200).optional().describe(`simulate: ${JD_JDEX_FOLDER_HINT}`),
  planId: z.string().max(200).optional().describe('apply, undo: el `planId` de la simulación (apply, en la hora siguiente; undo, 7 días tras aplicar).'),
  operationId: z
    .string()
    .max(200)
    .optional()
    .describe('apply, undo: id único de esta llamada (un UUID). Reintentar con el mismo no repite nada.')
};

export const jdAuditInputShape = {
  jdexFolderId: z.string().max(200).optional().describe(JD_JDEX_FOLDER_HINT),
  templatesFolderId: z.string().max(200).optional().describe(JD_TEMPLATES_FOLDER_HINT),
  limit: z.number().int().min(1).max(500).optional().describe('Hallazgos por página (1-500). Def. 200.'),
  cursor: cursorField
};
