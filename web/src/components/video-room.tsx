"use client";

import "@livekit/components-styles";

import {
  LiveKitRoom,
  useDataChannel,
  useLocalParticipant,
  useParticipants,
} from "@livekit/components-react";
import { DisconnectReason } from "livekit-client";
import {
  Hand,
  Mic,
  MicOff,
  Video,
  VideoOff,
  Users,
  Presentation,
  Smile,
} from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";

import { RuConference } from "@/components/room-conference";
import { ScreenQualityToggle } from "@/components/screen-quality";
import { Alert, Button, Spinner } from "@/components/ui";
import {
  assessment,
  whiteboard,
  video,
  type VideoJoin,
  type VideoRoom,
} from "@/lib/api";
import { summary } from "@/lib/assignments";
import { fmtDateTime, fmtTime } from "@/lib/dates";
import { errorText, useLoad } from "@/lib/hooks";

const REACTIONS = ["👍", "👏", "😂", "🎉", "❓"];
const WARN_BEFORE_MS = 5 * 60_000;

function endMessage(
  room: VideoRoom | undefined,
  reason?: DisconnectReason,
): string {
  if (room?.end_reason === "time_limit")
    return "Время бесплатного занятия (40 минут) истекло.";
  if (room?.end_reason === "teacher") return "Педагог завершил занятие.";
  if (reason === DisconnectReason.DUPLICATE_IDENTITY)
    return "Вы вошли в занятие с другого устройства или вкладки.";
  if (reason === DisconnectReason.PARTICIPANT_REMOVED)
    return "Педагог отключил вас от занятия.";
  return "Вы вышли из занятия.";
}

/** Экран занятия: вход, комната LiveKit, после выхода — причина и возможность вернуться. */
export function VideoRoomScreen({ lessonId }: { lessonId: string }) {
  const info = useLoad(() => video.room(lessonId), [lessonId]);
  const [session, setSession] = useState<VideoJoin | null>(null);
  const [camera, setCamera] = useState(false);
  const [mic, setMic] = useState(false);
  const [left, setLeft] = useState<string>();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  async function join() {
    setBusy(true);
    setError(undefined);
    setLeft(undefined);
    try {
      setSession(await video.join(lessonId));
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  const onDisconnected = useCallback(
    async (reason?: DisconnectReason) => {
      setSession(null);
      setCamera(false);
      setMic(false);
      const fresh = await video.room(lessonId).catch(() => undefined);
      setLeft(endMessage(fresh, reason));
      info.reload();
    },
    [lessonId, info],
  );

  if (session) {
    return (
      // Своя обёртка строго по окну: у контейнера LiveKit в стилях position: relative и height: 100%,
      // они перебивают классы Tailwind, поэтому размер задаём снаружи.
      <div className="fixed inset-0 overflow-hidden">
        <LiveKitRoom
          serverUrl={session.url}
          token={session.token}
          connect
          video={camera}
          audio={mic}
          // Автоподстройка качества: слабое соединение — ниже разрешение, связь не рвётся (ТЗ, раздел 7).
          options={{
            // pixelDensity: Retina-экранам нужен вариант чётче, чем размер окошка в точках CSS.
            adaptiveStream: { pixelDensity: "screen" },
            dynacast: true,
            publishDefaults: { simulcast: true },
          }}
          onDisconnected={onDisconnected}
          onError={(e) => setError(errorText(e))}
          data-lk-theme="default"
        >
          <InRoom lessonId={lessonId} initial={session.room} />
        </LiveKitRoom>
      </div>
    );
  }

  if (info.error)
    return (
      <Centered>
        <Alert>{info.error}</Alert>
      </Centered>
    );
  if (!info.data)
    return (
      <Centered>
        <Spinner />
      </Centered>
    );
  const room = info.data;
  return (
    <Centered>
      <div className="w-full max-w-md space-y-4 rounded-3xl border border-line bg-surface p-5 shadow-sm">
        <div>
          <p className="text-sm text-fg-soft">Занятие</p>
          <h1 className="mt-1 text-xl font-semibold tracking-tight">
            {room.title}
          </h1>
          <p className="mt-1 text-sm text-fg-soft">
            {room.status === "active"
              ? "Идёт сейчас"
              : room.status === "ended" && room.end_reason !== "empty"
                ? "Завершено"
                : room.end_reason === "empty"
                  ? "Можно вернуться"
                  : "Ещё не началось"}{" "}
            · до {fmtTime(room.lesson_ends_at)}
          </p>
        </div>
        {left && <Alert kind="info">{left}</Alert>}
        {error && <Alert>{error}</Alert>}
        <div className="grid grid-cols-2 gap-2">
          {(
            [
              ["Камера", camera, setCamera, camera ? Video : VideoOff],
              ["Микрофон", mic, setMic, mic ? Mic : MicOff],
            ] as const
          ).map(([label, enabled, toggle, Icon]) => (
            <button
              key={label}
              aria-pressed={enabled}
              disabled={busy}
              onClick={() => toggle(!enabled)}
              className="flex items-center justify-center gap-2 rounded-xl border border-line bg-bg py-2 text-sm hover:bg-muted aria-pressed:border-brand aria-pressed:bg-brand/10 aria-pressed:text-brand-text"
            >
              <Icon size={17} /> {label} · {enabled ? "вкл" : "выкл"}
            </button>
          ))}
        </div>
        <Button className="w-full" loading={busy} onClick={join}>
          {left ? "Вернуться в занятие" : "Войти в занятие"}
        </Button>
        {room.external_url && (
          <p className="text-sm text-fg-soft">
            Педагог указал и внешнюю ссылку:{" "}
            <a
              href={room.external_url}
              target="_blank"
              rel="noopener noreferrer"
              className="text-brand-text hover:underline"
            >
              открыть
            </a>
          </p>
        )}
        <p className="text-xs text-fg-soft">
          Бесплатное занятие длится до 40 минут с момента первого входа.
        </p>
        <Link
          href="/dashboard/schedule"
          className="block text-center text-sm text-fg-soft hover:text-fg"
        >
          ← К расписанию
        </Link>
      </div>
    </Centered>
  );
}

function Centered({ children }: { children: React.ReactNode }) {
  return (
    <div className="grid min-h-dvh place-items-center bg-bg p-4">
      {children}
    </div>
  );
}

// ---------- внутри комнаты ----------

type Reaction = { id: number; emoji: string; name: string };

function InRoom({
  lessonId,
  initial,
}: {
  lessonId: string;
  initial: VideoRoom;
}) {
  const [room, setRoom] = useState(initial);
  const [panel, setPanel] = useState(false);
  const [reactions, setReactions] = useState<Reaction[]>([]);
  const counter = useRef(0);
  const { localParticipant } = useLocalParticipant();
  const [raised, setRaised] = useState(false);

  // Состояние комнаты с сервера: запись (запускается / идёт / сохраняется), лимит времени, права на экран.
  const busyRecording =
    room.recording === "starting" || room.recording === "stopping";
  useEffect(() => {
    const t = setInterval(
      () =>
        video
          .room(lessonId)
          .then(setRoom)
          .catch(() => {}),
      busyRecording ? 2000 : 8000,
    );
    return () => clearInterval(t);
  }, [lessonId, busyRecording]);

  const show = useCallback((emoji: string, name: string) => {
    const id = ++counter.current;
    setReactions((r) => [...r.slice(-8), { id, emoji, name }]);
    setTimeout(() => setReactions((r) => r.filter((x) => x.id !== id)), 3500);
  }, []);

  const { send } = useDataChannel("reaction", (msg) => {
    const emoji = new TextDecoder().decode(msg.payload);
    if (REACTIONS.includes(emoji)) show(emoji, msg.from?.name || "Участник");
  });

  function react(emoji: string) {
    send(new TextEncoder().encode(emoji), { reliable: false });
    show(emoji, "Вы");
  }

  const [boardError, setBoardError] = useState("");
  const [emojiOpen, setEmojiOpen] = useState(false);

  async function openBoard() {
    setBoardError("");
    const tab = window.open("about:blank", "_blank");
    if (!tab) return setBoardError("Разрешите открывать доску в новой вкладке");
    tab.opener = null;
    try {
      const board = await (room.is_teacher
        ? whiteboard.openLesson(lessonId)
        : whiteboard.lessonBoard(lessonId));
      tab.location.replace(`/dashboard/boards/${board.id}`);
    } catch (e) {
      tab.close();
      setBoardError(
        room.is_teacher
          ? errorText(e)
          : "Попросите педагога открыть доступ к доске",
      );
    }
  }

  const tool =
    "inline-flex h-8 shrink-0 items-center justify-center gap-1.5 rounded-xl border border-line bg-surface px-2.5 max-[360px]:px-1.5 text-xs font-medium hover:bg-muted aria-pressed:bg-brand/15 aria-pressed:text-brand-text aria-expanded:bg-muted";

  return (
    <div className="lesson-call relative flex h-full min-h-0 overflow-hidden">
      <div className="relative flex h-full min-w-0 flex-1 flex-col">
        <header className="flex flex-wrap items-center gap-1.5 bg-bg px-3 py-2 text-fg">
          <span className="mr-auto min-w-0 truncate pr-1 text-sm font-semibold">
            {room.title}
          </span>
          {room.recording === "active" && (
            <span className="rounded-full bg-danger px-2 py-1 text-xs text-on-danger">
              ● Запись
            </span>
          )}
          <LimitTimer endsAt={room.limit_ends_at} />
          <div className="relative flex items-center gap-1.5 max-[360px]:gap-1">
            <button
              className={tool}
              onClick={openBoard}
              title="Доска занятия в новой вкладке"
            >
              <Presentation size={16} /> Доска
            </button>
            <button
              className={tool}
              aria-pressed={raised}
              title={raised ? "Опустить руку" : "Поднять руку"}
              onClick={() => {
                setRaised(!raised);
                void localParticipant.setAttributes({
                  hand: raised ? "" : "1",
                });
              }}
            >
              <Hand size={16} /> {raised ? "Опустить" : "Рука"}
            </button>
            <button
              className={tool}
              aria-expanded={emojiOpen}
              aria-label="Реакции"
              onClick={() => setEmojiOpen(!emojiOpen)}
            >
              <Smile size={16} />
            </button>
            <button
              className={tool}
              aria-expanded={panel}
              onClick={() => {
                setEmojiOpen(false);
                setPanel(!panel);
              }}
            >
              <Users size={16} /> {room.is_teacher ? "Управление" : "Участники"}
            </button>
            {emojiOpen && (
              <div
                className="absolute right-12 top-full z-30 mt-1 flex rounded-2xl border border-line bg-surface p-1 shadow-lg"
                onKeyDown={(e) => {
                  if (e.key === "Escape") setEmojiOpen(false);
                }}
              >
                {REACTIONS.map((e) => (
                  <button
                    key={e}
                    onClick={() => {
                      react(e);
                      setEmojiOpen(false);
                    }}
                    className="size-9 rounded-xl text-lg hover:bg-muted"
                    aria-label={`Реакция ${e}`}
                  >
                    {e}
                  </button>
                ))}
              </div>
            )}
          </div>
        </header>
        {boardError && (
          <button
            className="bg-muted p-2 text-xs text-fg"
            onClick={() => setBoardError("")}
          >
            {boardError} ×
          </button>
        )}
        <div className="min-h-0 flex-1">
          <RuConference />
        </div>
        <div
          className="pointer-events-none absolute bottom-20 left-4 z-10 flex flex-col gap-1"
          aria-live="polite"
        >
          {reactions.map((r) => (
            <span
              key={r.id}
              className="w-fit animate-bounce rounded-full bg-surface/90 px-3 py-1 text-sm text-fg shadow"
            >
              <span className="text-xl">{r.emoji}</span> {r.name}
            </span>
          ))}
        </div>
      </div>
      {panel && (
        <SidePanel
          lessonId={lessonId}
          room={room}
          onRoom={setRoom}
          onClose={() => setPanel(false)}
        />
      )}
    </div>
  );
}

function LimitTimer({ endsAt }: { endsAt: string | null }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!endsAt) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [endsAt]);
  if (!endsAt) return null;
  const left = new Date(endsAt).getTime() - now;
  const min = Math.max(0, Math.floor(left / 60_000));
  const sec = String(Math.max(0, Math.floor((left % 60_000) / 1000))).padStart(
    2,
    "0",
  );
  const warn = left <= WARN_BEFORE_MS;
  return (
    <span
      className={`inline-flex items-center rounded-xl border border-line px-2.5 text-xs font-medium ${warn ? "bg-danger text-on-danger" : "bg-surface/90 text-fg"}`}
      role={warn ? "alert" : "timer"}
      title="Бесплатное занятие длится до 40 минут"
    >
      {warn ? `Занятие закончится через ${min}:${sec}` : `Осталось ${min} мин`}
    </span>
  );
}

function SidePanel({
  lessonId,
  room,
  onRoom,
  onClose,
}: {
  lessonId: string;
  room: VideoRoom;
  onRoom: (r: VideoRoom) => void;
  onClose: () => void;
}) {
  const participants = useParticipants();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  async function act(action: () => Promise<VideoRoom>) {
    setBusy(true);
    setError(undefined);
    try {
      onRoom(await action());
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  const people = participants.filter((p) => !p.identity.startsWith("EG_"));
  return (
    <aside className="flex h-full w-80 max-w-full shrink-0 flex-col gap-4 max-lg:absolute max-lg:right-0 max-lg:z-40 overflow-y-auto border-l border-line bg-surface p-4 text-fg">
      <div className="flex items-center justify-between">
        <h2 className="font-semibold">Участники · {people.length}</h2>
        <button
          onClick={onClose}
          className="text-fg-soft hover:text-fg"
          aria-label="Закрыть панель"
        >
          ✕
        </button>
      </div>
      {error && <Alert>{error}</Alert>}
      <ul className="space-y-1.5">
        {people.map((p) => {
          const teacher = safeRole(p.metadata) === "teacher";
          const allowed = room.screen_share.includes(p.identity);
          return (
            <li key={p.identity} className="flex items-center gap-2 text-sm">
              <span className="min-w-0 flex-1 truncate">
                {p.attributes?.hand === "1" && (
                  <span title="Поднята рука">✋ </span>
                )}
                {p.name || "Участник"}
                {teacher && <span className="text-fg-soft"> · педагог</span>}
                {p.isLocal && <span className="text-fg-soft"> (вы)</span>}
              </span>
              {room.is_teacher && !teacher && (
                <button
                  disabled={busy}
                  onClick={() =>
                    act(() => video.screenShare(lessonId, p.identity, !allowed))
                  }
                  className={`rounded-md border px-2 py-0.5 text-xs ${allowed ? "border-brand text-brand-text" : "border-line text-fg-soft hover:text-fg"}`}
                  title={
                    allowed
                      ? "Запретить показ экрана"
                      : "Разрешить показ экрана"
                  }
                  aria-pressed={allowed}
                >
                  {allowed ? "Экран вкл" : "Экран выкл"}
                </button>
              )}
            </li>
          );
        })}
      </ul>

      {room.is_teacher && (
        <div className="space-y-2 border-t border-line pt-4">
          <h3 className="text-sm font-medium">Занятие</h3>
          <ScreenQualityToggle />
          <Button
            variant="secondary"
            className="w-full"
            loading={
              busy ||
              room.recording === "starting" ||
              room.recording === "stopping"
            }
            disabled={
              room.recording === "starting" || room.recording === "stopping"
            }
            onClick={() =>
              act(() =>
                video.recording(
                  lessonId,
                  room.recording === "active" ? "stop" : "start",
                ),
              )
            }
          >
            {
              {
                starting: "Запись запускается…",
                active: "Остановить запись",
                stopping: "Запись сохраняется…",
                none: "Включить запись",
              }[room.recording ?? "none"]
            }
          </Button>
          <p className="text-xs text-fg-soft">
            Запись включаете вы. Её увидят вы и ученики занятия; хранится 14
            дней, не больше 3 записей.
          </p>
          <Button
            variant="ghost"
            className="w-full text-danger"
            onClick={() =>
              window.confirm("Завершить занятие для всех?") &&
              act(() => video.end(lessonId))
            }
          >
            Завершить для всех
          </Button>
        </div>
      )}
      <LiveTests lessonId={lessonId} teacher={room.is_teacher} />
    </aside>
  );
}

function safeRole(metadata: string | undefined): string | null {
  try {
    return metadata ? (JSON.parse(metadata).role ?? null) : null;
  } catch {
    return null;
  }
}

/** Тест на уроке прямо из комнаты: педагог видит прогресс, ученик — кнопку «Открыть тест». */
function LiveTests({
  lessonId,
  teacher,
}: {
  lessonId: string;
  teacher: boolean;
}) {
  const list = useLoad(
    () =>
      assessment.assignments(teacher ? "teacher" : "student", {
        lesson_id: lessonId,
      }),
    [lessonId, teacher],
  );
  const reload = list.reload;
  useEffect(() => {
    const t = setInterval(reload, 5000);
    return () => clearInterval(t);
  }, [reload]);
  const items = (list.data ?? []).filter((a) => a.kind === "live" || teacher);
  return (
    <div className="space-y-2 border-t border-line pt-4">
      <h3 className="text-sm font-medium">Тесты урока</h3>
      {!items.length ? (
        <p className="text-xs text-fg-soft">
          {teacher
            ? "Назначьте тест на этот урок в разделе «Назначение тестов» — здесь появится прогресс учеников."
            : "Пока нет."}
        </p>
      ) : (
        <ul className="space-y-2 text-sm">
          {items.map((a) => {
            const s = summary(a);
            return (
              <li key={a.id}>
                <Link
                  href={`/dashboard/assignments/${a.id}`}
                  target="_blank"
                  className="font-medium text-brand-text hover:underline"
                >
                  {a.title}
                </Link>
                <p className="text-xs text-fg-soft">
                  {teacher
                    ? `решают ${s.inProgress} · сдали ${s.submitted} из ${s.total}${a.closed ? " · завершён" : ""}`
                    : a.closed
                      ? "завершён"
                      : a.deadline
                        ? `до ${fmtDateTime(a.deadline)}`
                        : "открыть в новой вкладке"}
                </p>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
