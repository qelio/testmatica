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
import { PawPrint, Sparkle } from "lucide-react";
import { pets, type PetChoice } from "@/lib/api";
import { errorText, useLoad } from "@/lib/hooks";
import { SolutionProvider } from "./solution-effects";
import { PET_EVENT } from "@/lib/pet-events";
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
  const pathname = usePathname();
  const state = usePetSettings(id);
  return (
    <context.Provider value={id ? state : null}>
      <SolutionProvider id={id} pet={state.data?.pet}>
        {children}
      </SolutionProvider>
      {id &&
        pathname !== "/dashboard/account" &&
        pathname !== "/dashboard/plus" &&
        (state.draft?.visible ?? state.data?.pet?.visible) && <Walker />}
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
  const [mood, setMood] = useState<Mood>("idle");
  const days = saved?.days ?? 1;
  useEffect(() => {
    if (mood === "idle") return;
    const t = setTimeout(() => setMood("idle"), 2400);
    return () => clearTimeout(t);
  }, [mood]);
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
            <PetArt mood={mood} />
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
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
              {geckoMoods.map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  aria-pressed={mood === value}
                  onClick={() => setMood(value)}
                  className="h-8 cursor-pointer rounded-lg border border-line bg-surface text-xs font-medium hover:bg-(--plus-panel) aria-pressed:border-(--plus-edge) aria-pressed:bg-(--plus-panel)"
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label className="flex cursor-pointer items-center gap-2 text-xs">
              <input
                type="checkbox"
                className="size-4 accent-(--plus-text)"
                checked={draft.visible}
                onChange={(e) => edit({ ...draft, visible: e.target.checked })}
              />
              Гуляет по экрану
            </label>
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

function Walker() {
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
      el.style.transform = `translate3d(${x}px,${y}px,0)`;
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
      <PetArt mood={mood} />
    </div>
  );
}
