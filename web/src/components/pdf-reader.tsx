"use client";

import { ChevronLeft, ChevronRight, Download, Expand, Maximize, Minimize, Minus, Plus, Shrink, X, Scan } from "lucide-react";
import type { PDFDocumentProxy, RenderTask } from "pdfjs-dist";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { apiFile, type Material } from "@/lib/api";
import { iconButton } from "./module-menu";

export function downloadUrl(url: string) {
  return url.startsWith("/api/media/") ? url + "&download=true" : url;
}

function Control({title, onClick, disabled, children}: {title: string; onClick: () => void; disabled?: boolean; children: ReactNode}) {
  return <button type="button" className={iconButton} title={title} aria-label={title} onClick={onClick} disabled={disabled}>{children}</button>;
}

export function PdfReader({material, onClose}: {material: Material; onClose: () => void}) {
  const url = material.file?.url;
  const dialog = useRef<HTMLDialogElement>(null);
  const viewport = useRef<HTMLDivElement>(null);
  const paper = useRef<HTMLDivElement>(null);
  const start = useRef<[number,number] | null>(null);
  const [pdf, setPdf] = useState<PDFDocumentProxy>();
  const [page, setPage] = useState(1);
  const [zoom, setZoom] = useState(1);
  const [expanded, setExpanded] = useState(false);
  const [full, setFull] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [rendered, setRendered] = useState(0);
  const total = pdf?.numPages ?? 0;
  function go(n: number) {
    if (Number.isInteger(n) && total) setPage(Math.max(1, Math.min(n, total)));
  }
  useEffect(() => {
    const node = dialog.current!;
    if (!node.open) node.showModal();
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const sync = () => setFull(document.fullscreenElement === node.firstElementChild);
    document.addEventListener("fullscreenchange", sync);
    return () => {
      document.removeEventListener("fullscreenchange", sync);
      document.body.style.overflow = previous;

    };
  }, []);
  async function fullscreen() {
    setNotice("");
    try {
      if (full) await document.exitFullscreen();
      else await dialog.current!.firstElementChild!.requestFullscreen();
    } catch {
      setExpanded(true);
      setNotice("Браузер не разрешил полный экран. Презентация открыта во всю вкладку.");
    }
  }

  useEffect(() => {
    if (!url) return;
    let cancelled = false;
    let loading: import("pdfjs-dist").PDFDocumentLoadingTask | undefined;
    async function load(path: string) {
      // Используем только движок PDF. Управление и отрисовка текущего листа — здесь.
      const engine = await import("pdfjs-dist");
      engine.GlobalWorkerOptions.workerSrc = new URL("pdfjs-dist/build/pdf.worker.min.mjs", import.meta.url).toString();
      if (cancelled) return;
      const blob = await apiFile(path, {method: "GET"});
      const data = await blob.arrayBuffer();
      if (cancelled) return;
      loading = engine.getDocument({data});
      const doc = await loading.promise;
      if (!cancelled) setPdf(doc);
    }
    load(url).catch(() => { if (!cancelled) setError("Не удалось открыть PDF. Скачайте файл или обновите страницу."); });
    return () => {cancelled = true; void loading?.destroy();};
  }, [url]);

  useEffect(() => {
    if (!pdf) return;
    const container = viewport.current!;
    const host = paper.current!;
    let generation = 0;
    let task: RenderTask | undefined;
    async function draw() {
      const id = ++generation;
      task?.cancel();
      const sheet = await pdf!.getPage(page);
      if (id !== generation) return;
      const base = sheet.getViewport({scale:1});
      const fit = Math.min((container.clientWidth - 32) / base.width, (container.clientHeight - 32) / base.height);
      if (fit <= 0) return;
      const view = sheet.getViewport({scale:fit * zoom});
      // Ограничиваем расход памяти на Retina и при сильном увеличении.
      const ratio = Math.min(devicePixelRatio || 1, 2, Math.sqrt(12000000 / (view.width * view.height)), 8192 / Math.max(view.width, view.height));
      const canvas = document.createElement("canvas");
      canvas.width = Math.ceil(view.width * ratio);
      canvas.height = Math.ceil(view.height * ratio);
      canvas.style.width = view.width + "px";
      canvas.style.height = view.height + "px";
      canvas.style.maxWidth = "none";
      canvas.setAttribute("aria-label", "Страница " + page);
      task = sheet.render({canvas, viewport:view, transform:[ratio,0,0,ratio,0,0]});
      await task.promise;
      if (id !== generation) return;
      host.replaceChildren(canvas);
      container.scrollTo({top:0,left:Math.max(0,(container.scrollWidth - container.clientWidth)/2)});
      setRendered(page);
      setError("");
    }
    const observer = new ResizeObserver(() => {
      void draw().catch(e => {
        if (e.name !== "RenderingCancelledException" && container.isConnected) setError("Не удалось показать страницу.");
      });
    });
    observer.observe(container);
    return () => {generation++; observer.disconnect(); task?.cancel();};
  }, [pdf, page, zoom]);

  return <dialog ref={dialog} onClose={e => e.stopPropagation()} aria-label={material.title} onCancel={e => {e.preventDefault(); onClose();}}
    className={`m-auto border-0 bg-surface p-0 text-fg shadow-xl backdrop:bg-black/60 ${expanded ? "h-dvh max-h-none w-screen max-w-none" : "h-[86dvh] w-[94vw] max-w-6xl rounded-xl"}`}
    onKeyDown={e => {
      if (e.target instanceof HTMLInputElement) return;
      if (["ArrowRight","PageDown","ArrowLeft","PageUp","Home","End"].includes(e.key)) {
        e.preventDefault();
        go(e.key === "Home" ? 1 : e.key === "End" ? total : page + (["ArrowRight","PageDown"].includes(e.key) ? 1 : -1));
      }
    }}>
    <div className="flex h-full w-full flex-col bg-surface">
      <header className="flex flex-wrap items-center gap-1 border-b border-line px-2 py-1.5 text-xs">
        <h2 className="min-w-20 flex-1 truncate px-1 text-[13px] font-semibold" title={material.title}>{material.title}</h2>
        <div className="flex items-center gap-0.5 tabular-nums">
          <Control title="Предыдущая страница" onClick={() => go(page-1)} disabled={page<=1}><ChevronLeft size={16}/></Control>
          <input key={page} className="h-7 w-12 rounded-md border border-line bg-muted text-center" inputMode="numeric"
            aria-label="Номер страницы" defaultValue={page} disabled={!total}
            onFocus={e => e.currentTarget.select()} onKeyDown={e => {if (e.key==="Enter") e.currentTarget.blur();}}
            onBlur={e => {go(Number(e.target.value)); e.target.value=String(page);}}/>
          <span aria-live="polite" className="px-1 text-fg-soft">из {total || "…"}</span>
          <Control title="Следующая страница" onClick={() => go(page+1)} disabled={page>=total}><ChevronRight size={16}/></Control>
        </div>
        <div className="flex items-center border-x border-line px-1">
          <Control title="Уменьшить" onClick={() => setZoom(zoom-.25)} disabled={zoom<=.5}><Minus size={15}/></Control>
          <span className="w-10 text-center tabular-nums">{zoom*100}%</span>
          <Control title="Увеличить" onClick={() => setZoom(zoom+.25)} disabled={zoom>=4}><Plus size={15}/></Control>
          <Control title="Вписать страницу" onClick={() => setZoom(1)}><Scan size={15}/></Control>
        </div>
        {!full && <Control title={expanded ? "Вернуть окно" : "Во всю вкладку"} onClick={() => setExpanded(!expanded)}>{expanded ? <Shrink size={15}/> : <Expand size={15}/>}</Control>}
        <Control title={full ? "Выйти из полного экрана" : "Во весь экран"} onClick={fullscreen}>{full ? <Minimize size={15}/> : <Maximize size={15}/>}</Control>
        {url && <a className={iconButton} href={downloadUrl(url)} download={material.file?.filename} title="Скачать" aria-label="Скачать"><Download size={15}/></a>}
        <Control title="Закрыть презентацию" onClick={onClose}><X size={17}/></Control>
      </header>
      {notice && <p role="status" className="px-3 py-1 text-xs">{notice}</p>}
      <div ref={viewport} className="flex min-h-0 flex-1 overflow-auto overscroll-contain bg-muted p-3"
        onTouchStart={e => {start.current = e.touches.length===1 && zoom<=1 ? [e.touches[0].clientX,e.touches[0].clientY] : null;}}
        onTouchEnd={e => {
          if (!start.current) return;
          const dx=e.changedTouches[0].clientX-start.current[0], dy=e.changedTouches[0].clientY-start.current[1];
          if (Math.abs(dx)>50 && Math.abs(dx)>Math.abs(dy)*1.5) go(page+(dx<0?1:-1));
          start.current=null;
        }}>
        {(error || rendered!==page) && <p role="status" className="m-auto text-sm text-fg-soft">{error || "Загрузка страницы…"}</p>}
        <div ref={paper} hidden={!!error || rendered!==page} className="m-auto shrink-0 shadow-md"/>
      </div>
    </div>
  </dialog>;
}
