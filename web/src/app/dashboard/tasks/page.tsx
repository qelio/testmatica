"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useRef, useState } from "react";

import { ExamItemSelect } from "@/components/exams";
import { Pager } from "@/components/pager";
import { TaskBankCard } from "@/components/task-bank-card";
import { buildRubric, topicFilter, TopicTree } from "@/components/topics";
import { Alert, Button, EmptyState, Modal, Select, Spinner } from "@/components/ui";
import { assessment, type TaskType } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { TASK_TYPE_LABELS } from "@/lib/format";
import { IMPORTED_TASKS_KEY, readImportedTasks } from "@/lib/imported-tasks";
import { useLoad } from "@/lib/hooks";

type Scope = "mine" | "public";

const PAGE = 20;

/** Банк задач: рубрикатор «предмет → раздел → тема» слева, задачи выбранного узла справа — с условиями, по 20. */
export default function TaskBankPage() {
  return <Suspense fallback={<Spinner />}><TaskBank /></Suspense>;
}

function TaskBank() {
  const params = useSearchParams();
  const initialScope = params.get("imported") === "1" || params.get("scope") === "mine" ? "mine" : "public";
  return <TaskBankContent key={initialScope} initialScope={initialScope} />;
}

function TaskBankContent({ initialScope }: { initialScope: Scope }) {
  const { activeRole } = useAuth();
  const staff = activeRole === "moderator" || activeRole === "admin";
  const [saved] = useState(()=>{
    if(typeof window==="undefined" || location.search.includes("imported"))return null;
    try {return JSON.parse(sessionStorage.getItem("tm:task-return")||"null") as {
      scope:Scope;node:string;q:string;search:string;filters:{type:string;difficulty:string;exam_item_id:string};page:number;y:number;id:string;top:number
    }|null;}catch{return null;}
  });
  const [scope, setScope] = useState<Scope>(saved?.scope??initialScope);
  const [node, setNode] = useState(saved?.node??"");
  const [treeOpen, setTreeOpen] = useState(false);
  const [filters, setFilters] = useState(saved?.filters??{ type: "", difficulty: "", exam_item_id: "" });
  const exams = useLoad(() => assessment.exams(), []);
  const [q, setQ] = useState(saved?.q??"");
  const [search, setSearch] = useState(saved?.search??"");

  const topics = useLoad(() => assessment.topics(scope), [scope]);
  const counts = useLoad(
    async () => {
      const [all, none] = await Promise.all([
        assessment.search({ scope, limit: 1 }),
        assessment.search({ scope, no_topic: true, limit: 1 }),
      ]);
      return { all: all.total, none: none.total };
    },
    [scope],
  );
  // По 20 задач на страницу, с полными условиями; смена фильтров — снова первая страница.
  const filterKey = JSON.stringify([scope, search, filters, node]);
  const [pageState, setPageState] = useState({ key: filterKey, n: saved?.page??0 });
  const page = pageState.key === filterKey ? pageState.n : 0;
  const tasks = useLoad(
    () => assessment.search({ scope, q: search, ...filters, ...topicFilter(node), limit: PAGE, offset: page * PAGE, full: true }),
    [scope, search, filters, node, page],
  );
  const rubric = buildRubric(topics.data ?? []);
  const set = (k: keyof typeof filters, v: string) => setFilters((f) => ({ ...f, [k]: v }));
  const nodeTitle = nodeName(rubric, node);
  const restored=useRef(false);
  useEffect(()=>{
    if(!saved||!tasks.data||!topics.data||restored.current)return;
    restored.current=true;
    sessionStorage.removeItem("tm:task-return");
    const el=document.getElementById("bank-"+saved.id);
    const scroll=()=>window.scrollTo(0,el?window.scrollY+el.getBoundingClientRect().top-saved.top:saved.y);
    scroll();
    const observer=new ResizeObserver(scroll);
    observer.observe(document.body);
    const stop=()=>observer.disconnect();
    const timer=setTimeout(stop,1800);
    window.addEventListener("wheel",stop,{once:true});window.addEventListener("touchstart",stop,{once:true});
    return ()=>{stop();clearTimeout(timer);window.removeEventListener("wheel",stop);window.removeEventListener("touchstart",stop);};
  },[saved,tasks.data,topics.data]);

  return (
    <div className="mx-auto max-w-6xl space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold tracking-tight">Банк задач</h1>
        <ImportSuccess />
        <div className="flex flex-wrap gap-2">
          {staff && (
            <Link href="/dashboard/tasks/exams" className="rounded-xl border border-line px-4 py-2.5 text-sm font-medium hover:bg-muted">
              ЕГЭ и ОГЭ
            </Link>
          )}
          {staff && (
            <Link href="/dashboard/tasks/topics" className="rounded-xl border border-line px-4 py-2.5 text-sm font-medium hover:bg-muted">
              Рубрикатор
            </Link>
          )}
          <Link href="/dashboard/tasks/import" className="inline-flex items-center gap-2 rounded-xl border border-line px-4 py-2.5 text-sm font-medium hover:bg-muted">
            Импорт из «РЕШУ ОГЭ/ЕГЭ»
            <span className="rounded-full bg-brand/10 px-2 py-0.5 text-xs font-semibold text-brand-text">Бета</span>
          </Link>
          <Link href="/dashboard/tasks/new" className="rounded-xl bg-brand px-4 py-2.5 text-sm font-medium text-on-brand hover:bg-brand-strong">
            Новая задача
          </Link>
        </div>
      </div>
      <div className="flex rounded-xl border border-line bg-muted p-1 text-sm sm:w-fit" role="tablist">
        {(["public", "mine"] as const).map((s) => (
          <button
            key={s}
            role="tab"
            aria-selected={scope === s}
            onClick={() => {
              setScope(s);
              setNode("");
            }}
            className={`flex-1 rounded-lg px-4 py-1.5 font-medium whitespace-nowrap ${scope === s ? "bg-surface shadow-sm" : "text-fg-soft hover:text-fg"}`}
          >
            {s === "mine" ? "Мои задачи" : "Публичный банк"}
          </button>
        ))}
      </div>

      <div className="gap-5 lg:grid lg:grid-cols-[18rem_1fr]">
        <aside className="mb-4 lg:mb-0">
          <button
            onClick={() => setTreeOpen((o) => !o)}
            aria-expanded={treeOpen}
            className="flex w-full items-center justify-between rounded-xl border border-line bg-surface px-4 py-2.5 text-sm font-medium lg:hidden"
          >
            <span className="truncate">Разделы: {nodeTitle}</span>
            <span className="text-fg-soft">{treeOpen ? "▲" : "▼"}</span>
          </button>
          <div className={`${treeOpen ? "mt-2 block" : "hidden"} max-h-[70vh] overflow-y-auto rounded-2xl border border-line bg-surface p-2 lg:sticky lg:top-4 lg:mt-0 lg:block lg:max-h-[calc(100vh-8rem)]`}>
            {!topics.data ? (
              <Spinner />
            ) : (
              <TopicTree
                key={scope}
                rubric={rubric}
                selected={node}
                onSelect={(k) => {
                  setNode(k);
                  if (!k.startsWith("subject:")) setTreeOpen(false);
                }}
                total={counts.data?.all ?? 0}
                noTopic={counts.data?.none ?? 0}
              />
            )}
          </div>
        </aside>

        <section className="min-w-0 space-y-4">
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
            <form
              className="sm:col-span-2 xl:col-span-2"
              onSubmit={(e) => {
                e.preventDefault();
                setSearch(q.trim());
              }}
            >
              <label className="block">
                <span className="mb-1.5 block text-sm font-medium">Поиск</span>
                <input
                  type="search"
                  value={q}
                  onChange={(e) => setQ(e.target.value)}
                  placeholder="Название или текст условия"
                  className="h-11 w-full rounded-xl border border-line bg-surface px-3.5 outline-none focus:border-brand focus:ring-2 focus:ring-brand/20"
                />
              </label>
            </form>
            <Select label="Тип" value={filters.type} onChange={(e) => set("type", e.target.value)}>
              <option value="">Все</option>
              {(Object.keys(TASK_TYPE_LABELS) as TaskType[]).map((t) => (
                <option key={t} value={t}>
                  {TASK_TYPE_LABELS[t]}
                </option>
              ))}
            </Select>
            <Select label="Сложность" value={filters.difficulty} onChange={(e) => set("difficulty", e.target.value)}>
              <option value="">Любая</option>
              <option value="1">Базовая</option>
              <option value="2">Средняя</option>
              <option value="3">Сложная</option>
            </Select>
            <ExamItemSelect
              exams={exams.data ?? []}
              value={filters.exam_item_id}
              onChange={(v) => set("exam_item_id", v)}
              label="ЕГЭ / ОГЭ"
              empty="Любое задание"
            />
          </div>

          {tasks.error && <Alert>{tasks.error}</Alert>}
          {!tasks.data ? (
            <Spinner />
          ) : tasks.data.items.length === 0 ? (
            <EmptyState
              title={node ? "В этом разделе пока нет задач" : scope === "mine" ? "У вас пока нет задач" : "Ничего не найдено"}
              text={
                scope === "mine"
                  ? "Создайте задачу или возьмите за основу задачу из публичного банка."
                  : "Выберите другой раздел или измените фильтры."
              }
            />
          ) : (
            <>
              <p className="text-sm text-fg-soft">
                {nodeTitle} · найдено: {tasks.data.total}
              </p>
              <ul className="space-y-3">
                {(tasks.data.details ?? []).map((t) => (
                  <li id={"bank-"+t.id} key={t.id} onClickCapture={e=>{
                    if(!(e.target as HTMLElement).closest("a") || e.metaKey || e.ctrlKey)return;
                    sessionStorage.setItem("tm:task-return",JSON.stringify({scope,node,filters,q,search,page,y:window.scrollY,id:t.id,top:e.currentTarget.getBoundingClientRect().top}));
                  }}>
                    <TaskBankCard task={t} scope={scope} />
                  </li>
                ))}
              </ul>
              <Pager
                page={page}
                hasNext={(page + 1) * PAGE < tasks.data.total}
                onPage={(n) => {
                  setPageState({ key: filterKey, n });
                  window.scrollTo({ top: 0 });
                }}
              />
            </>
          )}
        </section>
      </div>
    </div>
  );
}

function nodeName(rubric: ReturnType<typeof buildRubric>, key: string): string {
  if (!key) return "Все задачи";
  if (key === "none") return "Без темы";
  for (const s of rubric) {
    if (key === `subject:${s.id}`) return s.name;
    for (const sec of s.sections) {
      if (sec.id === key) return `${s.name} › ${sec.title}`;
      const t = sec.children.find((c) => c.id === key);
      if (t) return `${sec.title} › ${t.title}`;
    }
  }
  return "Раздел";
}

function ImportSuccess() {
  const router = useRouter();
  const imported = useSearchParams().get("imported") === "1";
  const { data } = useLoad(async () => imported ? readImportedTasks() : [], [imported]);
  if (!imported || !data?.length) return null;

  function close() {
    sessionStorage.removeItem(IMPORTED_TASKS_KEY);
    router.replace("/dashboard/tasks?scope=mine", { scroll: false });
  }

  return (
    <Modal open onClose={close} title="Задачи успешно добавлены">
      <p className="text-sm text-fg-soft">Добавлено задач в банк — {data.length}.</p>
      <div className="mt-5 flex flex-wrap justify-end gap-2">
        <Button type="button" variant="secondary" onClick={close}>Закрыть</Button>
        <Button type="button" onClick={() => router.replace("/dashboard/tests/new?imported=1")}>Составить тест из этих задач</Button>
      </div>
    </Modal>
  );
}
