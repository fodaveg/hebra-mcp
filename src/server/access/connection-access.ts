/**
 * Lo que decide el alcance de una conexión en cada llamada (D31 y D32, SPEC.md §12.11 y §12.12): qué
 * herramientas existen para ella, qué contexto ven y qué biblioteca abre su `space`. Lo aplica el
 * registro (`../register-tools.ts`), así que vale igual para un cliente que respeta las
 * `instructions` y para uno que no.
 */
import type { ServerContext } from '../context';
import { fullAccess } from './full-access';
import { notesAccess } from './notes-access';
import { organizationAccess } from './organization-access';
import { personalAccess } from './personal-access';
import type { ConnectionReach } from './reach';

export interface ConnectionAccess {
  /** El contexto que ven las herramientas sin `space`: lo que la conexión no alcanza no está. */
  root: ServerContext;
  /** `instructions` de `initialize`. */
  instructions: string;
  /** Descripción del campo `space` en el esquema de cada herramienta. */
  spaceHint: string;
  /** ¿Existe esta herramienta para la conexión? La que no, ni se anuncia ni se puede llamar. */
  offers(tool: string): boolean;
  /** La biblioteca de una llamada, o un `ToolError`. `space` llega tal cual lo mandó el cliente. */
  select(tool: string, space: unknown): Promise<ServerContext>;
}

const ACCESS_BY_REACH: {
  [Kind in ConnectionReach['kind']]: (
    ctx: ServerContext,
    reach: Extract<ConnectionReach, { kind: Kind }>
  ) => ConnectionAccess;
} = {
  full: fullAccess,
  personal: personalAccess,
  organization: organizationAccess,
  notes: (ctx, { within, noteIds }) => notesAccess(connectionAccess(ctx, within), noteIds)
};

export function connectionAccess<Kind extends ConnectionReach['kind']>(
  ctx: ServerContext,
  reach: Extract<ConnectionReach, { kind: Kind }>
): ConnectionAccess {
  return ACCESS_BY_REACH[reach.kind as Kind](ctx, reach);
}
