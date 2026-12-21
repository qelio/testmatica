"use client";

import { Check, Clapperboard, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { plus, uploadFile, type PlusFrame, type PlusStyle, type UserInfo } from "@/lib/api";
import { errorText } from "@/lib/hooks";
import { PersonAvatar, refreshStyle, updateStyle } from "./person-avatar";

export const frames = [
  ["aurora", "Сияние"], ["fire", "Огонь"], ["bolt", "Молния"], ["neon", "Неон"],
  ["space", "Космос"], ["ice", "Лёд"], ["pixel", "Пиксели"],
] as const;

export function PlusStudio({ user, saved }: { user: UserInfo; saved: PlusStyle }) {
  const [clip, setClip] = useState<string | null>();
  const [busy, setBusy] = useState("");
  const [writing, setWriting] = useState(false);
  const [error, setError] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const queue = useRef(Promise.resolve());
  const confirmed = useRef(saved);
  const { frame } = saved;
  const motion = clip === undefined ? saved.motion : clip;
  const preview = { frame, motion };
  useEffect(() => () => { if (clip) URL.revokeObjectURL(clip); }, [clip]);

  function choose(next: PlusFrame) {
    if (frame === next) return;
    if (!writing) confirmed.current = saved;
    setError("");
    setWriting(true);
    updateStyle(user.id, { ...saved, frame: next });
    // Промежуточные клики пропускаем, уже начатую запись дожидаемся.
    const request = queue.current.then(async () => {
      if (queue.current !== request) return;
      try {
        await plus.save(next);
        confirmed.current = { ...saved, frame: next };
        if (queue.current === request) updateStyle(user.id, confirmed.current);
      } catch (e) {
        if (queue.current === request) {
          updateStyle(user.id, confirmed.current);
          setError(errorText(e));
        }
      } finally {
        if (queue.current === request) setWriting(false);
      }
    });
    queue.current = request;
  }

  async function changeMotion(file: File | null) {
    setBusy("Сохраняем…"); setError("");
    try {
      let id = null;
      if (file) {
        setBusy("Готовим кадры…");
        const { makeMotion } = await import("@/lib/avatar-motion");
        const strip = await makeMotion(file);
        setClip(URL.createObjectURL(strip));
        setBusy("Загружаем…");
        id = (await uploadFile(strip, "avatar_motion")).id;
      } else setClip(null);
      await plus.save(frame, id);
      if (!id) updateStyle(user.id, {frame, motion:null});
      else {
        const value = (await plus.styles([user.id]))[user.id];
        updateStyle(user.id, value ?? null);
      }
    } catch (e) {
      setError(errorText(e));
      refreshStyle(user.id);
    } finally { setBusy(""); setClip(undefined); }
  }
  return (
    <section id="personalization" className="plus-studio scroll-mt-20 p-4 sm:p-5">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-semibold">Аватар и рамка</h2>
      </div>
      <div className="grid gap-4 sm:grid-cols-[180px_minmax(0,1fr)]">
        <div className="overflow-hidden rounded-xl border border-line bg-surface">
          <div className="plus-stage relative flex h-32 items-center justify-center sm:h-40">
            <svg viewBox="0 0 240 160" preserveAspectRatio="none" className="absolute inset-0 size-full" aria-hidden>

              <path fill="var(--plus-depth)" d="M0 87L45 108 70 95 161 128 191 100 240 74V160H0Z"/>
              <path fill="var(--plus-ink)" opacity=".32" d="M0 110Q61 151 130 131T240 121V160H0Z"/>
              <path fill="var(--plus-ink)" opacity=".56" d="M0 125Q55 115 105 145T240 122V160H0Z"/>
              {[[40,39],[65,75],[162,18],[29,84],[111,16],[202,86],[170,96]].map(([x,y],i) =>
                <path key={i} transform={`translate(${x} ${y}) scale(${i%2 ? .4 : .8})`} fill="white" d="M0-8Q0 0 6 0Q0 0 0 8Q0 0-6 0Q0 0 0-8"/>)}
            </svg>
            <svg viewBox="0 0 42 42" className="absolute top-4 right-[9%] size-9" aria-hidden>
              <path d="M25 1A20 20 0 1 1 3 30A19 19 0 0 0 25 1" fill="var(--plus-pearl)"/>
            </svg>
            <PersonAvatar name={user.full_name} url={user.avatar_url} size={90} preview={preview} />
          </div>
          <div className="flex items-center gap-2 px-3 py-2.5">
            <PersonAvatar name={user.full_name} url={user.avatar_url} size={28} preview={preview} />
            <span className="min-w-0"><span className="block truncate text-xs font-semibold">{user.full_name}</span>
              <span className="block text-[11px] text-fg-soft">В сообщениях</span></span>
          </div>
        </div>
        <div className="min-w-0">
          <h3 className="text-sm font-medium">Рамка аватара</h3>
          <div className="mt-2 grid grid-cols-4 gap-1 lg:grid-cols-7">
            {frames.map(([key,label]) => <button key={key} type="button" className="plus-choice" disabled={!!busy}
              aria-pressed={frame === key} onClick={() => choose(key)}>
              <PersonAvatar name={user.full_name} url={user.avatar_url} size={40} preview={{ frame:key, motion }} />
              {label}
            </button>)}
          </div>
          <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-line pt-3">
            <input ref={input} hidden type="file" accept="image/gif,video/mp4,video/webm,video/quicktime" onChange={e=>{
              const file = e.target.files?.[0]; e.target.value = ""; if (file) void changeMotion(file);
            }} />
            <button type="button" disabled={!!busy || writing} onClick={()=>input.current?.click()} className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-line bg-surface px-3 py-2 text-xs font-medium hover:border-(--plus-edge)">
              <Clapperboard size={15}/>{motion ? "Заменить анимацию" : "Загрузить GIF или видео"}
            </button>
            {motion && <button type="button" disabled={!!busy || writing} className="inline-flex cursor-pointer items-center gap-1 text-xs hover:text-danger" onClick={()=>void changeMotion(null)}><X size={14}/>Убрать</button>}
          </div>
          <p className="mt-2 text-xs leading-5 text-fg-soft">До 20 МБ · Первые 3 секунды без звука. {motion ? (user.roles.includes("teacher") ? "Анимация видна и в публичном профиле." : "Анимацию видят пользователи платформы.") : "Рамку и значок видно по всему сайту."}</p>
        </div>
      </div>
      {error && <p role="alert" className="mt-2 text-sm text-danger">{error}</p>}
      <span className="mt-3 flex items-center gap-1 text-xs text-(--plus-text)" role="status">
        {busy || (writing ? "Сохраняем…" : !error && <><Check size={15}/>Оформление активно</>)}
      </span>
    </section>
  );
}
