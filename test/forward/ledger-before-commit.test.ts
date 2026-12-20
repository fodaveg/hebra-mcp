/**
 * MCR-02: una escritura confirmada en SQLite cuyo proceso murió antes de anotarla en la lista
 * durable de subidas se nombra al abrir la biblioteca (las filas sin subir siguen en la SQLite),
 * y la anotación de una escritura no se duplica ni deja de reintentarse si falla.
 */
import { describe, expect, it } from 'vitest';
import { LibraryInstance, type UploadLedger } from '../../src/sync/library-instance';
import { IDENTITY, InMemoryLibraryRelay, VAULT_KEY } from '../sync/devices';
import { instances, OPEN, tempDataDir, useForwardHarness } from './forward-harness';

useForwardHarness();

function recordingLedger(failFirst = false) {
  const recorded: string[] = [];
  const ledger: UploadLedger = {
    opened: () => undefined,
    closed: () => undefined,
    record: async (_space, state) => {
      recorded.push(state);
      if (failFirst && recorded.length === 1) throw new Error('disco');
    }
  };
  return { ledger, recorded };
}

async function open(dataDir: string, extra: Partial<Parameters<typeof LibraryInstance.open>[0]>) {
  const instance = await LibraryInstance.open({
    dataDir,
    checkIntervalMs: null,
    lock: { releaseOnExit: false },
    ...extra
  });
  instances.push(instance);
  return instance;
}

describe('lista durable de subidas pendientes (MCR-02)', () => {
  it('al abrir con subidas sin hacer de una escritura que murió sin anotarse, la biblioteca se anota', async () => {
    const dataDir = tempDataDir();
    // La escritura confirmada de un proceso que murió antes de anotarla: sin lista ni sync, la
    // nota queda en la SQLite como pendiente de subir.
    const dead = await open(dataDir, {});
    await dead.createNote({ body: '# Sin anotar\n', privacy: OPEN });
    await dead.close();

    const { ledger, recorded } = recordingLedger();
    const sync = { transport: new InMemoryLibraryRelay(), blobTransport: null, identity: IDENTITY, vaultKey: VAULT_KEY, intervalMs: null };
    await open(dataDir, { sync, uploadLedger: ledger });
    expect(recorded).toEqual(['retry']);
  });

  it('al abrir sin nada pendiente, no anota nada', async () => {
    const { ledger, recorded } = recordingLedger();
    const sync = { transport: new InMemoryLibraryRelay(), blobTransport: null, identity: IDENTITY, vaultKey: VAULT_KEY, intervalMs: null };
    await open(tempDataDir(), { sync, uploadLedger: ledger });
    expect(recorded).toEqual([]);
  });

  it('si la lista falla, la escritura siguiente repite la anotación y después no vuelve a anotar', async () => {
    const { ledger, recorded } = recordingLedger(true);
    const writer = await open(tempDataDir(), { uploadLedger: ledger });
    await writer.createNote({ body: '# Una\n', privacy: OPEN });
    await writer.createNote({ body: '# Dos\n', privacy: OPEN });
    await writer.createNote({ body: '# Tres\n', privacy: OPEN });
    // El primer intento falló (la primera escritura); la segunda lo repite y, anotada, la tercera no.
    expect(recorded).toEqual(['retry', 'retry']);
  });
});
