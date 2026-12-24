/**
 * Las herramientas de una conexión limitada (D31, SPEC.md §12.11). Es una lista cerrada y escrita
 * a mano: una herramienta nueva, aunque lea, no llega a estas conexiones hasta que alguien la
 * añade aquí. `test/access/limited-tools.test.ts` comprueba que todas llevan `readOnlyHint`.
 *
 * Fuera a propósito, aunque lean: el estado del vínculo, la papelera, los autores, la lista de
 * organizaciones (datos de otras personas) y la auditoría Johnny.Decimal.
 */
export const LIBRARY_READ_TOOLS: ReadonlySet<string> = new Set([
  'hebra_search',
  'hebra_grep',
  'hebra_list_notes',
  'hebra_read_note',
  'hebra_note_outline',
  'hebra_list_tags',
  'hebra_list_properties',
  'hebra_query_properties',
  'hebra_list_folders',
  'hebra_links',
  'hebra_list_files',
  'hebra_read_file',
  'hebra_list_versions',
  'hebra_read_version',
  'hebra_list_attachments',
  'hebra_read_attachment',
  'hebra_read_sheet',
  'hebra_render_sheet'
]);

/** Dice qué espacios se pueden pedir. No abre ninguna biblioteca, así que no lleva `space`. */
export const SPACE_LIST_TOOL = 'hebra_list_spaces';
