import { DATA_NOT_ORDERS_INSTRUCTION } from '../capabilities';
import type { DirectoryView, ServerContext } from '../context';
import { ToolError } from '../errors';
import type { AgentDirectory } from '../../spaces/protocol';
import type { ConnectionAccess } from './connection-access';
import type { LimitedReach } from './reach';
import { LIBRARY_READ_TOOLS, SPACE_LIST_TOOL } from './read-tools';

type DirectorySpace = AgentDirectory['organizations'][number]['spaces'][number];

const INSTRUCTIONS = [
  DATA_NOT_ORDERS_INSTRUCTION,
  `Esta conexión solo lee los espacios de una organización que están abiertos a toda ella y que tu persona ha dado a este agente. Pide la lista con ${SPACE_LIST_TOOL} y pasa su spaceId como \`space\` en cada llamada: es obligatorio. La biblioteca personal, los espacios restringidos y los de otra organización responden space_access_denied, y no hay herramientas para escribir.`
].join('\n');

/**
 * Lo puede leer toda la organización, y por eso lo que la IA escriba después no enseña nada nuevo:
 * tiene que estar abierto a todos y con nombre publicado (sin él, los demás no lo ven en el
 * catálogo). `granted` es lo que la persona dio a este agente. Un relé que no dice la visibilidad
 * cuenta como restringido.
 */
function readableByOrganization(space: DirectorySpace): boolean {
  return space.visibility === 'organization' && space.name !== null && space.granted;
}

/** El directorio de la persona, recortado a lo que alcanza la conexión. Fresco en cada lectura. */
function organizationDirectory(ctx: ServerContext, orgId: string): () => Promise<DirectoryView> {
  return async () => {
    if (!ctx.directory) throw new ToolError('space_access_denied');
    const { selfAccountId, directory } = await ctx.directory();
    const organizations = directory.organizations
      .filter((organization) => organization.orgId === orgId)
      .map((organization) => ({ ...organization, spaces: organization.spaces.filter(readableByOrganization) }));
    return { selfAccountId, directory: { organizations, spaces: [] } };
  };
}

/**
 * Solo lectura de los espacios de una organización abiertos a toda ella. Las tres condiciones se
 * miran con el directorio recién leído al elegir el espacio y otra vez antes de responder: quitar
 * el permiso o restringir el espacio a mitad de una llamada no deja salir lo ya leído. Si el
 * directorio no está disponible, no se lee nada.
 */
export function organizationAccess(
  ctx: ServerContext,
  { orgId }: Extract<LimitedReach, { kind: 'organization' }>
): ConnectionAccess {
  const directory = organizationDirectory(ctx, orgId);
  const readableSpaceIds = async (): Promise<ReadonlySet<string>> => {
    const view = await directory();
    return new Set(view.directory.organizations.flatMap(({ spaces }) => spaces.map(({ spaceId }) => spaceId)));
  };
  const assertReadable = async (spaceId: string): Promise<void> => {
    if (!(await readableSpaceIds()).has(spaceId)) throw new ToolError('space_access_denied');
  };
  const resolve = async (spaceId: string): Promise<ServerContext> => {
    if (!ctx.spaces) throw new ToolError('space_access_denied');
    await assertReadable(spaceId);
    const selected = await ctx.spaces.resolve(spaceId);
    return {
      ...selected,
      authorize: async () => {
        await selected.authorize?.();
        await assertReadable(spaceId);
      }
    };
  };
  const list = async () => {
    const readable = await readableSpaceIds();
    return ((await ctx.spaces?.list()) ?? []).filter(({ spaceId }) => readable.has(spaceId));
  };
  const root: ServerContext = { ...ctx, directory, spaces: { list, resolve } };
  return {
    root,
    instructions: INSTRUCTIONS,
    spaceHint: `Obligatorio: UUID de un espacio de ${SPACE_LIST_TOOL}.`,
    offers: (tool) => tool === SPACE_LIST_TOOL || LIBRARY_READ_TOOLS.has(tool),
    select: async (tool, space) => {
      if (tool === SPACE_LIST_TOOL) return root;
      if (typeof space !== 'string') throw new ToolError('space_access_denied', { reason: 'space_required' });
      return resolve(space);
    }
  };
}
