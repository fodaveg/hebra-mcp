/**
 * Proceso hijo de `test/workdir/lock-file.test.ts`: espera la hora `<arranque>` (ms) para que
 * dos procesos salgan a la vez, toma el cerrojo `<ruta>` y cuenta por stdout `tomado <pid>`,
 * `ocupado` o `repite`; si lo tomó, lo mantiene hasta que se cierra su stdin.
 */
import { tryAcquireLockFile } from '../../src/workdir/lock-file';

const [path, startAt] = process.argv.slice(2);
if (!path || !startAt) throw new Error('uso: <ruta> <arranque>');
while (Date.now() < Number(startAt)) {
  // Espera activa hasta el arranque común.
}
const content = JSON.stringify({ pid: process.pid, token: String(process.pid), en: 'ahora' });
const outcome = tryAcquireLockFile(path, content);
process.stdout.write(`${outcome.kind === 'taken' ? `tomado ${process.pid}` : outcome.kind === 'busy' ? 'ocupado' : 'repite'}\n`);
// Quien lo tomó lo mantiene hasta que el padre ha leído las dos salidas y cierra su stdin: no
// depende de la carga de la máquina.
if (outcome.kind === 'taken') {
  process.stdin.resume();
  process.stdin.on('end', () => process.exit(0));
} else {
  process.exit(0);
}
