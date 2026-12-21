"use client";

import { CircleUserRound, Palette, PartyPopper, PawPrint, Sparkle } from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect } from "react";
import { usePlusStyle } from "@/components/person-avatar";
import { PetStudio } from "@/components/pets";
import { PlusStudio } from "@/components/plus-studio";
import { SolutionStudio } from "@/components/solution-effects";
import { ThemeGallery } from "@/components/theme-gallery";
import { Spinner } from "@/components/ui";
import { useAuth } from "@/lib/auth";

const tabs = [
  { id: "themes", label: "Темы", icon: Palette },
  { id: "personalization", label: "Аватар", icon: CircleUserRound },
  { id: "pet", label: "Питомец", icon: PawPrint },
  { id: "effects", label: "Эффекты", icon: PartyPopper },
];

export default function PlusPage() {
  return <Suspense fallback={<Spinner />}><PlusSettings /></Suspense>;
}

function PlusSettings() {
  const { user } = useAuth();
  const style = usePlusStyle(user?.id);
  const router = useRouter();
  const params = useSearchParams();
  const current = tabs.find(tab => tab.id === params.get("tab")) ?? tabs[0];

  useEffect(() => {
    if (style === null) router.replace("/dashboard");
  }, [router, style]);

  if (!user || !style) return <Spinner />;
  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <h1 className="flex items-center gap-2 text-xl font-semibold tracking-tight">
        ТестМатика
        <span className="plus-label inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-sm">
          <Sparkle size={15} /> Plus
        </span>
      </h1>
      <nav aria-label="Настройки Plus" className="grid grid-cols-4 gap-1 rounded-2xl border border-line bg-surface p-1">
        {tabs.map(({ id, label, icon: Icon }) => (
          <Link key={id} href={`/dashboard/plus?tab=${id}`} scroll={false}
            aria-current={current.id === id ? "page" : undefined}
            className={`flex min-w-0 flex-col items-center justify-center gap-1 rounded-xl py-2 text-[11px] font-medium sm:flex-row sm:gap-2 sm:text-sm ${current.id === id ? "plus-label" : "text-fg-soft hover:bg-muted"}`}>
            <Icon size={17} />{label}
          </Link>
        ))}
      </nav>
      {current.id === "themes" && <ThemeGallery userId={user.id} />}
      {current.id === "personalization" && <PlusStudio user={user} saved={style} key={user.id} />}
      {current.id === "pet" && <PetStudio />}
      {current.id === "effects" && <SolutionStudio />}
    </div>
  );
}
