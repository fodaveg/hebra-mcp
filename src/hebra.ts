/**
 * Punto de entrada estable de Hebra para Node (`vendor/hebra/src/lib/library/node.ts`,
 * lote L6 de Hebra, petición P1; SPEC.md §4.2, §10 L6). Desde L6c (`bb0f3d13`), TODO lo
 * que el runtime de hebra-mcp usa entra por aquí, con una ruta relativa y sin el alias
 * `$lib`: motor de sync, `SqliteLibraryEngine`/`SqliteConn`, transporte HTTP, relé de
 * blobs, vínculo de dispositivos, derivados, PKCE, código de recuperación, los TIPOS de
 * las bóvedas y de `types.ts`, `folder-tree`, `canonicalTag`, `cleanSearchPage`,
 * `SCHEMA_SQL` y el tipo `BlobBytesStore`. Ningún fichero de `src/` importa ya del alias
 * `$lib` (`scripts/check-no-hebra-code.mjs` y el `grep` de cierre de este lote lo
 * comprueban).
 *
 * Lo que sigue sin exportar aquí, a propósito (SPEC.md §4.1): las implementaciones de
 * las bóvedas sobre IndexedDB/Keychain de Tauri (solo sus interfaces), `MemoryBlobStore`
 * (vive en `vendor/hebra/src/lib/library/node-testing.ts`, solo para tests) y el
 * worker/OPFS de `web-port.ts`.
 */
export * from '../vendor/hebra/src/lib/library/node';
// El MCP combina la búsqueda de cuerpo de Hebra con su índice de subcadenas sin
// consultar las ramas de dibujos y nombres de ficheros incrustados (privacidad M6).
export {
  flushSubstringPending,
  sqliteResultCode,
  SUBSTRING_INDEX_READY_SQL,
  substringColumn,
  substringResidualSql,
  substringSnippet
} from '../vendor/hebra/src/lib/library/substring-search';
// Las consultas de propiedades: el filtro de `props_query` sin su orden, que mira toda la
// biblioteca, y el plegado de títulos de `linksto:` (`src/store/props-sql.ts`).
export { propsFilterSql } from '../vendor/hebra/src/lib/library/props-store';
export { foldFileName } from '../vendor/hebra/src/lib/library/file-name-hits';
export type { PropsFilterOp, PropsQueryFilter, PropsQueryFilters } from '../vendor/hebra/src/lib/library/types';
// Si el cuerpo indexado de una fila es su `search_body` (TRA-18: el cuerpo sin los
// comentarios de Obsidian): la condición del prefiltro de `hebra_grep` que mira el cuerpo
// en bruto de las notas con comentarios (`src/store/grep-sql.ts`).
export { searchBodyInUseSql } from '../vendor/hebra/src/lib/library/search-body';
// La lista de una credencial de notas (`src/store/notes-among.ts`): si una fila de `noteSummary`
// está anclada en el ámbito, con las reglas de la app.
export { pinnedHereInScope } from '../vendor/hebra/src/lib/library/pin-places';
export { SEARCH_MARK_START, SEARCH_MARK_END } from '../vendor/hebra/src/lib/library/types';
export type { NoteMutationGuard, FolderMutationGuard } from '../vendor/hebra/src/lib/library/types';
// El error del relé de Blob V2 (lo lanza `HttpBlobRelayV2`, ya empaquetado): `SyncRunner`
// reconoce con él un 429 al bajar un adjunto y espera antes de reintentar.
export { BlobRelayV2Error } from '../vendor/hebra/src/lib/vault/blob-v2/relay-error';

// D23: el Markdown de una nota con el `![[nombre]]` de un fichero renombrado, con el escáner
// real de la app. El resto de ese módulo (dibujos) no se usa.
export { renameFileEmbedInMarkdown } from '../vendor/hebra/src/lib/library-ui/drawing-file-rename';

// H-L7: protocolo compartido de concesiones de dispositivo, sin copiar criptografía.
// El nombre de un espacio vive cifrado en su registro de alta; se lee con la sonda de Hebra.
export { readSpaceMeta } from '../vendor/hebra/src/lib/spaces/space-key-check';
export { openAgentSpaceGrant, agentDeviceKeyId, parseAgentSpaceGrant } from '../vendor/hebra/src/lib/spaces/agent-space-grant';

// HS-5 (§28 de Hebra): el historial compartido de las notas de un espacio. La lectura y el
// descifrado (`space-history-client.ts`) y los autores (`space-history.ts`) son los de la app;
// aquí solo se cablean a las herramientas de versiones (`src/server/tools/space-versions.ts`).
export {
  listSpaceHistory,
  readSpaceHistory,
  spaceHistoryTransport,
  type SpaceHistoryListing,
  type SpaceHistoryTransport,
  type SpaceHistoryUnavailableReason,
  type SpaceHistoryVersion
} from '../vendor/hebra/src/lib/library/space-history-client';
export {
  authorRuns,
  buildHistoryContext,
  versionSummaries,
  type AuthorRun,
  type HistoryActorKind,
  type HistoryWriter,
  type RunOwner,
  type SpaceHistoryEntry
} from '../vendor/hebra/src/lib/library/space-history';
