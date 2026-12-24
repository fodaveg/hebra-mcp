import { SERVER_INSTRUCTIONS } from '../capabilities';
import type { ServerContext } from '../context';
import { ToolError } from '../errors';
import type { ConnectionAccess } from './connection-access';

/** La conexión de siempre: todas las herramientas, lo personal y los espacios con concesión. */
export function fullAccess(ctx: ServerContext): ConnectionAccess {
  return {
    root: ctx,
    instructions: SERVER_INSTRUCTIONS,
    spaceHint: 'UUID de un espacio de hebra_list_spaces con `granted: true`; personal u omitido = biblioteca personal.',
    offers: () => true,
    select: async (tool, space) => {
      // Solo el literal exacto `personal` (u omitirlo) elige la biblioteca personal, que
      // no consulta al relé. Cualquier otro valor es un UUID que valida `resolve` (la
      // primera consulta fresca de esta invocación; la segunda, al aceptar en `runTool`).
      if (space === undefined || space === 'personal') return ctx;
      if (typeof space !== 'string' || !ctx.spaces) throw new ToolError('space_access_denied');
      // El rechazo de JD va ANTES de abrir el espacio: no cuesta una consulta fresca al
      // relé ni una apertura (MCR-06) y no revela nada de él.
      if (tool.startsWith('hebra_jd_')) throw new ToolError('space_not_supported');
      return ctx.spaces.resolve(space);
    }
  };
}
