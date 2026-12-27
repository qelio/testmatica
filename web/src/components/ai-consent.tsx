"use client";

import { ChevronDown, ShieldCheck } from "lucide-react";
import { useEffect, useState } from "react";
import { identity } from "@/lib/api";
import { errorText, useLoad } from "@/lib/hooks";

export function AiConsentPanel({
  onConsent,
  required = false,
}: {
  onConsent?: (id: string | null) => void;
  required?: boolean;
}) {
  const { data, error, setData } = useLoad(identity.aiConsent);
  const [open, setOpen] = useState(false);
  const [signer, setSigner] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const active = !!data?.consent_id;
  useEffect(() => {
    onConsent?.(busy ? null : (data?.consent_id ?? null));
  }, [onConsent, data, busy]);

  async function change() {
    if (!data || busy) return;
    onConsent?.(null);
    setBusy(true);
    setMessage("");
    try {
      const updated = active
        ? await identity.revokeAi()
        : await identity.acceptAi(data.version, signer === "parent");
      onConsent?.(updated.consent_id);
      setData(updated);
      setSigner("");
      setOpen(false);
      if (active && typeof BroadcastChannel !== "undefined") {
        const channel = new BroadcastChannel("tm-ai-consent");
        channel.postMessage("revoked");
        channel.close();
      }
    } catch (e) {
      setMessage(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  // В профиле сохраняем возможность отзыва даже после завершения пилота.
  if (!onConsent && !active) return null;

  return (
    <section id="ai-consent" className="scroll-mt-24 space-y-2 border-t border-line pt-2 text-xs leading-4">
      <div className="flex flex-wrap items-center gap-1.5">
        <ShieldCheck size={15} className={active ? "text-ok" : "text-brand-text"} />
        <b>
          {active
            ? "Согласие на ИИ-прокторинг дано"
            : required
              ? "ИИ-прокторинг обязателен"
              : "ИИ-прокторинг по желанию"}
        </b>
        <button
          type="button"
          onClick={() => setOpen(!open)}
          aria-expanded={open}
          className="ml-auto inline-flex items-center gap-1 text-brand-text hover:underline"
        >
          {open ? "Свернуть" : "Условия"}
          <ChevronDown size={14} className={open ? "rotate-180" : ""} />
        </button>
      </div>
      {onConsent && (
        <p className="text-fg-soft">
          * По запросу педагога ИИ анализирует запись экрана и действия в заданиях. Оценку ставит педагог.
        </p>
      )}
      {error && (
        <p role="alert" className="text-danger">
          {error}
        </p>
      )}
      {!data && !error && <span>Проверяем согласие…</span>}
      {open && data && (
        <div className="space-y-2 rounded-lg bg-muted p-2.5">
          <p>
            Разрешаю ТестМатике по запросу педагога анализировать с помощью ИИ запись экрана, время работы над
            заданиями, переключения окон, объём вставок и изменения программы.
          </p>
          <p className="text-fg-soft">
            Отчёт видит только педагог, выдавший работу. Записи и снимки хранятся до 14 дней, отчёт и отзыв
            педагога — до 90 дней. Материалы не используются для обучения модели.
          </p>
          <p className="text-fg-soft">
            Согласие действует для новых работ до отзыва в личном кабинете или смены условий. Без согласия
            нельзя начать работу, если педагог сделал ИИ-прокторинг обязательным. Распознанные строки кода и
            формул входят в отчёт. В своей аналитике вы также увидите учебные наблюдения. Названия
            инструментов и способов хранятся вместе с работой до отзыва согласия.
          </p>
          {active && (
            <p>
              Редакция {data.version} · {data.by_representative ? "Законный представитель" : "Ученик"} ·{" "}
              {new Date(data.accepted_at!).toLocaleDateString("ru-RU")}
            </p>
          )}
        </div>
      )}
      {data && !active && (
        <>
          <p>
            {required ? "Для старта нужно согласие." : "Без согласия возможен обычный прокторинг."} Согласие
            действует и для следующих работ до отзыва в профиле.
          </p>
          <fieldset className="flex flex-wrap items-center gap-x-3 gap-y-1" disabled={busy}>
            <legend className="mb-1 font-medium">Кто даёт согласие?</legend>
            {[
              ["self", "Я, ученик"],
              ["parent", "Законный представитель"],
            ].map(([value, label]) => (
              <label key={value} className="flex items-center gap-1">
                <input
                  type="radio"
                  name="ai-signer"
                  className="accent-brand"
                  checked={signer === value}
                  onChange={() => setSigner(value)}
                />
                {label}
              </label>
            ))}
          </fieldset>
        </>
      )}
      {message && (
        <p role="alert" className="text-danger">
          {message}
        </p>
      )}
      {data && (!active || open) && (
        <button
          type="button"
          disabled={busy || (!active && !signer)}
          onClick={change}
          className="rounded-lg border border-line bg-surface px-2.5 py-1.5 font-medium text-brand-text hover:bg-muted disabled:opacity-50"
        >
          {busy ? "Сохраняем…" : active ? "Отозвать согласие" : "Согласен на ИИ-прокторинг"}
        </button>
      )}
    </section>
  );
}
