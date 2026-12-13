/* Generates ai/dataset/tickets.jsonl from hand-written seeds. Run: npm run ai:dataset */
import * as fs from 'fs';
import * as path from 'path';
import { mulberry32 } from '../text-classifier';
import { NEUTRAL_PREFIXES, NEUTRAL_SUFFIXES, RELAXED_MODS, SEEDS, Seed, URGENT_MODS } from './seeds';
import { LOCATIONS, TEMPLATES } from './templates';

const PRIORITIES = ['LOW', 'MEDIUM', 'HIGH', 'URGENT'];
const rand = mulberry32(2026);
const pick = <T>(arr: T[]) => arr[Math.floor(rand() * arr.length)];

export interface Example { id: string; seed: string; label: string; priority: string; subject: string; description: string; variant: string; source: 'handwritten' | 'template' }

// Compositional seeds: 30 distinct object/problem combinations per department.
const generated: Record<string, Seed[]> = {};
for (const [label, t] of Object.entries(TEMPLATES)) {
  const used = new Set<string>();
  generated[label] = [];
  while (generated[label].length < 30) {
    const o = pick(t.objects), pr = pick(t.problems);
    if (used.has(o + pr)) continue;
    used.add(o + pr);
    const loc = pick(LOCATIONS);
    const subject = `${o[0].toUpperCase()}${o.slice(1)} ${pr}`.slice(0, 80);
    const description = `The ${o} ${loc ? loc + ' ' : ''}${pr}`;
    generated[label].push([subject, description, 1]); // MEDIUM base; urgency comes from wording variants
  }
}

const out: Example[] = [];
const sources: [string, Seed[], 'handwritten' | 'template'][] = [
  ...Object.entries(SEEDS).map(([l, s]) => [l, s, 'handwritten'] as [string, Seed[], 'handwritten']),
  ...Object.entries(generated).map(([l, s]) => [l, s, 'template'] as [string, Seed[], 'template']),
];
for (const [label, seeds, source] of sources) {
  seeds.forEach(([subject, description, base], si) => {
    const seedId = `${label}-${source === 'template' ? 't' : 'h'}${si}`;
    const variants: { kind: string; p: number; text: string }[] = [{ kind: 'neutral', p: base, text: description + '.' }];
    if (label !== 'OTHER') {
      if (base < 3) variants.push({ kind: 'urgent', p: base + 1, text: `${description}. ${pick(URGENT_MODS)}` });
      if (base > 0 && base < 3 && rand() < 0.6) variants.push({ kind: 'relaxed', p: base - 1, text: `${description}. ${pick(RELAXED_MODS)}` });
      if (base === 3) variants.push({ kind: 'urgent', p: 3, text: `${description}. ${pick(URGENT_MODS)}` });
    } else {
      variants.push({ kind: 'neutral2', p: 0, text: `${description}. ${pick(RELAXED_MODS)}` });
    }
    variants.forEach((v, vi) => {
      const subj = vi === 0 ? subject : rand() < 0.5 ? subject : subject.toLowerCase();
      const desc = [pick(NEUTRAL_PREFIXES), v.text, pick(NEUTRAL_SUFFIXES)].filter(Boolean).join(' ');
      out.push({ id: `${seedId}-${vi}`, seed: seedId, label, priority: PRIORITIES[v.p], subject: subj, description: desc, variant: v.kind, source });
    });
  });
}

const file = path.resolve(__dirname, '../../../../ai/dataset/tickets.jsonl');
fs.mkdirSync(path.dirname(file), { recursive: true });
fs.writeFileSync(file, out.map((e) => JSON.stringify(e)).join('\n') + '\n');
const byLabel = out.reduce<Record<string, number>>((a, e) => ({ ...a, [e.label]: (a[e.label] ?? 0) + 1 }), {});
console.log(`Wrote ${out.length} examples to ${file}`, byLabel);
