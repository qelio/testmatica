"use client";

import { ArrowRight, Check, Megaphone, X } from "lucide-react";
import { useState } from "react";

import { Alert, Badge, Button } from "@/components/ui";
import { classroom, type Group, type GroupOffer, marketplace, type OfferPromo } from "@/lib/api";
import { errorText, useLoad } from "@/lib/hooks";

/** Настройка рекламной плашки набора над шапкой для учеников выбранных классов педагога (решение №92). */
export function OfferPromoCard({ offer }: { offer: GroupOffer }) {
  const promo = useLoad(() => marketplace.offerPromo(offer.id), [offer.id]);
  const groups = useLoad(() => classroom.groups(), []);

  if (!promo.data) return null;

  const activeGroups = (groups.data ?? []).filter((g) => !g.archived && !g.shared);

  return (
    <OfferPromoForm
      key={promo.data.updated_at ?? "init"}
      offer={offer}
      initial={promo.data}
      activeGroups={activeGroups}
      groupsLoaded={groups.data !== null}
      onSaved={promo.reload}
    />
  );
}

function OfferPromoForm({
  offer,
  initial,
  activeGroups,
  groupsLoaded,
  onSaved,
}: {
  offer: GroupOffer;
  initial: OfferPromo;
  activeGroups: Group[];
  groupsLoaded: boolean;
  onSaved: () => void;
}) {
  const [enabled, setEnabled] = useState(initial.enabled);
  const [text, setText] = useState(initial.text || `Открыт набор в группу «${offer.title}»!`);
  const [buttonText, setButtonText] = useState(initial.button_text || "Записаться");
  const [dismissMode, setDismissMode] = useState<"forever" | "session">(initial.dismiss_mode ?? "forever");
  const [selectedIds, setSelectedIds] = useState<string[]>(initial.target_group_ids);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string>();
  const [savedMsg, setSavedMsg] = useState(false);

  function toggleGroup(id: string) {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  }

  async function save() {
    setSaving(true);
    setError(undefined);
    setSavedMsg(false);
    try {
      const res = await marketplace.saveOfferPromo(offer.id, {
        enabled,
        text: text.trim(),
        button_text: buttonText.trim() || "Записаться",
        dismiss_mode: dismissMode,
        target_group_ids: selectedIds,
      });
      setEnabled(res.enabled);
      setText(res.text);
      setButtonText(res.button_text);
      setDismissMode(res.dismiss_mode);
      setSelectedIds(res.target_group_ids);
      setSavedMsg(true);
      window.setTimeout(() => setSavedMsg(false), 3000);
      onSaved();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setSaving(false);
    }
  }

  const canRun = offer.status !== "cancelled" && offer.status !== "closed";

  return (
    <section className="space-y-4 rounded-2xl border border-line bg-surface p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="grid h-8 w-8 place-items-center rounded-xl bg-brand/10 text-brand-text">
            <Megaphone size={16} />
          </span>
          <div>
            <h2 className="font-semibold leading-tight text-fg">Рекламная плашка для моих классов</h2>
            <p className="text-xs text-fg-soft">
              Появится над шапкой сайта у учеников выбранных классов, пока они не запишутся в группу.
            </p>
          </div>
        </div>
        <Badge tone={enabled ? "brand" : "neutral"}>{enabled ? "Показывается" : "Выключена"}</Badge>
      </div>

      {error && <Alert>{error}</Alert>}

      {/* Предпросмотр плашки */}
      <div className="relative overflow-hidden rounded-xl border border-brand-strong/20 bg-gradient-to-r from-brand-strong via-brand to-brand-strong px-9 py-2 text-on-brand">
        <div className="flex flex-wrap items-center justify-center gap-2.5 text-xs">
          <span className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-white/15">
            <Megaphone size={11} />
          </span>
          <span className="min-w-0 text-center font-medium">{text.trim() || "Введите текст объявления…"}</span>
          <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-surface px-2.5 py-0.5 text-[11px] font-semibold text-brand-text">
            {buttonText.trim() || "Записаться"}
            <ArrowRight size={11} />
          </span>
        </div>
        <span className="absolute top-1/2 right-2.5 inline-flex h-5 w-5 -translate-y-1/2 items-center justify-center rounded-full bg-white/10 opacity-75">
          <X size={12} />
        </span>
      </div>

      <div className="grid gap-3 sm:grid-cols-[1fr_200px]">
        <label className="block space-y-1 text-xs">
          <span className="flex items-center justify-between font-medium text-fg">
            <span>Текст плашки</span>
            <span className="text-fg-soft tabular-nums">{text.length}/220</span>
          </span>
          <input
            value={text}
            maxLength={220}
            onChange={(e) => setText(e.target.value)}
            placeholder="Например: Открыт набор в группу подготовки к ОГЭ по информатике!"
            className="h-10 w-full rounded-xl border border-line bg-bg px-3 text-sm text-fg outline-none focus:border-brand"
          />
        </label>
        <label className="block space-y-1 text-xs">
          <span className="font-medium text-fg">Текст кнопки</span>
          <input
            value={buttonText}
            maxLength={40}
            onChange={(e) => setButtonText(e.target.value)}
            placeholder="Записаться"
            className="h-10 w-full rounded-xl border border-line bg-bg px-3 text-sm text-fg outline-none focus:border-brand"
          />
        </label>
      </div>

      {/* Режим повторного показа после закрытия */}
      <div className="space-y-1.5 text-xs">
        <span className="font-medium text-fg">Режим показа</span>
        <div className="grid gap-2 sm:grid-cols-2">
          <label
            className={`flex cursor-pointer items-start gap-2 rounded-xl border px-3 py-2 transition-colors ${
              dismissMode === "forever"
                ? "border-brand bg-brand/10 text-fg"
                : "border-line bg-bg text-fg-soft hover:bg-muted"
            }`}
          >
            <input
              type="radio"
              name={`promo-mode-${offer.id}`}
              checked={dismissMode === "forever"}
              onChange={() => setDismissMode("forever")}
              className="mt-0.5 accent-brand"
            />
            <span>
              <span className="block font-medium text-fg">Один раз до закрытия</span>
              <span className="text-[11px] text-fg-soft">Ученик закрыл — больше не показывается</span>
            </span>
          </label>
          <label
            className={`flex cursor-pointer items-start gap-2 rounded-xl border px-3 py-2 transition-colors ${
              dismissMode === "session"
                ? "border-brand bg-brand/10 text-fg"
                : "border-line bg-bg text-fg-soft hover:bg-muted"
            }`}
          >
            <input
              type="radio"
              name={`promo-mode-${offer.id}`}
              checked={dismissMode === "session"}
              onChange={() => setDismissMode("session")}
              className="mt-0.5 accent-brand"
            />
            <span>
              <span className="block font-medium text-fg">При каждом входе</span>
              <span className="text-[11px] text-fg-soft">Закрытие скрывает до следующего входа</span>
            </span>
          </label>
        </div>
      </div>

      {/* Выбор классов */}
      <div className="space-y-2">
        <div className="flex items-center justify-between text-xs">
          <span className="font-medium text-fg">Кому показывать (ваши классы и группы)</span>
          {activeGroups.length > 0 && (
            <div className="flex gap-2.5">
              <button
                type="button"
                onClick={() => setSelectedIds(activeGroups.map((g) => g.id))}
                className="text-brand-text hover:underline"
              >
                Выбрать все
              </button>
              <button
                type="button"
                onClick={() => setSelectedIds([])}
                className="text-fg-soft hover:text-fg"
              >
                Снять
              </button>
            </div>
          )}
        </div>

        {groupsLoaded && activeGroups.length === 0 ? (
          <p className="text-xs text-fg-soft">У вас пока нет активных классов или групп.</p>
        ) : (
          <div className="flex flex-wrap gap-1.5">
            {activeGroups.map((g) => {
              const on = selectedIds.includes(g.id);
              return (
                <button
                  key={g.id}
                  type="button"
                  onClick={() => toggleGroup(g.id)}
                  className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-medium transition-colors ${
                    on
                      ? "border-brand bg-brand/10 text-brand-text"
                      : "border-line bg-bg text-fg-soft hover:bg-muted hover:text-fg"
                  }`}
                >
                  {on && <Check size={12} />}
                  <span>{g.title}</span>
                  <span className="opacity-70">({g.student_count})</span>
                </button>
              );
            })}
          </div>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-2 border-t border-line pt-3">
        {canRun && (
          <>
            <label className="inline-flex cursor-pointer items-center gap-2 text-sm font-medium text-fg">
              <input
                type="checkbox"
                checked={enabled}
                onChange={(e) => setEnabled(e.target.checked)}
                className="h-4 w-4 accent-brand"
              />
              Показывать плашку
            </label>
            <Button className="ml-auto h-9" loading={saving} onClick={() => void save()}>
              Сохранить настройки
            </Button>
          </>
        )}
        {savedMsg && <span className="text-xs font-medium text-ok">Сохранено</span>}
        {initial.dismissed_count > 0 && (
          <span className="w-full text-xs text-fg-soft">
            Закрыли плашку учеников: {initial.dismissed_count}
          </span>
        )}
      </div>
    </section>
  );
}
