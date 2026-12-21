/**
 * La pieza común de los ficheros de bloqueo (`writer.lock`, `.hebra-d/cerrojo`): crear en
 * exclusiva, margen para un fichero ilegible y retirar uno obsoleto sin llevarse el de otro.
 *
 * - Crear es `open(…, 'wx')` (`O_CREAT | O_EXCL`), que funciona también en sistemas de ficheros
 *   sin enlaces duros (exFAT). Entre abrir y escribir el fichero existe vacío: quien lo lea
 *   vacío o a medias lo trata como ilegible, y solo lo da por obsoleto pasado
 *   `UNREADABLE_LOCK_GRACE_MS` desde su última modificación (`unreadableIsStale`).
 * - Retirar un obsoleto (`retireObsolete`): se aparta con `rename` (atómico) y se comprueba que
 *   lo apartado es lo que se juzgó obsoleto. Si ya no está, no hay nada que apartar y el
 *   llamador reintenta. Si es otra cosa (otro proceso lo tomó entre la lectura y el `rename`),
 *   se devuelve con `link` (mismo inodo: no pisa un fichero nuevo y lo que su dueño aún
 *   escriba por su descriptor aparece en la ruta) y, donde no hay enlaces duros (exFAT), con una
 *   copia `createExclusive`, que deja el hueco de perder lo que un dueño que abrió con `wx` aún no
 *   había escrito (queda un cerrojo vacío con el dueño vivo).
 *   Hueco conocido con tres procesos: si un tercero crea el cerrojo entre nuestro `rename` y la
 *   devolución, la devolución no se hace y el dueño al que se le llevó el suyo deja dos dueños
 *   hasta su siguiente comprobación (`WriterLock.verify`), que lo detecta y deja de escribir; el
 *   cerrojo de la carpeta de trabajo no comprueba, y el segundo `checkout`/`apply` convive con él
 *   hasta que termine. Es una ventana de microsegundos que exige un obsoleto, un dueño nuevo y un
 *   tercero a la vez.
 * - PID reutilizado: `process.kill(pid, 0)` no distingue al poseedor muerto de otro proceso que
 *   heredó su PID; el bloqueo parece vivo hasta que ese proceso termine.
 */
import { randomUUID } from 'node:crypto';
import {
  closeSync,
  fsyncSync,
  linkSync,
  openSync,
  readFileSync,
  renameSync,
  statSync,
  unlinkSync,
  writeSync
} from 'node:fs';

/** Un fichero de bloqueo sin JSON válido (otra instancia está a mitad de escribirlo)
 *  solo se considera huérfano pasado este tiempo desde su última modificación. */
export const UNREADABLE_LOCK_GRACE_MS = 10_000;

/** `process.kill(pid, 0)`: `ESRCH` = no existe; `EPERM` = existe (de otro usuario). */
export function processIsAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}

/** El texto UTF-8 de `file`, o `null` si no existe. Cualquier otro fallo se lanza. */
export function readIfExists(file: string): string | null {
  try {
    return readFileSync(file, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
}

/** ¿Lleva un fichero ilegible más tiempo del que tarda otra instancia en escribirlo? */
export function unreadableIsStale(path: string, now: number): boolean {
  try {
    return now - statSync(path).mtimeMs > UNREADABLE_LOCK_GRACE_MS;
  } catch {
    return false;
  }
}

/** Crea `path` con `content` (0600), o devuelve `false` si ya existe. */
export function createExclusive(path: string, content: string): boolean {
  let fd: number;
  try {
    fd = openSync(path, 'wx', 0o600);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') return false;
    throw error;
  }
  try {
    writeSync(fd, content);
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  return true;
}

/** Enlaza `from` como `to` sin pisar nada (`link`); se inyecta para probar el camino sin enlaces. */
export type LinkFile = (from: string, to: string) => void;

/**
 * Devuelve a `path` el fichero apartado `aside`. Con `link` (mismo inodo: lo que su dueño aún
 * escriba por su descriptor aparece en `path`); si ya hay otro en `path` (`EEXIST`) no se hace
 * nada. Donde no hay enlaces duros (exFAT) se crea una copia con `createExclusive`: queda el
 * hueco de que un dueño que abrió con `wx` y aún no había escrito pierda su contenido.
 */
function restoreAside(path: string, aside: string, taken: string, link: LinkFile): void {
  try {
    link(aside, path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') return;
    createExclusive(path, taken);
  }
}

/** Retira el obsoleto `observed` de `path` sin llevarse uno recién creado por otro. */
export function retireObsolete(path: string, observed: string, link: LinkFile = linkSync): void {
  const aside = `${path}.stale-${randomUUID()}`;
  try {
    renameSync(path, aside);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return; // otro lo retiró
    throw error;
  }
  const taken = readIfExists(aside);
  if (taken !== null && taken !== observed) restoreAside(path, aside, taken, link);
  try {
    unlinkSync(aside);
  } catch {
    // Nada que limpiar.
  }
}
