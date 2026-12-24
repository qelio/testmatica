"use client";

import { ChevronDown, ShieldCheck } from "lucide-react";
import { useEffect, useState } from "react";
import { identity } from "@/lib/api";
import { errorText, useLoad } from "@/lib/hooks";

export type AiMode = "off" | "optional" | "required";

export function AiModeSelect({ mode, onChange, moduleLesson = false }: {
  mode: AiMode; onChange: (mode: AiMode) => void; moduleLesson?: boolean;
}) {
  return (
    <label className="block space-y-1 text-[13px]">
      <span className="flex flex-wrap items-center justify-between gap-2">
        {moduleLesson ? "Запись экрана и ИИ-прокторинг" : "ИИ-прокторинг"}
        <select value={mode} onChange={e => onChange(e.target.value as AiMode)}
          className="rounded-lg border border-line bg-surface px-2 py-1 text-fg">
          <option value="off">Выключен</option>
          <option value="optional">По желанию</option>
          <option value="required">Обязателен</option>
        </select>
      </span>
      {mode !== "off" && <span className="block text-xs leading-4 text-fg-soft">
        {mode === "required" ? "Без согласия на ИИ-прокторинг ученик не сможет начать работу."
          : "Без согласия на ИИ ученик сможет пройти работу с обычным прокторингом."}
        {" "}Только ЕГЭ по информатике. Пока сохраняется ход решения, анализ ещё недоступен.
      </span>}
    </label>
  );
}

export function AiConsentPanel({ onConsent, required = false }: {
  onConsent?: (id: string | null) => void; required?: boolean;
}) {
  const { data, error, setData } = useLoad(identity.aiConsent);
  const [open, setOpen] = useState(false);
  const [signer, setSigner] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const active = !!data?.consent_id;
  useEffect(() => { onConsent?.(busy ? null : data?.consent_id ?? null); }, [onConsent, data, busy]);

  async function change() {
    if (!data || busy) return;
    onConsent?.(null);
    setBusy(true);
    setMessage("");
    try {
      const updated = active ? await identity.revokeAi() : await identity.acceptAi(data.version, signer === "parent");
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
    <section id="ai-consent" className="scroll-mt-24 rounded-xl border border-line bg-surface text-[13px] leading-5">
      <button type="button" onClick={() => setOpen(!open)} aria-expanded={open}
        className="flex w-full cursor-pointer items-center gap-2.5 px-3 py-2.5 text-left">
        <ShieldCheck size={17} className={active ? "text-ok" : "text-fg-soft"} />
        <span className="flex-1">
          <span className="flex flex-wrap items-baseline gap-x-2">
            <span className="font-medium">ИИ-прокторинг{required && " обязателен"}</span>
            <span className="whitespace-nowrap text-xs text-fg-soft">{error ? "Недоступен" : !data ? "Загрузка…" : active ? "Согласие дано" : "Без согласия"}</span>
          </span>
          {onConsent && <span className="block text-xs leading-4 text-fg-soft">
            {error ? "Не удалось проверить согласие. Откройте окно заново." : !data ? "Проверяем согласие…" :
              active ? "Сохраним ход решения для последующего анализа экрана. Оценку выставляет педагог."
              : required ? "Чтобы начать, откройте условия и дайте согласие. Если вы не согласны, обратитесь к педагогу."
              : "Можно начать с обычным прокторингом. ИИ-анализ добровольный."}
          </span>}
        </span>
        <ChevronDown size={15} className={open ? "rotate-180" : ""} />
      </button>
      {open && <div className="space-y-2 border-t border-line px-3 py-3">
        {error && <p role="alert">{error}</p>}
        {data && <>
          <p>Разрешаю ТестМатике по запросу педагога анализировать с помощью ИИ запись экрана, время работы над заданиями, переключения окон, объём вставок и изменения программы.</p>
          <p className="text-fg-soft">Отчёт видит только педагог, выдавший работу. Записи и снимки хранятся до 14 дней, отчёт и отзыв педагога — до 90 дней. Материалы не используются для обучения модели.</p>
          <p className="text-fg-soft">Согласие действует для новых работ до отзыва в личном кабинете или смены условий. Без согласия нельзя начать работу, если педагог сделал ИИ-прокторинг обязательным. Сейчас доступен только сбор данных.</p>
          {active ? <p className="text-xs text-fg-soft">Редакция {data.version} · {data.by_representative ? "Законный представитель" : "Ученик"} · {new Date(data.accepted_at!).toLocaleDateString("ru-RU")}</p> :
            <fieldset className="flex flex-wrap gap-x-4 gap-y-1">
              <legend className="mb-1 font-medium">Кто даёт согласие?</legend>
              {[["self", "Я, ученик"], ["parent", "Законный представитель"]].map(([value, label]) =>
                <label key={value} className="flex items-center gap-1.5">
                  <input type="radio" name="ai-signer" className="accent-brand" checked={signer === value} onChange={() => setSigner(value)} />{label}
                </label>)}
            </fieldset>}
          {message && <p role="alert" className="text-danger">{message}</p>}
          <button type="button" disabled={busy || (!active && !signer)} onClick={change}
            className="cursor-pointer rounded-lg border border-line px-3 py-1.5 font-medium hover:bg-muted disabled:opacity-50">
            {busy ? "Сохраняем…" : active ? "Отозвать согласие" : "Дать согласие на ИИ-анализ"}
          </button>
        </>}
      </div>}
    </section>
  );
}
