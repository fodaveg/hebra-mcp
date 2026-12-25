/**
 * Cómo una herramienta de lectura de una nota resuelve su `id` o su `title`
 * (`hebra_read_note`, `hebra_note_outline`; SPEC.md §5): exactamente uno de los dos, la
 * misma resolución y los mismos errores en ambas.
 *
 * Por `id`, la nota tal cual; por `title`, coincidencia EXACTA (`title_norm =
 * canonicalTitle(title)`, `notesByExactTitle`) entre las notas VISIBLES. Una nota en la
 * papelera, oculta por privacidad, o simplemente inexistente, responde igual: `not_found`
 * (SPEC.md §6.3: «igual que una inexistente»).
 */
import { ToolError } from '../errors';
import { usageOf, type ToolContext } from '../context';

/** Candidatas que enseña `ambiguous_title`: acotadas, pero DESPUÉS de filtrar las ocultas,
 *  así que ni su número ni cuáles salen dependen de cuántas notas ocultas comparten título. */
const AMBIGUOUS_CANDIDATES_MAX = 50;

/** Coincidencia EXACTA de título entre las notas visibles. Se piden TODAS las notas con ese
 *  título (`notesByExactTitle`) y se filtra después: con el prefijo del motor (cortado a 50)
 *  una visible podía quedar detrás de 50 ocultas y dar un `not_found` falso. */
export async function resolveIdByTitle(ctx: ToolContext, title: string): Promise<string> {
  const { items } = await ctx.port.notesByExactTitle(title, ctx.privacyConfig.onlyNoteIds);
  // Todas las homónimas, visibles u ocultas, antes de juzgarlas (A4.0: con `privacyLoad:
  // 'lazy'` el filtro no las trae cargadas; con `'all'` no lee nada).
  await ctx.privacy.ensure(items.map((item) => item.id));
  const candidates = items.filter((item) => ctx.privacy.visibleMeta(item.id) !== undefined);
  if (candidates.length === 0) throw new ToolError('not_found');
  // Todas las visibles deciden entre «una» y «ambigua»: la puerta final las vuelve a juzgar,
  // solo por estar visibles (el título que sale es el pedido; la elegida se sella al leerla).
  const used = usageOf(ctx);
  for (const candidate of candidates) used.noteVisible(candidate.id);
  if (candidates.length > 1) {
    throw new ToolError('ambiguous_title', {
      candidates: candidates.slice(0, AMBIGUOUS_CANDIDATES_MAX).map((candidate) => {
        const meta = ctx.privacy.visibleMeta(candidate.id)!;
        const folderPath = ctx.privacy.folderPath(meta.folderId);
        used.folder(meta.folderId, folderPath);
        return { id: candidate.id, title: candidate.title, folderPath };
      })
    });
  }
  return candidates[0]!.id;
}

/** El id de la nota pedida por `id` o por `title` (exactamente uno; si no,
 *  `invalid_input`). No comprueba la visibilidad del `id`: eso lo hace quien llama al
 *  leer la nota. */
export async function resolveNoteId(
  ctx: ToolContext,
  input: { id?: string; title?: string }
): Promise<string> {
  const hasId = input.id !== undefined;
  const hasTitle = input.title !== undefined;
  if (hasId === hasTitle) throw new ToolError('invalid_input');
  return hasId ? input.id! : resolveIdByTitle(ctx, input.title!);
}
