"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useState } from "react";

import { Avatar, conversationPreview, shortTime } from "@/components/chat-preview";
import { BellOff, Search, SquarePen, ArrowLeft } from "lucide-react";
import { PushToggle } from "@/components/chat-push";
import { Thread } from "@/components/chat-thread";
import { Alert, EmptyState, Spinner } from "@/components/ui";
import { chat, CHAT_READ, type ChatPresence, type Conversation } from "@/lib/api";
import { errorText, useLoad } from "@/lib/hooks";
import { useRealtime } from "@/lib/realtime";

export default function ChatsPage() {
  return (
    <Suspense fallback={<Spinner />}>
      <Chats />
    </Suspense>
  );
}

function Chats() {
  const params = useSearchParams();
  const router = useRouter();
  const openId = params.get("c");
  const list = useLoad(() => chat.conversations(), []);
  const [query, setQuery] = useState("");
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [presence, setPresence] = useState<ChatPresence>({});
  useEffect(() => {
    const refresh = () => {
      if (!document.hidden) void chat.presence().then(setPresence).catch(() => setPresence({}));
    };
    refresh();
    const timer = setInterval(refresh, 15000);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, []);
  const filtered = list.data?.filter(c => (!unreadOnly || c.unread > 0) &&
    c.title.toLowerCase().includes(query.trim().toLowerCase()));
  const [picking, setPicking] = useState(false);

  const open = useCallback((id: string | null) => router.replace(id ? `/dashboard/chats?c=${id}` : "/dashboard/chats"), [router]);

  // Новое сообщение в любом чате — обновить список (порядок, превью, счётчики).
  useRealtime((e) => {
    if (e.type === "message" || e.type === "deleted" || e.type === "edited" || e.type === "pinned" || e.type === "reconnected" || e.type === "refresh") list.reload();
  });

  const refreshList = list.reload;
  useEffect(() => {
    window.addEventListener(CHAT_READ, refreshList);
    return () => window.removeEventListener(CHAT_READ, refreshList);
  }, [refreshList]);

  // Новый личный диалог без сообщений в общий список не попадает — загружаем его отдельно.
  const inList = list.data?.find((c) => c.id === openId) ?? null;
  const single = useLoad(
    () => (openId && list.data && !inList ? chat.conversation(openId) : Promise.resolve(null)),
    [openId, !!list.data, !!inList],
  );
  const current = inList ?? single.data;
  // Чат переговоров создаётся по событию через секунду-две после заявки — если его ещё нет, пробуем снова.
  const retry = list.reload;
  useEffect(() => {
    if (!openId || !single.error) return;
    const t = setTimeout(retry, 1500);
    return () => clearTimeout(t);
  }, [openId, single.error, retry]);

  return (
    <div className="tm-messenger -m-4 flex h-[calc(100dvh-4.5rem)] sm:-m-6 lg:-m-8">
      <aside className={`${openId ? "hidden md:flex" : "flex"} w-full flex-col border-r border-line bg-surface md:w-80 md:shrink-0`}>
        <div className="flex h-16 shrink-0 items-center justify-between px-4">
          <h1 className="text-xl font-semibold tracking-tight">{picking ? "Новый диалог" : "Сообщения"}</h1>
          <button aria-label={picking ? "К списку чатов" : "Написать"} title={picking ? "К списку чатов" : "Написать"}
            className="grid size-9 place-items-center rounded-full bg-brand/10 text-brand-text hover:bg-brand/20" onClick={() => setPicking(!picking)}>
            {picking ? <ArrowLeft size={19} /> : <SquarePen size={18} />}
          </button>
        </div>
        {picking ? <div className="min-h-0 flex-1 overflow-y-auto px-3" onKeyDown={e => { if (e.key === "Escape") setPicking(false); }}>
          <ContactList onOpened={c => { setPicking(false); list.reload(); open(c.id); }} />
        </div> : <>
        <div className="flex items-center gap-2 px-3 pb-3">
          <label className="flex min-w-0 flex-1 items-center gap-2 rounded-xl bg-muted px-3 py-2 text-fg-soft focus-within:ring-2 focus-within:ring-brand">
            <Search size={16} />
            <input type="search" aria-label="Поиск чатов" placeholder="Поиск чатов" value={query} onChange={e => setQuery(e.target.value)} className="w-full min-w-0 bg-transparent text-sm text-fg outline-none" />
          </label>
          <button aria-pressed={unreadOnly} onClick={() => setUnreadOnly(!unreadOnly)} className="rounded-xl bg-muted px-3 py-2.5 text-xs text-fg-soft aria-pressed:border-brand aria-pressed:bg-brand/10 aria-pressed:text-brand-text">Новые</button>
        </div>
        <div className="flex-1 space-y-1 overflow-y-auto px-2">
          {list.error && (
            <div className="p-4">
              <Alert>{list.error}</Alert>
            </div>
          )}
          {!list.data && !list.error && (
            <div className="p-4">
              <Spinner />
            </div>
          )}
          {list.data?.length === 0 && (
            <p className="p-4 text-sm text-fg-soft">Чатов пока нет. Групповые чаты появятся вместе с классами и группами.</p>
          )}
          {!!list.data?.length && filtered?.length === 0 && <p className="p-4 text-sm text-fg-soft">Таких чатов нет</p>}
          {filtered?.map((c) => (
            <button
              key={c.id}
              onClick={() => open(c.id)}
              className={`flex w-full items-center gap-3 rounded-2xl px-3 py-3 text-left transition-colors ${c.id === openId ? "bg-brand/10" : "hover:bg-muted"}`}
            >
              <Avatar userId={c.other_user_id} online={!!c.other_user_id && presence[c.other_user_id]?.online} name={c.title} group={c.kind === "group"} />
              <div className="min-w-0 flex-1">
                <div className="flex items-baseline justify-between gap-2">
                  <p className="truncate font-semibold">{c.title}</p>
                  {c.muted && <BellOff size={13} className="shrink-0 text-fg-soft" />}
                  {c.last_message && <span className="shrink-0 text-xs text-fg-soft">{shortTime(c.last_message.created_at)}</span>}
                </div>
                <div className="flex items-center justify-between gap-2">
                  <p className="truncate text-sm text-fg-soft">
                    {conversationPreview(c)}
                  </p>
                  {c.unread > 0 && (
                    <span className="grid h-5 min-w-5 shrink-0 place-items-center rounded-full bg-brand px-1.5 text-xs font-medium text-on-brand">
                      {c.unread}
                    </span>
                  )}
                </div>
              </div>
            </button>
          ))}
        </div>
        <PushToggle />
        </>}
      </aside>

      <section className={`${openId ? "flex" : "hidden md:flex"} min-w-0 flex-1 flex-col bg-bg`}>
        {current ? (
          <Thread presence={presence} key={current.id} conversation={current} onBack={() => open(null)} onChanged={() => list.reload()} />
        ) : (
          <div className="grid flex-1 place-items-center p-6">
            <EmptyState title="Выберите чат" text="Или начните новый диалог кнопкой «Написать»." />
          </div>
        )}
      </section>

    </div>
  );
}

function ContactList({ onOpened }: { onOpened: (c: Conversation) => void }) {
  const [filter, setFilter] = useState("");
  const contacts = useLoad(() => chat.contacts(), []);
  const [error, setError] = useState<string>();
  if (contacts.error) return <Alert>{contacts.error}</Alert>;
  if (!contacts.data) return <Spinner />;
  if (!contacts.data.length) {
    return <p className="text-sm text-fg-soft">Писать можно своим коллегам, педагогам, ученикам и одногруппникам — пока их нет.</p>;
  }
  const words = filter.toLowerCase().trim().split(/\s+/);
  const matches = contacts.data.filter(c => words.every(word => c.full_name.toLowerCase().includes(word)));
  return (
    <div className="space-y-3">
      {error && <Alert>{error}</Alert>}
      <input autoFocus type="search" placeholder="Поиск по имени" aria-label="Поиск по имени" className="w-full rounded-xl bg-muted px-3 py-2 text-sm" value={filter} onChange={e => setFilter(e.target.value)} />
      <ul className="space-y-1">
        {!matches.length && <li className="px-2 text-sm text-fg-soft">Никого не нашли</li>}
        {matches.map((c) => (
          <li key={c.id}>
            <button
              onClick={async () => {
                try {
                  onOpened(await chat.openDirect(c.id));
                } catch (e) {
                  setError(errorText(e));
                }
              }}
              className="flex w-full items-center gap-3 rounded-xl px-2 py-2.5 text-left hover:bg-muted"
            >
              <Avatar userId={c.id} name={c.full_name} />
              <span className="flex-1">{c.full_name}</span>
              <span className="text-xs text-fg-soft">{c.relation}</span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
