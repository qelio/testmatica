"use client";

import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { usePathname } from "next/navigation";
import { Check, PawPrint, Sparkle } from "lucide-react";
import {
  pets,
  type Pet,
  type PetChoice,
  type PetKind,
  type Ornament,
} from "@/lib/api";
import { errorText, useLoad } from "@/lib/hooks";
import { SolutionProvider } from "./solution-effects";
import { PET_EVENT } from "@/lib/pet-events";
import { PetArt, type Mood } from "./pet-art";

const species = {
  cat: ["Кот", "Персик"],
  dragon: ["Дракон", "Искра"],
  capybara: ["Капибара", "Булочка"],
  robot: ["Робот", "Байт"],
  frog: ["Лягушка", "Киви"],
  penguin: ["Пингвин", "Пломбир"],
};
const ornaments = {
  none: "Без украшений",
  sprout: "Росток",
  crown: "Корона",
  bow: "Бант",
  star: "Звезда",
};
const context = createContext<ReturnType<
  typeof useLoad<{ pet: Pet | null } | null>
> | null>(null);

export function PetProvider({
  id,
  children,
}: {
  id?: string;
  children: ReactNode;
}) {
  const pathname = usePathname();
  const state = useLoad(
    async () => id ? { pet: await pets.visit() } : null,
    [id],
  );
  return (
    <context.Provider value={id ? state : null}>
      <SolutionProvider id={id} pet={state.data?.pet}>{children}</SolutionProvider>
      {id && pathname !== "/dashboard/account" && pathname !== "/dashboard/plus" && state.data?.pet?.visible && (
        <Walker pet={state.data.pet} />
      )}
    </context.Provider>
  );
}

export function PetStudio() {
  const state = useContext(context);
  if (!state) return null;
  if (state.error)
    return <button onClick={state.reload}>Загрузить питомца ещё раз</button>;
  if (!state.data) return null;
  return (
    <Studio saved={state.data.pet} update={(pet) => state.setData({ pet })} />
  );
}

function Studio({
  saved,
  update,
}: {
  saved: Pet | null;
  update: (p: Pet) => void;
}) {
  const [draft, setDraft] = useState<PetChoice>(
    saved ?? { kind: "cat", name: "Персик", accessory: "none", visible: true },
  );
  useEffect(() => {
    if (location.hash === "#pet")
      document.getElementById("pet")?.scrollIntoView();
  }, []);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [mood, setMood] = useState<Mood>("idle");
  const days = saved?.days ?? 1;
  const changed =
    !saved ||
    draft.name.trim() !== saved.name ||
    draft.kind !== saved.kind ||
    draft.accessory !== saved.accessory ||
    draft.visible !== saved.visible;
  useEffect(() => {
    if (mood === "idle") return;
    const t = setTimeout(() => setMood("idle"), 2400);
    return () => clearTimeout(t);
  }, [mood]);
  async function save() {
    setBusy(true);
    setError("");
    try {
      const pet = await pets.save({
        kind: draft.kind,
        name: draft.name.trim(),
        accessory: draft.accessory,
        visible: draft.visible,
      });
      setDraft(pet);
      update(pet);
      setMood("happy");
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <section id="pet" className="plus-studio scroll-mt-24 p-4 sm:p-5">
      <h2 className="mb-4 flex items-center gap-2 font-semibold">
        <PawPrint size={18} className="text-(--plus-text)" />
        Мой питомец
      </h2>
      <div className="grid gap-4 sm:grid-cols-[34%_1fr]">
        <div className="overflow-hidden rounded-2xl border border-line bg-surface">
          <button
            type="button"
            className="pet-stage h-52 w-full cursor-pointer"
            aria-label="Поиграть с питомцем"
            onClick={() => setMood("happy")}
          >
            <Sparkle
              className="absolute top-10 left-[12%] fill-white text-white"
              size={16}
            />
            <Sparkle
              className="absolute right-[10%] bottom-16 fill-white text-white"
              size={20}
            />
            <PetArt {...draft} mood={mood} />
          </button>
          <div className="space-y-1 px-3 py-3 text-center">
            <p className="truncate font-semibold">
              {draft.name.trim() || species[draft.kind][0]}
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
        <fieldset disabled={busy} className="min-w-0 space-y-3">
          <div className="grid grid-cols-3 gap-2">
            {(Object.keys(species) as PetKind[]).map((kind) => (
              <button
                type="button"
                key={kind}
                aria-pressed={kind === draft.kind}
                onClick={() => {
                  setDraft({
                    ...draft,
                    kind,
                    name:
                      draft.name === species[draft.kind][1]
                        ? species[kind][1]
                        : draft.name,
                  });
                  setMood("happy");
                }}
                className="pet-choice flex cursor-pointer flex-col items-center rounded-xl border border-line bg-surface py-1.5 text-xs font-medium"
              >
                <PetArt kind={kind} accessory="none" />
                {species[kind][0]}
              </button>
            ))}
          </div>
          <div className="grid grid-cols-2 gap-2 text-xs font-medium">
            <label>
              Имя питомца
              <input
                className="mt-1 h-9 w-full rounded-lg border border-line bg-surface px-2 text-sm"
                maxLength={20}
                value={draft.name}
                onChange={(e) => setDraft({ ...draft, name: e.target.value })}
              />
            </label>
            <label>
              Аксессуар
              <select
                className="mt-1 h-9 w-full cursor-pointer rounded-lg border border-line bg-surface px-2 text-sm"
                value={draft.accessory}
                onChange={(e) =>
                  setDraft({ ...draft, accessory: e.target.value as Ornament })
                }
              >
                {Object.entries(ornaments).map(([v, label]) => (
                  <option key={v} value={v}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label className="flex cursor-pointer items-center gap-2 text-xs">
              <input
                type="checkbox"
                className="size-4 accent-(--plus-text)"
                checked={draft.visible}
                onChange={(e) =>
                  setDraft({ ...draft, visible: e.target.checked })
                }
              />
              Гуляет по экрану
            </label>
            <button
              type="button"
              disabled={!changed || !draft.name.trim()}
              onClick={save}
              className="plus-label inline-flex h-9 cursor-pointer items-center gap-1 rounded-xl px-4 text-sm font-semibold disabled:cursor-default"
            >
              {!changed && <Check size={15} />}
              {busy
                ? "Сохраняю…"
                : !saved
                  ? "Забрать домой"
                  : changed
                    ? "Сохранить"
                    : "Сохранено"}
            </button>
          </div>
          {error && (
            <p role="alert" className="text-sm text-danger">
              {error}
            </p>
          )}
        </fieldset>
      </div>
      <p className="mt-3 text-xs text-fg-soft">
        Каждые пять дней посещения дают новый уровень. При смене питомца
        прогресс сохраняется.
      </p>
    </section>
  );
}

function Walker({ pet }: { pet: Pet }) {
  const ref = useRef<HTMLDivElement>(null);
  const [mood, setMood] = useState<Mood>("idle");
  useEffect(() => {
    const el = ref.current!;
    const reduced = matchMedia("(prefers-reduced-motion: reduce)");
    let active = Date.now(),
      next = active + 4500,
      until = 0,
      peek = active + 18000;
    let x = innerWidth - el.offsetWidth - 20,
      dir = -1,
      walking = false,
      previous = active;
    let editor: Element | null = null;
    let lastScan = 0;
    // Проверяем только небольшую область под персонажем, не сканируя страницу.
    function clearAt(left: number, top: number, size: number) {
      const seen = new Set<Element>();
      const range = document.createRange();
      for (const fx of [0.14, 0.5, 0.86]) {
        for (const fy of [0.16, 0.49, 0.88]) {
          const node = document.elementFromPoint(
            left + size * fx,
            top + size * fy,
          );
          if (!node || seen.has(node)) continue;
          seen.add(node);
          if (
            node.closest(
              "button,a,input,textarea,select,label,pre,[role=dialog],.cm-editor,[contenteditable=true],video",
            )
          )
            return false;
          for (const child of node.childNodes) {
            if (child.nodeType !== Node.TEXT_NODE || !child.textContent?.trim())
              continue;
            range.selectNodeContents(child);
            for (const r of range.getClientRects()) {
              if (
                r.left < left + size &&
                r.right > left &&
                r.top < top + size &&
                r.bottom > top
              )
                return false;
            }
          }
        }
      }
      return true;
    }
    const wake = () => {
      active = Date.now();
    };
    function react(e: Event) {
      wake();
      editor = null;
      lastScan = 0;
      until = active + 2400;
      setMood((e as CustomEvent<Mood>).detail);
    }
    const inputs = ["pointermove", "pointerdown", "keydown", "scroll"];
    inputs.forEach((type) =>
      window.addEventListener(type, wake, { passive: true }),
    );
    window.addEventListener(PET_EVENT, react);
    function tick() {
      if (document.hidden) return;
      const now = Date.now(),
        dt = Math.min(100, now - previous);
      previous = now;
      if (!walking && !editor && now - lastScan < 250) return;
      lastScan = now;
      const size = el.offsetWidth;
      const right = innerWidth - size - 10;
      let y = 0;
      if (now >= until) {
        editor = null;
        if (now - active > 45000) {
          walking = false;
          setMood("sleep");
        } else if (reduced.matches) {
          walking = false;
          setMood("idle");
        } else {
          if (now >= peek) {
            peek = now + 32000;
            editor =
              Array.from(document.querySelectorAll(".cm-editor")).find(
                (node) => {
                  const r = node.getBoundingClientRect();
                  return (
                    r.top > size + 60 &&
                    r.top < innerHeight - 30 &&
                    r.right <= innerWidth
                  );
                },
              ) ?? null;
          }
          if (editor) {
            until = now + 3000;
            setMood("peek");
          } else {
            if (now >= next) {
              walking = !walking;
              next = now + (walking ? 5500 : 7500) + Math.random() * 3500;
            }
            setMood(walking ? "walk" : "idle");
            if (walking) {
              x += dir * dt * 0.05;
              if (x <= 10 || x >= right) dir *= -1;
            }
          }
        }
      }
      if (editor) {
        const r = editor.getBoundingClientRect();
        y = r.top - innerHeight;
        x = r.left + Math.max(0, (r.width - size) * 0.42);
      }
      x = Math.max(10, Math.min(right, x));
      const top = innerHeight + y - size;
      if (!clearAt(x, top, size)) {
        const candidates = editor
          ? [x - size, x + size]
          : [
              x - dir * 16,
              x - size,
              x + size,
              right - 150,
              innerWidth / 2,
              10,
              right,
            ];
        const safe = candidates.find(
          (v) => v >= 10 && v <= right && clearAt(v, top, size),
        );
        if (safe === undefined) {
          el.style.opacity = "0";
          return;
        }
        if (walking && !editor) dir = safe < x ? -1 : 1;
        x = safe;
      }
      el.style.opacity = "1";
      el.style.transform = `translate3d(${x}px,${y}px,0) scaleX(${dir})`;
    }
    tick();
    const timer = setInterval(tick, 40);
    return () => {
      clearInterval(timer);
      inputs.forEach((type) => window.removeEventListener(type, wake));
      window.removeEventListener(PET_EVENT, react);
    };
  }, []);
  return (
    <div ref={ref} aria-hidden className="pet-walker">
      <PetArt {...pet} mood={mood} />
    </div>
  );
}
