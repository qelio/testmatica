"use client";

// Комната на русском. Готовый VideoConference из LiveKit не переводится (надписи зашиты в код),
// поэтому раскладка повторяет его, а панель кнопок, чат и сообщения о связи — свои.

import {
  CarouselLayout,
  ChatEntry,
  ChatToggle,
  DisconnectButton,
  TrackRefContext,
  FocusLayoutContainer,
  GridLayout,
  isTrackReference,
  LayoutContextProvider,
  MediaDeviceMenu,
  ParticipantTile,
  ParticipantName,
  TrackMutedIndicator,
  ConnectionQualityIndicator,
  useTrackRefContext,
  RoomAudioRenderer,
  StartMediaButton,
  TrackToggle,
  useChat,
  useConnectionState,
  useCreateLayoutContext,
  useLayoutContext,
  useLocalParticipantPermissions,
  usePersistentUserChoices,
  usePinnedTracks,
  useTracks,
  type TrackReferenceOrPlaceholder,
} from "@livekit/components-react";
import { ConnectionState, RoomEvent, Track } from "livekit-client";
import { Avatar } from "./tutor-card";
import { Send } from "lucide-react";
import { useConferenceFiles, ConferenceFile } from "./conference-files";
import { useMemo, useEffect, useRef, useState } from "react";

import { useScreenQuality } from "@/components/screen-quality";

type WidgetState = {
  showChat: boolean;
  unreadMessages: number;
  showSettings?: boolean;
};

function sameTrack(
  a?: TrackReferenceOrPlaceholder,
  b?: TrackReferenceOrPlaceholder,
): boolean {
  if (!a || !b) return false;
  return (
    a.participant.identity === b.participant.identity && a.source === b.source
  );
}

// Для треков с видео оставляем управление подпиской штатному компоненту.
function LessonTile() {
  const track = useTrackRefContext();
  if (isTrackReference(track)) return <ParticipantTile />;
  return (
    <ParticipantTile>
      <div className="absolute inset-0 grid place-items-center bg-code-console">
        <div className="rounded-full bg-surface">
          <Avatar userId={track.participant.identity}
            name={track.participant.name || "Участник"}
            url={null}
            size={64}
          />
        </div>
      </div>
      <div className="lk-participant-metadata">
        <div className="lk-participant-metadata-item">
          <TrackMutedIndicator
            trackRef={{
              participant: track.participant,
              source: Track.Source.Microphone,
            }}
            show="muted"
          />
          <ParticipantName />
        </div>
        <ConnectionQualityIndicator className="lk-participant-metadata-item" />
      </div>
    </ParticipantTile>
  );
}

export function RuConference() {
  const [widget, setWidget] = useState<WidgetState>({
    showChat: false,
    unreadMessages: 0,
  });
  const layout = useCreateLayoutContext();
  const autoFocused = useRef<string | null>(null);
  useScreenQuality();

  const tracks = useTracks(
    [
      { source: Track.Source.Camera, withPlaceholder: true },
      { source: Track.Source.ScreenShare, withPlaceholder: false },
    ],
    { updateOnlyOn: [RoomEvent.ActiveSpeakersChanged], onlySubscribed: false },
  );
  const screens = tracks
    .filter(isTrackReference)
    .filter((t) => t.publication.source === Track.Source.ScreenShare);
  const focus = usePinnedTracks(layout)?.[0];
  const carousel = tracks.filter((t) => !sameTrack(t, focus));
  const screensKey = screens
    .map((t) => `${t.publication.trackSid}_${t.publication.isSubscribed}`)
    .join();

  // Кто-то показывает экран — он крупно; перестал — возвращаемся к сетке (как в VideoConference).
  useEffect(() => {
    const shown = screens.find((t) => t.publication.isSubscribed);
    if (shown && autoFocused.current === null) {
      layout.pin.dispatch?.({ msg: "set_pin", trackReference: shown });
      autoFocused.current = shown.publication.trackSid;
    } else if (
      autoFocused.current &&
      !screens.some((t) => t.publication.trackSid === autoFocused.current)
    ) {
      layout.pin.dispatch?.({ msg: "clear_pin" });
      autoFocused.current = null;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [screensKey]);

  return (
    <div className="lk-video-conference">
      <LayoutContextProvider
        value={layout}
        onWidgetChange={(s) => setWidget(s as WidgetState)}
      >
        <div className="lk-video-conference-inner">
          {!focus ? (
            <div className="lk-grid-layout-wrapper">
              <GridLayout tracks={tracks}>
                <LessonTile />
              </GridLayout>
            </div>
          ) : (
            <div className="lk-focus-layout-wrapper">
              <FocusLayoutContainer>
                <CarouselLayout tracks={carousel}>
                  <LessonTile />
                </CarouselLayout>
                <TrackRefContext.Provider value={tracks.find(t => sameTrack(t, focus)) ?? focus}>
                  <LessonTile />
                </TrackRefContext.Provider>
              </FocusLayoutContainer>
            </div>
          )}
          <RuControlBar
            chatOpen={widget.showChat}
            unread={widget.unreadMessages}
          />
        </div>
        <RuChat open={widget.showChat} />
      </LayoutContextProvider>
      <RoomAudioRenderer />
      <ConnectionToast />
    </div>
  );
}

function useNarrow(query: string): boolean {
  const [match, setMatch] = useState(false);
  useEffect(() => {
    const m = window.matchMedia(query);
    const update = () => setMatch(m.matches);
    update();
    m.addEventListener("change", update);
    return () => m.removeEventListener("change", update);
  }, [query]);
  return match;
}

function RuControlBar({
  chatOpen,
  unread,
}: {
  chatOpen: boolean;
  unread: number;
}) {
  const permissions = useLocalParticipantPermissions();
  const narrow = useNarrow(`(max-width: ${chatOpen ? 1000 : 760}px)`);
  const [sharing, setSharing] = useState(false);
  const {
    saveAudioInputEnabled,
    saveVideoInputEnabled,
    saveAudioInputDeviceId,
    saveVideoInputDeviceId,
  } = usePersistentUserChoices();

  // Источники, которые разрешено публиковать (1 — камера, 2 — микрофон, 3 — экран).
  const can = (code: number) =>
    !!permissions?.canPublish &&
    (permissions.canPublishSources.length === 0 ||
      permissions.canPublishSources.includes(code));
  const screenSupported =
    typeof navigator !== "undefined" &&
    !!navigator.mediaDevices?.getDisplayMedia;
  const text = (label: string) => (narrow ? null : label);

  return (
    <div className="lk-control-bar">
      {can(2) && (
        <div className="lk-button-group">
          <TrackToggle
            source={Track.Source.Microphone}
            showIcon
            onChange={(enabled, user) => user && saveAudioInputEnabled(enabled)}
            title="Микрофон"
          >
            {text("Микрофон")}
          </TrackToggle>
          <div className="lk-button-group-menu">
            <MediaDeviceMenu
              kind="audioinput"
              onActiveDeviceChange={(_k, id) =>
                saveAudioInputDeviceId(id ?? "default")
              }
              title="Выбрать микрофон"
            />
          </div>
        </div>
      )}
      {can(1) && (
        <div className="lk-button-group">
          <TrackToggle
            source={Track.Source.Camera}
            showIcon
            onChange={(enabled, user) => user && saveVideoInputEnabled(enabled)}
            title="Камера"
          >
            {text("Камера")}
          </TrackToggle>
          <div className="lk-button-group-menu">
            <MediaDeviceMenu
              kind="videoinput"
              onActiveDeviceChange={(_k, id) =>
                saveVideoInputDeviceId(id ?? "default")
              }
              title="Выбрать камеру"
            />
          </div>
        </div>
      )}
      {can(3) && screenSupported && (
        <TrackToggle
          source={Track.Source.ScreenShare}
          captureOptions={{
            audio: true,
            selfBrowserSurface: "include",
            contentHint: "text",
          }}
          showIcon
          onChange={setSharing}
          title={sharing ? "Остановить показ экрана" : "Показать экран"}
        >
          {text(sharing ? "Остановить показ" : "Показать экран")}
        </TrackToggle>
      )}
      {!!permissions?.canPublishData && (
        <ChatToggle title="Чат">
          <ChatIcon />
          {text("Чат")}
          {unread > 0 && !chatOpen && (
            <span className="ml-1 rounded-full bg-brand px-1.5 text-xs text-on-brand">
              {unread}
            </span>
          )}
        </ChatToggle>
      )}
      <DisconnectButton title="Выйти из занятия">
        <LeaveIcon />
        {text("Выйти")}
      </DisconnectButton>
      <StartMediaButton label="Включить звук и видео" />
    </div>
  );
}

function RuChat({ open }: { open: boolean }) {
  const { chatMessages, send, isSending } = useChat();
  const { files, attach, error, setError, progress } = useConferenceFiles();
  const entries = useMemo(
    () => [...chatMessages, ...files].sort((a, b) => a.timestamp - b.timestamp),
    [chatMessages, files],
  );
  const layout = useLayoutContext();
  const list = useRef<HTMLUListElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const lastRead = useRef<number | undefined>(undefined);

  useEffect(() => {
    list.current?.scrollTo({ top: list.current.scrollHeight });
  }, [entries, open]);

  // Непрочитанные — счётчик на кнопке «Чат», пока чат закрыт.
  useEffect(() => {
    if (!entries.length) return;
    const last = entries[entries.length - 1].timestamp;
    if (open) {
      lastRead.current = last;
      if (layout.widget.state?.unreadMessages)
        layout.widget.dispatch?.({ msg: "unread_msg", count: 0 });
      return;
    }
    const unread = entries.filter(
      (m) => !lastRead.current || m.timestamp > lastRead.current,
    ).length;
    if (unread !== layout.widget.state?.unreadMessages)
      layout.widget.dispatch?.({ msg: "unread_msg", count: unread });
  }, [entries, open, layout.widget]);

  return (
    <div className="lk-chat" style={{ display: open ? "grid" : "none" }}>
      <div className="lk-chat-header">
        Чат занятия
        <ChatToggle
          className="rounded-full px-2 py-1 text-fg hover:bg-muted"
          title="Закрыть чат"
        >
          ✕
        </ChatToggle>
      </div>
      <ul className="lk-list lk-chat-messages" ref={list}>
        {entries.length === 0 && (
          <li className="text-sm opacity-70">
            Сообщения и файлы получают те, кто сейчас на занятии. Скачайте
            нужные файлы до выхода.
          </li>
        )}
        {entries.map((msg, i, all) => {
          if ("file" in msg) return <ConferenceFile key={msg.id} item={msg} />;
          const previous = all[i - 1];
          const hideName =
            previous && "from" in previous && previous.from === msg.from;
          const hideTimestamp =
            i >= 1 && msg.timestamp - all[i - 1].timestamp < 60_000;
          return (
            <ChatEntry
              key={msg.id ?? i}
              entry={msg}
              hideName={hideName}
              hideTimestamp={hideName ? hideTimestamp : false}
            />
          );
        })}
      </ul>
      <div>
        {error && (
          <button
            className="w-full px-3 py-1 text-xs text-danger"
            onClick={() => setError("")}
          >
            {error} ×
          </button>
        )}
        {progress !== null && (
          <p role="status" className="px-3 text-xs">
            Отправка · {progress}%
          </p>
        )}
        <form
          className="flex items-center gap-2 py-3 pl-2 pr-4"
          onSubmit={async (e) => {
            e.preventDefault();
            const value = input.current?.value.trim();
            if (!value) return;
            try {
              await send(value);
            } catch {
              setError("Сообщение не отправлено");
              return;
            }
            input.current!.value = "";
            input.current!.focus();
          }}
        >
          {attach}
          <input
            className="h-9 min-w-0 flex-1 rounded-full bg-muted px-3 text-sm"
            disabled={isSending}
            ref={input}
            type="text"
            placeholder="Сообщение…"
            aria-label="Сообщение в чат"
          />
          <button
            type="submit"
            title="Отправить"
            className="grid size-9 shrink-0 place-items-center rounded-full bg-brand text-on-brand"
            disabled={isSending}
          >
            <Send size={16} />
          </button>
        </form>
      </div>
    </div>
  );
}

function ConnectionToast() {
  const state = useConnectionState();
  const text =
    state === ConnectionState.Reconnecting ||
    state === ConnectionState.SignalReconnecting
      ? "Связь прервалась — переподключаемся…"
      : state === ConnectionState.Connecting
        ? "Подключаемся…"
        : null;
  if (!text) return null;
  return (
    <div className="lk-toast lk-toast-connection-state" role="status">
      {text}
    </div>
  );
}

function ChatIcon() {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      aria-hidden
    >
      <path d="M2 3.5h12v7H6l-3 2.5v-2.5H2z" strokeLinejoin="round" />
    </svg>
  );
}

function LeaveIcon() {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      aria-hidden
    >
      <path
        d="M6 2.5H3v11h3M10 5l3 3-3 3M13 8H6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
