// Передаём только 30 квадратных кадров. Звук и исходный файл остаются на устройстве.
import { frameSize as size, frameCount as count, repairFrames } from "./avatar-frames";

function canvas(width: number, height: number) {
  const node = document.createElement("canvas");
  node.width = width;
  node.height = height;
  const ctx = node.getContext("2d");
  if (!ctx) throw Error("Браузер не поддерживает обработку кадров");
  return ctx;
}

export async function makeMotion(file: File) {
  if (file.size > 20 * 1024 * 1024) throw Error("Выберите файл до 20 МБ");
  const strip = canvas(size, size * count);
  const draw = (source: HTMLVideoElement | HTMLCanvasElement, w: number, h: number, i: number) => {
    const d = Math.min(w, h);
    strip.drawImage(source, (w - d) / 2, (h - d) / 2, d, d, 0, i * size, size, size);
  };
  if (file.type === "image/gif") {
    const { parseGIF, decompressFrame } = await import("gifuct-js");
    const gif = parseGIF(await file.arrayBuffer());
    const { width, height } = gif.lsd;
    const frames = gif.frames.filter(f => "image" in f);
    if (!frames.length || width * height > 4000000 || frames.length > 500) throw Error("Выберите GIF меньшего размера");
    const base = canvas(width, height);
    const patch = canvas(1, 1);
    let time = 0, i = 0;
    for (const frame of frames) {
      if (frame.image.descriptor.width * frame.image.descriptor.height > 4000000) throw Error("Слишком большой кадр");
      const f = decompressFrame(frame, gif.gct, true);
      const { left, top, width: w, height: h } = f.dims;
      const previous = f.disposalType === 3 ? base.getImageData(0, 0, width, height) : null;
      patch.canvas.width = w;
      patch.canvas.height = h;
      patch.putImageData(new ImageData(new Uint8ClampedArray(f.patch), w, h), 0, 0);
      base.drawImage(patch.canvas, left, top);
      time += Math.max(20, f.delay || 100);
      while (i < count && i * 100 < time) draw(base.canvas, width, height, i++);
      if (i === count) break;
      if (previous) base.putImageData(previous, 0, 0);
      if (f.disposalType === 2) base.clearRect(left, top, w, h);
    }
    const length = i;
    for (; i < count; i++) strip.drawImage(strip.canvas, 0, (i % length) * size, size, size, 0, i * size, size, size);
  } else {
    const video = document.createElement("video");
    video.muted = video.playsInline = true;
    const src = URL.createObjectURL(file);
    try {
      const wait = (event: "loadeddata" | "seeked") => new Promise<void>((resolve, reject) => {
        const fail = () => { clearTimeout(timeout); reject(Error("Не удалось прочитать видео. Попробуйте MP4 или WebM.")); };
        const timeout = setTimeout(fail, 8000);
        video.onerror = fail;
        video.addEventListener(event, () => { clearTimeout(timeout); resolve(); }, { once: true });
      });
      const ready = wait("loadeddata");
      video.src = src;
      await ready;
      if (!Number.isFinite(video.duration) || !video.duration) throw Error("Не удалось определить длину видео");
      for (let i = 0; i < count; i++) {
        const t = (i / 10) % video.duration;
        if (video.currentTime !== t) {
          const seek = wait("seeked");
          video.currentTime = t;
          await seek;
        }
        draw(video, video.videoWidth, video.videoHeight, i);
      }
    } finally { URL.revokeObjectURL(src); }
  }
  if (repairFrames(strip) === null) throw Error("Анимация не содержит видимых кадров");
  const blob = await new Promise<Blob | null>(resolve => strip.canvas.toBlob(resolve, "image/webp", .85));
  if (!blob || blob.size > 2097152) throw Error("Не удалось сжать анимацию. Выберите другой файл.");
  return new File([blob], blob.type === "image/webp" ? "motion.webp" : "motion.png", { type: blob.type });
}
