import { Injectable } from '@nestjs/common';
import { Config } from '../../config/config.js';
import { SecretStore } from '../units/secret-store.js';
import type { Outcome, OutgoingDocument } from './outcome.js';
import { UaeProviderClient } from './uae-provider.client.js';
import { ZatcaClient } from './zatca.client.js';

/** Picks who receives a document. Only a unit with a ZATCA sandbox certificate talks to ZATCA. */
@Injectable()
export class Connections {
  constructor(
    private readonly config: Config,
    private readonly secrets: SecretStore,
  ) {}

  async send(
    document: OutgoingDocument,
    unit: { mode: string; certificateRef: string | null } | null,
  ): Promise<Outcome> {
    if (document.channel === 'ae_provider')
      return new UaeProviderClient({
        url: this.config.FAKE_PROVIDER_URL,
        callbackUrl: `${this.config.API_URL}/provider-callbacks/ae`,
        secret: this.config.PROVIDER_SECRET,
        timeoutMs: this.config.SEND_TIMEOUT_MS,
      }).send(document);
    if (unit?.mode !== 'sandbox')
      return new ZatcaClient(`${this.config.FAKE_PROVIDER_URL}/zatca`, this.config.SEND_TIMEOUT_MS).send(
        document,
      );
    const secret = await this.secrets.read(unit.certificateRef!);
    return new ZatcaClient(this.config.ZATCA_SANDBOX_URL, this.config.SEND_TIMEOUT_MS, {
      user: secret.apiUser!,
      password: secret.apiPassword!,
    }).send(document);
  }
}
