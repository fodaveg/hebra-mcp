/**
 * El cerrojo de la carpeta de trabajo (MCR-05): nace completo, un obsoleto se retira sin
 * llevarse el de otro proceso, y uno vivo no se toca.
 */
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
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

  it('un cerrojo ilegible se trata como obsoleto', () => {
    const path = join(tempDir(), 'cerrojo');
    writeFileSync(path, '');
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
    expect(tryAcquireLockFile(path, content(1, 'mio'), swapped)).toEqual({ kind: 'contended' });
    expect(readFileSync(path, 'utf8')).toBe(live);
    expect(readdirSync(join(path, '..'))).toEqual(['cerrojo']);
  });
});
