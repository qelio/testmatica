import { ChangeSet, Text } from "@codemirror/state";
import diff from "fast-diff";

// Координаты CodeMirror и fast-diff — смещения UTF-16 в исходном документе.
export function codeChanges(base: string, next: string) {
  let offset = 0;
  const changes = [];
  for (const [kind, text] of diff(base, next)) {
    if (kind === diff.INSERT) changes.push({ from: offset, insert: text });
    if (kind === diff.DELETE) changes.push({ from: offset, to: offset + text.length });
    if (kind !== diff.INSERT) offset += text.length;
  }
  return ChangeSet.of(changes, base.length);
}

// Сервер уже подтвердил remote. Переносим только ещё не отправленные правки
// поверх этой версии. При вставке в одно место первой идёт подтверждённая.
export function rebaseCode(base: string, local: string, remote: string) {
  if (local === base || local === remote) return remote;
  if (remote === base) return local;
  const edits = codeChanges(base, local).map(codeChanges(base, remote));
  return edits.apply(Text.of(remote.split("\n"))).toString();
}
