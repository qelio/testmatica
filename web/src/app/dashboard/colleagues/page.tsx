"use client";

import { ShieldCheck, UserMinus } from "lucide-react";
import { Avatar } from "@/components/tutor-card";
import { useEffect, useState } from "react";

import { Alert, Button, EmptyState, Modal, Spinner } from "@/components/ui";
import { classroom,assessment,SHARE_PERMISSIONS,type Colleagues, colleagues as api } from "@/lib/api";
import { fmtDate, fmtDateTime } from "@/lib/dates";
import { errorText, useLoad } from "@/lib/hooks";

/** Мои коллеги (решение №56): заявка педагогу по логину или почте; коллеге можно дать доступ к классу и тесту. */
export default function ColleaguesPage() {
  const load = useLoad(() => api.list(), []);
  const [data, setData] = useState<Colleagues | null>(null);
  const view = data ?? load.data;
  const [identifier, setIdentifier] = useState("");
  const [error, setError] = useState<string>();
  const [notice, setNotice] = useState<string>();
  const [busy, setBusy] = useState<string | null>(null);

  async function run(key: string, action: () => Promise<Colleagues>, message?: string) {
    setBusy(key);
    setError(undefined);
    setNotice(undefined);
    try {
      setData(await action());
      if (message) setNotice(message);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(null);
    }
  }

  const { data: portraits, reload } = useLoad(api.portraits, [view?.colleagues.map(c => c.user_id)]);
  useEffect(() => {
    const timer = setInterval(reload, 30000);
    return () => clearInterval(timer);
  }, [reload]);

  const person = (p: { user_id: string; full_name: string; login: string | null; since?: string }) => {
    const status = p.since ? portraits?.[p.user_id] : undefined;
    return (
      <>
        <Avatar userId={p.user_id} name={p.full_name} url={status?.url ?? null} size={32} />
        <span className="min-w-0 flex-1">
          <span className="block font-medium">{p.full_name}</span>
          <span className="flex flex-wrap gap-x-2 text-xs text-fg-soft">
            {p.login}
            {status?.online ? <span className="font-medium text-ok">● В сети</span>
              : status?.at ? <span>В сети {fmtDateTime(status.at)}</span>
              : p.since && <span>Нет данных об активности</span>}
          </span>
        </span>
      </>
    );
  };

  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <h1 className="text-2xl font-semibold tracking-tight">Мои коллеги</h1>
      <p className="text-sm text-fg-soft">
        Добавьте педагогов, с которыми работаете вместе. Коллеге можно дать доступ к своему классу — он сможет вести с ним свои занятия и
        тесты, — и поделиться тестом.
      </p>
      {error && <Alert>{error}</Alert>}
      {notice && <Alert kind="success">{notice}</Alert>}

      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (identifier.trim())
            void run("add", () => api.request(identifier.trim()), "Заявка отправлена — коллега увидит её в уведомлениях").then(() => setIdentifier(""));
        }}
        className="flex flex-wrap gap-2 rounded-2xl border border-line bg-surface p-3"
      >
        <input
          value={identifier}
          onChange={(e) => setIdentifier(e.target.value)}
          placeholder="Логин или почта педагога"
          aria-label="Логин или почта педагога"
          className="h-11 min-w-0 flex-1 basis-60 rounded-xl border border-line bg-surface px-3.5 outline-none focus:border-brand focus:ring-2 focus:ring-brand/20"
        />
        <Button type="submit" loading={busy === "add"} disabled={!identifier.trim()} className="h-11">
          Добавить в коллеги
        </Button>
      </form>

      {!view ? (
        load.error ? <Alert>{load.error}</Alert> : <Spinner />
      ) : (
        <>
          {view.incoming.length > 0 && (
            <section className="space-y-2">
              <h2 className="text-sm font-semibold">Хотят добавить вас в коллеги</h2>
              <ul className="divide-y divide-line rounded-2xl border border-brand/40 bg-surface">
                {view.incoming.map((r) => (
                  <li key={r.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
                    {person(r)}
                    <Button className="h-9" loading={busy === `a${r.id}`} onClick={() => run(`a${r.id}`, () => api.accept(r.id), `${r.full_name} теперь ваш коллега`)}>
                      Принять
                    </Button>
                    <Button variant="ghost" className="h-9" loading={busy === `d${r.id}`} onClick={() => run(`d${r.id}`, () => api.decline(r.id))}>
                      Отклонить
                    </Button>
                  </li>
                ))}
              </ul>
            </section>
          )}

          <section className="space-y-2">
            <h2 className="text-sm font-semibold">Коллеги</h2>
            {!view.colleagues.length ? (
              <EmptyState title="Коллег пока нет" text="Введите логин или почту педагога выше — он получит заявку." />
            ) : (
              <ul className="divide-y divide-line rounded-2xl border border-line bg-surface">
                {view.colleagues.map((c) => (
                  <li key={c.user_id} className="flex items-center gap-2 px-4 py-2 text-sm">
                    {person(c)}
                    <span className="mr-3 hidden text-xs text-fg-soft sm:block">с {fmtDate(c.since)}</span>
                    <Access id={c.user_id} name={c.full_name}/>
                    <Button
                      variant="ghost"
                      title="Убрать из коллег" aria-label={`Убрать из коллег · ${c.full_name}`} className="size-8! px-0! hover:text-danger"
                      loading={busy === `r${c.user_id}`}
                      onClick={() => {
                        if (window.confirm(`Убрать ${c.full_name} из коллег? Доступ к вашим классам и тестам у него закроется, сделанное останется.`))
                          void run(`r${c.user_id}`, () => api.remove(c.user_id));
                      }}
                    >
                      <UserMinus size={15}/>
                    </Button>
                  </li>
                ))}
              </ul>
            )}
          </section>

          {view.outgoing.length > 0 && (
            <section className="space-y-2">
              <h2 className="text-sm font-semibold text-fg-soft">Отправленные заявки</h2>
              <ul className="divide-y divide-line rounded-2xl border border-line bg-surface">
                {view.outgoing.map((r) => (
                  <li key={r.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
                    {person(r)}
                    <span className="text-xs text-fg-soft">ждём ответа</span>
                    <Button variant="ghost" className="h-9" loading={busy === `c${r.id}`} onClick={() => run(`c${r.id}`, () => api.remove(r.user_id))}>
                      Отозвать
                    </Button>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </>
      )}
    </div>
  );
}

function Access({id,name}:{id:string;name:string}){
  const [open,setOpen]=useState(false);
  const data=useLoad(()=>open?Promise.all([classroom.grants(id),assessment.grants(id)]):Promise.resolve(null),[open,id]);
  return <>
    <button className="flex h-8 shrink-0 items-center gap-1.5 rounded-lg border border-line px-2.5 text-xs font-medium hover:bg-muted" onClick={()=>setOpen(true)}>
      <ShieldCheck size={14}/>Доступ
    </button>
    <Modal compact title={name} open={open} onClose={()=>setOpen(false)}>
      {data.error?<Alert>{data.error}</Alert>:data.data?<div className="space-y-4">
        <section><h3 className="mb-1 font-semibold">Классы и группы · {data.data[0].length}</h3>
          {!data.data[0].length && <p className="text-xs text-fg-soft">Нет доступа к классам</p>}
          {data.data[0].map(g=><div key={g.id} className="mt-2 rounded-lg bg-muted p-3">
            <b>{g.title}</b>
            <ul className="mt-1 list-disc space-y-1 pl-4 text-xs leading-5 text-fg-soft">
              <li>Свои занятия и тесты</li>
              {g.permissions.map(p=><li key={p}>{SHARE_PERMISSIONS.find(s=>s.id===p)?.label ?? p}</li>)}
            </ul>
          </div>)}
        </section>
        <section><h3 className="mb-1 font-semibold">Тесты · {data.data[1].length}</h3>
          <p className="text-xs text-fg-soft">{data.data[1].length ? "Просмотр, назначение и передача" : "Нет доступа к тестам"}</p>
          {data.data[1].map(t=><p key={t.id} className="mt-2 rounded-lg bg-muted p-2">{t.title}</p>)}
        </section>
      </div>:<Spinner/>}
    </Modal>
  </>;
}
