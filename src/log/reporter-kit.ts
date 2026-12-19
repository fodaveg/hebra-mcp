/**
 * Lo que hebra-mcp usa de `@fodaveg/bugsink-reporter`, cargado con UN `import()` dinámico en el
 * primer error: el arranque no paga el SDK de Sentry (`@sentry/core` llega con `./server`), ni la
 * limpieza ni el presupuesto. `error-reports.ts` recibe el cargador por puerto; los tests lo
 * cambian por uno que cuenta las cargas.
 */

/** Las tres subrutas del paquete que usa el informe. */
export interface ReporterKit {
  readonly server: typeof import('@fodaveg/bugsink-reporter/server');
  readonly budget: typeof import('@fodaveg/bugsink-reporter/budget');
  readonly scrub: typeof import('@fodaveg/bugsink-reporter/scrub');
}

/** Carga el paquete. Si alguna subruta no carga, rechaza: quien llama lo trata como «sin informe». */
export async function loadReporterKit(): Promise<ReporterKit> {
  const [server, budget, scrub] = await Promise.all([
    import('@fodaveg/bugsink-reporter/server'),
    import('@fodaveg/bugsink-reporter/budget'),
    import('@fodaveg/bugsink-reporter/scrub')
  ]);
  return { server, budget, scrub };
}
