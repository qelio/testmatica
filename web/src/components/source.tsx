"use client";

import hljs from "highlight.js/lib/core";
import python from "highlight.js/lib/languages/python";
import javascript from "highlight.js/lib/languages/javascript";
import typescript from "highlight.js/lib/languages/typescript";
import java from "highlight.js/lib/languages/java";
import cpp from "highlight.js/lib/languages/cpp";
import csharp from "highlight.js/lib/languages/csharp";
import c from "highlight.js/lib/languages/c";
import sql from "highlight.js/lib/languages/sql";
import go from "highlight.js/lib/languages/go";
import xml from "highlight.js/lib/languages/xml";
import css from "highlight.js/lib/languages/css";
import php from "highlight.js/lib/languages/php";
import { useMemo } from "react";

const languages = {
  Python: python,
  JavaScript: javascript,
  TypeScript: typescript,
  Java: java,
  "C++": cpp,
  "C#": csharp,
  C: c,
  SQL: sql,
  Go: go,
  HTML: xml,
  CSS: css,
  PHP: php,
};
for (const [name, language] of Object.entries(languages)) hljs.registerLanguage(name.toLowerCase(), language);

export const codeLanguages = Object.keys(languages);
export function codeLanguage(value: string) {
  const aliases: Record<string,string> = { py:"Python", js:"JavaScript", ts:"TypeScript", cpp:"C++", csharp:"C#", xml:"HTML" };
  const key = value.toLowerCase();
  return codeLanguages.find(lang=>lang.toLowerCase()===key) ?? (Object.hasOwn(aliases,key) ? aliases[key] : undefined);
}

export function Source({ text, language }: { text: string; language: string }) {
  const html = useMemo(
    () =>
      hljs.highlight(text, {
        language: Object.hasOwn(languages, language) ? language.toLowerCase() : "python",
        ignoreIllegals: true,
      }).value,
    [text, language],
  );
  return (
    <div className="tm-source h-full overflow-auto rounded-lg border border-code-line bg-code-panel text-code-label">
      <div className="sticky left-0 border-b border-code-line px-3 py-1 font-mono text-[0.8em] font-medium text-code-label">{language}</div>
      <pre className="w-max min-w-full p-3 font-mono leading-[1.45] whitespace-pre" dangerouslySetInnerHTML={{ __html: html }} />
    </div>
  );
}
