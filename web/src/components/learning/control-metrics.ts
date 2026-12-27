export const categories: Record<string, string> = {
  normal: "Норма",
  ai_chat: "ИИ-чат",
  search: "Поиск условия",
  solutions: "Готовые решения",
  messenger: "Мессенджер",
  unreadable: "Нечитаемо",
  uncertain: "Неясно",
};
export const sources = ["ai_chat", "search", "solutions", "messenger"];
type Pair = { label: string | null; predicted?: string };
export function measure(rows: Pair[], source?: string) {
  let tp = 0,
    fp = 0,
    fn = 0,
    tn = 0,
    excluded = 0,
    abstained = 0,
    exact = 0;
  const known = (x: string) => x === "normal" || sources.includes(x);
  const positive = (x: string) => (source ? x === source : sources.includes(x));
  for (const { label, predicted } of rows) {
    if (!label || !known(label) || !predicted) {
      excluded++;
      continue;
    }
    if (predicted === label) exact++;
    if (!known(predicted)) abstained++;
    if (positive(label)) {
      if (positive(predicted)) tp++;
      else fn++;
    } else if (positive(predicted)) fp++;
    else tn++;
  }
  const ratio = (a: number, b: number) => (b ? a / b : null);
  return {
    tp,
    fp,
    fn,
    tn,
    excluded,
    abstained,
    exact,
    total: tp + fp + fn + tn,
    precision: ratio(tp, tp + fp),
    recall: ratio(tp, tp + fn),
    fpr: ratio(fp, fp + tn),
    f1: ratio(2 * tp, 2 * tp + fp + fn),
  };
}
