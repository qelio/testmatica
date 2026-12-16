"use client";

import { CheckCircle2, Pause, Play, RotateCcw, SkipForward, XCircle } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";

import { RobotCanvas } from "@/components/robot/robot-canvas";
import {
  DEFAULT_KUMIR_STARTER,
  type RobotConfig,
  type RobotField,
  type RobotRunResult,
  type RobotTraceStep,
  runKumirField,
} from "@/lib/kumir";

const SPEEDS = [
  { label: "1×", ms: 340 },
  { label: "2×", ms: 160 },
  { label: "4×", ms: 65 },
];

const QUICK_COMMANDS = ["вправо", "влево", "вверх", "вниз", "закрасить"];

/** Интерактивный тренажёр Исполнителя Робот (Кумир): поле, пошаговая отладка, редактор и проверка. */
export function RobotWorkspace({
  config,
  code,
  onChange,
  onSubmit,
  submitting,
  submitLabel = "Отправить на проверку",
}: {
  config: RobotConfig;
  code: string;
  onChange: (next: string) => void;
  onSubmit?: () => void;
  submitting?: boolean;
  submitLabel?: string;
}) {
  const fields: RobotField[] = useMemo(
    () =>
      config?.fields?.length
        ? config.fields
        : [
            {
              name: "Поле 1",
              width: 6,
              height: 6,
              start: [0, 0],
              target: [5, 0],
              walls: [],
              paint_targets: [],
            },
          ],
    [config],
  );

  const [fieldIdx, setFieldIdx] = useState(0);
  const activeField = fields[Math.min(fieldIdx, fields.length - 1)];
  const [speedIdx, setSpeedIdx] = useState(0);
  const [run, setRun] = useState<RobotRunResult | null>(null);
  const [stepIdx, setStepIdx] = useState(0);
  const [playing, setPlaying] = useState(false);
  const timerRef = useRef<ReturnType<typeof setInterval>>(undefined);

  const initStep: RobotTraceStep = useMemo(
    () => ({
      line: 0,
      x: activeField.start[0],
      y: activeField.start[1],
      dir: "right",
      painted: (activeField.initial_painted ?? []).map(([x, y]) => `${x},${y}`),
      action: "init",
    }),
    [activeField],
  );

  const currentStep = run ? (run.steps[Math.min(stepIdx, run.steps.length - 1)] ?? initStep) : initStep;
  const finished = Boolean(run && stepIdx >= run.steps.length - 1);
  const crashed = Boolean(finished && run && !run.ok && currentStep.action === "crash");
  const success = Boolean(finished && run && run.ok);

  // Анимация шагов
  useEffect(() => {
    if (!playing || !run) return;
    timerRef.current = setInterval(() => {
      setStepIdx((prev) => {
        if (prev + 1 >= run.steps.length) {
          setPlaying(false);
          return run.steps.length - 1;
        }
        return prev + 1;
      });
    }, SPEEDS[speedIdx].ms);
    return () => clearInterval(timerRef.current);
  }, [playing, run, speedIdx]);

  function resetScene() {
    clearInterval(timerRef.current);
    setPlaying(false);
    setRun(null);
    setStepIdx(0);
  }

  function startRun() {
    clearInterval(timerRef.current);
    const res = runKumirField(code, activeField, config.max_steps ?? 1000);
    setRun(res);
    setStepIdx(0);
    if (res.steps.length > 1) {
      setPlaying(true);
    } else {
      setPlaying(false);
    }
  }

  function stepOnce() {
    clearInterval(timerRef.current);
    setPlaying(false);
    if (!run) {
      const res = runKumirField(code, activeField, config.max_steps ?? 1000);
      setRun(res);
      setStepIdx(res.steps.length > 1 ? 1 : 0);
      return;
    }
    setStepIdx((prev) => Math.min(prev + 1, run.steps.length - 1));
  }

  function insertCommand(cmd: string) {
    const src = code || DEFAULT_KUMIR_STARTER;
    const lines = src.split("\n");
    const konIdx = lines.findIndex((l) => l.trim().toLowerCase() === "кон");
    if (konIdx > 0) {
      lines.splice(konIdx, 0, `  ${cmd}`);
      onChange(lines.join("\n"));
    } else {
      onChange(`${src.trimEnd()}\n${cmd}`);
    }
    resetScene();
  }

  const codeLines = code.split("\n");
  const highlightLine = currentStep.line > 0 ? currentStep.line : finished && run?.errorLine ? run.errorLine : 0;

  return (
    <div className="grid gap-4 lg:grid-cols-12">
      {/* Левая колонка: поле Робота + выбор тестов + панель управления */}
      <div className="space-y-3 lg:col-span-6">
        <RobotCanvas field={activeField} step={currentStep} success={success} crashed={crashed} />

        {/* Панель управления воспроизведением */}
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-line bg-surface px-3 py-2.5">
          <div className="flex items-center gap-1.5">
            {playing ? (
              <button
                type="button"
                onClick={() => setPlaying(false)}
                className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-xl bg-sun/25 px-3.5 text-xs font-semibold text-fg hover:bg-sun/35"
              >
                <Pause size={14} /> Пауза
              </button>
            ) : (
              <button
                type="button"
                onClick={startRun}
                className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-xl bg-brand px-3.5 text-xs font-semibold text-on-brand hover:bg-brand-strong"
              >
                <Play size={14} /> Старт
              </button>
            )}
            <button
              type="button"
              onClick={stepOnce}
              title="Выполнить один шаг программы"
              className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-xl border border-line bg-surface px-3 text-xs font-medium text-fg hover:bg-muted"
            >
              <SkipForward size={14} /> Шаг
            </button>
            <button
              type="button"
              onClick={resetScene}
              title="Вернуть Робота на старт"
              className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-xl border border-line bg-surface px-3 text-xs font-medium text-fg-soft hover:bg-muted hover:text-fg"
            >
              <RotateCcw size={14} /> Заново
            </button>
          </div>

          <div className="flex items-center gap-1 rounded-xl bg-muted/70 p-0.5 text-[11px]">
            {SPEEDS.map((s, i) => (
              <button
                key={s.label}
                type="button"
                onClick={() => setSpeedIdx(i)}
                className={`cursor-pointer rounded-lg px-2 py-1 font-semibold transition-colors ${
                  speedIdx === i ? "bg-surface text-brand-text shadow-2xs" : "text-fg-soft hover:text-fg"
                }`}
              >
                {s.label}
              </button>
            ))}
          </div>
        </div>

        {/* Переключение открытых тестовых полей */}
        {fields.length > 1 && (
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-xs text-fg-soft">Тестовое поле:</span>
            {fields.map((f, i) => (
              <button
                key={i}
                type="button"
                onClick={() => {
                  setFieldIdx(i);
                  resetScene();
                }}
                className={`cursor-pointer rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors ${
                  i === fieldIdx
                    ? "border-brand bg-brand/12 text-brand-text"
                    : "border-line bg-surface text-fg-soft hover:bg-muted hover:text-fg"
                }`}
              >
                {f.name || `Поле ${i + 1}`}
              </button>
            ))}
          </div>
        )}

        {/* Локальный вердикт прогона на текущем поле */}
        {finished && run && (
          <div
            className={`flex items-start gap-2 rounded-xl border px-3.5 py-2.5 text-xs ${
              run.ok
                ? "border-ok/30 bg-ok/10 text-ok"
                : "border-danger/30 bg-danger/10 text-danger"
            }`}
          >
            {run.ok ? <CheckCircle2 size={16} className="mt-0.5 shrink-0" /> : <XCircle size={16} className="mt-0.5 shrink-0" />}
            <div>
              <p className="font-semibold">
                {run.ok ? `Поле «${activeField.name}» пройдено (шагов: ${run.steps.length - 1})` : run.error}
              </p>
              {run.ok && onSubmit && (
                <p className="mt-0.5 opacity-85">Нажмите «{submitLabel}», чтобы проверить на всех тестах и засчитать задачу.</p>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Правая колонка: редактор Кумира с подсветкой строки + быстрые команды */}
      <div className="flex flex-col space-y-2.5 lg:col-span-6">
        <div className="overflow-hidden rounded-2xl border border-line bg-[#1e2430] text-[#e5e9f0]">
          <div className="flex items-center justify-between gap-2 border-b border-white/10 px-3.5 py-2">
            <span className="font-mono text-xs text-white/75">&lt;/&gt; Кумир · Робот</span>
            {onSubmit && (
              <button
                type="button"
                disabled={submitting || !code.trim()}
                onClick={onSubmit}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-ok px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-ok/90 disabled:cursor-not-allowed disabled:opacity-50"
              >
                <Play size={12} fill="currentColor" />
                {submitting ? "Проверяю…" : submitLabel}
              </button>
            )}
          </div>

          <div className="relative flex font-mono text-sm leading-6">
            {/* Номера строк с подсветкой текущей строки при отладке */}
            <div
              aria-hidden
              className="w-10 shrink-0 border-r border-white/10 bg-black/20 py-3 pr-2 text-right text-xs text-white/35 select-none"
            >
              {codeLines.map((_, i) => {
                const ln = i + 1;
                const active = highlightLine === ln;
                return (
                  <div
                    key={ln}
                    className={`h-6 leading-6 ${
                      active ? (crashed || (finished && run && !run.ok) ? "font-bold text-rose-400" : "font-bold text-emerald-400") : ""
                    }`}
                  >
                    {ln}
                  </div>
                );
              })}
            </div>
            <textarea
              value={code}
              onChange={(e) => {
                onChange(e.target.value);
                if (run) resetScene();
              }}
              spellCheck={false}
              rows={Math.max(10, codeLines.length + 1)}
              className="min-h-[240px] w-full resize-y bg-transparent p-3 font-mono text-sm leading-6 text-[#e5e9f0] outline-none"
              placeholder={DEFAULT_KUMIR_STARTER}
            />
          </div>
        </div>

        {/* Быстрая вставка команд Кумира */}
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[11px] text-fg-soft">Команды:</span>
          {QUICK_COMMANDS.map((cmd) => (
            <button
              key={cmd}
              type="button"
              onClick={() => insertCommand(cmd)}
              className="cursor-pointer rounded-lg border border-line bg-surface px-2 py-0.5 font-mono text-xs text-fg transition-colors hover:border-brand/50 hover:text-brand-text"
            >
              {cmd}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
