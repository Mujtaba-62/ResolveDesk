import { validatePrediction, withTimeout } from './ai-triage.service';
import { LocalTfidfClassifier } from './classifier.adapter';
import { classReport } from './training/metrics';
import { tokenize } from './text-classifier';

describe('AI triage', () => {
  const clf = new LocalTfidfClassifier();
  const all = ['IT', 'FACILITIES', 'FINANCE', 'HR', 'ADMINISTRATION', 'SECURITY'];

  it('loads the trained model', () => expect(clf.modelVersion).toMatch(/^tfidf-logreg-/));

  it('predicts plausible categories for clear complaints (real inference)', async () => {
    const wifi = await clf.classify({ subject: 'Wi-Fi unavailable', description: 'Internet has been unavailable in the lab since morning.', allowedLabels: all });
    expect(wifi.label).toBe('IT');
    const leak = await clf.classify({ subject: 'Water leaking', description: 'Water is leaking from the ceiling in the library and the carpet is wet.', allowedLabels: all });
    expect(leak.label).toBe('FACILITIES');
    expect(leak.labelConfidence).toBeGreaterThan(0);
    expect(leak.labelConfidence).toBeLessThanOrEqual(1);
  });

  it('restricts predictions to the organisation allowlist', async () => {
    const r = await clf.classify({ subject: 'Salary not paid', description: 'My salary for this month has not arrived in my bank account.', allowedLabels: ['IT', 'FACILITIES'] });
    expect([null, 'IT', 'FACILITIES']).toContain(r.label);
  });

  it('validates provider output against allowlists', () => {
    const ok = { label: 'IT', labelConfidence: 0.9, priority: 'HIGH', priorityConfidence: 0.5, rationale: '', modelVersion: 'v' };
    expect(validatePrediction(ok, ['IT'])).toBeNull();
    expect(validatePrediction({ ...ok, label: 'MARKETING' }, ['IT'])).toBe('UNKNOWN_CATEGORY');
    expect(validatePrediction({ ...ok, priority: 'CRITICAL' }, ['IT'])).toBe('UNKNOWN_PRIORITY');
    expect(validatePrediction({ ...ok, labelConfidence: NaN }, ['IT'])).toBe('INVALID_CONFIDENCE');
    expect(validatePrediction(null as any, ['IT'])).toBe('INVALID_OUTPUT');
  });

  it('times out slow providers', async () => {
    await expect(withTimeout(new Promise((r) => setTimeout(r, 200)), 20)).rejects.toThrow('AI_TIMEOUT');
  });

  it('tokenizer drops stop words and stems', () => expect(tokenize('The printers are printing')).toEqual(['printer', 'print']));

  it('metrics compute macro F1', () => {
    const r = classReport(['a', 'b'], ['a', 'a', 'b', 'b'], ['a', 'b', 'b', 'b']);
    expect(r.accuracy).toBe(0.75);
    expect(r.macroF1).toBeCloseTo((2 / 3 + 0.8) / 2, 5);
  });
});
