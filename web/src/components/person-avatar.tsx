"use client";

import { useCallback, useState, useSyncExternalStore } from "react";
import { plus, type PlusStyle } from "@/lib/api";
import { frameSize, frameCount, repairFrames } from "@/lib/avatar-frames";
import { avatarTone } from "@/lib/avatar";

// Один пакет на список, общая подписка на все экземпляры одного пользователя.
type Entry = { value?: PlusStyle | null; listeners: Set<() => void>; revision: number };
const entries = new Map<string, Entry>();
const pending = new Set<string>();
let timer: ReturnType<typeof setInterval> | undefined;
export function refreshStyle(id: string) {
  if (!pending.size) queueMicrotask(flush);
  pending.add(id);
}
function flush() {
  const ids = [...pending];
  pending.clear();
  for (let i = 0; i < ids.length; i += 50) {
    const group = ids.slice(i, i + 50);
    const revisions = group.map(id => entries.get(id)?.revision);
    plus.styles(group).then(styles => group.forEach((id, index) => {
      const item = entries.get(id);
      if (item && item.revision === revisions[index]) updateStyle(id, styles[id] ?? null);
    })).catch(() => { /* При сбое оставляем фото, повторяем запрос по таймеру. */ });
  }
}
export function updateStyle(id: string, value: PlusStyle | null) {
  const item = entries.get(id);
  if (!item) return;
  item.revision++;
  item.value = value;
  item.listeners.forEach(fn => fn());
}
export function usePlusStyle(id?: string | null) {
  const subscribe = useCallback((fn: () => void) => {
    if (!id) return () => {};
    let item = entries.get(id);
    if (!item) {
      item = { listeners: new Set(), revision: 0 };
      entries.set(id, item);
      refreshStyle(id);
    }
    item.listeners.add(fn);
    timer ??= setInterval(() => entries.forEach((_, key) => refreshStyle(key)), 60000);
    return () => {
      item.listeners.delete(fn);
      if (!item.listeners.size) entries.delete(id);
      if (!entries.size) { clearInterval(timer); timer = undefined; }
    };
  }, [id]);
  return useSyncExternalStore(subscribe, () => id ? entries.get(id)?.value : undefined, () => undefined);
}

// На маленьких аватарах оставляем только цветное кольцо и знак подписчика.
const ornaments = {
  fire: "M5 19C-2 12 6 9 5 5Q8 6 8 10Q13 6 11 0Q24 12 15 19Q11 22 5 19Z",
  bolt: "M10 0H19L12 8H18L3 22L8 12H2Z",
  neon: "M10 1L19 10L10 19L1 10ZM10 6L6 10L10 14L14 10Z",
  space: "M10 0Q11 9 20 10Q11 11 10 20Q9 11 0 10Q9 9 10 0Z",
  ice: "M10 0L17 7L14 16L10 21L3 9Z",
  pixel: "M2 2H10V10H2ZM10 10H18V18H10Z",
};

function Ornament({ frame }: { frame: keyof typeof ornaments }) {
  return (
    <svg aria-hidden className="plus-ornament" viewBox="0 0 100 100">
      <path d={ornaments[frame]} transform="translate(7 8)" />
      <path d={ornaments[frame]} transform="translate(82 16) scale(.67)" />
      <path d={ornaments[frame]} transform="translate(9 73) scale(.6)" />
    </svg>
  );
}

// Путь содержит ID файла. При обновлении подписи сохраняем загруженную
// ленту, а после ошибки разрешаем повторную загрузку по свежей ссылке.
function AvatarFilm({ src, name }: { src: string; name: string }) {
  const [loaded, setLoaded] = useState<string>();
  const [fallback, setFallback] = useState(false);
  const [empty, setEmpty] = useState(false);

  function ready(img: HTMLImageElement) {
    if (loaded) return;
    if (!fallback && img.naturalWidth === frameSize && img.naturalHeight === frameSize * frameCount) {
      // Для старых загрузок исправляем ленту локально, без повторной загрузки владельцем.
      const canvas = document.createElement("canvas");
      canvas.width = frameSize;
      canvas.height = frameSize * frameCount;
      const ctx = canvas.getContext("2d");
      if (ctx) {
        ctx.drawImage(img, 0, 0);
        const repaired = repairFrames(ctx);
        if (repaired === null) { setEmpty(true); return; }
        if (repaired) {
          setLoaded(canvas.toDataURL());
          return;
        }
      }
    }
    setLoaded(img.src);
  }

  if (empty) return <span aria-label={name}>{name.trim().slice(0, 1)}</span>;
  return (
    // eslint-disable-next-line @next/next/no-img-element -- подписанная ссылка или локальный предпросмотр
    <img className="avatar-film" data-legacy={fallback || undefined}
      crossOrigin={fallback ? undefined : "anonymous"} src={loaded ?? src} alt={name}
      onLoad={e => ready(e.currentTarget)}
      onError={() => { setLoaded(undefined); if (fallback) setEmpty(true); else setFallback(true); }} />
  );
}

type Props = {
  userId?: string | null; name: string; url?: string | null; size?: number;
  preview?: PlusStyle | null;
};

export function PersonAvatar({ userId, name, url, size = 64, preview }: Props) {
  const [failedUrl, setFailedUrl] = useState<string>();
  const saved = usePlusStyle(preview === undefined ? userId : null);
  const style = preview === undefined ? saved : preview;
  const initials = name.trim().split(/\s+/).slice(0, 2).map(p => p[0]).join("").toUpperCase();
  return (
    <span className="person-avatar" data-small={size < 24 || undefined} data-frame={style?.frame} style={{ width: size, height: size, fontSize: size }}>
      {style && <span className="plus-ring" aria-hidden />}
      <span className={`avatar-face ${avatarTone(name)}`}>
        {style?.motion ? (
          <AvatarFilm key={style.motion.split("?")[0]} src={style.motion} name={name} />
        ) : url && url !== failedUrl ? (
          // eslint-disable-next-line @next/next/no-img-element -- временная ссылка хранилища
          <img src={url} onError={() => setFailedUrl(url)} alt={name} className="size-full object-cover" />
        ) : <span aria-hidden>{initials}</span>}
      </span>
      {style && size >= 40 && style.frame !== "aurora" && <Ornament frame={style.frame} />}
      {style && <span className="plus-mark" title="ТестМатика Plus" role="img" aria-label="ТестМатика Plus">
        <svg viewBox="0 0 20 20" aria-hidden="true">
          <path fill="currentColor" d="M10 0C12 7 13 8 20 10C13 12 12 13 10 20C8 13 7 12 0 10C7 8 8 7 10 0Z" />
        </svg>
      </span>}
    </span>
  );
}
