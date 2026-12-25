/**
 * Búsqueda MCP sobre texto de notas, la que se usa con algo privado configurado (sin nada
 * privado, `NodeLibraryPort.search` usa la del motor entera). El motor mezcla notas que
 * casan por cuerpo con notas que casan por dibujos, PDF o nombres de ficheros incrustados.
 * Esos recursos pueden ser privados aunque la nota que los enlaza sea visible (SPEC.md
 * §6.3, M6).
 * Se usa su rama `bodyOnly` para FTS y se añade aquí la rama de subcadenas del MISMO
 * índice de Hebra, sin consultar ningún índice de contenido incrustado.
 */
import type { DatabaseSync, StatementSync } from 'node:sqlite';
import {
  encodeCursor,
  ftsSubstringQuery,
  flushSubstringPending,
  foldFileName,
  sqliteResultCode,
  SUBSTRING_INDEX_READY_SQL,
  SUBSTRING_INDEX_VERSION,
  substringColumn,
  type SearchFilters,
  type SearchPage,
  type SqliteConn,
  type SqliteLibraryEngine
} from '../hebra';
import { exactPageAmong, substringPage, type SearchHit, type SearchRequest } from './search-pages';

/** ¿Hay algún par de `props` con valor? Sin ninguno, la búsqueda va directa, como siempre. */
export function hasValuedProps(filters: SearchFilters | null | undefined): boolean {
  return (filters?.props ?? []).some((prop) => prop.value !== null);
}

/** Valores que se pliegan por turno. Una nota no tiene tope de valores: por encima de esto se suelta
 *  el hilo y se sigue donde iba. */
const VALUE_ROWS_PER_TURN = 20_000;

/** Caracteres que se pliegan por turno, porque plegar cuesta según el largo: unos 45 ms con caracteres
 *  no ASCII (1,8 s por 20 millones, medido). */
const VALUE_CHARS_PER_TURN = 500_000;

/** Los pares con valor por clave en minúsculas, con su valor plegado. */
function valuesByKey(filters: SearchFilters): Map<string, Set<string>> {
  const wanted = new Map<string, Set<string>>();
  for (const prop of filters.props ?? []) {
    if (prop.value === null) continue;
    const key = prop.key.toLowerCase();
    let needles = wanted.get(key);
    if (!needles) wanted.set(key, (needles = new Set()));
    needles.add(foldFileName(prop.value));
  }
  return wanted;
}

/** Lo que recibe la búsqueda interna: cada clave con valor, como un par solo de clave, y una sola
 *  vez. Es un filtro previo: solo mira si la nota tiene la clave. */
function withoutValues(filters: SearchFilters): SearchFilters {
  const keys = new Set((filters.props ?? []).map((prop) => prop.key.toLowerCase()));
  return { ...filters, props: [...keys].map((key) => ({ key, value: null })) };
}

/**
 * ¿Tiene esta nota todos los pares con valor? Mira solo las filas de ESTA nota, plegando en JS con la
 * regla del motor (el valor ENTERO sin mayúsculas ni acentos), y para en cuanto los ha visto todos o
 * le falta una clave. Lee las filas de una en una, así que nunca hay en memoria más que un valor.
 * Es un generador: cede en cuanto el tramo pasa de `VALUE_ROWS_PER_TURN` filas o de
 * `VALUE_CHARS_PER_TURN` caracteres, antes de plegar el valor siguiente, para que quien lo mueve
 * suelte el hilo; cierra la consulta antes de ceder y reanuda detrás del último valor visto. Un valor
 * gigante se pliega entero: no hay forma de partirlo sin cambiar la regla. Devuelve si casa.
 */
function* noteHasValues(
  reads: { first: StatementSync; next: StatementSync },
  noteId: string,
  wanted: ReadonlyMap<string, ReadonlySet<string>>,
  budget: { rows: number; chars: number }
): Generator<void, boolean, void> {
  const spent = (): boolean => budget.rows >= VALUE_ROWS_PER_TURN || budget.chars >= VALUE_CHARS_PER_TURN;
  for (const [key, needles] of wanted) {
    const missing = new Set(needles);
    let after: string | null = null;
    while (missing.size > 0) {
      const rows = (after === null
        ? reads.first.iterate(noteId, key)
        : reads.next.iterate(noteId, key, after)) as Iterable<{ value: string }>;
      let finished = true;
      for (const row of rows) {
        const value = String(row.value);
        missing.delete(foldFileName(value));
        budget.rows += 1;
        budget.chars += value.length;
        if (missing.size === 0 || spent()) {
          after = value;
          finished = false;
          break;
        }
      }
      if (spent()) {
        budget.rows = 0;
        budget.chars = 0;
        yield;
      }
      if (missing.size === 0) break;
      if (finished) return false;
    }
  }
  return true;
}

/** Los resultados de una página que tienen todos los pares con valor, en su orden, hasta `room`. */
function* keptHits(
  db: DatabaseSync,
  items: readonly SearchHit[],
  wanted: ReadonlyMap<string, ReadonlySet<string>>,
  room: number
): Generator<void, SearchHit[], void> {
  const reads = {
    first: db.prepare('SELECT value FROM note_props WHERE note_id = ? AND key = ? ORDER BY value'),
    next: db.prepare('SELECT value FROM note_props WHERE note_id = ? AND key = ? AND value > ? ORDER BY value')
  };
  const kept: SearchHit[] = [];
  const budget = { rows: 0, chars: 0 };
  for (const item of items) {
    if (kept.length >= room) break;
    if (yield* noteHasValues(reads, item.id, wanted, budget)) kept.push(item);
  }
  return kept;
}

/** Suelta el hilo: un `await` de la cola no llega, porque son microtareas y no deja correr a nadie. */
function yieldToEventLoop(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve));
}

/**
 * La búsqueda con pares de `props` con valor, el mismo camino con algo privado y sin nada privado
 * (SPEC.md §6.3). El motor no los recibe nunca: con uno, lee todos los valores no ASCII de esa clave
 * en TODA la biblioteca, también los de notas ocultas, y mete como parámetro SQL los que pliegan
 * igual, así que la respuesta y la memoria dependerían de lo oculto.
 *
 * Un solo bucle alrededor de la búsqueda interna (`page`, la del motor o `safeTextSearch`): pide una
 * página de 200 con cada clave como filtro previo, comprueba los pares nota a nota sobre esa página,
 * mirando solo las filas de cada nota, y sigue con el `nextCursor` de la interna hasta llenar `want` o
 * agotarlas. Con el mismo orden y el mismo cursor (`updated_at`, id) que el motor con los pares
 * (`test/store/search-safe-filters.node.test.ts`). El cursor lo decodifica siempre la interna, también
 * si no casa nada: uno inválido da siempre el mismo error.
 *
 * Cada página y cada tramo de comprobación van en su propio turno de la cola (`turn`) y entre dos se
 * suelta el hilo: un recorrido largo tarda más, pero no para a las demás cuentas. `want` es el tope de
 * lo que se guarda.
 */
export async function searchCheckingValues(options: {
  db: DatabaseSync;
  cursor: string | null;
  limit: number | undefined;
  filters: SearchFilters;
  page(cursor: string | null, filters: SearchFilters): SearchPage | Promise<SearchPage>;
  turn<T>(operation: () => T): Promise<T>;
}): Promise<SearchPage> {
  const want = Math.min(Math.max(options.limit ?? 50, 1), 200);
  const wanted = valuesByKey(options.filters);
  const inner = withoutValues(options.filters);
  const items: SearchHit[] = [];
  let next = options.cursor;
  do {
    const from = next;
    const page: SearchPage = await options.turn(() => options.page(from, inner));
    const checks = keptHits(options.db, page.items, wanted, want - items.length);
    for (;;) {
      const step: IteratorResult<void, SearchHit[]> = await options.turn(() => checks.next());
      if (step.done) {
        items.push(...step.value);
        break;
      }
      await yieldToEventLoop();
    }
    next = page.nextCursor;
    if (next && items.length < want) await yieldToEventLoop();
  } while (next && items.length < want);
  const last = items.at(-1);
  return {
    items,
    nextCursor: last && items.length === want ? encodeCursor([last.updatedAt], last.id) : null
  };
}

/** De dónde lee `safeTextSearch`. */
export interface SafeSearchSource {
  engine: SqliteLibraryEngine;
  db: DatabaseSync;
  conn: SqliteConn | undefined;
  writable: boolean;
  /** Lanza un error si la conexión se cerró a la fuerza mientras se cedía el hilo. */
  alive(): void;
}

/** La página por texto: la del motor o, con `onlyIds`, la de esas notas (`./search-pages.ts`). */
function exactPage({ engine, db }: SafeSearchSource, request: SearchRequest): SearchPage {
  return request.onlyIds === undefined
    ? engine.search(request.query, request.cursor, request.limit, request.filters, request.scope)
    : exactPageAmong(engine, db, request);
}

/**
 * Página del motor sin ficheros incrustados y con subcadenas de la propia nota. Con `onlyIds`, solo de
 * esas notas, y sin leer las demás.
 *
 * Con un término negativo por subcadena el motor puede tener que dar muchas páginas hasta llenar `want`
 * (10 001 notas, `garbanzos -anzos`, `limit: 1`: 51 consultas). Entre una página y la siguiente se suelta
 * el hilo (`yieldToEventLoop`), porque `serve-http` es un solo proceso para todas las cuentas. No hay
 * conexión, transacción ni sentencia abierta a través de la cesión: cada `engine.search` es una consulta
 * completa y el filtro de exclusión se prepara una vez, fuera del bucle (las sentencias preparadas no
 * guardan cursor entre `get`). Si otra llamada escribe mientras se cede, es aceptable: el cursor es por
 * clave (`updatedAt`, `id`), no por posición. `alive` se llama tras cada cesión para que quien llama
 * aborte si la conexión se cerró a la fuerza mientras tanto.
 */
export async function safeTextSearch(
  source: SafeSearchSource,
  request: Omit<SearchRequest, 'limit' | 'filters'> & { limit: number | undefined; filters: SearchFilters | null }
): Promise<SearchPage> {
  const { engine, db } = source;
  const { query, filters, scope } = request;
  const want = Math.min(Math.max(request.limit ?? 50, 1), 200);
  const page: SearchRequest = { ...request, limit: want, filters: { ...filters, bodyOnly: true } };
  // Otros consumidores (menciones sin enlazar) piden explícitamente solo FTS exacto.
  if (filters?.bodyOnly === true) return exactPage(source, page);
  const ready = db.prepare(SUBSTRING_INDEX_READY_SQL).get(SUBSTRING_INDEX_VERSION) !== undefined;
  const substring = ready ? ftsSubstringQuery(query) : null;
  if (substring && (substring.candidates || substring.excluded) && source.writable && source.conn) {
    try {
      flushSubstringPending(source.conn);
    } catch (error) {
      const code = sqliteResultCode(error);
      if (code === null) throw error;
      console.warn('substring_flush', code);
    }
  }
  // Un término negativo por subcadena también excluye las coincidencias FTS normales.
  const excluded = substring?.excluded
    ? substringColumn(substring.excluded, filters?.titleOnly === true)
    : undefined;
  const exactItems: SearchHit[] = [];
  let exactCursor = request.cursor;
  let exact: SearchPage;
  const isExcluded = excluded
    ? db.prepare(`SELECT 1 FROM notes_trigram
          WHERE notes_trigram MATCH ? AND rowid = (SELECT rowid FROM notes WHERE id = ?)`)
    : null;
  for (;;) {
    exact = exactPage(source, { ...page, cursor: exactCursor });
    exactItems.push(...(isExcluded
      ? exact.items.filter((hit) => !isExcluded.get(excluded!, hit.id))
      : exact.items));
    exactCursor = exact.nextCursor;
    if (!(excluded && exactItems.length < want && exactCursor)) break;
    await yieldToEventLoop();
    source.alive();
  }
  const substringItems = scope && scope.kind !== 'folder' && scope.kind !== 'all'
    ? []
    : ready ? substringPage(engine, db, page) : [];
  const byId = new Map<string, SearchHit>();
  for (const item of [...exactItems, ...substringItems]) if (!byId.has(item.id)) byId.set(item.id, item);
  const items = [...byId.values()]
    .sort((a, b) => b.updatedAt - a.updatedAt || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0))
    .slice(0, want);
  return {
    ...exact,
    items,
    nextCursor: items.length === want ? encodeCursor([items[items.length - 1]!.updatedAt], items[items.length - 1]!.id) : null
  };
}
