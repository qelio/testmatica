"use client";

import { ArrowRight, Megaphone, X } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";

import { type ActivePromo, marketplace } from "@/lib/api";

const SESSION_KEY = "tm:promo-dismissed";

function readSessionDismissed(): Set<string> {
  try {
    const raw = sessionStorage.getItem(SESSION_KEY);
    return new Set(raw ? (JSON.parse(raw) as string[]) : []);
  } catch {
    return new Set();
  }
}

function addSessionDismissed(offerId: string): void {
  try {
    const set = readSessionDismissed();
    set.add(offerId);
    sessionStorage.setItem(SESSION_KEY, JSON.stringify([...set]));
  } catch {
    /* private mode */
  }
}

/** Рекламная плашка набора в группу над шапкой у учеников выбранных классов (решение №92). */
export function PromoBanner({ enabled }: { enabled: boolean }) {
  const [promos, setPromos] = useState<ActivePromo[]>([]);

  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    marketplace
      .activePromos()
      .then((list) => {
        if (!alive) return;
        const hidden = readSessionDismissed();
        setPromos(list.filter((p) => !(p.dismiss_mode === "session" && hidden.has(p.offer_id))));
      })
      .catch(() => {
        /* Баннер не критичен — при временной ошибке просто не показываем. */
      });
    return () => {
      alive = false;
    };
  }, [enabled]);

  if (!enabled || promos.length === 0) return null;
  const promo = promos[0];

  function dismiss() {
    setPromos((prev) => prev.filter((p) => p.offer_id !== promo.offer_id));
    if (promo.dismiss_mode === "session") {
      addSessionDismissed(promo.offer_id);
    } else {
      void marketplace.dismissPromo(promo.offer_id).catch(() => {});
    }
  }

  return (
    <div className="relative z-30 border-b border-brand-strong/20 bg-gradient-to-r from-brand-strong via-brand to-brand-strong text-on-brand">
      <div className="mx-auto flex max-w-7xl items-center justify-center gap-3 px-10 py-2 text-xs sm:px-12 sm:text-sm">
        <span className="hidden h-6 w-6 shrink-0 items-center justify-center rounded-full bg-white/15 sm:inline-flex">
          <Megaphone size={13} />
        </span>
        <p className="min-w-0 text-center font-medium leading-snug">{promo.text}</p>
        <Link
          href={`/dashboard/find-groups/${promo.offer_id}`}
          className="inline-flex shrink-0 items-center gap-1 rounded-full bg-surface px-3 py-1 text-xs font-semibold text-brand-text shadow-xs transition-transform hover:scale-[1.02] hover:bg-bg"
        >
          {promo.button_text || "Записаться"}
          <ArrowRight size={12} />
        </Link>
      </div>
      <button
        type="button"
        onClick={dismiss}
        aria-label={promo.dismiss_mode === "session" ? "Скрыть объявление" : "Закрыть объявление и больше не показывать"}
        title={promo.dismiss_mode === "session" ? "Скрыть до следующего входа" : "Закрыть навсегда"}
        className="absolute top-1/2 right-2.5 inline-flex h-6 w-6 -translate-y-1/2 items-center justify-center rounded-full text-on-brand/80 transition-colors hover:bg-white/15 hover:text-on-brand sm:right-4"
      >
        <X size={14} />
      </button>
    </div>
  );
}
