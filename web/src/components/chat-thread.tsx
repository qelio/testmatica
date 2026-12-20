"use client";

import { usePlusStyle } from "./person-avatar";
import { Burst, EffectPicker, MotionToggle, ReactionBar, ReactionCounts, useBursts } from "./chat-effects";
import type { MessageEffect, Reaction, Reactions } from "@/lib/api";
import { Source, codeLanguage, codeLanguages } from "./source";
import { Fragment, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";

import { ArrowLeft, ChevronDown, Pin, PinOff, Megaphone, ArrowDown, Bell, BellOff, Check, Copy, MoreHorizontal, Pencil, Reply, Search, Send, Trash2, Users, X } from "lucide-react";
import { lastSeen, Receipt } from "@/components/chat-status";
import { Avatar } from "@/components/chat-preview";
import { DealBar } from "@/components/deal-bar";
import { DraftFile, ToolMenu, Recorder, RecordButton, VoiceDraft, VoicePlayer } from "./chat-tools";
import { AttachmentView, useUploads } from "@/components/files";
import { Alert, Spinner } from "@/components/ui";
import { uploadFile, chat, type ChatMessage, type Conversation, type ChatPresence } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { fmtDate, fmtTime, sameDay } from "@/lib/dates";
import { errorText, useLoad } from "@/lib/hooks";
import { useRealtime } from "@/lib/realtime";

function MessageBody({text}:{text:string}) {
  const blocks: React.ReactNode[] = [];
  let start=0;
  for (const match of text.matchAll(/^\x60{3}([\w+#]+)[ \t]*\r?\n([\s\S]*?)\r?\n\x60{3}[ \t]*$/gm)) {
    const language=codeLanguage(match[1]);
    if(!language)continue;
    if(match.index>start)blocks.push(<Linkified key={start} text={text.slice(start,match.index).trimEnd()}/>);
    blocks.push(<div key={"code"+match.index} className="my-1 max-h-96 overflow-auto rounded-lg text-[13px]"><Source language={language} text={match[2]}/></div>);
    start=match.index+match[0].length;
  }
  if(start<text.length) blocks.push(<Linkified key={start} text={text.slice(start).trimStart()}/>);
  return <div className="min-w-0 max-w-full whitespace-pre-wrap [overflow-wrap:anywhere]">{blocks}</div>;
}

/** Ссылки в тексте сообщения делаем кликабельными. */
function Linkified({ text }: { text: string }) {
  const parts = text.split(/(https?:\/\/[^\s]+)/g);
  return (
    <>
      {parts.map((part, i) =>
        /^https?:\/\//.test(part) ? (
          <a key={i} href={part} target="_blank" rel="noopener noreferrer" className="break-all underline">
            {part}
          </a>
        ) : (
          <Fragment key={i}>{part}</Fragment>
        ),
      )}
    </>
  );
}

/** Переписка одного чата: история, живые сообщения, вложения, ответ. Используется в «Сообщениях» и в поддержке. */
export function Thread({
  conversation,
  onBack,
  onChanged,
  hideHeader = false,
  presence = {},
}: {
  conversation: Conversation;
  onBack: () => void;
  onChanged: () => void;
  hideHeader?: boolean;
  presence?: ChatPresence;
}) {
  const { user } = useAuth();
  const plus = usePlusStyle(user?.id);
  const bursts = useBursts(user?.id);
  const [effect, setEffect] = useState<MessageEffect>();
  const [messages, setMessages] = useState<ChatMessage[] | null>(null);
  const [hasMore, setHasMore] = useState(true);
  const [text, setText] = useState("");
  const [reply, setReply] = useState<ChatMessage>();
  const [actions, setActions] = useState<ChatMessage>();
  const [edit, setEdit] = useState<ChatMessage>();
  const [showMembers, setShowMembers] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const menu = useRef<HTMLDivElement>(null);
  const anchor = useRef<HTMLElement | null>(null);
  const header = useRef<HTMLElement>(null);
  const [search, setSearch] = useState(false);
  const [typing, setTyping] = useState("");
  const [below, setBelow] = useState(false);
  const input = useRef<HTMLTextAreaElement>(null);
  const bottom = useRef<HTMLDivElement>(null);
  const typingUntil = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const lastTyping = useRef(0);
  const members = useLoad(() => chat.participants(conversation.id), [conversation.id]);
  const people = members.data ?? [];
  const seen = conversation.other_user_id ? presence[conversation.other_user_id] : null;
  const online = people.filter(m => presence[m.id]?.online).length + Number(!!user && !!presence[user.id]?.online);
  const [expandedPin, setExpandedPin] = useState<string>();
  const [language,setLanguage]=useState("");
  const [recording, setRecording] = useState(false);
  const [voice, setVoice] = useState<File>();
  const [announcement, setAnnouncement] = useState(false);
  const uploads = useUploads("chat_attachment");
  const [error, setError] = useState<string>();
  const [sending, setSending] = useState(false);
  const scroller = useRef<HTMLDivElement>(null);
  const stickToBottom = useRef(true);
  const isTeacher = conversation.my_role === "teacher";

  const loadVersion = useRef(0);
  const pendingReactions = useRef(new Map<string, Reactions>());
  const incoming = useRef<ChatMessage[] | null>(null);
  const load = useCallback(async () => {
    const version = ++loadVersion.current;
    incoming.current = [];
    pendingReactions.current.clear();
    try {
      const page = await chat.messages(conversation.id);
      if (version !== loadVersion.current) return;
      page.reverse();
      for (const message of page) {
        const newer = pendingReactions.current.get(message.id);
        if (newer && newer.version > (message.reactions?.version ?? 0)) message.reactions = newer;
      }
      pendingReactions.current.clear();
      // Присоединяем только полученное за время запроса, чтобы не вернуть скрытые сообщения.
      setMessages([...page, ...(incoming.current ?? []).filter(m => !page.some(row => row.id === m.id))]);
      incoming.current = null;
      setHasMore(page.length === 50);
      stickToBottom.current = true;
    } catch (e) {
      if (version !== loadVersion.current) return;
      incoming.current = null;
      setError(errorText(e));
    }
  }, [conversation.id]);

  useEffect(() => {
    // Загрузка истории при открытии чата.
    load();
  }, [load]);

  useLayoutEffect(() => {
    const el = scroller.current;
    if (el && stickToBottom.current) el.scrollTop = el.scrollHeight;
  }, [messages]);

  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const observer = new ResizeObserver(() => {
      if (stickToBottom.current) el.scrollTop = el.scrollHeight;
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const latest = messages?.at(-1)?.created_at;
  const marked = useRef("");
  useEffect(() => {
    const end = bottom.current;
    if (!end || !latest) return;
    let visible = false;
    const read = () => {
      if (!visible || document.hidden || !document.hasFocus() || marked.current === latest) return;
      marked.current = latest;
      void chat.read(conversation.id, latest).catch(() => { marked.current = ""; });
    };
    const observer = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
      setBelow(!visible);
      read();
    }, { root: scroller.current });
    observer.observe(end);
    window.addEventListener("focus", read);
    document.addEventListener("visibilitychange", read);
    return () => {
      observer.disconnect();
      window.removeEventListener("focus", read);
      document.removeEventListener("visibilitychange", read);
    };
  }, [latest, conversation.id]);

  useEffect(() => () => clearTimeout(typingUntil.current), []);

  function syncReactions(id: string, value: Reactions) {
    const merge = (m: ChatMessage) => m.id === id && !m.deleted && (m.reactions?.version ?? 0) < value.version
      ? { ...m, reactions: value } : m;
    setMessages(prev => prev?.map(merge) ?? null);
    if (incoming.current && value.version > (pendingReactions.current.get(id)?.version ?? 0)) {
      pendingReactions.current.set(id, value);
      incoming.current = incoming.current.map(merge);
    }
  }

  async function react(message: ChatMessage, emoji: Reaction) {
    setActions(undefined);
    try {
      const current = messages?.find(m => m.id === message.id);
      syncReactions(message.id, await chat.react(message.id, current?.reactions?.mine === emoji ? null : emoji));
    } catch (err) {
      setError(errorText(err));
    }
  }

  useRealtime((e) => {
    if (e.type === "reconnected") void members.reload();
    if ("conversation_id" in e && e.conversation_id !== conversation.id) return;
    if (e.type === "reaction") syncReactions(e.message_id, e.reactions);
    if (e.type === "receipt") {
      if (e.user_id === user?.id) return;
      const field = e.read ? "read_at" : "delivered_at";
      members.setData(prev => prev?.map(m => m.id !== e.user_id || (m[field] && Date.parse(m[field]) >= Date.parse(e.at))
        ? m : { ...m, [field]: e.at }) ?? null);
    }
    if (e.type === "typing") {
      setTyping(e.name);
      clearTimeout(typingUntil.current);
      typingUntil.current = setTimeout(() => setTyping(""), 4000);
    }
    if (e.type === "reconnected" || (e.type === "refresh" && e.conversation_id === conversation.id)) load();
    if (e.type === "message" && e.conversation_id === conversation.id) {
      bursts.play(e.message);
      incoming.current?.push(e.message);
      setMessages((prev) => (prev?.some(m => m.id === e.message.id) ? prev : [...(prev ?? []), e.message]));
      const el = scroller.current;
      stickToBottom.current = !el || el.scrollHeight - el.scrollTop - el.clientHeight < 120;
      setTyping("");
    }
    if (e.type === "deleted" || e.type === "edited") {
      const value = e.type === "deleted" ? "Сообщение удалено" : e.text;
      setMessages(prev => prev?.map(m => {
        if (m.reply?.id === e.message_id) return { ...m, reply: { ...m.reply, text: value.slice(0, 180) } };
        if (m.id !== e.message_id) return m;
        return e.type === "deleted" ? { ...m, deleted: true, attachments: [], reply: null, text: value }
          : { ...m, text: value, edited_at: e.edited_at };
      }) ?? null);
      if (e.type === "deleted") {
        setActions(prev => prev?.id === e.message_id ? undefined : prev);
        setEdit(prev => prev?.id === e.message_id ? undefined : prev);
      }
      setReply(prev => prev?.id !== e.message_id ? prev : e.type === "deleted" ? undefined : { ...prev, text: value });
    }
  });

  async function loadOlder() {
    if (!messages?.length) return;
    const el = scroller.current;
    const before = el?.scrollHeight ?? 0;
    const page = await chat.messages(conversation.id, messages[0].created_at);
    setHasMore(page.length === 50);
    stickToBottom.current = false;
    page.reverse();
    setMessages(prev => [...page, ...(prev ?? [])]);
    requestAnimationFrame(() => {
      if (el) el.scrollTop = el.scrollHeight - before;
    });
  }

  useLayoutEffect(() => {
    const el = menu.current;
    const target = anchor.current;
    if (!actions || !el || !target) return;
    const rect = target.getBoundingClientRect();
    const x = Math.max(8, Math.min(actions.author_id === user?.id ? rect.left : rect.right - el.offsetWidth, window.innerWidth - el.offsetWidth - 8));
    const y = rect.bottom + 6 + el.offsetHeight < window.innerHeight
      ? rect.bottom + 6 : Math.max(8, rect.top - el.offsetHeight - 6);
    el.style.left = x + "px";
    el.style.top = y + "px";
    el.querySelector("button")?.focus({ preventScroll: true });
  }, [actions, deleting, user?.id]);

  useEffect(() => {
    if (!actions && !showMembers && !search) return;
    function close() {
      setActions(undefined);
      setSearch(false);
      setShowMembers(false);
    }
    function outside(event: PointerEvent) {
      if (event.target instanceof Node && !(actions ? menu : header).current?.contains(event.target)) close();
    }
    function escape(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      close();
      if (actions) anchor.current?.focus({ preventScroll: true });
    }
    window.addEventListener("pointerdown", outside);
    window.addEventListener("keydown", escape);
    if (actions) window.addEventListener("resize", close);
    return () => {
      window.removeEventListener("pointerdown", outside);
      window.removeEventListener("keydown", escape);
      window.removeEventListener("resize", close);
    };
  }, [actions, search, showMembers]);

  function openMenu(m: ChatMessage, target: HTMLElement) {
    anchor.current = target;
    setDeleting(false);
    setActions(m);
  }

  async function removeMessage(scope: "me" | "all") {
    if (!actions) return;
    setActions(undefined);
    try {
      await chat.deleteMessage(actions.id, scope);
      if (reply?.id === actions.id) setReply(undefined);
      if (edit?.id === actions.id) setEdit(undefined);
      await load();
      onChanged();
    } catch (err) { setError(errorText(err)); }
  }

  function insertEmoji(value: string) {
    const el = input.current;
    if (!el) return;
    const next = el.value.slice(0, el.selectionStart) + value + el.value.slice(el.selectionEnd);
    if (next.length > 4000) return;
    const position = el.selectionStart + value.length;
    if (edit) setEdit({...edit, text: next});
    else setText(next);
    el.focus();
    requestAnimationFrame(() => el.setSelectionRange(position, position));
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (edit) {
      if (sending || !edit.text.trim()) return;
      setSending(true);
      try {
        await chat.edit(edit.id, edit.text.trim());
        setEdit(undefined);
        await load();
        onChanged();
      } catch (err) { setError(errorText(err)); }
      finally { setSending(false); }
      return;
    }
    await sendMessage(voice);
  }

  async function sendMessage(audioFile?:File){
    const fence = String.fromCharCode(96).repeat(3);
    const value = language && text.trim() ? [fence+language,text,fence].join("\n") : text.trim();
    if(value.length>4000){setError("Сократите блок кода до 4000 символов вместе с разметкой.");return;}
    if (sending || (!audioFile && !value && !uploads.ids.length) || uploads.busy || uploads.items.some(u => u.error)) return;
    setSending(true);
    setError(undefined);
    try {
      const kinds: Record<string, string> = Object.fromEntries(uploads.items.flatMap(u => u.file ? [[u.file.id, u.kind ?? "file"]] : []));
      const ids = [...uploads.ids];
      if (audioFile) {
        const audio = await uploadFile(audioFile, "chat_attachment");
        ids.push(audio.id);
        kinds[audio.id] = "voice";
      }
      const msg = await chat.send(conversation.id, value, ids, announcement, reply?.id, kinds, plus ? effect : undefined);
      bursts.play(msg);
      setEffect(undefined);
      setVoice(undefined);
      setLanguage("");
      setReply(undefined);
      stickToBottom.current = true;
      setMessages((prev) => (prev && !prev.some((m) => m.id === msg.id) ? [...prev, msg] : prev));
      setText("");
      uploads.clear();
      setAnnouncement(false);
      onChanged();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setSending(false);
    }
  }

  return (
    <>
{!hideHeader && (
      <header ref={header} className="relative z-10 flex shrink-0 items-center gap-1 border-b border-line bg-surface px-2 py-3 sm:gap-3 sm:px-5">
        <button onClick={onBack} title="К списку чатов" aria-label="К списку чатов"
          className="grid size-9 shrink-0 place-items-center rounded-full bg-muted text-fg hover:bg-brand/15">
          <ArrowLeft size={19} />
        </button>
        <Avatar userId={conversation.other_user_id} online={seen?.online} name={conversation.title} group={conversation.kind === "group"} />
        <div className="min-w-0 flex-1">
          <p className="truncate font-semibold">{conversation.title}</p>
          <p className={`text-xs ${typing || seen?.online ? "text-brand-text" : "text-fg-soft"}`}>
            {typing ? `${typing} печатает…` : conversation.kind === "group" ? `Участников: ${people.length + 1} · в сети: ${online}`
              : conversation.kind === "support" ? "Поддержка" : conversation.kind === "deal" && !seen ? "Переговоры по заявке" : lastSeen(seen)}
          </p>
        </div>
        {conversation.kind === "group" && (
          <button aria-label="Участники группы" title="Участники группы" className="rounded-xl p-2 text-fg-soft hover:bg-muted"
            onClick={() => { void members.reload(); setSearch(false); setShowMembers(!showMembers); }}><Users size={19} /></button>
        )}
        {(plus || messages?.some(m => m.effect && !m.deleted)) && <MotionToggle off={bursts.off} toggle={bursts.toggle} />}
        <button aria-label="Поиск по сообщениям" title="Поиск по сообщениям" className="rounded-xl p-2 text-fg-soft hover:bg-muted" onClick={() => { setShowMembers(false); setSearch(!search); }}><Search size={19} /></button>
        <button aria-label={conversation.muted ? "Включить уведомления чата" : "Отключить уведомления чата"}
          title={conversation.muted ? "Включить уведомления чата" : "Отключить уведомления чата"}
          className="rounded-xl p-2 text-fg-soft hover:bg-muted"
          onClick={() => chat.mute(conversation.id, !conversation.muted).then(onChanged).catch(err => setError(errorText(err)))}>
          {conversation.muted ? <BellOff size={19} /> : <Bell size={19} />}
        </button>
        {(showMembers || search) && (
          <div className="absolute right-2 top-full flex max-h-[min(60dvh,28rem)] w-[min(23rem,calc(100%-1rem))] flex-col rounded-2xl border border-line bg-surface p-3 shadow-xl">
            <div className="mb-2 flex items-center justify-between pl-1 text-sm font-semibold">
              {search ? "Поиск по сообщениям" : "Участники группы"}
              <button aria-label="Закрыть" className="rounded-full p-1.5 hover:bg-muted" onClick={() => { setShowMembers(false); setSearch(false); }}><X size={16} /></button>
            </div>
            {search ? <MessageSearch id={conversation.id} /> : (
        <ul className="space-y-3 overflow-y-auto px-1 text-sm">
          {user && <li className="text-sm text-fg-soft">{user.first_name} {user.last_name} · вы</li>}
          {people.map(person => (
            <li key={person.id} className="flex items-center gap-3">
              <Avatar userId={person.id} name={person.name} online={presence[person.id]?.online} />
              <div>
                <p className="font-medium">{person.name}</p>
                <p className="text-xs text-fg-soft">{presence[person.id]?.at ? lastSeen(presence[person.id]) : "Нет данных об активности"}</p>
              </div>
            </li>
          ))}
        </ul>
            )}
          </div>
        )}
      </header>
      )}
      {conversation.kind === "deal" && <DealBar responseId={conversation.id} />}

      {conversation.pinned && (
        <div className="shrink-0 border-b border-line bg-surface px-3 py-1.5 text-sm sm:px-5">
          <div className="flex items-center gap-2">
            <button type="button" className="flex min-w-0 flex-1 items-center gap-2.5 rounded-lg py-1 text-left hover:bg-muted"
              aria-expanded={expandedPin === conversation.pinned.id} aria-label="Закреплённое объявление"
              onClick={() => setExpandedPin(expandedPin === conversation.pinned?.id ? undefined : conversation.pinned?.id)}>
              <Pin size={16} className="shrink-0 text-brand-text" />
              <span className="min-w-0 flex-1 truncate border-l-2 border-brand pl-2.5">
                <strong className="mr-2 text-xs text-brand-text">Объявление</strong>
                {expandedPin === conversation.pinned.id ? conversation.pinned.author_name : conversation.pinned.text || "Вложение"}
              </span>
              <ChevronDown size={15} className={expandedPin === conversation.pinned.id ? "rotate-180" : ""} />
            </button>
            {isTeacher && <button aria-label="Открепить" title="Открепить" className="rounded-full p-2 text-fg-soft hover:bg-muted"
              onClick={() => chat.unpin(conversation.id).then(onChanged).catch(err => setError(errorText(err)))}><PinOff size={16} /></button>}
          </div>
          {expandedPin === conversation.pinned.id && <div className="max-h-[25dvh] overflow-y-auto whitespace-pre-wrap px-9 py-2 [overflow-wrap:anywhere]">
            <Linkified text={conversation.pinned.text} />
            {conversation.pinned.attachments.map(a => <button key={a.id} className="block text-brand-text underline"
              onClick={async () => {
                const fresh = await chat.attachment(conversation.id, a.id);
                if (fresh.url) window.open(fresh.url, "_blank", "noopener");
              }}>{a.filename}</button>)}
          </div>}
        </div>
      )}

      <div className="relative flex min-h-0 flex-1 flex-col">
      <div ref={scroller} onWheel={() => setActions(undefined)} onTouchMove={() => setActions(undefined)} onScroll={e => {
        const el = e.currentTarget;
        stickToBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60;
      }} className="min-h-0 flex-1 overflow-y-auto px-3 py-4 sm:px-5">
        {!messages && !error && <Spinner />}
        {hasMore && messages && messages.length > 0 && (
          <div className="mb-3 text-center">
            <button onClick={loadOlder} className="text-sm text-brand-text hover:underline">
              Показать более ранние
            </button>
          </div>
        )}
        {messages?.length === 0 && <p className="text-center text-sm text-fg-soft">Сообщений пока нет — напишите первым.</p>}
        <div className="mx-auto max-w-4xl space-y-2">
          {messages?.map((m, i) => {
            const mine = m.author_id === user?.id;
            const prev = messages[i - 1];
            const newDay = !prev || !sameDay(new Date(prev.created_at), new Date(m.created_at));
            const showAuthor = conversation.kind === "group" && !mine && (newDay || prev.author_id !== m.author_id);
            return (
              <Fragment key={m.id}>
                {newDay && (
                  <p className="mx-auto my-3 w-fit rounded-full bg-surface/80 px-3 py-1 text-center text-xs text-fg-soft">{fmtDate(m.created_at, { day: "numeric", month: "long" })}</p>
                )}
                {m.is_system ? (
                  <p className="mx-auto max-w-[90%] rounded-xl bg-muted px-3 py-1.5 text-center text-sm text-fg-soft">
                    {m.text} <span className="text-[11px]">{fmtTime(m.created_at)}</span>
                  </p>
                ) : (
                <div className={`group flex ${mine ? "justify-end" : "justify-start"}`}>
                  <div
                    onContextMenu={e => {
                      if (m.deleted || window.getSelection()?.toString() || (e.target as HTMLElement).closest("a,button,img")) return;
                      e.preventDefault();
                      openMenu(m, e.currentTarget.querySelector("button[data-actions]") ?? e.currentTarget);
                    }}
                    className={`relative min-w-0 max-w-[85%] rounded-[18px] px-3.5 py-2 text-[15px] shadow-xs sm:max-w-[74%] ${mine ? "rounded-br-sm" : "rounded-bl-sm"} ${
                      m.deleted
                        ? "border border-dashed border-line text-fg-soft italic"
                        : m.is_announcement
                          ? "border border-brand/40 bg-brand/10"
                          : mine
                            ? "bg-brand/15 text-fg"
                            : "bg-surface"
                    }`}
                  >
                    {!m.deleted && m.effect && bursts.active.includes(m.id) && <Burst effect={m.effect} />}
                    {showAuthor && <p className="mb-0.5 text-xs font-semibold text-brand-text">{m.author_name}</p>}
                    {m.is_announcement && !m.deleted && <p className="mb-0.5 text-xs font-semibold text-brand-text">Объявление</p>}
                    {m.reply && <blockquote className="mb-1.5 truncate rounded-md border-l-2 border-brand bg-brand/10 px-2 py-1 text-sm">
                      <strong className="block text-xs">{m.reply.author_name}</strong>{m.reply.text}
                    </blockquote>}
                    <div className="flex flex-wrap items-end gap-x-3">
                    {m.text && <MessageBody text={m.text} />}
                    {m.attachments.length > 0 && (
                      <div className="mt-1.5 w-full space-y-1.5">
                        {m.attachments.map((a) => (
                          a.kind === "voice" && a.url ? <VoicePlayer size={a.size} key={a.id} src={a.url}
                            refresh={async () => (await chat.attachment(conversation.id, a.id)).url} /> :
                          <AttachmentView
                            key={a.id}
                            att={a}
                            dark={false}
                            getFresh={() => chat.attachment(conversation.id, a.id)}
                          />
                        ))}
                      </div>
                    )}
                    <div className={`ml-auto flex flex-wrap items-center gap-1 ${!m.deleted && Object.keys(m.reactions?.counts ?? {}).length ? "mt-1.5 w-full" : ""}`}>
                      {!m.deleted && <ReactionCounts value={m.reactions} choose={plus && conversation.can_write ? emoji => react(m, emoji) : undefined} />}
                      <div className="ml-auto flex items-center justify-end gap-1 text-[11px] leading-4 text-fg-soft">
                      {m.edited_at && !m.deleted && <span>изменено</span>}
                      <time>{fmtTime(m.created_at)}</time>
                      {mine && !m.deleted && <Receipt message={m} members={people} />}
                      </div>
                    </div>
                    </div>
                    {!m.deleted && <button type="button" data-actions aria-label="Действия с сообщением"
                      className={`absolute top-1/2 grid size-7 -translate-y-1/2 place-items-center rounded-full text-fg-soft transition-opacity hover:bg-surface hover:shadow-sm focus-visible:opacity-100 group-hover:opacity-100 [@media(hover:hover)]:opacity-0 ${mine ? "right-full mr-1.5" : "left-full ml-1.5"}`}
                      onClick={e => openMenu(m, e.currentTarget)}><MoreHorizontal size={17} /></button>}
                  </div>
                </div>
                )}
              </Fragment>
            );
          })}
        </div>
        <div ref={bottom} className="h-px" />
      </div>
      {below && <button onClick={() => bottom.current?.scrollIntoView({ block: "nearest" })} className="absolute bottom-2 right-4 flex items-center gap-1 rounded-full border border-line bg-surface px-3 py-2 text-xs text-brand-text shadow-md">
        <ArrowDown size={14} /> Вниз {conversation.unread || ""}
      </button>}
      </div>
      {actions && <div ref={menu} role="group" aria-label="Действия" style={plus && conversation.can_write && !deleting ? {width:"min(16rem, calc(100vw - 1rem))"} : undefined} className="fixed z-50 max-h-[calc(100dvh-1rem)] w-48 overflow-y-auto rounded-2xl border border-line bg-surface p-1.5 text-sm shadow-xl [&_button]:flex [&_button]:w-full [&_button]:items-center [&_button]:gap-3 [&_button]:rounded-xl [&_button]:px-3 [&_button]:py-2.5 [&_button:hover]:bg-muted">
        {deleting ? <>
          <button className="text-danger" onClick={() => removeMessage("me")}>Удалить у меня</button>
          {actions.author_id === user?.id && <button className="text-danger" onClick={() => removeMessage("all")}>Удалить у всех</button>}
          <button onClick={() => setActions(undefined)}>Отмена</button>
        </> : <>
          {plus && conversation.can_write && <ReactionBar mine={messages?.find(m=>m.id===actions.id)?.reactions?.mine} choose={emoji => react(actions, emoji)} />}
          {actions.author_id === user?.id && <div className="border-b border-line px-3 py-2 text-xs">
            <Receipt message={actions} members={people} expanded />
          </div>}
          {conversation.can_write && <button onClick={() => { setEdit(undefined); setReply(actions); setActions(undefined); input.current?.focus(); }}><Reply size={16} /> Ответить</button>}
          {actions.text && <button onClick={() => {
            void navigator.clipboard.writeText(actions.text).catch(() => setError("Не удалось скопировать сообщение"));
            setActions(undefined);
          }}><Copy size={16} /> Копировать</button>}
          {actions.author_id === user?.id && <>
            {conversation.can_write && !recording && actions.text && <button onClick={() => { setEdit(actions); setActions(undefined); input.current?.focus(); }}><Pencil size={16} /> Изменить</button>}
          </>}
          <button className="text-danger" onClick={() => setDeleting(true)}><Trash2 size={16} /> Удалить</button>
        </>}
      </div>}

      {error && (
        <div className="px-4 pb-2">
          <Alert>{error}</Alert>
        </div>
      )}
      {conversation.can_write ? (
        <form onSubmit={submit} className="mx-auto w-full max-w-[58rem] px-2 pb-3 pt-1 sm:px-5 sm:pb-5">
          <fieldset disabled={sending} className="relative min-w-0 rounded-3xl border border-line bg-surface p-1.5 shadow-sm focus-within:border-brand/50">
          {edit && <div className="flex items-center gap-2 px-3 py-1 text-sm text-brand-text">
            <Pencil size={15} /> Редактирование
            <button type="button" className="ml-auto" aria-label="Отменить изменение" onClick={() => setEdit(undefined)}><X size={18} /></button>
          </div>}
          {!edit && reply && <div className="mx-3 mb-1 mt-2 flex items-center gap-2 rounded-lg border-l-[3px] border-brand bg-brand/10 px-3 py-1.5 text-sm">
            <div className="min-w-0 flex-1"><strong className="text-brand-text">{reply.author_name}</strong><p className="truncate">{reply.text || "Вложение"}</p></div>
            <button type="button" aria-label="Отменить ответ" onClick={() => setReply(undefined)}><X size={18} /></button>
          </div>}
          {!edit && announcement && <div className="mb-1 flex items-center gap-2 rounded-2xl bg-brand/10 px-3 py-2 text-xs font-medium text-brand-text">
            <Megaphone size={16} />Закрепить для группы
            <button type="button" className="ml-auto" aria-label="Отменить объявление" onClick={() => setAnnouncement(false)}><X size={16} /></button>
          </div>}
          {!edit && uploads.items.length > 0 && <div className="mb-1 grid max-h-[24dvh] gap-1 overflow-y-auto sm:grid-cols-2">
            {uploads.items.map(u => <DraftFile key={u.key} item={u} remove={() => uploads.remove(u.key)} toggle={() => uploads.toggle(u.key)} />)}
          </div>}
          {language && !edit && <div className="mx-2 mt-1 flex items-center gap-2 text-xs text-fg-soft">
            <select aria-label="Язык блока кода" className="h-7 rounded-lg border border-line bg-surface pl-2" value={language} onChange={e=>setLanguage(e.target.value)}>
              {codeLanguages.map(l=><option key={l}>{l}</option>)}
            </select>
            <span>Блок кода</span>
            <button type="button" aria-label="Снять форматирование кода" className="ml-auto p-1" onClick={()=>setLanguage("")}><X size={15}/></button>
          </div>}
          <div className="flex items-center gap-1.5">
            {recording ? <Recorder done={(file,send) => { setVoice(file); setRecording(false); if(send) void sendMessage(file); }} cancel={() => setRecording(false)}
              error={msg => { setError(msg); setRecording(false); }} /> : <>
            {!edit && voice ? <VoiceDraft file={voice} discard={() => setVoice(undefined)} /> : <>
            {!edit && <ToolMenu disabled={uploads.items.length >= 10} onFiles={uploads.add} onCode={()=>{setLanguage(language||"Python"); input.current?.focus();}}
              onAnnouncement={isTeacher && conversation.kind === "group" ? () => setAnnouncement(true) : undefined} />}
            <textarea
              onPaste={e => {
                if (edit || !e.clipboardData.files.length) return;
                e.preventDefault();
                const files = Array.from(e.clipboardData.files);
                uploads.add(files, files.every(f => /^image\/(png|jpeg|webp|gif)$/.test(f.type)) ? "photo" : "file");
              }}
              ref={input}
              readOnly={sending}
              rows={1}
              value={edit?.text ?? text}
              maxLength={language && !edit ? 3992-language.length : 4000}
              onChange={(e) => {
                if (edit) { setEdit({ ...edit, text: e.target.value }); return; }
                setText(e.target.value);
                if (e.target.value && Date.now() - lastTyping.current > 2200) {
                  lastTyping.current = Date.now();
                  void chat.typing(conversation.id).catch(() => {});
                }
              }}
              onKeyDown={(e) => {
                if (e.key === "Escape") { if (edit) setEdit(undefined); else setReply(undefined); }
                if (e.key === "Enter" && (!language || edit || e.metaKey || e.ctrlKey) && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  e.currentTarget.form?.requestSubmit();
                }
              }}
              placeholder={language && !edit ? "Вставьте код…" : "Сообщение…"}
              aria-label="Сообщение"
              spellCheck={!language} className={language && !edit ? "my-1 min-h-24 max-h-64 min-w-0 flex-1 resize-y rounded-xl bg-code-panel p-3 font-mono text-[13px] text-code-label" : "max-h-40 min-h-9 min-w-0 flex-1 [field-sizing:content] resize-none bg-transparent px-1 py-1.5 text-[15px] outline-none"}
            />
            <ToolMenu emoji onPick={insertEmoji} />
            </>}
            {plus && !edit && (effect || voice || text.trim() || uploads.items.length > 0) && <EffectPicker muted={bursts.off} effect={effect} select={setEffect} />}
            {!edit && !language && !voice && !text.trim() && !uploads.items.length ? <RecordButton start={() => { setError(undefined); setRecording(true); }} /> :
            <button type="submit" aria-label={edit ? "Сохранить" : "Отправить"}
              className="chat-composer-button bg-brand text-on-brand transition-colors hover:bg-brand-strong disabled:bg-muted disabled:text-fg-soft"
              disabled={sending || (edit ? !edit.text.trim() : uploads.busy || uploads.items.some(u => u.error) || (!voice && !text.trim() && !uploads.ids.length))}>
              {edit ? <Check size={20} /> : <Send size={20} />}
            </button>}
            </>}
          </div>
          </fieldset>
        </form>
      ) : (
        <p className="border-t border-line bg-surface p-4 text-center text-sm text-fg-soft">
          В этот чат больше нельзя писать — история сохранена.
        </p>
      )}
    </>
  );
}

function MessageSearch({ id }: { id: string }) {
  const [query, setQuery] = useState("");
  const [term, setTerm] = useState("");
  useEffect(() => {
    const timer = setTimeout(() => setTerm(query.trim()), 250);
    return () => clearTimeout(timer);
  }, [query]);
  return <>
    <input autoFocus type="search" aria-label="Текст сообщения" maxLength={200} value={query} onChange={e => setQuery(e.target.value)}
      placeholder="Слово или фраза" className="w-full rounded-xl bg-muted px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-brand/40" />
    {term && <Results key={term} id={id} term={term} />}
  </>;
}

function Results({ id, term }: { id: string; term: string }) {
  const results = useLoad(() => chat.messages(id, undefined, term), [id, term]);
  return <div className="mt-2 divide-y divide-line overflow-y-auto text-sm">
    {results.error && <Alert>{results.error}</Alert>}
    {results.data?.length === 0 && <p className="p-2">Совпадений нет</p>}
    {results.data?.length === 50 && <p>Показаны последние 50 совпадений</p>}
    {results.data?.map(m => <div key={m.id} className="p-2">
      <div className="text-xs text-fg-soft">{m.author_name} · {fmtDate(m.created_at)} {fmtTime(m.created_at)}</div>
      <p className="whitespace-pre-wrap break-words">{m.text}</p>
    </div>)}
  </div>;
}
