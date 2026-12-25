import type { PrivacyConfig } from '../../privacy/config';
import type { ServerContext } from '../context';
import type { ConnectionAccess } from './connection-access';
import { isBoundedToNotes } from './note-tools';

const INSTRUCTIONS =
  'De todo eso, esta credencial solo alcanza las notas que se le dieron al crearla: cualquier otra responde not_found y no sale al buscar ni al listar. No busques otro camino para leerla. Las versiones salen sin decir quién las editó, y pedir `authors` es invalid_input.';

/**
 * El mismo contexto, con todas las notas menos `noteIds` ocultas. El límite va en la configuración de
 * privados porque es lo que toda herramienta aplica antes de enseñar una nota, y lo que la puerta
 * final (`../privacy-gate.ts`) vuelve a leer del contexto antes de responder. Quién editó cada versión
 * tampoco sale, igual que se rechaza `hebra_note_authors`: es un dato de otras personas.
 */
function onlyNotes(ctx: ServerContext, noteIds: readonly string[]): ServerContext {
  const limited = (config: PrivacyConfig): PrivacyConfig => ({ ...config, onlyNoteIds: noteIds });
  const source = ctx.privacyConfigSource;
  return {
    ...ctx,
    hidesEditors: true,
    privacyConfig: limited(ctx.privacyConfig),
    privacyConfigSource: source && {
      current: async () => limited(await source.current()),
      isInstalledNow: () => source.isInstalledNow?.() ?? true
    }
  };
}

/** `connection`, recortada a unas notas (D32). Todo lo que ella ya rechaza se sigue rechazando. */
export function notesAccess(connection: ConnectionAccess, noteIds: readonly string[]): ConnectionAccess {
  return {
    root: onlyNotes(connection.root, noteIds),
    instructions: `${connection.instructions}\n${INSTRUCTIONS}`,
    spaceHint: connection.spaceHint,
    offers: (tool) => isBoundedToNotes(tool) && connection.offers(tool),
    select: async (tool, space) => onlyNotes(await connection.select(tool, space), noteIds)
  };
}
