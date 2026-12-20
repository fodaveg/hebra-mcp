/**
 * El cerrojo de la carpeta de trabajo (MCR-05): se crea en exclusiva con `wx`, un obsoleto se
 * retira sin llevarse el de otro proceso, y uno vivo no se toca.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { closeSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync, writeSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { retireObsolete } from '../../src/lock/exclusive-file';
import { tryAcquireLockFile } from '../../src/workdir/lock-file';
import { removeTempDirs, tempDir } from './helpers';

const content = (pid: number, token: string): string => JSON.stringify({ pid, token, en: 'ahora' });
const dead = (): boolean => false;
const alive = (): boolean => true;

describe('cerrojo de la carpeta de trabajo', () => {
  afterEach(removeTempDirs);

  it('sin cerrojo, lo toma con su contenido entero y lo suelta', () => {
    const path = join(tempDir(), 'cerrojo');
    const mine = content(1, 'mio');
    const outcome = tryAcquireLockFile(path, mine, dead);
    expect(outcome.kind).toBe('taken');
    expect(readFileSync(path, 'utf8')).toBe(mine);
    if (outcome.kind === 'taken') outcome.release();
    expect(existsSync(path)).toBe(false);
  });

  it('no deja temporales ni apartados tras tomarlo', () => {
    const dir = tempDir();
    const outcome = tryAcquireLockFile(join(dir, 'cerrojo'), content(1, 'mio'), dead);
    expect(readdirSync(dir)).toEqual(['cerrojo']);
    if (outcome.kind === 'taken') outcome.release();
  });

  it('uno de un proceso muerto se retira y se toma el propio', () => {
    const path = join(tempDir(), 'cerrojo');
    writeFileSync(path, content(99, 'viejo'));
    const mine = content(1, 'mio');
    const outcome = tryAcquireLockFile(path, mine, dead);
    expect(outcome.kind).toBe('taken');
    expect(readFileSync(path, 'utf8')).toBe(mine);
    if (outcome.kind === 'taken') outcome.release();
  });

  it('uno de un proceso vivo no se toca: busy con su pid', () => {
    const path = join(tempDir(), 'cerrojo');
    const theirs = content(4242, 'otro');
    writeFileSync(path, theirs);
    expect(tryAcquireLockFile(path, content(1, 'mio'), alive)).toEqual({ kind: 'busy', pid: 4242 });
    expect(readFileSync(path, 'utf8')).toBe(theirs);
  });

  it('un cerrojo ilegible reciente es de alguien que lo escribe; pasado el margen, obsoleto', () => {
    const path = join(tempDir(), 'cerrojo');
    writeFileSync(path, '');
    expect(tryAcquireLockFile(path, content(1, 'mio'), alive)).toEqual({ kind: 'busy', pid: null });
    const old = new Date(Date.now() - 60_000);
    utimesSync(path, old, old);
    const outcome = tryAcquireLockFile(path, content(1, 'mio'), alive);
    expect(outcome.kind).toBe('taken');
    if (outcome.kind === 'taken') outcome.release();
  });

  it('el obsoleto que otro proceso cambió por el suyo entre la lectura y la retirada no se pierde', () => {
    const path = join(tempDir(), 'cerrojo');
    const live = content(7, 'vivo');
    writeFileSync(path, content(99, 'viejo'));
    // Tras leer el obsoleto (y juzgarlo muerto), otro proceso lo sustituye por el suyo.
    const swapped = (pid: number): boolean => {
      writeFileSync(path, live);
      return pid === 7;
    };
    expect(tryAcquireLockFile(path, content(1, 'mio'), swapped)).toEqual({ kind: 'busy', pid: 7 });
    expect(readFileSync(path, 'utf8')).toBe(live);
    expect(readdirSync(join(path, '..'))).toEqual(['cerrojo']);
  });

  it('si al apartar el obsoleto ya no está, reintenta sin apartar nada', () => {
    const path = join(tempDir(), 'cerrojo');
    writeFileSync(path, content(99, 'viejo'));
    // Otro proceso lo retira justo después de leerlo.
    const gone = (): boolean => {
      rmSync(path, { force: true });
      return false;
    };
    const outcome = tryAcquireLockFile(path, content(1, 'mio'), gone);
    expect(outcome.kind).toBe('taken');
    if (outcome.kind === 'taken') outcome.release();
  });
});

describe('retireObsolete devuelve el cerrojo ajeno', () => {
  afterEach(removeTempDirs);

  it('con link: un dueño que abrió con wx y aún no escribió no pierde lo que escriba después', () => {
    const path = join(tempDir(), 'cerrojo');
    const fd = openSync(path, 'wx', 0o600); // P1: creado, aún vacío
    retireObsolete(path, content(99, 'viejo')); // P2 lo apartó creyéndolo obsoleto
    writeSync(fd, content(7, 'p1'));
    closeSync(fd);
    expect(readFileSync(path, 'utf8')).toBe(content(7, 'p1'));
    expect(readdirSync(join(path, '..'))).toEqual(['cerrojo']);
  });

  it('sin enlaces duros (ENOTSUP): devuelve una copia exclusiva; con EEXIST no pisa nada', () => {
    const path = join(tempDir(), 'cerrojo');
    writeFileSync(path, content(7, 'vivo'));
    const noLink = (): never => {
      throw Object.assign(new Error('sin enlaces'), { code: 'ENOTSUP' });
    };
    retireObsolete(path, content(99, 'viejo'), noLink);
    expect(readFileSync(path, 'utf8')).toBe(content(7, 'vivo'));
    expect(readdirSync(join(path, '..'))).toEqual(['cerrojo']);

    const other = join(tempDir(), 'cerrojo');
    writeFileSync(other, content(8, 'otro'));
    const taken = content(7, 'vivo');
    const link = (from: string): void => {
      // Un tercero creó el suyo entre medias.
      writeFileSync(other, content(9, 'tercero'));
      throw Object.assign(new Error('existe'), { code: 'EEXIST', from });
    };
    writeFileSync(other, taken);
    retireObsolete(other, content(99, 'viejo'), link);
    expect(readFileSync(other, 'utf8')).toBe(content(9, 'tercero'));
  });
});

describe('cerrojo con dos procesos reales', () => {
  const root = fileURLToPath(new URL('../..', import.meta.url));
  const bundleDir = join(root, 'node_modules', '.cache', 'hebra-mcp-test');
  const childPath = join(bundleDir, `workdir-lock-child-${process.pid}.mjs`);

  beforeAll(async () => {
    mkdirSync(bundleDir, { recursive: true });
    await build({
      entryPoints: [join(root, 'test', 'fixtures', 'workdir-lock-child.ts')],
      outfile: childPath,
      bundle: true,
      platform: 'node',
      format: 'esm',
      target: 'node24',
      packages: 'external',
      tsconfig: join(root, 'tsconfig.json'),
      logLevel: 'silent'
    });
  });
  afterAll(() => rmSync(childPath, { force: true }));
  afterEach(removeTempDirs);

  /** Lanza el hijo y espera su primera línea; su stdin queda abierto (mantiene el cerrojo). */
  function launch(path: string, startAt: string): Promise<{ line: string; child: ChildProcess }> {
    const child = spawn(process.execPath, [childPath, path, startAt], { stdio: ['pipe', 'pipe', 'inherit'] });
    return new Promise((resolveLine, reject) => {
      child.once('error', reject);
      child.stdout!.once('data', (data: Buffer) => resolveLine({ line: data.toString().trim(), child }));
    });
  }

  it('con un cerrojo obsoleto, solo uno de dos procesos simultáneos lo toma (varias veces)', async () => {
    for (let round = 0; round < 4; round += 1) {
      const path = join(tempDir(), 'cerrojo');
      // De un proceso que ya no existe.
      writeFileSync(path, JSON.stringify({ pid: 2_147_000_000, token: 'viejo', en: 'antes' }));
      const startAt = String(Date.now() + 300);
      const runs = await Promise.all([launch(path, startAt), launch(path, startAt)]);
      const lines = runs.map(({ line }) => line);
      expect(lines.filter((line) => line.startsWith('tomado')), lines.join(' | ')).toHaveLength(1);
      // Ya leídas las dos salidas: se cierra el stdin y el ganador suelta.
      for (const { child } of runs) child.stdin!.end();
    }
  }, 30_000);
});
