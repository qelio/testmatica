"use client";
import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { Check, Play } from "lucide-react";
import { painter, titles, type Effect } from "@/lib/solution-art";
import type { Pet } from "@/lib/api";
import { PetArt } from "./pet-art";

const Context = createContext<{
  choice: Effect;
  choose: (fx: Effect) => void;
  play: (preview?: boolean) => boolean;
  prepare: () => void;
  pet?: Pet | null;
} | null>(null);
export const useSolutionEffect = () => useContext(Context);

function chord(audio: AudioContext) {
  [523.25, 659.25, 783.99, 1046.5].forEach((frequency, i) => {
    const start = audio.currentTime + i * 0.095;
    const oscillator = audio.createOscillator(),
      gain = audio.createGain();
    oscillator.frequency.value = frequency;
    gain.gain.setValueAtTime(0, start);
    gain.gain.linearRampToValueAtTime(0.065, start + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.88);
    oscillator.connect(gain).connect(audio.destination);
    oscillator.start(start);
    oscillator.stop(start + 0.9);
  });
}

export function SolutionProvider({
  id,
  pet,
  children,
}: {
  id?: string;
  pet?: Pet | null;
  children: ReactNode;
}) {
  const key = "tm:solution:" + id;
  const savedChoice = useMemo<Effect>(() => {
    if (!id) return "classic";
    try {
      const saved = localStorage.getItem(key);
      if (saved && Object.hasOwn(titles, saved)) return saved as Effect;
    } catch {}
    return "classic";
  }, [id, key]);
  const [selected, setChoice] = useState<Effect>();
  const choice = selected ?? savedChoice;
  const [run, setRun] = useState<{
    fx: Effect;
    id: number;
    preview: boolean;
  }>();
  const audio = useRef<AudioContext | null>(null);
  useEffect(
    () => () => {
      void audio.current?.close();
    },
    [],
  );
  function prepare() {
    if (choice !== "sound" || !window.AudioContext) return;
    try {
      audio.current ??= new AudioContext();
      void audio.current.resume().catch(() => {});
    } catch {}
  }
  function play(preview = false) {
    if (choice === "classic" && !preview) return false;
    if (choice === "sound") {
      prepare();
      if (audio.current) chord(audio.current);
    }
    setRun({ fx: choice, id: performance.now(), preview });
    return true;
  }
  function choose(fx: Effect) {
    setChoice(fx);
    try {
      localStorage.setItem(key, fx);
    } catch {}
  }
  return (
    <Context.Provider
      value={id ? { choice, choose, prepare, play, pet } : null}
    >
      {children}
      {id &&
        run &&
        createPortal(
          <Show
            key={run.id}
            effect={run.fx}
            preview={run.preview}
            pet={pet}
            done={setRun}
          />,
          document.body,
        )}
    </Context.Provider>
  );
}

function Artwork({
  effect,
  mini = false,
  pet,
}: {
  effect: Effect;
  mini?: boolean;
  pet?: Pet | null;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    if (!ref.current) return;
    const draw = painter(ref.current, effect, mini);
    if (mini) {
      draw(effect === "wave" ? 0.9 : 0.79);
      return;
    }
    const start = performance.now();
    let frame = 0;
    function tick(now: number) {
      const elapsed = (now - start) / 1000;
      draw(elapsed);
      if (elapsed < 2.1) frame = requestAnimationFrame(tick);
    }
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [effect, mini]);
  return (
    <>
      <canvas aria-hidden ref={ref} className="absolute inset-0 size-full" />
      {effect === "pet" && (
        <span
          title={pet?.name}
          className={mini ? "relative w-16" : "relative w-36"}
        >
          <PetArt mood={mini ? "idle" : "happy"} />
        </span>
      )}
    </>
  );
}

function Show({
  preview,
  effect,
  pet,
  done,
}: {
  effect: Effect;
  pet?: Pet | null;
  preview: boolean;
  done: (value: undefined) => void;
}) {
  const [reduced] = useState(
    () => matchMedia("(prefers-reduced-motion: reduce)").matches,
  );
  useEffect(() => {
    const timer = setTimeout(() => done(undefined), 2100);
    return () => clearTimeout(timer);
  }, [done]);
  const animated = !reduced && effect !== "classic";
  return (
    <div
      data-solution={effect}
      className="solution-show pointer-events-none fixed inset-0 z-[9999] grid place-items-center"
    >
      {animated && <Artwork effect={effect} pet={pet} />}
      <span
        role="status"
        className={`absolute flex items-center gap-2 rounded-full px-4 py-2 text-sm font-semibold shadow-lg ${animated ? "plus-label top-[calc(50%+min(15vh,110px))]" : "top-1/3 bg-surface text-ok"}`}
      >
        <Check size={18} /> {preview ? titles[effect] : "Верно!"}
      </span>
    </div>
  );
}

// Разовый показ на витрине. Не меняет настройку ученика и не создаёт попытку.
export function SolutionDemo({ effect }: { effect: Effect }) {
  const [run, setRun] = useState<number>();
  const audio = useRef<AudioContext | null>(null);
  useEffect(
    () => () => {
      void audio.current?.close();
    },
    [],
  );
  function preview() {
    if (effect === "sound" && window.AudioContext) {
      try {
        audio.current ??= new AudioContext();
        void audio.current.resume().catch(() => {});
        chord(audio.current);
      } catch {
        /* Визуальный эффект доступен и без аудио. */
      }
    }
    setRun(performance.now());
  }
  return (
    <button
      type="button"
      onClick={preview}
      aria-label={`Посмотреть эффект «${titles[effect]}»`}
      className="group absolute inset-0 grid cursor-pointer place-items-center pb-4"
    >
      <Artwork effect={effect} mini />
      <span className="relative grid size-9 place-items-center rounded-full border border-(--fx-light)/60 bg-(--fx-night)/75 text-(--fx-light) transition-transform motion-safe:group-hover:scale-110">
        <Play size={16} fill="currentColor" />
      </span>
      {run !== undefined &&
        createPortal(
          <Show key={run} preview effect={effect} done={setRun} />,
          document.body,
        )}
    </button>
  );
}

export function SolutionStudio() {
  const state = useSolutionEffect();
  if (!state) return null;
  return (
    <section id="effects" className="plus-studio scroll-mt-24 p-4 sm:p-5">
      <h2 className="flex items-center gap-2 font-semibold">Эффекты решения</h2>
      <p className="mt-1 mb-4 text-sm text-fg-soft">
        Выберите, как отметить верный ответ. Настройка сохранится в этом
        браузере.
      </p>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {(Object.keys(titles) as Effect[]).map((fx) => (
          <button
            type="button"
            key={fx}
            aria-pressed={fx === state.choice}
            onClick={() => state.choose(fx)}
            className="cursor-pointer rounded-xl border border-line bg-surface p-1 text-[13px] hover:border-(--plus-edge) aria-pressed:border-(--plus-edge) aria-pressed:bg-(--plus-panel) aria-pressed:ring-1 aria-pressed:ring-(--plus-edge)"
          >
            <span className="relative grid h-20 place-items-center overflow-hidden rounded-lg bg-(--fx-night)">
              {fx === "classic" ? (
                <span className="flex items-center gap-1 rounded-full bg-surface px-2 py-1 text-xs text-ok">
                  <Check size={14} />
                  Верно!
                </span>
              ) : (
                <Artwork effect={fx} mini pet={state.pet} />
              )}
              {fx === state.choice && (
                <span className="plus-label absolute top-1 right-1 grid size-5 place-items-center rounded-full">
                  <Check size={14} />
                </span>
              )}
            </span>
            <span className="block py-1.5 font-medium">{titles[fx]}</span>
          </button>
        ))}
      </div>
      <div className="mt-4 flex flex-wrap items-center gap-3">
        <button
          type="button"
          className="plus-label flex cursor-pointer items-center gap-1.5 rounded-lg px-3 py-2 text-sm font-semibold"
          onClick={() => state.play(true)}
        >
          <Play size={14} />
          Предпросмотр
        </button>
        <span className="text-xs text-fg-soft">
          {state.choice === "sound"
            ? "Со звуком"
            : state.choice === "rpg"
              ? "Декоративная шкала без начисления опыта"
              : state.choice === "pet" && !state.pet
                ? "За верный ответ геккон подпрыгнет"
                : "Без звука"}
        </span>
      </div>
    </section>
  );
}
