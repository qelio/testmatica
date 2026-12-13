"use client";

import { ArrowLeft, Download, GripVertical, History, Plus, Trash2 } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { DraftBatchesModal } from "@/components/draft-batches-modal";
import { LogoMark } from "@/components/logo-mark";
import { Alert } from "@/components/ui";
import {
  assessment,
  type Assignment,
  type DraftBlock,
  type DraftConfig,
  type DraftGrid,
  saveFile,
} from "@/lib/api";
import { fmtLimit } from "@/lib/assignments";
import { fromInputs, toDateInput } from "@/lib/dates";
import { errorText, useLoad } from "@/lib/hooks";

const PAGE_W = 210; // мм
const MARGIN_X = 12; // мм
const CONTENT_W = PAGE_W - MARGIN_X * 2; // 186 мм
const FRONT_TOP_Y = 54; // мм — старт области блоков на лицевой стороне
const BACK_TOP_Y = 23; // мм — старт области блоков на обороте
const BOTTOM_Y = 285; // мм — нижняя граница области блоков
const SNAP = 2; // шаг привязки, мм

type EditorBlock = DraftBlock & { id: string };
type PresetKind = "scratch" | "col1" | "col2";

let nextUid = 1;
function uid() {
  return `blk_${nextUid++}`;
}

function snap(v: number) {
  return Math.round(v / SNAP) * SNAP;
}

function clamp(v: number, lo: number, hi: number) {
  return Math.min(hi, Math.max(lo, v));
}

function defaultInstructions(a: Assignment): string {
  const limit = fmtLimit(a.settings);
  const timerNote = limit ? ` На работу отводится ${limit}, таймер запускается при старте.` : "";
  return [
    `1. Откройте testmatica.ru, войдите по логину и паролю выше. В разделе «Назначенные тесты» запустите «${a.title}».${timerNote}`,
    "2. Этот лист — черновик для ваших записей и вычислений. Все ответы вводятся в ТестМатике. Лист сдаётся учителю.",
  ].join("\n");
}

/** Раскладывает список блоков на одной странице, равномерно деля высоту между всеми блоками. */
function layoutPageBlocks(items: EditorBlock[], mode: PresetKind, page: 1 | 2): EditorBlock[] {
  if (!items.length) return [];
  const topY = page === 1 ? FRONT_TOP_Y : BACK_TOP_Y;
  const gap = 3;

  if (mode === "col2") {
    const colGap = 4;
    const colW = (CONTENT_W - colGap) / 2; // 91 мм
    const rows = Math.ceil(items.length / 2);
    const avail = BOTTOM_Y - topY - gap * (rows - 1);
    const h = Math.max(18, snap(avail / rows));
    return items.map((b, i) => {
      const col = i % 2;
      const row = Math.floor(i / 2);
      const y = topY + row * (h + gap);
      const isLonelyLast = i === items.length - 1 && items.length % 2 === 1;
      return {
        ...b,
        page,
        x: MARGIN_X + col * (colW + colGap),
        y,
        w: isLonelyLast ? CONTENT_W : colW,
        h: Math.max(12, Math.min(h, BOTTOM_Y - y)),
      };
    });
  }

  const avail = BOTTOM_Y - topY - gap * (items.length - 1);
  const h = Math.max(18, snap(avail / items.length));
  return items.map((b, i) => {
    const y = topY + i * (h + gap);
    return {
      ...b,
      page,
      x: MARGIN_X,
      y,
      w: CONTENT_W,
      h: Math.max(12, Math.min(h, BOTTOM_Y - y)),
    };
  });
}

/** Перераспределяет блоки только на указанной странице, не затрагивая другую сторону. */
function reflowPage(all: EditorBlock[], page: 1 | 2, mode: PresetKind): EditorBlock[] {
  const same = all.filter((b) => b.page === page);
  const other = all.filter((b) => b.page !== page);
  return page === 1 ? [...layoutPageBlocks(same, mode, 1), ...other] : [...other, ...layoutPageBlocks(same, mode, 2)];
}

/** Перераспределяет все блоки по 1 или 2 страницам. */
function reflowAll(all: EditorBlock[], mode: PresetKind, duplex: boolean): EditorBlock[] {
  if (!duplex) return layoutPageBlocks(all, mode, 1);
  let frontCount = Math.ceil(all.length / 2);
  // В 2 колонки стараемся отдавать на лицевую сторону чётное число блоков (6 → 4+2, 10 → 6+4),
  // чтобы ряды были ровными без одиноких блоков.
  if (mode === "col2" && all.length >= 4 && frontCount % 2 === 1 && frontCount < all.length) {
    frontCount += 1;
  }
  return [
    ...layoutPageBlocks(all.slice(0, frontCount), mode, 1),
    ...layoutPageBlocks(all.slice(frontCount), mode, 2),
  ];
}

/** Сортирует блоки страницы: задания по номеру, затем свободные блоки в порядке добавления. */
function sortPageBlocks(items: EditorBlock[]): EditorBlock[] {
  const tasks = items
    .filter((b) => b.kind === "task")
    .sort((a, b) => Number(a.label) - Number(b.label));
  const scratches = items.filter((b) => b.kind === "scratch");
  return [...tasks, ...scratches];
}

function buildPresetBlocks(
  preset: PresetKind,
  taskLabels: string[],
  duplex: boolean,
  grid: DraftGrid,
  answerBox: boolean,
): EditorBlock[] {
  if (preset === "scratch") {
    const out: EditorBlock[] = [
      {
        id: uid(),
        page: 1,
        kind: "scratch",
        label: "Черновик",
        x: MARGIN_X,
        y: FRONT_TOP_Y,
        w: CONTENT_W,
        h: BOTTOM_Y - FRONT_TOP_Y,
        answer_box: false,
        grid,
      },
    ];
    if (duplex) {
      out.push({
        id: uid(),
        page: 2,
        kind: "scratch",
        label: "Черновик (оборот)",
        x: MARGIN_X,
        y: BACK_TOP_Y,
        w: CONTENT_W,
        h: BOTTOM_Y - BACK_TOP_Y,
        answer_box: false,
        grid,
      });
    }
    return out;
  }

  const taskBlocks: EditorBlock[] = taskLabels.map((lbl) => ({
    id: uid(),
    page: 1,
    kind: "task",
    label: lbl,
    x: MARGIN_X,
    y: FRONT_TOP_Y,
    w: CONTENT_W,
    h: 40,
    answer_box: answerBox,
    grid,
  }));
  return reflowAll(taskBlocks, preset, duplex);
}

/** Графический конструктор печатных черновиков A4 для назначенной работы (решение №90). */
export function DraftDesigner({ assignment: a, backHref }: { assignment: Assignment; backHref?: string }) {
  const allTasks = useMemo(
    () => Array.from({ length: Math.max(1, a.tasks_count) }, (_, i) => String(i + 1)),
    [a.tasks_count],
  );
  const defaultSubtitle = "testmatica.ru";

  const [title, setTitle] = useState(a.title);
  const [subtitle, setSubtitle] = useState(defaultSubtitle);
  const [backTitle, setBackTitle] = useState(`${a.title} · оборот`);
  const [instructions, setInstructions] = useState(() => defaultInstructions(a));
  const [footerLeft, setFooterLeft] = useState("Оборотную сторону листа можно использовать для вычислений и записей.");
  const [footerRight, setFooterRight] = useState("Черновик сдаётся учителю");
  const [duplex, setDuplex] = useState(false);
  const [activePage, setActivePage] = useState<1 | 2>(1);
  const [printMode, setPrintMode] = useState<"duplex" | "split">("duplex");
  const [showClass, setShowClass] = useState(a.target_type === "group");
  const [showVariant, setShowVariant] = useState(!!a.variants);
  const [showCredentials, setShowCredentials] = useState(true);
  const [issueTempPasswords, setIssueTempPasswords] = useState(true);
  const [includeRoster, setIncludeRoster] = useState(true);
  const [expiresDate, setExpiresDate] = useState(() =>
    toDateInput(a.opens_at ? new Date(a.opens_at) : new Date()),
  );
  const [reserveCount, setReserveCount] = useState(3);
  const [defaultGrid, setDefaultGrid] = useState<DraftGrid>("none");
  const [defaultAnswerBox, setDefaultAnswerBox] = useState(true);

  const [selectedTasks, setSelectedTasks] = useState<string[]>(() => allTasks);
  const [blocks, setBlocks] = useState<EditorBlock[]>(() =>
    buildPresetBlocks(allTasks.length >= 6 ? "col2" : "col1", allTasks, false, "none", true),
  );
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [preset, setPreset] = useState<PresetKind>(allTasks.length >= 6 ? "col2" : "col1");

  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState<string>();
  const [notice, setNotice] = useState<string>();

  // История созданных черновиков по работе
  const batches = useLoad(() => assessment.draftBatches(a.id), [a.id]);
  const [batchesOpen, setBatchesOpen] = useState(false);

  // Уведомление пропадает само через 4 секунды.
  useEffect(() => {
    if (!notice) return;
    const t = window.setTimeout(() => setNotice(undefined), 4000);
    return () => window.clearTimeout(t);
  }, [notice]);

  const selectedBlock = blocks.find((b) => b.id === selectedId) ?? null;

  function applyPreset(nextPreset: PresetKind, nextDuplex = duplex, nextTasks = selectedTasks) {
    setPreset(nextPreset);
    setDuplex(nextDuplex);
    if (!nextDuplex) setActivePage(1);
    if (nextPreset !== "scratch" && preset !== "scratch" && nextTasks === selectedTasks) {
      setBlocks((prev) => reflowAll(prev, nextPreset, nextDuplex));
    } else {
      setBlocks(buildPresetBlocks(nextPreset, nextTasks, nextDuplex, defaultGrid, defaultAnswerBox));
    }
    setSelectedId(null);
  }

  function toggleTask(lbl: string) {
    const exists = selectedTasks.includes(lbl);
    const next = exists
      ? selectedTasks.filter((x) => x !== lbl)
      : [...selectedTasks, lbl].sort((x, y) => Number(x) - Number(y));
    setSelectedTasks(next);

    setBlocks((prev) => {
      if (exists) {
        const target = prev.find((b) => b.kind === "task" && b.label === lbl);
        if (!target) return prev;
        const filtered = prev.filter((b) => b.id !== target.id);
        return reflowPage(filtered, target.page, preset);
      }
      const targetPage: 1 | 2 = duplex ? activePage : 1;
      const added: EditorBlock = {
        id: uid(),
        page: targetPage,
        kind: "task",
        label: lbl,
        x: MARGIN_X,
        y: targetPage === 1 ? FRONT_TOP_Y : BACK_TOP_Y,
        w: CONTENT_W,
        h: 40,
        answer_box: defaultAnswerBox,
        grid: defaultGrid,
      };
      const same = sortPageBlocks([...prev.filter((b) => b.page === targetPage), added]);
      const other = prev.filter((b) => b.page !== targetPage);
      const laid = layoutPageBlocks(same, preset, targetPage);
      return targetPage === 1 ? [...laid, ...other] : [...other, ...laid];
    });
  }

  function addScratchBlock() {
    const targetPage: 1 | 2 = duplex ? activePage : 1;
    const b: EditorBlock = {
      id: uid(),
      page: targetPage,
      kind: "scratch",
      label: "Черновик",
      x: MARGIN_X,
      y: targetPage === 1 ? FRONT_TOP_Y : BACK_TOP_Y,
      w: CONTENT_W,
      h: 50,
      answer_box: false,
      grid: defaultGrid,
    };
    setBlocks((prev) => reflowPage([...prev, b], targetPage, preset));
    setSelectedId(b.id);
  }

  function updateBlock(id: string, patch: Partial<EditorBlock>) {
    setBlocks((prev) => prev.map((b) => (b.id === id ? { ...b, ...patch } : b)));
  }

  function removeBlock(id: string) {
    const target = blocks.find((b) => b.id === id);
    if (target?.kind === "task") {
      setSelectedTasks((prev) => prev.filter((x) => x !== target.label));
    }
    setBlocks((prev) => {
      const filtered = prev.filter((b) => b.id !== id);
      return target ? reflowPage(filtered, target.page, preset) : filtered;
    });
    if (selectedId === id) setSelectedId(null);
  }

  function currentConfig(): DraftConfig {
    return {
      title,
      subtitle,
      back_title: backTitle,
      instructions,
      footer_left: footerLeft,
      footer_right: footerRight,
      duplex,
      show_class: showClass,
      show_variant: showVariant,
      show_credentials: showCredentials,
      reserve_count: reserveCount,
      blocks: blocks.map((b) => ({
        page: b.page,
        kind: b.kind,
        label: b.label,
        x: Math.round(b.x * 10) / 10,
        y: Math.round(b.y * 10) / 10,
        w: Math.round(b.w * 10) / 10,
        h: Math.round(b.h * 10) / 10,
        answer_box: b.answer_box,
        grid: b.grid,
      })),
    };
  }

  function applySpec(c: DraftConfig, label: string) {
    if (c.subtitle) setSubtitle(c.subtitle);
    if (c.instructions !== undefined) setInstructions(c.instructions);
    if (c.footer_left !== undefined) setFooterLeft(c.footer_left);
    if (c.footer_right !== undefined) setFooterRight(c.footer_right);
    setDuplex(!!c.duplex);
    setShowClass(c.show_class ?? true);
    setShowVariant(!!c.show_variant && !!a.variants);
    setShowCredentials(c.show_credentials ?? true);
    setReserveCount(c.reserve_count ?? 3);
    setBlocks((c.blocks ?? []).map((b) => ({ ...b, id: uid() })));
    setSelectedId(null);
    setActivePage(1);
    setNotice(`Макет «${label}» загружен`);
  }

  async function handleExport() {
    setExporting(true);
    setError(undefined);
    setNotice(undefined);
    try {
      const cfg = currentConfig();
      const effectiveMode = cfg.duplex ? printMode : "single";
      const wantZip = (cfg.duplex && effectiveMode === "split") || (includeRoster && cfg.show_credentials);
      const expIso =
        cfg.show_credentials && issueTempPasswords && expiresDate
          ? fromInputs(expiresDate, "23:59").toISOString()
          : null;
      const blob = await assessment.exportDrafts(a.id, {
        spec: cfg,
        print_mode: effectiveMode,
        include_roster: includeRoster && cfg.show_credentials,
        issue_temp_passwords: issueTempPasswords && cfg.show_credentials,
        temp_password_expires_at: expIso,
      });
      saveFile(blob, wantZip ? "chernoviki.zip" : "chernoviki.pdf");
      batches.reload();
      setNotice(
        cfg.show_credentials && issueTempPasswords
          ? "Файлы скачаны. Временные пароли выпущены и действуют до конца выбранного дня."
          : "Файлы скачаны.",
      );
    } catch (e) {
      setError(errorText(e));
    } finally {
      setExporting(false);
    }
  }

  const sampleStudent = a.students[0];
  const wantZip = (duplex && printMode === "split") || (includeRoster && showCredentials);

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3">
      {batchesOpen && (
        <DraftBatchesModal
          assignmentId={a.id}
          onClose={() => setBatchesOpen(false)}
          onChanged={batches.reload}
          onApplySpec={(spec, batchTitle) => applySpec(spec, batchTitle)}
        />
      )}
      {error && <Alert>{error}</Alert>}
      {notice && (
        <div
          role="status"
          className="fixed right-5 bottom-5 z-40 max-w-md rounded-xl border border-brand/30 bg-surface px-4 py-2.5 text-sm text-fg shadow-lg"
        >
          {notice}
        </div>
      )}

      {/* Единая компактная верхняя панель: навигация, созданные черновики и скачивание */}
      <div className="flex shrink-0 flex-wrap items-center gap-2 rounded-2xl border border-line bg-surface px-3.5 py-2">
        <div className="flex min-w-0 items-center gap-2.5">
          {backHref && (
            <Link
              href={backHref}
              title={`К работе «${a.title}»`}
              className="inline-flex h-8 items-center gap-1 rounded-lg border border-line px-2.5 text-xs font-medium text-fg-soft transition-colors hover:bg-muted hover:text-fg"
            >
              <ArrowLeft size={14} />
              К работе
            </Link>
          )}
          <div className="min-w-0">
            <h1 className="truncate text-sm font-semibold leading-tight text-fg">Черновики PDF</h1>
            <p className="truncate text-[11px] text-fg-soft">
              {a.target_title} · {a.students.length} уч.
              {a.variants ? ` · ${a.variants.length} вар.` : ""}
            </p>
          </div>
        </div>

        <div className="mx-1 hidden h-6 w-px bg-line sm:block" />

        <button
          type="button"
          onClick={() => setBatchesOpen(true)}
          className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-line bg-surface px-2.5 text-xs font-medium text-fg transition-colors hover:bg-muted"
        >
          <History size={13} />
          Созданные{batches.data && batches.data.length > 0 ? ` (${batches.data.length})` : ""}
        </button>

        <button
          type="button"
          disabled={exporting}
          onClick={() => void handleExport()}
          className="ml-auto inline-flex h-9 items-center gap-1.5 rounded-xl bg-brand px-3.5 text-xs font-semibold text-on-brand transition-colors hover:bg-brand-strong disabled:opacity-50"
        >
          <Download size={14} />
          {exporting ? "Формируем…" : wantZip ? "Скачать ZIP (черновики + ведомость)" : "Скачать черновики PDF"}
        </button>
      </div>

      {/* Основная сетка на всю высоту экрана: скролится только левая панель, лист A4 всегда целиком перед глазами */}
      <div className="grid min-h-0 flex-1 gap-4 lg:grid-cols-[330px_minmax(0,1fr)]">
        {/* Левая панель настроек */}
        <div className="space-y-2.5 lg:h-full lg:overflow-y-auto lg:pr-1">
          {/* Пресеты */}
          <section className="space-y-2 rounded-2xl border border-line bg-surface p-3.5 text-xs">
            <h2 className="font-semibold text-fg">Макет листа</h2>
            <div className="grid grid-cols-3 gap-1.5">
              {(
                [
                  ["scratch", "Свободный"],
                  ["col1", "1 колонка"],
                  ["col2", "2 колонки"],
                ] as const
              ).map(([k, label]) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => applyPreset(k)}
                  className={`rounded-lg border px-2 py-1.5 font-medium transition-colors ${
                    preset === k
                      ? "border-brand bg-brand/10 text-brand-text"
                      : "border-line text-fg-soft hover:bg-muted hover:text-fg"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-3 pt-1">
              <label className="inline-flex cursor-pointer items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={duplex}
                  onChange={(e) => applyPreset(preset, e.target.checked)}
                  className="h-3.5 w-3.5 accent-brand"
                />
                Двусторонний лист
              </label>
              <label className="ml-auto inline-flex items-center gap-1.5 text-fg-soft">
                Резервных:
                <input
                  type="number"
                  min={0}
                  max={20}
                  value={reserveCount}
                  onChange={(e) => setReserveCount(clamp(Number(e.target.value) || 0, 0, 20))}
                  className="h-7 w-14 rounded-lg border border-line bg-surface px-2 text-center text-fg"
                />
              </label>
            </div>

            {duplex && (
              <div className="grid grid-cols-2 gap-1.5 pt-1">
                <button
                  type="button"
                  onClick={() => setPrintMode("duplex")}
                  className={`rounded-lg border px-2 py-1.5 text-left transition-colors ${
                    printMode === "duplex" ? "border-brand bg-brand/10 text-brand-text" : "border-line text-fg-soft"
                  }`}
                >
                  <div className="font-medium">Дуплекс (1 PDF)</div>
                  <div className="text-[10px] opacity-80">лицо → оборот подряд</div>
                </button>
                <button
                  type="button"
                  onClick={() => setPrintMode("split")}
                  className={`rounded-lg border px-2 py-1.5 text-left transition-colors ${
                    printMode === "split" ? "border-brand bg-brand/10 text-brand-text" : "border-line text-fg-soft"
                  }`}
                >
                  <div className="font-medium">2 файла (ZIP)</div>
                  <div className="text-[10px] opacity-80">отдельно лица и обороты</div>
                </button>
              </div>
            )}
          </section>

          {/* Учётка, временные пароли, опции шапки */}
          <section className="space-y-2 rounded-2xl border border-line bg-surface p-3.5 text-xs">
            <h2 className="font-semibold text-fg">Карточка ученика и пароли</h2>
            <div className="space-y-1.5">
              <label className="flex cursor-pointer items-center gap-2">
                <input
                  type="checkbox"
                  checked={showCredentials}
                  onChange={(e) => setShowCredentials(e.target.checked)}
                  className="h-3.5 w-3.5 accent-brand"
                />
                Показывать логин и пароль
              </label>
              {showCredentials && (
                <div className="ml-5 space-y-1.5 border-l-2 border-line pl-2.5">
                  <label className="flex cursor-pointer items-start gap-2">
                    <input
                      type="checkbox"
                      checked={issueTempPasswords}
                      onChange={(e) => setIssueTempPasswords(e.target.checked)}
                      className="mt-0.5 h-3.5 w-3.5 accent-brand"
                    />
                    <span>
                      <span className="font-medium text-fg">Выпустить временные пароли</span>
                      <span className="block text-[11px] text-fg-soft">
                        Основной пароль не меняется, вход без 2FA
                      </span>
                    </span>
                  </label>
                  {issueTempPasswords && (
                    <label className="flex items-center gap-2 text-fg-soft">
                      <span>Действуют до 23:59:</span>
                      <input
                        type="date"
                        value={expiresDate}
                        onChange={(e) => setExpiresDate(e.target.value)}
                        className="h-7 rounded-lg border border-line bg-surface px-2 text-fg"
                      />
                    </label>
                  )}
                  <label className="flex cursor-pointer items-center gap-2">
                    <input
                      type="checkbox"
                      checked={includeRoster}
                      onChange={(e) => setIncludeRoster(e.target.checked)}
                      className="h-3.5 w-3.5 accent-brand"
                    />
                    Приложить ведомость учителя (PDF)
                  </label>
                </div>
              )}
              <label className="flex cursor-pointer items-center gap-2">
                <input
                  type="checkbox"
                  checked={showClass}
                  onChange={(e) => setShowClass(e.target.checked)}
                  className="h-3.5 w-3.5 accent-brand"
                />
                Показывать класс ({a.target_title})
              </label>
              {a.variants && (
                <label className="flex cursor-pointer items-center gap-2">
                  <input
                    type="checkbox"
                    checked={showVariant}
                    onChange={(e) => setShowVariant(e.target.checked)}
                    className="h-3.5 w-3.5 accent-brand"
                  />
                  Показывать номер варианта на черновике
                </label>
              )}
            </div>
          </section>

          {/* Выбор заданий и разлиновка */}
          <section className="space-y-2.5 rounded-2xl border border-line bg-surface p-3.5 text-xs">
            <div className="flex items-center justify-between gap-2">
              <h2 className="font-semibold text-fg">Задания на черновике</h2>
              <div className="flex gap-2 text-[11px]">
                <button
                  type="button"
                  onClick={() => {
                    setSelectedTasks(allTasks);
                    setBlocks((prev) => {
                      const existingTasks = new Map(
                        prev.filter((b) => b.kind === "task").map((b) => [b.label, b]),
                      );
                      const scratches = prev.filter((b) => b.kind === "scratch");
                      const tasks: EditorBlock[] = allTasks.map(
                        (lbl) =>
                          existingTasks.get(lbl) ?? {
                            id: uid(),
                            page: 1,
                            kind: "task",
                            label: lbl,
                            x: MARGIN_X,
                            y: FRONT_TOP_Y,
                            w: CONTENT_W,
                            h: 40,
                            answer_box: defaultAnswerBox,
                            grid: defaultGrid,
                          },
                      );
                      return reflowAll([...tasks, ...scratches], preset, duplex);
                    });
                  }}
                  className="text-brand-text hover:underline"
                >
                  Все
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setSelectedTasks([]);
                    setBlocks((prev) => reflowAll(prev.filter((b) => b.kind === "scratch"), preset, duplex));
                    setSelectedId(null);
                  }}
                  className="text-fg-soft hover:text-fg"
                >
                  Снять
                </button>
              </div>
            </div>

            <div className="flex flex-wrap gap-1">
              {allTasks.map((lbl) => {
                const on = selectedTasks.includes(lbl);
                return (
                  <button
                    key={lbl}
                    type="button"
                    onClick={() => toggleTask(lbl)}
                    className={`h-7 min-w-7 rounded-lg border px-2 font-semibold tabular-nums transition-colors ${
                      on ? "border-brand bg-brand/10 text-brand-text" : "border-line text-fg-soft hover:bg-muted"
                    }`}
                  >
                    {lbl}
                  </button>
                );
              })}
              <button
                type="button"
                onClick={addScratchBlock}
                className="inline-flex h-7 items-center gap-1 rounded-lg border border-dashed border-line px-2 text-fg-soft hover:border-brand hover:text-brand-text"
              >
                <Plus size={12} />
                Свободный блок
              </button>
            </div>

            <div className="space-y-1.5 border-t border-line pt-2">
              <div className="flex items-center justify-between">
                <span className="font-medium text-fg">Разлиновка блоков</span>
                <label className="inline-flex cursor-pointer items-center gap-1.5 text-fg-soft">
                  <input
                    type="checkbox"
                    checked={defaultAnswerBox}
                    onChange={(e) => {
                      const val = e.target.checked;
                      setDefaultAnswerBox(val);
                      setBlocks((prev) => prev.map((b) => (b.kind === "task" ? { ...b, answer_box: val } : b)));
                    }}
                    className="h-3.5 w-3.5 accent-brand"
                  />
                  Поле «Ответ:»
                </label>
              </div>
              <div className="grid grid-cols-3 gap-1">
                {(
                  [
                    ["none", "Пусто"],
                    ["grid5", "Клетка 5 мм"],
                    ["lines", "Линейка"],
                  ] as const
                ).map(([g, label]) => (
                  <button
                    key={g}
                    type="button"
                    onClick={() => {
                      setDefaultGrid(g);
                      setBlocks((prev) => prev.map((b) => ({ ...b, grid: g })));
                    }}
                    className={`rounded-lg border px-2 py-1 font-medium transition-colors ${
                      defaultGrid === g
                        ? "border-brand bg-brand/10 text-brand-text"
                        : "border-line text-fg-soft hover:bg-muted"
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
          </section>

          {/* Параметры выбранного блока */}
          {selectedBlock && (
            <section className="space-y-2 rounded-2xl border border-brand/40 bg-brand/5 p-3.5 text-xs">
              <div className="flex items-center justify-between">
                <h2 className="font-semibold text-fg">
                  Выбран блок: {selectedBlock.kind === "task" ? `№${selectedBlock.label}` : selectedBlock.label}
                </h2>
                <button
                  type="button"
                  onClick={() => removeBlock(selectedBlock.id)}
                  className="inline-flex items-center gap-1 text-danger hover:underline"
                >
                  <Trash2 size={12} />
                  Удалить
                </button>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <label className="space-y-1">
                  <span className="text-fg-soft">Подпись / №</span>
                  <input
                    value={selectedBlock.label}
                    maxLength={40}
                    onChange={(e) => updateBlock(selectedBlock.id, { label: e.target.value })}
                    className="h-7 w-full rounded-lg border border-line bg-surface px-2 text-fg"
                  />
                </label>
                {duplex && (
                  <label className="space-y-1">
                    <span className="text-fg-soft">Сторона листа</span>
                    <select
                      value={selectedBlock.page}
                      onChange={(e) => {
                        const p = Number(e.target.value) as 1 | 2;
                        updateBlock(selectedBlock.id, {
                          page: p,
                          y: p === 1 ? Math.max(FRONT_TOP_Y, selectedBlock.y) : BACK_TOP_Y,
                        });
                        setActivePage(p);
                      }}
                      className="h-7 w-full rounded-lg border border-line bg-surface px-2 text-fg"
                    >
                      <option value={1}>Лицевая</option>
                      <option value={2}>Оборот</option>
                    </select>
                  </label>
                )}
                <label className="space-y-1">
                  <span className="text-fg-soft">Ширина, мм</span>
                  <input
                    type="number"
                    min={20}
                    max={CONTENT_W}
                    step={2}
                    value={Math.round(selectedBlock.w)}
                    onChange={(e) =>
                      updateBlock(selectedBlock.id, {
                        w: clamp(Number(e.target.value) || 40, 20, PAGE_W - MARGIN_X - selectedBlock.x),
                      })
                    }
                    className="h-7 w-full rounded-lg border border-line bg-surface px-2 text-fg tabular-nums"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-fg-soft">Высота, мм</span>
                  <input
                    type="number"
                    min={16}
                    max={260}
                    step={2}
                    value={Math.round(selectedBlock.h)}
                    onChange={(e) =>
                      updateBlock(selectedBlock.id, {
                        h: clamp(Number(e.target.value) || 30, 16, BOTTOM_Y - selectedBlock.y),
                      })
                    }
                    className="h-7 w-full rounded-lg border border-line bg-surface px-2 text-fg tabular-nums"
                  />
                </label>
              </div>
              <div className="flex flex-wrap items-center gap-3 pt-1">
                <select
                  value={selectedBlock.grid}
                  onChange={(e) => updateBlock(selectedBlock.id, { grid: e.target.value as DraftGrid })}
                  aria-label="Разлиновка блока"
                  className="h-7 rounded-lg border border-line bg-surface px-2 text-fg"
                >
                  <option value="none">Фон: пусто</option>
                  <option value="grid5">Фон: клетка 5 мм</option>
                  <option value="lines">Фон: линейка</option>
                </select>
                {selectedBlock.kind === "task" && (
                  <label className="inline-flex cursor-pointer items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={selectedBlock.answer_box}
                      onChange={(e) => updateBlock(selectedBlock.id, { answer_box: e.target.checked })}
                      className="h-3.5 w-3.5 accent-brand"
                    />
                    Поле «Ответ:»
                  </label>
                )}
              </div>
            </section>
          )}

          {/* Тексты шапки, памятки и подвала */}
          <details className="rounded-2xl border border-line bg-surface p-3.5 text-xs">
            <summary className="cursor-pointer font-semibold text-fg">Тексты шапки, памятки и подвала</summary>
            <div className="mt-2.5 space-y-2">
              <label className="block space-y-1">
                <span className="text-fg-soft">Заголовок</span>
                <input
                  value={title}
                  maxLength={160}
                  onChange={(e) => setTitle(e.target.value)}
                  className="h-8 w-full rounded-lg border border-line bg-surface px-2.5 text-fg"
                />
              </label>
              <label className="block space-y-1">
                <span className="text-fg-soft">Подпись справа</span>
                <input
                  value={subtitle}
                  maxLength={120}
                  onChange={(e) => setSubtitle(e.target.value)}
                  className="h-8 w-full rounded-lg border border-line bg-surface px-2.5 text-fg"
                />
              </label>
              {duplex && (
                <label className="block space-y-1">
                  <span className="text-fg-soft">Заголовок оборота</span>
                  <input
                    value={backTitle}
                    maxLength={160}
                    onChange={(e) => setBackTitle(e.target.value)}
                    className="h-8 w-full rounded-lg border border-line bg-surface px-2.5 text-fg"
                  />
                </label>
              )}
              <label className="block space-y-1">
                <span className="text-fg-soft">Памятка для ученика</span>
                <textarea
                  rows={4}
                  value={instructions}
                  maxLength={2000}
                  onChange={(e) => setInstructions(e.target.value)}
                  className="w-full rounded-lg border border-line bg-surface p-2 text-fg"
                />
              </label>
              <div className="grid grid-cols-2 gap-2">
                <label className="block space-y-1">
                  <span className="text-fg-soft">Подвал слева</span>
                  <input
                    value={footerLeft}
                    maxLength={160}
                    onChange={(e) => setFooterLeft(e.target.value)}
                    className="h-8 w-full rounded-lg border border-line bg-surface px-2 text-fg"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-fg-soft">Подвал справа</span>
                  <input
                    value={footerRight}
                    maxLength={160}
                    onChange={(e) => setFooterRight(e.target.value)}
                    className="h-8 w-full rounded-lg border border-line bg-surface px-2 text-fg"
                  />
                </label>
              </div>
            </div>
          </details>
        </div>

        {/* Правая часть: интерактивный лист A4 целиком в экране */}
        <div className="flex min-h-0 flex-col gap-2 lg:h-full">
          <div className="flex shrink-0 flex-wrap items-center justify-between gap-2">
            {duplex ? (
              <div className="inline-flex rounded-xl border border-line bg-surface p-0.5 text-xs">
                <button
                  type="button"
                  onClick={() => setActivePage(1)}
                  className={`rounded-lg px-3 py-1 font-medium transition-colors ${
                    activePage === 1 ? "bg-brand text-on-brand" : "text-fg-soft hover:text-fg"
                  }`}
                >
                  Лицевая сторона ({blocks.filter((b) => b.page === 1).length})
                </button>
                <button
                  type="button"
                  onClick={() => setActivePage(2)}
                  className={`rounded-lg px-3 py-1 font-medium transition-colors ${
                    activePage === 2 ? "bg-brand text-on-brand" : "text-fg-soft hover:text-fg"
                  }`}
                >
                  Оборотная сторона ({blocks.filter((b) => b.page === 2).length})
                </button>
              </div>
            ) : (
              <span className="text-xs font-medium text-fg-soft">Лист A4 (210 × 297 мм)</span>
            )}
            <span className="text-xs text-fg-soft">Перетаскивайте блоки и тяните за края</span>
          </div>

          <div className="flex min-h-0 flex-1 items-center justify-center overflow-hidden rounded-2xl border border-line/70 bg-muted/40 p-2 sm:p-3">
            <A4Canvas
              page={activePage}
              title={activePage === 1 ? title : backTitle}
              subtitle={subtitle}
              instructions={instructions}
              footerLeft={footerLeft}
              footerRight={footerRight}
              showClass={showClass}
              showVariant={showVariant}
              showCredentials={showCredentials}
              sampleName={sampleStudent?.full_name ?? "Иванов Константин"}
              sampleClass={a.target_type === "group" ? a.target_title : ""}
              sampleVariant={sampleStudent?.variant ?? 1}
              blocks={blocks.filter((b) => b.page === activePage)}
              selectedId={selectedId}
              onSelect={setSelectedId}
              onChangeBlock={updateBlock}
            />
          </div>
        </div>
      </div>
    </div>
  );
}

function A4Canvas({
  page,
  title,
  subtitle,
  instructions,
  footerLeft,
  footerRight,
  showClass,
  showVariant,
  showCredentials,
  sampleName,
  sampleClass,
  sampleVariant,
  blocks,
  selectedId,
  onSelect,
  onChangeBlock,
}: {
  page: 1 | 2;
  title: string;
  subtitle: string;
  instructions: string;
  footerLeft: string;
  footerRight: string;
  showClass: boolean;
  showVariant: boolean;
  showCredentials: boolean;
  sampleName: string;
  sampleClass: string;
  sampleVariant: number;
  blocks: EditorBlock[];
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  onChangeBlock: (id: string, patch: Partial<EditorBlock>) => void;
}) {
  const sheetRef = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(2.5); // px per mm

  useEffect(() => {
    const el = sheetRef.current;
    if (!el) return;
    const measure = () => setScale(el.clientWidth / PAGE_W);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const startInteraction = useCallback(
    (
      e: React.PointerEvent,
      block: EditorBlock,
      mode: "move" | "resize-e" | "resize-s" | "resize-se",
    ) => {
      e.stopPropagation();
      e.preventDefault();
      onSelect(block.id);
      const startX = e.clientX;
      const startY = e.clientY;
      const orig = { x: block.x, y: block.y, w: block.w, h: block.h };
      const minY = page === 1 ? 36 : 20;

      const onMove = (ev: PointerEvent) => {
        const dx = (ev.clientX - startX) / scale;
        const dy = (ev.clientY - startY) / scale;
        if (mode === "move") {
          const nx = clamp(snap(orig.x + dx), MARGIN_X, PAGE_W - MARGIN_X - orig.w);
          const ny = clamp(snap(orig.y + dy), minY, BOTTOM_Y - orig.h);
          onChangeBlock(block.id, { x: nx, y: ny });
        } else {
          const patch: Partial<EditorBlock> = {};
          if (mode === "resize-e" || mode === "resize-se") {
            patch.w = clamp(snap(orig.w + dx), 24, PAGE_W - MARGIN_X - orig.x);
          }
          if (mode === "resize-s" || mode === "resize-se") {
            patch.h = clamp(snap(orig.h + dy), 18, BOTTOM_Y - orig.y);
          }
          onChangeBlock(block.id, patch);
        }
      };

      const onUp = () => {
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
      };
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
    },
    [onChangeBlock, onSelect, page, scale],
  );

  const px = (mmVal: number) => `${mmVal * scale}px`;

  return (
    <div
      ref={sheetRef}
      onClick={() => onSelect(null)}
      className="relative aspect-[210/297] w-full max-w-[540px] select-none overflow-hidden rounded-lg border border-line bg-white text-[#111827] shadow-md lg:h-full lg:w-auto lg:max-w-full"
    >
      {/* Шапка листа */}
      <div
        className="pointer-events-none absolute flex items-end justify-between border-b border-[#111827]"
        style={{
          left: px(MARGIN_X),
          right: px(MARGIN_X),
          top: px(8),
          height: px(9.5),
          paddingBottom: px(1.5),
        }}
      >
        <span className="truncate font-bold" style={{ fontSize: px(4.3) }}>
          {title}
        </span>
        <span className="flex shrink-0 items-center gap-1 font-bold" style={{ fontSize: px(3.0) }}>
          <span>{subtitle}</span>
          <span
            className="inline-flex shrink-0 items-center"
            style={
              {
                height: px(7.2),
                "--logo-body": "#1f9d63",
                "--logo-ink": "#0e3b2a",
              } as React.CSSProperties
            }
          >
            <LogoMark className="h-full w-auto" santa={false} />
          </span>
        </span>
      </div>

      {/* Карточка ученика и памятка (только на лицевой стороне) */}
      {page === 1 && (
        <>
          <div
            className="pointer-events-none absolute flex border border-[#1F2937]"
            style={{
              left: px(MARGIN_X),
              right: px(MARGIN_X),
              top: px(20),
              height: px(12),
            }}
          >
            <CellPreview label="ФАМИЛИЯ, ИМЯ" value={sampleName} grow={38} scale={scale} />
            {showClass && <CellPreview label="КЛАСС" value={sampleClass || "11М"} grow={13} scale={scale} bordered />}
            {showVariant && (
              <CellPreview label="ВАРИАНТ" value={String(sampleVariant)} grow={11} scale={scale} bordered />
            )}
            {showCredentials && (
              <>
                <CellPreview label="ЛОГИН" value="ivanov4821" grow={20} scale={scale} mono bordered />
                <CellPreview label="ПАРОЛЬ" value="k7p2mn4x9" grow={18} scale={scale} mono bordered />
              </>
            )}
          </div>

          <div
            className="pointer-events-none absolute overflow-hidden whitespace-pre-line text-[#111827]"
            style={{
              left: px(MARGIN_X),
              right: px(MARGIN_X),
              top: px(33.5),
              maxHeight: px(19),
              fontSize: px(2.6),
              lineHeight: 1.35,
            }}
          >
            {instructions}
          </div>
        </>
      )}

      {/* Интерактивные блоки заданий / черновика */}
      {blocks.map((b) => {
        const active = b.id === selectedId;
        const gridStyle: React.CSSProperties =
          b.grid === "grid5"
            ? {
                backgroundImage:
                  "linear-gradient(to right, #d1d5db 1px, transparent 1px), linear-gradient(to bottom, #d1d5db 1px, transparent 1px)",
                backgroundSize: `${5 * scale}px ${5 * scale}px`,
              }
            : b.grid === "lines"
              ? {
                  backgroundImage: "linear-gradient(to bottom, #d1d5db 1px, transparent 1px)",
                  backgroundSize: `100% ${7 * scale}px`,
                }
              : {};

        return (
          <div
            key={b.id}
            onClick={(e) => {
              e.stopPropagation();
              onSelect(b.id);
            }}
            onPointerDown={(e) => startInteraction(e, b, "move")}
            style={{
              left: px(b.x),
              top: px(b.y),
              width: px(b.w),
              height: px(b.h),
              ...gridStyle,
            }}
            className={`absolute cursor-move border transition-shadow ${
              active
                ? "z-20 border-[#1F9D63] ring-2 ring-[#1F9D63]/35"
                : "z-10 border-[#1F2937] hover:border-[#1F9D63]"
            }`}
          >
            {b.kind === "scratch" ? (
              <span
                className="pointer-events-none absolute font-bold text-[#4B5563] uppercase"
                style={{ left: px(2.5), top: px(1.5), fontSize: px(2.6) }}
              >
                {b.label}
              </span>
            ) : (
              <>
                <span
                  className="pointer-events-none absolute top-0 left-0 grid place-items-center border-r border-b border-[#1F2937] bg-white font-bold"
                  style={{ minWidth: px(7.5), height: px(6.2), paddingInline: px(1.5), fontSize: px(3.0) }}
                >
                  {b.label}
                </span>
                {b.answer_box && b.h >= 16 && (
                  <div
                    className="pointer-events-none absolute bottom-0 flex items-center border-t border-[#1F2937] bg-white"
                    style={{
                      right: 0,
                      width: b.w >= 115 ? px(Math.min(84, b.w * 0.45)) : "100%",
                      height: px(6.5),
                      borderLeft: b.w >= 115 ? "1px solid #1F2937" : undefined,
                    }}
                  >
                    <span
                      className="grid h-full shrink-0 place-items-center border-r border-[#1F2937] font-bold"
                      style={{ width: px(13.5), fontSize: px(2.6) }}
                    >
                      Ответ:
                    </span>
                  </div>
                )}
              </>
            )}

            {/* Ручка перетаскивания (индикатор при выделении) */}
            {active && (
              <span className="pointer-events-none absolute top-1 right-1 flex items-center gap-0.5 rounded bg-[#1F9D63] px-1 py-0.5 text-[9px] font-medium text-white">
                <GripVertical size={9} />
                {Math.round(b.w)}×{Math.round(b.h)} мм
              </span>
            )}

            {/* Ручки изменения размера: правый край, нижний край, правый нижний угол */}
            <div
              onPointerDown={(e) => startInteraction(e, b, "resize-e")}
              className="absolute top-1 right-0 bottom-1 w-2 cursor-ew-resize"
              title="Изменить ширину"
            />
            <div
              onPointerDown={(e) => startInteraction(e, b, "resize-s")}
              className="absolute right-1 bottom-0 left-1 h-2 cursor-ns-resize"
              title="Изменить высоту"
            />
            <div
              onPointerDown={(e) => startInteraction(e, b, "resize-se")}
              className={`absolute right-0 bottom-0 h-3 w-3 cursor-nwse-resize ${
                active ? "bg-[#1F9D63]" : "bg-transparent hover:bg-[#1F9D63]/50"
              }`}
              title="Изменить ширину и высоту"
            />
          </div>
        );
      })}

      {/* Подвал */}
      {(footerLeft || footerRight) && (
        <div
          className="pointer-events-none absolute flex items-center justify-between text-[#4B5563]"
          style={{
            left: px(MARGIN_X),
            right: px(MARGIN_X),
            bottom: px(4.5),
            fontSize: px(2.5),
          }}
        >
          <span>{page === 1 ? footerLeft : ""}</span>
          <span>{footerRight}</span>
        </div>
      )}
    </div>
  );
}

function CellPreview({
  label,
  value,
  grow,
  scale,
  mono = false,
  bordered = false,
}: {
  label: string;
  value: string;
  grow: number;
  scale: number;
  mono?: boolean;
  bordered?: boolean;
}) {
  return (
    <div
      className={`flex min-w-0 flex-col justify-between overflow-hidden ${bordered ? "border-l border-[#1F2937]" : ""}`}
      style={{ flex: grow, padding: `${1.0 * scale}px ${1.8 * scale}px` }}
    >
      <span className="truncate text-[#4B5563]" style={{ fontSize: `${2.1 * scale}px` }}>
        {label}
      </span>
      <span
        className={`truncate font-bold text-[#111827] ${mono ? "font-mono" : ""}`}
        style={{ fontSize: `${3.3 * scale}px` }}
      >
        {value}
      </span>
    </div>
  );
}
