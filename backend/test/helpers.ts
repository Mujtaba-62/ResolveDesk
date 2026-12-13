process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? 'postgresql://resolvedesk:local_dev_only@localhost:5432/resolvedesk_test';
process.env.JOBS_ENABLED = 'false';
process.env.SMTP_ENABLED = 'false';
process.env.THROTTLE_DISABLED = 'true';
process.env.NODE_ENV = 'test';
process.env.UPLOAD_DIR = process.env.UPLOAD_DIR ?? '/tmp/resolvedesk-test-uploads';
import 'reflect-metadata';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import * as bcrypt from 'bcrypt';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/bootstrap';
import { Clock } from '../src/common/clock';
import { dataSourceOptions } from '../src/database/data-source';
import { User } from '../src/database/entities';
import { TicketClassifier } from '../src/modules/ai/classifier.adapter';
import { OutboxWorker } from '../src/modules/jobs/outbox.worker';
import { MailMessage, Mailer } from '../src/modules/jobs/mailer.service';
import { GoogleVerifier } from '../src/modules/auth/google-verifier';

/** Records every email instead of sending it, so tests can read one-time codes. */
export class CaptureMailer extends Mailer {
  sent: MailMessage[] = [];
  async send(m: MailMessage) { this.sent.push(m); return true; }
  lastCode(to: string) {
    const m = [...this.sent].reverse().find((x) => x.to === to);
    return m?.text.match(/\b(\d{6})\b/)?.[1];
  }
}

export const PASSWORD = 'Test-Password-123';

export async function resetDatabase() {
  const ds = new DataSource(dataSourceOptions(process.env.DATABASE_URL));
  await ds.initialize();
  await ds.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await ds.runMigrations();
  await ds.destroy();
}

export interface TestCtx {
  app: INestApplication;
  ds: DataSource;
  clock: Clock;
  worker: OutboxWorker;
  http: () => ReturnType<typeof request>;
  tokens: Record<string, string>;
  login: (email: string) => Promise<string>;
  mail: CaptureMailer;
  as: (email: string) => { get: (u: string) => request.Test; post: (u: string, b?: object) => request.Test; patch: (u: string, b?: object) => request.Test; put: (u: string, b?: object) => request.Test; del: (u: string) => request.Test };
}

export async function createTestApp(opts: { classifier?: TicketClassifier; google?: GoogleVerifier } = {}): Promise<TestCtx> {
  await resetDatabase();
  let builder = Test.createTestingModule({ imports: [AppModule] });
  if (opts.classifier) builder = builder.overrideProvider(TicketClassifier).useValue(opts.classifier);
  const mail = new CaptureMailer();
  builder = builder.overrideProvider(Mailer).useValue(mail);
  if (opts.google) builder = builder.overrideProvider(GoogleVerifier).useValue(opts.google);
  const mod = await builder.compile();
  const app = mod.createNestApplication({ logger: ['error'] });
  configureApp(app);
  await app.init();
  const ds = app.get(DataSource);
  const tokens: Record<string, string> = {};
  const http = () => request(app.getHttpServer());
  const login = async (email: string) => {
    if (tokens[email]) return tokens[email];
    const res = await http().post('/api/v1/auth/login').send({ email, password: PASSWORD });
    if (res.status !== 200) throw new Error(`login failed for ${email}: ${res.status} ${JSON.stringify(res.body)}`);
    tokens[email] = res.body.accessToken;
    return tokens[email];
  };
  const as = (email: string) => {
    const tok = () => { if (!tokens[email]) throw new Error(`call login('${email}') first`); return `Bearer ${tokens[email]}`; };
    return {
      get: (u: string) => http().get(`/api/v1${u}`).set('Authorization', tok()),
      post: (u: string, b?: object) => { const r = http().post(`/api/v1${u}`).set('Authorization', tok()); return b ? r.send(b) : r; },
      patch: (u: string, b?: object) => http().patch(`/api/v1${u}`).set('Authorization', tok()).send(b ?? {}),
      put: (u: string, b?: object) => http().put(`/api/v1${u}`).set('Authorization', tok()).send(b ?? {}),
      del: (u: string) => http().delete(`/api/v1${u}`).set('Authorization', tok()),
    };
  };
  return { app, ds, clock: app.get(Clock), worker: app.get(OutboxWorker), http, tokens, login, as, mail };
}

export interface Fixture {
  orgA: string; orgB: string;
  dept: Record<string, string>; deptB: Record<string, string>;
  cat: Record<string, string>; catB: Record<string, string>;
  m: Record<string, string>; // email -> membership id (org A)
  mB: Record<string, string>;
}

/** Two organizations built through the public API (platform admin -> org admin -> members). */
export async function buildFixture(t: TestCtx): Promise<Fixture> {
  const hash = await bcrypt.hash(PASSWORD, 4);
  const emails = ['platform@t.test', 'admin@a.test', 'itmgr@a.test', 'finmgr@a.test', 'agent1@a.test', 'agent2@a.test', 'finagent@a.test', 'req@a.test', 'req2@a.test', 'admin@b.test', 'agent@b.test', 'req@b.test', 'emptymgr@a.test'];
  for (const e of emails) await t.ds.getRepository(User).insert({ email: e, name: e.split('@')[0], passwordHash: hash, isActive: true, isPlatformAdmin: e === 'platform@t.test', emailVerifiedAt: new Date() });
  for (const e of emails) await t.login(e);
  const P = t.as('platform@t.test');
  const orgA = (await P.post('/organizations', { name: 'Org A', slug: 'org-a', adminEmail: 'admin@a.test' }).expect(201)).body.id;
  const orgB = (await P.post('/organizations', { name: 'Org B', slug: 'org-b', adminEmail: 'admin@b.test' }).expect(201)).body.id;
  const A = t.as('admin@a.test'), B = t.as('admin@b.test');
  const dept: Record<string, string> = {}, deptB: Record<string, string> = {}, cat: Record<string, string> = {}, catB: Record<string, string> = {}, m: Record<string, string> = {}, mB: Record<string, string> = {};
  for (const d of ['IT', 'Finance', 'Empty']) dept[d] = (await A.post(`/organizations/${orgA}/departments`, { name: d }).expect(201)).body.id;
  deptB.IT = (await B.post(`/organizations/${orgB}/departments`, { name: 'IT' }).expect(201)).body.id;
  const addA: [string, string, string[]][] = [['itmgr@a.test', 'DEPT_MANAGER', ['IT']], ['finmgr@a.test', 'DEPT_MANAGER', ['Finance']], ['agent1@a.test', 'AGENT', ['IT']], ['agent2@a.test', 'AGENT', ['IT']], ['finagent@a.test', 'AGENT', ['Finance']], ['req@a.test', 'REQUESTER', []], ['req2@a.test', 'REQUESTER', []], ['emptymgr@a.test', 'DEPT_MANAGER', ['Empty']]];
  for (const [email, role, ds] of addA) {
    m[email] = (await A.post(`/organizations/${orgA}/memberships`, { email, role }).expect(201)).body.id;
    for (const d of ds) await A.post(`/organizations/${orgA}/departments/${dept[d]}/members/${m[email]}`).expect(201);
  }
  for (const [email, role] of [['agent@b.test', 'AGENT'], ['req@b.test', 'REQUESTER']]) mB[email] = (await B.post(`/organizations/${orgB}/memberships`, { email, role }).expect(201)).body.id;
  await B.post(`/organizations/${orgB}/departments/${deptB.IT}/members/${mB['agent@b.test']}`).expect(201);
  cat.IT = (await A.post(`/organizations/${orgA}/categories`, { name: 'IT Support', departmentId: dept.IT, aiLabel: 'IT' }).expect(201)).body.id;
  cat.Equipment = (await A.post(`/organizations/${orgA}/categories`, { name: 'Equipment', departmentId: dept.IT }).expect(201)).body.id;
  cat.Finance = (await A.post(`/organizations/${orgA}/categories`, { name: 'Payments', departmentId: dept.Finance, aiLabel: 'FINANCE' }).expect(201)).body.id;
  cat.Empty = (await A.post(`/organizations/${orgA}/categories`, { name: 'Empty queue', departmentId: dept.Empty }).expect(201)).body.id;
  catB.IT = (await B.post(`/organizations/${orgB}/categories`, { name: 'IT', departmentId: deptB.IT, aiLabel: 'IT' }).expect(201)).body.id;
  const admins = await t.ds.query(`SELECT m.id, u.email FROM memberships m JOIN users u ON u.id = m.user_id WHERE m.role = 'ORG_ADMIN'`);
  for (const r of admins) (r.email.endsWith('@a.test') ? m : mB)[r.email] = r.id;
  return { orgA, orgB, dept, deptB, cat, catB, m, mB };
}

export const ticketBody = (over: object = {}) => ({ type: 'COMPLAINT', subject: 'Wi-Fi unavailable', description: 'Internet has been unavailable in the lab since morning.', ...over });
