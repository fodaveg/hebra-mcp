/**
 * Credenciales de notas (D32, SPEC.md §12.12): un access token que sale de una conexión limitada y
 * solo alcanza unas notas de las suyas. Opacas y guardadas como SHA-256, como las de
 * `./token-store.ts`, pero solo en memoria: duran minutos, y tras un reinicio quien las pidió pide
 * otra. Cada una apunta a la familia de la que sale, y quien la verifica exige que siga viva.
 */
import { randomBytes } from 'node:crypto';
import { sha256 } from './token-store';

export const NOTE_CREDENTIAL_TTL_MS = 15 * 60_000;
/** Vivas a la vez por conexión. Solo acota memoria: pasado el tope cae la más antigua. */
export const MAX_NOTE_CREDENTIALS_PER_FAMILY = 32;

/** Prefijo propio: ni `/token` la toma por un access con el que pedir otra, ni `/revoke` corta con ella la familia. */
const PREFIX = 'hmcp_nt_';

export interface NoteCredential {
  familyId: string;
  clientId: string;
  noteIds: readonly string[];
  /** Epoch ms. */
  expiresAt: number;
}

export class NoteCredentials {
  /** Por huella, de la más antigua a la más reciente. */
  private readonly byHash = new Map<string, NoteCredential>();

  constructor(private readonly now: () => number = Date.now) {}

  issue(source: { familyId: string; clientId: string }, noteIds: readonly string[]): string {
    this.makeRoom(source.familyId);
    const token = `${PREFIX}${randomBytes(32).toString('base64url')}`;
    this.byHash.set(sha256(token), {
      familyId: source.familyId,
      clientId: source.clientId,
      noteIds,
      expiresAt: this.now() + NOTE_CREDENTIAL_TTL_MS
    });
    return token;
  }

  verify(token: string): NoteCredential | null {
    const credential = this.byHash.get(sha256(token));
    return credential && credential.expiresAt > this.now() ? credential : null;
  }

  /** Retira una antes de que caduque. `false` si no es una credencial de notas de ese cliente. */
  revoke(token: string, clientId: string): boolean {
    const hash = sha256(token);
    return this.byHash.get(hash)?.clientId === clientId && this.byHash.delete(hash);
  }

  /** Olvida las caducadas y, si la familia está en su tope, la más antigua de las suyas. */
  private makeRoom(familyId: string): void {
    const now = this.now();
    const own: string[] = [];
    for (const [hash, credential] of this.byHash) {
      if (credential.expiresAt <= now) this.byHash.delete(hash);
      else if (credential.familyId === familyId) own.push(hash);
    }
    if (own.length >= MAX_NOTE_CREDENTIALS_PER_FAMILY) this.byHash.delete(own[0]!);
  }
}
