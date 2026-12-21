"use client";

import { Advertising } from "@/components/rsya";

import { ChevronDown, Sparkle, PanelLeftClose, PanelLeftOpen } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";

import { ConsentGate } from "@/components/consent-gate";
import { HeaderRoleSwitch, MessagesButton, NotificationBell, UserMenu } from "@/components/header-menus";
import { HeaderSearch } from "@/components/header-search";
import { useDashboardTheme, useSkin } from "@/lib/theme";
import { usePlusStyle } from "@/components/person-avatar";
import { PlusPromo } from "@/components/plus-offer";
import { PetProvider } from "@/components/pets";
import { HeaderSnow } from "@/components/header-snow";
import { PromoBanner } from "@/components/promo-banner";
import { Logo } from "@/components/ui";
import { APP_VERSION } from "@/lib/version";
import { chat, CHAT_READ, type Conversation, support } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { LessonPath } from "@/lib/lesson-nav";
import { navFor } from "@/lib/navigation";
import { useRealtime } from "@/lib/realtime";

export default function DashboardLayout({ children }: LayoutProps<"/dashboard">) {
  const auth = useAuth();
  const router = useRouter();
  const pathname = usePathname();
  const [lessonPath, setLessonPath] = useState("");
  const sectionPath = lessonPath === pathname ? "/dashboard/module-lessons" : pathname;
  const [menuOpen, setMenuOpen] = useState(false);
  // Свёрнутое меню (только иконки) — на широком экране; запоминается в браузере.
  const [collapsed, setCollapsed] = useState(readCollapsed);
  // Какие аккордеон-разделы меню открыты вручную; раздел текущей страницы открыт всегда при заходе.
  const [openSections, setOpenSections] = useState<Record<string, boolean>>({});
  const chats = useConversations(auth.status === "authenticated", pathname);
  const role = auth.activeRole;
  const plus = usePlusStyle(auth.user?.id);
  useDashboardTheme(plus ? auth.user?.id : undefined);
  const skin = useSkin();
  const supportBadge = useSupportBadge(auth.status === "authenticated", role === "admin" || role === "moderator", pathname);

  useEffect(() => {
    if (auth.status === "anonymous") router.replace("/login");
  }, [auth.status, router]);

  if (auth.status !== "authenticated") {
    return (
      <div className="grid flex-1 place-items-center">
        <span className="h-8 w-8 animate-spin rounded-full border-2 border-brand border-r-transparent" />
      </div>
    );
  }

  const roles = role ? [role] : [];
  const hasRoleSwitch = auth.availableRoles.length > 1;
  const nav = navFor(roles);
  const badges = { chats: chats.list?.filter((c) => c.unread > 0).length ?? 0, support: supportBadge };

  return (
    <div className="workspace flex flex-1 flex-col">
      <PromoBanner enabled={role === "student"} />
      <header className="sticky top-0 z-20 border-b border-line bg-surface/90 backdrop-blur">
        {!skin && <HeaderSnow />}
        <div className="relative z-10 flex h-16 items-center gap-1.5 px-3 sm:h-18 sm:gap-3 sm:px-6">
          <button
            className="cursor-pointer rounded-lg p-2 text-fg-soft hover:bg-muted lg:hidden"
            aria-label="Меню"
            onClick={() => setMenuOpen((v) => !v)}
          >
            <svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.8">
              <path d="M3 5h14M3 10h14M3 15h14" strokeLinecap="round" />
            </svg>
          </button>
          <button
            className="hidden cursor-pointer rounded-lg p-2 text-fg-soft transition-colors hover:bg-muted hover:text-fg lg:block"
            aria-label={collapsed ? "Развернуть меню" : "Свернуть меню"}
            title={collapsed ? "Развернуть меню" : "Свернуть меню"}
            aria-expanded={!collapsed}
            onClick={() => {
              setCollapsed(!collapsed);
              saveCollapsed(!collapsed);
            }}
          >
            {collapsed ? <PanelLeftOpen size={20} strokeWidth={1.8} /> : <PanelLeftClose size={20} strokeWidth={1.8} />}
          </button>
          <div className="ml-0.5 flex shrink-0 items-center gap-1.5 sm:ml-4">
            <Logo compact />
            {plus && (
              <Link href="/dashboard/plus" aria-label="Настроить Plus" title="Настроить Plus"
                onClick={() => setMenuOpen(false)}
                className="hidden min-h-6 translate-y-[3px] items-center hover:brightness-105 sm:inline-flex">
                <span className="plus-label rounded-full px-1.5 text-[11px] leading-[14px]">Plus</span>
              </Link>
            )}
          </div>
          <div className={hasRoleSwitch ? "contents sm:flex sm:min-w-0 sm:flex-1 sm:items-center sm:gap-3 md:justify-center md:max-lg:[&_kbd]:hidden" : "contents"}>
            <HeaderSearch key={role} roles={roles} className={hasRoleSwitch ? "md:max-w-md" : ""} />
            <HeaderRoleSwitch variant="inline" />
          </div>
          <div className="flex items-center">
            <MessagesButton conversations={chats.list} failed={chats.failed} reload={chats.reload} />
            <NotificationBell />
          </div>
          <UserMenu />
        </div>
        <HeaderRoleSwitch variant="bar" />
      </header>

      <div className="flex flex-1">
        <aside
          className={`${menuOpen ? "flex" : "hidden"} fixed inset-x-0 top-16 bottom-0 z-10 flex-col overflow-y-auto border-r border-line bg-surface p-3 sm:top-18 lg:sticky lg:flex lg:h-[calc(100dvh-4.5rem-1px)] lg:shrink-0 lg:transition-[width] ${hasRoleSwitch ? "max-sm:top-28" : ""} ${collapsed ? "lg:w-[4.25rem] lg:px-2.5" : "lg:w-64"}`}
        >
          <nav className="space-y-1.5">
            {nav.map((section, si) => {
              // Верхние пункты без заголовка (Дашборд, Сообщения) — всегда на виду.
              if (!section.title) {
                return (
                  <div key={`top-${si}`} className="space-y-1 pb-2.5">
                    {section.items.map((item) => {
                      const Icon = item.icon;
                      const count = item.badge ? badges[item.badge] : 0;
                      const active = isActive(sectionPath, item.href);
                      const tip = collapsed ? `${item.title}${count ? ` (${count})` : ""}` : undefined;
                      return (
                        <Link
                          key={item.href}
                          aria-current={active ? "page" : undefined}
                          href={item.href}
                          title={tip}
                          onClick={() => setMenuOpen(false)}
                          className={`flex cursor-pointer items-center gap-3.5 rounded-xl px-3.5 py-3 text-sm font-medium transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-brand/40 ${collapsed ? "lg:justify-center lg:px-0" : ""} ${
                            active
                              ? "bg-brand/12 font-semibold text-brand-text"
                              : "text-fg hover:bg-muted/75"
                          }`}
                        >
                          <span className="relative shrink-0">
                            <Icon size={19} strokeWidth={1.8} className={active ? "text-brand-text" : "text-fg-soft"} aria-hidden />
                            {count > 0 && collapsed && (
                              <span className="absolute -top-1 -right-1 h-2 w-2 rounded-full bg-brand ring-2 ring-surface" />
                            )}
                          </span>
                          <span className={`min-w-0 flex-1 truncate ${collapsed ? "lg:sr-only" : ""}`}>{item.title}</span>
                          {count > 0 && (
                            <span className={`grid h-5 min-w-5 place-items-center rounded-full bg-brand px-1.5 text-[11px] font-semibold text-on-brand ${collapsed ? "lg:hidden" : ""}`}>
                              {count}
                            </span>
                          )}
                        </Link>
                      );
                    })}
                  </div>
                );
              }

              const SectionIcon = section.icon ?? section.items[0].icon;
              const hasActive = section.items.some((item) => item.ready && isActive(sectionPath, item.href));
              const sectionBadge = section.items.reduce((acc, it) => acc + (it.badge ? badges[it.badge] : 0), 0);
              const isOpen = openSections[section.title] ?? hasActive;

              const toggleSection = () => {
                if (collapsed) {
                  setCollapsed(false);
                  saveCollapsed(false);
                  setOpenSections((prev) => ({ ...prev, [section.title!]: true }));
                  return;
                }
                setOpenSections((prev) => ({ ...prev, [section.title!]: !isOpen }));
              };

              return (
                <div
                  key={section.title}
                  className={`rounded-2xl transition-colors ${!collapsed && isOpen ? "bg-muted/60 p-1" : ""}`}
                >
                  <button
                    type="button"
                    onClick={toggleSection}
                    aria-expanded={!collapsed && isOpen}
                    title={collapsed ? section.title : undefined}
                    className={`flex w-full cursor-pointer items-center gap-3.5 rounded-xl px-3.5 py-3 text-left text-sm font-medium transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-brand/40 ${collapsed ? "lg:justify-center lg:px-0" : ""} ${
                      hasActive && (collapsed || !isOpen)
                        ? "bg-brand/12 text-brand-text"
                        : "text-fg hover:bg-muted/75"
                    }`}
                  >
                    <span className="relative shrink-0">
                      <SectionIcon
                        size={19}
                        strokeWidth={1.8}
                        className={hasActive && (collapsed || !isOpen) ? "text-brand-text" : "text-fg-soft"}
                        aria-hidden
                      />
                      {sectionBadge > 0 && (!isOpen || collapsed) && (
                        <span className="absolute -top-1 -right-1 h-2 w-2 rounded-full bg-brand ring-2 ring-surface" />
                      )}
                    </span>
                    <span className={`min-w-0 flex-1 truncate ${collapsed ? "lg:sr-only" : ""}`}>{section.title}</span>
                    {!collapsed && (
                      <ChevronDown
                        size={16}
                        strokeWidth={1.8}
                        aria-hidden
                        className={`shrink-0 text-fg-soft transition-transform duration-150 ${isOpen ? "rotate-180" : ""}`}
                      />
                    )}
                  </button>

                  {!collapsed && isOpen && (
                    <div className="mt-0.5 space-y-0.5 px-1.5 pb-1.5">
                      {section.items.map((item) => {
                        const ItemIcon = item.icon;
                        const count = item.badge ? badges[item.badge] : 0;
                        const active = isActive(sectionPath, item.href);
                        return item.ready ? (
                          <Link
                            key={item.href}
                            aria-current={active ? "page" : undefined}
                            href={item.href}
                            onClick={() => setMenuOpen(false)}
                            className={`flex cursor-pointer items-center gap-3 rounded-xl py-2.5 pr-3 pl-5 text-sm transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-brand/40 ${
                              active
                                ? "bg-surface font-semibold text-brand-text shadow-2xs"
                                : "text-fg-soft hover:bg-surface/70 hover:text-fg"
                            }`}
                          >
                            <ItemIcon
                              size={16}
                              strokeWidth={1.8}
                              aria-hidden
                              className={`shrink-0 ${active ? "text-brand-text" : "text-fg-soft"}`}
                            />
                            <span className="min-w-0 flex-1 truncate">{item.title}</span>
                            {count > 0 && (
                              <span className="grid h-5 min-w-5 place-items-center rounded-full bg-brand px-1.5 text-[11px] font-semibold text-on-brand">
                                {count}
                              </span>
                            )}
                          </Link>
                        ) : (
                          <span
                            key={item.href}
                            className="flex cursor-default items-center gap-3 rounded-xl py-2.5 pr-3 pl-5 text-sm text-fg-soft/60"
                          >
                            <ItemIcon size={16} strokeWidth={1.7} aria-hidden className="shrink-0 opacity-60" />
                            <span className="min-w-0 flex-1 truncate">{item.title}</span>
                            <span className="rounded-md bg-surface/80 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-fg-soft">
                              скоро
                            </span>
                          </span>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}
          </nav>
          {skin && !collapsed && <div className="skin-scenery" aria-hidden />}
          <div className="mt-auto" />
          {plus && (
            <Link href="/dashboard/plus" title="Моя подписка Plus" aria-label="Моя подписка Plus"
              onClick={() => setMenuOpen(false)}
              aria-current={pathname === "/dashboard/plus" ? "page" : undefined}
              className={`plus-outline mt-3 inline-flex shrink-0 items-center justify-center gap-2 self-stretch rounded-full px-3 py-1.5 text-xs transition-shadow hover:shadow-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--plus-edge) ${collapsed ? "lg:size-10 lg:self-center lg:p-0" : ""}`}>
              <Sparkle size={16} aria-hidden />
              <span className={collapsed ? "lg:hidden" : ""}>Моя подписка Plus</span>
            </Link>
          )}
          {plus === null && !collapsed && (role === "student" || role === "teacher") && pathname !== "/dashboard/subscription" &&
            <div className="shrink-0 pt-5"><PlusPromo close={() => setMenuOpen(false)} /></div>}
          <div className={`px-3 pt-4 text-xs text-fg-soft uppercase ${collapsed ? "lg:hidden" : ""}`}>
            <p>© 2026 Тестматика</p>
            <p className="mt-0.5">Версия {APP_VERSION || "dev"}</p>
          </div>
        </aside>
        <main className="min-w-0 flex-1 overflow-x-clip p-4 sm:p-6 lg:p-8"><PetProvider key={auth.user?.id} id={plus ? auth.user?.id : undefined}><LessonPath.Provider value={setLessonPath}><Advertising free={plus === null}>{children}</Advertising></LessonPath.Provider></PetProvider></main>
        <ConsentGate />
      </div>
    </div>
  );
}

const COLLAPSED_KEY = "tm:sidebar-collapsed";

function readCollapsed(): boolean {
  try {
    return typeof window !== "undefined" && window.localStorage.getItem(COLLAPSED_KEY) === "1";
  } catch {
    return false;
  }
}

function saveCollapsed(value: boolean): void {
  try {
    window.localStorage.setItem(COLLAPSED_KEY, value ? "1" : "0");
  } catch {
    /* хранилище недоступно — просто не запомним */
  }
}

/** Чаты пользователя: для значка в меню и окна сообщений в шапке. */
function useConversations(enabled: boolean, pathname: string) {
  const [list, setList] = useState<Conversation[] | null>(null);
  const [failed, setFailed] = useState(false);
  const reload = useCallback(() => {
    if (!enabled) return;
    chat
      .conversations()
      .then((data) => {
        setList(data);
        setFailed(false);
      })
      .catch(() => setFailed(true));
  }, [enabled]);
  useEffect(() => {
    // Обновляем при смене страницы (например, после чтения чата).
    reload();
  }, [reload, pathname]);
  useEffect(() => {
    window.addEventListener(CHAT_READ, reload);
    return () => window.removeEventListener(CHAT_READ, reload);
  }, [reload]);
  useRealtime((e) => {
    if (e.type === "message" || e.type === "edited" || e.type === "deleted" || e.type === "refresh" || e.type === "reconnected") reload();
  });
  return { list, failed, reload };
}

/** Значок «Поддержки»: у поддержки — сколько обращений ждут ответа, у пользователя — сколько с непрочитанным ответом. */
function useSupportBadge(enabled: boolean, staff: boolean, pathname: string): number {
  const [counts, setCounts] = useState({ staff: 0, personal: 0 });
  const refresh = useCallback(() => {
    if (!enabled) return;
    (staff ? support.counts().then((c) => c.open) : support.mine().then((list) => list.filter((t) => t.unread > 0).length))
      .then((count) => setCounts((previous) => ({ ...previous, [staff ? "staff" : "personal"]: count })))
      .catch(() => {});
  }, [enabled, staff]);
  useEffect(() => {
    refresh();
  }, [refresh, pathname]);
  useRealtime((e) => {
    if (e.type === "message" || e.type === "refresh" || e.type === "reconnected") refresh();
  });
  return counts[staff ? "staff" : "personal"];
}

function isActive(pathname: string, href: string): boolean {
  return pathname === href || (href !== "/dashboard" && pathname.startsWith(`${href}/`));
}
