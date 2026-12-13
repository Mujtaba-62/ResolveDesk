import { Inject, Injectable } from '@nestjs/common';
import { OAuth2Client } from 'google-auth-library';
import { APP_CONFIG, AppConfig } from '../../config/configuration';

export interface GoogleIdentity { sub: string; email: string; emailVerified: boolean; name: string }

/** Verifies Google ID tokens (signature, expiry, issuer, audience = GOOGLE_CLIENT_ID). Replaceable in tests. */
export abstract class GoogleVerifier { abstract verify(credential: string): Promise<GoogleIdentity | null> }

@Injectable()
export class GoogleIdTokenVerifier extends GoogleVerifier {
  private readonly client = new OAuth2Client();
  constructor(@Inject(APP_CONFIG) private readonly cfg: AppConfig) { super(); }
  async verify(credential: string): Promise<GoogleIdentity | null> {
    if (!this.cfg.googleClientId) return null;
    try {
      const ticket = await this.client.verifyIdToken({ idToken: credential, audience: this.cfg.googleClientId });
      const p = ticket.getPayload();
      if (!p?.sub || !p.email || !['accounts.google.com', 'https://accounts.google.com'].includes(p.iss)) return null;
      return { sub: p.sub, email: p.email.toLowerCase(), emailVerified: p.email_verified === true, name: p.name || p.email.split('@')[0] };
    } catch {
      return null;
    }
  }
}
