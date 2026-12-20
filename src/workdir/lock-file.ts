/**
 * El cerrojo de la carpeta de trabajo (`.hebra-d/cerrojo`, SPEC.md §13.2): un fichero con
 * `{ pid, token, en }` que existe mientras corre `checkout`, `apply` o `undo`. Usa la pieza
 * común de `writer.lock` (`../lock/exclusive-file.ts`): crear con `wx`, un margen para el
 * fichero ilegible y retirar el obsoleto con `rename` sin llevarse el de otro proceso (MCR-05).
 * Un PID reutilizado por otro proceso hace que el cerrojo parezca vivo hasta que este termine.
 */
import { rmSync } from 'node:fs';
import {
  createExclusive,
  processIsAlive,
  readIfExists,
  retireObsolete,
  unreadableIsStale
} from '../lock/exclusive-file';

export type LockOutcome =
  /** Cerrojo tomado; `release` lo suelta (también se suelta al salir el proceso). */
  | { kind: 'taken'; release: () => void }
  /** Lo tiene un proceso vivo (`pid`) o alguien lo está escribiendo (`pid: null`). */
  | { kind: 'busy'; pid: number | null }
  /** Otro proceso lo tomó o lo cambió a la vez: repetir la orden. */
  | { kind: 'contended' };

/** El PID de un cerrojo, o `null` si no se lee (vacío, ajeno o roto). */
function pidOf(held: string): number | null {
  try {
    const parsed = JSON.parse(held) as { pid?: unknown } | null;
    return typeof parsed?.pid === 'number' ? parsed.pid : null;
  } catch {
    return null;
  }
}

function releaser(path: string, content: string): () => void {
  const release = (): void => {
    process.removeListener('exit', release);
    if (readIfExists(path) === content) rmSync(path, { force: true });
  };
  process.once('exit', release);
  return release;
}

/** Toma el cerrojo `path` con `content` (que lleva el PID de este proceso). */
export function tryAcquireLockFile(
  path: string,
  content: string,
  isAlive: (pid: number) => boolean = processIsAlive,
  now: () => number = Date.now
): LockOutcome {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    if (createExclusive(path, content)) return { kind: 'taken', release: releaser(path, content) };
    const held = readIfExists(path);
    if (held === null) continue; // lo soltaron entre medias
    const pid = pidOf(held);
    if (pid === null && !unreadableIsStale(path, now())) return { kind: 'busy', pid: null };
    if (pid !== null && isAlive(pid)) return { kind: 'busy', pid };
    retireObsolete(path, held);
  }
  return { kind: 'contended' };
}
