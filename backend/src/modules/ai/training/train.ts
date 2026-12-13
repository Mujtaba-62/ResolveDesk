/*
 * Trains and evaluates the ResolveDesk triage model. Run: npm run ai:train
 *  - Split by seed (no near-duplicate leakage): 70% train / 15% validation / 15% test, stratified per label.
 *  - Hyperparameters and the routing threshold are chosen on validation only.
 *  - Final model is refit on train+validation, then evaluated once on the untouched test split.
 * Outputs: src/modules/ai/model/model.json and ../docs/ai-evaluation.md (+ JSON).
 */
import * as fs from 'fs';
import * as path from 'path';
import { mulberry32, SoftmaxRegression, TfidfVectorizer, TriageModel } from '../text-classifier';
import { classReport, confusion } from './metrics';

interface Ex { id: string; seed: string; label: string; priority: string; subject: string; description: string; source: string }

const ROOT = path.resolve(__dirname, '../../../..');
const data: Ex[] = fs.readFileSync(path.join(ROOT, 'ai/dataset/tickets.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
const CATS = ['IT', 'FACILITIES', 'FINANCE', 'HR', 'ADMINISTRATION', 'SECURITY', 'OTHER'];
const PRIOS = ['LOW', 'MEDIUM', 'HIGH', 'URGENT'];
const text = (e: Ex) => `${e.subject}. ${e.subject}. ${e.description}`; // subject weighted x2

// ---- grouped, stratified split ----
const rand = mulberry32(7);
const split: Record<string, 'train' | 'val' | 'test'> = {};
for (const label of CATS) {
  const seeds = [...new Set(data.filter((e) => e.label === label).map((e) => e.seed))];
  for (let i = seeds.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [seeds[i], seeds[j]] = [seeds[j], seeds[i]]; }
  const nTest = Math.max(1, Math.round(seeds.length * 0.15));
  const nVal = Math.max(1, Math.round(seeds.length * 0.15));
  seeds.forEach((s, i) => (split[s] = i < nTest ? 'test' : i < nTest + nVal ? 'val' : 'train'));
}
const part = (p: string) => data.filter((e) => split[e.seed] === p);
const train = part('train'), val = part('val'), test = part('test');

function fit(rows: Ex[], l2: number) {
  const vec = new TfidfVectorizer().fit(rows.map(text), 1);
  const X = rows.map((r) => vec.transform(text(r)));
  const cat = new SoftmaxRegression().train(X, rows.map((r) => r.label), CATS, vec.size, { l2, epochs: 150 });
  const pri = new SoftmaxRegression().train(X, rows.map((r) => r.priority), PRIOS, vec.size, { l2, epochs: 150 });
  return { vec, cat, pri };
}

function predict(m: ReturnType<typeof fit>, rows: Ex[]) {
  return rows.map((r) => {
    const x = m.vec.transform(text(r));
    const pc = m.cat.probaVec(x), pp = m.pri.probaVec(x);
    const ci = pc.indexOf(Math.max(...pc)), pi = pp.indexOf(Math.max(...pp));
    return { cat: CATS[ci], catConf: pc[ci], pri: PRIOS[pi], priConf: pp[pi] };
  });
}

// ---- model selection on validation ----
const grid = [1e-4, 5e-4, 1e-3, 3e-3];
const selection = grid.map((l2) => {
  const m = fit(train, l2);
  const p = predict(m, val);
  const c = classReport(CATS, val.map((v) => v.label), p.map((x) => x.cat));
  const pr = classReport(PRIOS, val.map((v) => v.priority), p.map((x) => x.pri));
  return { l2, catMacroF1: c.macroF1, priMacroF1: pr.macroF1, score: c.macroF1 + 0.5 * pr.macroF1, preds: p };
});
const best = selection.reduce((a, b) => (b.score > a.score ? b : a));
// Temperature scaling fitted on validation with the train-only model.
const calibModel = fit(train, best.l2);
const valX = val.map((r) => calibModel.vec.transform(text(r)));
const catCal = calibModel.cat.calibrate(valX, val.map((r) => r.label));
const priCal = calibModel.pri.calibrate(valX, val.map((r) => r.priority));
best.preds = predict(calibModel, val);

// Routing threshold: lowest threshold whose auto-routed precision on validation is >= 0.95 (fallback 0.80).
function routingStats(preds: { cat: string; catConf: number }[], rows: Ex[], thr: number) {
  const routed = preds.map((p, i) => ({ p, t: rows[i].label })).filter(({ p }) => p.cat !== 'OTHER' && p.catConf >= thr);
  const correct = routed.filter(({ p, t }) => p.cat === t).length;
  return { threshold: thr, coverage: routed.length / rows.length, precision: routed.length ? correct / routed.length : 1, routed: routed.length };
}
const thresholds = [0.5, 0.55, 0.6, 0.65, 0.7, 0.75, 0.8, 0.85, 0.9];
const valCurve = thresholds.map((t) => routingStats(best.preds, val, t));
const chosen = valCurve.find((s) => s.precision >= 0.95 && s.routed >= 3);
const routingThreshold = chosen ? Math.max(chosen.threshold, 0.6) : 0.8;

// ---- final fit on train+val, single evaluation on test ----
const finalModel = fit([...train, ...val], best.l2);
finalModel.cat.temperature = catCal.t;
finalModel.pri.temperature = priCal.t;
const t0 = process.hrtime.bigint();
const testPreds = predict(finalModel, test);
const latencyMs = Number(process.hrtime.bigint() - t0) / 1e6 / test.length;
const catRep = classReport(CATS, test.map((e) => e.label), testPreds.map((p) => p.cat));
const priRep = classReport(PRIOS, test.map((e) => e.priority), testPreds.map((p) => p.pri));
const catCm = confusion(CATS, test.map((e) => e.label), testPreds.map((p) => p.cat));
const priCm = confusion(PRIOS, test.map((e) => e.priority), testPreds.map((p) => p.pri));
const urgentRecall = priRep.per.find((p) => p.label === 'URGENT')!.recall;
// "Urgent caught" = urgent tickets predicted HIGH or URGENT (what would trigger review).
const urgentTotal = test.filter((e) => e.priority === 'URGENT');
const urgentFlagged = urgentTotal.filter((e) => ['HIGH', 'URGENT'].includes(testPreds[test.indexOf(e)].pri)).length;
const hwIdx = test.map((e, i) => (e.source === 'handwritten' ? i : -1)).filter((i) => i >= 0);
const hwRep = classReport(CATS, hwIdx.map((i) => test[i].label), hwIdx.map((i) => testPreds[i].cat));
const testCurve = thresholds.map((t) => routingStats(testPreds, test, t));
const atChosen = routingStats(testPreds, test, routingThreshold);

const version = `tfidf-logreg-${new Date().toISOString().slice(0, 10)}-l2_${best.l2}`;
const model: TriageModel = {
  version, trainedAt: new Date().toISOString(), vectorizer: finalModel.vec.toJSON(), category: finalModel.cat.toJSON(), priority: finalModel.pri.toJSON(),
  thresholds: { routing: routingThreshold, priority: 0.7 },
};
fs.writeFileSync(path.join(__dirname, '../model/model.json'), JSON.stringify(model));

const pct = (x: number) => (x * 100).toFixed(1) + '%';
const table = (labels: string[], cm: number[][]) => `| true \\ pred | ${labels.join(' | ')} |\n|---|${labels.map(() => '---').join('|')}|\n` + cm.map((r, i) => `| **${labels[i]}** | ${r.join(' | ')} |`).join('\n');
const report = `# AI triage model evaluation

Generated by \`npm run ai:train\` on ${new Date().toISOString()}. Model version: \`${version}\`.

## Approach
- **Provider:** local, no external API and no API key (adapter \`LocalTfidfClassifier\`, \`AI_PROVIDER=local\`).
- **Features:** TF-IDF over unigrams and bigrams (light stemming, stop-word removal, sublinear TF, L2 normalisation). Subject is weighted twice.
- **Models:** two multinomial logistic regressions (softmax) sharing the features: one for category (6 departments + OTHER for out-of-domain), one for priority (LOW/MEDIUM/HIGH/URGENT). Mini-batch gradient descent, L2 regularisation, balanced class weights, fixed random seed.
- **Confidence:** softmax probability after temperature scaling on validation data. It is better calibrated than raw scores but still not a guarantee, so auto-routing uses a threshold tuned on validation data.

## Dataset
- ${data.length} synthetic, clearly fictional tickets from ${new Set(data.map((d) => d.seed)).size} seeds: ${new Set(data.filter((d) => d.source === 'handwritten').map((d) => d.seed)).size} hand-written complaints plus ${new Set(data.filter((d) => d.source === 'template').map((d) => d.seed)).size} compositional department templates (object x problem x location) (\`backend/ai/dataset/tickets.jsonl\`, generator in \`src/modules/ai/training\`).
- Each seed yields 2-3 variants (neutral, urgent wording, relaxed wording), so priority depends on the wording, not only the topic. Out-of-domain examples are labelled OTHER.
- **Split by seed** so variants of the same complaint never appear in two splits: train ${train.length}, validation ${val.length}, test ${test.length} examples.
- Category counts: ${CATS.map((c) => `${c} ${data.filter((d) => d.label === c).length}`).join(', ')}.

## Model selection (validation only)
| L2 | category macro F1 | priority macro F1 |
|---|---|---|
${selection.map((s) => `| ${s.l2} | ${s.catMacroF1.toFixed(3)} | ${s.priMacroF1.toFixed(3)} |`).join('\n')}

Selected L2 = ${best.l2}. Temperature scaling (fitted on validation by minimising log-loss): category T = ${catCal.t}, priority T = ${priCal.t}. Routing threshold chosen on validation: **${routingThreshold}** (lowest threshold with >= 95% precision on auto-routed tickets; floor 0.6, fallback 0.8).

Validation routing curve: ${valCurve.map((s) => `${s.threshold}: coverage ${pct(s.coverage)}, precision ${pct(s.precision)}`).join('; ')}.

## Held-out test results (final model, evaluated once)
| Metric | Value |
|---|---|
| Category accuracy | ${pct(catRep.accuracy)} |
| Category macro F1 | ${catRep.macroF1.toFixed(3)} |
| Category accuracy, hand-written seeds only (harder, n=${hwIdx.length}) | ${pct(hwRep.accuracy)} (macro F1 ${hwRep.macroF1.toFixed(3)}) |
| Priority accuracy | ${pct(priRep.accuracy)} |
| Priority macro F1 | ${priRep.macroF1.toFixed(3)} |
| Urgent recall (exact URGENT) | ${pct(urgentRecall)} |
| Urgent tickets flagged HIGH or URGENT | ${urgentFlagged}/${urgentTotal.length} |
| Auto-route coverage at threshold ${routingThreshold} | ${pct(atChosen.coverage)} |
| Auto-route precision at threshold ${routingThreshold} | ${pct(atChosen.precision)} |
| Mean inference latency | ${latencyMs.toFixed(2)} ms per ticket |
| Failure rate (exceptions / invalid output) | 0% (local model; runtime failures fall back to manual triage) |

### Per-class category metrics
| Class | Precision | Recall | F1 | Support |
|---|---|---|---|---|
${catRep.per.map((p) => `| ${p.label} | ${p.precision.toFixed(2)} | ${p.recall.toFixed(2)} | ${p.f1.toFixed(2)} | ${p.support} |`).join('\n')}

### Category confusion matrix
${table(CATS, catCm)}

### Priority confusion matrix
${table(PRIOS, priCm)}

### Test routing curve
| Threshold | Coverage | Precision |
|---|---|---|
${testCurve.map((s) => `| ${s.threshold} | ${pct(s.coverage)} | ${pct(s.precision)} |`).join('\n')}

## Limitations
- Template-generated tickets share department vocabulary across splits (realistic, but easier); the hand-written-only row shows performance on wording the model has not seen.
- Data is synthetic and small (${data.length} examples); scores on real complaints will be lower. The spec's 0.75 macro F1 target is for held-out synthetic data and is not a production guarantee.
- English only. Short, vague or multi-topic tickets get low confidence and go to manual triage by design.
- Priority depends heavily on urgency wording; a calm description of a serious problem may be under-prioritised, which is why the system never downgrades a human-set priority and alerts managers on URGENT suggestions.
- Predictions and overrides are stored for analysis, not used for automatic retraining.
`;
fs.mkdirSync(path.join(ROOT, '../docs'), { recursive: true });
fs.writeFileSync(path.join(ROOT, '../docs/ai-evaluation.md'), report);
fs.writeFileSync(path.join(ROOT, 'ai/evaluation.json'), JSON.stringify({ version, split: { train: train.length, val: val.length, test: test.length }, selection: selection.map(({ preds, ...s }) => s), routingThreshold, test: { category: catRep, priority: priRep, urgentRecall, handwrittenOnly: hwRep, urgentFlagged, urgentTotal: urgentTotal.length, latencyMs, routing: atChosen } }, null, 2));
console.log(`model ${version}: category acc ${pct(catRep.accuracy)} macroF1 ${catRep.macroF1.toFixed(3)} | priority acc ${pct(priRep.accuracy)} macroF1 ${priRep.macroF1.toFixed(3)} | urgent recall ${pct(urgentRecall)} | handwritten acc ${pct(hwRep.accuracy)} | routing thr ${routingThreshold} coverage ${pct(atChosen.coverage)} precision ${pct(atChosen.precision)}`);
