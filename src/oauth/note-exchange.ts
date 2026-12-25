/**
 * Intercambio de tokens (RFC 8693) en `/token`: el access de una conexión limitada por una
 * credencial de notas (D32, SPEC.md §12.12). Va delante del router del SDK, que solo conoce
 * `authorization_code` y `refresh_token`; lo que no es un intercambio pasa de largo.
 *
 * Las notas van en `scope`, que es donde RFC 8693 pide un alcance menor, y la respuesta lo repite
 * para que quien la pide lo compruebe. Todo llega en el cuerpo del formulario, nunca en la URL.
 */
import type { NextFunction, Request, Response } from 'express';
import { InvalidRequestError, InvalidScopeError, InvalidTargetError, InvalidTokenError, OAuthError } from '@modelcontextprotocol/sdk/server/auth/errors.js';
import { z } from 'zod';
import { logEvent } from '../log/logger';
import { BackchannelError } from './backchannel';
import { MAX_NOTES_PER_CREDENTIAL, noteIdsOfScope, noteScope } from './connection-scope';
import { NOTE_CREDENTIAL_TTL_MS, TooManyNoteCredentialsError, type NoteCredentials } from './note-credentials';
import type { AccountAuthInfo } from './provider';

export const TOKEN_EXCHANGE_GRANT = 'urn:ietf:params:oauth:grant-type:token-exchange';
const ACCESS_TOKEN_TYPE = 'urn:ietf:params:oauth:token-type:access_token';

/** Sin `actor_token` ni `audience`: un campo que no se atiende se rechaza, no se ignora. */
const exchangeRequest = z.strictObject({
  grant_type: z.literal(TOKEN_EXCHANGE_GRANT),
  client_id: z.string(),
  subject_token: z.string(),
  subject_token_type: z.literal(ACCESS_TOKEN_TYPE),
  requested_token_type: z.literal(ACCESS_TOKEN_TYPE).optional(),
  resource: z.string().optional(),
  scope: z.string()
});

export interface NoteExchangeOptions {
  credentials: NoteCredentials;
  /** La conexión de un access vigente; `InvalidTokenError` si no lo es. */
  connectionOf(token: string): Promise<AccountAuthInfo>;
  isOwnResource(resource: string | undefined): boolean;
}

export class NoteExchange {
  constructor(private readonly options: NoteExchangeOptions) {}

  readonly handle = (req: Request, res: Response, next: NextFunction): void => {
    if (req.body?.grant_type !== TOKEN_EXCHANGE_GRANT) { next(); return; }
    void this.exchange(req.body).then(
      (issued) => { res.json(issued); },
      (error: unknown) => sendExchangeError(res, error)
    );
  };

  private async exchange(body: unknown): Promise<object> {
    const request = exchangeRequest.safeParse(body);
    if (!request.success) throw new InvalidRequestError('Intercambio de tokens mal formado.');
    const { client_id: clientId, subject_token: subject, resource, scope } = request.data;
    if (!this.options.isOwnResource(resource)) throw new InvalidTargetError('El resource no es de este servidor.');
    const noteIds = noteIdsOfScope(scope);
    if (!noteIds) throw new InvalidScopeError(`El scope son de 1 a ${MAX_NOTES_PER_CREDENTIAL} notas.`);
    const source = await this.limitedConnection(subject, clientId);
    const token = this.options.credentials.issue(source, noteIds);
    logEvent({ event: 'oauth.token', grant: 'token_exchange', result: 'issued' });
    return { access_token: token, issued_token_type: ACCESS_TOKEN_TYPE, token_type: 'Bearer',
      expires_in: NOTE_CREDENTIAL_TTL_MS / 1000, scope: noteScope(noteIds) };
  }

  /** Solo una conexión limitada de ese cliente: ni la entera, ni otra credencial de notas. */
  private async limitedConnection(token: string, clientId: string): Promise<AccountAuthInfo> {
    const connection = await this.options.connectionOf(token);
    const isLimited = connection.reach.kind === 'personal' || connection.reach.kind === 'organization';
    if (!isLimited || connection.clientId !== clientId) throw new InvalidTokenError('Token no válido.');
    return connection;
  }
}

/**
 * Un `subject_token` que no vale es `invalid_request` (RFC 8693 §2.2.2), sin decir por qué. Estar en el
 * tope es un 429, que no gasta el cupo de fallos de la dirección. Lo demás es de Lumbre
 * (`unavailable`) o de este servidor (`error`): el log dice cuál, sin su mensaje.
 */
function sendExchangeError(res: Response, error: unknown): void {
  const refusal = error instanceof InvalidTokenError ? new InvalidRequestError('subject_token no válido.') : error;
  if (refusal instanceof TooManyNoteCredentialsError) {
    res.setHeader('Retry-After', String(refusal.retryAfterSeconds));
    res.status(429).json(refusal.toResponseObject());
    return;
  }
  if (refusal instanceof OAuthError) { res.status(400).json(refusal.toResponseObject()); return; }
  logEvent({ event: 'oauth.token', grant: 'token_exchange', result: error instanceof BackchannelError ? 'unavailable' : 'error' });
  res.status(503).json({ error: 'temporarily_unavailable' });
}
