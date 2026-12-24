/**
 * Lo que la persona puede elegir al autorizar una conexión limitada (D31, SPEC.md §12.11): su
 * biblioteca personal o una de sus organizaciones, según el directorio que ve su agente.
 */
import type { AccountRecord } from '../accounts';
import { logEvent } from '../log/logger';
import { limitedScope } from './connection-scope';

/** Las organizaciones de una cuenta ya conectada. Lo pone `serve-http`, que abre su contexto. */
export type OrganizationsOf = (account: AccountRecord) => Promise<Array<{ orgId: string; name: string }>>;

export interface ConsentChoice {
  /** El scope que se guarda si la persona la elige; también es el valor del formulario. */
  scope: string;
  label: string;
  detail: string;
}

export interface ConsentChoices {
  choices: ConsentChoice[];
  /** `false`: no se pudieron leer las organizaciones y solo se ofrece lo personal. */
  organizationsAvailable: boolean;
}

const PERSONAL_CHOICE: ConsentChoice = {
  scope: limitedScope({ kind: 'personal' }),
  label: 'Mi biblioteca personal',
  detail: 'Ningún espacio compartido.'
};

export async function consentChoices(organizationsOf: OrganizationsOf, account: AccountRecord): Promise<ConsentChoices> {
  try {
    const organizations = await organizationsOf(account);
    return {
      organizationsAvailable: true,
      choices: [PERSONAL_CHOICE, ...organizations.map(({ orgId, name }) => ({
        scope: limitedScope({ kind: 'organization', orgId }),
        label: name,
        detail: 'Solo los espacios abiertos a toda la organización que has dado a este agente. Nada de tu biblioteca personal.'
      }))]
    };
  } catch {
    logEvent({ event: 'oauth.consent', result: 'organizations_unavailable' });
    return { organizationsAvailable: false, choices: [PERSONAL_CHOICE] };
  }
}
