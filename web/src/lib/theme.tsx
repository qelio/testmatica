"use client";

import { Moon, Sun } from "lucide-react";
import { useLayoutEffect, useSyncExternalStore } from "react";

import { skins, themes, type Skin } from "./plus-themes";
import { THEME_KEY as KEY } from "@/lib/theme-script";

// Тема: system — по настройке устройства; light/dark — выбор пользователя (хранится в браузере).
export type Theme = "system" | "light" | "dark";

const EVENT = "tm:theme";
const DARK = "(prefers-color-scheme: dark)";


function read(): Theme {
  try {
    const t = window.localStorage.getItem(KEY);
    return t === "light" || t === "dark" ? t : "system";
  } catch {
    return "system";
  }
}

const keyFor = (id: string) => `tm:skin:${id}`;

function apply(theme: Theme, skin?: Skin) {
  const root = document.documentElement;
  if (skin) root.dataset.skin = skin;
  else delete root.dataset.skin;
  const mode = skin ? themes[skin].mode : theme;
  if (mode === "system") delete root.dataset.theme;
  else root.dataset.theme = mode;
  window.dispatchEvent(new Event(EVENT));
}

export function useSkin() {
  return useSyncExternalStore(subscribe, () => document.documentElement.dataset.skin as Skin | undefined, () => undefined);
}

// На общем компьютере темы разных учеников не должны влиять друг на друга.
export function useDashboardTheme(plusId?: string) {
  useLayoutEffect(() => {
    const restore = () => {
      let value: string | null = null;
      try { if (plusId) value = localStorage.getItem(keyFor(plusId)); } catch {}
      apply(read(), skins.find(s => s === value));
    };
    restore();
    function sync(e: StorageEvent) {
      if (!e.key || e.key === KEY || (plusId && e.key === keyFor(plusId))) restore();
    }
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener("storage", sync);
      apply(read());
    };
  }, [plusId]);
}

export function setSkin(id: string, skin?: Skin) {
  try {
    if (skin) localStorage.setItem(keyFor(id), skin);
    else localStorage.removeItem(keyFor(id));
  } catch { /* Выбор сохранится до выхода из кабинета. */ }
  apply(read(), skin);
}

export function setTheme(theme: Theme, userId?: string): void {
  try {
    if (userId) localStorage.removeItem(keyFor(userId));
    if (theme === "system") localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, theme);
  } catch { /* Хранилище недоступно. */ }
  apply(theme);
}

function subscribe(cb: () => void): () => void {
  const mq = window.matchMedia(DARK);
  mq.addEventListener("change", cb);
  window.addEventListener(EVENT, cb);
  window.addEventListener("storage", cb);
  return () => {
    mq.removeEventListener("change", cb);
    window.removeEventListener(EVENT, cb);
    window.removeEventListener("storage", cb);
  };
}

export function useTheme(): Theme {
  return useSyncExternalStore(subscribe, read, () => "system");
}

/** Итоговая тема с учётом «системной» — для компонентов со своими цветами (редактор кода). */
export function useDarkMode(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => {
      const t = document.documentElement.dataset.theme ?? "system";
      return t === "dark" || (t === "system" && window.matchMedia(DARK).matches);
    },
    () => false,
  );
}

/** Строка с переключателем в окне профиля. */
export function ThemeSwitch({ userId }: { userId: string }) {
  const dark = useDarkMode();
  return (
    <button
      type="button"
      role="switch"
      aria-checked={dark}
      onClick={() => setTheme(dark ? "light" : "dark", userId)}
      className="flex w-full items-center justify-between rounded-lg px-3 py-2 text-left text-sm hover:bg-muted"
    >
      Тёмная тема
      <span className={`relative h-5 w-9 shrink-0 rounded-full transition-colors ${dark ? "bg-brand" : "bg-fg-soft/40"}`}>
        <span className={`absolute top-0.5 left-0.5 h-4 w-4 rounded-full bg-surface shadow transition-transform ${dark ? "translate-x-4" : ""}`} />
      </span>
    </button>
  );
}

/** Кнопка в шапке: светлая ⇄ тёмная. Пока пользователь не выбирал — тема как в системе. */
export function ThemeToggle() {
  const dark = useDarkMode();
  const Icon = dark ? Moon : Sun;
  const label = dark ? "Тёмная тема — включить светлую" : "Светлая тема — включить тёмную";
  return (
    <button
      type="button"
      onClick={() => setTheme(dark ? "light" : "dark")}
      className="grid h-9 w-9 shrink-0 place-items-center rounded-lg text-fg-soft hover:bg-muted hover:text-fg"
      aria-label={label}
      title={label}
    >
      <Icon size={18} strokeWidth={1.8} aria-hidden />
    </button>
  );
}
