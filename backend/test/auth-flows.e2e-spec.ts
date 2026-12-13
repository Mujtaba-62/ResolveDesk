import { GoogleIdentity, GoogleVerifier } from '../src/modules/auth/google-verifier';
import { buildFixture, createTestApp, Fixture, TestCtx, ticketBody } from './helpers';

jest.setTimeout(60000);

/** Stands in for Google's token check: the "credential" names a prepared identity. */
class FakeGoogle extends GoogleVerifier {
  ids: Record<string, GoogleIdentity> = {};
  async verify(credential: string) { return this.ids[credential] ?? null; }
}

let t: TestCtx; let f: Fixture; const google = new FakeGoogle();
const api = (p: string) => `/api/v1${p}`;
const PW = 'a-long-enough-password';

beforeAll(async () => { process.env.GOOGLE_CLIENT_ID = 'test-client.apps.googleusercontent.com'; t = await createTestApp({ google }); f = await buildFixture(t); });
afterAll(async () => { await t.app.close(); delete process.env.GOOGLE_CLIENT_ID; });

async function registerAndVerify(email: string, organizationSlug?: string) {
  const r = await t.http().post(api('/auth/register')).send({ email, name: 'Self Service', password: PW, organizationSlug }).expect(201);
  expect(r.body).toMatchObject({ verificationRequired: true, emailDelivered: true });
  const v = await t.http().post(api('/auth/verify-email')).send({ email, code: t.mail.lastCode(email) }).expect(200);
  return v.body.accessToken as string;
}
const authed = (tok: string) => ({
  get: (p: string) => t.http().get(api(p)).set('Authorization', `Bearer ${tok}`),
  post: (p: string, b: object = {}) => t.http().post(api(p)).set('Authorization', `Bearer ${tok}`).send(b),
});

describe('self-service sign-up and joining (requester access without an admin)', () => {
  it('lists only active organizations, with name and code only', async () => {
    const r = await t.http().get(api('/auth/organizations')).expect(200);
    expect(r.body).toEqual(expect.arrayContaining([{ name: 'Org A', slug: 'org-a' }, { name: 'Org B', slug: 'org-b' }]));
    for (const o of r.body) expect(Object.keys(o).sort()).toEqual(['name', 'slug']);
  });

  it('registers into an organization as REQUESTER and can submit a ticket right away', async () => {
    const tok = await registerAndVerify('joiner@x.test', 'org-a');
    const me = (await authed(tok).get('/auth/me').expect(200)).body;
    expect(me.memberships).toEqual([expect.objectContaining({ role: 'REQUESTER', organization: expect.objectContaining({ id: f.orgA }) })]);
    await authed(tok).post(`/organizations/${f.orgA}/tickets`, ticketBody()).expect(201);
    await authed(tok).get(`/organizations/${f.orgA}/audit-logs`).expect(403);
  });

  it('never lets people pick a role or join an unknown organization', async () => {
    await t.http().post(api('/auth/register')).send({ email: 'x1@x.test', name: 'X', password: PW, role: 'ORG_ADMIN' }).expect(400);
    const bad = await t.http().post(api('/auth/register')).send({ email: 'x2@x.test', name: 'X Two', password: PW, organizationSlug: 'nope' }).expect(400);
    expect(bad.body.code).toBe('ORG_NOT_FOUND');
    const [{ n }] = await t.ds.query(`SELECT COUNT(*)::int AS n FROM users WHERE email = 'x2@x.test'`);
    expect(n).toBe(0); // nothing half-created
  });

  it('joins later from the app; duplicates and admin-disabled memberships are refused', async () => {
    const tok = await registerAndVerify('later@x.test');
    expect((await authed(tok).get('/auth/me')).body.memberships).toEqual([]);
    const j = await authed(tok).post('/auth/join', { organizationSlug: 'org-b' }).expect(201);
    expect(j.body.role).toBe('REQUESTER');
    expect((await authed(tok).post('/auth/join', { organizationSlug: 'org-b' })).body.code).toBe('ALREADY_MEMBER');
    await t.ds.query(`UPDATE memberships SET active = false WHERE id = $1`, [j.body.membershipId]);
    await authed(tok).post('/auth/join', { organizationSlug: 'org-b' }).expect(403);
    const [m] = await t.ds.query(`SELECT active FROM memberships WHERE id = $1`, [j.body.membershipId]);
    expect(m.active).toBe(false); // self-join never re-enables a disabled membership
  });

  it('existing staff are not changed by joining', async () => {
    await t.login('agent1@a.test');
    const r = await t.as('agent1@a.test').post('/auth/join', { organizationSlug: 'org-a' }).expect(409);
    expect(r.body.code).toBe('ALREADY_MEMBER');
  });
});

describe('email verification codes', () => {
  it('limits wrong attempts, then requires a new code', async () => {
    const email = 'guess@x.test';
    await t.http().post(api('/auth/register')).send({ email, name: 'Guess', password: PW }).expect(201);
    const real = t.mail.lastCode(email)!;
    const wrong = real === '000000' ? '111111' : '000000';
    for (let i = 4; i >= 1; i--) {
      const r = await t.http().post(api('/auth/verify-email')).send({ email, code: wrong }).expect(400);
      expect(r.body.message).toContain(`${i} attempt`);
    }
    await t.http().post(api('/auth/verify-email')).send({ email, code: wrong }).expect(429);
    await t.http().post(api('/auth/verify-email')).send({ email, code: real }).expect(429); // locked even with the right code
  });

  it('enforces a resend cooldown, replaces old codes and expires codes after 10 minutes', async () => {
    const email = 'resend@x.test';
    await t.http().post(api('/auth/register')).send({ email, name: 'Resend', password: PW }).expect(201);
    const first = t.mail.lastCode(email);
    const before = t.mail.sent.length;
    await t.http().post(api('/auth/resend-verification')).send({ email }).expect(200);
    expect(t.mail.sent.length).toBe(before); // cooldown: nothing new sent
    t.clock.advance(61_000);
    await t.http().post(api('/auth/resend-verification')).send({ email }).expect(200);
    const second = t.mail.lastCode(email);
    expect(t.mail.sent.length).toBe(before + 1);
    if (first !== second) await t.http().post(api('/auth/verify-email')).send({ email, code: first }).expect(400);
    t.clock.advance(11 * 60_000);
    const r = await t.http().post(api('/auth/verify-email')).send({ email, code: second }).expect(400);
    expect(r.body.code).toBe('CODE_EXPIRED');
  });

  it('does not reveal whether an email is registered', async () => {
    const a = await t.http().post(api('/auth/resend-verification')).send({ email: 'nobody@x.test' }).expect(200);
    const b = await t.http().post(api('/auth/password/forgot')).send({ email: 'nobody@x.test' }).expect(200);
    expect(a.body).toEqual({ ok: true, emailDelivered: true });
    expect(b.body).toEqual({ ok: true, emailDelivered: true });
  });

  it('stores only a hash of the code', async () => {
    const rows = await t.ds.query(`SELECT code_hash FROM auth_codes`);
    for (const r of rows) expect(r.code_hash).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe('password reset by code', () => {
  it('resets the password, signs out other sessions and rejects the old password', async () => {
    const email = 'req2@a.test';
    const old = await t.http().post(api('/auth/login')).send({ email, password: 'Test-Password-123' }).expect(200);
    const cookie = old.headers['set-cookie'][0].split(';')[0];
    await t.http().post(api('/auth/password/forgot')).send({ email }).expect(200);
    const code = t.mail.lastCode(email);
    expect(code).toMatch(/^\d{6}$/);
    await t.http().post(api('/auth/password/reset')).send({ email, code, password: 'short' }).expect(400);
    await t.http().post(api('/auth/password/reset')).send({ email, code, password: 'Brand-New-Password-1' }).expect(200);
    await t.http().post(api('/auth/password/reset')).send({ email, code, password: 'Another-Password-22' }).expect(400); // single use
    await t.http().post(api('/auth/refresh')).set('Cookie', cookie).expect(401);
    await t.http().post(api('/auth/login')).send({ email, password: 'Test-Password-123' }).expect(401);
    await t.http().post(api('/auth/login')).send({ email, password: 'Brand-New-Password-1' }).expect(200);
  });
});

describe('Google sign-in', () => {
  it('publishes the client id (no secrets) for the sign-in page', async () => {
    const r = await t.http().get(api('/auth/config')).expect(200);
    expect(r.body).toEqual({ googleClientId: 'test-client.apps.googleusercontent.com', emailVerification: true });
  });

  it('creates a verified account, joins the chosen organization as requester and sets the session cookie', async () => {
    await t.http().post(api('/auth/google')).send({ credential: 'unknown-credential-aaaaaaaa' }).expect(401);
    expect((await t.http().post(api('/auth/google')).send({ credential: 'short' }).expect(400)).body.code).toBe('VALIDATION_FAILED');
    google.ids['tokNew-credential-aaaaaaaa'] = { sub: 'g-1', email: 'gnew@x.test', emailVerified: true, name: 'Google New' };
    const good = await t.http().post(api('/auth/google')).send({ credential: 'tokNew-credential-aaaaaaaa', organizationSlug: 'org-a' }).expect(200);
    expect(good.headers['set-cookie'][0]).toMatch(/rd_refresh=.*HttpOnly/i);
    const me = (await authed(good.body.accessToken).get('/auth/me')).body;
    expect(me.memberships).toEqual([expect.objectContaining({ role: 'REQUESTER' })]);
  });

  it('links to an existing account by verified email and refuses unverified or mismatched identities', async () => {
    google.ids['link-credential-aaaaaaaaaa'] = { sub: 'g-2', email: 'req@a.test', emailVerified: true, name: 'Req' };
    const r = await t.http().post(api('/auth/google')).send({ credential: 'link-credential-aaaaaaaaaa' }).expect(200);
    expect(r.body.user.email).toBe('req@a.test');
    google.ids['unverified-credential-aaaa'] = { sub: 'g-3', email: 'u@x.test', emailVerified: false, name: 'U' };
    expect((await t.http().post(api('/auth/google')).send({ credential: 'unverified-credential-aaaa' }).expect(401)).body.code).toBe('GOOGLE_EMAIL_UNVERIFIED');
    google.ids['other-sub-credential-aaaa'] = { sub: 'g-OTHER', email: 'req@a.test', emailVerified: true, name: 'Req' };
    expect((await t.http().post(api('/auth/google')).send({ credential: 'other-sub-credential-aaaa' }).expect(401)).body.code).toBe('GOOGLE_MISMATCH');
  });

  it('disabled accounts cannot sign in with Google', async () => {
    google.ids['disabled-credential-aaaaa'] = { sub: 'g-4', email: 'agent2@a.test', emailVerified: true, name: 'A2' };
    await t.ds.query(`UPDATE users SET is_active = false WHERE email = 'agent2@a.test'`);
    await t.http().post(api('/auth/google')).send({ credential: 'disabled-credential-aaaaa' }).expect(401);
    await t.ds.query(`UPDATE users SET is_active = true WHERE email = 'agent2@a.test'`);
  });
});

describe('platform organization management', () => {
  it('only platform admins edit organizations; slug must be unique', async () => {
    await t.login('admin@a.test');
    await t.as('admin@a.test').patch(`/platform/organizations/${f.orgA}`, { name: 'Hacked' }).expect(403);
    await t.as('platform@t.test').patch(`/platform/organizations/${f.orgA}`, { slug: 'org-b' }).expect(409);
    await t.as('platform@t.test').patch(`/platform/organizations/${f.orgA}`, { slug: 'Bad Slug' }).expect(400);
    const r = await t.as('platform@t.test').patch(`/platform/organizations/${f.orgA}`, { name: 'Org A Renamed' }).expect(200);
    expect(r.body).toMatchObject({ id: f.orgA, name: 'Org A Renamed', slug: 'org-a', isActive: true });
    expect(Object.keys(r.body)).not.toContain('tickets');
  });

  it('deactivation blocks members and sign-up but keeps all data; reactivation restores access', async () => {
    const [{ n: before }] = await t.ds.query(`SELECT COUNT(*)::int AS n FROM tickets WHERE organization_id = $1`, [f.orgB]);
    await t.login('req@b.test');
    await t.as('platform@t.test').patch(`/platform/organizations/${f.orgB}`, { isActive: false }).expect(200);
    await t.as('req@b.test').get(`/organizations/${f.orgB}/tickets`).expect(404);
    expect((await t.as('req@b.test').get('/auth/me')).body.memberships).toEqual([]);
    expect((await t.http().get(api('/auth/organizations'))).body.map((o: { slug: string }) => o.slug)).not.toContain('org-b');
    await t.http().post(api('/auth/register')).send({ email: 'tob@x.test', name: 'To B', password: PW, organizationSlug: 'org-b' }).expect(400);
    const [{ n: after }] = await t.ds.query(`SELECT COUNT(*)::int AS n FROM tickets WHERE organization_id = $1`, [f.orgB]);
    expect(after).toBe(before);
    await t.as('platform@t.test').patch(`/platform/organizations/${f.orgB}`, { isActive: true }).expect(200);
    await t.as('req@b.test').get(`/organizations/${f.orgB}/tickets`).expect(200);
    const audit = await t.ds.query(`SELECT action FROM audit_logs WHERE entity_id = $1 AND action LIKE 'organization.%' ORDER BY created_at`, [f.orgB]);
    expect(audit.map((a: { action: string }) => a.action)).toEqual(expect.arrayContaining(['organization.deactivate', 'organization.reactivate']));
  });

  it('there is no endpoint to hard-delete an organization', async () => {
    await t.as('platform@t.test').del(`/platform/organizations/${f.orgB}`).expect(404);
    await t.as('platform@t.test').del(`/organizations/${f.orgB}`).expect(404);
  });
});

describe('browser-facing responses (no raw JSON pages)', () => {
  it('serves a branded landing page at the API root', async () => {
    const r = await t.http().get('/').set('Accept', 'text/html').expect(200);
    expect(r.headers['content-type']).toMatch(/text\/html/);
    expect(r.text).toContain('ResolveDesk API');
  });

  it('shows a friendly HTML error page to browsers and JSON to the app, without internals', async () => {
    const html = await t.http().get(api('/organizations')).set('Accept', 'text/html,application/xhtml+xml').expect(401);
    expect(html.headers['content-type']).toMatch(/text\/html/);
    expect(html.text).toContain('Sign in required');
    expect(html.text).not.toMatch(/statusCode|stack|Error:/);
    const nf = await t.http().get('/random-page').set('Accept', 'text/html').expect(404);
    expect(nf.text).toContain('Page not found');
    const json = await t.http().get(api('/organizations')).expect(401);
    expect(json.body).toMatchObject({ statusCode: 401, code: expect.any(String), requestId: expect.any(String) });
  });
});

describe('request body errors (D4)', () => {
  it('returns 413 for an oversized body and 400 for malformed JSON, never 500', async () => {
    const big = await t.http().post(api('/auth/login')).set('Content-Type', 'application/json')
      .send(JSON.stringify({ email: 'x@y.z', password: 'a'.repeat(200_000) }));
    expect(big.status).toBe(413);
    expect(big.body).toMatchObject({ code: 'PAYLOAD_TOO_LARGE' });
    const bad = await t.http().post(api('/auth/login')).set('Content-Type', 'application/json').send('{"email":');
    expect(bad.status).toBe(400);
    expect(JSON.stringify(bad.body)).not.toMatch(/stack|SyntaxError/);
  });
});
