/**
 * La política de privacidad de hebra-mcp para lo que va a Bugsink (D2 de `@fodaveg/bugsink-reporter`,
 * SPEC.md §6.4). Lo que el paquete deja salir de un evento ya es una lista cerrada (nivel, tags del
 * contrato, tipo y pila de la excepción); aquí se decide lo propio de hebra-mcp:
 *  - NUNCA el texto de una excepción (`omitText`): puede citar una nota, una ruta o un token. Un
 *    fallo sale con su título `area: codigo` y nada más;
 *  - ninguna ruta del disco (`hideAllPaths`): de un fichero de la pila queda su nombre suelto, sin
 *    los directorios de la instalación, que llevan el usuario;
 *  - ningún dato de usuario, petición ni miga (`NO_PERSONAL_DATA`);
 *  - de los tags propios, solo la herramienta y el motivo del fallo interno (`tool`, `kind`), con
 *    valores de forma cerrada.
 */
import type { ReporterKit } from './reporter-kit';

/** Los tags propios de hebra-mcp, además de los del contrato. */
export const MCP_OWN_TAGS = ['tool', 'kind'] as const;

/** El limpiador de eventos de hebra-mcp, con las estrategias del paquete que se le pasan. */
export function createMcpScrubber(scrub: ReporterKit['scrub']) {
  return scrub.createEventScrubber({
    text: scrub.omitText,
    privacy: scrub.NO_PERSONAL_DATA,
    paths: scrub.hideAllPaths,
    appTags: scrub.codeTags(MCP_OWN_TAGS)
  });
}
