"use client";

import { Check, Clapperboard, Sparkles, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { plus, uploadFile, type PlusFrame, type PlusStyle, type UserInfo } from "@/lib/api";
import { errorText } from "@/lib/hooks";
import { PersonAvatar, updateStyle } from "./person-avatar";

const frames = [
  ["aurora", "Сияние"], ["fire", "Огонь"], ["bolt", "Молния"], ["neon", "Неон"],
  ["space", "Космос"], ["ice", "Лёд"], ["pixel", "Пиксели"],
] as const;

export function PlusStudio({ user, saved }: { user: UserInfo; saved: PlusStyle }) {
  const [choice, choose] = useState<PlusFrame>();
  const [clip, setClip] = useState<{ file: File; url: string } | null>();
  const [busy, setBusy] = useState("");
  const [feedback, setFeedback] = useState("");
  const [error, setError] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const frame = choice ?? saved.frame;
  const motion = clip === undefined ? saved.motion : clip?.url ?? null;
  const preview = { frame, motion };
  const changed = frame !== saved.frame || clip !== undefined;
  useEffect(() => () => { if (clip) URL.revokeObjectURL(clip.url); }, [clip]);

  async function pick(file: File) {
    setBusy("Готовим кадры…"); setError(""); setFeedback("");
    try {
      const { makeMotion } = await import("@/lib/avatar-motion");
      const strip = await makeMotion(file);
      setClip({ file: strip, url: URL.createObjectURL(strip) });
    } catch (e) { setError(errorText(e)); }
    finally { setBusy(""); }
  }
  async function save() {
    setBusy("Сохраняем…"); setError("");
    try {
      const id = clip ? (await uploadFile(clip.file, "avatar_motion")).id : clip;
      await plus.save(frame, id);
      const value = (await plus.styles([user.id]))[user.id];
      updateStyle(user.id, value ?? null);
      choose(undefined); setClip(undefined); setFeedback("Сохранено");
    } catch (e) { setError(errorText(e)); }
    finally { setBusy(""); }
  }
  return (
    <section id="personalization" className="plus-studio scroll-mt-20 p-4 sm:p-5">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-semibold">Персонализация</h2>
        <span className="plus-label inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs"><Sparkles size={14} />ТестМатика Plus</span>
      </div>
      <div className="grid gap-4 sm:grid-cols-[180px_minmax(0,1fr)]">
        <div className="overflow-hidden rounded-xl border border-line bg-surface">
          <div className="plus-stage relative flex h-32 items-center justify-center sm:h-40">
            <svg viewBox="0 0 240 160" preserveAspectRatio="none" className="absolute inset-0 size-full" aria-hidden>

              <path fill="var(--plus-violet)" d="M0 87L45 108 70 95 161 128 191 100 240 74V160H0Z"/>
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
              aria-pressed={frame === key} onClick={() => { choose(key); setFeedback(""); setError(""); }}>
              <PersonAvatar name={user.full_name} url={user.avatar_url} size={40} preview={{ frame:key, motion }} />
              {label}
            </button>)}
          </div>
          <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-line pt-3">
            <input ref={input} hidden type="file" accept="image/gif,video/mp4,video/webm,video/quicktime" onChange={e=>{
              const file = e.target.files?.[0]; e.target.value = ""; if (file) void pick(file);
            }} />
            <button type="button" disabled={!!busy} onClick={()=>input.current?.click()} className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-line bg-surface px-3 py-2 text-xs font-medium hover:border-(--plus-edge)">
              <Clapperboard size={15}/>{motion ? "Заменить анимацию" : "Загрузить GIF или видео"}
            </button>
            {motion && <button type="button" disabled={!!busy} className="inline-flex cursor-pointer items-center gap-1 text-xs hover:text-danger" onClick={()=>{setClip(saved.motion ? null : undefined);setFeedback("");}}><X size={14}/>Убрать</button>}
          </div>
          <p className="mt-2 text-xs leading-5 text-fg-soft">До 20 МБ · Первые 3 секунды без звука. {motion ? (user.roles.includes("teacher") ? "Анимация видна и в публичном профиле." : "Анимацию видят пользователи платформы.") : "Рамку и значок видно по всему сайту."}</p>
        </div>
      </div>
      {error && <p role="alert" className="mt-2 text-sm text-danger">{error}</p>}
      <div className="mt-3 flex flex-wrap items-center gap-3 text-xs">
        <span className="mr-auto flex items-center gap-1 text-(--plus-text)" role="status">
          {busy || (changed ? "Предпросмотр" : <><Check size={15}/>{feedback || "Оформление активно"}</>)}
        </span>
        {changed && <button disabled={!!busy} className="cursor-pointer hover:underline" onClick={()=>{choose(undefined);setClip(undefined);setError("");setFeedback("");}}>Отменить</button>}
        <button disabled={!changed || !!busy} className="plus-action" onClick={save}>Сохранить</button>
      </div>
    </section>
  );
}
