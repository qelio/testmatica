"use client";

import { useEffect, useRef, useState } from "react";
import { FileText, ImagePlus, Megaphone, Mic, Paperclip, Pause, Play, Smile, CodeXml, Send, Trash2, X } from "lucide-react";
import type { Upload } from "./files";
import { fmtSize } from "@/lib/api";

const icon = "grid size-11 shrink-0 place-items-center rounded-full text-fg-soft transition-colors hover:bg-muted hover:text-brand-text";
const emojis = [
  "😀 😄 😅 😂 🤣 😊 😉 😍 🥰 😎 🤓 🧐 🤔 🙃 😌 🥳",
  "😮 😳 😬 🥺 😢 😭 😡 😴 😇 🤗 🫡 😋 😁 😆 😐 🥲",
  "👍 👎 👏 🙌 🤝 🫶 ✌️ 👌 🙏 💪 👋 ☝️ 🤞 👀 💡 🎯",
  "❤️ 💚 💙 💜 🔥 ✨ ⭐ 🎉 ✅ ❌ 💯 🚀 📚 📝 🐍 💻",
].join(" ").split(" ");

export function ToolMenu({ emoji, onPick, onFiles, onAnnouncement, onCode, disabled }: {
  emoji?: boolean;
  onPick?: (value: string) => void;
  onFiles?: (files: File[], kind: "photo" | "file") => void;
  onCode?: () => void;
  onAnnouncement?: () => void;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const photo = useRef<HTMLInputElement>(null);
  const file = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", escape);
    };
  }, [open]);
  const label = emoji ? "Эмодзи" : "Прикрепить";
  return <div ref={root}>
    <button type="button" className={icon} aria-expanded={open} title={label} aria-label={label} onClick={() => setOpen(!open)}>
      {emoji ? <Smile size={21} /> : <Paperclip size={20} />}
    </button>
    {!emoji && (["photo", "file"] as const).map(kind => <input key={kind} hidden multiple type="file"
      ref={kind === "photo" ? photo : file} accept={kind === "photo" ? "image/png,image/jpeg,image/webp,image/gif" : undefined}
      onChange={event => {
        if (event.target.files?.length) onFiles?.(Array.from(event.target.files), kind);
        event.target.value = "";
      }} />)}
    {open && <div className={`absolute bottom-full z-20 mb-2 max-h-[45dvh] overflow-y-auto rounded-2xl border border-line bg-surface p-2 shadow-xl ${emoji ? "right-0 grid w-[min(20rem,100%)] grid-cols-8" : "left-0 w-56 text-sm [&_button]:flex [&_button]:w-full [&_button]:items-center [&_button]:gap-3 [&_button]:rounded-xl [&_button]:p-3 [&_button:hover]:bg-muted [&_button:disabled]:opacity-50"}`}>
      {emoji ? emojis.map((value, i) => <button key={i} type="button" className="rounded-lg py-1 text-xl hover:bg-muted"
        onMouseDown={e => e.preventDefault()} onClick={() => { onPick?.(value); setOpen(false); }}>{value}</button>) : <>
        <button type="button" disabled={disabled} onClick={() => { photo.current?.click(); setOpen(false); }}><ImagePlus className="text-brand-text" size={19} />Фото</button>
        <button type="button" disabled={disabled} onClick={() => { file.current?.click(); setOpen(false); }}><FileText className="text-sky" size={19} />Файл</button>
        {onCode && <button type="button" onClick={()=>{onCode();setOpen(false)}}><CodeXml size={19} className="text-brand-text"/>Блок кода</button>}
        {onAnnouncement && <button type="button" onClick={() => { onAnnouncement(); setOpen(false); }}><Megaphone className="text-grape" size={19} />Объявление</button>}
      </>}
    </div>}
  </div>;
}

function usePreview(file?: File) {
  const [url, setUrl] = useState("");
  useEffect(() => {
    if (!file) return;
    const src = URL.createObjectURL(file);
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setUrl(src);
    return () => URL.revokeObjectURL(src);
  }, [file]);
  return url;
}

export function DraftFile({ item, remove, toggle }: {item: Upload; remove: () => void; toggle: () => void}) {
  const photo = item.kind === "photo";
  const image = !!item.source?.type.match(/^image\/(png|jpeg|gif|webp)$/);
  const url = usePreview(image ? item.source : undefined);
  return <div className="flex min-w-0 items-center gap-2 rounded-2xl bg-muted p-2 text-sm">
    {/* eslint-disable-next-line @next/next/no-img-element -- локальное превью до отправки */}
    {photo && url ? <img alt={item.name} src={url} className="size-14 rounded-xl object-cover" /> : <FileText size={22} className="shrink-0 text-brand-text" />}
    <div className="min-w-0 flex-1">
      <div className="truncate">{item.name}</div>
      {item.error ? <p className="text-xs text-danger">{item.error}</p> : <span className="text-xs text-fg-soft">{item.status === "uploading" ? "Загрузка…" : fmtSize(item.size)}</span>}
      {image && <button type="button" className="ml-2 text-xs font-medium text-brand-text" onClick={toggle}>{photo ? "Как файл" : "Как фото"}</button>}
    </div>
    <button type="button" aria-label="Убрать вложение" className={icon} onClick={remove}><X size={17} /></button>
  </div>;
}

function clock(value: number) {
  return Math.floor(value / 60) + ":" + String(Math.floor(value % 60)).padStart(2, "0");
}

export function VoicePlayer({ src, refresh,size }: {size?:number;src: string; refresh?: () => Promise<string | null>}) {
  const audio = useRef<HTMLAudioElement>(null);
  const [peaks,setPeaks]=useState<number[]>([]);
  useEffect(()=>{
    const controller=new AbortController();
    async function decode(){
      const bytes=await (await fetch(src,{signal:controller.signal})).arrayBuffer();
      const ctx=new OfflineAudioContext(1,1,8000);
      const data=(await ctx.decodeAudioData(bytes)).getChannelData(0);
      const samples=Array.from({length:56},(_,i)=>{
        let peak=0;
        for(let j=Math.floor(data.length*i/56);j<data.length*(i+1)/56;j++)peak=Math.max(peak,Math.abs(data[j]));
        return peak;
      });
      const max=Math.max(...samples,0.001);
      if(!controller.signal.aborted)setPeaks(samples.map(v=>v/max));
    }
    void decode().catch(()=>{});
    return ()=>controller.abort();
  },[src]);
  const [playing, setPlaying] = useState(false);
  const [time, setTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [failed, setFailed] = useState(false);
  async function toggle() {
    const el = audio.current;
    if (!el) return;
    if (!el.paused) return el.pause();
    try {
      if (el.error && refresh) el.src = (await refresh()) || src;
      await el.play();
      setFailed(false);
    } catch { setFailed(true); }
  }
  return <div className="grid w-72 min-w-0 max-w-full grid-cols-[36px_minmax(0,1fr)] items-center gap-x-2.5">
    <audio ref={audio} src={src} preload="metadata" onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)}
      onTimeUpdate={e => setTime(e.currentTarget.currentTime)}
      onDurationChange={e => { if (Number.isFinite(e.currentTarget.duration)) setDuration(e.currentTarget.duration); }} />
    <button type="button" aria-label={playing ? "Пауза" : "Прослушать голосовое"} className="grid size-9 place-items-center rounded-full bg-brand text-on-brand" onClick={toggle}>
      {playing ? <Pause size={18} /> : <Play className="translate-x-px" size={18} fill="currentColor" />}
    </button>
      <div className="relative flex h-7 items-center gap-[2px] rounded focus-within:ring-2 focus-within:ring-brand">
        {(peaks.length?peaks:Array.from({length:56},()=>0.2)).map((peak,i)=>
          <span key={i} style={{height:Math.max(3,Math.round(26*Math.sqrt(peak)))}} className={`min-w-0 flex-1 rounded-full ${i/56 < time/(duration||1)?"bg-brand":"bg-fg-soft/45"}`}/>)}
      <input type="range" aria-label="Позиция записи" className="absolute inset-0 size-full cursor-pointer opacity-0" min={0}
        max={duration || time || 1} step={0.01} value={time} onChange={e => { if (audio.current) audio.current.currentTime = Number(e.target.value); }} />
      </div>
      <p className="col-start-2 text-[11px] leading-4 tabular-nums text-fg-soft">{failed ? "Ошибка воспроизведения" : duration || time ? clock(time || duration) : "Голосовое сообщение"}{size?" · "+fmtSize(size):""}</p>
  </div>;
}

export function VoiceDraft({ file, discard }: {file: File; discard: () => void}) {
  const url = usePreview(file);
  return <div className="flex min-w-0 flex-1 items-center gap-2">
    <button type="button" className={icon} aria-label="Удалить запись" onClick={discard}><Trash2 size={18} /></button>
    {url && <VoicePlayer src={url} size={file.size} />}
  </div>;
}

export function Recorder({ done, cancel, error }: {done: (file: File, send: boolean) => void; cancel: () => void; error: (msg: string) => void}) {
  const [elapsed, setElapsed] = useState<number>();
  const recorder = useRef<MediaRecorder | null>(null);
  const sendAfterStop = useRef(false);
  const bars = useRef<HTMLDivElement>(null);
  function finish(send: boolean) {
    if (recorder.current?.state !== "recording") return;
    sendAfterStop.current = send;
    recorder.current.stop();
  }
  const callbacks = useRef({done, error});
  useEffect(() => { callbacks.current = {done, error}; });
  useEffect(() => {
    let active = true;
    let stream: MediaStream | undefined;
    let timer: ReturnType<typeof setInterval> | undefined;
    let context: AudioContext | undefined;
    let sampling: ReturnType<typeof setInterval> | undefined;
    const stopTracks = () => {
      clearInterval(sampling);
      clearInterval(timer);
      stream?.getTracks().forEach(t => t.stop());
      if (context && context.state !== "closed") void context.close();
      context=undefined;
    };
    function meter(stream: MediaStream) {
      context = new AudioContext();
      const analyser = context.createAnalyser();
      analyser.fftSize = 2048;
      context.createMediaStreamSource(stream).connect(analyser);
      const samples = new Float32Array(analyser.fftSize);
      const heights: number[] = [];
      sampling = setInterval(()=>{
        if(!bars.current) return;
        analyser.getFloatTimeDomainData(samples);
        let energy = 0;
        for(const sample of samples) energy += sample * sample;
        const rms = Math.sqrt(energy / samples.length);
        heights.push(Math.min(1, Math.sqrt(rms * 5)));
        const elements = bars.current.children;
        // На телефоне оставляем достаточно места для каждого столбца.
        const count = Math.min(elements.length, Math.max(1, Math.floor(bars.current.clientWidth / 3)));
        if (heights.length > count) heights.splice(0, heights.length - count);
        for(let i=0;i<elements.length;i++){
          const bar=elements[i] as HTMLElement;
          bar.hidden = i >= count;
          if (bar.hidden) continue;
          const amplitude=heights[i];
          bar.style.transform = "scaleY("+Math.max(.1,amplitude??0)+")";
          bar.style.opacity = amplitude===undefined ? ".18" : "1";
        }
      },70);
    }
    const fail = () => {
      stopTracks();
      if (active) callbacks.current.error("Не удалось записать голосовое. Проверьте доступ к микрофону и поддержку записи в браузере.");
    };
    async function start() {
      try {
        stream = await navigator.mediaDevices.getUserMedia({audio: true});
        if (!active) return stopTracks();
        const mimeType = ["audio/webm;codecs=opus", "audio/mp4", "audio/ogg;codecs=opus"].find(t => MediaRecorder.isTypeSupported(t));
        if (!mimeType) return fail();
        const rec = new MediaRecorder(stream, {mimeType, audioBitsPerSecond: 64000});
        recorder.current = rec;
        const parts: Blob[] = [];
        rec.ondataavailable = e => { if (e.data.size) parts.push(e.data); };
        rec.onerror = fail;
        rec.onstop = () => {
          clearInterval(timer);
          stopTracks();
          if (!active) return;
          if (!parts.length) return fail();
          const ext = mimeType.includes("mp4") ? "m4a" : mimeType.includes("ogg") ? "ogg" : "weba";
          callbacks.current.done(new File(parts, "Голосовое." + ext, {type: mimeType}), sendAfterStop.current);
        };
        rec.start();
        try { meter(stream); } catch { /* При недоступном анализаторе запись продолжается. */ }
        const startTime = Date.now();
        setElapsed(0);
        timer = setInterval(() => {
          const seconds = Math.floor((Date.now() - startTime) / 1000);
          setElapsed(seconds);
          if (seconds >= 300 && rec.state === "recording") rec.stop();
        }, 500);
      } catch { fail(); }
    }
    const init = setTimeout(start, 0);
    return () => {
      clearTimeout(init);
      active = false;
      clearInterval(timer);
      if (recorder.current?.state === "recording") recorder.current.stop();
      stopTracks();
    };
  }, []);
  return <div className="flex min-w-0 flex-1 items-center gap-1.5">
    <button type="button" className={icon} onClick={cancel} aria-label="Отменить запись"><Trash2 size={17} /></button>
    <span className="size-2 shrink-0 animate-pulse rounded-full bg-danger" />
    <span className="text-xs font-medium tabular-nums" title="До 5 минут">{elapsed === undefined ? "Микрофон…" : clock(elapsed)}</span>
    <div ref={bars} aria-hidden className="mx-1 flex h-8 min-w-0 flex-1 items-center gap-px overflow-hidden sm:gap-0.5">
      {Array.from({length:64},(_,i)=><span key={i} style={{transform:"scaleY(.1)"}} className="h-7 min-w-0 flex-1 rounded-full bg-brand opacity-20 motion-safe:transition-[transform,opacity] motion-safe:duration-75"/>)}
    </div>
    <button type="button" aria-label="Прослушать перед отправкой" title="Прослушать перед отправкой" className={icon}
      disabled={elapsed===undefined} onClick={()=>finish(false)}><Pause size={18} fill="currentColor"/></button>
    <button type="button" aria-label="Отправить голосовое" title="Отправить голосовое" className="grid size-11 shrink-0 place-items-center rounded-full bg-brand text-on-brand hover:bg-brand-strong"
      disabled={elapsed===undefined} onClick={()=>finish(true)}><Send size={18}/></button>
  </div>;
}

export function RecordButton({ start }: {start: () => void}) {
  return <button type="button" onClick={start} title="Записать голосовое" aria-label="Записать голосовое"
    className="grid size-11 shrink-0 place-items-center rounded-full bg-brand text-on-brand hover:bg-brand-strong"><Mic size={20} /></button>;
}
