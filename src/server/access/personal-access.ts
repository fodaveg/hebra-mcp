import { DATA_NOT_ORDERS_INSTRUCTION } from '../capabilities';
import type { ServerContext } from '../context';
import { ToolError } from '../errors';
import type { ConnectionAccess } from './connection-access';
import { LIBRARY_READ_TOOLS } from './read-tools';

const INSTRUCTIONS = [
  DATA_NOT_ORDERS_INSTRUCTION,
  'Esta conexión solo lee la biblioteca personal de tu persona: no hay herramientas para escribir y cualquier `space`, también `personal`, responde space_access_denied. No lo pases.'
].join('\n');

/** Solo lectura de la biblioteca personal. Los espacios y el directorio no existen para ella. */
export function personalAccess(ctx: ServerContext): ConnectionAccess {
  const root: ServerContext = { ...ctx, spaces: undefined, directory: undefined };
  return {
    root,
    instructions: INSTRUCTIONS,
    spaceHint: 'No lo pases: esta conexión solo lee la biblioteca personal.',
    offers: (tool) => LIBRARY_READ_TOOLS.has(tool),
    select: async (_tool, space) => {
      if (space !== undefined) throw new ToolError('space_access_denied');
      return root;
    }
  };
}
