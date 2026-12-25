/**
 * La aplicación HTTP de `hebra-mcp serve-http` (SPEC.md §12.1): Streamable HTTP SIN
 * estado, como lumbre-mcp (`src/http.ts`): un `McpServer` y un transporte NUEVOS por
 * petición. En `serve-http` multiusuario el access validado selecciona antes su contexto
 * de cuenta; el modo monousuario de tests conserva un contexto fijo. No hay sesiones MCP
 * que atar a un token ni que expirar.
 *
 * Rutas:
 * - `POST /mcp`: el protocolo MCP, solo con credencial (`HttpAuth.requireAuth`, que va
 *   ANTES de leer el cuerpo: sin token no se lee ni un byte). `GET`/`DELETE /mcp`
 *   responden 405 (en modo sin estado no hay stream de servidor ni sesión que borrar),
 *   como lumbre-mcp. Nada bajo `/mcp/…`: el token nunca va en la URL.
 * - `GET /healthz`: 204 sin cuerpo y sin autenticación, para el healthcheck del
 *   contenedor. No dice nada del estado de la biblioteca.
 * - Lo que monte `HttpAuth.install` (OAuth, C3): metadata en la raíz del host,
 *   `/authorize`, `/token`…
 *
 * Defensas comunes a toda respuesta:
 * - `Host` (y `Origin`, si viene) tiene que ser el host público; un host de loopback
 *   solo vale si la CONEXIÓN viene de loopback (healthcheck, tests), igual que en
 *   lumbre-mcp: nadie que llegue por la red `edge` puede saltarse la comprobación con un
 *   `Host: localhost`. El SDK trae `hostHeaderValidation`, pero no mira la IP del peer.
 *   `Origin: null` se rechaza en todas las rutas OAuth actuales.
 * - Tope de cuerpo (`MAX_MCP_BODY_BYTES`) con 413, `cache-control: no-store`,
 *   `nosniff` y `no-referrer`.
 * - Logs (§6.4): `http.request` con método, una etiqueta de ruta de un conjunto CERRADO y
 *   el estado HTTP. Nunca la ruta real (una ruta desconocida podría llevar un token), la
 *   query, las cabeceras ni el cuerpo; tampoco el mensaje de un error de parseo, que cita
 *   el texto recibido. El manejador de errores por defecto de Express imprime la pila en
 *   stderr: se sustituye por uno propio que no imprime nada.
 */
import express, {
  type ErrorRequestHandler,
  type Express,
  type NextFunction,
  type Request,
  type RequestHandler,
  type Response
} from 'express';
import type { Router } from 'express';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { MAX_BATCH_SIZE } from '@modelcontextprotocol/sdk/server/requestBody.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { logEvent } from '../log/logger';
import { buildMcpServer } from '../server/build-server';
import { FULL_REACH, type ConnectionReach } from '../server/access/reach';
import type { ServerContext } from '../server/context';
import type { AccountContexts, AuthorizedAccount } from '../accounts';
import { ContextUnavailableError } from '../accounts/capacity';
import { PERSONAL_TARGET } from '../accounts/contexts';
import { MAX_WRITE_MESSAGE_BYTES } from '../store/writes';
import { isLoopbackHostname, MCP_PATH, type HttpConfig } from './config';

/**
 * Tope del cuerpo de `POST /mcp`, en bytes: el mismo que una línea de `writer.sock`
 * (`MAX_WRITE_MESSAGE_BYTES`). El cuerpo legítimo más grande era un `hebra_create_note`
 * con el cuerpo máximo de §5 escapado (665 536 bytes); desde D9 (3 oct 2026) es un
 * `hebra_add_attachment` con el base64 de un adjunto de 5 MiB, partido en líneas de 76
 * caracteres, más el sobre JSON-RPC: 7 514 796 bytes (6 990 508 + 512 KiB de margen). El
 * borde (`deploy/mcp-hebra-pro.caddy`, 8MB) deja pasar algo más, así que el corte efectivo
 * es este. La credencial se comprueba antes de leer un solo byte.
 */
export const MAX_MCP_BODY_BYTES = MAX_WRITE_MESSAGE_BYTES;

/** Código JSON-RPC del 413 (rango de errores de servidor), el mismo que lumbre-mcp. */
const JSON_RPC_PAYLOAD_TOO_LARGE = -32002;

/** `Retry-After` de un 503 que no sale de una espera con su propio plazo. */
const RETRY_AFTER_SECONDS = 5;

/**
 * La autenticación de `/mcp`. `serve-http` no arranca sin una (SPEC.md §12.2). La
 * implementación de verdad es el OAuth con consentimiento de Lumbre (`src/oauth/`).
 */
export interface HttpAuth {
  /** Monta en la raíz las rutas propias (metadata, `/authorize`, `/token`…). */
  install(app: Express): void;
  /** Deja pasar a `POST /mcp` solo con credencial válida; si no, 401. */
  requireAuth: RequestHandler;
  /** Rutas especiales de Origin nulo; OAuth actual no declara ninguna. */
  nullOriginPostPaths?: readonly string[];
  /** Cuenta que `requireAuth` ya validó. Ausente conserva el modo monousuario de tests. */
  account?(req: Request): AuthorizedAccount | null;
  /** Lo que alcanza la conexión que `requireAuth` ya validó (D31); `null` no entra. */
  reach?(req: Request): ConnectionReach | null;
}

export interface CreateHttpAppOptions {
  /** Contexto monousuario heredado. En multiusuario cada petición lo adquiere por cuenta. */
  ctx?: ServerContext;
  contexts?: AccountContexts;
  /** Versión que ve el cliente MCP en `initialize`. */
  version: string;
  config: HttpConfig;
  auth: HttpAuth;
  remotePairing?: Router;
}

/** Etiquetas de ruta para el log: un conjunto cerrado, nunca la ruta recibida. */
const ROUTE_LABELS = new Set([
  MCP_PATH,
  '/healthz',
  '/authorize',
  '/token',
  '/register',
  '/revoke',
  '/oauth/lumbre/callback',
  // Login con Sumego (D20, SPEC.md §12.9).
  '/oauth/sumego/callback',
  '/oauth/sumego/consent',
  '/oauth/sumego/backchannel-logout',
  '/lumbre/connect',
  '/lumbre/pairing/resume',
  '/lumbre/pairing/poll',
  '/lumbre/pairing/confirm',
  '/lumbre/pairing/cancel',
  '/.well-known/oauth-protected-resource',
  '/.well-known/oauth-protected-resource/mcp',
  '/.well-known/oauth-authorization-server'
]);

function routeLabel(path: string): string {
  return ROUTE_LABELS.has(path) ? path : 'other';
}

function hostnameOf(value: string | undefined): string | undefined {
  if (!value) return undefined;
  try {
    return new URL(value.includes('://') ? value : `http://${value}`).hostname;
  } catch {
    return undefined;
  }
}

function isLoopbackAddress(address: string | undefined): boolean {
  if (!address) return false;
  const normalized = address.startsWith('::ffff:') ? address.slice('::ffff:'.length) : address;
  return normalized === '::1' || /^127\./.test(normalized);
}

/** ¿Vale este hostname (de `Host` u `Origin`) para una conexión desde `remoteAddress`? */
export function isAllowedHostname(
  hostname: string | undefined,
  remoteAddress: string | undefined,
  publicHostname: string
): boolean {
  if (hostname === undefined) return false;
  if (hostname === publicHostname) return true;
  return isLoopbackHostname(hostname) && isLoopbackAddress(remoteAddress);
}

function sendJsonRpcError(res: Response, status: number, code: number, message: string): void {
  res.status(status).json({ jsonrpc: '2.0', error: { code, message }, id: null });
}

/**
 * El 503 de `/mcp`, siempre con `Retry-After` y con su motivo en el log (SPEC.md §12.10). El
 * log lleva un conjunto cerrado de motivos y, si el error no es de capacidad, el nombre de
 * su clase: nunca su mensaje, `sub`, email ni títulos.
 */
function sendUnavailable(res: Response, error: unknown): void {
  const known = error instanceof ContextUnavailableError ? error : null;
  logEvent({
    event: 'mcp.unavailable',
    reason: known?.reason ?? 'open_failed',
    ...(known ? {} : { error: error instanceof Error ? error.name : 'unknown' })
  });
  res.setHeader('retry-after', String(known?.retryAfterSeconds ?? RETRY_AFTER_SECONDS));
  sendJsonRpcError(res, 503, -32603, 'No disponible.');
}

/** Cuántos espacios se abren de antemano por petición. El resto los abre la herramienta al
 * ejecutarse: abrirlos aquí solo sirve para responder 503 con `Retry-After` antes de empezar
 * (D22), y un cuerpo no puede obligar a abrir todos los espacios de la persona. */
export const MAX_PREPARED_SPACES = 4;
const SPACE_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/**
 * Los espacios que nombran las llamadas de este cuerpo, para abrirlos antes de responder: solo
 * UUID canónicos, sin repetir y como mucho `MAX_PREPARED_SPACES`. Lo demás no se rechaza aquí; la
 * herramienta responde `space_access_denied` como siempre.
 */
export function requestedSpaces(body: unknown): string[] {
  const spaces = new Set<string>();
  for (const message of Array.isArray(body) ? body : [body]) {
    const call = message as { method?: unknown; params?: { arguments?: { space?: unknown } } } | null;
    const space = call?.method === 'tools/call' ? call.params?.arguments?.space : undefined;
    if (typeof space === 'string' && SPACE_ID_PATTERN.test(space)) {
      spaces.add(space);
      if (spaces.size >= MAX_PREPARED_SPACES) break;
    }
  }
  return [...spaces];
}

/**
 * Mensajes de un lote JSON-RPC como mucho: el tope del SDK (`MAX_BATCH_SIZE`), que rechaza los
 * lotes mayores dentro del transporte. Aquí se aplica antes de adquirir el contexto y de apartar
 * memoria, para que un lote que no se va a ejecutar no espere turno ni vacíe lo que hay en curso.
 */
export const MAX_MCP_BATCH_MESSAGES = MAX_BATCH_SIZE;

/** ¿Es un lote con más mensajes de los que admite el SDK? */
export function isOversizedBatch(body: unknown): boolean {
  return Array.isArray(body) && body.length > MAX_MCP_BATCH_MESSAGES;
}

/**
 * El destino de cada llamada de herramienta de este cuerpo (SPEC.md §12.10): `'personal'` sin
 * `space` o con ese literal, y si no, el valor de `space` tal cual. Si hay alguna, la memoria de
 * una se aparta antes de llegar a las herramientas; cada llamada aparta la suya al empezar. Un
 * cuerpo sin `tools/call` (`initialize`, `tools/list`) no aparta nada. Nunca ve un lote mayor que
 * `MAX_MCP_BATCH_MESSAGES`: ese se rechaza antes.
 */
export function requestedCalls(body: unknown): string[] {
  const targets: string[] = [];
  for (const message of Array.isArray(body) ? body : [body]) {
    const call = message as { method?: unknown; params?: { arguments?: { space?: unknown } } } | null;
    if (call?.method !== 'tools/call') continue;
    const space = call.params?.arguments?.space;
    targets.push(space === undefined ? PERSONAL_TARGET : typeof space === 'string' ? space : '');
  }
  return targets;
}

export function createHttpApp(options: CreateHttpAppOptions): Express {
  const { ctx, version, config, auth } = options;
  const nullOriginPostPaths = new Set(auth.nullOriginPostPaths ?? []);
  const app = express();
  app.disable('x-powered-by');
  app.set('etag', false);
  // Detrás de Caddy (red `edge`, direcciones privadas): `req.ip` es el cliente real para
  // los limitadores del SDK. Solo se confía en proxies de loopback o de red privada.
  app.set('trust proxy', 'loopback, uniquelocal');

  app.use((req: Request, res: Response, next: NextFunction) => {
    res.setHeader('cache-control', 'no-store');
    res.setHeader('x-content-type-options', 'nosniff');
    res.setHeader('referrer-policy', 'no-referrer');
    const label = routeLabel(req.path);
    res.on('finish', () => {
      logEvent({ event: 'http.request', method: req.method, route: label, status: res.statusCode });
    });
    const remote = req.socket.remoteAddress;
    const hostOk = isAllowedHostname(hostnameOf(req.headers.host), remote, config.publicHostname);
    const origin = req.headers.origin;
    const nullOriginAllowed =
      origin === 'null' && req.method === 'POST' && nullOriginPostPaths.has(req.path);
    const originOk =
      origin === undefined ||
      nullOriginAllowed ||
      isAllowedHostname(hostnameOf(origin), remote, config.publicHostname);
    if (!hostOk || !originOk) {
      res.status(403).type('text/plain').send('Host u Origin no permitido.');
      return;
    }
    next();
  });

  app.get('/healthz', (_req: Request, res: Response) => {
    res.status(204).end();
  });

  auth.install(app);
  if (options.remotePairing) app.use(options.remotePairing);

  const parseBody = express.json({ limit: MAX_MCP_BODY_BYTES, type: 'application/json' });

  app.post(MCP_PATH, auth.requireAuth, parseBody, (req: Request, res: Response) => {
    // Sin cuerpo parseado (tipo que no es `application/json`), el transporte leería el
    // flujo él solo y sin tope: se corta aquí.
    if (req.body === undefined) {
      sendJsonRpcError(res, 415, -32000, 'Content-Type debe ser application/json.');
      return;
    }
    // Antes de abrir ni apartar nada: el SDK no ejecutaría ningún mensaje de este lote.
    if (isOversizedBatch(req.body)) {
      sendJsonRpcError(res, 400, -32600, `El lote supera ${MAX_MCP_BATCH_MESSAGES} mensajes.`);
      return;
    }
    const reach = auth.reach ? auth.reach(req) : FULL_REACH;
    if (!reach) { sendJsonRpcError(res, 401, -32000, 'Token no válido.'); return; }
    // Muchas llamadas juntas suman una diferencia de tiempo que en una no se ve (SPEC.md §12.12).
    if (reach.kind === 'notes' && requestedCalls(req.body).length > 1) {
      sendJsonRpcError(res, 400, -32600, 'Una credencial de notas admite una sola llamada a una herramienta por petición.');
      return;
    }
    const account = auth.account?.(req) ?? null;
    if (!account) {
      if (auth.account) { sendJsonRpcError(res, 401, -32000, 'Token no válido.'); return; }
      if (!ctx) { sendUnavailable(res, new Error('no_context')); return; }
      void handleMcp(buildMcpServer(ctx, version, reach), req, res);
      return;
    }
    if (!options.contexts) { sendUnavailable(res, new Error('no_contexts')); return; }
    // El cliente que se va mientras espera memoria sale de la cola sin apartar nada.
    const gone = new AbortController();
    res.once('close', () => gone.abort());
    void options.contexts.acquire(account).then(async (lease) => {
      try {
        // Una conexión limitada abre cada espacio después de comprobar que lo alcanza, no antes.
        const prepared = reach.kind === 'full' ? requestedSpaces(req.body) : [];
        await lease.prepareSpaces(prepared, () => res.destroyed);
        if (res.destroyed) return;
        // Después de abrir: aparta la memoria de UNA llamada, para responder 503 antes de empezar
        // si no cabe; las demás apartan la suya al ejecutarse, cada una en el turno de la cuenta,
        // y la sueltan al terminar. Con el cliente ido, la que espera sale de la cola.
        await lease.admitCalls(requestedCalls(req.body), gone.signal);
        if (res.destroyed) return;
        await handleMcp(buildMcpServer(lease.ctx, version, reach), req, res);
      } finally { lease.release(); }
    }).catch((error: unknown) => {
      if (res.headersSent || (gone.signal.aborted && error === gone.signal.reason)) return;
      if (error instanceof Error && error.message === 'account_inactive') {
        sendJsonRpcError(res, 401, -32000, 'Token no válido.');
      } else {
        sendUnavailable(res, error);
      }
    });
  });

  app.all(MCP_PATH, (_req: Request, res: Response) => {
    res.setHeader('allow', 'POST');
    sendJsonRpcError(res, 405, -32000, 'Método no permitido: este servidor no tiene estado, solo POST /mcp.');
  });

  app.use((_req: Request, res: Response) => {
    res.status(404).type('text/plain').send('No encontrado.');
  });

  const onError: ErrorRequestHandler = (error: unknown, _req, res, _next) => {
    if (res.headersSent) {
      res.end();
      return;
    }
    const type = (error as { type?: unknown } | null)?.type;
    const status = (error as { status?: unknown } | null)?.status;
    if (type === 'entity.too.large') {
      sendJsonRpcError(res, 413, JSON_RPC_PAYLOAD_TOO_LARGE, `El cuerpo supera ${MAX_MCP_BODY_BYTES} bytes.`);
      return;
    }
    if (type === 'entity.parse.failed') {
      sendJsonRpcError(res, 400, -32700, 'El cuerpo no es JSON válido.');
      return;
    }
    if (typeof status === 'number' && status >= 400 && status < 500) {
      sendJsonRpcError(res, status, -32000, 'Petición no válida.');
      return;
    }
    logEvent({ event: 'http.error', error: error instanceof Error ? error.name : 'unknown' });
    sendJsonRpcError(res, 500, -32603, 'Error interno.');
  };
  app.use(onError);

  return app;
}

/**
 * Una petición MCP: servidor y transporte nuevos, cerrados al terminar la respuesta. Resuelve
 * cuando la respuesta se envió o se cortó. No basta `handleRequest`: en modo JSON, con el
 * cliente ya desconectado, no resuelve nunca y retendría el contexto para siempre.
 */
async function handleMcp(server: McpServer, req: Request, res: Response): Promise<void> {
  // El cliente se fue mientras su contexto abría: no hay a quién responder.
  if (res.destroyed) return;
  const responseClosed = new Promise<void>((resolve) => res.once('close', () => resolve()));
  // `enableJsonResponse`: una respuesta JSON por petición, sin stream SSE (lumbre-mcp
  // igual). Las herramientas de hebra-mcp no mandan notificaciones a mitad de llamada.
  const transport = new StreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true
  });
  res.on('close', () => {
    void transport.close();
    void server.close();
  });
  try {
    await server.connect(transport);
    await Promise.race([transport.handleRequest(req, res, req.body), responseClosed]);
  } catch (error) {
    logEvent({ event: 'http.error', error: error instanceof Error ? error.name : 'unknown' });
    if (!res.headersSent) sendJsonRpcError(res, 500, -32603, 'Error interno.');
    else if (!res.writableEnded) res.end();
  }
  await responseClosed;
}
