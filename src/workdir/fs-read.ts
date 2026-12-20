import { readFileSync } from 'node:fs';

/** El texto UTF-8 de `file`, o `null` si no existe. Cualquier otro fallo se lanza. */
export function readIfExists(file: string): string | null {
  try {
    return readFileSync(file, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
}
