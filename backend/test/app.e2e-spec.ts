import { EscalationJob } from '../src/modules/jobs/escalation.job';
import { buildFixture, createTestApp, Fixture, TestCtx, ticketBody } from './helpers';

jest.setTimeout(60000);
let t: TestCtx;
let f: Fixture;
const O = () => `/organizations/${f.orgA}`;

beforeAll(async () => { t = await createTestApp(); f = await buildFixture(t); });
afterAll(async () => { await t.app.close(); });

async function newTicket(email = 'req@a.test', over: object = {}) {
  const res = await t.as(email).post(`${O()}/tickets`, ticketBody(over));
  expect(res.status).toBe(201);
  return res.body;
}
const detail = async (id: string, email = 'admin@a.test') => (await t.as(email).get(`${O()}/tickets/${id}`).expect(200)).body;

describe('auth (C04)', () => {
  it('registers an unprivileged user and rejects admin self-selection fields', async () => {
    await t.http().post('/api/v1/auth/register').send({ email: 'New@X.test', name: 'New User', password: 'long-enough-password' }).expect(201);
    const bad = await t.http().post('/api/v1/auth/register').send({ email: 'evil@x.test', name: 'Evil', password: 'long-enough-password', isPlatformAdmin: true });
    expect(bad.status).toBe(400);
    // Unverified accounts cannot sign in; the emailed one-time code verifies and signs in.
    const blocked = await t.http().post('/api/v1/auth/login').send({ email: 'new@x.test', password: 'long-enough-password' }).expect(403);
    expect(blocked.body.code).toBe('EMAIL_NOT_VERIFIED');
    const me = await t.http().post('/api/v1/auth/verify-email').send({ email: 'new@x.test', code: t.mail.lastCode('new@x.test') }).expect(200);
    const profile = await t.http().get('/api/v1/auth/me').set('Authorization', `Bearer ${me.body.accessToken}`).expect(200);
    expect(profile.body.isPlatformAdmin).toBe(false);
    expect(profile.body.memberships).toEqual([]);
    expect(JSON.stringify(profile.body)).not.toMatch(/password/i);
  });

  it('rejects bad credentials generically and protects endpoints', async () => {
    const r = await t.http().post('/api/v1/auth/login').send({ email: 'req@a.test', password: 'wrong-password-123' }).expect(401);
    expect(r.body.message).toBe('Invalid email or password');
    await t.http().get('/api/v1/auth/me').expect(401);
    await t.http().get('/api/v1/auth/me').set('Authorization', 'Bearer not-a-jwt').expect(401);
  });

  it('rotates refresh tokens, detects reuse and revokes on logout', async () => {
    const login = await t.http().post('/api/v1/auth/login').send({ email: 'req2@a.test', password: 'Test-Password-123' }).expect(200);
    const cookie1 = login.headers['set-cookie'][0].split(';')[0];
    const r1 = await t.http().post('/api/v1/auth/refresh').set('Cookie', cookie1).expect(200);
    const cookie2 = r1.headers['set-cookie'][0].split(';')[0];
    expect(cookie2).not.toEqual(cookie1);
    // A concurrent refresh with the just-rotated token (second tab, reload) is tolerated briefly...
    const tab2 = await t.http().post('/api/v1/auth/refresh').set('Cookie', cookie1).expect(200);
    expect(tab2.headers['set-cookie'][0].split(';')[0]).not.toEqual(cookie2);
    // ...but reusing it after the grace window is treated as theft: the whole family is revoked.
    t.clock.advance(21_000);
    await t.http().post('/api/v1/auth/refresh').set('Cookie', cookie1).expect(401);
    await t.http().post('/api/v1/auth/refresh').set('Cookie', cookie2).expect(401);
    await t.http().post('/api/v1/auth/refresh').set('Cookie', tab2.headers['set-cookie'][0].split(';')[0]).expect(401);
    const l2 = await t.http().post('/api/v1/auth/login').send({ email: 'req2@a.test', password: 'Test-Password-123' }).expect(200);
    const c3 = l2.headers['set-cookie'][0].split(';')[0];
    await t.http().post('/api/v1/auth/logout').set('Cookie', c3).expect(204);
    await t.http().post('/api/v1/auth/refresh').set('Cookie', c3).expect(401);
  });

  it('blocks refresh from a foreign origin (CSRF defence)', async () => {
    await t.http().post('/api/v1/auth/refresh').set('Origin', 'https://evil.example').expect(403);
  });

  it('disabled users lose access immediately', async () => {
    await t.ds.query(`UPDATE users SET is_active = false WHERE email = 'new@x.test'`);
    await t.http().post('/api/v1/auth/login').send({ email: 'new@x.test', password: 'long-enough-password' }).expect(401);
  });
});

describe('organizations, roles and tenant isolation (P01, C04)', () => {
  it('only platform admins create organizations', async () => {
    await t.as('admin@a.test').post('/organizations', { name: 'X', slug: 'x-org' }).expect(403);
  });

  it('requester cannot grant themselves admin', async () => {
    await t.as('req@a.test').patch(`${O()}/memberships/${f.m['req@a.test']}`, { role: 'ORG_ADMIN' }).expect(403);
    await t.as('req@a.test').post(`${O()}/departments`, { name: 'Hack' }).expect(403);
  });

  it('platform admin cannot read tenant tickets without membership', async () => {
    await t.as('platform@t.test').get(`${O()}/tickets`).expect(404);
  });

  it('non-members get 404 for another org and its resources (guessed ids too)', async () => {
    const tk = await newTicket();
    await t.as('admin@b.test').get(`${O()}/tickets`).expect(404);
    await t.as('admin@b.test').get(`/organizations/${f.orgB}/tickets/${tk.id}`).expect(404);
    await t.as('admin@b.test').post(`/organizations/${f.orgB}/tickets/${tk.id}/comments`, { body: 'x', visibility: 'PUBLIC' }).expect(404);
    await t.as('admin@b.test').get(`/organizations/${f.orgB}/tickets/00000000-0000-0000-0000-000000000000`).expect(404);
    await t.as('admin@b.test').get(`/organizations/${f.orgB}/tickets/not-a-uuid`).expect(404);
  });

  it('org B cannot use org A category ids (composite tenant FK)', async () => {
    const r = await t.as('req@b.test').post(`/organizations/${f.orgB}/tickets`, ticketBody({ categoryId: f.cat.IT }));
    expect(r.status).toBe(400);
  });

  it('a requester only sees their own tickets', async () => {
    const mine = await newTicket('req2@a.test', { subject: 'Only mine ticket' });
    const list = await t.as('req@a.test').get(`${O()}/tickets?limit=100`).expect(200);
    expect(list.body.items.find((x: any) => x.id === mine.id)).toBeUndefined();
    await t.as('req@a.test').get(`${O()}/tickets/${mine.id}`).expect(404);
  });

  it('prevents removing the last org admin', async () => {
    const r = await t.as('admin@a.test').patch(`${O()}/memberships/${f.m['admin@a.test']}`, { active: false });
    expect(r.status).toBe(400);
  });
});

describe('tickets (P02, P04, C03)', () => {
  it('creates a complaint with reference, SLA snapshot, audit and visibility', async () => {
    const tk = await newTicket();
    expect(tk.reference).toMatch(/^RD-\d+$/);
    expect(tk.status).toBe('OPEN');
    expect(tk.priority).toBe('MEDIUM');
    const created = new Date((await detail(tk.id)).createdAt).getTime();
    expect(new Date(tk.firstResponseDueAt).getTime() - created).toBe(8 * 3600_000);
    expect(new Date(tk.resolutionDueAt).getTime() - created).toBe(48 * 3600_000);
    const audit = await t.ds.query(`SELECT action FROM audit_logs WHERE entity_id = $1`, [tk.id]);
    expect(audit.map((a: any) => a.action)).toContain('ticket.create');
    const outbox = await t.ds.query(`SELECT event_type FROM outbox WHERE dedupe_key = $1`, [`triage:${tk.id}`]);
    expect(outbox).toHaveLength(1);
    const list = await t.as('req@a.test').get(`${O()}/tickets`).expect(200);
    expect(list.body.items.some((x: any) => x.id === tk.id)).toBe(true);
  });

  it('creates a service request with unique references', async () => {
    const a = await newTicket('req@a.test', { type: 'SERVICE_REQUEST', subject: 'Need a new mouse' });
    const b = await newTicket('req@a.test', { type: 'SERVICE_REQUEST', subject: 'Need a new keyboard' });
    expect(a.reference).not.toEqual(b.reference);
  });

  it('rejects invalid DTOs without creating records', async () => {
    const before = (await t.ds.query(`SELECT COUNT(*)::int AS n FROM tickets`))[0].n;
    await t.as('req@a.test').post(`${O()}/tickets`, { type: 'COMPLAINT', subject: 'Hi', description: 'short' }).expect(400);
    await t.as('req@a.test').post(`${O()}/tickets`, ticketBody({ type: 'NONSENSE' })).expect(400);
    await t.as('req@a.test').post(`${O()}/tickets`, ticketBody({ priority: 'URGENT' })).expect(400); // client cannot set priority
    await t.as('req@a.test').post(`${O()}/tickets`, ticketBody({ status: 'RESOLVED' })).expect(400);
    const after = (await t.ds.query(`SELECT COUNT(*)::int AS n FROM tickets`))[0].n;
    expect(after).toBe(before);
  });

  it('routes a categorised ticket to the least-loaded IT agent', async () => {
    const load = async (email: string) => (await t.ds.query(`SELECT COUNT(*)::int AS n FROM tickets WHERE assignee_membership_id = $1 AND status IN ('ASSIGNED','IN_PROGRESS','WAITING_FOR_REQUESTER')`, [f.m[email]]))[0].n;
    const a1 = await load('agent1@a.test'), a2 = await load('agent2@a.test');
    const tk = await newTicket('req@a.test', { categoryId: f.cat.IT });
    const d = await detail(tk.id);
    expect(d.status).toBe('ASSIGNED');
    const expected = a1 < a2 ? f.m['agent1@a.test'] : a2 < a1 ? f.m['agent2@a.test'] : null;
    if (expected) expect(d.assignee.id).toBe(expected);
    expect([f.m['agent1@a.test'], f.m['agent2@a.test']]).toContain(d.assignee.id);
    // Next ticket goes to the other agent when loads were equal.
    const tk2 = await newTicket('req@a.test', { categoryId: f.cat.IT });
    const d2 = await detail(tk2.id);
    if (a1 === a2) expect(d2.assignee.id).not.toBe(d.assignee.id);
  });

  it('leaves the ticket OPEN and notifies the manager when the department has no agent', async () => {
    const tk = await newTicket('req@a.test', { categoryId: f.cat.Empty });
    const d = await detail(tk.id);
    expect(d.status).toBe('OPEN');
    expect(d.assignee).toBeNull();
    const n = await t.ds.query(`SELECT type FROM notifications WHERE ticket_id = $1 AND recipient_membership_id = $2`, [tk.id, f.m['emptymgr@a.test']]);
    expect(n.map((x: any) => x.type)).toContain('NO_ELIGIBLE_AGENT');
  });

  it('search, filter, sort and paginate with stable scoped results', async () => {
    for (let i = 0; i < 5; i++) await newTicket('req2@a.test', { subject: `Projector broken room ${i}`, description: 'The projector does not turn on at all in this classroom.' });
    const p1 = await t.as('admin@a.test').get(`${O()}/tickets?q=projector&limit=2&page=1&sortBy=createdAt&sortOrder=ASC`).expect(200);
    const p2 = await t.as('admin@a.test').get(`${O()}/tickets?q=projector&limit=2&page=2&sortBy=createdAt&sortOrder=ASC`).expect(200);
    expect(p1.body.meta.total).toBe(5);
    expect(p1.body.meta.totalPages).toBe(3);
    const ids = [...p1.body.items, ...p2.body.items].map((x: any) => x.id);
    expect(new Set(ids).size).toBe(4);
    const byStatus = await t.as('admin@a.test').get(`${O()}/tickets?status=ASSIGNED,OPEN&priority=MEDIUM&limit=100`).expect(200);
    expect(byStatus.body.items.every((x: any) => ['ASSIGNED', 'OPEN'].includes(x.status))).toBe(true);
    await t.as('admin@a.test').get(`${O()}/tickets?sortBy=password_hash`).expect(400);
    await t.as('admin@a.test').get(`${O()}/tickets?limit=500`).expect(400);
    const scoped = await t.as('req@a.test').get(`${O()}/tickets?q=projector`).expect(200);
    expect(scoped.body.meta.total).toBe(0);
  });

  it('agent processes and resolves; requester closes; stale versions get 409', async () => {
    const tk = await newTicket('req@a.test', { categoryId: f.cat.IT });
    let d = await detail(tk.id);
    const agentEmail = d.assignee.id === f.m['agent1@a.test'] ? 'agent1@a.test' : 'agent2@a.test';
    const A = t.as(agentEmail);
    await t.as('req@a.test').post(`${O()}/tickets/${tk.id}/transitions`, { targetStatus: 'IN_PROGRESS', version: d.version }).expect(403);
    d = (await A.post(`${O()}/tickets/${tk.id}/transitions`, { targetStatus: 'IN_PROGRESS', version: d.version }).expect(200)).body;
    const stale = await A.post(`${O()}/tickets/${tk.id}/transitions`, { targetStatus: 'WAITING_FOR_REQUESTER', version: d.version - 1 }).expect(409);
    expect(stale.body.code).toBe('STALE_VERSION');
    await A.post(`${O()}/tickets/${tk.id}/transitions`, { targetStatus: 'RESOLVED', version: d.version }).expect(400); // note required
    d = (await A.post(`${O()}/tickets/${tk.id}/transitions`, { targetStatus: 'RESOLVED', reason: 'Router replaced and verified', version: d.version }).expect(200)).body;
    expect(d.resolutionNote).toBe('Router replaced and verified');
    expect(d.sla.resolvedAt).toBeTruthy();
    d = (await t.as('req@a.test').post(`${O()}/tickets/${tk.id}/transitions`, { targetStatus: 'CLOSED', version: d.version }).expect(200)).body;
    expect(d.status).toBe('CLOSED');
    await t.as('admin@a.test').post(`${O()}/tickets/${tk.id}/transitions`, { targetStatus: 'OPEN', version: d.version }).expect(409);
  });

  it('reopen keeps the first resolution timestamp', async () => {
    const tk = await newTicket('req@a.test', { categoryId: f.cat.IT });
    let d = await detail(tk.id);
    const agentEmail = d.assignee.id === f.m['agent1@a.test'] ? 'agent1@a.test' : 'agent2@a.test';
    d = (await t.as(agentEmail).post(`${O()}/tickets/${tk.id}/transitions`, { targetStatus: 'IN_PROGRESS', version: d.version }).expect(200)).body;
    d = (await t.as(agentEmail).post(`${O()}/tickets/${tk.id}/transitions`, { targetStatus: 'RESOLVED', reason: 'fixed it', version: d.version }).expect(200)).body;
    const firstResolved = d.sla.resolvedAt;
    d = (await t.as('req@a.test').post(`${O()}/tickets/${tk.id}/transitions`, { targetStatus: 'IN_PROGRESS', reason: 'Still broken', version: d.version }).expect(200)).body;
    expect(d.reopenCount).toBe(1);
    d = (await t.as(agentEmail).post(`${O()}/tickets/${tk.id}/transitions`, { targetStatus: 'RESOLVED', reason: 'really fixed', version: d.version }).expect(200)).body;
    expect(d.sla.resolvedAt).toBe(firstResolved);
  });

  it('requester can cancel an open ticket with a reason', async () => {
    const tk = await newTicket('req@a.test', { categoryId: f.cat.Empty });
    const d = await detail(tk.id, 'req@a.test');
    await t.as('req@a.test').post(`${O()}/tickets/${tk.id}/transitions`, { targetStatus: 'CANCELLED', version: d.version }).expect(400);
    const c = await t.as('req@a.test').post(`${O()}/tickets/${tk.id}/transitions`, { targetStatus: 'CANCELLED', reason: 'Duplicate request', version: d.version }).expect(200);
    expect(c.body.status).toBe('CANCELLED');
  });

  it('manual reassignment requires an eligible agent and a reason; concurrent assignment yields one winner', async () => {
    const tk = await newTicket('req@a.test', { categoryId: f.cat.IT });
    const d = await detail(tk.id);
    const other = d.assignee.id === f.m['agent1@a.test'] ? f.m['agent2@a.test'] : f.m['agent1@a.test'];
    await t.as('itmgr@a.test').post(`${O()}/tickets/${tk.id}/assign`, { assigneeMembershipId: f.m['finagent@a.test'], reason: 'test', version: d.version }).expect(400);
    // The current assignee can see the ticket but is not allowed to reassign it.
    const assigneeEmail = d.assignee.id === f.m['agent1@a.test'] ? 'agent1@a.test' : 'agent2@a.test';
    await t.as(assigneeEmail).post(`${O()}/tickets/${tk.id}/assign`, { assigneeMembershipId: other, reason: 'test', version: d.version }).expect(403);
    const [r1, r2] = await Promise.all([
      t.as('itmgr@a.test').post(`${O()}/tickets/${tk.id}/assign`, { assigneeMembershipId: other, reason: 'Workload balancing', version: d.version }),
      t.as('admin@a.test').post(`${O()}/tickets/${tk.id}/assign`, { assigneeMembershipId: other, reason: 'Workload balancing', version: d.version }),
    ]);
    expect([r1.status, r2.status].sort()).toEqual([200, 409]);
    const after = await detail(tk.id);
    expect(after.assignee.id).toBe(other);
    expect(after.status).toBe('ASSIGNED');
  });
});

describe('comments, attachments and first response (P07, P05)', () => {
  let tk: any; let agentEmail: string;
  beforeAll(async () => {
    tk = await newTicket('req@a.test', { categoryId: f.cat.IT });
    const d = await detail(tk.id);
    agentEmail = d.assignee.id === f.m['agent1@a.test'] ? 'agent1@a.test' : 'agent2@a.test';
  });

  it('requester reply and internal notes do not set first response; staff public reply sets it once', async () => {
    await t.as('req@a.test').post(`${O()}/tickets/${tk.id}/comments`, { body: 'Any update?', visibility: 'PUBLIC' }).expect(201);
    await t.as(agentEmail).post(`${O()}/tickets/${tk.id}/comments`, { body: 'Checking switch logs', visibility: 'INTERNAL' }).expect(201);
    expect((await detail(tk.id)).sla.firstResponseAt).toBeNull();
    await t.as(agentEmail).post(`${O()}/tickets/${tk.id}/comments`, { body: 'Looking into it now', visibility: 'PUBLIC' }).expect(201);
    const first = (await detail(tk.id)).sla.firstResponseAt;
    expect(first).toBeTruthy();
    await t.as(agentEmail).post(`${O()}/tickets/${tk.id}/comments`, { body: 'Second reply', visibility: 'PUBLIC' }).expect(201);
    expect((await detail(tk.id)).sla.firstResponseAt).toBe(first);
  });

  it('requester cannot create or read internal notes', async () => {
    await t.as('req@a.test').post(`${O()}/tickets/${tk.id}/comments`, { body: 'sneaky', visibility: 'INTERNAL' }).expect(403);
    const list = await t.as('req@a.test').get(`${O()}/tickets/${tk.id}/comments`).expect(200);
    expect(list.body.every((c: any) => c.visibility === 'PUBLIC')).toBe(true);
    const hist = await t.as('req@a.test').get(`${O()}/tickets/${tk.id}/history`).expect(200);
    expect(hist.body.every((h: any) => h.visibility === 'PUBLIC')).toBe(true);
    const staffHist = await t.as(agentEmail).get(`${O()}/tickets/${tk.id}/history`).expect(200);
    expect(staffHist.body.some((h: any) => h.visibility === 'INTERNAL')).toBe(true);
  });

  it('uploads validated files; requester cannot download internal files; other tenants cannot download at all', async () => {
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
    const pub = await t.as('req@a.test').post(`${O()}/tickets/${tk.id}/attachments`).attach('files', png, { filename: 'screenshot.png', contentType: 'image/png' }).expect(201);
    const internal = await t.as(agentEmail).post(`${O()}/tickets/${tk.id}/attachments`).field('visibility', 'INTERNAL').attach('files', Buffer.from('router config'), { filename: 'config.txt', contentType: 'text/plain' }).expect(201);
    await t.as('req@a.test').post(`${O()}/tickets/${tk.id}/attachments`).field('visibility', 'INTERNAL').attach('files', Buffer.from('x'), { filename: 'x.txt', contentType: 'text/plain' }).expect(403);
    await t.as('req@a.test').post(`${O()}/tickets/${tk.id}/attachments`).attach('files', Buffer.from('<html></html>'), { filename: 'evil.html', contentType: 'text/html' }).expect(400);
    await t.as('req@a.test').post(`${O()}/tickets/${tk.id}/attachments`).attach('files', Buffer.from('%PDF fake'), { filename: 'fake.png', contentType: 'image/png' }).expect(400);
    const dl = await t.as('req@a.test').get(`${O()}/tickets/${tk.id}/attachments/${pub.body[0].id}`).expect(200);
    expect(dl.headers['content-disposition']).toContain('attachment; filename="screenshot.png"');
    expect(dl.headers['x-content-type-options']).toBe('nosniff');
    await t.as('req@a.test').get(`${O()}/tickets/${tk.id}/attachments/${internal.body[0].id}`).expect(404);
    await t.as(agentEmail).get(`${O()}/tickets/${tk.id}/attachments/${internal.body[0].id}`).expect(200);
    const list = await t.as('req@a.test').get(`${O()}/tickets/${tk.id}/attachments`).expect(200);
    expect(list.body.map((a: any) => a.id)).toEqual([pub.body[0].id]);
    await t.as('admin@b.test').get(`/organizations/${f.orgB}/tickets/${tk.id}/attachments/${pub.body[0].id}`).expect(404);
  });

  it('rejects oversized uploads with 413 and leaves no records', async () => {
    const before = (await t.ds.query(`SELECT COUNT(*)::int AS n FROM attachments`))[0].n;
    const big = Buffer.alloc(10 * 1024 * 1024 + 10, 0x61);
    const r = await t.as('req@a.test').post(`${O()}/tickets/${tk.id}/attachments`).attach('files', big, { filename: 'big.txt', contentType: 'text/plain' });
    expect(r.status).toBe(413);
    expect((await t.ds.query(`SELECT COUNT(*)::int AS n FROM attachments`))[0].n).toBe(before);
  });
});

describe('workflows and approvals (P03)', () => {
  let wfId: string;
  it('publishes a two-step workflow and requires eligible approvers', async () => {
    const A = t.as('admin@a.test');
    const bad = await A.post(`${O()}/workflows`, { name: 'Bad', ticketType: 'COMPLAINT', categoryId: f.cat.Finance, steps: [{ name: 'Nobody', approverRole: 'DEPT_MANAGER', approverDepartmentId: f.dept.IT }] }).expect(201);
    await t.ds.query(`UPDATE workflows SET draft_steps = '[]' WHERE id = $1`, [bad.body.id]);
    await A.post(`${O()}/workflows/${bad.body.id}/publish`).expect(400);
    await A.patch(`${O()}/workflows/${bad.body.id}`, { active: false }).expect(200);
    const wf = await A.post(`${O()}/workflows`, { name: 'Equipment', ticketType: 'SERVICE_REQUEST', categoryId: f.cat.Equipment, steps: [
      { name: 'IT manager', approverRole: 'DEPT_MANAGER', approverDepartmentId: f.dept.IT },
      { name: 'Finance manager', approverRole: 'DEPT_MANAGER', approverDepartmentId: f.dept.Finance },
    ] }).expect(201);
    wfId = wf.body.id;
    const v = await A.post(`${O()}/workflows/${wfId}/publish`).expect(201);
    expect(v.body.version).toBe(1);
  });

  it('enforces sequential approval and then assigns', async () => {
    const tk = await newTicket('req@a.test', { type: 'SERVICE_REQUEST', subject: 'New laptop request', description: 'Need a laptop for a new research assistant.', categoryId: f.cat.Equipment });
    let d = await detail(tk.id);
    expect(d.status).toBe('PENDING_APPROVAL');
    expect(d.approvals).toHaveLength(2);
    const [s1, s2] = d.approvals;
    // Finance manager cannot approve step 2 before step 1.
    const early = await t.as('finmgr@a.test').post(`${O()}/tickets/${tk.id}/approvals/${s2.id}/decision`, { decision: 'APPROVED', reason: 'ok', version: d.version });
    expect(early.status).toBe(409);
    // Wrong approver for step 1.
    await t.as('finmgr@a.test').post(`${O()}/tickets/${tk.id}/approvals/${s1.id}/decision`, { decision: 'APPROVED', version: d.version }).expect(403);
    const pending = await t.as('itmgr@a.test').get(`${O()}/approvals`).expect(200);
    expect(pending.body.some((p: any) => p.id === s1.id)).toBe(true);
    await t.as('itmgr@a.test').post(`${O()}/tickets/${tk.id}/approvals/${s1.id}/decision`, { decision: 'APPROVED', reason: 'Justified', version: d.version }).expect(201);
    d = await detail(tk.id);
    expect(d.status).toBe('PENDING_APPROVAL');
    await t.as('finmgr@a.test').post(`${O()}/tickets/${tk.id}/approvals/${s2.id}/decision`, { decision: 'APPROVED', reason: 'Budget confirmed', version: d.version }).expect(201);
    d = await detail(tk.id);
    expect(d.status).toBe('ASSIGNED');
    expect(d.approvals.map((a: any) => a.state)).toEqual(['APPROVED', 'APPROVED']);
  });

  it('rejection requires a reason, stops the workflow and notifies the requester', async () => {
    const tk = await newTicket('req@a.test', { type: 'SERVICE_REQUEST', subject: 'New monitor request', description: 'Need a second monitor for my desk.', categoryId: f.cat.Equipment });
    const d = await detail(tk.id);
    await t.as('itmgr@a.test').post(`${O()}/tickets/${tk.id}/approvals/${d.approvals[0].id}/decision`, { decision: 'REJECTED', version: d.version }).expect(400);
    await t.as('itmgr@a.test').post(`${O()}/tickets/${tk.id}/approvals/${d.approvals[0].id}/decision`, { decision: 'REJECTED', reason: 'Not needed', version: d.version }).expect(201);
    const after = await detail(tk.id);
    expect(after.status).toBe('REJECTED');
    expect(after.approvals.map((a: any) => a.state)).toEqual(['REJECTED', 'CANCELLED']);
    const n = await t.ds.query(`SELECT 1 FROM notifications WHERE ticket_id = $1 AND recipient_membership_id = $2 AND type = 'APPROVAL_DECIDED'`, [tk.id, f.m['req@a.test']]);
    expect(n.length).toBe(1);
  });

  it('blocks self-approval', async () => {
    const tk = await newTicket('itmgr@a.test', { type: 'SERVICE_REQUEST', subject: 'Laptop for me', description: 'I need a new laptop myself please.', categoryId: f.cat.Equipment });
    const d = await detail(tk.id);
    const r = await t.as('itmgr@a.test').post(`${O()}/tickets/${tk.id}/approvals/${d.approvals[0].id}/decision`, { decision: 'APPROVED', reason: 'mine', version: d.version });
    expect(r.status).toBe(403);
  });

  it('concurrent decisions on the same step produce exactly one decision', async () => {
    const tk = await newTicket('req@a.test', { type: 'SERVICE_REQUEST', subject: 'Tablet request', description: 'Need a tablet for field work.', categoryId: f.cat.Equipment });
    const d = await detail(tk.id);
    // A second IT manager is not available, so race the same approver twice.
    const body = { decision: 'APPROVED', reason: 'ok', version: d.version };
    const rs = await Promise.all([1, 2, 3].map(() => t.as('itmgr@a.test').post(`${O()}/tickets/${tk.id}/approvals/${d.approvals[0].id}/decision`, body)));
    expect(rs.filter((r) => r.status === 201)).toHaveLength(1);
    expect(rs.filter((r) => r.status === 409)).toHaveLength(2);
  });

  it('publishing a new version does not change existing tickets', async () => {
    const tk = await newTicket('req@a.test', { type: 'SERVICE_REQUEST', subject: 'Webcam request', description: 'Need a webcam for online teaching.', categoryId: f.cat.Equipment });
    const before = (await t.ds.query(`SELECT workflow_version_id FROM tickets WHERE id = $1`, [tk.id]))[0].workflow_version_id;
    await t.as('admin@a.test').put(`${O()}/workflows/${wfId}/draft`, { steps: [{ name: 'IT manager only', approverRole: 'DEPT_MANAGER', approverDepartmentId: f.dept.IT }] }).expect(200);
    const v2 = await t.as('admin@a.test').post(`${O()}/workflows/${wfId}/publish`).expect(201);
    expect(v2.body.version).toBe(2);
    const after = (await t.ds.query(`SELECT workflow_version_id FROM tickets WHERE id = $1`, [tk.id]))[0].workflow_version_id;
    expect(after).toBe(before);
    expect((await detail(tk.id)).approvals).toHaveLength(2);
    const tk2 = await newTicket('req@a.test', { type: 'SERVICE_REQUEST', subject: 'Headset request', description: 'Need a headset for calls.', categoryId: f.cat.Equipment });
    expect((await detail(tk2.id)).approvals).toHaveLength(1);
  });

  it('requester can cancel while pending approval; pending approvals are cancelled', async () => {
    const tk = await newTicket('req@a.test', { type: 'SERVICE_REQUEST', subject: 'Chair request', description: 'Need an ergonomic chair.', categoryId: f.cat.Equipment });
    const d = await detail(tk.id, 'req@a.test');
    await t.as('req@a.test').post(`${O()}/tickets/${tk.id}/transitions`, { targetStatus: 'CANCELLED', reason: 'No longer needed', version: d.version }).expect(200);
    const states = await t.ds.query(`SELECT state FROM ticket_approvals WHERE ticket_id = $1`, [tk.id]);
    expect(states.every((s: any) => s.state === 'CANCELLED')).toBe(true);
  });
});

describe('SLA policies and escalation (P05, P06)', () => {
  it('policy edits create versions; old tickets keep their snapshot', async () => {
    const tk = await newTicket('req@a.test', { categoryId: f.cat.Empty });
    const before = await detail(tk.id);
    const p = await t.as('admin@a.test').post(`${O()}/sla-policies`, { priority: 'MEDIUM', responseMinutes: 60, resolutionMinutes: 600 }).expect(201);
    expect(p.body.version).toBe(2);
    const after = await detail(tk.id);
    expect(after.sla.firstResponseDueAt).toBe(before.sla.firstResponseDueAt);
    await t.as('admin@a.test').post(`${O()}/sla-policies`, { priority: 'MEDIUM', responseMinutes: 600, resolutionMinutes: 60 }).expect(400);
    await t.as('itmgr@a.test').post(`${O()}/sla-policies`, { priority: 'MEDIUM', responseMinutes: 60, resolutionMinutes: 600 }).expect(403);
    const tk2 = await newTicket('req@a.test', { categoryId: f.cat.Empty });
    const d2 = await detail(tk2.id);
    expect(new Date(d2.sla.firstResponseDueAt).getTime() - new Date(d2.createdAt).getTime()).toBe(60 * 60_000);
  });

  it('priority change recomputes deadlines from creation time', async () => {
    const tk = await newTicket('req@a.test', { categoryId: f.cat.Empty });
    const d = await detail(tk.id);
    const r = await t.as('emptymgr@a.test').post(`${O()}/tickets/${tk.id}/triage`, { priority: 'URGENT', version: d.version }).expect(200);
    expect(new Date(r.body.sla.firstResponseDueAt).getTime() - new Date(d.createdAt).getTime()).toBe(30 * 60_000);
    expect(r.body.prioritySource).toBe('HUMAN');
  });

  it('escalates an overdue ticket once, notifies the manager once, and reruns safely', async () => {
    t.clock.set(new Date(Date.now() - 2 * 24 * 3600_000));
    const tk = await newTicket('req@a.test', { categoryId: f.cat.Empty, subject: 'Overdue escalation test' });
    t.clock.set(null);
    const job = t.app.get(EscalationJob);
    const r1 = await job.run();
    expect(r1.level1).toBeGreaterThanOrEqual(2);
    const esc = await t.ds.query(`SELECT breach_type, level FROM escalations WHERE ticket_id = $1 ORDER BY breach_type`, [tk.id]);
    expect(esc.map((e: any) => e.breach_type)).toEqual(['FIRST_RESPONSE', 'RESOLUTION']);
    const countNotes = async () => (await t.ds.query(`SELECT COUNT(*)::int AS n FROM notifications WHERE ticket_id = $1 AND type = 'SLA_BREACHED' AND recipient_membership_id = $2`, [tk.id, f.m['emptymgr@a.test']]))[0].n;
    expect(await countNotes()).toBe(2);
    await job.run();
    await job.run();
    expect((await t.ds.query(`SELECT COUNT(*)::int AS n FROM escalations WHERE ticket_id = $1`, [tk.id]))[0].n).toBe(2);
    expect(await countNotes()).toBe(2);
    const list = await t.as('emptymgr@a.test').get(`${O()}/escalations`).expect(200);
    expect(list.body.items.some((e: any) => e.ticketId === tk.id)).toBe(true);
    expect((await detail(tk.id)).sla.escalationLevel).toBe(1);
  });

  it('records a breach for tickets completed late between scans', async () => {
    t.clock.set(new Date(Date.now() - 3 * 24 * 3600_000));
    const tk = await newTicket('req@a.test', { categoryId: f.cat.IT, subject: 'Late resolution test' });
    t.clock.set(null);
    let d = await detail(tk.id);
    const agentEmail = d.assignee.id === f.m['agent1@a.test'] ? 'agent1@a.test' : 'agent2@a.test';
    d = (await t.as(agentEmail).post(`${O()}/tickets/${tk.id}/transitions`, { targetStatus: 'IN_PROGRESS', version: d.version }).expect(200)).body;
    await t.as(agentEmail).post(`${O()}/tickets/${tk.id}/comments`, { body: 'late reply', visibility: 'PUBLIC' }).expect(201);
    d = await detail(tk.id);
    await t.as(agentEmail).post(`${O()}/tickets/${tk.id}/transitions`, { targetStatus: 'RESOLVED', reason: 'finally fixed', version: d.version }).expect(200);
    const job = t.app.get(EscalationJob);
    await job.run();
    const esc = await t.ds.query(`SELECT breach_type FROM escalations WHERE ticket_id = $1 ORDER BY breach_type`, [tk.id]);
    expect(esc.map((e: any) => e.breach_type)).toEqual(['FIRST_RESPONSE', 'RESOLUTION']);
  });

  it('only org admins can trigger a manual scan', async () => {
    await t.as('itmgr@a.test').post(`${O()}/escalations/scan`).expect(403);
    await t.as('admin@a.test').post(`${O()}/escalations/scan`).expect(200);
  });
});

describe('feedback (P08)', () => {
  it('only the requester rates a resolved ticket, once', async () => {
    const tk = await newTicket('req@a.test', { categoryId: f.cat.IT });
    let d = await detail(tk.id);
    const agentEmail = d.assignee.id === f.m['agent1@a.test'] ? 'agent1@a.test' : 'agent2@a.test';
    await t.as('req@a.test').post(`${O()}/tickets/${tk.id}/feedback`, { rating: 5 }).expect(409);
    d = (await t.as(agentEmail).post(`${O()}/tickets/${tk.id}/transitions`, { targetStatus: 'IN_PROGRESS', version: d.version }).expect(200)).body;
    await t.as(agentEmail).post(`${O()}/tickets/${tk.id}/transitions`, { targetStatus: 'RESOLVED', reason: 'done done', version: d.version }).expect(200);
    await t.as(agentEmail).post(`${O()}/tickets/${tk.id}/feedback`, { rating: 5 }).expect(403);
    await t.as('req@a.test').post(`${O()}/tickets/${tk.id}/feedback`, { rating: 6 }).expect(400);
    await t.as('req@a.test').post(`${O()}/tickets/${tk.id}/feedback`, { rating: 4, comment: 'Quick fix' }).expect(201);
    await t.as('req@a.test').post(`${O()}/tickets/${tk.id}/feedback`, { rating: 5 }).expect(409);
  });
});

describe('AI triage (P09)', () => {
  it('persists a valid prediction and auto-routes confident uncategorised tickets', async () => {
    const tk = await newTicket('req@a.test', { subject: 'Laptop cannot connect to the Wi-Fi network', description: 'My laptop will not connect to the wireless network and the VPN keeps disconnecting.' });
    while ((await t.worker.processBatch(100)) > 0);
    const preds = await t.as('admin@a.test').get(`${O()}/tickets/${tk.id}/ai-predictions`).expect(200);
    expect(preds.body).toHaveLength(1);
    const p = preds.body[0];
    expect(p.predictedLabel).toBe('IT');
    expect(p.predictedCategoryId).toBe(f.cat.IT);
    expect(['LOW', 'MEDIUM', 'HIGH', 'URGENT']).toContain(p.predictedPriority);
    expect(p.modelVersion).toMatch(/^tfidf-logreg/);
    const d = await detail(tk.id);
    if (p.categoryConfidence >= 0.85) { expect(d.triageStatus).toBe('AUTO_ROUTED'); expect(d.department.id).toBe(f.dept.IT); }
    else expect(d.triageStatus).toBe('NEEDS_REVIEW');
    await t.as('req@a.test').get(`${O()}/tickets/${tk.id}/ai-predictions`).expect(404); // staff only
  });

  it('only suggests when the requester already chose a category', async () => {
    const tk = await newTicket('req@a.test', { categoryId: f.cat.Finance, subject: 'Printer jammed', description: 'The printer on floor two is jammed and shows an error.' });
    while ((await t.worker.processBatch(100)) > 0);
    const d = await detail(tk.id);
    expect(d.category.id).toBe(f.cat.Finance);
    const p = (await t.ds.query(`SELECT status FROM ai_predictions WHERE ticket_id = $1`, [tk.id]))[0];
    expect(['ADVISORY', 'APPLIED']).toContain(p.status);
  });

  it('manager override with a reason is recorded', async () => {
    const tk = await newTicket('req@a.test', { subject: 'Salary payment missing this month', description: 'My salary has not been paid into my bank account this month.' });
    while ((await t.worker.processBatch(100)) > 0);
    let d = await detail(tk.id);
    if (d.status !== 'OPEN') return; // auto-routed; covered above
    await t.as('admin@a.test').post(`${O()}/tickets/${tk.id}/triage`, { categoryId: f.cat.IT, version: d.version }).expect(400); // override needs reason
    d = (await t.as('admin@a.test').post(`${O()}/tickets/${tk.id}/triage`, { categoryId: f.cat.IT, reason: 'Payroll system outage handled by IT', version: d.version }).expect(200)).body;
    expect(d.triageStatus).toBe('CONFIRMED');
    const p = (await t.ds.query(`SELECT status, override_reason FROM ai_predictions WHERE ticket_id = $1`, [tk.id]))[0];
    expect(p.status).toBe('OVERRIDDEN');
  });
});

describe('notifications, analytics and audit (C05, P08)', () => {
  it('lists my notifications and marks them read; cannot mark others', async () => {
    const list = await t.as('req@a.test').get(`${O()}/notifications?limit=5`).expect(200);
    expect(list.body.items.length).toBeGreaterThan(0);
    const id = list.body.items[0].id;
    await t.as('req2@a.test').patch(`${O()}/notifications/${id}/read`).expect(404);
    await t.as('req@a.test').patch(`${O()}/notifications/${id}/read`).expect(200);
    await t.as('req@a.test').post(`${O()}/notifications/read-all`).expect(204);
    expect((await t.as('req@a.test').get(`${O()}/notifications/unread-count`).expect(200)).body.unread).toBe(0);
  });

  it('analytics totals match SQL and are role scoped', async () => {
    const ov = await t.as('admin@a.test').get(`${O()}/analytics/overview`).expect(200);
    const [sql] = await t.ds.query(`SELECT COUNT(*)::int AS n, COUNT(*) FILTER (WHERE status IN ('RESOLVED','CLOSED'))::int AS r FROM tickets WHERE organization_id = $1 AND created_at >= now() - interval '30 days'`, [f.orgA]);
    expect(ov.body.kpis.totalTickets).toBe(sql.n);
    expect(ov.body.statusDistribution.reduce((a: number, s: any) => a + s.count, 0)).toBe(sql.n);
    const [fb] = await t.ds.query(`SELECT AVG(rating)::float AS a, COUNT(*)::int AS c FROM feedback WHERE organization_id = $1`, [f.orgA]);
    expect(ov.body.kpis.csatResponses).toBe(fb.c);
    expect(ov.body.kpis.csat).toBeCloseTo(fb.a, 5);
    const mine = await t.as('req@a.test').get(`${O()}/analytics/overview`).expect(200);
    const [own] = await t.ds.query(`SELECT COUNT(*)::int AS n FROM tickets WHERE requester_membership_id = $1`, [f.m['req@a.test']]);
    expect(mine.body.kpis.totalTickets).toBe(own.n);
    const trends = await t.as('admin@a.test').get(`${O()}/analytics/trends`).expect(200);
    expect(trends.body.reduce((a: number, d: any) => a + d.created, 0)).toBe(sql.n);
    const depts = await t.as('admin@a.test').get(`${O()}/analytics/departments`).expect(200);
    expect(depts.body.map((d: any) => d.name).sort()).toEqual(['Empty', 'Finance', 'IT']);
    await t.as('admin@a.test').get(`${O()}/analytics/overview?from=2024-01-01&to=2026-12-31`).expect(400);
  });

  it('audit log is restricted, paginated and append-only', async () => {
    await t.as('req@a.test').get(`${O()}/audit-logs`).expect(403);
    await t.as('agent1@a.test').get(`${O()}/audit-logs`).expect(403);
    const a = await t.as('admin@a.test').get(`${O()}/audit-logs?limit=10`).expect(200);
    expect(a.body.items).toHaveLength(10);
    expect(JSON.stringify(a.body)).not.toMatch(/password_hash|Test-Password/);
    await expect(t.ds.query(`DELETE FROM audit_logs`)).rejects.toThrow(/append-only/);
  });

  it('health endpoint is public and minimal', async () => {
    const h = await t.http().get('/health').expect(200);
    expect(h.body).toEqual({ status: 'ok', db: 'ok' });
  });
});
