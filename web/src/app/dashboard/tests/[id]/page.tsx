"use client";

import { ChevronDown, FileDown } from "lucide-react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";

import { TestEditor } from "@/components/test-editor";
import { TestShares } from "@/components/test-shares";
import { TestView } from "@/components/test-view";
import { Alert, Spinner } from "@/components/ui";
import { assessment, saveFile } from "@/lib/api";
import { errorText, useLoad } from "@/lib/hooks";

export default function TestPage() {
  const { id } = useParams<{ id: string }>();
  const test = useLoad(() => assessment.test(id), [id]);
  const [menuOpen, setMenuOpen] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState<string>();
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!menuOpen) return;
    const onDocClick = (e: MouseEvent) => {
      if (!menuRef.current?.contains(e.target as Node)) setMenuOpen(false);
    };
    document.addEventListener("mousedown", onDocClick);
    return () => document.removeEventListener("mousedown", onDocClick);
  }, [menuOpen]);

  async function downloadPdf(withAnswers: boolean) {
    setMenuOpen(false);
    setExporting(true);
    setExportError(undefined);
    try {
      const blob = await assessment.exportTestPdf(id, withAnswers);
      saveFile(blob, withAnswers ? "test-otvety.pdf" : "test-zadaniya.pdf");
    } catch (e) {
      setExportError(errorText(e));
    } finally {
      setExporting(false);
    }
  }

  return (
    <div className="mx-auto max-w-4xl space-y-5">
      <Link href="/dashboard/tests" className="text-sm text-fg-soft hover:text-fg">
        ← Тесты
      </Link>
      {test.error && <Alert>{test.error}</Alert>}
      {exportError && <Alert>{exportError}</Alert>}
      {!test.data ? (
        !test.error && <Spinner />
      ) : (
        <>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h1 className="text-2xl font-semibold tracking-tight">{test.data.title}</h1>
            <div ref={menuRef} className="relative">
              <button
                type="button"
                disabled={exporting}
                onClick={() => setMenuOpen((v) => !v)}
                className="inline-flex h-10 items-center gap-2 rounded-xl border border-line bg-surface px-3.5 text-sm font-medium text-fg transition-colors hover:bg-muted disabled:opacity-50"
              >
                <FileDown size={15} />
                {exporting ? "Формируем…" : "Экспорт PDF"}
                <ChevronDown size={14} className="opacity-70" />
              </button>
              {menuOpen && (
                <div className="absolute right-0 z-30 mt-1.5 w-64 rounded-xl border border-line bg-surface p-1.5 shadow-lg">
                  <button
                    type="button"
                    onClick={() => void downloadPdf(false)}
                    className="flex w-full flex-col rounded-lg px-3 py-2 text-left text-sm transition-colors hover:bg-muted"
                  >
                    <span className="font-medium text-fg">Задания (для учеников)</span>
                    <span className="text-xs text-fg-soft">Условия и варианты без ответов</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void downloadPdf(true)}
                    className="flex w-full flex-col rounded-lg px-3 py-2 text-left text-sm transition-colors hover:bg-muted"
                  >
                    <span className="font-medium text-fg">С ответами (для учителя)</span>
                    <span className="text-xs text-fg-soft">Задания, верные ответы и разбор</span>
                  </button>
                </div>
              )}
            </div>
          </div>
          {!test.data.can_edit ? (
            <>
              <TestView test={test.data} />
              {test.data.can_share && <TestShares test={test.data} />}
            </>
          ) : (
            <>
              {test.data.assignments_count > 0 && (
                <p className="text-sm text-fg-soft">
                  Тест уже назначали ({test.data.assignments_count}). Изменения не затронут уже назначенные — только новые.
                </p>
              )}
              <TestEditor key={test.data.id} test={test.data} />
              {test.data.can_share && <TestShares test={test.data} />}
            </>
          )}
        </>
      )}
    </div>
  );
}
