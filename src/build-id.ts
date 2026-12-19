/**
 * Identificador de la build, la parte `+<build>` de la `release` de Bugsink
 * (`hebra-mcp@<versión>+<build>`). `scripts/build.mjs` lo fija al empaquetar con el SHA corto del
 * commit (`define`); sin empaquetar (tests, `tsx`) es `local`.
 */
declare const HEBRA_MCP_BUILD: string | undefined;

export const BUILD_ID: string = typeof HEBRA_MCP_BUILD === 'string' ? HEBRA_MCP_BUILD : 'local';
