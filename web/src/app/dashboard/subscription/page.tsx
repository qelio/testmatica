"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";

import { useAuth } from "@/lib/auth";
import { refreshStyle } from "@/components/person-avatar";
import { PlusHero, PlusSamples } from "@/components/plus-offer";
import { Alert, Badge, Button, Modal, Spinner } from "@/components/ui";
import { billing, type BillingPayment, type SubscriptionState } from "@/lib/api";
import { fmtDate, fmtDateTime } from "@/lib/dates";
import { fmtRub } from "@/lib/format";
import { errorText, useLoad } from "@/lib/hooks";

// Сравнение тарифов (ТЗ, раздел 12). soon — возможность ещё не сделана, появится на следующих этапах.
const FEATURES: { title: string; free: string; basic: string; soon?: boolean }[] = [
  { title: "Классы и группы", free: "до 3 активных", basic: "без ограничений" },
  { title: "Видеосвязь на бесплатных занятиях", free: "до 40 минут", basic: "без лимита" },
  { title: "Записи занятий", free: "3 последние, 14 дней", basic: "без лимита, 30 дней" },
  { title: "Журнал, КТП, расписание, тесты", free: "✓", basic: "✓" },
  { title: "Публичный профиль и заявки учеников", free: "✓", basic: "✓" },
  { title: "Модерация ваших материалов", free: "в общей очереди", basic: "в первую очередь" },
  { title: "Прокторинг тестов", free: "—", basic: "✓" },
  { title: "Аналитика", free: "средний балл, посещаемость", basic: "+ динамика, сравнение, тепловая карта, ведомость, PDF/Excel" },
  { title: "Поддержка", free: "обычная", basic: "приоритетная" },
];

export default function SubscriptionPage() {
  return (
    <Suspense fallback={<Spinner />}>
      <Subscription />
    </Suspense>
  );
}

function Subscription() {
  const { user } = useAuth();
  const state = useLoad(() => billing.subscription(), []);
  const payments = useLoad(() => billing.payments(), []);
  const params = useSearchParams();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const s = state.data;
  const returned = params.get("payment");

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      {returned && (
        <PaymentResult
          key={returned}
          id={returned}
          onFinished={() => {
            if (user) refreshStyle(user.id);
            state.reload();
            payments.reload();
          }}
          onClose={() => router.replace("/dashboard/subscription")}
        />
      )}
      {state.error && <Alert>{state.error}</Alert>}
      {!s && !state.error && <Spinner />}
      {s && <>
        <PlusHero teacher={s.offer_plan === "basic"}>
          <div className="mt-5 flex flex-wrap items-center gap-3">
            {s.plus_active && <Link href="/dashboard/plus" className="rounded-full bg-(--plus-button) px-5 py-3 text-sm font-semibold text-(--plus-button-text)">Настроить Plus</Link>}
            <button type="button" onClick={()=>setOpen(true)} className={`cursor-pointer rounded-full px-5 py-3 text-sm font-semibold transition-transform motion-safe:hover:-translate-y-0.5 ${s.plus_active ? "border border-current" : "bg-(--plus-button) text-(--plus-button-text)"}`}>
              {s.plus_active ? "Управлять подпиской" : s.payment_mode==="disabled" ? "Условия подписки" : s.pending_payment ? "Продолжить оплату" : "Подключить Plus"}
            </button>
            {!s.plus_active && <strong className="text-lg">{fmtRub(s.pending_payment?.amount_rub ?? s.price_rub)} <span className="text-sm font-normal">/ месяц</span></strong>}
          </div>
          <p className="mt-2 text-xs">
            {s.plus_active && s.period_end ? (s.auto_renew ? "Продлится " : "Действует до ") + fmtDate(s.period_end,{day:"numeric",month:"long",year:"numeric"}) :
             s.payment_mode==="disabled" ? "Оплата пока недоступна" : s.payment_mode === "fake" ? "Тестовый режим · деньги не спишутся" : "На один месяц, без автоматических списаний"}
          </p>
        </PlusHero>
        <Modal open={open} onClose={()=>setOpen(false)} title="ТестМатика Plus">
          <Current s={s} onChanged={() => { state.reload(); payments.reload(); }} />
        </Modal>
        {s.offer_plan==="basic" && <details className="rounded-2xl border border-line bg-surface">
          <summary className="cursor-pointer p-4 text-sm font-semibold">Для педагогов · классы без лимита, прокторинг и расширенная аналитика</summary>
          <Compare s={s}/>
        </details>}
        <PlusSamples/>
      </>}
      {payments.error && <Alert>{payments.error}</Alert>}
      {payments.data && payments.data.length > 0 && <History items={payments.data} />}
    </div>
  );
}

/** Вернулись со страницы оплаты: ждём, пока провайдер подтвердит платёж. */
function PaymentResult({ id, onFinished, onClose }: { id: string; onFinished: () => void; onClose: () => void }) {
  const [delayed, setDelayed] = useState(false);
  const [p, setP] = useState<BillingPayment>();
  useEffect(() => {
    let stop = false;
    let tries = 0;
    async function poll() {
      try {
        const next = await billing.payment(id);
        if (stop) return;
        setP(next);
        if (next.status !== "pending") {
          onFinished();
          return;
        }
      } catch {
        /* повторим */
      }
      if (stop) return;
      if (++tries < 15) setTimeout(poll, 2000);
      else setDelayed(true);
    }
    void poll();
    return () => {
      stop = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);
  if (delayed) return <Alert kind="info">Подтверждения пока нет. Если деньги списаны, не платите повторно. <button className="underline" onClick={() => window.location.reload()}>Проверить ещё раз</button></Alert>;
  if (!p || p.status === "pending") return <Alert kind="info">Проверяем оплату…</Alert>;
  return (
    <Alert kind={p.status === "succeeded" ? "success" : "error"}>
      <span className="flex flex-wrap items-center gap-3">
        <span className="flex-1">{p.status === "succeeded" ? "Оплата прошла. ТестМатика Plus подключена." : `Оплата не прошла: ${p.error ?? "отменена"}.`}</span>
        <button className="text-sm underline" onClick={onClose}>
          Скрыть
        </button>
      </span>
    </Alert>
  );
}

function Current({ s, onChanged }: { s: SubscriptionState; onChanged: () => void }) {
  const [autoRenew, setAutoRenew] = useState(false);
  const [email, setEmail] = useState("");
  const [offer, setOffer] = useState(false); // акцепт оферты — оплата с этой галочкой
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const fake = s.payment_mode === "fake";
  const active = s.plus_active;

  async function run(action: () => Promise<unknown>) {
    setBusy(true);
    setError(undefined);
    try {
      await action();
      onChanged();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  async function pay() {
    setBusy(true);
    setError(undefined);
    try {
      const p = await billing.checkout(fake && ((active && s.auto_renew) || autoRenew), s.receipt_email ? undefined : email.trim());
      window.location.assign(p.confirmation_url ?? `/dashboard/subscription?payment=${p.id}`);
    } catch (e) {
      setError(errorText(e));
      setBusy(false);
    }
  }

  return (
    <section className="space-y-4">
      {error && <Alert>{error}</Alert>}
      <div className="flex flex-wrap items-center gap-3">
        <div className="min-w-0 flex-1">
          <p className="text-sm text-fg-soft">{s.offer_plan === "basic" ? "Для педагога" : "Для ученика"}</p>
          <p className="text-xl font-semibold">{fmtRub(s.pending_payment?.amount_rub ?? s.price_rub)} за месяц</p>
          {active && s.period_end && (
            <p className="text-sm text-fg-soft">
              {s.auto_renew ? "Продлится автоматически" : "Действует до"} {fmtDate(s.period_end, { day: "numeric", month: "long", year: "numeric" })}
            </p>
          )}
          {!active && s.period_end && (
            <p className="text-sm text-fg-soft">Подписка закончилась {fmtDate(s.period_end, { day: "numeric", month: "long" })}</p>
          )}
        </div>
        <Badge tone={active ? "ok" : "neutral"}>{active ? "подписка активна" : "без подписки"}</Badge>
      </div>

      {active && fake && (
        <div className="space-y-2 border-t border-line pt-4 text-sm">
          <label className="flex items-center gap-3">
            <input
              type="checkbox"
              checked={s.auto_renew}
              disabled={busy || (!s.payment_method_title && !s.auto_renew)}
              onChange={(e) => run(() => billing.setAutoRenew(e.target.checked))}
              className="h-4 w-4 accent-ok"
            />
            <span>
              Продлевать автоматически
              {s.payment_method_title ? <span className="text-fg-soft"> · {s.payment_method_title}</span> : <span className="text-fg-soft"> · карта не сохранена</span>}
            </span>
          </label>
          {s.payment_method_title && (
            <button className="text-fg-soft hover:text-danger" disabled={busy} onClick={() => window.confirm("Отвязать карту? Автопродление выключится.") && run(() => billing.forgetCard())}>
              Отвязать карту
            </button>
          )}
        </div>
      )}

      {s.plus_active && s.plan !== s.offer_plan ? <Alert>Роль изменилась. Для продления обратитесь в поддержку.</Alert> : s.payment_mode === "disabled" ? (
        <p className="border-t border-line pt-3 text-sm text-fg-soft">Онлайн-оплата пока недоступна. Для подключения обратитесь в поддержку.</p>
      ) : (
        <div className="flex flex-wrap items-center gap-3 border-t border-line pt-4">
          <p className="basis-full text-sm text-fg-soft">
            {s.payment_mode !== "live" && <Badge tone="warn">Тестовый режим · деньги не спишутся</Badge>}
            {!fake && <span> Оплата через ЮKassa за один месяц без автоматических списаний.</span>}
          </p>
          {s.receipt_email ? (
            <p className="basis-full break-all text-sm text-fg-soft">Чек отправим на <strong className="text-fg">{s.receipt_email}</strong></p>
          ) : (
            <label className="basis-full text-sm font-medium">
              Почта для чека
              <input className="mt-1 block h-9 w-full rounded-lg border border-line bg-surface px-3" type="email"
                required autoComplete="email" placeholder="name@example.com" value={email} maxLength={254}
                onChange={(e) => setEmail(e.target.value)} />
              <span className="mt-1 block text-xs font-normal text-fg-soft">Только для этой покупки. Почта в профиле не изменится.</span>
            </label>
          )}
          {fake && !(active && s.auto_renew) && (
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={autoRenew} onChange={(e) => setAutoRenew(e.target.checked)} className="h-4 w-4 accent-(--plus-edge)" />
              Сохранить карту и продлевать автоматически
            </label>
          )}
          <label className="flex basis-full items-start gap-2 text-sm">
            <input type="checkbox" checked={offer} onChange={(e) => setOffer(e.target.checked)} className="mt-0.5 h-4 w-4 accent-(--plus-edge)" />
            <span className="text-fg-soft">
              Принимаю условия{" "}
              <Link href="/legal/offer" target="_blank" className="text-(--plus-text) underline">
                публичной оферты
              </Link>
              {autoRenew || (active && s.auto_renew) ? ", в том числе автоматические списания раз в месяц — отключить можно здесь в любой момент" : ""}
            </span>
          </label>
          <Button className="plus-action w-full" onClick={pay} loading={busy} disabled={!offer || (!s.receipt_email && !email.trim())}>
            {s.pending_payment && !fake ? "Продолжить оплату" : active ? "Продлить на месяц" : "Подключить Plus"} · {fmtRub(s.pending_payment?.amount_rub ?? s.price_rub)}
          </Button>
        </div>
      )}
      {active && s.payment_mode !== "disabled" && <p className="text-xs text-fg-soft">Досрочная оплата добавит месяц к текущему сроку.</p>}
    </section>
  );
}

function Compare({ s }: { s: SubscriptionState }) {
  return (
    <section className="overflow-x-auto rounded-2xl border border-line bg-surface">
      <table className="w-full min-w-[34rem] text-sm">
        <thead>
          <tr className="border-b border-line text-left">
            <th className="px-4 py-3 font-medium text-fg-soft">Возможность</th>
            <th className={`px-4 py-3 font-semibold ${s.plan === "free" ? "text-(--plus-text)" : ""}`}>Бесплатный</th>
            <th className={`px-4 py-3 font-semibold ${s.plan === "basic" ? "text-(--plus-text)" : ""}`}>Plus · {fmtRub(s.price_rub)}/мес</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-line">
          {FEATURES.map((f) => (
            <tr key={f.title}>
              <td className="px-4 py-2.5">
                {f.title}
                {f.soon && <span className="ml-2 text-xs text-fg-soft">появится позже</span>}
              </td>
              <td className="px-4 py-2.5 text-fg-soft">{f.free}</td>
              <td className="px-4 py-2.5">{f.basic}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

const PAY_STATUS = {
  pending: { text: "ожидает оплаты", tone: "neutral" },
  succeeded: { text: "оплачен", tone: "ok" },
  canceled: { text: "не прошёл", tone: "warn" },
} as const;

function History({ items }: { items: BillingPayment[] }) {
  return (
    <section className="space-y-2">
      <h2 className="text-lg font-semibold">Платежи</h2>
      <ul className="divide-y divide-line rounded-2xl border border-line bg-surface">
        {items.map((p) => (
          <li key={p.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-3 text-sm">
            <span className="min-w-0 flex-1">
              {p.description}
              <span className="block text-xs text-fg-soft">
                {fmtDateTime(p.paid_at ?? p.created_at)}
                {p.error && ` · ${p.error}`}
              </span>
            </span>
            <span className="tabular-nums">{fmtRub(p.amount_rub)}</span>
            <Badge tone={PAY_STATUS[p.status].tone}>{PAY_STATUS[p.status].text}</Badge>
          </li>
        ))}
      </ul>
    </section>
  );
}
