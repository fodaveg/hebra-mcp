/**
 * La puerta final de privacidad (`src/server/privacy-gate.ts`, tarea d64e187e): si algo que
 * usó la respuesta cambió o dejó de verse, no poda, REPITE la llamada entera, como mucho
 * `GATE_ATTEMPTS` veces; si ningún intento pasa, responde `busy_retry` (MCR-01: un error
 * reintentable y el mismo para todo), nunca lo que se leyó ni una respuesta vacía.
 */
import { expect, it, vi } from 'vitest';
import { GATE_ATTEMPTS } from '../../src/server/privacy-gate';
import { BUSY_RETRY_AFTER_SECONDS } from '../../src/server/register-tools';
import { auditHarness, createNote, NOT_FOUND, saveBody } from './audit-harness';

const BUSY_RETRY = { error: 'busy_retry', retryAfterSeconds: BUSY_RETRY_AFTER_SECONDS };

it('una nota editada mientras se lee: se repite la llamada y sale la fila nueva', async () => {
  const h = await auditHarness(async (engine) => (await createNote(engine, null, '# Puerta\nantes\n')).id);
  const read = h.port.noteRead.bind(h.port);
  const spy = vi.spyOn(h.port, 'noteRead').mockImplementationOnce(async (id) => {
    const row = await read(id);
    await h.mutate((engine) => saveBody(engine, id, '# Puerta\ndespués\n'));
    return row;
  });
  try {
    const response = await h.call('hebra_read_note', { id: h.extra });
    expect(spy).toHaveBeenCalledTimes(2);
    expect(response.json.body).toBe('# Puerta\ndespués\n');
  } finally {
    spy.mockRestore();
    await h.close();
  }
});

it(`si ningún intento pasa (${GATE_ATTEMPTS}), una lectura responde busy_retry y no lo leído`, async () => {
  const h = await auditHarness(async (engine) => (await createNote(engine, null, '# Inestable\nv0\n')).id);
  const read = h.port.noteRead.bind(h.port);
  let edits = 0;
  const spy = vi.spyOn(h.port, 'noteRead').mockImplementation(async (id) => {
    const row = await read(id);
    edits += 1;
    await h.mutate((engine) => saveBody(engine, id, `# Inestable\nv${edits}\n`));
    return row;
  });
  try {
    const response = await h.call('hebra_read_note', { id: h.extra });
    expect(spy).toHaveBeenCalledTimes(GATE_ATTEMPTS);
    expect(response.json).toEqual(BUSY_RETRY);
  } finally {
    spy.mockRestore();
    await h.close();
  }
});

it('si ningún intento pasa, una lista responde busy_retry y no una vacía', async () => {
  const h = await auditHarness(async (engine) => {
    const folder = await engine.folderCreate(null, 'PuertaLista');
    return (await createNote(engine, folder.id, '# Listada\nv0\n')).id;
  });
  const page = h.port.notesPage.bind(h.port);
  let edits = 0;
  const spy = vi.spyOn(h.port, 'notesPage').mockImplementation(async (...args) => {
    edits += 1;
    await h.mutate((engine) => saveBody(engine, h.extra, `# Listada\nv${edits}\n`));
    return page(...args);
  });
  try {
    const response = await h.call('hebra_list_notes', { folder: 'PuertaLista' });
    expect(spy).toHaveBeenCalledTimes(GATE_ATTEMPTS);
    expect(response.json).toEqual(BUSY_RETRY);
  } finally {
    spy.mockRestore();
    await h.close();
  }
});

it('una escritura no se repite: si su nota pasa a oculta en la ronda, not_found una sola vez', async () => {
  const h = await auditHarness(async (engine) => (await createNote(engine, null, '# Escrita\n')).id);
  const append = vi.spyOn(h.serverContext.write!, 'appendToNote');
  const round = vi.spyOn(h.serverContext.write!, 'awaitRound').mockImplementation(async () => {
    await h.mutate(async (engine) => {
      const row = (await engine.noteRead(h.extra))!;
      await saveBody(engine, h.extra, `${row.body}\n#secreto\n`);
    });
    return { kind: 'no_sync' };
  });
  try {
    const response = await h.call('hebra_append_to_note', { id: h.extra, text: 'línea nueva' });
    expect(append).toHaveBeenCalledTimes(1);
    expect(response.json).toEqual(NOT_FOUND);
  } finally {
    append.mockRestore();
    round.mockRestore();
    await h.close();
  }
});

it('busy_retry es idéntico para una nota visible, una oculta y una que no existe (no dice nada de lo oculto)', async () => {
  const h = await auditHarness(async (engine) => (await createNote(engine, null, '# Inestable\nv0\n')).id);
  const churn = async (): Promise<void> => {
    await h.mutate((engine) => saveBody(engine, h.extra, `# Inestable\nv${Math.random()}\n`));
  };
  // La época se toma al empezar cada intento: escribir justo después la cambia antes de la puerta,
  // sea cual sea la nota que se pida.
  const epoch = h.port.privacyEpoch.bind(h.port);
  const spy = vi.spyOn(h.port, 'privacyEpoch').mockImplementation(async () => {
    const taken = await epoch();
    await churn();
    return taken;
  });
  try {
    const answers = [];
    for (const id of [h.extra, h.library.privateTagNoteId, 'no-existe']) {
      answers.push(await h.call('hebra_read_note', { id }));
    }
    for (const answer of answers) {
      expect(answer.isError).toBe(true);
      expect(answer.raw).toBe(JSON.stringify(BUSY_RETRY));
    }
  } finally {
    spy.mockRestore();
    await h.close();
  }
});

it('si el último intento falla SIN cambio de época ni de configuración, responde not_found y no busy_retry', async () => {
  const h = await auditHarness(async (engine) => (await createNote(engine, null, '# Estable\nv0\n')).id);
  const read = h.port.noteRead.bind(h.port);
  // Una fila oculta donde la herramienta esperaba la visible: la puerta no la ve nunca, y no
  // cambia nada en la biblioteca ni en la configuración entre intentos.
  const spy = vi.spyOn(h.port, 'noteRead').mockImplementation(async () => read(h.library.privateTagNoteId));
  try {
    const response = await h.call('hebra_read_note', { id: h.extra });
    expect(spy).toHaveBeenCalledTimes(GATE_ATTEMPTS);
    expect(response.json).toEqual(NOT_FOUND);
  } finally {
    spy.mockRestore();
    await h.close();
  }
});
