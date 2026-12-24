"use client";

import { createContext, useContext, useEffect, useRef } from "react";
import { assessment, type ActivitySignal } from "./api";

export const ScreenConfirmed = createContext(false);

function collect(id: string) {
  const session = crypto.randomUUID();
  const start = performance.now();
  let task: string | null = null;
  let sequence = 0;
  let enabled = true;
  let pending: ActivitySignal[] = [];
  let sending: Promise<void> | null = null;

  function add(kind: ActivitySignal["kind"], size?: number) {
    if (!enabled) return;
    if (pending.length >= 250) pending.shift();
    pending.push({ task_id: task, kind, size, sequence: sequence++,
      elapsed_ms: Math.round(performance.now() - start), client_at: new Date().toISOString() });
  }

  function stop() {
    enabled = false;
    pending = [];
  }

  async function flush(): Promise<void> {
    if (sending) await sending;
    if (!enabled || sending || !pending.length) return;
    const batch = pending.splice(0, 50);
    sending = assessment.activity(id, session, batch).then(result => {
      if (!result.enabled) stop();
    }).catch(() => {
      // При обрыве связи сохраняем номера для дедупликации, только в памяти.
      if (enabled) pending = [...batch, ...pending].slice(-250);
    }).finally(() => { sending = null; });
    await sending;
  }

  function change(next: string | null) {
    if (next === task) return;
    if (task) add("task_leave");
    task = next;
    if (task) add("task_enter");
  }
  function visible() {
    add(document.hidden ? "tab_hidden" : "tab_visible");
    void flush();
  }
  function blur() { add("focus_lost"); }
  function focus() { add("focus_back"); }
  function leave() { change(null); void flush(); }
  function restore() { if (task) add("task_enter"); }
  function hide() { if (task) add("task_leave"); void flush(); }
  const channel = typeof BroadcastChannel !== "undefined" ? new BroadcastChannel("tm-ai-consent") : null;
  if (channel) channel.onmessage = stop;
  const timer = setInterval(() => { add("heartbeat"); void flush(); }, 5000);
  document.addEventListener("visibilitychange", visible);
  window.addEventListener("blur", blur);
  window.addEventListener("focus", focus);
  window.addEventListener("pagehide", hide);
  window.addEventListener("pageshow", restore);
  return {
    change, flush,
    paste(taskId: string, length: number) {
      change(taskId);
      add("paste", length);
      void flush();
    },
    close() {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", visible);
      window.removeEventListener("blur", blur);
      window.removeEventListener("focus", focus);
      window.removeEventListener("pagehide", hide);
      window.removeEventListener("pageshow", restore);
      channel?.close();
      leave();
    },
  };
}

export function useAttemptActivity(id: string, allowed: boolean, task?: string) {
  const screen = useContext(ScreenConfirmed);
  const tracker = useRef<ReturnType<typeof collect> | null>(null);
  useEffect(() => {
    if (!allowed || !screen || !globalThis.crypto?.randomUUID) return;
    const active = collect(id);
    tracker.current = active;
    return () => { tracker.current = null; active.close(); };
  }, [id, allowed, screen]);
  useEffect(() => { tracker.current?.change(task ?? null); }, [id, allowed, screen, task]);
  return {
    paste: (taskId: string, data: DataTransfer) => tracker.current?.paste(taskId, data.getData("text/plain").length),
    flush: () => tracker.current?.flush(),
  };
}
