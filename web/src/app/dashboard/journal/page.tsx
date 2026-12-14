"use client";

import {
  ArrowUpDown,
  CalendarRange,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Maximize2,
  Minimize2,
  Plus,
  Search,
  SlidersHorizontal,
  Trash2,
  X,
} from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useMemo, useRef, useState } from "react";

import { CellModal, PeriodGradeModal } from "@/components/journal/cell-modals";
import { defaultSchoolYear, PeriodsModal } from "@/components/journal/periods-modal";
import { Alert, EmptyState, Spinner } from "@/components/ui";
import {
  academic,
  classroom,
  type Grade,
  type GradeType,
  type GradingPeriod,
  type Journal,
  type PeriodGrade,
} from "@/lib/api";
import { fmtDate, fmtDay, sameDay, unzoned, WEEKDAYS_SHORT, zoned } from "@/lib/dates";
import { ATTENDANCE_LABELS, fmtRate, gradeTone } from "@/lib/format";
import { errorText, useLoad } from "@/lib/hooks";

// ---------- настройки отображения (localStorage) ----------

type JournalPrefs = {
  showWeight: boolean;
  showAbsence: boolean;
  showSick: boolean;
  showComment: boolean;
  showControlMarker: boolean;
  showTopics: boolean;
  showAttendanceCol: boolean;
  showFormer: boolean;
  coloredGrades: boolean;
  compact: boolean;
  decimals: 1 | 2;
};

const DEFAULT_PREFS: JournalPrefs = {
  showWeight: true,
  showAbsence: true,
  showSick: true,
  showComment: true,
  showControlMarker: true,
  showTopics: false,
  showAttendanceCol: true,
  showFormer: false,
  coloredGrades: true,
  compact: true,
  decimals: 2,
};

const PREFS_KEY = "tm:journal-prefs";
const SLOTS_KEY = "tm:journal-lesson-slots";

function loadPrefs(): JournalPrefs {
  try {
    const raw = window.localStorage.getItem(PREFS_KEY);
    if (!raw) return DEFAULT_PREFS;
    return { ...DEFAULT_PREFS, ...(JSON.parse(raw) as Partial<JournalPrefs>) };
  } catch {
    return DEFAULT_PREFS;
  }
}

function savePrefs(p: JournalPrefs): void {
  try {
    window.localStorage.setItem(PREFS_KEY, JSON.stringify(p));
  } catch {
    /* хранилище недоступно */
  }
}

/** Дополнительные формы контроля, добавленные учителем к датам (lessonId -> gradeTypeId[]). */
function loadSlots(): Record<string, string[]> {
  try {
    const raw = window.localStorage.getItem(SLOTS_KEY);
    return raw ? (JSON.parse(raw) as Record<string, string[]>) : {};
  } catch {
    return {};
  }
}

function saveSlots(slots: Record<string, string[]>): void {
  try {
    window.localStorage.setItem(SLOTS_KEY, JSON.stringify(slots));
  } catch {
    /* хранилище недоступно */
  }
}

type SortKey = "name_asc" | "name_desc" | "avg_desc" | "avg_asc";
type RangeMode = "all" | "periods" | "month";
type SettingsTab = "filters" | "display" | "view";

export default function JournalPage() {
  return (
    <Suspense fallback={<Spinner />}>
      <JournalScreen />
    </Suspense>
  );
}

function isoDateToLocalStart(iso: string): Date {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(y, (m || 1) - 1, d || 1);
}

function isoDateToLocalEndExclusive(iso: string): Date {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(y, (m || 1) - 1, (d || 1) + 1);
}

function shortTypeLabel(name: string): string {
  const low = name.toLowerCase();
  if (low.includes("контрольн")) return "контр";
  if (low.includes("самостоятельн")) return "сам";
  if (low.includes("домашн")) return "ДЗ";
  if (low.includes("тест")) return "тест";
  if (low.includes("устн")) return "устн";
  if (low.includes("урок")) return "урок";
  return name.length > 6 ? `${name.slice(0, 5)}.` : name;
}

function isControlType(name: string): boolean {
  const low = name.toLowerCase();
  return low.includes("контрольн") || low.includes("тест") || low.includes("самостоятельн") || low.includes("провероч");
}

function JournalScreen() {
  const params = useSearchParams();
  const router = useRouter();
  const groupId = params.get("group") ?? undefined;
  const studentId = params.get("student") ?? undefined;

  const [prefs, setPrefs] = useState<JournalPrefs>(loadPrefs);
  const [lessonSlots, setLessonSlots] = useState<Record<string, string[]>>(loadSlots);

  const [month, setMonth] = useState(() => {
    const d = zoned(new Date());
    return new Date(d.getFullYear(), d.getMonth(), 1);
  });
  // null означает автовыбор: если у класса есть периоды — текущий период, если нет — весь журнал.
  const [rangeModeChoice, setRangeModeChoice] = useState<RangeMode | null>(null);
  const [selectedYear, setSelectedYear] = useState<string | null>(null);
  const [selectedPeriodIds, setSelectedPeriodIds] = useState<string[] | null>(null);

  const [onlyControl, setOnlyControl] = useState(false);
  const [onlyOwn, setOnlyOwn] = useState(false);
  const [onlyGraded, setOnlyGraded] = useState(false);

  const [subject, setSubject] = useState<string | null | undefined>(undefined);
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState<SortKey>("name_asc");
  const [fullscreen, setFullscreen] = useState(false);

  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsTab, setSettingsTab] = useState<SettingsTab>("display");

  const [cell, setCell] = useState<{ lessonId: string; studentId: string; gradeTypeId?: string } | null>(null);
  const [periodModalOpen, setPeriodModalOpen] = useState(false);
  const [periodGradeTarget, setPeriodGradeTarget] = useState<{
    studentId: string;
    studentName: string;
    periodId: string | null;
    periodTitle: string;
    schoolYear: string;
    average: number | null;
    existing?: PeriodGrade;
  } | null>(null);
  const [error, setError] = useState<string>();

  const settingsRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!settingsOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      if (!settingsRef.current?.contains(e.target as Node)) setSettingsOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setSettingsOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [settingsOpen]);

  useEffect(() => {
    if (!fullscreen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setFullscreen(false);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [fullscreen]);

  const targets = useLoad(async () => {
    const [groups, students, gradeTypes] = await Promise.all([
      classroom.groups(),
      classroom.students(),
      academic.gradeTypes(),
    ]);
    return {
      groups,
      students: students.filter((s) => s.status === "active"),
      gradeTypes,
    };
  }, []);

  const periodsLoad = useLoad(
    () => (groupId ? academic.periods(groupId).catch(() => []) : Promise.resolve([])),
    [groupId],
  );
  const allPeriods = useMemo(() => periodsLoad.data ?? [], [periodsLoad.data]);
  const years = useMemo(
    () => Array.from(new Set(allPeriods.map((p) => p.school_year || defaultSchoolYear()))).sort(),
    [allPeriods],
  );

  const activeYear = useMemo(() => {
    if (selectedYear && years.includes(selectedYear)) return selectedYear;
    const todayIso = new Date().toISOString().slice(0, 10);
    const current = allPeriods.find((p) => p.starts_on <= todayIso && todayIso <= p.ends_on);
    if (current) return current.school_year || defaultSchoolYear();
    return years[years.length - 1] ?? defaultSchoolYear();
  }, [selectedYear, years, allPeriods]);

  const yearPeriods = useMemo(
    () => allPeriods.filter((p) => (p.school_year || defaultSchoolYear()) === activeYear),
    [allPeriods, activeYear],
  );

  const rangeMode: RangeMode = rangeModeChoice ?? (yearPeriods.length > 0 ? "periods" : "all");

  const activePeriods: GradingPeriod[] = useMemo(() => {
    if (rangeMode !== "periods" || yearPeriods.length === 0) return [];
    if (selectedPeriodIds !== null) {
      const picked = yearPeriods.filter((p) => selectedPeriodIds.includes(p.id));
      if (picked.length > 0) return picked;
    }
    const todayIso = new Date().toISOString().slice(0, 10);
    const current = yearPeriods.find((p) => p.starts_on <= todayIso && todayIso <= p.ends_on);
    return [current ?? yearPeriods[0]];
  }, [rangeMode, yearPeriods, selectedPeriodIds]);

  const effectiveRange = useMemo<{ from: Date | null; to: Date | null }>(() => {
    if (rangeMode === "all") return { from: null, to: null };
    if (rangeMode === "periods" && activePeriods.length > 0) {
      const minStart = activePeriods.reduce((a, b) => (a.starts_on < b.starts_on ? a : b)).starts_on;
      const maxEnd = activePeriods.reduce((a, b) => (a.ends_on > b.ends_on ? a : b)).ends_on;
      return {
        from: unzoned(isoDateToLocalStart(minStart)),
        to: unzoned(isoDateToLocalEndExclusive(maxEnd)),
      };
    }
    return {
      from: unzoned(month),
      to: unzoned(new Date(month.getFullYear(), month.getMonth() + 1, 1)),
    };
  }, [rangeMode, activePeriods, month]);

  const hasTarget = !!(groupId || studentId);
  const rangeKey = `${effectiveRange.from?.toISOString() ?? "all"}:${effectiveRange.to?.toISOString() ?? "all"}`;
  const journal = useLoad(
    () =>
      hasTarget
        ? academic.journal({ group_id: groupId, student_id: studentId }, effectiveRange.from, effectiveRange.to, subject)
        : Promise.resolve(null),
    [groupId, studentId, rangeKey, subject],
  );

  function updatePref<K extends keyof JournalPrefs>(key: K, val: JournalPrefs[K]) {
    setPrefs((prev) => {
      const next = { ...prev, [key]: val };
      savePrefs(next);
      return next;
    });
  }

  function updateLessonSlots(updater: (prev: Record<string, string[]>) => Record<string, string[]>) {
    setLessonSlots((prev) => {
      const next = updater(prev);
      saveSlots(next);
      return next;
    });
  }

  function chooseTarget(value: string) {
    const [kind, id] = value.split(":");
    setSubject(undefined);
    setSelectedYear(null);
    setSelectedPeriodIds(null);
    setRangeModeChoice(null);
    router.replace(id ? `/dashboard/journal?${kind}=${id}` : "/dashboard/journal");
  }

  const gradeTypes = targets.data?.gradeTypes ?? [];

  function handleCellClick(lessonId: string, sid: string, slotGradeTypeId?: string) {
    setCell({ lessonId, studentId: sid, gradeTypeId: slotGradeTypeId });
  }

  const monthTitle = fmtDay(month, { month: "long", year: "numeric" }).replace(" г.", "");
  const activeFilterCount = (onlyControl ? 1 : 0) + (onlyOwn ? 1 : 0) + (onlyGraded ? 1 : 0);

  return (
    <div
      className={
        fullscreen
          ? "fixed inset-0 z-40 flex flex-col gap-3 overflow-hidden bg-bg p-4 sm:p-5"
          : "flex min-h-[calc(100dvh-8rem)] w-full flex-col gap-3"
      }
    >
      {/* Воздушная верхняя строка управления (без коробки в коробке) */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <h1 className="text-xl font-semibold tracking-tight">Журнал</h1>

          <div className="relative">
            <select
              aria-label="Класс, группа или ученик"
              value={groupId ? `group:${groupId}` : studentId ? `student:${studentId}` : ""}
              onChange={(e) => chooseTarget(e.target.value)}
              className="h-9 max-w-56 cursor-pointer appearance-none rounded-xl border border-line bg-surface pr-8 pl-3 text-sm font-medium outline-none focus:border-brand"
            >
              <option value="">Выберите класс…</option>
              {targets.data && targets.data.groups.length > 0 && (
                <optgroup label="Классы и группы">
                  {targets.data.groups.map((g) => (
                    <option key={g.id} value={`group:${g.id}`}>
                      {g.title}
                    </option>
                  ))}
                </optgroup>
              )}
              {targets.data && targets.data.students.length > 0 && (
                <optgroup label="Индивидуальные занятия">
                  {targets.data.students.map((s) => (
                    <option key={s.student_id} value={`student:${s.student_id}`}>
                      {s.full_name}
                    </option>
                  ))}
                </optgroup>
              )}
            </select>
            <ChevronDown size={15} className="pointer-events-none absolute top-1/2 right-2.5 -translate-y-1/2 text-fg-soft" aria-hidden />
          </div>

          {/* Вкладки предметов прямо рядом */}
          {journal.data && journal.data.subjects.length > 1 && (
            <div className="flex flex-wrap items-center gap-1" role="tablist" aria-label="Предметы">
              {journal.data.subjects.map((x) => {
                const active = x === journal.data!.subject;
                return (
                  <button
                    key={x ?? ""}
                    role="tab"
                    aria-selected={active}
                    onClick={() => setSubject(x)}
                    className={`h-8 cursor-pointer rounded-lg px-2.5 text-xs font-medium transition-colors ${
                      active ? "bg-brand text-on-brand" : "text-fg-soft hover:bg-muted hover:text-fg"
                    }`}
                  >
                    {x ?? "Без предмета"}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Компактная правая панель: вид + периоды + фуллскрин */}
        {hasTarget && (
          <div className="flex flex-wrap items-center gap-1.5">
            {/* Единая кнопка настроек, фильтров и отображения */}
            <div ref={settingsRef} className="relative">
              <button
                type="button"
                onClick={() => setSettingsOpen((v) => !v)}
                className={`inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-xl border px-2.5 text-xs font-medium transition-colors ${
                  settingsOpen || activeFilterCount > 0
                    ? "border-brand bg-brand/10 text-brand-text"
                    : "border-line bg-surface text-fg-soft hover:bg-muted hover:text-fg"
                }`}
              >
                <SlidersHorizontal size={14} />
                <span>Вид</span>
                {activeFilterCount > 0 && (
                  <span className="grid h-4 min-w-4 place-items-center rounded-full bg-brand px-1 text-[10px] font-bold text-on-brand">
                    {activeFilterCount}
                  </span>
                )}
              </button>

              {settingsOpen && (
                <div className="absolute right-0 z-30 mt-2 w-80 rounded-2xl border border-line bg-surface p-3.5 shadow-lg">
                  <div className="flex items-center justify-between gap-2 border-b border-line pb-2.5">
                    <div className="grid flex-1 grid-cols-3 gap-1 rounded-xl bg-muted/70 p-0.5 text-xs">
                      {(
                        [
                          ["display", "Сведения"],
                          ["filters", "Фильтры"],
                          ["view", "Таблица"],
                        ] as const
                      ).map(([tab, label]) => (
                        <button
                          key={tab}
                          type="button"
                          onClick={() => setSettingsTab(tab)}
                          className={`cursor-pointer rounded-lg py-1 font-medium transition-colors ${
                            settingsTab === tab ? "bg-surface text-fg shadow-2xs" : "text-fg-soft hover:text-fg"
                          }`}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                    <button type="button" onClick={() => setSettingsOpen(false)} className="cursor-pointer text-fg-soft hover:text-fg">
                      <X size={15} />
                    </button>
                  </div>

                  {settingsTab === "display" && (
                    <div className="mt-3 space-y-2.5 text-xs">
                      <ToggleRow label="Вес отметки (5₂)" checked={prefs.showWeight} onChange={(v) => updatePref("showWeight", v)} />
                      <ToggleRow label="Пропуски и опоздания (н, о)" checked={prefs.showAbsence} onChange={(v) => updatePref("showAbsence", v)} />
                      <ToggleRow label="Болезнь (б)" checked={prefs.showSick} onChange={(v) => updatePref("showSick", v)} />
                      <ToggleRow label="Значок комментария (к)" checked={prefs.showComment} onChange={(v) => updatePref("showComment", v)} />
                      <ToggleRow label="Маркер контрольной / теста" checked={prefs.showControlMarker} onChange={(v) => updatePref("showControlMarker", v)} />
                      <ToggleRow label="Строка тем уроков и КТП" checked={prefs.showTopics} onChange={(v) => updatePref("showTopics", v)} />
                      <ToggleRow label="Столбец посещаемости" checked={prefs.showAttendanceCol} onChange={(v) => updatePref("showAttendanceCol", v)} />
                      <ToggleRow label="Выбывшие ученики" checked={prefs.showFormer} onChange={(v) => updatePref("showFormer", v)} />
                    </div>
                  )}

                  {settingsTab === "filters" && (
                    <div className="mt-3 space-y-2.5 text-xs">
                      {yearPeriods.length > 0 && rangeMode === "periods" && (
                        <div className="space-y-1.5 border-b border-line pb-2.5">
                          <p className="font-semibold text-fg-soft">Отмеченные периоды ({activeYear})</p>
                          {yearPeriods.map((p) => {
                            const checked = activePeriods.some((x) => x.id === p.id);
                            return (
                              <label key={p.id} className="flex cursor-pointer items-center gap-2">
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  onChange={(e) => {
                                    const cur = activePeriods.map((x) => x.id);
                                    const next = e.target.checked ? [...cur, p.id] : cur.filter((id) => id !== p.id);
                                    if (next.length > 0) setSelectedPeriodIds(next);
                                  }}
                                  className="h-3.5 w-3.5 accent-brand"
                                />
                                <span className="flex-1 truncate">{p.name}</span>
                                <span className="text-[11px] text-fg-soft">
                                  {p.starts_on.slice(5)}–{p.ends_on.slice(5)}
                                </span>
                              </label>
                            );
                          })}
                        </div>
                      )}
                      <label className="flex cursor-pointer items-center gap-2">
                        <input type="checkbox" checked={onlyControl} onChange={(e) => setOnlyControl(e.target.checked)} className="h-3.5 w-3.5 accent-brand" />
                        <span>Только контрольные и тесты</span>
                      </label>
                      <label className="flex cursor-pointer items-center gap-2">
                        <input type="checkbox" checked={onlyGraded} onChange={(e) => setOnlyGraded(e.target.checked)} className="h-3.5 w-3.5 accent-brand" />
                        <span>Только столбцы с оценками</span>
                      </label>
                      <label className="flex cursor-pointer items-center gap-2">
                        <input type="checkbox" checked={onlyOwn} onChange={(e) => setOnlyOwn(e.target.checked)} className="h-3.5 w-3.5 accent-brand" />
                        <span>Только мои занятия и тесты</span>
                      </label>
                      {activeFilterCount > 0 && (
                        <button
                          type="button"
                          onClick={() => {
                            setOnlyControl(false);
                            setOnlyGraded(false);
                            setOnlyOwn(false);
                          }}
                          className="cursor-pointer text-brand-text hover:underline"
                        >
                          Сбросить фильтры
                        </button>
                      )}
                    </div>
                  )}

                  {settingsTab === "view" && (
                    <div className="mt-3 space-y-3 text-xs">
                      <div>
                        <p className="mb-1.5 font-semibold text-fg-soft">Плотность сетки</p>
                        <div className="grid grid-cols-2 gap-1.5">
                          {(
                            [
                              [true, "Компактная"],
                              [false, "Просторная"],
                            ] as const
                          ).map(([c, label]) => (
                            <button
                              key={label}
                              type="button"
                              onClick={() => updatePref("compact", c)}
                              className={`cursor-pointer rounded-lg border py-1.5 font-medium ${
                                prefs.compact === c ? "border-brand bg-brand/10 text-brand-text" : "border-line hover:bg-muted"
                              }`}
                            >
                              {label}
                            </button>
                          ))}
                        </div>
                      </div>
                      <div>
                        <p className="mb-1.5 font-semibold text-fg-soft">Точность среднего</p>
                        <div className="grid grid-cols-2 gap-1.5">
                          {(
                            [
                              [2, "4,50"],
                              [1, "4,5"],
                            ] as const
                          ).map(([d, label]) => (
                            <button
                              key={d}
                              type="button"
                              onClick={() => updatePref("decimals", d)}
                              className={`cursor-pointer rounded-lg border py-1.5 font-medium ${
                                prefs.decimals === d ? "border-brand bg-brand/10 text-brand-text" : "border-line hover:bg-muted"
                              }`}
                            >
                              {label}
                            </button>
                          ))}
                        </div>
                      </div>
                      <ToggleRow label="Цветные отметки" checked={prefs.coloredGrades} onChange={(v) => updatePref("coloredGrades", v)} />
                    </div>
                  )}
                </div>
              )}
            </div>

            {groupId && journal.data?.can_manage_periods && (
              <button
                type="button"
                onClick={() => setPeriodModalOpen(true)}
                className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-xl border border-line bg-surface px-2.5 text-xs font-medium text-fg-soft transition-colors hover:bg-muted hover:text-fg"
              >
                <CalendarRange size={14} />
                <span className="hidden sm:inline">Периоды</span>
              </button>
            )}

            <button
              type="button"
              title={fullscreen ? "Свернуть" : "На весь экран"}
              aria-label={fullscreen ? "Свернуть" : "На весь экран"}
              onClick={() => setFullscreen((v) => !v)}
              className="grid h-8 w-8 cursor-pointer place-items-center rounded-xl border border-line bg-surface text-fg-soft transition-colors hover:bg-muted hover:text-fg"
            >
              {fullscreen ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
            </button>
          </div>
        )}
      </div>

      {(journal.error || error) && <Alert>{journal.error ?? error}</Alert>}

      {!hasTarget ? (
        <EmptyState
          title="Выберите класс, группу или ученика"
          text="Откроется весь журнал с уроками и тестами в единой хронологии. При желании можно настроить аттестационные периоды."
        />
      ) : !journal.data ? (
        !journal.error && <Spinner />
      ) : (
        /* Единая компактная карточка журнала на всю ширину и высоту окна */
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-2xl border border-line bg-surface">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line bg-muted/30 px-3 py-2">
            {/* Левая часть: Весь журнал / Периоды / Месяц */}
            <div className="flex flex-wrap items-center gap-1.5">
              {years.length > 1 && (
                <div className="relative">
                  <select
                    aria-label="Учебный год"
                    value={activeYear}
                    onChange={(e) => {
                      setSelectedYear(e.target.value);
                      setSelectedPeriodIds(null);
                      setRangeModeChoice("periods");
                    }}
                    className="h-7 cursor-pointer appearance-none rounded-lg border border-line bg-surface pr-7 pl-2.5 text-xs font-medium outline-none focus:border-brand"
                  >
                    {years.map((y) => (
                      <option key={y} value={y}>
                        {y}
                      </option>
                    ))}
                  </select>
                  <ChevronDown size={13} className="pointer-events-none absolute top-1/2 right-2 -translate-y-1/2 text-fg-soft" aria-hidden />
                </div>
              )}

              <div className="flex flex-wrap items-center gap-0.5 rounded-lg bg-muted/80 p-0.5 text-xs">
                <button
                  type="button"
                  onClick={() => setRangeModeChoice("all")}
                  className={`cursor-pointer rounded-md px-2.5 py-1 font-medium transition-colors ${
                    rangeMode === "all" ? "bg-surface text-brand-text shadow-2xs" : "text-fg-soft hover:text-fg"
                  }`}
                >
                  Весь журнал
                </button>
                {yearPeriods.map((p) => {
                  const active = rangeMode === "periods" && activePeriods.length === 1 && activePeriods[0].id === p.id;
                  return (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => {
                        setRangeModeChoice("periods");
                        setSelectedPeriodIds([p.id]);
                      }}
                      className={`cursor-pointer rounded-md px-2.5 py-1 font-medium transition-colors ${
                        active ? "bg-surface text-brand-text shadow-2xs" : "text-fg-soft hover:text-fg"
                      }`}
                    >
                      {p.name}
                    </button>
                  );
                })}
                {yearPeriods.length > 1 && (
                  <button
                    type="button"
                    onClick={() => {
                      setRangeModeChoice("periods");
                      setSelectedPeriodIds(yearPeriods.map((p) => p.id));
                    }}
                    className={`cursor-pointer rounded-md px-2.5 py-1 font-medium transition-colors ${
                      rangeMode === "periods" && activePeriods.length === yearPeriods.length
                        ? "bg-surface text-brand-text shadow-2xs"
                        : "text-fg-soft hover:text-fg"
                    }`}
                  >
                    Год ({activeYear})
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setRangeModeChoice("month")}
                  className={`cursor-pointer rounded-md px-2.5 py-1 font-medium transition-colors ${
                    rangeMode === "month" ? "bg-surface text-brand-text shadow-2xs" : "text-fg-soft hover:text-fg"
                  }`}
                >
                  Месяц
                </button>
              </div>

              {rangeMode === "month" && (
                <div className="flex items-center gap-0.5 text-xs">
                  <button
                    type="button"
                    aria-label="Предыдущий месяц"
                    onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() - 1, 1))}
                    className="grid h-7 w-7 cursor-pointer place-items-center rounded-lg text-fg-soft hover:bg-muted hover:text-fg"
                  >
                    <ChevronLeft size={15} />
                  </button>
                  <span className="min-w-28 text-center font-medium capitalize">{monthTitle}</span>
                  <button
                    type="button"
                    aria-label="Следующий месяц"
                    onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() + 1, 1))}
                    className="grid h-7 w-7 cursor-pointer place-items-center rounded-lg text-fg-soft hover:bg-muted hover:text-fg"
                  >
                    <ChevronRight size={15} />
                  </button>
                </div>
              )}
            </div>

            {/* Правая часть: компактный поиск ученика */}
            <label className="relative flex items-center">
              <Search size={13} className="pointer-events-none absolute left-2.5 text-fg-soft" />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Найти ученика…"
                className="h-7 w-44 rounded-lg border border-line bg-surface pr-7 pl-7 text-xs outline-none focus:border-brand sm:w-52"
              />
              {search && (
                <button
                  type="button"
                  onClick={() => setSearch("")}
                  className="absolute right-2 cursor-pointer text-fg-soft hover:text-fg"
                >
                  <X size={12} />
                </button>
              )}
            </label>
          </div>

          <div className={fullscreen ? "flex min-h-0 flex-1 flex-col overflow-auto" : "flex min-h-0 flex-1 flex-col overflow-x-auto"}>
            <JournalTable
              journal={journal.data}
              gradeTypes={gradeTypes}
              lessonSlots={lessonSlots}
              prefs={prefs}
              activePeriods={activePeriods}
              activeYear={activeYear}
              onlyControl={onlyControl}
              onlyOwn={onlyOwn}
              onlyGraded={onlyGraded}
              search={search}
              sort={sort}
              onSort={setSort}
              onCell={(lessonId, sid, gradeTypeId) => handleCellClick(lessonId, sid, gradeTypeId)}
              onUpdateLessonSlots={updateLessonSlots}
              onPeriodGrade={(target) => setPeriodGradeTarget(target)}
              onAllPresent={async (lessonId) => {
                setError(undefined);
                try {
                  await academic.allPresent(lessonId);
                  journal.reload();
                } catch (e) {
                  setError(errorText(e));
                }
              }}
            />
          </div>
        </div>
      )}

      {journal.data && (
        <CellModal
          journal={journal.data}
          cell={cell}
          gradeTypes={gradeTypes}
          onClose={() => setCell(null)}
          onChanged={() => journal.reload()}
        />
      )}

      {groupId && journal.data && (
        <PeriodsModal
          open={periodModalOpen}
          groupId={groupId}
          groupTitle={journal.data.title}
          initial={allPeriods}
          onClose={() => setPeriodModalOpen(false)}
          onSaved={() => {
            periodsLoad.reload();
            journal.reload();
          }}
        />
      )}

      {groupId && journal.data && periodGradeTarget && (
        <PeriodGradeModal
          open
          groupId={groupId}
          subject={journal.data.subject}
          studentName={periodGradeTarget.studentName}
          studentId={periodGradeTarget.studentId}
          periodId={periodGradeTarget.periodId}
          periodTitle={periodGradeTarget.periodTitle}
          schoolYear={periodGradeTarget.schoolYear}
          average={periodGradeTarget.average}
          existing={periodGradeTarget.existing}
          onClose={() => setPeriodGradeTarget(null)}
          onSaved={() => journal.reload()}
        />
      )}
    </div>
  );
}

function ToggleRow({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <label className="flex cursor-pointer items-center justify-between gap-3">
      <span className="font-medium text-fg">{label}</span>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        onClick={() => onChange(!checked)}
        className={`relative h-5 w-9 shrink-0 cursor-pointer rounded-full transition-colors ${
          checked ? "bg-brand" : "bg-fg-soft/35"
        }`}
      >
        <span
          className={`absolute top-0.5 left-0.5 h-4 w-4 rounded-full bg-surface shadow transition-transform ${
            checked ? "translate-x-4" : ""
          }`}
        />
      </button>
    </label>
  );
}

// ---------- таблица с несколькими формами контроля на дату ----------

type LessonSlotCol = {
  kind: "lesson";
  key: string;
  lessonId: string;
  slotIndex: number;
  slotsTotal: number;
  gradeTypeId: string;
  gradeTypeName: string;
  weight: number;
  at: string;
  lesson: Journal["lessons"][number];
};

type WorkCol = {
  kind: "work";
  key: string;
  workId: string;
  at: string;
  work: Journal["works"][number];
};

type TimelineCol = LessonSlotCol | WorkCol;

function fmtAvgDecimals(v: number | null, decimals: 1 | 2): string {
  if (v === null) return "—";
  return v.toFixed(decimals).replace(".", ",");
}

function weightedAverage(grades: Grade[]): number | null {
  if (grades.length === 0) return null;
  let sum = 0;
  let wSum = 0;
  for (const g of grades) {
    const w = Math.max(1, g.weight ?? 1);
    sum += g.value * w;
    wSum += w;
  }
  return wSum > 0 ? sum / wSum : null;
}

function JournalTable({
  journal,
  gradeTypes,
  lessonSlots,
  prefs,
  activePeriods,
  activeYear,
  onlyControl,
  onlyOwn,
  onlyGraded,
  search,
  sort,
  onSort,
  onCell,
  onUpdateLessonSlots,
  onPeriodGrade,
  onAllPresent,
}: {
  journal: Journal;
  gradeTypes: GradeType[];
  lessonSlots: Record<string, string[]>;
  prefs: JournalPrefs;
  activePeriods: GradingPeriod[];
  activeYear: string;
  onlyControl: boolean;
  onlyOwn: boolean;
  onlyGraded: boolean;
  search: string;
  sort: SortKey;
  onSort: (s: SortKey) => void;
  onCell: (lessonId: string, studentId: string, gradeTypeId?: string) => void;
  onUpdateLessonSlots: (updater: (prev: Record<string, string[]>) => Record<string, string[]>) => void;
  onPeriodGrade: (target: {
    studentId: string;
    studentName: string;
    periodId: string | null;
    periodTitle: string;
    schoolYear: string;
    average: number | null;
    existing?: PeriodGrade;
  }) => void;
  onAllPresent: (lessonId: string) => void;
}) {
  const [slotMenu, setSlotMenu] = useState<{ col: LessonSlotCol; top: number; left: number; hasGrades: boolean } | null>(null);
  const slotMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!slotMenu) return;
    const onPointerDown = (e: PointerEvent) => {
      if (!slotMenuRef.current?.contains(e.target as Node)) setSlotMenu(null);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setSlotMenu(null);
    };
    const onScroll = () => setSlotMenu(null);
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKey);
    window.addEventListener("scroll", onScroll, true);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKey);
      window.removeEventListener("scroll", onScroll, true);
    };
  }, [slotMenu]);
  const typeById = useMemo(() => new Map(gradeTypes.map((t) => [t.id, t])), [gradeTypes]);
  const defaultType = gradeTypes[0];

  // Группируем оценки по (lessonId, gradeTypeId, studentId) и по (workId, studentId).
  const lessonGradesBySlot = useMemo(() => {
    const map = new Map<string, Grade[]>();
    for (const g of journal.grades) {
      if (!g.lesson_id) continue;
      const key = `${g.lesson_id}:${g.grade_type_id}:${g.student_id}`;
      const list = map.get(key);
      if (list) list.push(g);
      else map.set(key, [g]);
    }
    return map;
  }, [journal.grades]);

  const workGradesByCell = useMemo(() => {
    const map = new Map<string, Grade[]>();
    for (const g of journal.grades) {
      if (g.lesson_id || !g.work_id) continue;
      const key = `${g.work_id}:${g.student_id}`;
      const list = map.get(key);
      if (list) list.push(g);
      else map.set(key, [g]);
    }
    return map;
  }, [journal.grades]);

  // Какие grade_type_id уже имеют выставленные оценки в каждом уроке.
  const usedTypesByLesson = useMemo(() => {
    const map = new Map<string, string[]>();
    for (const g of journal.grades) {
      if (!g.lesson_id) continue;
      const list = map.get(g.lesson_id) ?? [];
      if (!list.includes(g.grade_type_id)) list.push(g.grade_type_id);
      map.set(g.lesson_id, list);
    }
    return map;
  }, [journal.grades]);

  const marks = useMemo(
    () => new Map(journal.attendance.map((a) => [`${a.lesson_id}:${a.student_id}`, a.status])),
    [journal.attendance],
  );

  // Разворачиваем уроки в 1 или несколько подстолбцов (по формам контроля) и объединяем с тестами/ДЗ в единую хронологию.
  const columns: TimelineCol[] = useMemo(() => {
    const raw: TimelineCol[] = [];
    for (const lesson of journal.lessons) {
      const used = usedTypesByLesson.get(lesson.id) ?? [];
      const manual = lessonSlots[lesson.id] ?? [];
      const mergedTypes: string[] = [];
      for (const tid of [...used, ...manual]) {
        if (tid && !mergedTypes.includes(tid)) mergedTypes.push(tid);
      }
      if (mergedTypes.length === 0) {
        mergedTypes.push(defaultType?.id ?? "");
      }
      mergedTypes.forEach((tid, idx) => {
        const gt = typeById.get(tid);
        raw.push({
          kind: "lesson",
          key: `l:${lesson.id}:${tid || idx}`,
          lessonId: lesson.id,
          slotIndex: idx,
          slotsTotal: mergedTypes.length,
          gradeTypeId: tid,
          gradeTypeName: gt?.name ?? "",
          weight: gt?.weight ?? 1,
          at: lesson.starts_at,
          lesson,
        });
      });
    }
    for (const work of journal.works) {
      raw.push({
        kind: "work",
        key: `w:${work.id}`,
        workId: work.id,
        at: work.at,
        work,
      });
    }
    raw.sort((a, b) => a.at.localeCompare(b.at));

    return raw.filter((col) => {
      const own = col.kind === "lesson" ? col.lesson.own : col.work.own;
      if (onlyOwn && !own) return false;
      if (onlyGraded) {
        const hasAny =
          col.kind === "work"
            ? journal.grades.some((g) => g.work_id === col.workId)
            : journal.grades.some((g) => g.lesson_id === col.lessonId && g.grade_type_id === col.gradeTypeId);
        if (!hasAny) return false;
      }
      if (onlyControl) {
        if (col.kind === "work") return true;
        return isControlType(col.gradeTypeName);
      }
      return true;
    });
  }, [journal.lessons, journal.works, journal.grades, usedTypesByLesson, lessonSlots, defaultType, typeById, onlyControl, onlyOwn, onlyGraded]);

  // Группировка по месяцам (с годом, если журнал охватывает несколько лет!).
  const multiYear = useMemo(() => {
    const ys = new Set(columns.map((c) => zoned(c.at).getFullYear()));
    return ys.size > 1;
  }, [columns]);

  const monthGroups = useMemo(() => {
    const groups: { key: string; label: string; span: number }[] = [];
    for (const col of columns) {
      const d = zoned(col.at);
      const key = `${d.getFullYear()}-${d.getMonth()}`;
      const label = (multiYear ? fmtDay(d, { month: "short", year: "2-digit" }) : fmtDay(d, { month: "long" })).toUpperCase();
      const prev = groups[groups.length - 1];
      if (prev && prev.key === key) prev.span += 1;
      else groups.push({ key, label, span: 1 });
    }
    return groups;
  }, [columns, multiYear]);

  const finalCols = useMemo(() => {
    const list: { key: string; periodId: string | null; short: string; title: string; schoolYear: string }[] = activePeriods.map(
      (p, idx) => ({
        key: p.id,
        periodId: p.id,
        short: activePeriods.length === 1 ? "Итог" : `Ит.${idx + 1}`,
        title: p.name,
        schoolYear: p.school_year || activeYear,
      }),
    );
    if (activePeriods.length > 1) {
      list.push({
        key: `year:${activeYear}`,
        periodId: null,
        short: "Год",
        title: `Итог за ${activeYear}`,
        schoolYear: activeYear,
      });
    }
    return list;
  }, [activePeriods, activeYear]);

  const periodGradeMap = useMemo(() => {
    const map = new Map<string, PeriodGrade>();
    for (const pg of journal.period_grades) {
      const k = pg.period_id ? `${pg.student_id}:${pg.period_id}` : `${pg.student_id}:year:${pg.school_year}`;
      map.set(k, pg);
    }
    return map;
  }, [journal.period_grades]);

  const visibleKeys = useMemo(() => {
    const workSet = new Set<string>();
    const lessonTypeSet = new Set<string>();
    for (const c of columns) {
      if (c.kind === "work") workSet.add(c.workId);
      else lessonTypeSet.add(`${c.lessonId}:${c.gradeTypeId}`);
    }
    return { workSet, lessonTypeSet };
  }, [columns]);

  const studentAverages = useMemo(() => {
    const byS = new Map<string, Grade[]>();
    for (const g of journal.grades) {
      const keep = g.lesson_id
        ? visibleKeys.lessonTypeSet.has(`${g.lesson_id}:${g.grade_type_id}`)
        : g.work_id
          ? visibleKeys.workSet.has(g.work_id)
          : false;
      if (!keep) continue;
      const list = byS.get(g.student_id);
      if (list) list.push(g);
      else byS.set(g.student_id, [g]);
    }
    const avg = new Map<string, number | null>();
    for (const s of journal.students) {
      avg.set(s.id, weightedAverage(byS.get(s.id) ?? []));
    }
    return avg;
  }, [journal.grades, journal.students, visibleKeys]);

  const students = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = journal.students.filter((s) => {
      if (!prefs.showFormer && !s.current) return false;
      if (q && !s.full_name.toLowerCase().includes(q)) return false;
      return true;
    });
    return [...list].sort((a, b) => {
      if (sort === "name_asc") return a.full_name.localeCompare(b.full_name, "ru");
      if (sort === "name_desc") return b.full_name.localeCompare(a.full_name, "ru");
      const av = studentAverages.get(a.id) ?? -1;
      const bv = studentAverages.get(b.id) ?? -1;
      return sort === "avg_desc" ? bv - av : av - bv;
    });
  }, [journal.students, prefs.showFormer, search, sort, studentAverages]);

  function changeSlotType(lessonId: string, oldTypeId: string, newTypeId: string) {
    onUpdateLessonSlots((prev) => {
      const used = usedTypesByLesson.get(lessonId) ?? [];
      const cur = prev[lessonId] ? [...prev[lessonId]] : used.length ? [...used] : [oldTypeId];
      const idx = cur.indexOf(oldTypeId);
      if (idx >= 0) cur[idx] = newTypeId;
      else cur.push(newTypeId);
      return { ...prev, [lessonId]: Array.from(new Set(cur.filter(Boolean))) };
    });
    setSlotMenu(null);
  }

  function addSlotToLesson(lessonId: string) {
    onUpdateLessonSlots((prev) => {
      const used = usedTypesByLesson.get(lessonId) ?? [];
      const cur = Array.from(new Set([...used, ...(prev[lessonId] ?? [])])).filter(Boolean);
      if (cur.length === 0 && defaultType) cur.push(defaultType.id);
      const nextType = gradeTypes.find((t) => !cur.includes(t.id));
      if (!nextType) return prev;
      return { ...prev, [lessonId]: [...cur, nextType.id] };
    });
    setSlotMenu(null);
  }

  function removeSlotFromLesson(lessonId: string, typeId: string) {
    onUpdateLessonSlots((prev) => {
      const cur = (prev[lessonId] ?? []).filter((id) => id !== typeId);
      const next = { ...prev };
      if (cur.length) next[lessonId] = cur;
      else delete next[lessonId];
      return next;
    });
    setSlotMenu(null);
  }

  if (journal.students.length === 0) {
    return <EmptyState title="В группе нет учеников" />;
  }

  if (columns.length === 0 && finalCols.length === 0) {
    return (
      <div className="px-5 py-10 text-center text-sm text-fg-soft">
        В выбранном диапазоне записей нет — запланируйте занятия или назначьте тесты с оценкой в журнал.
      </div>
    );
  }

  const today = zoned(new Date());
  const cellH = prefs.compact ? "h-8" : "h-10";
  const colMinW = prefs.compact ? "min-w-10" : "min-w-13";

  return (
    <>
      <div className="flex-1">
        <table className="h-full w-full border-collapse text-sm">
      <thead>
        <tr className="border-b border-line bg-muted/25 text-[10px] font-semibold tracking-wider text-fg-soft">
          <th
            rowSpan={prefs.showTopics ? 3 : 2}
            className="sticky left-0 z-20 min-w-48 border-r border-line bg-surface px-3 py-1.5 text-left align-bottom font-medium text-fg"
          >
            <button
              type="button"
              onClick={() => onSort(sort === "name_asc" ? "name_desc" : "name_asc")}
              className="inline-flex cursor-pointer items-center gap-1 text-xs font-semibold text-fg-soft hover:text-fg"
            >
              <span>Ученики ({students.length})</span>
              <ArrowUpDown size={11} />
            </button>
          </th>

          {monthGroups.map((mg) => (
            <th key={mg.key} colSpan={mg.span} className="border-r border-line px-1.5 py-1 text-center">
              {mg.label}
            </th>
          ))}

          {finalCols.map((fc) => (
            <th
              key={fc.key}
              rowSpan={prefs.showTopics ? 3 : 2}
              title={fc.title}
              className="min-w-11 border-l border-line bg-brand/8 px-1.5 py-1.5 text-center align-bottom text-[11px] font-semibold text-brand-text"
            >
              {fc.short}
            </th>
          ))}

          <th
            rowSpan={prefs.showTopics ? 3 : 2}
            className="min-w-12 border-l border-line bg-surface px-2 py-1.5 text-center align-bottom text-[11px] font-semibold text-fg"
          >
            <button
              type="button"
              title="Сортировать по среднему"
              onClick={() => onSort(sort === "avg_desc" ? "avg_asc" : "avg_desc")}
              className="inline-flex cursor-pointer items-center gap-0.5 hover:text-brand-text"
            >
              <span>Ср.</span>
              <ArrowUpDown size={10} />
            </button>
          </th>

          {prefs.showAttendanceCol && (
            <th
              rowSpan={prefs.showTopics ? 3 : 2}
              className="min-w-12 border-l border-line bg-surface px-2 py-1.5 text-center align-bottom text-[11px] font-semibold text-fg-soft"
            >
              Посещ.
            </th>
          )}
        </tr>

        {/* Строка дат и форм контроля (можно добавлять несколько форм контроля на дату) */}
        <tr className="border-b border-line bg-surface text-center">
          {columns.map((col) => {
            const d = zoned(col.at);
            const isToday = sameDay(d, today);
            const dayNum = d.getDate();
            const wd = WEEKDAYS_SHORT[(d.getDay() + 6) % 7];

            if (col.kind === "work") {
              const w = col.work;
              const typeShort = w.grade_type ? shortTypeLabel(w.grade_type) : "тест";
              return (
                <th
                  key={col.key}
                  title={`${w.title}${w.grade_type ? ` (${w.grade_type})` : ""}`}
                  className={`${colMinW} border-r border-line/60 px-1 py-1 font-normal ${isToday ? "bg-sun/15" : "bg-brand/5"}`}
                >
                  <span className="block text-[9px] text-fg-soft">{wd}</span>
                  {w.own ? (
                    <Link href={`/dashboard/assignments/${w.id}`} className="block text-xs font-semibold text-brand-text hover:underline">
                      {dayNum}
                    </Link>
                  ) : (
                    <span className="block text-xs font-semibold">{dayNum}</span>
                  )}
                  <span className="block truncate text-[9px] font-medium text-brand-text">{typeShort}</span>
                </th>
              );
            }

            const l = col.lesson;
            const hasGradesInSlot = journal.grades.some(
              (g) => g.lesson_id === l.id && g.grade_type_id === col.gradeTypeId,
            );
            const menuOpen = slotMenu?.col.key === col.key;
            const typeShort = col.gradeTypeName ? shortTypeLabel(col.gradeTypeName) : "—";
            return (
              <th
                key={col.key}
                className={`relative ${colMinW} border-r border-line/60 px-1 py-1 font-normal ${
                  isToday ? "bg-sun/15" : !l.own ? "bg-muted/50" : ""
                } ${l.started ? "" : "text-fg-soft/50"}`}
              >
                <button
                  type="button"
                  disabled={!l.own}
                  onClick={(e) => {
                    if (menuOpen) {
                      setSlotMenu(null);
                      return;
                    }
                    const rect = e.currentTarget.getBoundingClientRect();
                    const left = Math.min(Math.max(rect.left + rect.width / 2, 124), window.innerWidth - 124);
                    setSlotMenu({ col, top: rect.bottom + 6, left, hasGrades: hasGradesInSlot });
                  }}
                  title={`${fmtDate(l.starts_at, { day: "numeric", month: "long" })} · ${col.gradeTypeName || "Форма контроля"}${l.topic ? ` · ${l.topic}` : ""}`}
                  className={`block w-full rounded px-0.5 enabled:cursor-pointer ${menuOpen ? "bg-brand/12" : "enabled:hover:bg-muted/70"}`}
                >
                  <span className="block text-[9px] text-fg-soft">{wd}</span>
                  <span className="block text-xs font-semibold">{dayNum}</span>
                  <span className="block truncate text-[9px] text-fg-soft">
                    {typeShort}
                    {prefs.showWeight && col.weight > 1 ? `×${col.weight}` : ""}
                  </span>
                </button>
              </th>
            );
          })}
        </tr>

        {prefs.showTopics && (
          <tr className="border-b border-line bg-muted/20 text-[10px] text-fg-soft">
            {columns.map((col) => {
              const topic = col.kind === "work" ? col.work.title : col.lesson.topic || col.lesson.ktp[0] || "—";
              return (
                <th key={`t-${col.key}`} title={topic} className="max-w-18 border-r border-line/60 px-1 py-0.5 font-normal">
                  <span className="block truncate">{topic}</span>
                </th>
              );
            })}
          </tr>
        )}
      </thead>

      <tbody className="border-b border-line/70">
        {students.map((s, rowIdx) => {
          const avg = studentAverages.get(s.id) ?? null;
          return (
            <tr key={s.id} className="border-b border-line/60 last:border-0 hover:bg-muted/25">
              <td className="sticky left-0 z-10 border-r border-line bg-surface px-3 py-0.5">
                <div className="flex items-center gap-2">
                  <span className="w-5 shrink-0 text-right text-[11px] text-fg-soft tabular-nums">{rowIdx + 1}</span>
                  <span className={`truncate text-xs font-medium sm:text-sm sm:font-normal ${s.current ? "text-fg" : "text-fg-soft"}`}>
                    {s.full_name}
                  </span>
                  {!s.current && <span className="shrink-0 text-[10px] text-fg-soft">(выб.)</span>}
                </div>
              </td>

              {columns.map((col) => {
                const isToday = sameDay(zoned(col.at), today);

                if (col.kind === "work") {
                  const w = col.work;
                  const cellGrades = workGradesByCell.get(`${w.id}:${s.id}`) ?? [];
                  const hint =
                    cellGrades.map((g) => `${g.grade_type}${g.comment ? `: ${g.comment}` : ""}`).join("\n") ||
                    `${w.title} — оценки пока нет`;
                  const hasComment = cellGrades.some((g) => g.comment.trim().length > 0);
                  const content = (
                    <>
                      {prefs.showControlMarker && cellGrades.length > 0 && (
                        <span aria-hidden className="absolute top-0.5 right-0.5 h-1.5 w-1.5 rounded-full bg-brand" />
                      )}
                      {cellGrades.map((g) => (
                        <span
                          key={g.id}
                          className={`text-xs font-semibold tabular-nums sm:text-sm ${prefs.coloredGrades ? gradeTone(g.value) : "text-fg"}`}
                        >
                          {g.value}
                          {prefs.showWeight && (g.weight ?? 1) > 1 && (
                            <sub className="ml-0.5 text-[9px] font-semibold text-fg-soft">{g.weight}</sub>
                          )}
                        </span>
                      ))}
                      {prefs.showComment && hasComment && (
                        <span className="rounded bg-brand/12 px-0.5 text-[9px] font-semibold text-brand-text">к</span>
                      )}
                    </>
                  );
                  return (
                    <td
                      key={col.key}
                      className={`relative border-r border-line/50 p-0 text-center ${isToday ? "bg-sun/15" : "bg-brand/5"}`}
                    >
                      {w.own ? (
                        <Link
                          href={`/dashboard/assignments/${w.id}`}
                          title={hint}
                          className={`relative flex ${cellH} w-full cursor-pointer items-center justify-center gap-0.5 hover:bg-muted/70`}
                        >
                          {content}
                        </Link>
                      ) : (
                        <span title={hint} className={`relative flex ${cellH} w-full items-center justify-center gap-0.5`}>
                          {content}
                        </span>
                      )}
                    </td>
                  );
                }

                const l = col.lesson;
                const cellGrades = lessonGradesBySlot.get(`${l.id}:${col.gradeTypeId}:${s.id}`) ?? [];
                // Посещаемость показываем в первом подстолбце даты, чтобы не дублировать на всех формах контроля.
                const mark = col.slotIndex === 0 ? marks.get(`${l.id}:${s.id}`) : undefined;
                const showMark =
                  mark &&
                  mark !== "present" &&
                  ((mark === "sick" && prefs.showSick) || ((mark === "absent" || mark === "late") && prefs.showAbsence));
                const hasComment = cellGrades.some((g) => g.comment.trim().length > 0);
                const hasControl = cellGrades.some((g) => isControlType(g.grade_type));
                const hint = [
                  mark ? ATTENDANCE_LABELS[mark].full : null,
                  ...cellGrades.map((g) => `${g.value} (${g.grade_type})${g.comment ? ` — ${g.comment}` : ""}`),
                ]
                  .filter(Boolean)
                  .join("\n");

                return (
                  <td
                    key={col.key}
                    className={`relative border-r border-line/50 p-0 text-center ${
                      isToday ? "bg-sun/15" : !l.own ? "bg-muted/35" : ""
                    }`}
                  >
                    <button
                      type="button"
                      disabled={!l.started}
                      onClick={() => onCell(l.id, s.id, col.gradeTypeId || undefined)}
                      title={hint || undefined}
                      aria-label={`${s.full_name}, ${fmtDate(l.starts_at)}`}
                      className={`relative flex ${cellH} w-full items-center justify-center gap-0.5 transition-colors enabled:cursor-pointer enabled:hover:bg-muted/70 disabled:cursor-not-allowed disabled:bg-muted/20`}
                    >
                      {prefs.showControlMarker && hasControl && (
                        <span aria-hidden className="absolute top-0.5 right-0.5 h-1.5 w-1.5 rounded-full bg-brand" />
                      )}
                      {showMark && (
                        <span
                          className={`rounded px-1 text-[10px] font-bold ${
                            mark === "absent"
                              ? "bg-danger/15 text-danger"
                              : mark === "sick"
                                ? "bg-sky/20 text-fg"
                                : "bg-sun/25 text-fg"
                          }`}
                        >
                          {ATTENDANCE_LABELS[mark].short.toLowerCase()}
                        </span>
                      )}
                      {mark === "present" && cellGrades.length === 0 && (
                        <span className="text-[11px] text-fg-soft/45">·</span>
                      )}
                      {cellGrades.map((g) => (
                        <span
                          key={g.id}
                          className={`text-xs font-semibold tabular-nums sm:text-sm ${prefs.coloredGrades ? gradeTone(g.value) : "text-fg"}`}
                        >
                          {g.value}
                          {prefs.showWeight && (g.weight ?? 1) > 1 && (
                            <sub className="ml-0.5 text-[9px] font-semibold text-fg-soft">{g.weight}</sub>
                          )}
                        </span>
                      ))}
                      {prefs.showComment && hasComment && (
                        <span className="rounded bg-brand/12 px-0.5 text-[9px] font-semibold text-brand-text">к</span>
                      )}
                    </button>
                  </td>
                );
              })}

              {finalCols.map((fc) => {
                const key = fc.periodId ? `${s.id}:${fc.periodId}` : `${s.id}:year:${fc.schoolYear}`;
                const pg = periodGradeMap.get(key);
                return (
                  <td key={fc.key} className="border-l border-line bg-brand/5 p-0 text-center">
                    {journal.can_manage_periods ? (
                      <button
                        type="button"
                        title={pg?.comment || `${fc.title}: выставить итог`}
                        onClick={() =>
                          onPeriodGrade({
                            studentId: s.id,
                            studentName: s.full_name,
                            periodId: fc.periodId,
                            periodTitle: fc.title,
                            schoolYear: fc.schoolYear,
                            average: avg,
                            existing: pg,
                          })
                        }
                        className={`flex ${cellH} w-full cursor-pointer items-center justify-center text-xs font-bold tabular-nums hover:bg-brand/15 sm:text-sm ${
                          pg ? (prefs.coloredGrades ? gradeTone(pg.value) : "text-brand-text") : "text-fg-soft/40"
                        }`}
                      >
                        {pg ? pg.value : "—"}
                      </button>
                    ) : (
                      <span className={`flex ${cellH} w-full items-center justify-center text-xs font-bold tabular-nums sm:text-sm`}>
                        {pg ? pg.value : "—"}
                      </span>
                    )}
                  </td>
                );
              })}

              <td className="border-l border-line px-2 text-center text-xs font-semibold tabular-nums sm:text-sm">
                {fmtAvgDecimals(avg, prefs.decimals)}
              </td>

              {prefs.showAttendanceCol && (
                <td className="border-l border-line px-2 text-center text-xs text-fg-soft tabular-nums">
                  {fmtRate(s.stats.attendance_rate)}
                </td>
              )}
            </tr>
          );
        })}
        {/* Пустая строка-разлиновка: тянет вертикальные границы всех столбцов до самого низа окна */}
        <tr aria-hidden className="h-full">
          <td className="sticky left-0 z-10 border-r border-line bg-surface" />
          {columns.map((col) => {
            const isToday = sameDay(zoned(col.at), today);
            const bg =
              col.kind === "work"
                ? isToday
                  ? "bg-sun/15"
                  : "bg-brand/5"
                : isToday
                  ? "bg-sun/15"
                  : !col.lesson.own
                    ? "bg-muted/35"
                    : "";
            return <td key={`fill-${col.key}`} className={`border-r border-line/50 ${bg}`} />;
          })}
          {finalCols.map((fc) => (
            <td key={`fill-${fc.key}`} className="border-l border-line bg-brand/5" />
          ))}
          <td className="border-l border-line" />
          {prefs.showAttendanceCol && <td className="border-l border-line" />}
        </tr>
      </tbody>
    </table>
      </div>

    <div className="mt-auto flex flex-wrap items-center justify-between gap-3 border-t border-line bg-muted/35 px-4 py-2 text-xs">
      <span className="text-fg-soft">
        <strong className="mr-2 font-semibold text-fg">Итого</strong>
        Клик по дате в шапке — форма контроля и добавление столбца · н/о/б — посещаемость · к — комментарий
      </span>
      <span className="flex items-center gap-4 tabular-nums">
        <span>
          Ср. балл: <strong className="text-fg">{fmtAvgDecimals(journal.stats.average, prefs.decimals)}</strong>
        </span>
        {prefs.showAttendanceCol && (
          <span className="text-fg-soft">
            Посещ.: <strong className="text-fg">{fmtRate(journal.stats.attendance_rate)}</strong>
          </span>
        )}
      </span>
    </div>

    {slotMenu && (
      <div
        ref={slotMenuRef}
        style={{ top: slotMenu.top, left: slotMenu.left }}
        className="fixed z-50 w-56 -translate-x-1/2 rounded-2xl border border-line bg-surface p-3 text-left shadow-xl"
      >
        <div className="flex items-center justify-between pb-2">
          <span className="text-xs font-semibold text-fg">Форма контроля столбца</span>
          <button type="button" onClick={() => setSlotMenu(null)} className="cursor-pointer text-fg-soft hover:text-fg">
            <X size={13} />
          </button>
        </div>
        <div className="relative">
          <select
            value={slotMenu.col.gradeTypeId}
            disabled={slotMenu.hasGrades}
            title={slotMenu.hasGrades ? "В столбце уже есть оценки — добавьте новый столбец для другой формы контроля" : undefined}
            onChange={(e) => changeSlotType(slotMenu.col.lessonId, slotMenu.col.gradeTypeId, e.target.value)}
            className="h-8 w-full cursor-pointer appearance-none rounded-lg border border-line bg-surface pr-7 pl-2.5 text-xs outline-none focus:border-brand disabled:opacity-60"
          >
            {gradeTypes.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
                {t.weight > 1 ? ` (×${t.weight})` : ""}
              </option>
            ))}
          </select>
          <ChevronDown size={13} className="pointer-events-none absolute top-1/2 right-2 -translate-y-1/2 text-fg-soft" aria-hidden />
        </div>

        <div className="mt-2.5 space-y-1 border-t border-line pt-2 text-xs">
          <button
            type="button"
            onClick={() => addSlotToLesson(slotMenu.col.lessonId)}
            className="flex w-full cursor-pointer items-center gap-1.5 rounded-lg px-2 py-1.5 text-fg hover:bg-muted"
          >
            <Plus size={13} className="text-brand-text" />
            <span>Добавить форму контроля</span>
          </button>
          {slotMenu.col.lesson.started && (
            <button
              type="button"
              onClick={() => {
                const lid = slotMenu.col.lessonId;
                setSlotMenu(null);
                onAllPresent(lid);
              }}
              className="flex w-full cursor-pointer items-center gap-1.5 rounded-lg px-2 py-1.5 text-fg hover:bg-muted"
            >
              <Check size={13} className="text-ok" />
              <span>Все присутствуют</span>
            </button>
          )}
          {!slotMenu.hasGrades && slotMenu.col.slotsTotal > 1 && (
            <button
              type="button"
              onClick={() => removeSlotFromLesson(slotMenu.col.lessonId, slotMenu.col.gradeTypeId)}
              className="flex w-full cursor-pointer items-center gap-1.5 rounded-lg px-2 py-1.5 text-danger hover:bg-danger/10"
            >
              <Trash2 size={13} />
              <span>Удалить столбец</span>
            </button>
          )}
        </div>
      </div>
    )}
    </>
  );
}
