import { loadConfig } from './configuration';

const PROD_SECRET = 'x'.repeat(40);

describe('loadConfig', () => {
  it('enables Swagger in development and disables it in production unless SWAGGER=true', () => {
    expect(loadConfig({}).swagger).toBe(true);
    expect(loadConfig({ NODE_ENV: 'production', JWT_ACCESS_SECRET: PROD_SECRET }).swagger).toBe(false);
    expect(loadConfig({ NODE_ENV: 'production', JWT_ACCESS_SECRET: PROD_SECRET, SWAGGER: 'true' }).swagger).toBe(true);
    expect(loadConfig({ SWAGGER: 'false' }).swagger).toBe(false);
  });

  it('refuses a short JWT secret in production and makes cookies secure there', () => {
    expect(() => loadConfig({ NODE_ENV: 'production', JWT_ACCESS_SECRET: 'short' })).toThrow(/32 characters/);
    const prod = loadConfig({ NODE_ENV: 'production', JWT_ACCESS_SECRET: PROD_SECRET });
    expect(prod.cookieSecure).toBe(true);
    expect(prod.production).toBe(true);
  });

  it('hides Google sign-in unless GOOGLE_CLIENT_ID is set', () => {
    expect(loadConfig({}).googleClientId).toBeNull();
    expect(loadConfig({ GOOGLE_CLIENT_ID: '  ' }).googleClientId).toBeNull();
    expect(loadConfig({ GOOGLE_CLIENT_ID: 'abc.apps.googleusercontent.com' }).googleClientId).toBe('abc.apps.googleusercontent.com');
  });

  it('uses implicit TLS only for port 465 unless SMTP_SECURE overrides it', () => {
    expect(loadConfig({ SMTP_PORT: '465' }).smtp.secure).toBe(true);
    expect(loadConfig({ SMTP_PORT: '587' }).smtp.secure).toBe(false);
    expect(loadConfig({ SMTP_PORT: '587', SMTP_SECURE: 'true' }).smtp.secure).toBe(true);
  });
});
