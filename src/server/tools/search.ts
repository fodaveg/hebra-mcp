/**
 * `hebra_search` (SPEC.md §5): FTS5 sobre el cuerpo, con `folder?`/`subfolders?`/`tag?`
 * de filtro, `limit`/`cursor` y `fields?`. El puerto (`search`) filtra EN LA CONSULTA por
 * etiqueta (`SearchFilters.tags`) y por carpeta (`NotesScope` de carpeta, con `subfolders`
 * el subárbol efectivo de `folderSubtree`, el mismo de `hebra_list_notes`); solo el filtro
 * de privados se aplica aquí, nota a nota: la paginación interna sigue pidiendo páginas
 * hasta reunir `limit` resultados visibles o agotar el almacén (SPEC.md §6.3). El cursor
 * es la clave `(updatedAt, id)` del último resultado devuelto, envuelta (`pagination.ts`):
 * reanuda exactamente tras él.
 *
 * Con algo privado configurado (o la configuración sin resolver), solo se busca en título y
 * cuerpo, incluidas subcadenas: el puerto excluye las ramas de nombres y texto de ficheros
 * incrustados sin aplicar la privacidad de esos bytes (M6). Sin nada privado, la búsqueda
 * entera del motor (`PortSearchOptions.embedded`), decidido con la configuración de ESTA
 * llamada: si cambia antes de la puerta final, la puerta repite la llamada con la nueva.
 *
 * `heading` (D11): el título del apartado más interno que contiene el fragmento del
 * `snippet` (`headingOfSnippet`, `../../store/sections.ts`), o `null`. Se lee el cuerpo
 * (`noteRead`) solo de los resultados visibles que se devuelven y solo si `heading` está
 * entre los campos pedidos; nunca el de una nota oculta ni el de una bloqueada.
 *
 * Carpeta: el ámbito del motor compara la carpeta GUARDADA de la nota con la carpeta pedida
 * (o con su subárbol efectivo) y trata como raíz las notas cuya carpeta es lápida o
 * desconocida, igual que la carpeta efectiva con la que filtraba esta herramienta. Con
 * `subfolders`, el ámbito sigue el árbol de padres efectivos y no la coincidencia de
 * prefijo de la ruta por nombre (que, con dos carpetas hermanas del mismo nombre, mezclaba
 * sus notas).
 *
 * `props`, `linksTo` y `titleOnly` (D23, `./search-filters.ts`) pasan a `SearchFilters` del motor;
 * `linksTo`, con los destinos resueltos antes solo entre las visibles. Sin ellos, nada cambia.
 *
 * Privados por página (`privacyLoad: 'lazy'`, A4 del plan de memoria, 6 nov 2026): el filtro
 * no trae la biblioteca entera; cada página que devuelve el motor se carga con
 * `ctx.privacy.ensure` antes de juzgarla (también las que se piden de más para llenar la
 * página o mirar por delante), y los destinos de `linksTo`, en `./search-filters.ts`.
 */
import { canonicalTag, encodeCursor, type NotesScope, type SearchPage } from '../../hebra';
import { tooLarge } from '../errors';
import { usageOf, type ToolContext } from '../context';
import {
  LIMITS,
  effectiveLimit,
  fillPage,
  pickFields,
  storePageSize,
  unwrapCursor,
  wrapCursor
} from '../pagination';
import { hasPrivates } from '../../privacy/config';
import { NOTE_INDEX_MAX_TEXT_BYTES, NotesTextTooLargeError } from '../../store/note-search-index';
import { headingOfSnippet } from '../../store/sections';
import type { SearchableNotes } from '../../store/types';
import { LOCKED_BODY_PREFIX } from '../../store/writes';
import type { SEARCH_FIELDS } from '../schemas';
import { resolveSearchExtra, type SearchExtraInput } from './search-filters';

export interface SearchResult {
  id: string;
  title: string;
  folderPath: string;
  tags: string[];
  snippet: string;
  /** El apartado más interno que contiene el fragmento de `snippet` (D11), o `null`. */
  heading: string | null;
  updatedAt: string;
  isConflictCopy: boolean;
}

type SearchField = (typeof SEARCH_FIELDS)[number];

interface SearchInputBase {
  query: string;
  limit?: number;
  cursor?: string;
  folder?: string;
  subfolders?: boolean;
  tag?: string;
  props?: SearchExtraInput['props'];
  linksTo?: SearchExtraInput['linksTo'];
  titleOnly?: SearchExtraInput['titleOnly'];
}

/** Con una credencial de notas (D32), dónde se busca: en las suyas que se ven y no están bloqueadas. */
function searchableNotes(ctx: ToolContext): SearchableNotes | undefined {
  const list = ctx.privacyConfig.onlyNoteIds;
  return list && {
    list,
    ids: list.filter((id) => ctx.privacy.visibleMeta(id) !== undefined && !ctx.privacy.isLockedNote(id))
  };
}

/** `port.search`, con el error de la herramienta si las notas de la credencial no caben en su índice. */
async function searchStore(
  ctx: ToolContext,
  ...request: Parameters<ToolContext['port']['search']>
): Promise<SearchPage> {
  try {
    return await ctx.port.search(...request);
  } catch (error) {
    if (error instanceof NotesTextTooLargeError) {
      throw tooLarge('noteIds', NOTE_INDEX_MAX_TEXT_BYTES, error.bytes, 'bytes');
    }
    throw error;
  }
}

/** Sin `fields`, la salida completa; con `fields`, cada elemento solo lleva `id` y esos campos. */
export async function runSearch(
  ctx: ToolContext,
  input: SearchInputBase & { fields?: undefined }
): Promise<{ results: SearchResult[]; nextCursor: string | null }>;
export async function runSearch(
  ctx: ToolContext,
  input: SearchInputBase & { fields: readonly SearchField[] }
): Promise<{ results: Partial<SearchResult>[]; nextCursor: string | null }>;
export async function runSearch(
  ctx: ToolContext,
  input: SearchInputBase & { fields?: readonly SearchField[] }
): Promise<{ results: Partial<SearchResult>[]; nextCursor: string | null }>;
export async function runSearch(
  ctx: ToolContext,
  input: SearchInputBase & { fields?: readonly SearchField[] }
): Promise<{ results: Partial<SearchResult>[]; nextCursor: string | null }> {
  const limit = effectiveLimit(input.limit, LIMITS.search);
  const startCursor = input.cursor !== undefined ? unwrapCursor('s1', input.cursor) : null;
  const empty = { results: [], nextCursor: null };

  let tagFilter: string | undefined;
  if (input.tag !== undefined) {
    const canonical = canonicalTag(input.tag)?.tag;
    if (!canonical || ctx.privacy.isTagHidden(canonical)) return empty;
    tagFilter = canonical;
  }

  let scope: NotesScope | null = null;
  if (input.folder !== undefined) {
    const resolved = ctx.privacy.folderIdForPath(input.folder);
    if (!resolved || ctx.privacy.isFolderHidden(resolved)) return empty;
    scope = input.subfolders
      ? { kind: 'folder', folderId: resolved, subfolders: true }
      : { kind: 'folder', folderId: resolved };
  }

  // `props`, `linksTo` y `titleOnly` (D23): `linksTo`, resuelto solo contra lo visible.
  const extra = await resolveSearchExtra(ctx, input);
  if (!extra) return empty;

  // Cada resultado que sale, con su carpeta, para la puerta final (`../privacy-gate.ts`):
  // antes de responder lo vuelve a juzgar con el filtro de ahora y el sello de la fila con la
  // que se decidió que se veía, y si ya no se ve o cambió, repite la llamada (C1, y la 2.ª
  // revisión de Codex). El cursor sale de la última devuelta (`fillPage`).
  const used = usageOf(ctx);
  // Ficheros incrustados solo sin nada privado: la configuración de la llamada es la que la
  // puerta compara con la de ahora (`samePrivacyConfig`), así que un cambio a «con
  // privados» a mitad repite la llamada, que ya busca sin ellos.
  const embedded = !hasPrivates(ctx.privacyConfig) && !ctx.privacy.unresolved;
  const among = searchableNotes(ctx);
  const page = await fillPage({
    limit,
    startCursor,
    fetch: async (cursor, want) => {
      const stored = await searchStore(ctx, input.query, cursor, storePageSize(want), {
        ...(tagFilter ? { tags: [tagFilter] } : {}),
        ...extra.filters
      }, scope, { embedded, among });
      // `privacyLoad: 'lazy'` (A4): las notas de ESTA página del motor, antes de que `accept`
      // las juzgue; si la página se queda corta, la siguiente pasa también por aquí.
      await ctx.privacy.ensure(stored.items.map((hit) => hit.id));
      return stored;
    },
    accept: (hit) => {
      const meta = ctx.privacy.visibleMeta(hit.id);
      if (!meta) return undefined;
      if (extra.linkSources && !extra.linkSources.has(hit.id)) return undefined;
      // Una bloqueada no tiene propiedades: una fila de antes de bloquearla no la hace casar. El
      // filtro por clave y la comprobación de valores la miran sin saberlo, y aquí se quita (D23).
      if (extra.filters.props && ctx.privacy.isLockedNote(hit.id)) return undefined;
      // También la de mirar por delante: decide si hay `nextCursor`.
      const folderPath = ctx.privacy.folderPath(meta.folderId);
      used.note(hit.id);
      used.folder(meta.folderId, folderPath);
      const result: SearchResult = {
        id: hit.id,
        title: hit.title,
        folderPath,
        tags: meta.tags,
        snippet: hit.snippet,
        heading: null,
        updatedAt: new Date(hit.updatedAt).toISOString(),
        isConflictCopy: hit.conflict
      };
      return result;
    },
    cursorAfter: (hit) => encodeCursor([hit.updatedAt], hit.id)
  });

  // El cuerpo solo se lee de los resultados VISIBLES que se devuelven (`accept` ya
  // descartó los ocultos) y solo si `heading` está entre los campos pedidos (D11). Con su
  // sello: si no es la fila que dio el fragmento, la puerta repite la llamada.
  const wantsHeading = input.fields === undefined || input.fields.includes('heading');
  if (wantsHeading) {
    for (const result of page.items) {
      const note = await ctx.port.noteRead(result.id);
      if (!note || note.body.startsWith(LOCKED_BODY_PREFIX)) continue;
      used.note(note.id, note.localSeq);
      result.heading = headingOfSnippet(note.body, result.snippet);
    }
  }
  return {
    results: page.items.map((result) => pickFields(result, input.fields)),
    nextCursor: page.lastCursor === null ? null : wrapCursor('s1', page.lastCursor)
  };
}
