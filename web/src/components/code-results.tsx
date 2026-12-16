"use client";

import { ChevronLeft, ChevronRight } from "lucide-react";
import { useState } from "react";
import { assessment, type AttemptTask, type Submission, type TaskFull } from "@/lib/api";

import { FAILURE_LABELS } from "@/lib/format";
import { useLoad } from "@/lib/hooks";
import { CodeEditor } from "./code-editor";
import { CodeCheckConsole } from "./task-solver";
import { Spinner } from "./ui";

type Tests = TaskFull["tests"];

function Output({ value, spaces }: { value?: string; spaces: boolean }) {
  if (value == null) return <>—</>;
  if (!value) return <span className="text-fg-soft">пусто</span>;
  return <pre className="max-h-36 overflow-auto font-mono text-xs leading-5 whitespace-pre-wrap [overflow-wrap:anywhere]">
    {spaces ? value.replaceAll(" ", "·").replaceAll("\t", "⇥").replaceAll("\n", "↵\n") : value}
  </pre>;
}

export function TestsTable({ tests, run }: { tests: Tests; run?: Submission }) {
  const [spaces, setSpaces] = useState(false);
  const logs = run?.run_log ?? [];
  const count = Math.max(tests?.length ?? 0, ...logs.map(c => c.number), 0);
  if (!count) return null;
  return <div className="min-w-0 space-y-1">
    {run && <label className="flex items-center gap-1.5 text-[11px] text-fg-soft">
      <input type="checkbox" checked={spaces} onChange={e => setSpaces(e.target.checked)} />
      Показать пробелы и переносы
    </label>}
    <div className="max-h-72 overflow-auto rounded-lg border border-line">
      <table className="w-full table-fixed text-left text-xs [&_td]:px-2 [&_td]:py-1.5 [&_th]:px-2 [&_th]:py-1.5 [&_th]:font-medium">
        <thead className="sticky top-0 bg-muted text-fg-soft"><tr>
          <th className="w-9">№</th><th>Входные данные</th><th>{run ? "Ожидалось" : "Выходные данные"}</th>
          {run && <th>Вывод ученика</th>}
        </tr></thead>
        <tbody className="bg-surface">
          {Array.from({ length: count }, (_, i) => {
            const test = tests?.[i];
            const log = logs.find(l => l.number === i + 1);
            const failed = log && log.status !== "passed";
            const message = failed && (FAILURE_LABELS[log.status as keyof typeof FAILURE_LABELS] ?? "ошибка");
            return <tr key={i} className={`border-t border-line align-top ${failed ? "bg-danger/5" : ""}`}>
              <td className={failed ? "font-semibold text-danger" : log ? "text-ok" : ""}>{i + 1}{log && <div>{failed ? "✕" : "✓"}</div>}</td>
              <td><Output value={test?.input} spaces={spaces}/></td>
              <td><Output value={test?.expected} spaces={spaces}/></td>
              {run && <td>
                <Output value={log?.output} spaces={spaces}/>
                <div className="text-[11px] text-fg-soft [overflow-wrap:anywhere]">
                  {message && <span className="text-danger">{message} </span>}
                  {log?.time_ms != null && `${log.time_ms} мс`}
                </div>
                {log?.error && <details><summary className="cursor-pointer">Ошибка</summary><Output value={log.error} spaces={false}/></details>}
              </td>}
            </tr>;
          })}
        </tbody>
      </table>
    </div>
  </div>;
}

const arrow = "grid size-7 place-items-center rounded-lg border border-line bg-surface hover:bg-muted disabled:opacity-40";

export function CodeResults({ id, item }: { id: string; item: AttemptTask }) {
  const [selected, select] = useState<number>();
  const count = item.check?.count ?? 0;
  const total = count + (item.result ? 1 : 0);
  if (!total) return <p className="text-xs text-fg-soft">Проверок пока нет</p>;
  const number = selected ?? total;
  return <section className="space-y-2 pt-1 text-xs" aria-label="Результаты проверок">
    <div className="flex flex-wrap items-center gap-1.5">
      <button className={arrow} aria-label="Предыдущая проверка" disabled={number <= 1} onClick={() => select(number - 1)}><ChevronLeft size={14}/></button>
      <select aria-label="Проверка кода" className="h-7 rounded-lg border border-line bg-surface pl-2" value={number}
        onChange={e => select(Number(e.target.value) === total ? undefined : Number(e.target.value))}>
        {Array.from({length: count}, (_, i) => <option key={i} value={i+1}>Проверка {i+1} из {count}</option>)}
        {item.result && <option value={total}>Итоговое решение</option>}
      </select>
      <button className={arrow} aria-label="Следующая проверка" disabled={number >= total} onClick={() => select(number + 1 === total ? undefined : number + 1)}><ChevronRight size={14}/></button>
      {number !== total && <button className="text-brand-text" onClick={()=>select(undefined)}>К последней</button>}
    </div>
    {number > count && item.result ? <Run run={item.result} tests={item.task.tests}/> :
      <FetchedRun key={`${number}-${item.check?.status}`} id={id} item={item} number={number}/>}
  </section>;
}

function FetchedRun({ id, item, number }: {id: string; item: AttemptTask; number: number}) {
  const {data, error, reload} = useLoad(() => assessment.codeRun(id, item.task.id, number), [id, item.task.id, number]);
  if (error) return <button onClick={reload} className="text-danger">{error} Повторить</button>;
  return data ? <Run run={data} tests={item.task.tests}/> : <Spinner/>;
}

function Run({run, tests}: {run: Submission; tests: Tests}) {
  const cases = run.run_log ?? [];
  return <>
    <CodeCheckConsole submission={run}/>
    {!!cases.length && <details>
      <summary className="cursor-pointer font-medium text-brand-text">Вход, ожидаемый и фактический вывод</summary>
      <TestsTable run={run} tests={tests}/>
    </details>}
    <details>
      <summary className="cursor-pointer font-medium text-brand-text">Код на момент отправки</summary>
      <div className="mt-1 [&_.cm-scroller]:max-h-56"><CodeEditor value={run.answer.code ?? ""} readOnly minHeight="56px" presentation="dark-panel"/></div>
    </details>
  </>;
}
