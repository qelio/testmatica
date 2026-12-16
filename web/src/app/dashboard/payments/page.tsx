"use client";

import { CheckCheck, ChevronLeft, ChevronRight, Paperclip, Search, Send } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";

import { Alert, Badge, Button, Modal, Spinner } from "@/components/ui";
import { admin, type AdminPayment } from "@/lib/api";
import { fmtDateTime } from "@/lib/dates";
import { fmtRub } from "@/lib/format";
import { errorText, useLoad } from "@/lib/hooks";

const filters = { all: "Все", missing: "Нужен чек", succeeded: "Оплачены", pending: "Ожидают оплаты", canceled: "Отменены" };
const size = 25;
const field = "h-9 rounded-lg border border-line bg-surface px-3 text-sm";
const action = "inline-flex h-8 cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-line px-2.5 text-xs font-medium hover:bg-muted disabled:opacity-40";

export default function PaymentsPage() {
  const [filter, setFilter] = useState("all");
  const [search, setSearch] = useState("");
  const [email, setEmail] = useState("");
  const [page, setPage] = useState(0);
  const [selected, setSelected] = useState<AdminPayment>();
  const { data, error, reload } = useLoad(() => admin.payments({
    status: filter === "all" || filter === "missing" ? undefined : filter,
    missing: filter === "missing", email: email || undefined, offset: page * size, limit: size + 1,
  }), [page, filter, email]);
  const queued = data?.some(p => p.receipt_state === "queued");
  useEffect(() => {
    if (!queued) return;
    const timer = setInterval(reload, 4000);
    return () => clearInterval(timer);
  }, [queued, reload]);

  return (
    <div className="space-y-4">
      <h1 className="text-xl font-semibold">Платежи и чеки</h1>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap rounded-xl border border-line bg-surface p-1">
          {Object.entries(filters).map(([id, label]) => (
            <button key={id} aria-pressed={filter === id} onClick={() => { setFilter(id); setPage(0); }}
              className="h-8 cursor-pointer rounded-lg px-3 text-xs font-medium text-fg-soft hover:bg-muted aria-pressed:bg-brand aria-pressed:text-on-brand">{label}</button>
          ))}
        </div>
        <form className="flex items-center gap-1" onSubmit={e => { e.preventDefault(); setPage(0); setEmail(search.trim()); }}>
          <input type="search" aria-label="Поиск по почте чека" placeholder="Почта для чека" className={field}
            value={search} onChange={e => { setSearch(e.target.value); if (!e.target.value) { setEmail(""); setPage(0); } }} />
          <button className={action} aria-label="Искать"><Search size={15}/></button>
        </form>
      </div>
      {error && <Alert>{error}</Alert>}
      {!data && !error && <Spinner/>}
      {data && <div className="overflow-x-auto rounded-xl border border-line bg-surface">
        <table className="w-full whitespace-nowrap text-left text-sm">
          <thead className="bg-muted text-xs text-fg-soft">
            <tr>{["Платёж", "Получатель чека", "Сумма", "Статус", "Чек"].map(t =>
              <th className="px-4 py-2.5 font-medium" key={t}>{t}</th>)}</tr>
          </thead>
          <tbody className="divide-y divide-line">
            {data.slice(0, size).map(p => (
              <tr key={p.id} className="hover:bg-muted/40">
                <td className="px-4 py-3">{fmtDateTime(p.paid_at ?? p.created_at)}
                  <div className="mt-0.5 select-all font-mono text-xs text-fg-soft">{p.provider_payment_id ?? p.id}</div>
                </td>
                <td className="px-4 py-3"><Link className="hover:underline" href={`/dashboard/users/${p.user_id}`}>{p.receipt_email ?? p.profile_email ?? "Почта не указана"}</Link>
                  {!p.receipt_email && p.profile_email && <div className="text-xs text-fg-soft">Из профиля</div>}
                </td>
                <td className="px-4 py-3 font-medium tabular-nums">{fmtRub(p.amount_rub)}</td>
                <td className="px-4 py-3"><Badge tone={p.status === "succeeded" ? "ok" : p.status === "pending" ? "warn" : "neutral"}>
                  {p.status === "succeeded" ? "Оплачен" : p.status === "pending" ? "Ожидает" : "Отменён"}</Badge></td>
                <td className="px-4 py-3 text-xs">
                  {p.status !== "succeeded" ? "—" : p.receipt_state === "sent" ?
                    <span className="inline-flex items-center gap-1 text-ok" title={p.receipt_sent_at ? fmtDateTime(p.receipt_sent_at) : ""}><CheckCheck size={15}/> Отправлен</span>
                    : p.receipt_state === "queued" ? "Отправляется…" :
                    <button className={action} onClick={() => setSelected(p)}><Paperclip size={14}/>{p.receipt_state === "failed" ? "Ошибка · повторить" : "Загрузить чек"}</button>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {!data.length && <p className="p-6 text-center text-sm text-fg-soft">Платежей по этим условиям нет</p>}
        {(page > 0 || data.length > size) && <div className="flex items-center justify-end gap-3 border-t border-line p-2 text-xs">
          <button aria-label="Назад" className={action} disabled={!page} onClick={() => setPage(page - 1)}><ChevronLeft size={14}/></button>
          Страница {page + 1}
          <button aria-label="Далее" className={action} disabled={data.length <= size} onClick={() => setPage(page + 1)}><ChevronRight size={14}/></button>
        </div>}
      </div>}
      {selected && <Receipt payment={selected} close={() => setSelected(undefined)} done={() => { setSelected(undefined); void reload(); }}/>}
    </div>
  );
}

function Receipt({ payment, close, done }: { payment: AdminPayment; close: () => void; done: () => void }) {
  const fixed = payment.receipt_email ?? payment.profile_email;
  const [email, setEmail] = useState(fixed ?? "");
  const [file, setFile] = useState<File>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function send() {
    if (!file || busy) return;
    if (file.size > 2 * 1024 * 1024) return setError("Размер чека превышает 2 МБ");
    setBusy(true);
    try {
      const content = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result).split(",")[1]);
        reader.onerror = reject;
        reader.readAsDataURL(file);
      });
      await admin.sendReceipt(payment.id, email.trim(), content);
      done();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  return <Modal open compact title="Чек из «Мой налог»" onClose={() => { if (!busy) close(); }}>
    <form className="space-y-3 text-sm" onSubmit={e => { e.preventDefault(); void send(); }}>
      <p>{fmtRub(payment.amount_rub)} · {fmtDateTime(payment.paid_at ?? payment.created_at)}</p>
      {fixed ? <p className="break-all text-fg-soft">Получатель — <strong>{fixed}</strong></p> :
        <input type="email" required placeholder="Почта получателя" aria-label="Почта получателя" className={field+" w-full"} value={email} onChange={e => setEmail(e.target.value)}/>}
      <label className="block rounded-xl border border-dashed border-line bg-muted p-3 text-xs">
        PDF, PNG или JPEG до 2 МБ
        <input required type="file" accept=".pdf,.jpg,.jpeg,.png" disabled={busy}
          className="mt-2 block w-full file:mr-2 file:cursor-pointer file:rounded-md file:bg-surface file:px-2 file:py-1.5"
          onChange={e => { setFile(e.target.files?.[0]); setError(""); }}/>
      </label>
      {error && <Alert>{error}</Alert>}
      <Button loading={busy} disabled={!file || !email.trim()} className="h-9! w-full"><Send size={15}/>Отправить чек</Button>
    </form>
  </Modal>;
}
