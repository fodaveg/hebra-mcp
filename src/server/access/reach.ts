/**
 * Qué alcanza una conexión (D31, SPEC.md §12.11). `full` es la de siempre: la biblioteca personal y
 * los espacios con concesión, para leer y escribir. Las otras dos son de solo lectura y no se
 * cruzan: una conexión lee lo personal o lo de una organización, nunca las dos cosas.
 */
export type LimitedReach =
  | { kind: 'personal' }
  /** `orgId`: el de `hebra_list_organizations`, 64 hex. */
  | { kind: 'organization'; orgId: string };

export type ConnectionReach = { kind: 'full' } | LimitedReach;

export const FULL_REACH: ConnectionReach = { kind: 'full' };
