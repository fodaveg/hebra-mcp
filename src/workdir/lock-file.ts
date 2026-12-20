/**
 * El cerrojo de la carpeta de trabajo (`.hebra-d/cerrojo`, SPEC.md §13.2): un fichero con
 * `{ pid, token, en }` que existe mientras corre `checkout`, `apply` o `undo`.
 *
 * Dos propiedades que un `writeFileSync(..., 'wx')` más `rmSync` del obsoleto no daban (MCR-05):
 * - El fichero nace COMPLETO: se escribe en un temporal propio y se enlaza (`link`, atómico y
 *   falla con `EEXIST` si ya hay uno). Un segundo proceso nunca lee un cerrojo vacío a medio
 *   escribir y lo toma por obsoleto.
 * - Retirar un cerrojo obsoleto no se lleva uno vivo: se aparta con `rename` y se comprueba que
 *   lo apartado es lo que se había juzgado obsoleto; si es otro (alguien lo cambió entre la
 *   lectura y el `rename`), se devuelve a su sitio sin tocarlo. Después de tomar el cerrojo se
 *   vuelve a leer: solo vale si lo que queda es el propio contenido.
 */
import { randomBytes } from 'node:crypto';
import { linkSync, renameSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { readIfExists } from './fs-read';

/** ¿Vive el proceso? `EPERM` es que vive y es de otro usuario. */
export function processAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}

export type LockOutcome =
  /** Cerrojo tomado; `release` lo suelta (también se suelta al salir el proceso). */
  | { kind: 'taken'; release: () => void }
  /** Lo tiene un proceso vivo. */
  | { kind: 'busy'; pid: number }
  /** Otro proceso lo tomó o lo cambió a la vez: repetir la orden. */
  | { kind: 'contended' };

/** Crea `path` con `content` ya escrito, o devuelve `false` si existe. Atómico. */
function createWhole(path: string, content: string): boolean {
  const temp = `${path}.${randomBytes(6).toString('hex')}.nuevo`;
  writeFileSync(temp, content, 'utf8');
  try {
    linkSync(temp, path);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') return false;
    throw error;
  } finally {
    unlinkSync(temp);
  }
}

/** El PID de un cerrojo, o `null` si no se lee (vacío, ajeno o roto). */
function pidOf(held: string | null): number | null {
  try {
    const parsed = JSON.parse(held ?? 'null') as { pid?: unknown } | null;
    return typeof parsed?.pid === 'number' ? parsed.pid : null;
  } catch {
    return null;
  }
}

/**
 * Retira el cerrojo `observed` (el contenido que se juzgó obsoleto). Lo aparta con `rename`;
 * si lo apartado no es `observed`, es de otro proceso que lo tomó entre medias: se devuelve a
 * su sitio y no se cuenta como retirado.
 */
function retireObsolete(path: string, observed: string | null): boolean {
  const aside = `${path}.${randomBytes(6).toString('hex')}.retirado`;
  try {
    renameSync(path, aside);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return true;
    throw error;
  }
  const moved = readIfExists(aside);
  if (moved !== observed && moved !== null) {
    try {
      linkSync(aside, path);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    }
    rmSync(aside, { force: true });
    return false;
  }
  rmSync(aside, { force: true });
  return true;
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
  isAlive: (pid: number) => boolean = processAlive
): LockOutcome {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    if (createWhole(path, content)) {
      if (readIfExists(path) === content) return { kind: 'taken', release: releaser(path, content) };
      return { kind: 'contended' };
    }
    const held = readIfExists(path);
    const pid = pidOf(held);
    if (pid !== null && isAlive(pid)) return { kind: 'busy', pid };
    if (!retireObsolete(path, held)) return { kind: 'contended' };
  }
  return { kind: 'contended' };
}
