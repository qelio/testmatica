"use client";

import { AdSlot } from "@/components/rsya";

import { Pencil, Plus, Trash2 } from "lucide-react";
import Link from "next/link";
import { useCallback, useRef, useState } from "react";

import { UploadChips, useUploads } from "@/components/files";
import { KIND_LABELS, MaterialView } from "@/components/material-view";
import { ModuleLaunch } from "./live-lesson";
import { ModuleWorks } from "@/components/module-works";
import { RichEditor } from "@/components/rich-editor";
import { TaskPicker } from "@/components/task-picker";
import { TaskSolver } from "@/components/task-solver";
import { ThemeScope } from "@/components/theme-scope";
import { Alert, Button, Field, Select, Spinner } from "@/components/ui";
import { content, type Material, type MaterialKind } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { errorText, useLoad } from "@/lib/hooks";

const ACCEPT: Partial<Record<MaterialKind, string>> = {
  video: ".mp4,.webm,.mov",
  pdf: ".pdf",
  file: ".doc,.docx,.odt,.rtf,.txt,.xls,.xlsx,.ods,.csv,.ppt,.pptx,.odp,.zip,.7z,.rar,.png,.jpg,.jpeg",
};

function isTheory(material: Material) {
  return material.kind === "text" || material.kind === "card";
}

export function ModuleView({ id, base }: { id: string; base: string }) {
  const { user } = useAuth();
  return <ModulePage key={`${id}:${user?.id ?? ""}`} id={id} base={base} />;
}

function ModulePage({ id, base }: { id: string; base: string }) {
  const {user}=useAuth();
  const mod = useLoad(() => content.module(id, true), [id]);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const nextStepButton = useRef<HTMLButtonElement>(null);
  const [changingSteps, setChangingSteps] = useState(false);
  const [addingInStep, setAddingInStep] = useState(false);
  const [error, setError] = useState<string>();
  const [completed, setCompleted] = useState<Set<string>>(() => new Set());
  const markCompleted = useCallback((materialId: string) => {
    setCompleted((current) => current.has(materialId) ? current : new Set([...current, materialId]));
  }, []);

  async function act(action: () => Promise<unknown>) {
    setError(undefined);
    try {
      await action();
      await mod.reload();
    } catch (e) {
      setError(errorText(e));
    }
  }

  if (mod.error) return <Alert>{mod.error}</Alert>;
  const m = mod.data;
  if (!m) return <Spinner />;
  const numbered = m.course_layout === "steps";
  const steps = [null, ...(m.steps ?? [])];
  const active = numbered && steps.includes(selected) ? selected : null;
  const materials = numbered ? m.materials.filter((mat) => mat.step_id === active) : m.materials;
  const progress = new Map<string | null, boolean>();
  if (numbered) {
    for (const material of m.materials) {
      if (material.kind !== "task") continue;
      const done = completed.has(material.id) || material.solved;
      progress.set(material.step_id, (progress.get(material.step_id) ?? true) && done);
    }
  }

  async function changeSteps(action: () => Promise<void>) {
    setChangingSteps(true);
    await act(action);
    setChangingSteps(false);
  }

  // В черновике изменений тесты относятся к модулю опубликованной версии.
  const awaitingPublication = !!(m.revision_of && !m.origin_id);
  const works = !awaitingPublication && (
    <>{user?.roles.includes("teacher") && m.materials.some(t=>t.kind==="task") && <ModuleLaunch id={m.id}/>}<ModuleWorks moduleId={m.origin_id ?? m.id} courseId={m.revision_of ?? m.course_id} inModal={numbered} /></>
  );
  const hasCardInStep = numbered && materials.some(isTheory);
  const hasTaskInStep = numbered && materials.some((mat) => mat.kind === "task");

  // Панель шагов и теория общие, компоновку задания выбирает TaskSolver.
  if (numbered) {
    const nextIndex = steps.indexOf(active) + 1;
    function selectStep(step: string | null) {
      setEditingId(null);
      setAddingInStep(false);
      setSelected(step);
    }

    function goToNextStep() {
      selectStep(steps[nextIndex]);
      nextStepButton.current?.focus({ preventScroll: true });
      nextStepButton.current?.scrollIntoView({ block: "center" });
    }

    const stepCard = materials.find((mat) => mat.kind === "card") ?? null;
    const stepTask = materials.find((mat) => mat.kind === "task") ?? null;
    const otherMaterials = materials.filter((mat) => mat.id !== stepCard?.id && mat.id !== stepTask?.id);

    const editIcons = (mat: Material) =>
      m.can_edit ? (
        <span className="inline-flex shrink-0 items-center gap-0.5">
          <button
            type="button"
            title="Изменить"
            aria-label={`Изменить «${mat.title}»`}
            onClick={() => setEditingId(mat.id)}
            className="grid h-7 w-7 place-items-center rounded-lg text-fg-soft hover:bg-muted hover:text-fg"
          >
            <Pencil size={13} />
          </button>
          <button
            type="button"
            title="Удалить"
            aria-label={`Удалить «${mat.title}»`}
            onClick={() => window.confirm(`Удалить «${mat.title}»?`) && act(() => content.deleteMaterial(mat.id))}
            className="grid h-7 w-7 place-items-center rounded-lg text-fg-soft hover:bg-danger/10 hover:text-danger"
          >
            <Trash2 size={13} />
          </button>
        </span>
      ) : undefined;

    const theoryNode = stepCard ? (
      editingId === stepCard.id ? (
        <MaterialEditor
          material={stepCard}
          steps={steps}
          onCancel={() => setEditingId(null)}
          onSaved={() => {
            setEditingId(null);
            mod.reload();
          }}
        />
      ) : (
        <MaterialView
          material={completed.has(stepCard.id) ? { ...stepCard, viewed: true } : stepCard}
          numbered
          embedded
          actions={editIcons(stepCard)}
          onStudied={markCompleted}
        />
      )
    ) : null;

    return (
      <ThemeScope page theme={m.course_theme} className="w-full lg:-mt-3">
        <div className="space-y-3">
          {error && <Alert>{error}</Alert>}

          {/* Компактная верхняя панель на всю ширину: название слева, шаги 1..N по центру, действия справа */}
          <div className="tm-card flex flex-wrap items-center justify-between gap-x-3 gap-y-2 rounded-2xl border border-line bg-surface px-4 py-2.5">
            <div className="min-w-0">
              <nav className="tm-eyebrow truncate text-[11px] leading-tight text-fg-soft">
                <Link href={`${base}/course/${m.course_id}`} className="hover:text-fg">
                  {m.course_title}
                </Link>
                <span> / {m.section_title}</span>
              </nav>
              <h1 className="tm-compact-h1 truncate font-semibold text-fg">{m.title}</h1>
            </div>

            <nav aria-label="Подразделы модуля" className="flex flex-wrap items-center gap-1">
              {steps.map((step, index) => {
                const done = progress.get(step) === true;
                const isCurrent = active === step;
                return (
                  <button
                    key={step ?? "first"}
                    ref={index === nextIndex ? nextStepButton : undefined}
                    type="button"
                    aria-label={`Подраздел ${index + 1}${done ? ", выполнен" : ""}`}
                    aria-current={isCurrent ? "step" : undefined}
                    disabled={changingSteps}
                    onClick={() => selectStep(step)}
                    className={`grid size-8 place-items-center rounded-lg border text-xs font-semibold tabular-nums transition-colors disabled:opacity-50 ${
                      isCurrent
                        ? done ? "border-ok bg-ok/15 text-ok ring-2 ring-sky ring-offset-2" : "border-sky bg-sky/15 text-fg ring-1 ring-sky"
                        : done
                          ? "border-ok/40 bg-ok/10 text-ok hover:bg-ok/20"
                          : "border-line bg-bg text-fg hover:bg-muted"
                    }`}
                  >
                    {index + 1}
                  </button>
                );
              })}
              {m.can_edit && (
                <>
                  <button
                    type="button"
                    aria-label="Добавить подраздел"
                    title="Добавить подраздел"
                    disabled={changingSteps}
                    className="grid size-8 place-items-center rounded-lg border border-dashed border-line bg-bg text-fg-soft hover:border-brand hover:text-brand-text disabled:opacity-50"
                    onClick={() =>
                      changeSteps(async () => {
                        setEditingId(null);
                        setAddingInStep(false);
                        setSelected(await content.addModuleStep(id));
                      })
                    }
                  >
                    <Plus size={14} aria-hidden="true" />
                  </button>
                  {active && materials.length === 0 && (
                    <button
                      type="button"
                      aria-label="Удалить пустой подраздел"
                      title="Удалить пустой подраздел"
                      disabled={changingSteps}
                      className="grid size-8 place-items-center rounded-lg border border-line bg-bg text-danger hover:bg-danger/10 disabled:opacity-50"
                      onClick={() =>
                        changeSteps(async () => {
                          await content.deleteModuleStep(id, active);
                          setSelected(steps[steps.indexOf(active) - 1] ?? null);
                        })
                      }
                    >
                      <Trash2 size={13} aria-hidden="true" />
                    </button>
                  )}
                </>
              )}
            </nav>

            <div className="flex shrink-0 items-center gap-1.5">
              {works}
              {m.can_edit && (
                <button
                  type="button"
                  onClick={() => setAddingInStep((v) => !v)}
                  className="inline-flex h-8 items-center gap-1 rounded-lg border border-line bg-bg px-2.5 text-xs font-medium text-fg hover:bg-muted"
                >
                  <Plus size={13} />
                  Материал
                </button>
              )}
            </div>
          </div>

          {m.description && <p className="px-1 text-xs text-fg-soft">{m.description}</p>}

          {/* 1) Блок с теорией (на всю ширину над задачей и кодом) */}
          {theoryNode}

          {/* 2) Двухколоночный сплит-экран: слева условие задачи, справа параметры + редактор кода */}
          {stepTask && stepTask.task_id ? (
            editingId === stepTask.id ? (
              <MaterialEditor
                material={stepTask}
                steps={steps}
                onCancel={() => setEditingId(null)}
                onSaved={() => {
                  setEditingId(null);
                  mod.reload();
                }}
              />
            ) : (
              <TaskSolver
                key={stepTask.id}
                taskId={stepTask.task_id}
                contextId={stepTask.id} moduleId={m.id}
                compact
                split
                onSolved={markCompleted}
                onNextStep={nextIndex < steps.length && !changingSteps ? goToNextStep : undefined}
                header={
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="min-w-0 text-base font-semibold leading-snug text-fg">{stepTask.title}</h2>
                    {editIcons(stepTask)}
                  </div>
                }
              />
            )
          ) : (
            !theoryNode && otherMaterials.length === 0 && !addingInStep && (
              <div className="tm-card rounded-2xl border border-line bg-surface p-6 text-center text-sm text-fg-soft">
                В подразделе пока нет материалов.
              </div>
            )
          )}

          {/* Дополнительные материалы (видео, pdf, ссылки, текст) — если добавлены */}
          {otherMaterials.map((mat) => (
            <div key={mat.id} className="tm-card rounded-2xl border border-line bg-surface p-4">
              {editingId === mat.id ? (
                <MaterialEditor
                  material={mat}
                  steps={steps}
                  onCancel={() => setEditingId(null)}
                  onSaved={() => {
                    setEditingId(null);
                    mod.reload();
                  }}
                />
              ) : (
                <MaterialView
                  material={isTheory(mat) && completed.has(mat.id) ? { ...mat, viewed: true } : mat}
                  numbered
                  embedded
                  actions={editIcons(mat)}
                  onStudied={isTheory(mat) ? markCompleted : undefined}
                />
              )}
            </div>
          ))}

          {m.can_edit && addingInStep && (
            <NewMaterial
              key={`${active ?? "first"}:${hasCardInStep}:${hasTaskInStep}`}
              numbered
              defaultOpen
              hasCard={hasCardInStep}
              hasTask={hasTaskInStep}
              moduleId={m.id}
              stepId={active ?? undefined}
              onClose={() => setAddingInStep(false)}
              onAdded={() => {
                setAddingInStep(false);
                mod.reload();
              }}
            />
          )}

          {awaitingPublication && (
            <p className="text-xs text-fg-soft">Тесты к новому модулю можно будет привязать, когда модератор примет изменения курса.</p>
          )}

          <div className="flex justify-between gap-3 pt-1 text-xs sm:text-sm">
            {m.prev_module_id ? (
              <Link href={`${base}/module/${m.prev_module_id}`} className="font-medium text-brand-text hover:underline">
                ← Предыдущий модуль
              </Link>
            ) : (
              <span />
            )}
            {m.next_module_id ? (
              <Link href={`${base}/module/${m.next_module_id}`} className="font-medium text-brand-text hover:underline">
                Следующий модуль →
              </Link>
            ) : (
              <Link href={`${base}/course/${m.course_id}`} className="font-medium text-brand-text hover:underline">
                К оглавлению курса
              </Link>
            )}
          </div>
        </div>
      </ThemeScope>
    );
  }

  return (
    <ThemeScope page theme={m.course_theme} className="tm-feed mx-auto w-full max-w-4xl">
    <div className="space-y-6">
      <nav className="tm-eyebrow text-sm text-fg-soft">
        <Link href={`${base}/course/${m.course_id}`} className="hover:text-fg">
          {m.course_title}
        </Link>
        <span> / {m.section_title}</span>
      </nav>
      <div>
        <div className="flex items-center justify-between gap-3">
          <h1 className="min-w-0 break-words text-2xl font-semibold tracking-tight sm:text-3xl">{m.title}</h1>
          {numbered && works}
        </div>
        {m.description && <p className="mt-2 text-fg-soft">{m.description}</p>}
      </div>
      {error && <Alert>{error}</Alert>}

      {numbered && (
        <nav aria-label="Подразделы модуля" className="flex flex-wrap items-center gap-1.5">
          {steps.map((step, index) => {
            const done = progress.get(step) === true;
            return (
              <button
                key={step ?? "first"}
                type="button"
                aria-label={`Подраздел ${index + 1}${done ? ", выполнен" : ""}`}
                aria-current={active === step ? "step" : undefined}
                disabled={changingSteps}
                onClick={() => { setEditingId(null); setSelected(step); }}
                className={`relative grid size-11 place-items-center rounded-md bg-surface text-base font-semibold tabular-nums hover:bg-muted disabled:opacity-50 after:absolute after:inset-x-2.5 after:bottom-1 after:h-0.5 after:rounded-full aria-[current=step]:after:bg-sky aria-[current=step]:ring-1 aria-[current=step]:ring-sky ${done ? "text-ok" : "text-fg"}`}
              >
                {index + 1}
              </button>
            );
          })}
          {m.can_edit && (
            <>
              <button
                type="button"
                aria-label="Добавить подраздел"
                title="Добавить подраздел"
                disabled={changingSteps}
                className="grid size-11 place-items-center rounded-md bg-surface text-fg-soft hover:bg-muted hover:text-fg disabled:opacity-50"
                onClick={() => changeSteps(async () => {
                  setEditingId(null);
                  setSelected(await content.addModuleStep(id));
                })}
              >
                <Plus size={18} aria-hidden="true" />
              </button>
              {active && materials.length === 0 && (
                <button
                  type="button"
                  aria-label="Удалить пустой подраздел"
                  title="Удалить пустой подраздел"
                  disabled={changingSteps}
                  className="grid size-11 place-items-center rounded-md bg-surface text-danger hover:bg-muted disabled:opacity-50"
                  onClick={() => changeSteps(async () => {
                    await content.deleteModuleStep(id, active);
                    setSelected(steps[steps.indexOf(active) - 1] ?? null);
                  })}
                >
                  <Trash2 size={16} aria-hidden="true" />
                </button>
              )}
            </>
          )}
        </nav>
      )}
      {materials.length === 0 && <p className="text-fg-soft">{numbered ? "В подразделе пока нет материалов." : "В модуле пока нет материалов."}</p>}
      {materials.map((mat, n) => (
        <div key={mat.id} className="tm-side-row">
          <div className="space-y-2">
          {editingId === mat.id ? (
            <MaterialEditor
              material={mat}
              steps={numbered ? steps : undefined}
              onCancel={() => setEditingId(null)}
              onSaved={() => {
                setEditingId(null);
                mod.reload();
              }}
            />
          ) : (
            <MaterialView
              material={numbered && isTheory(mat) && completed.has(mat.id) ? { ...mat, viewed: true } : mat}
              n={numbered ? undefined : n + 1}
              numbered={numbered}
              onStudied={numbered && isTheory(mat) ? markCompleted : undefined}
              onSolved={numbered && mat.kind === "task" ? markCompleted : undefined}
            />
          )}
          {m.can_edit && editingId !== mat.id && (
            <div className="flex justify-end gap-1 text-sm">
              <button aria-label="Переместить выше" disabled={n === 0} onClick={() => act(() => content.moveMaterial(mat.id, "up"))} className="rounded-lg px-2 py-1 text-fg-soft hover:bg-muted disabled:opacity-40">
                ↑
              </button>
              <button aria-label="Переместить ниже" disabled={n === materials.length - 1} onClick={() => act(() => content.moveMaterial(mat.id, "down"))} className="rounded-lg px-2 py-1 text-fg-soft hover:bg-muted disabled:opacity-40">
                ↓
              </button>
              <button onClick={() => setEditingId(mat.id)} className="rounded-lg px-2 py-1 text-fg-soft hover:bg-muted">
                Изменить
              </button>
              <button
                onClick={() => window.confirm(`Удалить «${mat.title}»?`) && act(() => content.deleteMaterial(mat.id))}
                className="rounded-lg px-2 py-1 text-danger hover:bg-muted"
              >
                Удалить
              </button>
            </div>
          )}
          </div>
          {!editingId && <AdSlot format="side" />}
        </div>
      ))}

      {m.can_edit && <NewMaterial key={active ?? "first"} numbered={numbered} moduleId={m.id} stepId={active ?? undefined} onAdded={() => mod.reload()} />}

      {awaitingPublication && (
        <p className="text-sm text-fg-soft">Тесты к новому модулю можно будет привязать, когда модератор примет изменения курса.</p>
      )}
      {!numbered && works}

      <div className="flex justify-between gap-3 border-t border-line pt-4">
        {m.prev_module_id ? (
          <Link href={`${base}/module/${m.prev_module_id}`} className="font-medium text-brand-text hover:underline">
            ← Предыдущий модуль
          </Link>
        ) : (
          <span />
        )}
        {m.next_module_id ? (
          <Link href={`${base}/module/${m.next_module_id}`} className="font-medium text-brand-text hover:underline">
            Следующий модуль →
          </Link>
        ) : (
          <Link href={`${base}/course/${m.course_id}`} className="font-medium text-brand-text hover:underline">
            К оглавлению курса
          </Link>
        )}
      </div>
    </div>
    </ThemeScope>
  );
}

function MarkdownEditor({ value, onChange, onBusyChange }: { value: string; onChange: (v: string) => void; onBusyChange: (busy: boolean) => void }) {
  return (
    <RichEditor
      label="Текст"
      value={value}
      onChange={onChange}
      onBusyChange={onBusyChange}
      placeholder="Объясните тему: текст, формулы, таблицы, картинки, файлы"
      minHeight="14rem"
    />
  );
}

function NewMaterial({
  moduleId,
  stepId,
  numbered,
  defaultOpen = false,
  hasCard = false,
  hasTask = false,
  onClose,
  onAdded,
}: {
  moduleId: string;
  stepId?: string;
  numbered: boolean;
  defaultOpen?: boolean;
  hasCard?: boolean;
  hasTask?: boolean;
  onClose?: () => void;
  onAdded: () => void;
}) {
  const defaultKind: MaterialKind = numbered ? (!hasTask ? "task" : !hasCard ? "card" : "link") : "text";
  const [open, setOpen] = useState(defaultOpen);
  const [collapsed, setCollapsed] = useState(numbered);
  const [kind, setKind] = useState<MaterialKind>(defaultKind);
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [url, setUrl] = useState("");
  const [taskId, setTaskId] = useState<string | null>(null);
  const uploads = useUploads("material", 1);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const needsFile = kind === "video" || kind === "pdf" || kind === "file";
  const [editorBusy, setEditorBusy] = useState(false); // в тексте грузится картинка или файл

  if (!open) {
    return (
      <Button variant="secondary" className="w-full border-dashed" onClick={() => setOpen(true)}>
        + Добавить материал
      </Button>
    );
  }

  return (
    <form
      className="space-y-4 rounded-2xl border border-line bg-surface p-5"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setError(undefined);
        try {
          await content.addMaterial(moduleId, {
            kind,
            step_id: stepId,
            collapsed_by_default: numbered && kind === "card" ? collapsed : undefined,
            title,
            body: kind === "text" || kind === "card" ? body : undefined,
            url: kind === "link" ? url : undefined,
            file_id: needsFile ? uploads.ids[0] : undefined,
            task_id: kind === "task" ? taskId : undefined,
          });
          setCollapsed(false);
          setTitle("");
          setBody("");
          setUrl("");
          setTaskId(null);
          uploads.clear();
          setOpen(false);
          onAdded();
        } catch (err) {
          setError(errorText(err));
        } finally {
          setBusy(false);
        }
      }}
    >
      <h3 className="font-semibold">Новый материал</h3>
      {error && <Alert>{error}</Alert>}
      <Select
        label="Тип"
        value={kind}
        onChange={(e) => {
          setKind(e.target.value as MaterialKind);
          uploads.clear();
        }}
      >
        {(Object.keys(KIND_LABELS) as MaterialKind[]).map((k) => {
          const blocked = numbered && (((k === "card" || k === "text") && hasCard) || (k === "task" && hasTask));
          return (
            <option key={k} value={k} disabled={blocked}>
              {KIND_LABELS[k]}
              {blocked ? " (уже есть в подразделе)" : ""}
            </option>
          );
        })}
      </Select>
      {kind === "task" ? (
        <>
          <TaskPicker selected={taskId} onSelect={(id, t) => { setTaskId(id); if (!title) setTitle(t); }} />
          <Field label="Название в курсе (по умолчанию — название задачи)" maxLength={200} value={title} onChange={(e) => setTitle(e.target.value)} />
        </>
      ) : (
        <Field label="Название" required maxLength={200} value={title} onChange={(e) => setTitle(e.target.value)} />
      )}
      {(kind === "text" || kind === "card") && <MarkdownEditor value={body} onChange={setBody} onBusyChange={setEditorBusy} />}
      {numbered && kind === "card" && <CollapsedOption checked={collapsed} onChange={setCollapsed} />}
      {kind === "link" && (
        <Field label="Ссылка" type="url" required placeholder="https://www.youtube.com/watch?v=…" value={url} onChange={(e) => setUrl(e.target.value)} />
      )}
      {needsFile && (
        <div className="space-y-2">
          <label className="inline-flex cursor-pointer items-center gap-2 rounded-xl border border-line px-4 py-2.5 text-sm font-medium hover:bg-muted">
            {uploads.items.length ? "Заменить файл" : "Выбрать файл"}
            <input
              type="file"
              hidden
              accept={ACCEPT[kind]}
              onChange={(e) => {
                if (e.target.files?.length) {
                  uploads.clear();
                  uploads.add(e.target.files);
                }
                e.target.value = "";
              }}
            />
          </label>
          <p className="text-xs text-fg-soft">{kind === "video" ? "MP4, WebM или MOV, до 500 МБ" : "До 500 МБ"}</p>
          <UploadChips items={uploads.items} onRemove={uploads.remove} />
        </div>
      )}
      <div className="flex gap-2">
        <Button type="button" variant="secondary" onClick={() => { setOpen(false); onClose?.(); }}>
          Отмена
        </Button>
        <Button type="submit" loading={busy || uploads.busy} disabled={(kind === "task" ? !taskId : !title.trim()) || (needsFile && !uploads.ids.length) || editorBusy} className="flex-1">
          Добавить
        </Button>
      </div>
    </form>
  );
}

function CollapsedOption({ checked, onChange }: { checked: boolean; onChange: (checked: boolean) => void }) {
  return (
    <label className="flex cursor-pointer items-center gap-2 text-sm font-medium">
      <input type="checkbox" className="size-4 accent-brand" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      Свёрнута по умолчанию
    </label>
  );
}

function MaterialEditor({ material, steps, onCancel, onSaved }: { material: Material; steps?: (string | null)[]; onCancel: () => void; onSaved: () => void }) {
  const [collapsed, setCollapsed] = useState(material.collapsed_by_default);
  const [step, setStep] = useState(material.step_id ?? "");
  const [title, setTitle] = useState(material.title);
  const [body, setBody] = useState(material.body);
  const [url, setUrl] = useState(material.url ?? "");
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [editorBusy, setEditorBusy] = useState(false); // в тексте грузится картинка или файл
  return (
    <form
      className="space-y-4 rounded-2xl border border-brand/40 bg-surface p-5"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setError(undefined);
        try {
          await content.updateMaterial(material.id, {
            title,
            ...(steps ? { step_id: step || null } : {}),
            ...(steps && material.kind === "card" ? { collapsed_by_default: collapsed } : {}),
            ...(material.kind === "text" || material.kind === "card" ? { body } : {}),
            ...(material.kind === "link" ? { url } : {}),
          });
          onSaved();
        } catch (err) {
          setError(errorText(err));
        } finally {
          setBusy(false);
        }
      }}
    >
      {error && <Alert>{error}</Alert>}
      <Field label="Название" required value={title} onChange={(e) => setTitle(e.target.value)} />
      {steps && (
        <Select label="Подраздел" value={step} onChange={(e) => setStep(e.target.value)}>
          {steps.map((id, index) => <option key={id ?? "first"} value={id ?? ""}>{index + 1}</option>)}
        </Select>
      )}
      {(material.kind === "text" || material.kind === "card") && <MarkdownEditor value={body} onChange={setBody} onBusyChange={setEditorBusy} />}
      {steps && material.kind === "card" && <CollapsedOption checked={collapsed} onChange={setCollapsed} />}
      {material.kind === "link" && <Field label="Ссылка" type="url" required value={url} onChange={(e) => setUrl(e.target.value)} />}
      {material.file && <p className="text-sm text-fg-soft">Файл: {material.file.filename}. Чтобы заменить файл, удалите материал и добавьте заново.</p>}
      <div className="flex gap-2">
        <Button type="button" variant="secondary" onClick={onCancel}>
          Отмена
        </Button>
        <Button type="submit" loading={busy} disabled={editorBusy} className="flex-1">
          Сохранить
        </Button>
      </div>
    </form>
  );
}
