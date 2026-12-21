/**
 * Solo para `tsc` (HS-5, 12 nov 2026), como `test/unpdf-shim.d.ts`. `notes/limits.ts` y
 * `notes/attachments.ts` de Hebra (que hebra-mcp usa para los topes y los adjuntos de una nota)
 * importan `recordDiagnostic` del registro de diagnóstico de la app (`lib/diagnostics/index.ts`),
 * que lee `import.meta.env` de Vite y carga el sumidero de Tauri con un `import()` DINÁMICO de
 * `@tauri-apps/api/core`. hebra-mcp nunca llega a ninguno de los dos. Estas dos declaraciones
 * solo evitan los `TS2339` y `TS2307` del código de Hebra sin instalar Tauri. `invoke` e
 * `InvokeArgs` llevan la forma mínima que piden los tipos de `persistence/bridge-trace.ts`.
 *
 * `space-history-client.ts` ya no es uno de esos importadores (21 dic 2026): recibe su
 * `diagnostic` inyectado. Este fichero se va cuando `limits.ts` y `attachments.ts` también lo
 * reciban inyectado.
 */
declare module '@tauri-apps/api/core' {
  export type InvokeArgs = Record<string, unknown> | number[] | ArrayBuffer | Uint8Array;
  export function invoke<T>(cmd: string, args?: InvokeArgs, options?: unknown): Promise<T>;
}

interface ImportMeta {
  readonly env: Record<string, unknown> & { readonly MODE?: string };
}
