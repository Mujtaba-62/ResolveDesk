import { Injectable, Logger } from '@nestjs/common';
import * as fs from 'fs';
import * as path from 'path';
import { SoftmaxRegression, TfidfVectorizer, TriageModel } from './text-classifier';

export interface ClassifierInput { subject: string; description: string; allowedLabels: string[] }
export interface ClassifierOutput {
  label: string | null;          // null when OTHER / out of domain
  labelConfidence: number;
  priority: string;
  priorityConfidence: number;
  rationale: string;
  modelVersion: string;
}

/** Provider-agnostic adapter so tests (or a hosted API) can replace the local model. */
export abstract class TicketClassifier {
  abstract readonly modelVersion: string;
  abstract classify(input: ClassifierInput): Promise<ClassifierOutput>;
}

export const OUT_OF_DOMAIN = 'OTHER';

@Injectable()
export class LocalTfidfClassifier extends TicketClassifier {
  private readonly logger = new Logger('AI');
  private model: TriageModel | null = null;
  private vec!: TfidfVectorizer;
  private cat!: SoftmaxRegression;
  private pri!: SoftmaxRegression;

  constructor() { super(); this.load(); }

  private load() {
    const file = process.env.AI_MODEL_PATH ?? path.join(__dirname, 'model', 'model.json');
    try {
      this.model = JSON.parse(fs.readFileSync(file, 'utf8')) as TriageModel;
      this.vec = TfidfVectorizer.from(this.model.vectorizer);
      this.cat = SoftmaxRegression.from(this.model.category);
      this.pri = SoftmaxRegression.from(this.model.priority);
      this.logger.log(`Loaded triage model ${this.model.version} (${this.vec.size} features)`);
    } catch (e) {
      this.logger.error(`Triage model unavailable at ${file}: ${(e as Error).message}`);
      this.model = null;
    }
  }

  get modelVersion() { return this.model?.version ?? 'unavailable'; }
  get thresholds() { return this.model?.thresholds ?? { routing: 0.8, priority: 0.7 }; }

  async classify(input: ClassifierInput): Promise<ClassifierOutput> {
    if (!this.model) throw new Error('MODEL_UNAVAILABLE');
    // Complaint text is treated purely as data: it only becomes feature counts.
    const text = `${input.subject}. ${input.subject}. ${input.description}`;
    const x = this.vec.transform(text);
    const pc = this.cat.probaVec(x);
    // Restrict to the organisation's allowed labels (+ OTHER) and renormalise.
    const allowed = new Set([...input.allowedLabels, OUT_OF_DOMAIN]);
    const masked = pc.map((p, i) => (allowed.has(this.cat.labels[i]) ? p : 0));
    const sum = masked.reduce((a, b) => a + b, 0) || 1;
    const norm = masked.map((p) => p / sum);
    const ci = norm.indexOf(Math.max(...norm));
    const pp = this.pri.probaVec(x);
    const pi = pp.indexOf(Math.max(...pp));
    const vocabInv = Object.entries(this.model.vectorizer.vocab).reduce<Record<number, string>>((a, [k, v]) => ((a[v] = k), a), {});
    const terms = this.cat.topFeatures(x, ci, 3).map((f) => vocabInv[f]?.replace(/^p:/, '').replace('_', ' ')).filter(Boolean);
    const label = this.cat.labels[ci];
    return {
      label: label === OUT_OF_DOMAIN ? null : label,
      labelConfidence: norm[ci],
      priority: this.pri.labels[pi],
      priorityConfidence: pp[pi],
      rationale: terms.length ? `Key terms: ${terms.join(', ')}` : 'No strong indicative terms',
      modelVersion: this.model.version,
    };
  }
}
