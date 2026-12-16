"use client";

import { python } from "@codemirror/lang-python";
import { oneDark } from "@codemirror/theme-one-dark";
import { useLayoutEffect, useRef } from "react";
import { Transaction } from "@codemirror/state";
import { codeChanges } from "@/lib/code-sync";
import CodeMirror, { ExternalChange, type ReactCodeMirrorRef } from "@uiw/react-codemirror";
import { CodeXml } from "lucide-react";

import { useDarkMode } from "@/lib/theme";

/** Редактор кода с подсветкой Python. readOnly — для просмотра чужих решений. */
export function CodeEditor({
  value,
  onChange,
  readOnly,
  minHeight = "200px",
  label = "Код",
  presentation,
  headerAction,
}: {
  value: string;
  onChange?: (v: string) => void;
  readOnly?: boolean;
  minHeight?: string;
  label?: string;
  presentation?: "dark-panel";
  headerAction?: React.ReactNode;
}) {
  const dark = useDarkMode();
  const editor = useRef<ReactCodeMirrorRef>(null);
  // Применяем удалённые правки по диапазонам, сохраняя выделение и локальную отмену.
  useLayoutEffect(() => {
    const view = editor.current?.view;
    if (!view || readOnly) return;
    const before = view.state.doc.toString();
    if (before !== value) view.dispatch({
      changes: codeChanges(before, value),
      annotations: [ExternalChange.of(true), Transaction.addToHistory.of(false), Transaction.remote.of(true)],
    });
  }, [value, readOnly]);
  const panel = presentation === "dark-panel";
  return (
    <div
      className={`overflow-hidden rounded-xl border text-sm ${panel ? "border-code-line bg-code-panel focus-within:ring-2 focus-within:ring-brand/35" : "border-line"}`}
      aria-label={label}
    >
      {panel && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-code-line px-3.5 py-2 font-mono text-xs font-medium text-code-label">
          <span className="inline-flex items-center gap-2">
            <CodeXml size={16} aria-hidden="true" />
            Python
          </span>
          {headerAction}
        </div>
      )}
      <CodeMirror
        ref={editor}
        value={value}
        onChange={onChange}
        readOnly={readOnly}
        editable={!readOnly}
        extensions={[python()]}
        theme={panel || dark ? oneDark : "light"}
        className={panel ? "[&_.cm-content]:py-3 [&_.cm-gutter]:min-w-9 [&_.cm-line]:px-3 [&_.cm-scroller]:leading-6" : undefined}
        minHeight={minHeight}
        basicSetup={{ foldGutter: false, highlightActiveLine: !readOnly, autocompletion: !readOnly }}
      />
    </div>
  );
}
