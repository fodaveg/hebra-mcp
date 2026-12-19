/**
 * Errores a Bugsink (`src/log/error-reports.ts`, sobre `@fodaveg/bugsink-reporter`): el paquete se
 * carga solo con el primer error, `HEBRA_MCP_ERRORES=0` lo apaga y ningún evento lleva datos
 * sensibles aunque el SDK o quien llama los pongan. La limpieza de texto y de eventos la prueba el
 * paquete con sus vectores; aquí, que hebra-mcp la configura con su política (D2). Sin red: un
 * envío que guarda los sobres.
 */
import { getGlobalScope } from '@sentry/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  configureErrorReports,
  DEFAULT_ERRORS_DSN,
  flushErrorReports,
  RELAY_UNAVAILABLE_REPEATS,
  reportException,
  reportServiceWarning,
  resetErrorReports,
  serviceWarningOf,
  WARNING_INTERVAL_MS
} from '../../src/log/error-reports';
import { createMcpScrubber } from '../../src/log/error-scrubber';
import { loadReporterKit } from '../../src/log/reporter-kit';

/** Un envío que guarda el texto de cada sobre. */
function capture() {
  const bodies: string[] = [];
  const send = async (_url: string, body: string | Uint8Array) => {
    bodies.push(typeof body === 'string' ? body : new TextDecoder().decode(body));
    return { statusCode: 200 };
  };
  /** Los eventos (no las cabeceras de sobre ni de ítem). */
  const events = (): Array<Record<string, unknown>> =>
    bodies.flatMap((body) =>
      body
        .split('\n')
        .filter((line) => line.length > 0)
        .map((line) => JSON.parse(line) as Record<string, unknown>)
        .filter((item) => 'level' in item || 'exception' in item || 'message' in item)
    );
  return { bodies, send, events };
}

/** El texto que un evento lleva como título o como valor de su excepción. */
function titleOf(event: Record<string, unknown>): string | undefined {
  const values = (event.exception as { values?: Array<{ value?: string }> } | undefined)?.values;
  return (event.message as string | undefined) ?? values?.[0]?.value;
}

const SENSITIVE = [
  '# Acta secreta de la reunión',
  'Título privado de la nota',
  '/Users/david/Library/Application Support/hebra-mcp',
  '20-29 productos/22 proyectos',
  'Dualhand secreto',
  'tok_readToken_ABCDEF123456',
  'Bearer eyJhbGciOi',
  'cuenta-sin-hash-1234',
  'mi-portatil.local'
];

afterEach(() => {
  resetErrorReports();
  vi.restoreAllMocks();
  // Lo que un test le ponga al ámbito global del SDK no pasa al siguiente.
  getGlobalScope()
    .setUser(null)
    .setExtra('body', undefined)
    .setExtra('args', undefined)
    .setTag('note', undefined)
    .setTag('space', undefined)
    .setContext('request', null)
    .clearBreadcrumbs();
});

describe('carga y apagado', () => {
  it('el paquete no se carga hasta el primer error', async () => {
    const load = vi.fn(loadReporterKit);
    const { send } = capture();
    configureErrorReports({ mode: 'stdio', version: '0.4.0' }, {}, { load, send });
    expect(load).not.toHaveBeenCalled();
    reportException(new Error('x'));
    await flushErrorReports(1000);
    expect(load).toHaveBeenCalledTimes(1);
    reportServiceWarning('space_quota_exceeded');
    await flushErrorReports(1000);
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('HEBRA_MCP_ERRORES=0: ni se carga ni se manda nada', async () => {
    const load = vi.fn(loadReporterKit);
    expect(configureErrorReports({ mode: 'stdio', version: '0.4.0' }, { HEBRA_MCP_ERRORES: '0' }, { load })).toBe(false);
    reportException(new Error('x'));
    reportServiceWarning('space_quota_exceeded');
    await flushErrorReports(100);
    expect(load).not.toHaveBeenCalled();
  });

  it('sin configurar (tests, otros comandos) no se manda nada', async () => {
    reportException(new Error('x'));
    await flushErrorReports(100);
  });

  it('si el paquete no carga, no pasa nada', async () => {
    const load = vi.fn(async () => {
      throw new Error('no hay paquete');
    });
    configureErrorReports({ mode: 'stdio', version: '0.4.0' }, {}, { load });
    reportException(new Error('x'));
    reportServiceWarning('space_quota_exceeded');
    await flushErrorReports(100);
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('el DSN por defecto es el del proyecto hebra de Bugsink', () => {
    expect(DEFAULT_ERRORS_DSN).toBe('https://fadd7c9f99e94f59b6942c7fd3843d3e@errores.dualhand.com/3');
  });
});

describe('ningún dato sensible sale', () => {
  it('un evento lleno de datos sensibles sale solo con título, tipo, pila y etiquetas cerradas', async () => {
    const sink = capture();
    configureErrorReports({ mode: 'serve-http', version: '0.4.0' }, {}, { send: sink.send });
    // Primero se crea el informe (el primer aviso) y después se le llena el ámbito de basura.
    reportServiceWarning('space_key_unreadable', { tool: 'hebra_read_note' });
    await flushErrorReports(1000);
    const scope = getGlobalScope();
    scope.setUser({ id: SENSITIVE[7], email: 'david@example.com', ip_address: '10.0.0.1' });
    scope.setExtra('body', SENSITIVE[0]);
    scope.setExtra('args', { title: SENSITIVE[1], folder: SENSITIVE[3] });
    scope.setTag('note', SENSITIVE[1]);
    scope.setTag('space', SENSITIVE[4]);
    scope.setContext('request', { headers: { authorization: SENSITIVE[6] } });
    scope.addBreadcrumb({ message: SENSITIVE[0] });
    const error = new Error(`ENOENT ${SENSITIVE[2]} ${SENSITIVE[0]} ${SENSITIVE[5]}`);
    reportException(error, { tool: 'hebra_create_note', kind: 'internal' });
    await flushErrorReports(1000);

    const text = sink.bodies.join('\n');
    for (const value of SENSITIVE) expect(text).not.toContain(value);
    expect(text).not.toContain('david@example.com');
    expect(text).not.toContain('10.0.0.1');
    expect(text).not.toContain('/Users/');

    const [warning, exception] = sink.events();
    expect(warning).toMatchObject({
      level: 'warning',
      release: expect.stringMatching(/^hebra-mcp@0\.4\.0\+local$/u),
      environment: 'produccion',
      fingerprint: ['servicio', 'space_key_unreadable'],
      tags: {
        area: 'servicio',
        codigo: 'space_key_unreadable',
        tool: 'hebra_read_note',
        version: '0.4.0',
        proceso: 'serve-http',
        plataforma: 'node'
      }
    });
    expect(titleOf(warning!)).toBe('servicio: space_key_unreadable');
    expect(exception).toMatchObject({
      level: 'error',
      tags: { area: 'herramienta', tool: 'hebra_create_note', kind: 'internal', version: '0.4.0', proceso: 'serve-http' }
    });
    // Ni las etiquetas del ámbito global (`note`, `space`).
    expect(exception!.tags).not.toHaveProperty('note');
    expect(exception!.tags).not.toHaveProperty('space');
    const values = (exception!.exception as { values: Array<Record<string, unknown>> }).values;
    expect(values[0]).toMatchObject({ type: 'Error' });
    // Nunca el mensaje de una excepción.
    expect(values[0]!.value).toBeUndefined();
    const frames = (values[0]!.stacktrace as { frames: Array<Record<string, unknown>> }).frames;
    expect(frames.some((frame) => frame.filename === 'error-reports.test.ts')).toBe(true);
    for (const key of ['user', 'extra', 'contexts', 'breadcrumbs', 'request', 'server_name', 'modules'])
      expect(exception).not.toHaveProperty(key);
  });

  it('la limpieza rehace el evento con la política de hebra-mcp', async () => {
    const scrub = createMcpScrubber((await loadReporterKit()).scrub);
    const scrubbed = scrub({
      event_id: '0123456789abcdef0123456789abcdef',
      level: 'error',
      message: `Nota ${SENSITIVE[1]}`,
      server_name: SENSITIVE[8],
      user: { id: SENSITIVE[7] },
      extra: { body: SENSITIVE[0] },
      contexts: { os: { name: 'macOS' } },
      breadcrumbs: [{ message: SENSITIVE[0] }],
      request: { headers: { Authorization: SENSITIVE[6] } },
      tags: { code: 'space_quota_exceeded', path: SENSITIVE[2], tool: 'hebra_list_notes', kind: SENSITIVE[1] },
      exception: {
        values: [
          {
            type: 'TypeError',
            value: SENSITIVE[5],
            stacktrace: {
              frames: [
                {
                  function: 'runCreateNote',
                  filename: `file://${SENSITIVE[2]}/dist/cli.mjs`,
                  abs_path: SENSITIVE[2],
                  lineno: 10,
                  context_line: SENSITIVE[0],
                  vars: { body: SENSITIVE[0] }
                }
              ]
            }
          }
        ]
      }
    });
    const text = JSON.stringify(scrubbed);
    for (const value of SENSITIVE) expect(text).not.toContain(value);
    // Solo la herramienta: `code` y `path` no son tags de hebra-mcp, y `kind` con texto libre no pasa.
    expect(scrubbed?.tags).toEqual({ tool: 'hebra_list_notes' });
    expect(scrubbed?.exception?.values?.[0]).toMatchObject({ type: 'TypeError' });
    expect(scrubbed?.exception?.values?.[0]).not.toHaveProperty('value');
    expect(scrubbed?.exception?.values?.[0]?.stacktrace?.frames?.[0]).toMatchObject({
      function: 'runCreateNote',
      filename: 'cli.mjs',
      lineno: 10
    });
    expect(scrubbed).not.toHaveProperty('message');
  });
});

describe('avisos de servicio', () => {
  it('uno por código y herramienta cada intervalo', async () => {
    let at = 0;
    const sink = capture();
    configureErrorReports({ mode: 'stdio', version: '0.4.0' }, {}, { send: sink.send, now: () => at });
    reportServiceWarning('space_quota_exceeded', { tool: 'hebra_list_notes' });
    reportServiceWarning('space_quota_exceeded', { tool: 'hebra_list_notes' });
    reportServiceWarning('space_quota_exceeded', { tool: 'hebra_read_note' });
    // El presupuesto cuenta al salir el evento: que salgan los tres antes de pasar el intervalo.
    await flushErrorReports(1000);
    at = WARNING_INTERVAL_MS + 1;
    reportServiceWarning('space_quota_exceeded', { tool: 'hebra_list_notes' });
    await flushErrorReports(1000);
    expect(sink.events().map((event) => (event.tags as Record<string, string>).tool)).toEqual([
      'hebra_list_notes',
      'hebra_read_note',
      'hebra_list_notes'
    ]);
  });

  it('relay_unavailable solo si se repite', async () => {
    const sink = capture();
    configureErrorReports({ mode: 'stdio', version: '0.4.0' }, {}, { send: sink.send, now: () => 0 });
    for (let i = 1; i < RELAY_UNAVAILABLE_REPEATS; i += 1) reportServiceWarning('relay_unavailable');
    await flushErrorReports(1000);
    expect(sink.events()).toHaveLength(0);
    reportServiceWarning('relay_unavailable');
    await flushErrorReports(1000);
    expect(sink.events().map(titleOf)).toEqual(['servicio: relay_unavailable']);
  });

  it('la misma excepción repetida sale una vez por intervalo', async () => {
    const sink = capture();
    configureErrorReports({ mode: 'stdio', version: '0.4.0' }, {}, { send: sink.send, now: () => 0 });
    const fail = () => new TypeError('x');
    for (let i = 0; i < 3; i += 1) reportException(fail(), { tool: 'hebra_read_note', kind: 'internal' });
    await flushErrorReports(1000);
    expect(sink.events()).toHaveLength(1);
  });

  it('qué errores de herramienta avisan', () => {
    expect(serviceWarningOf('space_quota_exceeded')).toBe('space_quota_exceeded');
    expect(serviceWarningOf('space_key_unreadable')).toBe('space_key_unreadable');
    expect(serviceWarningOf('space_unavailable', { reason: 'rate_limited' })).toBe('rate_limited');
    expect(serviceWarningOf('space_unavailable', { reason: 'relay_unavailable' })).toBe('relay_unavailable');
    expect(serviceWarningOf('organizations_unavailable', { reason: 'credential_revoked' })).toBe('agent_revoked');
    expect(serviceWarningOf('space_access_denied')).toBeNull();
    expect(serviceWarningOf('not_found')).toBeNull();
    expect(serviceWarningOf('invalid_input')).toBeNull();
  });
});
