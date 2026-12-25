/**
 * Qué alcanza una conexión (D31, SPEC.md §12.11). `full` es la de siempre: la biblioteca personal y
 * los espacios con concesión, para leer y escribir. Las otras dos son de solo lectura y no se
 * cruzan: una conexión lee lo personal o lo de una organización, nunca las dos cosas.
 */
export type LimitedReach =
  | { kind: 'personal' }
  /** `orgId`: el de `hebra_list_organizations`, 64 hex. */
  | { kind: 'organization'; orgId: string };

/** Lo que puede autorizar una persona: es lo que guarda una familia de tokens. */
export type GrantedReach = { kind: 'full' } | LimitedReach;

/** Unas notas concretas dentro de lo que ya alcanza una conexión limitada (D32, SPEC.md §12.12). */
export interface NotesReach {
  kind: 'notes';
  within: LimitedReach;
  noteIds: readonly string[];
}

export type ConnectionReach = GrantedReach | NotesReach;

export const FULL_REACH: GrantedReach = { kind: 'full' };
