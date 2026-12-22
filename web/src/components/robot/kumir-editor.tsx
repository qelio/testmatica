"use client";

import { StreamLanguage } from "@codemirror/language";
import { oneDark } from "@codemirror/theme-one-dark";
import CodeMirror, { Decoration, EditorView, GutterMarker, gutterLineClass, RangeSet } from "@uiw/react-codemirror";
import { useMemo } from "react";

import { DEFAULT_KUMIR_STARTER, ROBOT_COMMANDS } from "@/lib/kumir";

const keywords = new Set("использовать алг нач кон нц кц пока раз если то иначе все".split(" "));
const sensors = new Set("справа слева сверху снизу свободно стена клетка закрашена чистая".split(" "));
const operators = new Set(["и", "или", "не"]);

const kumir = StreamLanguage.define({
  name: "kumir",
  languageData: { commentTokens: { line: "|" } },
  token(stream) {
    if (stream.eatSpace()) return null;
    if (stream.eat("|")) {
      stream.skipToEnd();
      return "comment";
    }
    // Читаем слово целиком, чтобы не подсвечивать «кон» внутри «контур».
    if (stream.match(/^[\p{L}\p{N}_]+/u)) {
      const word = stream.current().toLowerCase();
      if (keywords.has(word)) return "keyword";
      if (ROBOT_COMMANDS.includes(word)) return "variableName.function";
      if (sensors.has(word)) return "string.special";
      if (operators.has(word)) return "operatorKeyword";
      if (word === "робот") return "typeName";
      if (/^\d+$/.test(word)) return "number";
      return null;
    }
    return stream.next() === ";" ? "separator" : null;
  },
});

class StepMarker extends GutterMarker {
  constructor(readonly elementClass: string) { super(); }
}

const setup = { foldGutter: false, autocompletion: false };
const label = EditorView.contentAttributes.of({ "aria-label": "Код программы КуМир", spellcheck: "false" });

export function KumirEditor({ code, line, failed, onChange }: {
  code: string;
  line: number;
  failed: boolean;
  onChange: (value: string) => void;
}) {
  const extensions = useMemo(() => {
    const base = [kumir, label];
    if (!line) return base;
    const cls = failed ? "tm-kumir-error" : "tm-kumir-step";
    const marker = new StepMarker(cls);
    const highlight = Decoration.line({ class: cls });
    return [
      ...base,
      EditorView.decorations.compute(["doc"], ({ doc }) =>
        line <= doc.lines ? Decoration.set([highlight.range(doc.line(line).from)]) : Decoration.none),
      gutterLineClass.compute(["doc"], ({ doc }) =>
        line <= doc.lines ? RangeSet.of([marker.range(doc.line(line).from)]) : RangeSet.empty),
    ];
  }, [line, failed]);

  return (
    <CodeMirror
      className="tm-kumir"
      theme={oneDark}
      extensions={extensions}
      basicSetup={setup}
      value={code}
      onChange={onChange}
      placeholder={DEFAULT_KUMIR_STARTER}
      minHeight="264px"
    />
  );
}
