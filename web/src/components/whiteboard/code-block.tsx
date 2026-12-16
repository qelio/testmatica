"use client";

import { useState } from "react";
import type { BoardItem } from "@/lib/api";
import { Button, Modal } from "@/components/ui";
import { Source, codeLanguages } from "../source";

export function CodeBlockEditor({
  item,
  close,
  save,
}: {
  item: BoardItem;
  close: () => void;
  save: (item: BoardItem) => void;
}) {
  const [language, setLanguage] = useState<string>(item.data.language);
  const [text, setText] = useState<string>(item.data.text);
  const [preview, setPreview] = useState(false);
  return (
    <Modal open title="Блок кода" onClose={close}>
      <div className="mb-3 flex items-center justify-between">
        <select
          aria-label="Язык программирования"
          className="rounded-xl border border-line bg-surface px-3 py-2"
          value={language}
          onChange={(e) => setLanguage(e.target.value)}
        >
          {codeLanguages.map((name) => (
            <option key={name}>{name}</option>
          ))}
        </select>
        <button className="text-sm text-brand-text" onClick={() => setPreview(!preview)}>
          {preview ? "Редактировать" : "Предпросмотр"}
        </button>
      </div>
      {preview ? (
        <div className="h-60">
          <Source text={text} language={language} />
        </div>
      ) : (
        <textarea
          autoFocus
          aria-label="Исходный код"
          placeholder="Вставьте исходный код"
          wrap="off"
          spellCheck={false}
          maxLength={20000}
          className="h-60 w-full resize-y rounded-xl border border-code-line bg-code-panel text-code-label p-3 font-mono text-sm"
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Tab" && !e.shiftKey) {
              e.preventDefault();
              e.currentTarget.setRangeText("    ", e.currentTarget.selectionStart, e.currentTarget.selectionEnd, "end");
              setText(e.currentTarget.value);
            }
          }}
        />
      )}
      <div className="mt-3 flex justify-end">
        <Button
          disabled={!text.trim()}
          onClick={() => {
            const lines = text.split("\n");
            const size = item.data.size;
            const w = Math.max(
              320,
              Math.max(...lines.map((line) => line.replaceAll("\t", "        ").length)) * size * 0.62 + 42,
            );
            save({
              ...item,
              data: { ...item.data, language, text, w, h: lines.length * size * 1.45 + size * 1.5 + 42 },
            });
          }}
        >
          Сохранить на доске
        </Button>
      </div>
    </Modal>
  );
}
