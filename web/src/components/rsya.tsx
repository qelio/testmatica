"use client";

import { Children, createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { billing } from "@/lib/api";
import { useAuth } from "@/lib/auth";

function adRole(role: string | null) {
  return role === "teacher" || role === "student";
}

const blocks = {
  list: "R-A-20713680-1",
  card: "R-A-20713680-2",
  side: "R-A-20713680-3",
  strip: "R-A-20713680-4",
};
type Format = keyof typeof blocks;
const Allowed = createContext(false);
const keyFor = (id: string) => "tm:rsya:v1:" + id;

export function Advertising({ children, free }: { children: ReactNode; free: boolean }) {
  const { user, activeRole } = useAuth();
  const path = usePathname();
  const listing = /^\/dashboard\/(tests|assignments|module-lessons|boards|library|board)$/.test(path);
  const placement = listing || /^\/dashboard\/(library\/module|attempts)\//.test(path);
  const eligible = placement && free && user && !user.consent_required &&
    adRole(activeRole);
  const [verified, setVerified] = useState("");
  const [prompt, setPrompt] = useState("");
  const token = eligible ? user.id + ":" + activeRole + ":" + path : "";
  useEffect(() => {
    if (!token || !user || location.hostname !== "testmatica.ru") return;
    let cancelled = false;
    const key = keyFor(user.id);
    function revoke(event: StorageEvent) {
      if (event.key === key || event.key === null) location.reload();
    }
    window.addEventListener("storage", revoke);
    async function check() {
      try {
        const consent = localStorage.getItem(key);
        if (consent === "no" || (!consent && !listing)) return;
        const sub = await billing.subscription();
        if (!cancelled && sub.plan === "free" && !sub.plus_active) {
          if (consent === "yes" && localStorage.getItem(key) === "yes") setVerified(token);
          else setPrompt(token);
        }
      } catch { /* Без подтверждения тарифа показы отключены. */ }
    }
    void check();
    return () => {
      cancelled = true;
      window.removeEventListener("storage", revoke);
    };
  }, [token, user, listing]);
  return <Allowed.Provider value={!!token && token === verified}>
    {listing && token && prompt === token && <div className="mb-4"><AdvertisingSettings prompt /></div>}
    {children}
  </Allowed.Provider>;
}

export function AdvertisingSettings({ prompt = false }: { prompt?: boolean }) {
  const { user, activeRole } = useAuth();
  const [error, setError] = useState(false);
  if (!user || !adRole(activeRole)) return null;
  const key = keyFor(user.id);
  function choose(value: string) {
    try {
      localStorage.setItem(key, value);
      location.reload();
    } catch { setError(true); }
  }
  return <section className="space-y-2 rounded-xl border border-line bg-surface p-4 text-sm">
    <h2 className="font-semibold">Рекламные cookie</h2>
    <p>Разрешить Яндексу использовать cookie и данные браузера для подбора и измерения рекламы на этом устройстве?
      Выбор добровольный. Изменить его можно в личном кабинете. <Link className="underline" href="/legal/privacy">Политика обработки данных</Link></p>
    {activeRole === "student" && <p className="text-fg-soft">Если тебе ещё нет 14 лет, попроси родителя или законного представителя принять решение.</p>}
    <div className="flex flex-wrap gap-2">
      <button className="rounded-lg border border-line px-3 py-1" onClick={() => choose("yes")}>Разрешить</button>
      <button className="rounded-lg border border-line px-3 py-1" onClick={() => choose("no")}>{prompt ? "Отказаться" : "Отключить"}</button>
    </div>
    {error && <p role="alert">Браузер не сохранил выбор.</p>}
  </section>;
}

type Manager = { render(options: { blockId: string; renderTo: string; onError: () => void; onRender: () => void }): void };
type YandexWindow = Window & { yaContextCb?: (() => void)[]; Ya?: { Context?: { AdvManager?: Manager } } };
let loading: Promise<Manager> | undefined;
function loadManager() {
  return loading ??= new Promise<Manager>((resolve, reject) => {
    const w = window as YandexWindow;
    const ready = w.Ya?.Context?.AdvManager;
    if (ready) return resolve(ready);
    const queue = w.yaContextCb ??= [];
    queue.push(() => {
      const manager = w.Ya?.Context?.AdvManager;
      if (manager) resolve(manager);
      else reject();
    });
    const script = document.createElement("script");
    script.async = true;
    script.referrerPolicy = "origin";
    script.src = "https://yandex.ru/ads/system/context.js";
    script.onerror = () => reject();
    document.head.append(script);
  });
}

let serial = 0;
export function AdSlot({ format, listItem = false }: { format: Format; listItem?: boolean }) {
  const allowed = useContext(Allowed);
  const target = useRef<HTMLDivElement>(null);
  const [failed, setFailed] = useState(false);
  const id = allowed && !failed ? blocks[format] : "";
  useEffect(() => {
    const host = target.current;
    if (!host || !id) return;
    const slot = host.parentElement!;
    const sibling = slot.previousElementSibling;
    const matchHeight = () => {
      if (format === "card" && (window.innerWidth >= 1024 || (window.innerWidth >= 640 && slot.nextElementSibling))) {
        slot.style.height = "";
        return;
      }
      if (sibling) slot.style.height = sibling.getBoundingClientRect().height + "px";
    };
    const resize = new ResizeObserver(matchHeight);
    if ((format === "list" || format === "card") && sibling) {
      matchHeight();
      resize.observe(sibling);
    }
    let disposed = false;
    let timer: ReturnType<typeof setTimeout>;
    function fail() {
      if (!disposed) setFailed(true);
    }
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting || !host.clientWidth || !host.clientHeight) return;
      observer.disconnect();
      timer = setTimeout(fail, 15000);
      loadManager().then(manager => {
        if (disposed || !host.isConnected || !host.clientWidth) return;
        host.id = "tm-rtb-" + ++serial;
        manager.render({
          blockId: id, renderTo: host.id, onError: fail,
          onRender: () => clearTimeout(timer),
        });
      }).catch(fail);
    });
    observer.observe(host);
    return () => {
      disposed = true;
      clearTimeout(timer);
      resize.disconnect();
      observer.disconnect();
      host.replaceChildren();
    };
  }, [id, format]);
  if (!id) return null;
  const Tag = listItem ? "li" : "div";
  return <Tag aria-label="Реклама" className={`tm-placement tm-placement-${format}`}>
    <div ref={target} className="absolute inset-0" />
  </Tag>;
}

export function AdList({ children, after, format = "list", listItem = true }: {
  children: ReactNode; after: number; format?: "list" | "card"; listItem?: boolean;
}) {
  const items = Children.toArray(children);

  if (items.length >= after) items.splice(after, 0, <AdSlot key="ad" format={format} listItem={listItem} />);
  return <>{items}</>;
}
