import { Inject, Injectable, Logger } from '@nestjs/common';
import * as nodemailer from 'nodemailer';
import { APP_CONFIG, AppConfig } from '../../config/configuration';

export interface MailMessage { to: string; subject: string; text: string }

/** RFC 2606 / 6761 reserved TLDs: these addresses can never receive mail. */
const RESERVED_TLD = /\.(test|example|invalid|localhost)$/i;
export const isUndeliverable = (to: string) => RESERVED_TLD.test(to.trim().split('@').pop() ?? '');

/**
 * Nodemailer transport options. Without credentials this is a plain local relay
 * (Mailpit on 1025). With SMTP_USER/SMTP_PASSWORD it authenticates, and TLS is
 * mandatory: implicit TLS when secure (465), otherwise STARTTLS is required (587),
 * so credentials are never sent in clear text.
 */
export function smtpTransportOptions(smtp: AppConfig['smtp']) {
  const auth = smtp.user && smtp.password ? { user: smtp.user, pass: smtp.password } : undefined;
  return {
    host: smtp.host,
    port: smtp.port,
    secure: smtp.secure,
    ...(auth ? { auth, requireTLS: !smtp.secure } : { ignoreTLS: !smtp.secure && smtp.port === 1025 }),
  };
}

/** Email adapter (SMTP via Nodemailer; Mailpit locally). Replaceable in tests. */
/** send() resolves true when the message was handed to the mail server, false when skipped. */
export abstract class Mailer { abstract send(m: MailMessage): Promise<boolean> }

@Injectable()
export class SmtpMailer extends Mailer {
  private readonly logger = new Logger('Mailer');
  private readonly transport: nodemailer.Transporter;
  constructor(@Inject(APP_CONFIG) private readonly cfg: AppConfig) {
    super();
    this.transport = nodemailer.createTransport(smtpTransportOptions(cfg.smtp));
    if ((cfg.smtp.user && !cfg.smtp.password) || (!cfg.smtp.user && cfg.smtp.password)) {
      this.logger.warn('Set both SMTP_USER and SMTP_PASSWORD to authenticate; sending without authentication');
    }
  }
  async send(m: MailMessage) {
    if (!this.cfg.smtp.enabled) { this.logger.debug(`SMTP disabled; skipped mail to ${m.to}`); return false; }
    // With a real authenticated relay (e.g. Gmail), never send to the fictional demo
    // addresses (*.test): it would only produce bounces. Mailpit still receives everything.
    if (this.cfg.smtp.user && this.cfg.smtp.password && isUndeliverable(m.to)) {
      this.logger.debug(`Skipped mail to reserved demo address ${m.to}`);
      return false;
    }
    await this.transport.sendMail({ from: this.cfg.smtp.from, to: m.to, subject: m.subject, text: m.text });
    return true;
  }
}
