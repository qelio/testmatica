"use client";

import { Ban, Check, Copy, Download, Eye, EyeOff, FileText, Trash2 } from "lucide-react";
import { useState } from "react";

import { Alert, Badge, Modal, Spinner } from "@/components/ui";
import { assessment, type DraftBatch, type DraftConfig, saveFile } from "@/lib/api";
import { fmtDateTime } from "@/lib/dates";
import { errorText, useLoad } from "@/lib/hooks";

const MODE_LABELS: Record<DraftBatch["print_mode"], string> = {
  single: "Односторонний",
  duplex: "Двусторонний (дуплекс)",
  split: "Лицо и оборот отдельно",
};

/** Модалка просмотра уже созданных черновиков, временных паролей, их отмены и удаления. */
export function DraftBatchesModal({
  assignmentId,
  onClose,
  onChanged,
  onApplySpec,
}: {
  assignmentId: string;
  onClose: () => void;
  onChanged?: () => void;
  onApplySpec?: (spec: DraftConfig, title: string) => void;
}) {
  const batches = useLoad(() => assessment.draftBatches(assignmentId), [assignmentId]);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [error, setError] = useState<string>();

  async function handleDownload(b: DraftBatch) {
    setBusyId(b.id);
    setError(undefined);
    try {
      const blob = await assessment.downloadDraftBatch(assignmentId, b.id);
      saveFile(blob, b.filename);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusyId(null);
    }
  }

  async function handleRevoke(b: DraftBatch) {
    if (
      !window.confirm(
        "Отменить действие временных паролей по этой работе? Ученики больше не смогут войти по ним (основной пароль продолжит работать).",
      )
    ) {
      return;
    }
    setBusyId(b.id);
    setError(undefined);
    try {
      await assessment.revokeDraftBatchPasswords(assignmentId, b.id);
      batches.reload();
      onChanged?.();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusyId(null);
    }
  }

  async function handleDelete(b: DraftBatch) {
    const warn = b.temp_passwords_active
      ? " Действующие временные пароли этого комплекта тоже будут отменены."
      : "";
    if (!window.confirm(`Удалить созданный комплект черновиков?${warn}`)) return;
    setBusyId(b.id);
    setError(undefined);
    try {
      await assessment.deleteDraftBatch(assignmentId, b.id);
      if (expandedId === b.id) setExpandedId(null);
      batches.reload();
      onChanged?.();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusyId(null);
    }
  }

  function copyText(key: string, text: string) {
    void navigator.clipboard.writeText(text);
    setCopiedKey(key);
    window.setTimeout(() => setCopiedKey((cur) => (cur === key ? null : cur)), 1500);
  }

  return (
    <Modal open onClose={onClose} title="Созданные черновики и пароли" wide>
      <div className="space-y-3">
        {error && <Alert>{error}</Alert>}
        {batches.error && <Alert>{batches.error}</Alert>}
        {!batches.data && !batches.error && <Spinner />}

        {batches.data && batches.data.length === 0 && (
          <div className="rounded-xl border border-line bg-bg px-4 py-8 text-center text-sm text-fg-soft">
            Для этой работы черновики ещё не создавались. Настройте макет и нажмите «Скачать».
          </div>
        )}

        {batches.data && batches.data.length > 0 && (
          <div className="max-h-[68vh] space-y-2.5 overflow-y-auto pr-1">
            {batches.data.map((b) => {
              const isExpanded = expandedId === b.id;
              const isBusy = busyId === b.id;
              const hasVariants = b.roster.some((r) => r.variant != null);
              return (
                <div key={b.id} className="rounded-xl border border-line bg-bg p-3.5">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-semibold text-fg">{b.title}</span>
                        {b.has_temp_passwords ? (
                          b.temp_passwords_active ? (
                            <Badge tone="brand">
                              Пароли активны до {b.temp_password_expires_at ? fmtDateTime(b.temp_password_expires_at) : "—"}
                            </Badge>
                          ) : b.temp_passwords_revoked_at ? (
                            <Badge tone="warn">Пароли отменены</Badge>
                          ) : (
                            <Badge>Срок паролей истёк</Badge>
                          )
                        ) : (
                          <Badge>Без временных паролей</Badge>
                        )}
                      </div>
                      <p className="text-xs text-fg-soft">
                        Создан {fmtDateTime(b.created_at)} · {MODE_LABELS[b.print_mode]} · учеников: {b.students_count}
                        {b.reserve_count > 0 ? ` (+${b.reserve_count} резерв.)` : ""}
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      {b.roster.length > 0 && (
                        <button
                          type="button"
                          onClick={() => setExpandedId(isExpanded ? null : b.id)}
                          className="inline-flex h-8 items-center gap-1 rounded-lg border border-line bg-surface px-2.5 text-xs font-medium text-fg transition-colors hover:bg-muted"
                        >
                          {isExpanded ? <EyeOff size={13} /> : <Eye size={13} />}
                          {isExpanded ? "Скрыть" : "Логины и пароли"}
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleDownload(b)}
                        className="inline-flex h-8 items-center gap-1 rounded-lg border border-line bg-surface px-2.5 text-xs font-medium text-fg transition-colors hover:bg-muted disabled:opacity-50"
                      >
                        <Download size={13} />
                        {b.filename.endsWith(".zip") ? "ZIP" : "PDF"}
                      </button>
                      {onApplySpec && (
                        <button
                          type="button"
                          onClick={() => {
                            onApplySpec(b.spec, b.title);
                            onClose();
                          }}
                          title="Загрузить этот макет в конструктор"
                          className="inline-flex h-8 items-center gap-1 rounded-lg border border-line bg-surface px-2.5 text-xs font-medium text-fg transition-colors hover:bg-muted"
                        >
                          <FileText size={13} />
                          Макет
                        </button>
                      )}
                      {b.temp_passwords_active && (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleRevoke(b)}
                          className="inline-flex h-8 items-center gap-1 rounded-lg border border-danger/30 bg-danger/10 px-2.5 text-xs font-medium text-danger transition-colors hover:bg-danger/15 disabled:opacity-50"
                        >
                          <Ban size={13} />
                          Отменить пароли
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleDelete(b)}
                        title="Удалить комплект черновиков"
                        aria-label="Удалить комплект черновиков"
                        className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-line bg-surface text-fg-soft transition-colors hover:border-danger/40 hover:text-danger disabled:opacity-50"
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  </div>

                  {isExpanded && (
                    <div className="mt-3 overflow-x-auto rounded-lg border border-line bg-surface">
                      <table className="w-full text-left text-xs">
                        <thead>
                          <tr className="border-b border-line bg-muted/50 text-[11px] text-fg-soft">
                            <th className="px-2.5 py-1.5 font-medium">№</th>
                            <th className="px-2.5 py-1.5 font-medium">Ученик</th>
                            {hasVariants && <th className="px-2.5 py-1.5 font-medium">Вар.</th>}
                            <th className="px-2.5 py-1.5 font-medium">Логин</th>
                            <th className="px-2.5 py-1.5 font-medium">Временный пароль</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-line">
                          {b.roster.map((row, idx) => (
                            <tr key={row.student_id || idx}>
                              <td className="px-2.5 py-1.5 text-fg-soft tabular-nums">{idx + 1}</td>
                              <td className="px-2.5 py-1.5 font-medium text-fg">{row.full_name}</td>
                              {hasVariants && (
                                <td className="px-2.5 py-1.5 text-fg-soft tabular-nums">{row.variant ?? "—"}</td>
                              )}
                              <td className="px-2.5 py-1.5 font-mono text-fg">
                                {row.login ? (
                                  <button
                                    type="button"
                                    onClick={() => copyText(`${b.id}-${idx}-l`, row.login)}
                                    className="inline-flex items-center gap-1 hover:text-brand-text"
                                    title="Скопировать логин"
                                  >
                                    <span>{row.login}</span>
                                    {copiedKey === `${b.id}-${idx}-l` ? (
                                      <Check size={11} className="text-ok" />
                                    ) : (
                                      <Copy size={11} className="opacity-45" />
                                    )}
                                  </button>
                                ) : (
                                  "—"
                                )}
                              </td>
                              <td className="px-2.5 py-1.5 font-mono text-fg">
                                {row.password ? (
                                  <button
                                    type="button"
                                    onClick={() => copyText(`${b.id}-${idx}-p`, row.password)}
                                    className="inline-flex items-center gap-1 font-semibold hover:text-brand-text"
                                    title="Скопировать пароль"
                                  >
                                    <span>{row.password}</span>
                                    {copiedKey === `${b.id}-${idx}-p` ? (
                                      <Check size={11} className="text-ok" />
                                    ) : (
                                      <Copy size={11} className="opacity-45" />
                                    )}
                                  </button>
                                ) : b.temp_passwords_revoked_at ? (
                                  <span className="font-sans text-[11px] text-fg-soft">отменён</span>
                                ) : (
                                  <span className="font-sans text-[11px] text-fg-soft">—</span>
                                )}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </Modal>
  );
}
