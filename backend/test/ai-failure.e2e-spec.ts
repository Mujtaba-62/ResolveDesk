import { AiTriageService } from '../src/modules/ai/ai-triage.service';
import { ClassifierOutput, TicketClassifier } from '../src/modules/ai/classifier.adapter';
import { buildFixture, createTestApp, Fixture, TestCtx, ticketBody } from './helpers';

jest.setTimeout(60000);

class FlakyClassifier extends TicketClassifier {
  modelVersion = 'stub';
  mode: 'timeout' | 'invalid' | 'throw' | 'ok' = 'timeout';
  async classify(): Promise<ClassifierOutput> {
    if (this.mode === 'timeout') return new Promise((r) => setTimeout(() => r({ label: 'IT', labelConfidence: 0.99, priority: 'LOW', priorityConfidence: 0.99, rationale: '', modelVersion: 'stub' }), 5000));
    if (this.mode === 'invalid') return { label: 'MARKETING', labelConfidence: 0.99, priority: 'LOW', priorityConfidence: 0.9, rationale: '', modelVersion: 'stub' };
    if (this.mode === 'throw') throw new Error('provider down');
    return { label: 'IT', labelConfidence: 0.99, priority: 'URGENT', priorityConfidence: 0.95, rationale: 'stub', modelVersion: 'stub' };
  }
}

let t: TestCtx; let f: Fixture; const stub = new FlakyClassifier();
beforeAll(async () => { process.env.AI_TIMEOUT_MS = '100'; t = await createTestApp({ classifier: stub }); f = await buildFixture(t); });
afterAll(async () => { await t.app.close(); delete process.env.AI_TIMEOUT_MS; });

describe('AI failure behaviour (P09 safety)', () => {
  it.each(['timeout', 'invalid', 'throw'] as const)('%s: ticket stays available for manual triage', async (mode) => {
    stub.mode = mode;
    const tk = (await t.as('req@a.test').post(`/organizations/${f.orgA}/tickets`, ticketBody()).expect(201)).body;
    while ((await t.worker.processBatch(100)) > 0);
    const d = (await t.as('admin@a.test').get(`/organizations/${f.orgA}/tickets/${tk.id}`).expect(200)).body;
    expect(d.status).toBe('OPEN');
    expect(d.triageStatus).toBe('FAILED');
    expect(d.priority).toBe('MEDIUM');
    const p = (await t.ds.query(`SELECT status, error FROM ai_predictions WHERE ticket_id = $1`, [tk.id]))[0];
    expect(p.status).toBe('FAILED');
    const n = await t.ds.query(`SELECT 1 FROM notifications WHERE ticket_id = $1 AND type = 'MANUAL_TRIAGE'`, [tk.id]);
    expect(n.length).toBeGreaterThan(0);
    // Requester still sees their ticket.
    await t.as('req@a.test').get(`/organizations/${f.orgA}/tickets/${tk.id}`).expect(200);
  });

  it('stale predictions stay advisory', async () => {
    stub.mode = 'ok';
    const tk = (await t.as('req@a.test').post(`/organizations/${f.orgA}/tickets`, ticketBody()).expect(201)).body;
    // A manager changes the ticket before the AI result is applied.
    const svc = t.app.get(AiTriageService);
    const orig: any = stub.classify.bind(stub);
    (stub as any).classify = async (i: any) => { await t.ds.query(`UPDATE tickets SET version = version + 1 WHERE id = $1`, [tk.id]); return orig(i); };
    await svc.process(tk.id, f.orgA);
    stub.classify = orig;
    const p = (await t.ds.query(`SELECT status FROM ai_predictions WHERE ticket_id = $1`, [tk.id]))[0];
    expect(p.status).toBe('STALE');
    const d = (await t.as('admin@a.test').get(`/organizations/${f.orgA}/tickets/${tk.id}`).expect(200)).body;
    expect(d.category).toBeNull();
  });

  it('never downgrades or overrides a human-set priority, and alerts on URGENT', async () => {
    stub.mode = 'ok';
    const tk = (await t.as('req@a.test').post(`/organizations/${f.orgA}/tickets`, ticketBody({ categoryId: f.cat.IT })).expect(201)).body;
    let d = (await t.as('admin@a.test').get(`/organizations/${f.orgA}/tickets/${tk.id}`).expect(200)).body;
    await t.as('admin@a.test').post(`/organizations/${f.orgA}/tickets/${tk.id}/triage`, { priority: 'LOW', version: d.version }).expect(200);
    while ((await t.worker.processBatch(100)) > 0);
    d = (await t.as('admin@a.test').get(`/organizations/${f.orgA}/tickets/${tk.id}`).expect(200)).body;
    expect(d.priority).toBe('LOW');
    const n = await t.ds.query(`SELECT 1 FROM notifications WHERE ticket_id = $1 AND type = 'URGENT_SUGGESTED'`, [tk.id]);
    expect(n.length).toBeGreaterThan(0);
  });
});
