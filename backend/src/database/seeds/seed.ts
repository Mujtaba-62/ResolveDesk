/*
 * Demo seed: two fictional organizations, demo users, departments, categories,
 * SLA policies, published workflows and ~90 tickets driven through the real
 * services with a simulated clock (so approvals, assignment, AI triage, SLA,
 * timeline, audit and notifications are all produced by production code).
 * Usage: npm run seed            (refuses to run on a non-empty database)
 *        npm run seed -- --reset (truncates all tables first; local only)
 */
process.env.JOBS_ENABLED = 'false';
process.env.SMTP_ENABLED = 'false';
process.env.NODE_ENV = process.env.NODE_ENV ?? 'development';
import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import * as bcrypt from 'bcrypt';
import { DataSource } from 'typeorm';
import * as fs from 'fs';
import * as path from 'path';
import { AppModule } from '../../app.module';
import { Clock } from '../../common/clock';
import { TenantContext } from '../../common/request-context';
import { Category, Department, DepartmentMember, Membership, MembershipRole, Organization, Ticket, TicketPriority, TicketStatus, TicketType, TriageStatus, User, Visibility } from '../entities';
import { OrganizationsService } from '../../modules/organizations/organizations.service';
import { TicketsService } from '../../modules/tickets/tickets.service';
import { WorkflowsService } from '../../modules/workflows/workflows.service';
import { CommentsService } from '../../modules/comments/comments.module';
import { FeedbackService } from '../../modules/feedback/feedback.module';
import { OutboxWorker } from '../../modules/jobs/outbox.worker';
import { mulberry32 } from '../../modules/ai/text-classifier';

export const DEMO_PASSWORD = 'ResolveDesk!2026';
const MIN = 60_000, HOUR = 3_600_000, DAY = 86_400_000;
const rand = mulberry32(99);
const pick = <T>(a: T[]) => a[Math.floor(rand() * a.length)];
const chance = (p: number) => rand() < p;

async function main() {
  const app = await NestFactory.createApplicationContext(AppModule, { logger: ['error', 'warn'] });
  const ds = app.get(DataSource);
  const clock = app.get(Clock);
  const orgs = app.get(OrganizationsService);
  const tickets = app.get(TicketsService);
  const workflows = app.get(WorkflowsService);
  const comments = app.get(CommentsService);
  const feedback = app.get(FeedbackService);
  const worker = app.get(OutboxWorker);

  const [{ n }] = await ds.query(`SELECT COUNT(*)::int AS n FROM users`);
  if (n > 0) {
    if (!process.argv.includes('--reset')) { console.error('Database is not empty. Re-run with --reset to wipe and reseed (local only).'); process.exit(1); }
    const tables = (await ds.query(`SELECT tablename FROM pg_tables WHERE schemaname='public' AND tablename <> 'migrations'`)).map((r: any) => `"${r.tablename}"`).join(',');
    await ds.query(`ALTER TABLE audit_logs DISABLE TRIGGER trg_audit_logs_immutable`);
    await ds.query(`TRUNCATE ${tables} RESTART IDENTITY CASCADE`);
    await ds.query(`ALTER TABLE audit_logs ENABLE TRIGGER trg_audit_logs_immutable`);
    await ds.query(`ALTER SEQUENCE ticket_reference_seq RESTART WITH 1001`);
  }

  const NOW = new Date();
  const START = new Date(NOW.getTime() - 45 * DAY);
  clock.set(START);
  const hash = await bcrypt.hash(DEMO_PASSWORD, 12);
  const users: Record<string, User> = {};
  const mkUser = async (email: string, name: string, platform = false) => {
    users[email] = await ds.getRepository(User).save(ds.getRepository(User).create({ email, name, passwordHash: hash, isActive: true, isPlatformAdmin: platform, emailVerifiedAt: START }));
  };
  await mkUser('platform@resolvedesk.test', 'Pat Platform', true);
  const uniPeople: [string, string, MembershipRole, string[]][] = [
    ['admin@uni-a.test', 'Amina Admin', MembershipRole.ORG_ADMIN, []],
    ['it.manager@uni-a.test', 'Ivan IT-Manager', MembershipRole.DEPT_MANAGER, ['IT']],
    ['finance.manager@uni-a.test', 'Fatima Finance-Manager', MembershipRole.DEPT_MANAGER, ['Finance']],
    ['facilities.manager@uni-a.test', 'Felix Facilities-Manager', MembershipRole.DEPT_MANAGER, ['Facilities']],
    ['services.manager@uni-a.test', 'Sara Services-Manager', MembershipRole.DEPT_MANAGER, ['HR', 'Administration', 'Security']],
    ['it.agent1@uni-a.test', 'Omar IT-Agent', MembershipRole.AGENT, ['IT']],
    ['it.agent2@uni-a.test', 'Lena IT-Agent', MembershipRole.AGENT, ['IT']],
    ['facilities.agent@uni-a.test', 'Bruno Facilities-Agent', MembershipRole.AGENT, ['Facilities']],
    ['finance.agent@uni-a.test', 'Chen Finance-Agent', MembershipRole.AGENT, ['Finance']],
    ['hr.agent@uni-a.test', 'Hana HR-Agent', MembershipRole.AGENT, ['HR', 'Administration']],
    ['security.agent@uni-a.test', 'Sam Security-Agent', MembershipRole.AGENT, ['Security']],
    ['student@uni-a.test', 'Riley Student', MembershipRole.REQUESTER, []],
    ['lecturer@uni-a.test', 'Morgan Lecturer', MembershipRole.REQUESTER, []],
    ['researcher@uni-a.test', 'Jordan Researcher', MembershipRole.REQUESTER, []],
    ['contractor@resolvedesk.test', 'Casey Contractor', MembershipRole.REQUESTER, []],
  ];
  const bizPeople: [string, string, MembershipRole, string[]][] = [
    ['admin@company-b.test', 'Bea Admin', MembershipRole.ORG_ADMIN, []],
    ['ops.manager@company-b.test', 'Otto Ops-Manager', MembershipRole.DEPT_MANAGER, ['IT', 'Operations']],
    ['it.agent@company-b.test', 'Ines IT-Agent', MembershipRole.AGENT, ['IT']],
    ['ops.agent@company-b.test', 'Olu Ops-Agent', MembershipRole.AGENT, ['Operations']],
    ['employee@company-b.test', 'Eli Employee', MembershipRole.REQUESTER, []],
    ['contractor@resolvedesk.test', 'Casey Contractor', MembershipRole.REQUESTER, []],
  ];
  for (const [email, name] of [...uniPeople, ...bizPeople]) if (!users[email]) await mkUser(email, name);

  const platformActor = { userId: users['platform@resolvedesk.test'].id };
  const ctx = async (orgId: string, email: string): Promise<TenantContext> => {
    const m = await ds.getRepository(Membership).findOneOrFail({ where: { organizationId: orgId, userId: users[email].id } });
    const dms = await ds.getRepository(DepartmentMember).find({ where: { membershipId: m.id } });
    return { organizationId: orgId, membership: m, role: m.role, userId: users[email].id, departmentIds: dms.map((d) => d.departmentId) };
  };

  async function setupOrg(name: string, slug: string, people: typeof uniPeople, depts: string[], cats: [string, string, string | null][]) {
    const org = await orgs.create({ name, slug, adminEmail: people[0][0] }, platformActor);
    const admin = await ctx(org.id, people[0][0]);
    const deptIds: Record<string, string> = {};
    for (const d of depts) deptIds[d] = (await orgs.createDepartment(admin, { name: d, description: `${d} department` })).id;
    for (const [email, , role, ds_] of people.slice(1)) {
      const m = await orgs.addMembership(admin, { email, role });
      for (const d of ds_) await orgs.addDepartmentMember(admin, deptIds[d], m.id);
    }
    const catIds: Record<string, Category> = {};
    for (const [cname, dept, label] of cats) catIds[cname] = await orgs.createCategory(admin, { name: cname, departmentId: deptIds[dept], ...(label ? { aiLabel: label } : {}) });
    return { org, admin, deptIds, catIds };
  }

  const A = await setupOrg('University A', 'university-a', uniPeople, ['IT', 'Facilities', 'Finance', 'HR', 'Administration', 'Security'], [
    ['IT Support', 'IT', 'IT'], ['Equipment Request', 'IT', null], ['Building Maintenance', 'Facilities', 'FACILITIES'], ['Payments & Fees', 'Finance', 'FINANCE'],
    ['HR Services', 'HR', 'HR'], ['Student Administration', 'Administration', 'ADMINISTRATION'], ['Security Incident', 'Security', 'SECURITY'],
  ]);
  const B = await setupOrg('Company B', 'company-b', bizPeople, ['IT', 'Operations'], [
    ['IT Helpdesk', 'IT', 'IT'], ['Office & Facilities', 'Operations', 'FACILITIES'], ['Expenses & Payroll', 'Operations', 'FINANCE'],
    ['People & HR', 'Operations', 'HR'], ['Access & Security', 'Operations', 'SECURITY'],
  ]);

  // Workflows: Equipment request -> IT manager -> Finance manager (v1, later v2).
  const wf = await workflows.create(A.admin, { name: 'Equipment purchase approval', ticketType: TicketType.SERVICE_REQUEST, categoryId: A.catIds['Equipment Request'].id, steps: [
    { name: 'IT manager review', approverRole: MembershipRole.DEPT_MANAGER, approverDepartmentId: A.deptIds['IT'] },
    { name: 'Finance budget approval', approverRole: MembershipRole.DEPT_MANAGER, approverDepartmentId: A.deptIds['Finance'] },
  ] });
  await workflows.publish(A.admin, wf.id);
  const wfB = await workflows.create(B.admin, { name: 'Access request approval', ticketType: TicketType.SERVICE_REQUEST, categoryId: B.catIds['Access & Security'].id, steps: [
    { name: 'Admin sign-off', approverRole: MembershipRole.ORG_ADMIN, approverDepartmentId: null },
  ] });
  await workflows.publish(B.admin, wfB.id);

  // Ticket texts come from the synthetic dataset (hand-written seeds).
  const dataset = fs.readFileSync(path.resolve(__dirname, '../../../ai/dataset/tickets.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l))
    .filter((e: any) => e.source === 'handwritten' && e.variant !== 'relaxed');
  const labelToCat = (orgCats: Record<string, Category>, label: string) => Object.values(orgCats).find((c) => c.aiLabel === label) ?? null;

  const step = async (at: Date) => { clock.set(at); await worker.processBatch(50); };
  const managerFor = async (O: typeof A, orgPeople: typeof uniPeople, deptId: string | null) => {
    const name = Object.entries(O.deptIds).find(([, id]) => id === deptId)?.[0];
    const p = orgPeople.find(([, , r, d]) => r === MembershipRole.DEPT_MANAGER && name && d.includes(name));
    return ctx(O.org.id, p ? p[0] : orgPeople[0][0]);
  };
  const agentCtx = async (orgId: string, membershipId: string) => {
    const m = await ds.getRepository(Membership).findOneOrFail({ where: { id: membershipId }, relations: { user: true } });
    return ctx(orgId, m.user!.email);
  };
  const reload = (id: string) => ds.getRepository(Ticket).findOneByOrFail({ id });

  async function lifecycle(O: typeof A, orgPeople: typeof uniPeople, requesters: string[], t0: Date, opts: { forceCategory?: boolean; text?: any } = {}) {
    const ex = opts.text ?? pick(dataset);
    const req = await ctx(O.org.id, pick(requesters));
    const cat = labelToCat(O.catIds, ex.label);
    const useCategory = opts.forceCategory || (cat && chance(0.45));
    clock.set(t0);
    const created = await tickets.create(req, { type: ex.label === 'ADMINISTRATION' || chance(0.25) ? TicketType.SERVICE_REQUEST : TicketType.COMPLAINT, subject: ex.subject, description: ex.description, categoryId: useCategory && cat ? cat.id : null });
    await step(new Date(t0.getTime() + 1 * MIN)); // AI triage via the outbox worker
    let t = await reload(created.id);
    const horizon = NOW.getTime() - 5 * MIN;
    const at = (ms: number) => new Date(Math.min(t0.getTime() + ms, horizon));

    if (t.status === TicketStatus.OPEN && t.triageStatus !== TriageStatus.AUTO_ROUTED && chance(0.9)) {
      // Manager reviews the queue: confirm or correct.
      const target = cat ?? Object.values(O.catIds)[0];
      const mgr = await managerFor(O, orgPeople, t.departmentId ?? target.departmentId);
      const admin = O.admin;
      const actor = mgr.departmentIds.includes(t.departmentId ?? '') ? mgr : admin;
      clock.set(at(20 * MIN + rand() * 3 * HOUR));
      const pred = await ds.query(`SELECT predicted_category_id, predicted_priority FROM ai_predictions WHERE ticket_id = $1 ORDER BY created_at DESC LIMIT 1`, [t.id]);
      const overrides = pred[0] && pred[0].predicted_category_id && pred[0].predicted_category_id !== target.id;
      try {
        await tickets.triage(actor, t.id, { categoryId: target.id, priority: ex.priority as TicketPriority, version: t.version, reason: overrides ? 'Corrected category after review' : 'Prediction does not match the request' });
      } catch { /* ticket may have moved on */ }
      t = await reload(created.id);
    }
    if (t.prioritySource !== 'HUMAN' && t.priority !== ex.priority && t.departmentId && chance(0.6) && [TicketStatus.ASSIGNED, TicketStatus.OPEN].includes(t.status)) {
      // Manager adjusts priority during review (SLA deadlines are recomputed from creation time).
      const mgr = await managerFor(O, orgPeople, t.departmentId);
      clock.set(at(10 * MIN));
      try { await tickets.triage(mgr.departmentIds.includes(t.departmentId) ? mgr : O.admin, t.id, { priority: ex.priority as TicketPriority, version: t.version, reason: 'Priority adjusted after review' }); } catch { /* ignore */ }
      t = await reload(t.id);
    }
    if (t.status !== TicketStatus.ASSIGNED || !t.assigneeMembershipId) return t;
    if (chance(0.12)) return t; // still waiting for the agent to start
    const agent = await agentCtx(O.org.id, t.assigneeMembershipId);
    const slow = chance(0.2);
    const respondAfter = slow ? (6 + rand() * 30) * HOUR : (10 + rand() * 120) * MIN;
    if (t0.getTime() + respondAfter > horizon) return t;
    clock.set(at(respondAfter));
    t = await reload(t.id);
    await tickets.transition(agent, t.id, { targetStatus: TicketStatus.IN_PROGRESS, version: t.version });
    await comments.create(agent, t.id, { body: pick(['Thanks for reporting this. I am looking into it now.', 'I have picked this up and will update you shortly.', 'We are investigating the issue and will keep you posted.']), visibility: Visibility.PUBLIC });
    if (chance(0.5)) await comments.create(agent, t.id, { body: pick(['Checked logs; likely a configuration issue.', 'Contacted the vendor for a replacement part.', 'Needs a site visit tomorrow morning.']), visibility: Visibility.INTERNAL });
    if (chance(0.12)) {
      clock.set(at(respondAfter + 30 * MIN)); t = await reload(t.id);
      await tickets.transition(agent, t.id, { targetStatus: TicketStatus.WAITING_FOR_REQUESTER, version: t.version });
      return reload(t.id);
    }
    const resolveAfter = respondAfter + (slow ? (20 + rand() * 60) * HOUR : (1 + rand() * 30) * HOUR);
    if (t0.getTime() + resolveAfter > horizon || chance(0.15)) return reload(t.id);
    clock.set(at(resolveAfter)); t = await reload(t.id);
    await tickets.transition(agent, t.id, { targetStatus: TicketStatus.RESOLVED, reason: pick(['Issue fixed and verified with the requester.', 'Replaced the faulty component and tested.', 'Configuration corrected; working again.', 'Processed and confirmed in the system.']), version: t.version });
    const reqCtx = await ctx(O.org.id, (await ds.getRepository(Membership).findOneOrFail({ where: { id: t.requesterMembershipId }, relations: { user: true } })).user!.email);
    if (chance(0.7)) {
      clock.set(at(resolveAfter + (1 + rand() * 20) * HOUR));
      await feedback.create(reqCtx, t.id, { rating: pick([5, 5, 5, 4, 4, 4, 3, 2, 1]), comment: pick([undefined, 'Quick and helpful, thank you!', 'Took a while but resolved.', 'Great service.', 'Not happy with the delay.']) });
    }
    if (chance(0.6)) {
      clock.set(at(resolveAfter + (22 + rand() * 30) * HOUR)); t = await reload(t.id);
      if (t.status === TicketStatus.RESOLVED) await tickets.transition(reqCtx, t.id, { targetStatus: TicketStatus.CLOSED, version: t.version });
    }
    return reload(t.id);
  }

  // ---- University A: ~70 tickets over 45 days ----
  const uniRequesters = ['student@uni-a.test', 'lecturer@uni-a.test', 'researcher@uni-a.test', 'contractor@resolvedesk.test'];
  const times = Array.from({ length: 66 }, () => START.getTime() + 2 * DAY + rand() * 42 * DAY).sort((a, b) => a - b);
  for (const ts of times) await lifecycle(A, uniPeople, uniRequesters, new Date(ts));

  // Cancellation example
  {
    clock.set(new Date(NOW.getTime() - 3 * DAY));
    const r = await ctx(A.org.id, 'lecturer@uni-a.test');
    const c = await tickets.create(r, { type: TicketType.SERVICE_REQUEST, subject: 'Room booking for seminar', description: 'Please book a seminar room for Thursday afternoon for twenty people.', categoryId: A.catIds['Student Administration'].id });
    let t = await reload(c.id);
    if (t.status === TicketStatus.ASSIGNED) {
      // cannot cancel after assignment; leave
    } else {
      await tickets.transition(r, t.id, { targetStatus: TicketStatus.CANCELLED, reason: 'Event was postponed', version: t.version });
    }
  }

  // Equipment requests: two-level approvals in various states.
  const equip = [
    ['New laptop for research assistant', 'Requesting a laptop with 32GB RAM for a new research assistant starting next month.'],
    ['Replacement projector for room 210', 'The projector in room 210 is beyond repair; requesting a replacement unit.'],
    ['Standing desk monitor arms', 'Requesting two monitor arms for the shared standing desk area.'],
    ['Lab tablet devices', 'Requesting six tablets for field data collection in the biology lab.'],
    ['Docking stations for lecturers', 'Requesting docking stations for four lecturers moving to hot desks.'],
    ['Graphics workstation', 'Requesting a GPU workstation for the machine learning course practicals.'],
  ];
  const itMgr = await ctx(A.org.id, 'it.manager@uni-a.test');
  const finMgr = await ctx(A.org.id, 'finance.manager@uni-a.test');
  for (let i = 0; i < equip.length; i++) {
    const t0 = new Date(NOW.getTime() - (20 - i * 3) * DAY);
    clock.set(t0);
    const r = await ctx(A.org.id, pick(['lecturer@uni-a.test', 'researcher@uni-a.test']));
    const c = await tickets.create(r, { type: TicketType.SERVICE_REQUEST, subject: equip[i][0], description: equip[i][1], categoryId: A.catIds['Equipment Request'].id });
    await step(new Date(t0.getTime() + MIN));
    const decide = async (who: TenantContext, decision: 'APPROVED' | 'REJECTED', after: number, reason: string) => {
      clock.set(new Date(t0.getTime() + after));
      const d = await tickets.detail(who, c.id);
      const id = (d.approvals as any[]).find((a) => a.state === 'PENDING')?.id;
      if (id) await workflows.decide(who, c.id, id, { decision, reason, version: d.version });
    };
    if (i <= 2) { await decide(itMgr, 'APPROVED', 3 * HOUR, 'Technically justified'); await decide(finMgr, 'APPROVED', 20 * HOUR, 'Budget confirmed'); }
    else if (i === 3) { await decide(itMgr, 'APPROVED', 2 * HOUR, 'Fine from IT side'); await decide(finMgr, 'REJECTED', 26 * HOUR, 'No budget left this quarter'); }
    else if (i === 4) { await decide(itMgr, 'APPROVED', 4 * HOUR, 'Approved by IT'); } // waiting for finance
    // i === 5 stays pending at step 1
  }
  // Publish v2 of the workflow: existing tickets keep v1.
  await workflows.updateDraft(A.admin, wf.id, { steps: [
    { name: 'IT manager technical review', approverRole: MembershipRole.DEPT_MANAGER, approverDepartmentId: A.deptIds['IT'] },
    { name: 'Finance budget approval', approverRole: MembershipRole.DEPT_MANAGER, approverDepartmentId: A.deptIds['Finance'] },
  ] });
  clock.set(new Date(NOW.getTime() - 2 * DAY));
  await workflows.publish(A.admin, wf.id);

  // Seeded overdue ticket: URGENT, assigned, no response for 6 hours.
  {
    const t0 = new Date(NOW.getTime() - 6 * HOUR);
    clock.set(t0);
    const r = await ctx(A.org.id, 'student@uni-a.test');
    const c = await tickets.create(r, { type: TicketType.COMPLAINT, subject: 'Exam portal down before online exam', description: 'The online exam portal shows a server error and the exam starts this afternoon for 200 students.', categoryId: A.catIds['IT Support'].id });
    await step(new Date(t0.getTime() + MIN));
    clock.set(new Date(t0.getTime() + 5 * MIN));
    const t = await reload(c.id);
    if (t.priority !== TicketPriority.URGENT) await tickets.triage(itMgr, c.id, { priority: TicketPriority.URGENT, version: t.version, reason: 'Exam impact' });
  }

  // ---- Company B: ~20 tickets ----
  const bizRequesters = ['employee@company-b.test', 'contractor@resolvedesk.test'];
  const bizData = dataset.filter((e: any) => ['IT', 'FACILITIES', 'FINANCE', 'HR', 'SECURITY'].includes(e.label));
  const btimes = Array.from({ length: 20 }, () => START.getTime() + 5 * DAY + rand() * 39 * DAY).sort((a, b) => a - b);
  for (const ts of btimes) await lifecycle(B, bizPeople, bizRequesters, new Date(ts), { text: pick(bizData) });

  clock.set(null);
  await worker.processBatch(200);
  const [counts] = await ds.query(`SELECT (SELECT COUNT(*) FROM tickets)::int AS tickets, (SELECT COUNT(*) FROM feedback)::int AS feedback,
    (SELECT COUNT(*) FROM ai_predictions)::int AS predictions, (SELECT COUNT(*) FROM ticket_approvals)::int AS approvals, (SELECT COUNT(*) FROM audit_logs)::int AS audit`);
  const byStatus = await ds.query(`SELECT o.slug, t.status, COUNT(*)::int AS n FROM tickets t JOIN organizations o ON o.id = t.organization_id GROUP BY 1,2 ORDER BY 1,2`);
  console.log('Seed complete', counts);
  console.table(byStatus);
  console.log(`All demo accounts use password: ${DEMO_PASSWORD}`);
  await app.close();
}

main().catch((e) => { console.error(e); process.exit(1); });
