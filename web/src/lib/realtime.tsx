"use client";

import { createContext, useContext, useEffect, useRef, useState } from "react";

import { chat, CHAT_READ, currentAccessToken, refreshSession } from "./api";
import { useAuth } from "./auth";

export type RealtimeEvent =
  | { type: "reaction"; conversation_id: string; message_id: string; reactions: import("./api").Reactions }
  | { type: "typing"; conversation_id: string; name: string }
  | { type: "receipt"; conversation_id: string; user_id: string; read: boolean; at: string }
  | { type: "edited"; conversation_id: string; message_id: string; text: string; edited_at: string }
  | { type: "message"; conversation_id: string; message: import("./api").ChatMessage }
  | { type: "deleted"; conversation_id: string; message_id: string }
  | { type: "pinned"; conversation_id: string; message: null }
  | { type: "refresh"; conversation_id: string }
  // Тесты: ученик начал или сдал работу (by_teacher — завершил педагог), сервер видеосвязи увидел или потерял показ экрана.
  | {
      type: "assignment";
      kind: "started" | "submitted" | "screen" | "reviewed";
      assignment_id: string;
      attempt_id: string;
      student_id: string;
      by_teacher: boolean;
      sharing: boolean | null;
    }
  // Педагог вывел ученика из аккаунта (оставил вход на школьном компьютере) — выйти на этой вкладке сразу.
  | { type: "logout" }
  | { type: "reconnected" };

type Listener = (e: RealtimeEvent) => void;

const RealtimeContext = createContext<{ subscribe: (l: Listener) => () => void } | null>(null);

/** Одно WebSocket-подключение на вкладку. Переподключается с нарастающей паузой;
 *  после восстановления шлёт «reconnected», чтобы экраны догрузили пропущенное. */
export function RealtimeProvider({ children }: { children: React.ReactNode }) {
  const { status, signOut, user } = useAuth();
  const uid = user?.id;
  useEffect(() => {
    if (!uid) return;
    let active = Date.now();
    let sent = 0;
    const beat = () => {
      const now = Date.now();
      if (document.hidden || now - active > 120000 || now - sent < 20000) return;
      sent = now;
      void chat.activity().catch(() => {});
    };
    const touch = () => { active = Date.now(); beat(); };
    const events = ["focus", "pointerdown", "keydown", "scroll", "visibilitychange"];
    events.forEach((event) => window.addEventListener(event, touch, true));
    beat();
    const timer = setInterval(beat, 25000);
    return () => {
      events.forEach((event) => window.removeEventListener(event, touch, true));
      clearInterval(timer);
    };
  }, [uid]);
  const listeners = useRef(new Set<Listener>());
  const signOutRef = useRef(signOut);
  useEffect(() => {
    signOutRef.current = signOut;
  });

  useEffect(() => {
    if (status !== "authenticated") return;
    let ws: WebSocket | null = null;
    let stopped = false;
    let attempt = 0;
    let wasConnected = false;
    let ping: ReturnType<typeof setInterval> | undefined;
    let retry: ReturnType<typeof setTimeout> | undefined;

    const emit = (e: RealtimeEvent) => listeners.current.forEach((l) => l(e));

    async function connect() {
      const token = await currentAccessToken().catch(() => null);
      if (stopped || !token) return;
      const proto = window.location.protocol === "https:" ? "wss" : "ws";
      ws = new WebSocket(`${proto}://${window.location.host}/api/chat/ws`);
      ws.onopen = () => ws?.send(JSON.stringify({ type: "auth", token }));
      ws.onmessage = (msg) => {
        const data = JSON.parse(msg.data);
        if (data.type === "ready") {
          // Подтверждаем получение только тех сообщений, которые браузер загрузил.
          void chat.conversations().then((items) => {
            for (const c of items) {
              if (c.unread && c.last_message && c.last_message.author_id !== uid)
                void chat.delivered(c.id, c.last_message.created_at).catch(() => {});
            }
          }).catch(() => {});
          if (wasConnected) emit({ type: "reconnected" });
          wasConnected = true;
          attempt = 0;
          ping = setInterval(() => ws?.readyState === WebSocket.OPEN && ws.send('{"type":"ping"}'), 25000);
        } else if (data.type === "logout") {
          void signOutRef.current();
        } else if (data.type !== "pong") {
          if (data.type === "message" && data.message.author_id !== uid)
            void chat.delivered(data.conversation_id, data.message.created_at).catch(() => {});
          if (data.type === "receipt" && data.read && data.user_id === uid && document.hidden)
            window.dispatchEvent(new Event(CHAT_READ));
          emit(data);
        }
      };
      ws.onclose = async (event) => {
        clearInterval(ping);
        if (stopped) return;
        if (event.code === 4401) await refreshSession().catch(() => {});
        if (stopped) return;
        attempt += 1;
        retry = setTimeout(connect, Math.min(30000, 1000 * 2 ** Math.min(attempt, 5)));
      };
    }

    connect();
    return () => {
      stopped = true;
      clearInterval(ping);
      clearTimeout(retry);
      ws?.close();
    };
  }, [status, uid]);

  const [value] = useState(() => ({
    subscribe: (l: Listener) => {
      listeners.current.add(l);
      return () => {
        listeners.current.delete(l);
      };
    },
  }));

  return <RealtimeContext.Provider value={value}>{children}</RealtimeContext.Provider>;
}

export function useRealtime(listener: Listener) {
  const ctx = useContext(RealtimeContext);
  const ref = useRef(listener);
  useEffect(() => {
    ref.current = listener;
  });
  useEffect(() => {
    if (!ctx) return;
    return ctx.subscribe((e) => ref.current(e));
  }, [ctx]);
}
