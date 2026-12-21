"use client";

import { useEffect, useRef, useState, type CSSProperties } from "react";
import { Sparkles, X, Pause, Play } from "lucide-react";
import type {
  ChatMessage,
  MessageEffect,
  Reaction,
  Reactions,
} from "@/lib/api";

const reactions: Record<Reaction, string> = {
  "❤️": "Сердце",
  "👍": "Нравится",
  "🔥": "Огонь",
  "😂": "Смешно",
  "👏": "Браво",
  "🤯": "Невероятно",
};
const icons = Object.keys(reactions) as Reaction[];
const effects: Record<MessageEffect, [string, string]> = {
  hearts: ["💗", "Сердца"],
  stars: ["✨", "Звёзды"],
  confetti: ["🎉", "Конфетти"],
  fire: ["🔥", "Пламя"],
};

export function ReactionBar({
  mine,
  choose,
}: {
  mine?: Reaction | null;
  choose: (emoji: Reaction) => void;
}) {
  return (
    <div className="mb-1 flex justify-between gap-0.5 border-b border-line pb-1.5">
      {icons.map((emoji) => (
        <button
          type="button"
          className="size-9! justify-center p-0! text-xl transition-transform hover:scale-110 aria-pressed:bg-brand/15"
          key={emoji}
          aria-pressed={mine === emoji}
          aria-label={reactions[emoji]}
          title={reactions[emoji]}
          onClick={() => choose(emoji)}
        >
          {emoji}
        </button>
      ))}
    </div>
  );
}

export function ReactionCounts({
  value,
  choose,
}: {
  value: Reactions;
  choose?: (emoji: Reaction) => void;
}) {
  return (
    <>
      {icons.map((emoji) => {
        const count = value?.counts[emoji];
        if (!count) return null;
        const mine = emoji === value.mine;
        const label = reactions[emoji] + " · " + count;
        const body = (
          <>
            <span className="text-[15px] leading-none">{emoji}</span>
            {count}
          </>
        );
        const style =
          "inline-flex h-6 items-center gap-1 rounded-full border px-1.5 text-xs font-medium tabular-nums " +
          (mine
            ? "border-(--plus-edge) bg-(--plus-panel) text-(--plus-text)"
            : "border-line bg-surface/75 text-fg");
        return choose ? (
          <button
            key={emoji}
            className={style + " hover:brightness-95"}
            aria-pressed={mine}
            title={mine ? "Снять реакцию" : label}
            aria-label={label}
            onClick={() => choose(emoji)}
          >
            {body}
          </button>
        ) : (
          <span key={emoji} className={style} title={label}>
            {body}
          </span>
        );
      })}
    </>
  );
}

// Декоративные частицы привязаны к сообщению, не занимают места в переписке.
export function Burst({ effect }: { effect: MessageEffect }) {
  return (
    <span aria-hidden className="chat-burst" data-effect={effect}>
      {Array.from({ length: effect === "confetti" ? 26 : 15 }, (_, i) => {
        const progress = ((i * 13) % 31) / 31;
        return (
          <i
            key={i}
            style={
              {
                "--dx":
                  Math.round(
                    (progress - 0.5) * (effect === "fire" ? 100 : 244),
                  ) + "px",
                "--dy": -Math.round(52 + ((i * 37) % 95)) + "px",
                "--spin":
                  (effect === "confetti" ? i * 57 : (i % 2 ? -1 : 1) * 27) +
                  "deg",
                animationDelay: (i % 7) * 65 + "ms",
                fontSize: 13 + ((i * 7) % 14) + "px",
              } as CSSProperties
            }
          >
            {effect === "hearts"
              ? "♥"
              : effect === "fire"
                ? i % 3
                  ? "✦"
                  : "🔥"
                : effect === "stars"
                  ? "✦"
                  : ""}
          </i>
        );
      })}
    </span>
  );
}

export function EffectPicker({
  effect,
  select,
  muted,
}: {
  muted: boolean;
  effect?: MessageEffect;
  select: (effect?: MessageEffect) => void;
}) {
  const [open, setOpen] = useState(false);
  const [preview, setPreview] = useState<MessageEffect>();
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const outside = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    const escape = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", escape);
    };
  }, [open]);
  return (
    <div ref={root} className="relative shrink-0">
      <button
        type="button"
        aria-expanded={open}
        aria-label="Эффект отправки"
        title={effect ? effects[effect][1] : "Эффект отправки"}
        className="chat-composer-button bg-(--plus-panel) text-lg text-(--plus-text) hover:ring-1 aria-expanded:ring-1"
        onClick={() => {
          setOpen(!open);
          setPreview(undefined);
        }}
      >
        {effect ? effects[effect][0] : <Sparkles size={20} />}
      </button>
      {open && (
        <div className="absolute -right-10 bottom-full z-30 mb-3 w-[min(18rem,calc(100vw-2.5rem))] rounded-2xl border border-line bg-surface p-3 text-fg shadow-xl">
          <div className="mb-3 flex items-center gap-2 text-sm font-semibold">
            Эффект отправки
            <span className="plus-label rounded-full px-2 py-0.5 text-xs">
              Plus
            </span>
            <button
              type="button"
              className="ml-auto"
              onClick={() => setOpen(false)}
              aria-label="Закрыть эффекты"
            >
              <X size={16} />
            </button>
          </div>
          <div className="grid grid-cols-4 gap-1">
            {(Object.keys(effects) as MessageEffect[]).map((id) => (
              <button
                key={id}
                type="button"
                aria-pressed={effect === id}
                className="relative flex flex-col items-center gap-1 rounded-xl py-2 text-[10px] hover:bg-muted aria-pressed:bg-(--plus-panel)"
                onMouseEnter={() => setPreview(id)}
                onFocus={() => setPreview(id)}
                onClick={() => {
                  select(effect === id ? undefined : id);
                  setOpen(false);
                }}
              >
                <span className="text-2xl">{effects[id][0]}</span>
                {effects[id][1]}
                {!muted && preview === id && <Burst effect={id} />}
              </button>
            ))}
          </div>
          {effect && (
            <button
              type="button"
              className="mt-2 w-full border-t border-line pt-2 text-xs text-fg-soft"
              onClick={() => {
                select();
                setOpen(false);
              }}
            >
              Без эффекта
            </button>
          )}
        </div>
      )}
    </div>
  );
}

export function MotionToggle({
  off,
  toggle,
}: {
  off: boolean;
  toggle: () => void;
}) {
  const Icon = off ? Play : Pause;
  const label = off
    ? "Включить эффекты сообщений"
    : "Отключить эффекты сообщений";
  return (
    <button
      aria-label={label}
      title={label}
      className="rounded-xl p-2 text-fg-soft hover:bg-muted"
      onClick={toggle}
    >
      <Icon size={17} />
    </button>
  );
}

export function useBursts(userId?: string) {
  const key = "tm:chat-motion:" + userId;
  const [off, setOff] = useState(() => {
    try {
      return localStorage.getItem(key) === "off";
    } catch {
      return false;
    }
  });
  const seen = useRef(new Set<string>());
  const [active, setActive] = useState<string[]>([]);
  useEffect(() => {
    if (!active.length) return;
    const t = setTimeout(() => setActive([]), 2000);
    return () => clearTimeout(t);
  }, [active]);
  function play(m: ChatMessage) {
    if (!m.effect || seen.current.has(m.id)) return;
    seen.current.add(m.id);
    if (seen.current.size > 256)
      seen.current.delete(seen.current.values().next().value!);
    if (!off && !document.hidden) setActive((ids) => [...ids.slice(-3), m.id]);
  }
  function toggle() {
    setOff(!off);
    setActive([]);
    try {
      localStorage.setItem(key, off ? "on" : "off");
    } catch {}
  }
  return { active, play, off, toggle };
}
