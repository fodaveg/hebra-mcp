import { createHash } from 'node:crypto';

/** Huella con la que se guarda un token, un código o un `jti`: nunca el valor. */
export function sha256(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}
