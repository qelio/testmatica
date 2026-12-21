import { PersonAvatar } from "./person-avatar";
import type { Conversation } from "@/lib/api";
import { fmtDate, fmtTime, sameDay } from "@/lib/dates";

// Строка списка чатов: общая для страницы сообщений и окна в шапке (там нельзя тянуть весь chat-thread).

export function shortTime(iso: string): string {
  const d = new Date(iso);
  return sameDay(d, new Date()) ? fmtTime(d) : fmtDate(d, { day: "numeric", month: "short" });
}

export function Avatar({ name, group, online, userId }: { userId?: string | null; name: string; group?: boolean; online?: boolean }) {
  // В названии класса сохраняем номер целиком и букву, год в скобках пропускаем.
  const grade = group && name.trim().match(/^(\d{1,2})\s*[-–]?\s*(\p{L})?(?=$|[\s(.-])/u);
  const initials = (grade
    ? grade[1] + (grade[2] ?? "")
    : (name.match(/[\p{L}\p{N}]+/gu) ?? []).slice(0, 2).map(word => word[0]).join("")
  ).toUpperCase();
  return (
    <span
      className={`relative grid h-10 w-10 shrink-0 place-items-center rounded-full text-sm font-semibold ${group ? "bg-school/20 text-school" : ""}`}
    >
      {group ? initials : <PersonAvatar userId={userId} name={name} size={40} />}
      {online && <span title="В сети" className="absolute bottom-[2.5%] left-[2.5%] size-3 rounded-full border-2 border-surface bg-ok" />}
    </span>
  );
}

/** Последнее сообщение одной строкой. */
export function conversationPreview(c: Conversation): string {
  if (!c.last_message) return "Нет сообщений";
  const author = c.kind === "group" ? `${c.last_message.author_name}: ` : "";
  const code = /^```([a-z0-9+#-]+)\r?\n/i.exec(c.last_message.text ?? "");
  if (code) return `${author}Блок кода · ${code[1]}`;
  return `${author}${c.last_message.text || `📎 ${c.last_message.attachments.map((a) => a.kind === "voice" ? "Голосовое сообщение" : a.kind === "photo" ? "Фото" : a.filename).join(", ")}`}`;
}
