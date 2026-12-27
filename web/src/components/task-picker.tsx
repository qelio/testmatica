"use client";

import { useState } from "react";

import { ExamChips, ExamItemSelect } from "@/components/exams";
import { Pager } from "@/components/pager";
import { TaskEditor } from "@/components/task-editor";
import { TaskNumber } from "@/components/task-number";
import { PreviewToggle, TaskPreview } from "@/components/task-preview";
import { buildRubric, topicFilter, topicLabel, TopicSelect } from "@/components/topics";
import { Badge, Button, Modal, Spinner } from "@/components/ui";
import { assessment, type TaskType } from "@/lib/api";
import { DIFFICULTY_LABELS, TASK_TYPE_LABELS } from "@/lib/format";
import { useLoad } from "@/lib/hooks";

/** Выбор задачи для курса: свои задачи или публичный банк; в курсы — только с автопроверкой. */
export function TaskPicker({
  selected,
  onSelect,
  autoOnly = true,
  exclude = [],
}: {
  selected: string | null;
  onSelect: (id: string, title: string, type: TaskType, exam: boolean) => void;
  autoOnly?: boolean;
  exclude?: string[];
}) {
  // Раскрытые условия — прочитать задачу, прежде чем добавить.
  const [opened, setOpened] = useState<Set<string>>(() => new Set());
  const toggle = (id: string) =>
    setOpened((s) => {
      const next = new Set(s);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const [scope, setScope] = useState<"mine" | "public">("mine");
  const [q, setQ] = useState("");
  const [search, setSearch] = useState("");
  const [creating, setCreating] = useState(false);
  const [topic, setTopic] = useState("");
  const [bank, setBank] = useState<"exam" | "general">("general");
  const [item, setItem] = useState("");
  const exams = useLoad(() => (bank === "exam" ? assessment.exams() : Promise.resolve([])), [bank]);
  const topics = useLoad(() => assessment.topics(scope, bank), [scope, bank]);
  const query = {
    scope,
    bank,
    q: search,
    auto_only: autoOnly,
    ...(bank === "exam" ? { exam_item_id: item } : topicFilter(topic)),
  };
  const filter = JSON.stringify(query);
  const [cursor, setCursor] = useState({ filter, n: 0 });
  const page = cursor.filter === filter ? cursor.n : 0;
  const [version, refresh] = useState(0);

  return (
    <div className="space-y-3 rounded-xl border border-line p-3">
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex rounded-lg bg-muted p-0.5 text-sm">
          {(["mine", "public"] as const).map((s) => (
            <button
              key={s}
              type="button"
              aria-pressed={scope === s}
              onClick={() => {
                setScope(s);
                setTopic("");
              }}
              className={`rounded-md px-3 py-1 font-medium ${scope === s ? "bg-surface shadow-sm" : "text-fg-soft"}`}
            >
              {s === "mine" ? "Мои задачи" : "Банк задач"}
            </button>
          ))}
        </div>
        <input
          type="search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              setSearch(q.trim());
            }
          }}
          placeholder="Поиск: название, текст или номер"
          aria-label="Поиск по задачам"
          className="h-9 min-w-0 flex-1 rounded-lg border border-line bg-surface px-3 text-sm outline-none focus:border-brand"
        />
        <Button type="button" variant="secondary" className="h-9" onClick={() => setCreating(true)}>
          + Новая задача
        </Button>
      </div>
      <div className="flex items-end gap-2">
        <select
          aria-label="Банк"
          className="h-11 max-w-[42%] rounded-xl border border-line bg-surface px-2 text-sm"
          value={bank}
          onChange={(e) => setBank(e.target.value === "exam" ? "exam" : "general")}
        >
          <option value="general">Общий банк</option>
          <option value="exam">ЕГЭ и ОГЭ</option>
        </select>
        <div className="min-w-0 flex-1">
          {bank === "exam" ? (
            <ExamItemSelect
              exams={exams.data ?? []}
              value={item}
              onChange={setItem}
              label="Номер"
              empty="Все номера"
            />
          ) : (
            <TopicSelect
              rubric={buildRubric(topics.data ?? [])}
              value={topic}
              onChange={setTopic}
              label="Раздел или тема"
              empty="Все разделы"
            />
          )}
        </div>
      </div>
      {autoOnly && (
        <p className="text-xs text-fg-soft">
          В курсы добавляются только задачи с автопроверкой: выбор ответа, короткий ответ, код.
        </p>
      )}
      <PickerResults
        key={filter + ":" + page + ":" + version}
        load={() => assessment.search({ ...query, limit: 30, offset: page * 30 })}
      >
        {(data) => (
          <>
            {data.items.length === 0 ? (
              <p className="py-3 text-center text-sm text-fg-soft">
                {scope === "mine" ? "У вас пока нет задач — создайте первую." : "Ничего не найдено."}
              </p>
            ) : (
              <ul className="max-h-96 divide-y divide-line overflow-y-auto">
                {data.items
                  .filter((t) => !exclude.includes(t.id))
                  .map((t) => (
                    <li key={t.id} className={selected === t.id ? "bg-brand/10" : ""}>
                      <div className="flex items-center gap-1 pr-1">
                        <button
                          type="button"
                          onClick={() => onSelect(t.id, t.title, t.type, t.exam_items?.length === 1)}
                          aria-pressed={selected === t.id}
                          title="Добавить"
                          className="flex min-w-0 flex-1 items-center gap-2 px-2 py-2 text-left text-sm hover:bg-muted"
                        >
                          <span className="min-w-0 flex-1">
                            <span className="block truncate font-medium">
                              <TaskNumber n={t.number} />
                              {t.title}
                            </span>
                            {t.topic_path.length > 0 && (
                              <span className="block truncate text-xs text-fg-soft">
                                {topicLabel(t.topic_path)}
                              </span>
                            )}
                          </span>
                          <ExamChips labels={t.exam_items} />
                          <Badge>{TASK_TYPE_LABELS[t.type]}</Badge>
                          <span className="hidden text-xs text-fg-soft sm:inline">
                            {DIFFICULTY_LABELS[t.difficulty]}
                          </span>
                          {scope === "public" && (
                            <span className="hidden max-w-32 truncate text-xs text-fg-soft sm:inline">
                              {t.author_name}
                            </span>
                          )}
                        </button>
                        <PreviewToggle open={opened.has(t.id)} onToggle={() => toggle(t.id)} />
                      </div>
                      {opened.has(t.id) && (
                        <div className="px-2 pb-2">
                          <TaskPreview taskId={t.id} />
                        </div>
                      )}
                    </li>
                  ))}
              </ul>
            )}
            <Pager
              page={page}
              hasNext={data.total > (page + 1) * 30}
              onPage={(n) => setCursor({ filter, n })}
            />
          </>
        )}
      </PickerResults>
      <Modal open={creating} onClose={() => setCreating(false)} title="Новая задача">
        <TaskEditor
          examBank={bank === "exam" ? { item } : undefined}
          types={autoOnly ? ["choice", "short", "code", "robot"] : undefined}
          onCancel={() => setCreating(false)}
          onSaved={(t) => {
            setCreating(false);
            setScope("mine");
            setBank(t.exam_items.length ? "exam" : "general");
            setItem("");
            setTopic("");
            refresh((v) => v + 1);
            onSelect(t.id, t.title, t.type, t.exam_items?.length === 1);
          }}
        />
      </Modal>
    </div>
  );
}

function PickerResults({
  load,
  children,
}: {
  load: () => ReturnType<typeof assessment.search>;
  children: (data: Awaited<ReturnType<typeof assessment.search>>) => React.ReactNode;
}) {
  const { data, error, reload } = useLoad(load);
  if (error)
    return (
      <button type="button" className="text-sm text-danger" onClick={reload}>
        {error} · Повторить
      </button>
    );
  return data ? children(data) : <Spinner />;
}
