"use client";

import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { PawPrint, Sparkle } from "lucide-react";
import { pets, type PetChoice } from "@/lib/api";
import { errorText, useLoad } from "@/lib/hooks";
import { SolutionProvider } from "./solution-effects";
import { PetArt, geckoMoods, type Mood } from "./pet-art";

function usePetSettings(id?: string) {
  const state = useLoad(
    async () => (id ? { pet: await pets.visit() } : null),
    [id],
  );
  const [draft, setDraft] = useState<PetChoice>();
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState("");
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const queue = useRef(Promise.resolve());
  const revision = useRef(0);

  useEffect(() => () => clearTimeout(timer.current), []);

  function edit(next: PetChoice, delay = 0) {
    clearTimeout(timer.current);
    const version = ++revision.current;
    setDraft(next);
    setFailure("");
    setSaving(false);
    const name = next.name.trim();
    if (!name) return;
    function write() {
      timer.current = undefined;
      setSaving(true);
      queue.current = queue.current.then(async () => {
        if (version !== revision.current) return;
        try {
          const pet = await pets.save({
            kind: "gecko",
            name,
            visible: next.visible,
            accessory: next.accessory,
          });
          state.setData({ pet });
          if (version === revision.current) setDraft(undefined);
        } catch (e) {
          if (version === revision.current) setFailure(errorText(e));
        } finally {
          if (version === revision.current) setSaving(false);
        }
      });
    }
    if (delay) timer.current = setTimeout(write, delay);
    else write();
  }
  function flush() {
    if (timer.current !== undefined && draft) edit(draft);
  }
  return { ...state, draft, edit, flush, saving, failure };
}

const context = createContext<ReturnType<typeof usePetSettings> | null>(null);

export function PetProvider({
  id,
  children,
}: {
  id?: string;
  children: ReactNode;
}) {
  const state = usePetSettings(id);
  return (
    <context.Provider value={id ? state : null}>
      <SolutionProvider id={id} pet={state.data?.pet}>
        {children}
      </SolutionProvider>
    </context.Provider>
  );
}

export function PetStudio() {
  const state = useContext(context);
  if (!state) return null;
  if (state.error)
    return <button onClick={state.reload}>Загрузить питомца ещё раз</button>;
  if (!state.data) return null;
  return <Studio settings={state} />;
}

function Studio({ settings }: { settings: ReturnType<typeof usePetSettings> }) {
  const { edit, flush, saving, failure } = settings;
  const saved = settings.data?.pet;
  const draft: PetChoice = settings.draft ??
    saved ?? {
      kind: "gecko",
      name: "Гекко",
      accessory: "none",
      visible: true,
    };
  useEffect(() => {
    if (location.hash === "#pet")
      document.getElementById("pet")?.scrollIntoView();
  }, []);
  const [{ mood, take }, setReaction] = useState<{ mood: Mood; take: number }>({
    mood: "idle",
    take: 0,
  });
  function play(mood: Mood) {
    setReaction((prev) => ({ mood, take: prev.take + 1 }));
  }
  const days = saved?.days ?? 1;
  useEffect(() => {
    if (mood === "idle") return;
    const t = setTimeout(() => setReaction({ mood: "idle", take }), 2400);
    return () => clearTimeout(t);
  }, [mood, take]);
  return (
    <section id="pet" className="plus-studio scroll-mt-24 p-4 sm:p-5">
      <h2 className="mb-4 flex items-center gap-2 font-semibold">
        <PawPrint size={18} className="text-(--plus-text)" />
        Мой геккон
      </h2>
      <div className="grid gap-4 sm:grid-cols-[34%_1fr]">
        <div className="overflow-hidden rounded-2xl border border-line bg-surface">
          <button
            type="button"
            className="pet-stage h-52 w-full cursor-pointer"
            aria-label="Поиграть с гекконом"
            onClick={() => play("happy")}
          >
            <Sparkle
              className="absolute top-10 left-[12%] fill-white text-white"
              size={16}
            />
            <Sparkle
              className="absolute right-[10%] bottom-16 fill-white text-white"
              size={20}
            />
            <PetArt key={take} mood={mood} />
          </button>
          <div className="space-y-1 px-3 py-3 text-center">
            <p className="truncate font-semibold">
              {draft.name.trim() || "Гекко"}
            </p>
            <p className="text-xs text-fg-soft">
              Уровень {1 + Math.floor((days - 1) / 5)} · {(days - 1) % 5}/5 дней
            </p>
            <div className="mx-auto flex max-w-32 gap-1 pt-1">
              {[0, 1, 2, 3, 4].map((i) => (
                <span
                  key={i}
                  className={`h-1.5 flex-1 rounded-full ${i < (days - 1) % 5 ? "bg-(--plus-edge)" : "bg-muted"}`}
                />
              ))}
            </div>
          </div>
        </div>
        <fieldset className="min-w-0 space-y-3">
          <label className="block text-xs font-medium">
            Имя геккона
            <input
              className="mt-1 h-9 w-full rounded-lg border border-line bg-surface px-2 text-sm"
              maxLength={20}
              value={draft.name}
              onChange={(e) => edit({ ...draft, name: e.target.value }, 400)}
              onBlur={flush}
              onKeyDown={(e) => {
                if (e.key === "Enter") e.currentTarget.blur();
              }}
            />
          </label>
          <div>
            <p className="mb-2 text-xs font-medium">Реакции геккона</p>
            <div className="grid grid-cols-3 gap-1.5">
              {geckoMoods.map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  aria-pressed={mood === value}
                  onClick={() => play(value)}
                  className="h-8 cursor-pointer rounded-lg border border-line bg-surface text-xs font-medium hover:bg-(--plus-panel) aria-pressed:border-(--plus-edge) aria-pressed:bg-(--plus-panel)"
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            {!saved && !settings.draft && (
              <button
                type="button"
                className="plus-action"
                onClick={() => edit(draft)}
              >
                Забрать домой
              </button>
            )}
            <span className="text-xs text-fg-soft" role="status">
              {saving ? "Сохраняем…" : !draft.name.trim() ? "Введите имя" : ""}
            </span>
          </div>
          {failure && (
            <p role="alert" className="text-sm text-danger">
              {failure}{" "}
              <button
                type="button"
                className="cursor-pointer underline"
                onClick={() => edit(draft)}
              >
                Повторить
              </button>
            </p>
          )}
        </fieldset>
      </div>
      <p className="mt-3 text-xs text-fg-soft">
        Геккон получает новый уровень за каждые пять дней посещения. Нажми на
        него, чтобы поиграть.
      </p>
    </section>
  );
}
