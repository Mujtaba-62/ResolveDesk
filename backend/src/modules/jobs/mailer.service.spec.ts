import { loadConfig } from '../../config/configuration';
import { smtpTransportOptions } from './mailer.service';

describe('SMTP configuration', () => {
  it('keeps the unauthenticated Mailpit default', () => {
    const o = smtpTransportOptions(loadConfig({}).smtp);
    expect(o).toEqual({ host: 'localhost', port: 1025, secure: false, ignoreTLS: true });
  });

  it('authenticates with STARTTLS required on port 587 (e.g. Gmail app password)', () => {
    const smtp = loadConfig({ SMTP_HOST: 'smtp.gmail.com', SMTP_PORT: '587', SMTP_USER: 'me@example.test', SMTP_PASSWORD: 'app-password' }).smtp;
    expect(smtp.secure).toBe(false);
    expect(smtpTransportOptions(smtp)).toEqual({ host: 'smtp.gmail.com', port: 587, secure: false, auth: { user: 'me@example.test', pass: 'app-password' }, requireTLS: true });
  });

  it('uses implicit TLS on port 465 by default and honours SMTP_SECURE', () => {
    expect(smtpTransportOptions(loadConfig({ SMTP_PORT: '465', SMTP_USER: 'u', SMTP_PASSWORD: 'p' }).smtp)).toMatchObject({ secure: true, requireTLS: false });
    expect(loadConfig({ SMTP_PORT: '2525', SMTP_SECURE: 'true' }).smtp.secure).toBe(true);
  });

  it('does not authenticate with only half of the credentials', () => {
    expect(smtpTransportOptions(loadConfig({ SMTP_USER: 'u' }).smtp)).not.toHaveProperty('auth');
  });
});

describe('SmtpMailer recipient filtering', () => {
  const { SmtpMailer, isUndeliverable } = jest.requireActual('./mailer.service');
  it('recognises reserved demo domains', () => {
    expect(isUndeliverable('student@uni-a.test')).toBe(true);
    expect(isUndeliverable('x@sub.example')).toBe(true);
    expect(isUndeliverable('person@gmail.com')).toBe(false);
  });
  it('skips demo addresses only when authenticated against a real relay', async () => {
    const real = new SmtpMailer(loadConfig({ SMTP_HOST: 'smtp.gmail.com', SMTP_PORT: '587', SMTP_USER: 'u@x.com', SMTP_PASSWORD: 'p' }));
    const sendMail = jest.fn().mockResolvedValue({});
    (real as any).transport = { sendMail };
    await real.send({ to: 'student@uni-a.test', subject: 's', text: 't' });
    expect(sendMail).not.toHaveBeenCalled();
    await real.send({ to: 'someone@gmail.com', subject: 's', text: 't' });
    expect(sendMail).toHaveBeenCalledTimes(1);

    const mailpit = new SmtpMailer(loadConfig({}));
    const local = jest.fn().mockResolvedValue({});
    (mailpit as any).transport = { sendMail: local };
    await mailpit.send({ to: 'student@uni-a.test', subject: 's', text: 't' });
    expect(local).toHaveBeenCalledTimes(1);
  });
});
