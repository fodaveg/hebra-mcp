/**
 * El alcance de una conexión, escrito en el `scope` de su familia (D31, SPEC.md §12.11). El scope
 * ya se guarda, se rota y se devuelve en `/token`, así que el límite no puede separarse de la
 * autorización, y quien conecta lo comprueba en la respuesta.
 *
 * Volver a una versión anterior cierra: aquella solo deja pasar `hebra:mcp`, de modo que una
 * familia limitada recibe un 401 y nunca acceso entero.
 */
import { FULL_REACH, type GrantedReach, type LimitedReach } from '../server/access/reach';
import { UUID } from './uuid';

export const OAUTH_SCOPE = 'hebra:mcp';
/** Lo que pide el cliente en `/authorize`. No da acceso: la persona elige en el consentimiento. */
export const LIMITED_REQUEST_SCOPE = 'hebra:read';
const PERSONAL_SCOPE = `${LIMITED_REQUEST_SCOPE}:personal`;
const ORGANIZATION_SCOPE = new RegExp(`^${LIMITED_REQUEST_SCOPE}:org:([0-9a-f]{64})$`);

export function limitedScope(reach: LimitedReach): string {
  return reach.kind === 'personal' ? PERSONAL_SCOPE : `${LIMITED_REQUEST_SCOPE}:org:${reach.orgId}`;
}

/** El alcance que concede un scope guardado; `null` si no concede ninguno. */
export function reachOfScope(scope: string): GrantedReach | null {
  if (scope === OAUTH_SCOPE) return FULL_REACH;
  if (scope === PERSONAL_SCOPE) return { kind: 'personal' };
  const orgId = ORGANIZATION_SCOPE.exec(scope)?.[1];
  return orgId === undefined ? null : { kind: 'organization', orgId };
}

/** Notas de una credencial, como mucho (D32): las que enlaza una tarea, no una biblioteca. */
export const MAX_NOTES_PER_CREDENTIAL = 100;
const NOTE_SCOPE_PREFIX = `${LIMITED_REQUEST_SCOPE}:note:`;

/** El scope de una credencial de notas: uno por nota, separados por espacios. */
export function noteScope(noteIds: readonly string[]): string {
  return noteIds.map((id) => `${NOTE_SCOPE_PREFIX}${id}`).join(' ');
}

/** Las notas que pide un scope, sin repetir; `null` si no son solo notas o se pasa del tope. */
export function noteIdsOfScope(scope: string): string[] | null {
  const scopes = [...new Set(scope.split(' '))];
  const noteIds = scopes.map((one) => one.slice(NOTE_SCOPE_PREFIX.length));
  const areNotes = scopes.every((one, index) => one.startsWith(NOTE_SCOPE_PREFIX) && UUID.test(noteIds[index]!));
  return areNotes && noteIds.length <= MAX_NOTES_PER_CREDENTIAL ? noteIds : null;
}

/** ¿Pide este `/authorize` una conexión limitada? Solo a secas: mezclada con otra, no vale. */
export function requestsLimitedScope(scopes: readonly string[] | undefined): boolean {
  return scopes?.length === 1 && scopes[0] === LIMITED_REQUEST_SCOPE;
}
