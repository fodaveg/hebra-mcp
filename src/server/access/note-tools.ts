/**
 * Qué herramientas valen con una credencial de notas (D32, SPEC.md §12.12). `bounded`: todo lo que
 * enseña de una nota pasa por el filtro de la llamada (`PrivacyFilter.isHiddenNote`), así que lo de
 * fuera responde como lo que no existe. `rejected`: no se puede acotar a unas notas, o no hace falta
 * para leerlas.
 *
 * Una herramienta que no está aquí se rechaza, y `test/access/notes-reach.test.ts` falla hasta que
 * alguien la clasifique. Ese test exige además, para cada `bounded`, una llamada que intente salirse.
 */
type NoteBound = 'bounded' | 'rejected';

export const NOTE_BOUND_BY_TOOL: Readonly<Record<string, NoteBound>> = {
  hebra_search: 'bounded',
  hebra_grep: 'bounded',
  hebra_list_notes: 'bounded',
  hebra_read_note: 'bounded',
  hebra_note_outline: 'bounded',
  hebra_links: 'bounded',
  hebra_list_versions: 'bounded',
  hebra_read_version: 'bounded',
  hebra_list_attachments: 'bounded',
  hebra_read_attachment: 'bounded',
  // No enseña notas: solo qué `space` puede pedir una conexión de organización.
  hebra_list_spaces: 'bounded',

  // Recuentos y carpetas: salen de una consulta sobre la biblioteca entera.
  hebra_list_tags: 'rejected',
  hebra_list_properties: 'rejected',
  hebra_query_properties: 'rejected',
  hebra_list_folders: 'rejected',
  // Ficheros sueltos: tienen carpeta propia y no son de ninguna nota.
  hebra_list_files: 'rejected',
  hebra_read_file: 'rejected',
  hebra_read_sheet: 'rejected',
  hebra_render_sheet: 'rejected',
  // Papelera, Johnny.Decimal, estado y datos de otras personas.
  hebra_list_trash: 'rejected',
  hebra_jd_audit: 'rejected',
  hebra_status: 'rejected',
  hebra_note_authors: 'rejected',
  hebra_list_organizations: 'rejected',

  // Todo lo que escribe.
  hebra_create_note: 'rejected',
  hebra_append_to_note: 'rejected',
  hebra_edit_note: 'rejected',
  hebra_replace_in_notes: 'rejected',
  hebra_move_note: 'rejected',
  hebra_set_favorite: 'rejected',
  hebra_set_archived: 'rejected',
  hebra_set_hidden: 'rejected',
  hebra_clear_conflict: 'rejected',
  hebra_trash_note: 'rejected',
  hebra_restore_note: 'rejected',
  hebra_restore_version: 'rejected',
  hebra_add_attachment: 'rejected',
  hebra_create_folder: 'rejected',
  hebra_rename_folder: 'rejected',
  hebra_trash_folder: 'rejected',
  hebra_restore_folder: 'rejected',
  hebra_create_file: 'rejected',
  hebra_rename_file: 'rejected',
  hebra_move_file: 'rejected',
  hebra_duplicate_file: 'rejected',
  hebra_replace_file_text: 'rejected',
  hebra_trash_file: 'rejected',
  hebra_restore_file: 'rejected',
  hebra_import_office: 'rejected',
  hebra_create_sheet: 'rejected',
  hebra_edit_sheet: 'rejected',
  hebra_jd_new_id: 'rejected',
  hebra_jd_move: 'rejected'
};

export function isBoundedToNotes(tool: string): boolean {
  return NOTE_BOUND_BY_TOOL[tool] === 'bounded';
}
