import { HttpException, HttpStatus, Inject, Injectable, Logger } from '@nestjs/common';
import { createHmac, randomInt, timingSafeEqual } from 'crypto';
import { DataSource, EntityManager, IsNull } from 'typeorm';
import { APP_CONFIG, AppConfig } from '../../config/configuration';
import { Clock } from '../../common/clock';
import { AuthCode, AuthCodePurpose } from '../../database/entities';
import { Mailer } from '../jobs/mailer.service';

export const CODE_TTL_MS = 10 * 60_000;
export const MAX_CODE_ATTEMPTS = 5;
export const RESEND_COOLDOWN_MS = 60_000;

export class CodeError extends HttpException {
  constructor(code: string, message: string, status = HttpStatus.BAD_REQUEST) { super({ statusCode: status, code, message }, status); }
}

const COPY: Record<AuthCodePurpose, { subject: string; intro: string }> = {
  VERIFY_EMAIL: { subject: 'Your ResolveDesk verification code', intro: 'Use this code to verify your email address and finish creating your account' },
  RESET_PASSWORD: { subject: 'Your ResolveDesk password reset code', intro: 'Use this code to reset your password. If you did not ask for this, you can ignore this email' },
};

/**
 * One-time 6-digit codes for email verification and password reset.
 * Only an HMAC of the code is stored; codes expire after 10 minutes, allow 5
 * attempts, can be resent once a minute, and a new code invalidates older ones.
 */
@Injectable()
export class AuthCodeService {
  private readonly logger = new Logger('AuthCodes');
  constructor(private readonly ds: DataSource, private readonly mailer: Mailer, private readonly clock: Clock, @Inject(APP_CONFIG) private readonly cfg: AppConfig) {}

  hash(userId: string, purpose: AuthCodePurpose, code: string) {
    return createHmac('sha256', this.cfg.jwt.accessSecret).update(`${purpose}:${userId}:${code}`).digest('hex');
  }

  /**
   * Creates and emails a code. Returns whether the email was handed to the mail server.
   * Returns null (nothing sent) while the resend cooldown is active.
   */
  async issue(user: { id: string; email: string; name: string }, purpose: AuthCodePurpose, em: EntityManager = this.ds.manager): Promise<{ delivered: boolean } | null> {
    const repo = em.getRepository(AuthCode);
    const now = this.clock.now();
    const last = await repo.findOne({ where: { userId: user.id, purpose, consumedAt: IsNull() }, order: { createdAt: 'DESC' } });
    if (last && now.getTime() - last.createdAt.getTime() < RESEND_COOLDOWN_MS) return null;
    await repo.update({ userId: user.id, purpose, consumedAt: IsNull() }, { consumedAt: now }); // older codes stop working
    const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
    await repo.insert({ userId: user.id, purpose, codeHash: this.hash(user.id, purpose, code), expiresAt: new Date(now.getTime() + CODE_TTL_MS), attempts: 0, consumedAt: null, createdAt: now });
    const copy = COPY[purpose];
    let delivered = false;
    try {
      delivered = await this.mailer.send({ to: user.email, subject: copy.subject, text: `Hello ${user.name},\n\n${copy.intro}:\n\n    ${code}\n\nThe code expires in 10 minutes. Never share it with anyone; ResolveDesk staff will never ask for it.\n` });
    } catch (e) {
      this.logger.error(`Could not send ${purpose} email: ${(e as Error).message}`);
    }
    if (!delivered) {
      if (this.cfg.production) this.logger.error(`${purpose} code for user ${user.id} was not emailed; check the SMTP settings`);
      // Development convenience only: never logged in production.
      else this.logger.warn(`[DEV ONLY] ${purpose} code for ${user.email}: ${code} (email not sent: SMTP disabled, demo address, or send failed)`);
    }
    return { delivered };
  }

  /**
   * Checks a code; when it matches, consumes it and runs onSuccess in the same
   * transaction. A wrong guess is committed (attempt counter) before the error is
   * thrown, so failed attempts are never rolled back.
   */
  async consume(userId: string, purpose: AuthCodePurpose, code: string, onSuccess: (em: EntityManager) => Promise<void>) {
    const failure = await this.ds.transaction(async (em) => {
      const repo = em.getRepository(AuthCode);
      const row = await repo.createQueryBuilder('c').setLock('pessimistic_write')
        .where('c.user_id = :userId AND c.purpose = :purpose AND c.consumed_at IS NULL', { userId, purpose })
        .orderBy('c.created_at', 'DESC').getOne();
      const now = this.clock.now();
      if (!row || row.expiresAt <= now) return new CodeError('CODE_EXPIRED', 'This code has expired or was replaced. Request a new code.');
      if (row.attempts >= MAX_CODE_ATTEMPTS) return new CodeError('TOO_MANY_ATTEMPTS', 'Too many wrong attempts. Request a new code.', HttpStatus.TOO_MANY_REQUESTS);
      const expected = Buffer.from(row.codeHash, 'hex');
      const actual = Buffer.from(this.hash(userId, purpose, String(code).trim()), 'hex');
      if (!timingSafeEqual(expected, actual)) {
        await repo.update({ id: row.id }, { attempts: row.attempts + 1 });
        const left = MAX_CODE_ATTEMPTS - row.attempts - 1;
        return left > 0
          ? new CodeError('INVALID_CODE', `Incorrect code. ${left} attempt${left === 1 ? '' : 's'} left.`)
          : new CodeError('TOO_MANY_ATTEMPTS', 'Too many wrong attempts. Request a new code.', HttpStatus.TOO_MANY_REQUESTS);
      }
      await repo.update({ id: row.id }, { consumedAt: now });
      await onSuccess(em);
      return null;
    });
    if (failure) throw failure;
  }
}
