"use client";
import { useMemo, useState, type ReactNode } from "react";
import { Target, Timer, ChartNoAxesCombined, CheckCheck, Layers3, Gauge } from "lucide-react";
import { formats, forecast, scenario, threshold, type Exam, type Prediction, type Paper } from "./forecast";
import { box, field, picked, button, time, day, type Row, type Item } from "./types";
import type { Overview } from "./class-data";
import { usePage } from "./paging";

const fmt = (x: number | null) => (x == null ? "—" : x.toFixed(1).replace(".", ","));
const percent = (x: number | null) => (x == null ? "—" : Math.round(x * 100) + "%");
const score = (exam: Exam, n: number) => (exam === "oge" ? "«" + n + "»" : String(n));
const signed = (x: number) => (x > 0 ? "+" : "") + x;
const palettes = (v: number) =>
  v >= 0.8 ? "bg-brand/15 text-brand-strong" : v >= 0.6 ? "bg-sun/20" : "bg-danger/10";
function Goal({ exam, goal, set }: { exam: Exam; goal: number; set: (v: number) => void }) {
  const options = exam === "oge" ? [3, 4, 5] : Array.from({ length: 100 }, (_, i) => i + 1);
  return (
    <div className="flex flex-wrap items-center gap-2">
      <label className="flex items-center gap-2 font-medium">
        <Target size={15} className="text-brand-text" />
        Цель
        <select
          aria-label="Цель прогноза"
          className={field}
          value={goal}
          onChange={(e) => set(+e.target.value)}
        >
          {options.map((x) => (
            <option key={x} value={x}>
              {score(exam, x)}
            </option>
          ))}
        </select>
      </label>
      <span className="text-fg-soft">от {threshold(exam, goal)} первичных</span>
    </div>
  );
}
function Grid({ heads, children }: { heads: string[]; children: ReactNode }) {
  return (
    <div className="max-h-[520px] overflow-auto scroll-pt-12">
      <table className="w-full whitespace-nowrap text-right text-[11px] [&_td]:px-2.5 [&_td]:py-1.5 [&_tbody_tr]:border-t [&_tbody_tr]:border-line [&_tbody_tr:hover]:bg-muted [&_td:first-child]:sticky [&_td:first-child]:left-0 [&_td:first-child]:bg-surface [&_td:first-child]:text-left [&_td:first-child]:font-medium">
        <thead className="sticky top-0 z-10 bg-muted text-fg-soft">
          <tr>
            {heads.map((h, i) => (
              <th
                key={h}
                className={"px-2.5 py-2 font-medium " + (!i ? "sticky left-0 bg-muted text-left" : "")}
              >
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  );
}
function Method({ exam }: { exam: Exam }) {
  return (
    <details className={box + " p-3 text-fg-soft"}>
      <summary className="cursor-pointer font-medium">
        Как рассчитан прогноз · информатика, шкала 2026 года
      </summary>
      <div className="mt-2 space-y-1.5 leading-relaxed">
        <p>
          Ориентир на следующий сопоставимый пробник. Берём до 12 последних проверенных первых попыток тестов
          и работ на уроке в пределах {formats[exam].minutes} минут. Каждый номер должен встретиться ровно
          один раз. Одинаковые наборы заданий учитываются один раз. Фильтры над профилем ограничивают историю.
        </p>
        <p>
          По трём и более вариантам усредняем первичные баллы и округляем до целого для перевода. Разброс —
          минимум и максимум прошлых результатов. Для следующего варианта при пяти и более проверках берём
          80-й процентиль последних 12 абсолютных ошибок, минимум один первичный балл в каждую сторону. Это
          ориентир без гарантии покрытия. С пяти вариантов оценка шанса равна числу достижений цели плюс один,
          делённому на число вариантов плюс два. Интервал Уилсона показывает неопределённость частоты при
          независимых работах одинаковой сложности. На практике эти условия могут нарушаться. Вероятность не
          откалибрована на реальных экзаменах.
        </p>
        <p>
          {exam === "ege"
            ? "У заданий №26 и №27 максимум два балла, у остальных один. Перевод в тестовые баллы справочный."
            : "За №13, 15 и 16 можно получить по два балла, за №14 три, за остальные по одному. Отметки по рекомендованным границам 5, 11 и 17. Региональная шкала может отличаться."}{" "}
          Частичный результат берётся из оценки задания. Сложность варианта и условия проведения могут
          отличаться от экзамена.
        </p>
        <p>
          Проверка по истории пересчитывает прогноз перед каждой сдачей по доступным до её старта оценкам.
          Ошибка измеряется в первичных баллах. Результаты не влияют на журнал и прокторинг.
        </p>
      </div>
    </details>
  );
}
type Open = (paper: Paper, n: number) => void;
export function StudentForecast({
  exam,
  rows,
  open,
}: {
  exam: Exam;
  rows: Row[];
  open: (r: Row, t: Item) => void;
}) {
  const [goal, set] = useState(formats[exam].goal);
  const data = useMemo(() => forecast(rows, exam, goal), [exam, goal, rows]);
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-semibold">Следующий пробник · {data.spec.title} по информатике</h2>
        <Goal exam={exam} goal={goal} set={set} />
      </div>
      <Report
        data={data}
        exam={exam}
        open={(paper, n) => {
          const r = rows.find((x) => x.id === paper.id)!;
          open(r, r.tasks.find((t) => t.number === n)!);
        }}
      />
      <Method exam={exam} />
    </>
  );
}
function Exclusions({ data: d }: { data: Prediction }) {
  const o = d.omitted;
  return (
    <p className="text-[11px] leading-relaxed text-fg-soft">
      Подходящих работ · {d.complete}. Исключены ДЗ, самостоятельные и повторные попытки · {o.practice},
      состав заданий · {o.structure}, нет итоговых баллов или оценка не соответствует шкале · {o.grading},
      длительность · {o.time}, одинаковые варианты · {o.repeat}.
    </p>
  );
}
function Report({ data: d, exam, open }: { data: Prediction; exam: Exam; open: Open }) {
  const [mode, change] = useState(0),
    [chosen, select] = useState<number[]>([]);
  const { spec, model: m, recent, checks } = d;
  const page = usePage([...checks].reverse(), "Проверка прогноза", 12);
  if (!m)
    return (
      <section className={box + " space-y-3 p-4"}>
        <h3 className="text-sm font-semibold">Для прогноза нужны три полных варианта · есть {d.complete}</h3>
        <p>
          С оценками в первых попытках тестов и работ на уроке · {spec.max.length - d.missing.length} из{" "}
          {spec.max.length} типов.{" "}
          {d.missing.length
            ? "Нет данных по выделенным номерам."
            : "Проверьте состав работ, завершение проверки и лимит времени."}
        </p>
        <div className="flex flex-wrap gap-1">
          {d.byType.map((t) => (
            <span
              key={t.n}
              className={
                "rounded-md px-2 py-1 " +
                (d.missing.includes(t.n) ? "bg-sun/20" : "bg-brand/15 text-brand-text")
              }
            >
              {d.missing.includes(t.n) ? "? " : "✓ "}
              {t.n}
            </span>
          ))}
        </div>
        <Exclusions data={d} />
      </section>
    );
  const max = spec.scale.length - 1;
  const predicted = scenario(d, chosen)!;
  const reserve = [...d.byType].sort((a, b) => b.lost! - a.lost! || a.n - b.n);
  const metrics = [
    [
      Target,
      exam === "ege" ? "Тестовый балл" : "Отметка",
      score(exam, spec.scale[m.point]),
      d.band
        ? "Ориентир · " + d.band.map((v) => score(exam, spec.scale[v])).join("–")
        : "Шкала 2026 · ориентир",
    ],
    [
      Layers3,
      "Первичные",
      fmt(m.raw) + " / " + max,
      d.band ? "Следующий · " + d.band.join("–") : "Для перевода · " + m.point,
    ],
    [ChartNoAxesCombined, "Прошлый разброс", m.lo + "–" + m.hi, "Вариантов · " + recent.length],
    [
      Gauge,
      "Шанс цели",
      percent(m.chance),
      m.chance == null ? "Нужно пять работ" : "Достигнута в " + m.hits + " из " + recent.length,
    ],
    [Timer, "Медиана времени", Math.round(d.minutes!) + " мин", "Лимит · " + spec.minutes + " мин"],
    [CheckCheck, "Ошибка прогноза", fmt(d.mae), "Проверок · " + checks.length],
  ] as const;
  return (
    <>
      <section className={box + " grid grid-cols-2 divide-line sm:grid-cols-3 lg:grid-cols-6 lg:divide-x"}>
        {metrics.map(([Icon, label, v, note]) => (
          <div key={label} className="space-y-1 px-3 py-2.5">
            <p className="flex items-center gap-1.5 text-fg-soft">
              <Icon size={14} />
              {label}
            </p>
            <p className="text-xl font-semibold">{v}</p>
            <p className="text-[11px] text-fg-soft">{note}</p>
          </div>
        ))}
      </section>
      <div className="flex flex-wrap items-center gap-1">
        {["Баллы и резерв", "Распределение времени", "Проверка точности"].map((x, i) => (
          <button
            key={x}
            className={i === mode ? picked : button}
            aria-pressed={i === mode}
            onClick={() => change(i)}
          >
            {x}
          </button>
        ))}
        {m.interval && (
          <span className="ml-auto text-[11px] text-fg-soft">
            Частота достижения цели · 95% интервал Уилсона {percent(m.interval[0])}–{percent(m.interval[1])}
          </span>
        )}
      </div>
      {mode === 0 && (
        <div className="grid items-start gap-3 xl:grid-cols-[minmax(0,1fr)_320px]">
          <section className={box + " min-w-0 overflow-hidden"}>
            <header className="flex flex-wrap items-center justify-between gap-2 p-3">
              <h3 className="font-semibold">Баллы по заданиям</h3>
              <span className="text-[11px] text-fg-soft">Нажмите номер для разбора последней работы</span>
            </header>
            <Grid
              heads={[
                "Тип",
                "Макс.",
                "В среднем",
                "Освоено",
                "Без потерь",
                "Пропуски",
                "Медиана",
                "Резерв",
                "Сценарий",
              ]}
            >
              {reserve.map((t) => (
                <tr key={t.n}>
                  <td>
                    <button className="text-brand-text" onClick={() => open(recent.at(-1)!.paper, t.n)}>
                      №{t.n} ↗
                    </button>
                  </td>
                  <td>{t.max}</td>
                  <td>{fmt(t.earned)}</td>
                  <td>
                    <span
                      className={palettes(t.earned! / t.max) + " inline-block w-14 rounded py-1 text-center"}
                    >
                      {percent(t.earned! / t.max)}
                    </span>
                  </td>
                  <td>
                    {t.full}/{recent.length}
                  </td>
                  <td>{t.skips}</td>
                  <td>{time(t.typical)}</td>
                  <td className="font-semibold">{fmt(t.lost)}</td>
                  <td>
                    <input
                      type="checkbox"
                      className="accent-brand"
                      aria-label={"Максимум за №" + t.n}
                      checked={chosen.includes(t.n)}
                      onChange={(e) =>
                        select(e.target.checked ? [...chosen, t.n] : chosen.filter((v) => v !== t.n))
                      }
                    />
                  </td>
                </tr>
              ))}
            </Grid>
          </section>
          <aside className="min-w-0 space-y-3">
            <section className={box + " space-y-3 p-3"}>
              <h3 className="font-semibold">Последние варианты · первичные баллы</h3>
              <div className="relative flex h-32 items-end gap-1.5 border-b border-line">
                <div
                  aria-hidden
                  className="pointer-events-none absolute inset-x-0 z-10 border-t border-dashed border-fg-soft"
                  style={{ bottom: (100 * d.target) / max + "%" }}
                />
                {recent.map((f) => (
                  <button
                    key={f.paper.id}
                    className="flex h-full min-w-0 flex-1 items-end"
                    title={f.paper.name + " · " + day(f.paper.at) + " · " + f.total}
                    onClick={() => open(f.paper, f.points.findIndex((v, i) => v < spec.max[i]) + 1 || 1)}
                  >
                    <span
                      style={{ height: Math.max(3, (100 * f.total) / max) + "%" }}
                      className={
                        "w-full rounded-t pt-1 text-[10px] font-semibold " +
                        (f.total >= d.target ? "bg-brand/30" : "bg-sun/30")
                      }
                    >
                      {f.total}
                    </span>
                  </button>
                ))}
              </div>
              <div className="flex justify-between text-[11px] text-fg-soft">
                <span>{day(recent[0].paper.at)}</span>
                <span>┄ Цель · {d.target}</span>
                <span>{day(recent.at(-1)!.paper.at)}</span>
              </div>
              <p>
                До цели от среднего · <b>{fmt(Math.max(0, d.target - m.raw))}</b> первичных
              </p>
            </section>
            <section className={box + " space-y-2.5 p-3"}>
              <h3 className="font-semibold">Если решить выбранные номера полностью</h3>
              <div className="flex flex-wrap gap-1">
                {reserve
                  .filter((t) => t.lost)
                  .slice(0, 6)
                  .map((t) => (
                    <button
                      key={t.n}
                      className={chosen.includes(t.n) ? picked : button}
                      aria-pressed={chosen.includes(t.n)}
                      onClick={() =>
                        select(chosen.includes(t.n) ? chosen.filter((x) => x !== t.n) : [...chosen, t.n])
                      }
                    >
                      №{t.n} · +{fmt(t.lost)}
                    </button>
                  ))}
              </div>
              <div aria-live="polite" className="rounded-lg bg-muted p-3">
                <p className="text-lg font-semibold">
                  {score(exam, spec.scale[m.point])} → {score(exam, spec.scale[predicted.point])}
                </p>
                <p>
                  {fmt(predicted.raw)} первичных · цель в {predicted.hits} из {recent.length}
                </p>
              </div>
              <p className="text-[11px] text-fg-soft">
                Заменяем баллы выбранных типов максимумом в каждой работе. Это верхняя граница прироста при
                прочих равных.
              </p>
              <button className="text-brand-text" onClick={() => select([])}>
                Сбросить выбор · {chosen.length}
              </button>
            </section>
          </aside>
        </div>
      )}
      {mode === 1 && <Timing data={d} />}
      {mode === 2 && (
        <section className={box + " overflow-hidden"}>
          <header className="flex flex-wrap items-center gap-3 p-3">
            <h3 className="mr-auto font-semibold">Проверка по следующим работам · {checks.length}</h3>
            {page.controls}
          </header>
          {!checks.length ? (
            <p className="p-3">Нужен ещё один вариант после трёх проверенных работ.</p>
          ) : (
            <>
              <div className="grid grid-cols-2 gap-3 px-3 pb-3 text-fg-soft sm:grid-cols-4">
                {[
                  ["Средняя абсолютная ошибка", fmt(d.mae)],
                  ["Если брать прошлый балл", fmt(d.baseline)],
                  ["Смещение прогноза", fmt(d.bias)],
                  ["В прошлом разбросе", d.inside + " / " + checks.length],
                ].map(([k, v]) => (
                  <div key={k}>
                    {k}
                    <p className="text-base font-semibold text-fg">{v}</p>
                  </div>
                ))}
              </div>
              <Grid
                heads={[
                  "Вариант",
                  "Сдан",
                  "Было работ",
                  "Прогноз",
                  "Прошлый разброс",
                  "Факт",
                  "Прогноз − факт",
                  "Шанс цели",
                  "Цель",
                ]}
              >
                {page.visible.map((c) => (
                  <tr key={c.paper.id}>
                    <td className="max-w-40 truncate">{c.paper.name}</td>
                    <td>{day(c.paper.at)}</td>
                    <td>{c.n}</td>
                    <td>{c.predicted.point}</td>
                    <td>
                      {c.predicted.lo}–{c.predicted.hi}
                    </td>
                    <td className="font-semibold">{c.actual}</td>
                    <td>{signed(c.predicted.point - c.actual)}</td>
                    <td>{percent(c.predicted.chance)}</td>
                    <td>{c.actual >= d.target ? "Да" : "Нет"}</td>
                  </tr>
                ))}
              </Grid>
              <p className="p-3 text-fg-soft">
                Средняя абсолютная ошибка после перевода · {fmt(d.scaledError)}{" "}
                {exam === "ege" ? "тестовых балла" : "по шкале отметок"}. Оценка Брайера ·{" "}
                {d.brier == null ? "—" : d.brier.toFixed(3).replace(".", ",")} по {d.probCount} прогнозам
                вероятности. Чем ближе к нулю, тем меньше ошибка.{" "}
                {d.mae! > d.baseline! ? "На этой истории прошлый балл оказался точнее." : ""}{" "}
                {checks.length < 10 && "Пока мало проверок для устойчивого вывода."}
              </p>
            </>
          )}
        </section>
      )}
      <Exclusions data={d} />
    </>
  );
}
function Timing({ data: d }: { data: Prediction }) {
  const slow = [...d.byType].sort((a, b) => (b.typical ?? 0) - (a.typical ?? 0));
  const near = d.recent.filter((x) => x.minutes >= d.spec.minutes * 0.95);
  return (
    <section className={box + " overflow-hidden"}>
      <header className="space-y-2 p-3">
        <h3 className="font-semibold">Рабочий бюджет · {d.budget} мин + 10 мин на проверку</h3>
        <p>
          Использовано ≥95% времени в {near.length} из {d.recent.length} работ. Пропущено заданий в этих
          работах · {d.byType.reduce((a, t) => a + t.late, 0)}. Причину пропуска по времени установить нельзя.
        </p>
        <p className="text-fg-soft">
          {d.plan
            ? "План по медианам с пропорциональным сокращением при превышении бюджета. Неиспользованные минуты остаются в запасе."
            : "Для плана нужны три замера по каждому номеру."}
        </p>
      </header>
      <Grid
        heads={[
          "Тип",
          "Замеры",
          "Медиана",
          "План, мин:с",
          "Без ответа",
          "Из них у лимита",
          "Освоено",
          "Резерв баллов",
        ]}
      >
        {slow.map((t) => (
          <tr key={t.n}>
            <td>№{t.n}</td>
            <td>{t.timed}</td>
            <td>{time(t.typical)}</td>
            <td>{time(d.plan?.[t.n - 1])}</td>
            <td>{t.skips}</td>
            <td>{t.late}</td>
            <td>{percent(t.earned! / t.max)}</td>
            <td>{fmt(t.lost)}</td>
          </tr>
        ))}
      </Grid>
    </section>
  );
}
function classPapers(person: Overview["students"][number]) {
  const rows = new Map<string, Paper>();
  for (const e of person.summary.items) {
    const r = e.row;
    if (!rows.has(r.id)) rows.set(r.id, { ...r, tasks: [], name: e.work.name, kind: e.work.kind });
    rows.get(r.id)!.tasks.push({
      id: e.id,
      number: e.number,
      credit: e.credit,
      marked: e.marked,
      answered: e.answered,
      duration: e.ms,
    });
  }
  return [...rows.values()];
}
export function ClassForecast({
  view,
  exam,
  open,
}: {
  view: Overview;
  exam: Exam;
  open: (x: Overview["summary"]["items"][number]) => void;
}) {
  const [goal, set] = useState(formats[exam].goal),
    [chosen, pick] = useState(""),
    [sort, order] = useState("score");
  const rows = useMemo(
    () => view.students.map((x) => ({ person: x, data: forecast(classPapers(x), exam, goal) })),
    [view, exam, goal],
  );
  const results = rows.flatMap((x) => (x.data.model ? [x.data.model] : []));
  const sorted = [...rows].sort((a, b) => {
    const metric = (x: Prediction) =>
      sort === "score" ? (x.model?.raw ?? -1) : sort === "chance" ? (x.model?.chance ?? -1) : (x.mae ?? -1);
    return sort === "name" ? 0 : metric(b.data) - metric(a.data);
  });
  const selected = rows.find((x) => x.person.id === chosen);
  const label = exam === "ege" ? "Тестовый" : "Отметка";
  const totalChecks = rows.reduce((n, x) => n + x.data.checks.length, 0);
  const error = rows.reduce((n, x) => n + (x.data.mae ?? 0) * x.data.checks.length, 0);
  const page = usePage(sorted, "Прогнозы", 30);
  return (
    <>
      <div className="flex flex-wrap items-center gap-3">
        <h2 className="mr-auto text-sm font-semibold">Прогноз · {formats[exam].title} по информатике</h2>
        <Goal goal={goal} set={set} exam={exam} />
        <select
          className={field}
          aria-label="Сортировка прогнозов"
          value={sort}
          onChange={(e) => order(e.target.value)}
        >
          <option value="score">По баллу ↓</option>
          <option value="chance">По шансу цели ↓</option>
          <option value="error">По ошибке ↓</option>
          <option value="name">По фамилии</option>
        </select>
      </div>
      {selected ? (
        <>
          <div className="flex items-center gap-3">
            <button className={button} onClick={() => pick("")}>
              ← К классу
            </button>
            <b>{selected.person.name}</b>
          </div>
          <Report
            data={selected.data}
            exam={exam}
            open={(p, n) =>
              open(selected.person.summary.items.find((e) => e.row.id === p.id && e.number === n)!)
            }
          />
        </>
      ) : (
        <section className={box + " overflow-hidden"}>
          <header className="flex flex-wrap items-center gap-x-6 gap-y-2 p-3">
            <span>
              Есть прогноз ·{" "}
              <b>
                {results.length} / {rows.length}
              </b>
            </span>
            <span>
              Цель по прогнозу ·{" "}
              <b>
                {results.filter((m) => m.point >= threshold(exam, goal)).length} / {results.length || "—"}
              </b>
            </span>
            <span>
              Средняя ошибка · <b>{totalChecks ? fmt(error / totalChecks) : "—"}</b>
            </span>
            <span>
              Проверок · <b>{totalChecks}</b>
            </span>
            {page.controls}
          </header>
          {!results.length && (
            <p className="bg-sun/10 p-3">
              Ни у кого пока нет трёх подходящих вариантов. Нажмите фамилию для проверки состава работ.
            </p>
          )}
          <Grid
            heads={[
              "Ученик",
              "Варианты",
              "Первичные",
              label,
              "Ориентир, перв.",
              "Шанс цели",
              "До цели, перв.",
              "Время, мин",
              "Ошибка",
              "Проверки",
              "Что повторить",
            ]}
          >
            {page.visible.map(({ person: x, data: d }) => {
              const m = d.model;
              return (
                <tr key={x.id}>
                  <td>
                    <button
                      className="block max-w-40 truncate text-brand-text hover:underline"
                      onClick={() => pick(x.id)}
                    >
                      {x.name} ↗
                    </button>
                  </td>
                  <td>{d.recent.length}</td>
                  {!m ? (
                    <td colSpan={9} className="text-left text-fg-soft">
                      Нужно ещё полных вариантов · {3 - d.complete}　 Без замеров по типам ·{" "}
                      {d.missing.length}
                    </td>
                  ) : (
                    <>
                      <td>{fmt(m.raw)}</td>
                      <td>
                        <span
                          className={
                            "inline-block w-12 rounded py-1 text-center font-semibold " +
                            (m.point >= d.target ? "bg-brand/15 text-brand-strong" : "bg-sun/20")
                          }
                        >
                          {score(exam, d.spec.scale[m.point])}
                        </span>
                      </td>
                      <td>{d.band?.join("–") ?? "—"}</td>
                      <td
                        title={
                          m.interval
                            ? "Интервал Уилсона 95% · " + m.interval.map(percent).join("–")
                            : "Нужно пять работ"
                        }
                      >
                        {percent(m.chance)}
                      </td>
                      <td>{fmt(Math.max(0, d.target - m.raw))}</td>
                      <td>{Math.round(d.minutes!)}</td>
                      <td>{fmt(d.mae)}</td>
                      <td>{d.checks.length}</td>
                      <td>
                        {d.byType
                          .filter((t) => t.lost)
                          .sort((a, b) => b.lost! - a.lost!)
                          .slice(0, 3)
                          .map((t) => "№" + t.n)
                          .join(" · ") || "—"}
                      </td>
                    </>
                  )}
                </tr>
              );
            })}
          </Grid>
        </section>
      )}
      <Method exam={exam} />
    </>
  );
}
