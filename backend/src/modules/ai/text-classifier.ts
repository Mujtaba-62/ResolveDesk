/**
 * Small, dependency-free text classification toolkit:
 * TF-IDF (unigrams + bigrams, sublinear tf, L2-normalised) feeding a
 * multinomial logistic regression trained with mini-batch gradient descent
 * and L2 regularisation. Used for both category and priority prediction.
 */

const STOP = new Set(('a an and are as at be been but by can could did do does for from had has have he her his i if in into is it its just me my no not of on or our please so some than that the their them then there these they this to too us was we were what when which who will with would you your hi hello dear thanks thank regards team ' +
  'am also any been being get got here how know let like many more most much need one only other out over said same should still such take very want way well').split(' '));

export function stem(w: string): string {
  if (w.length > 5 && w.endsWith('ing')) return w.slice(0, -3);
  if (w.length > 4 && w.endsWith('ed')) return w.slice(0, -2);
  if (w.length > 4 && w.endsWith('ies')) return w.slice(0, -3) + 'y';
  if (w.length > 3 && w.endsWith('s') && !w.endsWith('ss')) return w.slice(0, -1);
  return w;
}

export function tokenize(text: string): string[] {
  return text.toLowerCase().replace(/[^a-z0-9]+/g, ' ').split(' ').filter((w) => w.length >= 2 && !STOP.has(w)).map(stem);
}

export function ngrams(tokens: string[]): string[] {
  const out = [...tokens];
  for (let i = 0; i + 1 < tokens.length; i++) out.push(tokens[i] + '_' + tokens[i + 1]);
  // Word-prefix features generalise across inflections (print/printer/printing).
  for (const t of tokens) if (t.length > 5) out.push('p:' + t.slice(0, 5));
  return out;
}

export type SparseVec = Map<number, number>;

export interface VectorizerState { vocab: Record<string, number>; idf: number[] }

export class TfidfVectorizer {
  vocab: Record<string, number> = {};
  idf: number[] = [];

  static from(state: VectorizerState) { const v = new TfidfVectorizer(); v.vocab = state.vocab; v.idf = state.idf; return v; }
  toJSON(): VectorizerState { return { vocab: this.vocab, idf: this.idf.map((x) => Math.round(x * 1e5) / 1e5) }; }

  fit(docs: string[], minDf = 1) {
    const df = new Map<string, number>();
    for (const d of docs) for (const term of new Set(ngrams(tokenize(d)))) df.set(term, (df.get(term) ?? 0) + 1);
    const terms = [...df.entries()].filter(([, c]) => c >= minDf).map(([t]) => t).sort();
    this.vocab = {}; terms.forEach((t, i) => (this.vocab[t] = i));
    const n = docs.length;
    this.idf = terms.map((t) => Math.log((1 + n) / (1 + (df.get(t) ?? 0))) + 1);
    return this;
  }

  get size() { return this.idf.length; }

  transform(doc: string): SparseVec {
    const tf = new Map<number, number>();
    for (const term of ngrams(tokenize(doc))) {
      const idx = this.vocab[term];
      if (idx !== undefined) tf.set(idx, (tf.get(idx) ?? 0) + 1);
    }
    const v: SparseVec = new Map();
    let norm = 0;
    for (const [i, c] of tf) { const w = (1 + Math.log(c)) * this.idf[i]; v.set(i, w); norm += w * w; }
    norm = Math.sqrt(norm) || 1;
    for (const [i, w] of v) v.set(i, w / norm);
    return v;
  }
}

/** Deterministic PRNG so training is reproducible. */
export function mulberry32(seed: number) {
  return () => { seed |= 0; seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

export interface SoftmaxState { labels: string[]; weights: number[][]; bias: number[]; temperature?: number }

export class SoftmaxRegression {
  labels: string[] = [];
  weights: number[][] = []; // [class][feature]
  bias: number[] = [];
  /** Temperature from post-hoc calibration on validation data (1 = uncalibrated). */
  temperature = 1;

  static from(s: SoftmaxState) { const m = new SoftmaxRegression(); m.labels = s.labels; m.weights = s.weights; m.bias = s.bias; m.temperature = s.temperature ?? 1; return m; }
  toJSON(): SoftmaxState { const r = (x: number) => Math.round(x * 1e5) / 1e5; return { labels: this.labels, weights: this.weights.map((w) => w.map(r)), bias: this.bias.map(r), temperature: this.temperature }; }

  /** Temperature scaling: pick T minimising negative log-likelihood on held-out data. */
  calibrate(X: SparseVec[], y: string[]) {
    let best = { t: 1, nll: Infinity };
    for (let t = 0.05; t <= 3.0001; t += 0.05) {
      let nll = 0;
      X.forEach((x, i) => { const p = this.probaVec(x, t); nll -= Math.log(Math.max(p[this.labels.indexOf(y[i])], 1e-12)); });
      if (nll < best.nll) best = { t: Math.round(t * 100) / 100, nll };
    }
    this.temperature = best.t;
    return best;
  }

  train(X: SparseVec[], y: string[], labels: string[], dims: number, opts: { epochs?: number; lr?: number; l2?: number; batch?: number; seed?: number; classWeight?: boolean } = {}) {
    const { epochs = 120, lr = 0.8, l2 = 1e-3, batch = 16, seed = 42, classWeight = true } = opts;
    this.labels = labels;
    const K = labels.length;
    this.weights = Array.from({ length: K }, () => new Array(dims).fill(0));
    this.bias = new Array(K).fill(0);
    const yi = y.map((l) => labels.indexOf(l));
    const counts = labels.map((_, k) => yi.filter((v) => v === k).length);
    const cw = labels.map((_, k) => (classWeight && counts[k] > 0 ? yi.length / (K * counts[k]) : 1));
    const rand = mulberry32(seed);
    const idx = X.map((_, i) => i);
    for (let ep = 0; ep < epochs; ep++) {
      for (let i = idx.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [idx[i], idx[j]] = [idx[j], idx[i]]; }
      const rate = lr / (1 + ep * 0.02);
      for (let s = 0; s < idx.length; s += batch) {
        const part = idx.slice(s, s + batch);
        const gW = new Map<number, number[]>();
        const gB = new Array(K).fill(0);
        for (const i of part) {
          const p = this.probaVec(X[i], 1);
          for (let k = 0; k < K; k++) {
            const g = (p[k] - (yi[i] === k ? 1 : 0)) * cw[yi[i]];
            gB[k] += g;
            for (const [f, v] of X[i]) { let arr = gW.get(f); if (!arr) { arr = new Array(K).fill(0); gW.set(f, arr); } arr[k] += g * v; }
          }
        }
        const scale = rate / part.length;
        for (const [f, arr] of gW) for (let k = 0; k < K; k++) this.weights[k][f] -= scale * arr[k];
        for (let k = 0; k < K; k++) this.bias[k] -= scale * gB[k];
        // L2 shrinkage (weight decay) applied lazily to all weights once per batch.
        if (l2 > 0) { const decay = 1 - rate * l2; for (let k = 0; k < K; k++) { const w = this.weights[k]; for (let f = 0; f < dims; f++) w[f] *= decay; } }
      }
    }
    return this;
  }

  scores(x: SparseVec): number[] {
    return this.labels.map((_, k) => { let s = this.bias[k]; for (const [f, v] of x) s += this.weights[k][f] * v; return s; });
  }

  probaVec(x: SparseVec, temperature = this.temperature): number[] {
    const z = this.scores(x).map((v) => v / temperature);
    const m = Math.max(...z);
    const e = z.map((v) => Math.exp(v - m));
    const sum = e.reduce((a, b) => a + b, 0);
    return e.map((v) => v / sum);
  }

  /** Top contributing features for class k (for a short rationale). */
  topFeatures(x: SparseVec, k: number, n = 3): number[] {
    return [...x.entries()].map(([f, v]) => [f, this.weights[k][f] * v] as const).filter(([, c]) => c > 0).sort((a, b) => b[1] - a[1]).slice(0, n).map(([f]) => f);
  }
}

export interface TriageModel {
  version: string;
  trainedAt: string;
  vectorizer: VectorizerState;
  category: SoftmaxState;
  priority: SoftmaxState;
  thresholds: { routing: number; priority: number };
}
