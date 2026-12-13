export function confusion(labels: string[], yTrue: string[], yPred: string[]) {
  const m = labels.map(() => labels.map(() => 0));
  yTrue.forEach((t, i) => { m[labels.indexOf(t)][labels.indexOf(yPred[i])]++; });
  return m;
}

export function classReport(labels: string[], yTrue: string[], yPred: string[]) {
  const per = labels.map((l) => {
    const tp = yTrue.filter((t, i) => t === l && yPred[i] === l).length;
    const fp = yTrue.filter((t, i) => t !== l && yPred[i] === l).length;
    const fn = yTrue.filter((t, i) => t === l && yPred[i] !== l).length;
    const precision = tp + fp ? tp / (tp + fp) : 0;
    const recall = tp + fn ? tp / (tp + fn) : 0;
    const f1 = precision + recall ? (2 * precision * recall) / (precision + recall) : 0;
    return { label: l, precision, recall, f1, support: tp + fn };
  });
  const present = per.filter((p) => p.support > 0);
  const accuracy = yTrue.filter((t, i) => t === yPred[i]).length / (yTrue.length || 1);
  const macroF1 = present.reduce((a, p) => a + p.f1, 0) / (present.length || 1);
  return { accuracy, macroF1, per };
}
