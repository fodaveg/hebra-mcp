import { spawn, type ChildProcess } from 'node:child_process';
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { WRITER_LOCK_FILE, WriterLock, processIsAlive } from '../../src/lock/writer-lock';
import { StoreError } from '../../src/store/errors';
import { LibraryInstance } from '../../src/sync/library-instance';
import { InMemoryLibraryRelay, IDENTITY, VAULT_KEY, appDevice } from './devices';
import { NO_PRIVATE } from '../fixtures/no-private';

const privacy = NO_PRIVATE;

/**
 * Escritor único (SPEC.md §8, R4): bloqueo con PID y comprobación de vida, lectores en
 * solo lectura con `busy_other_instance`, huérfanos recuperados y relevo cuando el
 * poseedor muere. Los «otros procesos» son procesos de Node reales (`spawn`), para que
 * `process.kill(pid, 0)` compruebe PIDs de verdad.
 */

const dirs: string[] = [];
const children: ChildProcess[] = [];
const instances: LibraryInstance[] = [];

function tempDataDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'hebra-mcp-lock-'));
  dirs.push(dir);
  return dir;
}

/** Un proceso de Node vivo hasta que se le mate. */
function liveProcess(): ChildProcess {
  const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], {
    stdio: 'ignore'
  });
  children.push(child);
  return child;
}

/** El PID de un proceso que ya terminó. */
async function deadPid(): Promise<number> {
  const child = spawn(process.execPath, ['-e', ''], { stdio: 'ignore' });
  const pid = child.pid!;
  await new Promise((resolve) => child.once('exit', resolve));
  return pid;
}

async function killAndWait(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return;
  const exited = new Promise((resolve) => child.once('exit', resolve));
  child.kill('SIGKILL');
  await exited;
}

function writeLock(dataDir: string, pid: number, nonce = 'otro'): void {
  writeFileSync(
    join(dataDir, WRITER_LOCK_FILE),
    JSON.stringify({ pid, nonce, startedAt: new Date().toISOString() })
  );
}

async function open(dataDir: string, extra: Partial<Parameters<typeof LibraryInstance.open>[0]> = {}) {
  const instance = await LibraryInstance.open({
    dataDir,
    checkIntervalMs: null,
    ...extra,
    lock: { releaseOnExit: false, ...extra.lock }
  });
  instances.push(instance);
  return instance;
}

afterEach(async () => {
  for (const instance of instances.splice(0)) await instance.close();
  for (const child of children.splice(0)) await killAndWait(child);
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const writerLockBundle = join(tmpdir(), `hebra-mcp-writer-lock-${process.pid}.mjs`);

beforeAll(async () => {
  await build({
    entryPoints: [new URL('../../src/lock/writer-lock.ts', import.meta.url).pathname],
    outfile: writerLockBundle,
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node24',
    logLevel: 'silent'
  });
});

afterAll(() => rmSync(writerLockBundle, { force: true }));

describe('WriterLock', () => {
  it('se toma con wx y 0600, y solo lo suelta quien lo tiene', () => {
    const dataDir = tempDataDir();
    const a = new WriterLock({ dataDir, releaseOnExit: false });
    expect(a.tryAcquire()).toBe(true);
    const path = join(dataDir, WRITER_LOCK_FILE);
    expect(statSync(path).mode & 0o777).toBe(0o600);
    expect(JSON.parse(readFileSync(path, 'utf8')).pid).toBe(process.pid);

    const child = liveProcess();
    const b = new WriterLock({ dataDir, pid: child.pid!, releaseOnExit: false });
    expect(b.tryAcquire()).toBe(false);
    b.release();
    expect(existsSync(path)).toBe(true);
    a.release();
    expect(existsSync(path)).toBe(false);
    expect(b.tryAcquire()).toBe(true);
    b.release();
  });

  it('recupera un bloqueo huérfano (PID muerto)', async () => {
    const dataDir = tempDataDir();
    const pid = await deadPid();
    expect(processIsAlive(pid)).toBe(false);
    writeLock(dataDir, pid);
    const lock = new WriterLock({ dataDir, releaseOnExit: false });
    expect(lock.tryAcquire()).toBe(true);
    lock.release();
  });

  it('un fichero ilegible es de alguien a medio escribir; pasados 10 s, huérfano', () => {
    const dataDir = tempDataDir();
    const path = join(dataDir, WRITER_LOCK_FILE);
    writeFileSync(path, '');
    const lock = new WriterLock({ dataDir, releaseOnExit: false });
    expect(lock.tryAcquire()).toBe(false);
    const old = new Date(Date.now() - 60_000);
    utimesSync(path, old, old);
    expect(lock.tryAcquire()).toBe(true);
    lock.release();
  });

  it('el mismo PID con otro nonce es de un proceso anterior: huérfano', () => {
    const dataDir = tempDataDir();
    writeLock(dataDir, process.pid, 'de-antes');
    const lock = new WriterLock({ dataDir, releaseOnExit: false });
    expect(lock.tryAcquire()).toBe(true);
    lock.release();
  });

  it('verify: si otro reemplazó el fichero, deja de ser dueño y no borra el ajeno', () => {
    const dataDir = tempDataDir();
    const lock = new WriterLock({ dataDir, releaseOnExit: false });
    expect(lock.tryAcquire()).toBe(true);
    const child = liveProcess();
    writeLock(dataDir, child.pid!, 'intruso');
    expect(lock.verify()).toBe(false);
    expect(lock.held).toBe(false);
    lock.release();
    expect(JSON.parse(readFileSync(join(dataDir, WRITER_LOCK_FILE), 'utf8')).nonce).toBe('intruso');
  });

  /**
   * Un proceso de Node real toma el bloqueo con `src/lock/writer-lock.ts` (empaquetado con
   * esbuild: importa `./exclusive-file`, sin extensión) y termina por `process.exit` o por
   * una señal: el fichero tiene que desaparecer.
   */
  async function childHoldingLock(
    dataDir: string,
    then: 'exit' | 'wait' | 'own-handler' | 'own-handler-first'
  ) {
    const source = pathToFileURL(writerLockBundle).href;
    // `own-handler`: como `serve`, el proceso tiene su propio oyente de SIGTERM (el apagado
    // que vacía y cierra) y se lo dice al bloqueo (`deferSignalRelease`). El oyente dice si
    // el bloqueo seguía ahí al recibirla y, 100 ms después (un apagado a medias), si sigue
    // vivo y con el bloqueo. Con `own-handler` se registra DESPUÉS de tomar el bloqueo;
    // con `own-handler-first`, ANTES, como un `serve` que arrancó de lector y tomó el
    // relevo más tarde: su oyente queda delante del del bloqueo.
    const ownHandler = `
      process.once('SIGTERM', () => {
        process.stdout.write('sigterm lock=' + (existsSync(lockPath) ? 1 : 0) + '\\n');
        setTimeout(() => {
          process.stdout.write('still lock=' + (existsSync(lockPath) ? 1 : 0) + '\\n');
        }, 100);
      });
    `;
    const own = then === 'own-handler' || then === 'own-handler-first';
    const script = `
      const { existsSync } = await import('node:fs');
      const { WriterLock } = await import(${JSON.stringify(source)});
      const lock = new WriterLock({ dataDir: ${JSON.stringify(dataDir)} });
      const lockPath = lock.path;
      ${then === 'own-handler-first' ? ownHandler : ''}
      if (!lock.tryAcquire()) process.exit(3);
      ${then === 'own-handler' ? ownHandler : ''}
      ${own ? 'lock.deferSignalRelease?.();' : ''}
      process.stdout.write('ready\\n');
      ${then === 'exit' ? 'process.exit(0);' : 'setInterval(() => {}, 1000);'}
    `;
    const child = spawn(
      process.execPath,
      ['--experimental-transform-types', '--no-warnings', '--input-type=module', '-e', script],
      { stdio: ['ignore', 'pipe', 'inherit'] }
    );
    children.push(child);
    await new Promise<void>((resolve, reject) => {
      child.stdout!.on('data', (chunk: Buffer) => {
        if (chunk.toString().includes('ready')) resolve();
      });
      child.once('exit', (code) => (code === 0 ? resolve() : reject(new Error(`salida ${code}`))));
    });
    return child;
  }

  it('se suelta al salir el proceso (exit)', async () => {
    const dataDir = tempDataDir();
    const child = await childHoldingLock(dataDir, 'exit');
    if (child.exitCode === null) await new Promise((resolve) => child.once('exit', resolve));
    expect(child.exitCode).toBe(0);
    expect(existsSync(join(dataDir, WRITER_LOCK_FILE))).toBe(false);
  });

  it('se suelta con SIGTERM y el proceso termina por la señal', async () => {
    const dataDir = tempDataDir();
    const child = await childHoldingLock(dataDir, 'wait');
    expect(JSON.parse(readFileSync(join(dataDir, WRITER_LOCK_FILE), 'utf8')).pid).toBe(child.pid);
    const exited = new Promise<NodeJS.Signals | null>((resolve) =>
      child.once('exit', (_code, signal) => resolve(signal))
    );
    child.kill('SIGTERM');
    expect(await exited).toBe('SIGTERM');
    expect(existsSync(join(dataDir, WRITER_LOCK_FILE))).toBe(false);
  });

  for (const variant of ['own-handler', 'own-handler-first'] as const) {
    const order = variant === 'own-handler' ? 'después' : 'antes (relevo)';
    it(`con un apagado propio registrado ${order} del bloqueo no lo suelta (M1); una segunda señal sí, y termina`, async () => {
      const dataDir = tempDataDir();
      const child = await childHoldingLock(dataDir, variant);
      const lines: string[] = [];
      const exited = new Promise<NodeJS.Signals | null>((resolve) =>
        child.once('exit', (_code, signal) => resolve(signal))
      );
      /** La primera línea con ese prefijo, o `exit:<señal>` si el proceso murió antes. */
      const lineOrExit = (prefix: string) =>
        new Promise<string>((resolve) => {
          const check = (): void => {
            const found = lines.find((line) => line.startsWith(prefix));
            if (found) resolve(found);
          };
          child.stdout!.on('data', (chunk: Buffer) => {
            lines.push(...chunk.toString().split('\n').filter(Boolean));
            check();
          });
          check();
          void exited.then((signal) => resolve(`exit:${signal}`));
        });
      const sigtermLine = lineOrExit('sigterm');
      const stillLine = lineOrExit('still');

      child.kill('SIGTERM');
      // El apagado propio lo encuentra en su sitio y, a mitad del apagado, el proceso
      // sigue vivo y con el bloqueo, sea cual sea el orden de los oyentes.
      expect(await sigtermLine).toBe('sigterm lock=1');
      expect(await stillLine).toBe('still lock=1');
      expect(JSON.parse(readFileSync(join(dataDir, WRITER_LOCK_FILE), 'utf8')).pid).toBe(child.pid);

      // Segunda señal, ya sin el oyente propio (`once`): suelta y termina por la señal.
      child.kill('SIGTERM');
      expect(await exited).toBe('SIGTERM');
      expect(existsSync(join(dataDir, WRITER_LOCK_FILE))).toBe(false);
    });
  }
});

describe('LibraryInstance: escritor único', () => {
  it('segunda instancia: lecturas OK, escrituras busy_other_instance; relevo al cerrar la primera', async () => {
    const dataDir = tempDataDir();
    const first = await open(dataDir);
    expect(first.role).toBe('this');
    const note = await first.createNote({ body: '# Primera\n\n#compartida', privacy });

    const child = liveProcess(); // el PID que declara la segunda instancia
    const second = await open(dataDir, { lock: { pid: child.pid! } });
    expect(second.role).toBe('other_instance');
    expect((await second.port.noteRead(note.id))?.title).toBe('Primera');
    expect((await second.port.tagsList()).tags.map((tag) => tag.tag)).toEqual(['compartida']);
    expect((await second.port.search('Primera', null, 10)).items).toHaveLength(1);

    await expect(second.createNote({ body: '# Segunda', privacy })).rejects.toMatchObject({
      code: 'busy_other_instance'
    });
    await expect(second.appendToNote({ id: note.id, text: 'x', privacy })).rejects.toBeInstanceOf(
      StoreError
    );
    await expect(second.port.noteCreate(null)).rejects.toMatchObject({
      code: 'busy_other_instance'
    });
    expect((await second.status()).writer).toBe('other_instance');

    // Lo que escribe el escritor lo ve el lector sin reabrir (WAL).
    await first.appendToNote({ id: note.id, text: 'más', privacy });
    expect((await second.port.noteRead(note.id))?.body).toBe('# Primera\n\n#compartida\n\nmás');

    // Mientras el primero vive, la comprobación no cambia nada.
    await second.checkWriter();
    expect(second.role).toBe('other_instance');

    // El primero se va (suelta el bloqueo): el segundo toma el relevo.
    await first.close();
    await second.checkWriter();
    expect(second.role).toBe('this');
    const again = await second.appendToNote({ id: note.id, text: 'relevo', privacy });
    expect(again.outcome).toBe('saved');
    expect((await second.port.noteRead(note.id))?.body).toContain('relevo');
  });

  it('el poseedor muere sin soltar el bloqueo: la siguiente comprobación lo recupera', async () => {
    const dataDir = tempDataDir();
    // El escritor crea la base y se va sin soltar el bloqueo, que queda a nombre de un
    // proceso vivo; ese proceso muere después.
    const creator = await open(dataDir, { lock: { releaseOnExit: false } });
    await creator.createNote({ body: '# Antes', privacy });
    await creator.close();
    const owner = liveProcess();
    writeLock(dataDir, owner.pid!);

    const reader = await open(dataDir);
    expect(reader.role).toBe('other_instance');
    await reader.checkWriter();
    expect(reader.role).toBe('other_instance');

    await killAndWait(owner);
    await reader.checkWriter();
    expect(reader.role).toBe('this');
    await reader.createNote({ body: '# Después', privacy });
  });

  it('el relevo llega entre dos páginas de una búsqueda con `props`: termina bien y el cierre va después', async () => {
    const dataDir = tempDataDir();
    const creator = await open(dataDir, { lock: { releaseOnExit: false } });
    // Tres notas bastan: las "páginas" del recorrido las fabrica el espía de abajo, así que el
    // test no depende de cuánto tarde en crear cientos de notas con la máquina cargada.
    for (let index = 0; index < 3; index += 1) {
      await creator.createNote({ body: `---\nclave: ${index === 0 ? 'si' : 'no'}\n---\n# Nota ${index}\ngarbanzos\n`, privacy });
    }
    await creator.close();
    const owner = liveProcess();
    writeLock(dataDir, owner.pid!);
    const reader = await open(dataDir);
    expect(reader.role).toBe('other_instance');
    await killAndWait(owner);

    type Reading = {
      closed: boolean;
      engine: { search: (...args: unknown[]) => unknown };
      read<T>(operation: () => T): Promise<T>;
      closeWhenIdle(): Promise<void>;
    };
    const reading = (reader as unknown as { current: Reading }).current;
    const real = reading.engine.search.bind(reading.engine);
    let takeover: Promise<void> | undefined;
    let closedDuringWalk = false;
    let calls = 0;
    const search = vi.spyOn(reading.engine, 'search').mockImplementation((...args: unknown[]) => {
      calls += 1;
      closedDuringWalk ||= reading.closed;
      if (calls === 1) takeover = reader.checkWriter();
      // Las dos primeras páginas vienen vacías y con cursor (como las de 200 notas sin la
      // propiedad); la tercera es la búsqueda real, desde el principio, con las tres notas.
      if (calls < 3) return { items: [], nextCursor: `pagina-${calls}` };
      return real(args[0], null, ...args.slice(2));
    });
    // Sin medir tiempos: el segundo turno del recorrido espera a que el relevo pida el cierre, así
    // que siempre llega entre dos páginas por muy rápido que vaya la búsqueda.
    let closeAsked!: () => void;
    const closeRequested = new Promise<void>((resolve) => { closeAsked = resolve; });
    const realClose = reading.closeWhenIdle.bind(reading);
    reading.closeWhenIdle = () => {
      closeAsked();
      return realClose();
    };
    const realRead = reading.read.bind(reading);
    let turns = 0;
    reading.read = async (operation) => {
      turns += 1;
      if (turns === 2) await closeRequested;
      return realRead(operation);
    };
    try {
      const page = await reader.port.search('garbanzos', null, 5, { props: [{ key: 'clave', value: 'si' }] }, null, { embedded: true });
      expect(page.items.map((item) => item.title)).toEqual(['Nota 0']);
      expect(calls).toBe(3);
      expect(closedDuringWalk).toBe(false);
      await takeover;
      expect(reader.role).toBe('this');
      expect(reading.closed).toBe(true);
    } finally {
      search.mockRestore();
    }
  });

  it('bloqueo huérfano al arrancar: la instancia arranca como escritora', async () => {
    const dataDir = tempDataDir();
    writeLock(dataDir, await deadPid());
    const instance = await open(dataDir);
    expect(instance.role).toBe('this');
    expect((await instance.createNote({ body: '# Hola', privacy })).title).toBe('Hola');
  });

  it('con sync: el escritor sincroniza tras escribir y el lector no sincroniza', async () => {
    const dataDir = tempDataDir();
    const relay = new InMemoryLibraryRelay();
    const sync = { transport: relay, identity: IDENTITY, vaultKey: VAULT_KEY, intervalMs: null };
    const writer = await open(dataDir, { sync });
    // Sin plazo de pared: la ronda inicial es la señal, no un reloj que la carga puede adelantar.
    await writer.whenReady(2 ** 31 - 1);
    const child = liveProcess();
    const reader = await open(dataDir, { sync, lock: { pid: child.pid! } });
    expect(reader.syncRunner).toBeNull();

    const created = await writer.createNote({ body: '# Desde Claude\n\n#mcp', privacy });
    // `createNote` ya pidió una ronda (onWritten); esta se encadena detrás.
    await writer.syncRunner!.requestRound();
    const app = await appDevice(relay);
    await app.sync.runRound();
    expect((await app.port.noteRead(created.id))?.title).toBe('Desde Claude');

    const status = await writer.status();
    expect(status).toMatchObject({ writer: 'this', lastSyncOutcome: 'ok', pendingUpload: 0 });
    expect(await reader.status()).toMatchObject({ writer: 'other_instance', pendingUpload: 0 });
  });
});

/**
 * M2 del audit de robustez (10 oct 2026): un relevo que choca con una transacción abierta
 * de otra conexión (el escritor viejo a mitad de un guardado). Antes `node:sqlite` abría
 * sin espera (`database is locked` al instante) y el bloqueo se quedaba en un proceso que
 * no escribía.
 */
describe('LibraryInstance: relevo con la base ocupada', () => {
  /** Crea la base y suelta el bloqueo, como un escritor que ya se fue. */
  async function createdLibrary(): Promise<string> {
    const dataDir = tempDataDir();
    const creator = await open(dataDir);
    await creator.createNote({ body: '# Antes', privacy });
    await creator.close();
    return dataDir;
  }

  it('una transacción corta de otro proceso: el relevo espera y abre como escritor', async () => {
    const dataDir = await createdLibrary();
    const sqlitePath = join(dataDir, 'library.sqlite');
    // Otro proceso con `BEGIN IMMEDIATE` durante 300 ms (menos que `SQLITE_BUSY_TIMEOUT_MS`).
    const holder = spawn(
      process.execPath,
      [
        '-e',
        `const { DatabaseSync } = require('node:sqlite');
         const db = new DatabaseSync(${JSON.stringify(sqlitePath)});
         db.exec('BEGIN IMMEDIATE');
         process.stdout.write('locked\\n');
         setTimeout(() => { db.exec('COMMIT'); db.close(); }, 300);`
      ],
      { stdio: ['ignore', 'pipe', 'inherit'] }
    );
    children.push(holder);
    await new Promise<void>((resolve) =>
      holder.stdout!.on('data', (chunk: Buffer) => {
        if (chunk.toString().includes('locked')) resolve();
      })
    );
    const instance = await open(dataDir);
    expect(instance.role).toBe('this');
    expect((await instance.createNote({ body: '# Después', privacy })).title).toBe('Después');
  });

  it('una transacción que no termina a tiempo: suelta el bloqueo y sigue de lectora', async () => {
    const stderr = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    const dataDir = await createdLibrary();
    const owner = liveProcess();
    writeLock(dataDir, owner.pid!);
    const reader = await open(dataDir);
    expect(reader.role).toBe('other_instance');

    // El poseedor muere con una transacción abierta (aquí, de otra conexión de este
    // proceso: no la puede cerrar mientras SQLite espera, así que agota el plazo).
    const busy = new DatabaseSync(join(dataDir, 'library.sqlite'));
    busy.exec('BEGIN IMMEDIATE');
    try {
      await killAndWait(owner);
      await reader.checkWriter();
      expect(reader.role).toBe('other_instance');
      expect(existsSync(join(dataDir, WRITER_LOCK_FILE))).toBe(false);
      const logged = (stderr.mock.calls as unknown as [string][]).map(([line]) => String(line)).join('');
      expect(logged).toContain('"event":"writer.takeover","result":"failed"');
    } finally {
      busy.exec('ROLLBACK');
      busy.close();
      stderr.mockRestore();
    }
    // Ya sin la transacción, el siguiente intento toma el relevo.
    await reader.checkWriter();
    expect(reader.role).toBe('this');
  });

  it('al arrancar: si no puede abrir la base, no se queda con el bloqueo', async () => {
    const dataDir = await createdLibrary();
    const busy = new DatabaseSync(join(dataDir, 'library.sqlite'));
    busy.exec('BEGIN IMMEDIATE');
    try {
      await expect(open(dataDir)).rejects.toThrow();
      expect(existsSync(join(dataDir, WRITER_LOCK_FILE))).toBe(false);
    } finally {
      busy.exec('ROLLBACK');
      busy.close();
    }
  });

  it('un cierre que falla se puede repetir y suelta el bloqueo solo cuando termina', async () => {
    const dataDir = await createdLibrary();
    const instance = await open(dataDir);
    const lockPath = join(dataDir, WRITER_LOCK_FILE);
    expect(existsSync(lockPath)).toBe(true);
    const port = (instance as unknown as { current: { closeWhenIdle(): Promise<void> } }).current;
    const real = port.closeWhenIdle.bind(port);
    let fail = true;
    port.closeWhenIdle = async () => {
      if (fail) throw new Error('disk');
      await real();
    };
    await expect(instance.close()).rejects.toThrow('disk');
    // Con la SQLite sin cerrar, el bloqueo sigue siendo suyo.
    expect(existsSync(lockPath)).toBe(true);
    fail = false;
    await instance.close();
    expect(existsSync(lockPath)).toBe(false);
  });
});
