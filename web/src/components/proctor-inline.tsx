"use client";

import { LiveKitRoom, useDataChannel, useTracks, VideoTrack, type TrackReferenceOrPlaceholder } from "@livekit/components-react";
import { Track } from "livekit-client";
import { AlertTriangle, Maximize2, Video, VideoOff, X } from "lucide-react";
import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";

import { assessment, type ProctorJoin, video } from "@/lib/api";
import { fmtTime } from "@/lib/dates";
import { errorText } from "@/lib/hooks";
import { decode, encode, EVENT_LABELS, PROCTOR_TOPIC, type ProctorState } from "@/lib/proctoring";

type ProctorContextValue = {
  active: boolean;
  connecting: boolean;
  screenOf: (studentId: string) => TrackReferenceOrPlaceholder | undefined;
  cameraOf: (studentId: string) => TrackReferenceOrPlaceholder | undefined;
  states: Record<string, ProctorState>;
  requestCamera: (studentId: string, on: boolean) => void;
  openZoom: (studentId: string, name: string) => void;
};

const IDLE_CTX: ProctorContextValue = {
  active: false,
  connecting: false,
  screenOf: () => undefined,
  cameraOf: () => undefined,
  states: {},
  requestCamera: () => {},
  openZoom: () => {},
};

const ProctorContext = createContext<ProctorContextValue>(IDLE_CTX);

export function useProctorInline() {
  return useContext(ProctorContext);
}

/** Провайдер встроенного прокторинга: подключается к LiveKit только когда включён чекбокс показа экранов. */
export function ProctorProvider({
  assignmentId,
  enabled,
  onError,
  children,
}: {
  assignmentId: string;
  enabled: boolean;
  onError: (e: string) => void;
  children: React.ReactNode;
}) {
  const [join, setJoin] = useState<ProctorJoin | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!enabled || join) return;
    let cancelled = false;
    video
      .proctorJoin(assignmentId)
      .then((res) => {
        if (!cancelled) {
          setJoin(res);
          setFailed(false);
        }
      })
      .catch((e) => {
        if (!cancelled) {
          setFailed(true);
          onError(errorText(e));
        }
      });
    return () => {
      cancelled = true;
    };
  }, [assignmentId, enabled, join, onError]);

  if (!enabled) {
    return <ProctorContext.Provider value={IDLE_CTX}>{children}</ProctorContext.Provider>;
  }
  if (!join) {
    return <ProctorContext.Provider value={{ ...IDLE_CTX, active: true, connecting: !failed }}>{children}</ProctorContext.Provider>;
  }
  return (
    <LiveKitRoom serverUrl={join.url} token={join.token} connect audio={false} video={false}>
      <ProctorBridge>{children}</ProctorBridge>
    </LiveKitRoom>
  );
}

function ProctorBridge({ children }: { children: React.ReactNode }) {
  const tracks = useTracks([Track.Source.ScreenShare, Track.Source.Camera], { onlySubscribed: true });
  const [states, setStates] = useState<Record<string, ProctorState>>({});
  const [zoomed, setZoomed] = useState<{ id: string; name: string } | null>(null);

  const onMessage = useCallback((msg: { payload: Uint8Array; from?: { identity: string } }) => {
    const data = decode(msg.payload);
    const from = msg.from?.identity;
    if (!data || !from) return;
    if (data.t === "state") setStates((s) => ({ ...s, [from]: data.state }));
    if (data.t === "event") {
      setStates((s) => {
        const cur = s[from] ?? { sharing: false, hidden: false, blurred: false, camera: false };
        const patch: Partial<ProctorState> =
          data.kind === "tab_hidden" ? { hidden: true }
          : data.kind === "tab_visible" ? { hidden: false }
          : data.kind === "focus_lost" ? { blurred: true }
          : data.kind === "focus_back" ? { blurred: false }
          : data.kind === "camera_on" ? { camera: true }
          : data.kind === "camera_off" ? { camera: false }
          : {};
        return { ...s, [from]: { ...cur, ...patch } };
      });
    }
  }, []);

  const { send } = useDataChannel(PROCTOR_TOPIC, onMessage);

  useEffect(() => {
    const t = setTimeout(() => void send(encode({ t: "hello" }), { reliable: true }).catch(() => {}), 800);
    return () => clearTimeout(t);
  }, [send]);

  const requestCamera = useCallback(
    (student: string, on: boolean) => {
      void send(encode({ t: "camera", on }), { reliable: true, destinationIdentities: [student] }).catch(() => {});
    },
    [send],
  );

  const screenOf = useCallback(
    (sid: string) => tracks.find((t) => t.participant.identity === sid && t.source === Track.Source.ScreenShare),
    [tracks],
  );
  const cameraOf = useCallback(
    (sid: string) => tracks.find((t) => t.participant.identity === sid && t.source === Track.Source.Camera),
    [tracks],
  );

  const zoomedScreen = zoomed ? screenOf(zoomed.id) : undefined;
  const zoomedCam = zoomed ? cameraOf(zoomed.id) : undefined;

  return (
    <ProctorContext.Provider
      value={{
        active: true,
        connecting: false,
        screenOf,
        cameraOf,
        states,
        requestCamera,
        openZoom: (id, name) => setZoomed({ id, name }),
      }}
    >
      {children}
      {zoomed && (
        <div
          className="fixed inset-0 z-50 grid place-items-center bg-black/75 p-4"
          onClick={() => setZoomed(null)}
        >
          <div
            className="w-full max-w-5xl overflow-hidden rounded-2xl border border-line bg-surface shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-line px-4 py-3">
              <span className="font-semibold">{zoomed.name}</span>
              <button
                type="button"
                onClick={() => setZoomed(null)}
                aria-label="Закрыть"
                className="rounded-lg p-1 text-fg-soft hover:bg-muted hover:text-fg"
              >
                <X size={18} />
              </button>
            </div>
            <div className="relative aspect-video max-h-[78dvh] w-full bg-black">
              {zoomedScreen && "publication" in zoomedScreen && zoomedScreen.publication ? (
                <VideoTrack trackRef={zoomedScreen} className="h-full w-full object-contain" />
              ) : (
                <span className="grid h-full place-items-center text-sm text-white/60">Экран не показывается</span>
              )}
              {zoomedCam && "publication" in zoomedCam && zoomedCam.publication && (
                <div className="absolute right-3 bottom-3 w-1/5 overflow-hidden rounded-lg border border-white/30">
                  <VideoTrack trackRef={zoomedCam} className="aspect-video w-full object-cover" />
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </ProctorContext.Provider>
  );
}

/** Встроенный экран ученика прямо в его карточке (когда включён чекбокс «Показывать экраны»). */
export function ProctorScreenSlot({
  studentId,
  name,
  status,
}: {
  studentId: string;
  name: string;
  status?: "in_progress" | "submitted";
}) {
  const proctor = useProctorInline();
  if (!proctor.active) return null;

  const screen = proctor.screenOf(studentId);
  const cam = proctor.cameraOf(studentId);
  const state = proctor.states[studentId];
  const hasScreen = !!screen && "publication" in screen && !!screen.publication;
  const hasCam = !!cam && "publication" in cam && !!cam.publication;
  const noScreen = status === "in_progress" && !hasScreen;
  const placeholder =
    proctor.connecting ? "Подключение…"
    : status === "submitted" ? "Работа сдана"
    : status === "in_progress" ? "Экран не показывается"
    : "Ещё не начал";

  return (
    <div
      onClick={(e) => e.stopPropagation()}
      className={`relative overflow-hidden rounded-xl border bg-black ${noScreen ? "border-danger ring-1 ring-danger/40" : "border-line"}`}
    >
      <div className="aspect-video w-full">
        {hasScreen ? (
          <VideoTrack trackRef={screen} className="h-full w-full object-contain" />
        ) : (
          <span className="grid h-full place-items-center px-2 text-center text-xs text-white/60">{placeholder}</span>
        )}
      </div>
      {hasCam && (
        <div className="absolute right-1.5 bottom-1.5 w-1/4 overflow-hidden rounded-md border border-white/30">
          <VideoTrack trackRef={cam} className="aspect-video w-full object-cover" />
        </div>
      )}
      <div className="absolute top-1.5 right-1.5 flex items-center gap-1">
        {status === "in_progress" && (
          <button
            type="button"
            onClick={() => proctor.requestCamera(studentId, !state?.camera)}
            title={state?.camera ? "Выключить камеру" : "Включить камеру"}
            aria-label={state?.camera ? `Выключить камеру у ${name}` : `Включить камеру у ${name}`}
            className="grid h-6 w-6 place-items-center rounded-md bg-black/65 text-white/90 hover:bg-black/85"
          >
            {state?.camera ? <VideoOff size={13} /> : <Video size={13} />}
          </button>
        )}
        {hasScreen && (
          <button
            type="button"
            onClick={() => proctor.openZoom(studentId, name)}
            title="Развернуть экран"
            aria-label={`Развернуть экран ученика ${name}`}
            className="grid h-6 w-6 place-items-center rounded-md bg-black/65 text-white/90 hover:bg-black/85"
          >
            <Maximize2 size={13} />
          </button>
        )}
      </div>
    </div>
  );
}

/** Иконка нарушений прокторинга: при наведении показывает список нарушений попытки. */
export function ProctorAlertsIcon({
  attemptId,
  studentId,
  count,
}: {
  attemptId?: string;
  studentId: string;
  count: number;
}) {
  const proctor = useProctorInline();
  const state = proctor.states[studentId];
  const liveAway = !!(state?.hidden || state?.blurred);
  const [open, setOpen] = useState(false);
  const [events, setEvents] = useState<{ kind: string; at: string }[] | null>(null);
  const [loading, setLoading] = useState(false);
  const fetchedFor = useRef<string | null>(null);

  const load = useCallback(() => {
    if (!attemptId) return;
    const key = `${attemptId}:${count}`;
    if (fetchedFor.current === key) return;
    fetchedFor.current = key;
    setLoading(true);
    assessment
      .proctorEvents(attemptId)
      .then((list) => setEvents(list.filter((e) => EVENT_LABELS[e.kind]?.alert)))
      .catch(() => setEvents([]))
      .finally(() => setLoading(false));
  }, [attemptId, count]);

  if (count <= 0 && !liveAway) return null;

  return (
    <div
      className="relative"
      onClick={(e) => e.stopPropagation()}
      onMouseEnter={() => {
        setOpen(true);
        load();
      }}
      onMouseLeave={() => setOpen(false)}
    >
      <button
        type="button"
        onFocus={() => {
          setOpen(true);
          load();
        }}
        onBlur={() => setOpen(false)}
        aria-label={`Нарушения прокторинга: ${count}`}
        className="inline-flex h-6 items-center gap-0.5 rounded-md bg-danger/10 px-1 text-[11px] font-semibold text-danger hover:bg-danger/20"
      >
        <AlertTriangle size={12} />
        {count > 0 && <span className="tabular-nums">{count}</span>}
      </button>

      {open && (
        <div className="absolute right-0 bottom-full z-30 mb-1.5 w-64 rounded-xl border border-line bg-surface p-3 text-left text-xs shadow-lg">
          <p className="font-semibold text-fg">Нарушения прокторинга</p>
          {liveAway && (
            <p className="mt-1 font-medium text-danger">
              Сейчас: {state?.hidden ? "ушёл со вкладки теста" : "переключился на другое окно"}
            </p>
          )}
          {loading && <p className="mt-1.5 text-fg-soft">Загрузка…</p>}
          {!loading && events && events.length > 0 && (
            <ul className="mt-1.5 max-h-40 space-y-1 overflow-y-auto">
              {events.map((e, i) => (
                <li key={`${e.at}-${i}`} className="flex items-start gap-1.5 text-fg-soft">
                  <span className="shrink-0 font-mono text-[11px] tabular-nums">{fmtTime(e.at)}</span>
                  <span className="text-danger">{EVENT_LABELS[e.kind]?.text ?? e.kind}</span>
                </li>
              ))}
            </ul>
          )}
          {!loading && events && events.length === 0 && !liveAway && (
            <p className="mt-1.5 text-fg-soft">Нет подробностей</p>
          )}
        </div>
      )}
    </div>
  );
}
