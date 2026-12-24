"use client";

import { Activity, CircleAlert, CircleCheck, Monitor, Radio, Video } from "lucide-react";
import { useEffect, useState } from "react";

import { type Assignment, type ProctorQuality, video } from "@/lib/api";
import { lastAttempt } from "@/lib/assignments";

type Row = ProctorQuality["rows"][number];

const recordingLabels = {
  active: "Идёт запись", starting: "Подключение", no_screen: "Нет показа",
  missing: "Нет записи", failed: "Сбой записи", unknown: "Нет связи",
};
const signalLabels = {
  ok: "В норме", starting: "Ожидание", delayed: "Задержка", missing: "Нет данных",
  off: "Отключена", revoked: "Нет согласия",
};

function age(seconds: number) {
  return seconds < 60 ? `${seconds} с` : `${Math.floor(seconds / 60)} мин ${seconds % 60} с`;
}

function describe(r: Row) {
  const size = r.width && r.height ? `${r.width}×${r.height}` : null;
  const low = !!r.width && !!r.height && Math.min(r.width, r.height) < 720;
  const videoError = ["failed", "missing", "no_screen"].includes(r.recording);
  const signalError = ["missing", "delayed", "revoked"].includes(r.telemetry);
  const pending = r.recording === "starting" || r.telemetry === "starting";
  const issue = videoError || signalError || low;
  return { ...r, size, low, videoError, signalError, pending, issue };
}

export function QualityMonitor({ assignment }: { assignment: Assignment }) {
  const [snapshot, setSnapshot] = useState<ProctorQuality>();
  const [offline, setOffline] = useState(false);
  const id = assignment.id;

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    let current: AbortController | undefined;
    async function refresh() {
      clearTimeout(timer);
      current?.abort();
      if (document.hidden) return;
      const controller = new AbortController();
      current = controller;
      const timeout = setTimeout(() => controller.abort(), 9000);
      try {
        const data = await video.proctorQuality(id, controller.signal);
        if (controller === current) {
          setSnapshot(data);
          setOffline(false);
        }
      } catch {
        if (controller === current) setOffline(true);
      } finally {
        clearTimeout(timeout);
        if (controller === current) timer = setTimeout(refresh, 5000);
      }
    }
    function visibility() {
      setSnapshot(undefined);
      void refresh();
      if (document.hidden) current = undefined;
    }
    void refresh();
    document.addEventListener("visibilitychange", visibility);
    return () => {
      clearTimeout(timer);
      current?.abort();
      current = undefined;
      document.removeEventListener("visibilitychange", visibility);
    };
  }, [id]);

  if (offline || !snapshot) return (
    <div role="status" className="flex items-center gap-2 rounded-xl border border-line bg-surface px-3 py-2 text-xs text-fg-soft">
      <Activity size={15} />{offline ? "Сводка прокторинга недоступна. Повторяем подключение…" : "Проверяем запись и телеметрию…"}
    </div>
  );
  return <QualitySummary assignment={assignment} snapshot={snapshot} />;
}

function QualitySummary({ assignment, snapshot }: { assignment: Assignment; snapshot: ProctorQuality }) {
  const [all, setAll] = useState(false);
  const names = new Map(assignment.students.map(s => [s.student_id, s]));
  const rows = snapshot.rows.flatMap(r => {
    const student = names.get(r.student_id);
    const attempt = lastAttempt(student);
    if (!student || attempt?.id !== r.attempt_id || attempt.status !== "in_progress") return [];
    return [{ ...describe(r), name: student.full_name }];
  }).sort((a, b) => Number(b.issue) - Number(a.issue) || Number(b.pending) - Number(a.pending)
    || a.name.localeCompare(b.name, "ru"));
  const issues = rows.filter(r => r.issue);
  const pending = rows.filter(r => !r.issue && r.pending).length;
  const expected = rows.filter(r => r.telemetry !== "off").length;
  const unknown = rows.some(r => r.recording === "unknown");
  const shown = all ? rows : issues;
  const updating = rows.length !== assignment.students.filter(s => lastAttempt(s)?.status === "in_progress").length;
  const time = new Date(snapshot.checked_at).toLocaleTimeString("ru-RU");

  return (
    <section aria-label="Качество прокторинга" className="overflow-hidden rounded-xl border border-line bg-surface text-xs tabular-nums">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 px-3 py-2">
        <h2 className="inline-flex items-center gap-1.5 text-[13px] font-semibold">
          <Radio size={16} className="text-brand-text" /> Прокторинг
        </h2>
        <span role="status" className="flex items-center gap-1.5 font-medium">
          {issues.length ? <span className="inline-flex items-center gap-1 rounded-md bg-danger/10 px-2 py-1 text-danger">
            <CircleAlert size={13} /> Требуют внимания · {issues.length}
          </span> : updating ? "Обновление…" : !rows.length ? "Ждём начала работы" :
            unknown ? "Проверяем связь" : pending ? "Подключение…" :
              <span className="inline-flex items-center gap-1 text-ok"><CircleCheck size={14} /> Всё в норме</span>}
        </span>
        {!!rows.length && <>
          <span className="inline-flex items-center gap-1.5 text-fg-soft"><Video size={14} /> Запись
            <b className="text-fg">{unknown ? "—" : rows.filter(r => r.recording === "active").length}/{rows.length}</b>
          </span>
          <span className="inline-flex items-center gap-1.5 text-fg-soft"><Activity size={14} /> Телеметрия
            <b className="text-fg">{expected ? `${rows.filter(r => r.telemetry === "ok").length}/${expected}` : "выкл."}</b>
          </span>
          {!!pending && <span className="text-fg-soft">Подключаются · {pending}</span>}
        </>}
        <time title="Последняя проверка" dateTime={snapshot.checked_at} className="ml-auto text-fg-soft">{time}</time>
        {!!rows.length && <button type="button" aria-expanded={all} onClick={() => setAll(v => !v)}
          className="cursor-pointer rounded-lg border border-line px-2 py-1 font-medium hover:bg-muted">
          {all ? issues.length ? "Только проблемы" : "Свернуть" : `${rows.length === assignment.students.length ? "Все ученики" : "Решают"} · ${rows.length}`}
        </button>}
      </div>
      {unknown && <p role="status" className="border-t border-line bg-muted px-3 py-1.5">Нет связи с видеосервером. Статус записи неизвестен.</p>}
      {!!shown.length && <div className="max-h-64 overflow-auto">
        <table className="w-full border-separate border-spacing-0 text-left">
          <thead className="sticky top-0 bg-muted text-fg-soft">
            <tr>{["Ученик", "Запись экрана", "Разрешение", "Телеметрия"].map((label, i) =>
              <th key={label} className={`border-t border-line px-2 py-1.5 text-[11px] font-medium first:pl-3 ${i === 2 ? "hidden sm:table-cell" : ""}`}>{label}</th>)}</tr>
          </thead>
          <tbody>{shown.map(r =>
            <tr key={r.attempt_id} className="hover:bg-muted">
              <th scope="row" className="border-t border-line py-1.5 pr-2 pl-3 font-medium">
                <span className="flex items-center gap-2"><span aria-hidden className={`h-1.5 w-1.5 shrink-0 rounded-full ${r.issue ? "bg-danger" : r.pending || unknown ? "bg-sun" : "bg-ok"}`} />{r.name}</span>
              </th>
              <td className={`border-t border-line px-2 py-1.5 ${r.videoError ? "font-semibold text-danger" : r.recording === "active" ? "text-ok" : "text-fg-soft"}`}>
                {recordingLabels[r.recording]}
                {r.low && <span className="block text-tutor sm:hidden">Низкое разрешение · {r.size}</span>}
              </td>
              <td className={`hidden border-t border-line px-2 py-1.5 sm:table-cell ${r.low ? "font-medium text-tutor" : "text-fg-soft"}`}>
                {r.size ? <span className="flex items-center gap-1.5"><Monitor size={13} />{r.size}{r.low && " · низкое"}</span> : "—"}
              </td>
              <td className={`border-t border-line px-2 py-1.5 ${r.signalError ? "font-semibold text-danger" : r.telemetry === "ok" ? "text-ok" : "text-fg-soft"}`}>
                {signalLabels[r.telemetry]}{r.age_s !== null && <span className="font-normal"> · {age(r.age_s)} назад</span>}
              </td>
            </tr>)}</tbody>
        </table>
      </div>}
    </section>
  );
}
