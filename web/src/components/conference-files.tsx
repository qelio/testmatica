"use client";

import { useRoomContext } from "@livekit/components-react";
import { Download, Paperclip } from "lucide-react";
import { useEffect, useRef, useState } from "react";

const topic = "lesson.files.v1";
const limit = 10 * 1024 * 1024;
const photos: Record<string, string> = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
};
const accept =
  ".jpg,.jpeg,.png,.webp,.pdf,.txt,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.odt,.ods,.odp,.csv";
type Attachment = { file: File; author: string; timestamp: number; id: string };

class InvalidFile extends Error {}

function validate(name: string, size?: number) {
  const ext = name.toLowerCase().match(/\.[a-z0-9]+$/)?.[0];
  if (
    !ext ||
    !accept.split(",").includes(ext) ||
    /[\/\\\u0000-\u001f\u202a-\u202e]/.test(name) ||
    name.length > 255
  )
    throw new InvalidFile("Выберите фото, PDF, текстовый или офисный документ");
  if (!size || size > limit)
    throw new InvalidFile("Нужен непустой файл до 10 МБ");
  return photos[ext.slice(1)] || "application/octet-stream";
}

// Как и сообщения, вложения доступны участникам текущего сеанса без публичных ссылок.
export function useConferenceFiles() {
  const room = useRoomContext();
  const [files, setFiles] = useState<Attachment[]>([]);
  const [error, setError] = useState("");
  const [progress, setProgress] = useState<number | null>(null);
  const picker = useRef<HTMLInputElement>(null);

  function append(item: Attachment) {
    setFiles((prev) => {
      const next = [...prev, item];
      let total = 0;
      for (let i = next.length - 1; i >= 0; i--) {
        total += next[i].file.size;
        if (total > 5 * limit || next.length - i > 100)
          return next.slice(i + 1);
      }
      return next;
    });
  }

  useEffect(() => {
    const controller = new AbortController();
    room.registerByteStreamHandler(topic, async (reader, sender) => {
      const { name, size, id } = reader.info;
      const author =
        room.remoteParticipants.get(sender.identity)?.name || "Участник";
      try {
        const type = validate(name, size);
        reader.signal = AbortSignal.any([
          controller.signal,
          AbortSignal.timeout(120000),
        ]);
        const parts: ArrayBuffer[] = [];
        let received = 0;
        for await (const chunk of reader) {
          received += chunk.length;
          if (received > size!) throw Error();
          parts.push(chunk.slice().buffer);
        }
        if (received !== size) throw Error();
        append({
          file: new File(parts, name, { type }),
          author,
          id,
          timestamp: Date.now(),
        });
      } catch {
        if (!controller.signal.aborted)
          setError(
            "Не удалось получить вложение. Попросите отправить ещё раз.",
          );
      }
    });
    return () => {
      controller.abort();
      room.unregisterByteStreamHandler(topic);
    };
  }, [room]);

  async function send(file: File) {
    setError("");
    try {
      const type = validate(file.name, file.size);
      if (!room.remoteParticipants.size)
        return setError("Дождитесь подключения других участников");
      setProgress(0);
      const { id } = await room.localParticipant.sendFile(file, {
        topic,
        mimeType: type,
        onProgress: (value) => setProgress(Math.round(value * 100)),
      });
      append({
        file: new File([file], file.name, { type }),
        author: "Вы",
        id,
        timestamp: Date.now(),
      });
    } catch (e) {
      setError(
        e instanceof InvalidFile ? e.message : "Не удалось отправить файл",
      );
    } finally {
      setProgress(null);
    }
  }

  return {
    files,
    error,
    setError,
    progress,
    attach: (
      <>
        <input
          type="file"
          ref={picker}
          hidden
          accept={accept}
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = "";
            if (file) void send(file);
          }}
        />
        <button
          type="button"
          className="grid size-9 shrink-0 place-items-center rounded-full hover:bg-muted"
          title="Фото или документ до 10 МБ"
          disabled={progress !== null}
          onClick={() => picker.current?.click()}
        >
          <Paperclip size={17} />
        </button>
      </>
    ),
  };
}

export function ConferenceFile({ item }: { item: Attachment }) {
  const link = useRef<HTMLAnchorElement>(null);
  const preview = useRef<HTMLImageElement>(null);
  useEffect(() => {
    const url = URL.createObjectURL(item.file);
    if (link.current) link.current.href = url;
    if (preview.current) preview.current.src = url;
    return () => URL.revokeObjectURL(url);
  }, [item.file]);
  return (
    <li className="min-w-0 text-sm">
      <div className="lk-meta-data flex items-center justify-between text-xs text-fg-soft">
        <span className="truncate">{item.author}</span>
        {new Date(item.timestamp).toLocaleTimeString("ru", {
          hour: "2-digit",
          minute: "2-digit",
        })}
      </div>
      <a
        ref={link}
        download={item.file.name}
        className="mt-[3px] block rounded-xl bg-muted px-3.5 py-2.5 text-fg hover:bg-brand/15"
      >
        {item.file.type.startsWith("image/") && (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            ref={preview}
            alt={item.file.name}
            className="mb-1 h-32 w-full rounded-lg object-contain"
          />
        )}
        <span className="flex items-center gap-2">
          <Download size={15} />
          <span className="min-w-0 flex-1 truncate">{item.file.name}</span>
          <span className="text-xs">{Math.ceil(item.file.size / 1024)} КБ</span>
        </span>
      </a>
    </li>
  );
}
