import { Check, CheckCheck } from "lucide-react";
import type { ChatMessage, ChatPresence, Participant } from "@/lib/api";
import { fmtDateTime } from "@/lib/dates";

export function Receipt({ message, members, expanded }: { expanded?: boolean; message: ChatMessage; members: Participant[] }) {
  const time = Date.parse(message.created_at);
  const recipients = members.filter(m => Date.parse(m.joined_at) <= time);
  const readers = recipients.filter(m => m.read_at && Date.parse(m.read_at) >= time);
  const delivered = recipients.some(m => m.delivered_at && Date.parse(m.delivered_at) >= time);
  const label = readers.length
    ? recipients.length > 1 ? `Прочитали ${readers.length} из ${recipients.length}` : "Прочитано"
    : delivered ? "Доставлено" : "Отправлено";
  const detail = readers.map(m => m.name).join("\n");
  return (
    <span className={readers.length ? "inline-flex items-center gap-1 text-brand-text" : "inline-flex items-center gap-1 text-fg-soft"}
      title={detail ? label + "\n" + detail : label}>
      {readers.length || delivered ? <CheckCheck size={15} /> : <Check size={14} />}
      <span className={expanded ? "" : "sr-only"}>{label}</span>
      {!expanded && recipients.length > 1 && readers.length > 0 && readers.length}
    </span>
  );
}

export function lastSeen(presence?: ChatPresence[string] | null) {
  if (!presence?.at) return "Личный диалог";
  if (presence.online) return "В сети";
  return `Последняя активность · ${fmtDateTime(presence.at)}`;
}
