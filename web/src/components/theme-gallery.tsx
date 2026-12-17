"use client";

import { Check, Palette, Undo2 } from "lucide-react";
import Link from "next/link";
import { skins, themes } from "@/lib/plus-themes";
import { setSkin, useSkin } from "@/lib/theme";

export function ThemeShortcut({ collapsed, close }: { collapsed: boolean; close: () => void }) {
  const skin = useSkin();
  return (
    <Link href="/dashboard/account#themes" onClick={close} title="Темы сайта"
      className={`mt-3 flex items-center gap-3 rounded-xl py-3 text-sm font-medium hover:bg-muted ${collapsed ? "justify-center" : "px-3.5"}`}>
      <Palette size={19} className="text-(--plus-text)" />
      {!collapsed && <>Темы сайта<span className="plus-label ml-auto rounded-full px-2 py-0.5 text-[11px]">{skin ? themes[skin].name : "Plus"}</span></>}
    </Link>
  );
}

export function ThemeGallery({ userId }: { userId: string }) {
  const skin = useSkin();
  return (
    <section id="themes" className="plus-studio scroll-mt-24 p-4 sm:p-5">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 font-semibold">Темы сайта <span className="plus-label rounded-full px-2 py-0.5 text-xs">Plus</span></h2>
        <button type="button" className="inline-flex cursor-pointer items-center gap-1 text-xs text-fg-soft hover:text-fg disabled:invisible" disabled={!skin} onClick={() => setSkin(userId)}>
          <Undo2 size={14} />Стандартная тема
        </button>
      </div>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {skins.map(id => (
          <button type="button" key={id} aria-pressed={id === skin} onClick={() => setSkin(userId, id)}
            className="theme-option cursor-pointer overflow-hidden rounded-xl border border-line bg-surface text-left hover:border-(--plus-edge)">
            <span className="block aspect-[2/1] bg-cover bg-center" style={{ backgroundImage: `url(/plus/${id}.svg)` }} />
            <span className="flex items-center justify-between px-3 py-2 text-sm font-medium">
              {themes[id].name}{skin === id && <Check size={16} className="text-(--plus-text)" />}
            </span>
          </button>
        ))}
      </div>
    </section>
  );
}
