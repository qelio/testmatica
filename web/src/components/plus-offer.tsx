"use client";

import { useState, type ReactNode } from "react";
import { ArrowRight, ChevronLeft, ChevronRight, Sparkle } from "lucide-react";
import Link from "next/link";
import { useAuth } from "@/lib/auth";
import { skins, themes } from "@/lib/plus-themes";
import { PersonAvatar } from "./person-avatar";
import { frames } from "./plus-studio";
import { PetArt, geckoMoods } from "./pet-art";
import { SolutionDemo } from "./solution-effects";
import { titles, type Effect } from "@/lib/solution-art";

export function PlusPromo({ close }: { close: () => void }) {
  return (
    <Link
      href="/dashboard/subscription"
      onClick={close}
      className="plus-sky group relative mt-auto block shrink-0 overflow-hidden rounded-2xl p-3.5 text-sm"
      aria-label="Узнать о ТестМатика Plus"
    >
      <strong className="flex items-center gap-1">
        <Sparkle size={15} />
        ТестМатика Plus
      </strong>
      <span className="mt-1 block max-w-28 text-xs leading-4">
        Геккон, темы и эффекты
      </span>
      <span className="mt-3 inline-flex items-center gap-1 rounded-full bg-(--plus-button) px-3 py-1.5 text-xs font-semibold text-(--plus-button-text)">
        Смотреть <ArrowRight size={13} />
      </span>
      <span
        aria-hidden
        className="absolute right-0 bottom-0 w-[40%] max-w-[92px] transition-transform group-hover:-translate-y-1 motion-reduce:transform-none"
      >
        <PetArt mood="idle" />
      </span>
    </Link>
  );
}

export function PlusHero({
  teacher,
  children,
}: {
  teacher: boolean;
  children: ReactNode;
}) {
  return (
    <section className="plus-sky relative isolate flex flex-col overflow-hidden rounded-3xl sm:flex-row sm:items-center">
      <div className="relative z-10 p-6 pb-0 sm:w-[57%] sm:p-8 lg:p-10">
        <h1 className="flex items-center gap-2 text-[clamp(1.6rem,3vw,2.65rem)] font-bold leading-tight tracking-tight">
          ТестМатика <span className="plus-logo">Plus</span>
        </h1>
        <p className="mt-3 max-w-sm text-sm leading-relaxed sm:text-base">
          {teacher
            ? "Больше возможностей для занятий и аналитики. А ещё свой геккон, темы и эффекты."
            : "Подружись с гекконом, выбери тему и запускай салют за верные ответы."}
        </p>
        {children}
      </div>
      <div
        aria-hidden
        className="plus-orbit pointer-events-none relative mx-auto w-[86%] max-w-[410px] sm:absolute sm:right-[2%] sm:w-[43%]"
      >
        <svg viewBox="0 0 400 270" className="w-full overflow-visible">
          <g fill="none" stroke="var(--fx-light)" strokeWidth="1.5">
            <ellipse
              cx="198"
              cy="142"
              rx="211"
              ry="81"
              transform="rotate(-17 198 142)"
              opacity=".8"
            />
            <ellipse
              cx="198"
              cy="142"
              rx="183"
              ry="119"
              transform="rotate(17 198 142)"
              opacity=".5"
            />
          </g>
          {[
            [62, 62, 1],
            [336, 79, 1.3],
            [104, 104, 0.45],
            [252, 36, 0.53],
            [25, 145, 0.7],
            [370, 180, 0.7],
            [285, 223, 0.52],
            [88, 232, 0.4],
            [145, 33, 0.6],
            [302, 103, 0.5],
          ].map(([x, y, r], i) => (
            <path
              key={i}
              transform={`translate(${x} ${y}) scale(${r})`}
              fill={i % 3 ? "var(--fx-light)" : "var(--plus-depth)"}
              d="M0 -16Q2 -2 14 0Q2 2 0 16Q-2 2 -14 0Q-2 -2 0 -16"
            />
          ))}
        </svg>
        <span className="absolute top-[1%] left-[14%] w-[68%]">
          <PetArt mood="idle" />
        </span>
      </div>
    </section>
  );
}

const scenes: Effect[] = [
  "wave",
  "fireworks",
  "pixel",
  "confetti",
  "rpg",
  "pet",
  "sound",
];
const emoji = ["❤️", "🔥", "👏", "😂", "👍", "🤯"];

function Sample({
  name,
  description,
  items,
  start = 0,
  render,
  wide = false,
}: {
  name: string;
  description: string;
  items: string[];
  start?: number;
  render: (i: number) => ReactNode;
  wide?: boolean;
}) {
  const [index, set] = useState(start);
  return (
    <article
      className={`min-w-0 overflow-hidden rounded-2xl border border-line bg-surface p-2 ${wide ? "sm:col-span-3" : "sm:col-span-2"}`}
    >
      <div className="relative isolate flex h-32 items-center justify-center overflow-hidden rounded-xl bg-(--fx-night)">
        {render(index)}
        {[-1, 1].map((d) => (
          <button
            type="button"
            key={d}
            aria-label={name + (d < 0 ? " — назад" : " — дальше")}
            onClick={() => set((index + d + items.length) % items.length)}
            className={`absolute top-1/2 grid size-8 -translate-y-1/2 cursor-pointer place-items-center rounded-full bg-surface/90 text-fg shadow-sm hover:bg-surface ${d < 0 ? "left-2" : "right-2"}`}
          >
            {d < 0 ? <ChevronLeft size={17} /> : <ChevronRight size={17} />}
          </button>
        ))}
        <span
          aria-live="polite"
          className="pointer-events-none absolute bottom-1.5 rounded-full bg-(--fx-night)/75 px-2.5 py-0.5 text-[11px] font-medium text-(--fx-light)"
        >
          {items[index]}
        </span>
      </div>
      <div className="px-2 pt-3 pb-2">
        <h3 className="font-semibold">{name}</h3>
        <p className="mt-1 text-[13px] leading-5 text-fg-soft">{description}</p>
      </div>
    </article>
  );
}

export function PlusSamples() {
  const { user } = useAuth();
  return (
    <section className="space-y-3">
      <h2 className="text-lg font-semibold">Что входит в Plus</h2>
      <div className="grid gap-3 sm:grid-cols-6">
        <Sample
          name="8 тем сайта"
          description="Цветущая сакура, неоновый город или далёкий космос — выбирай свой мир."
          items={skins.map((k) => themes[k].name)}
          render={(i) => (
            <div
              className="absolute inset-0 bg-cover bg-center"
              style={{ backgroundImage: `url(/plus/${skins[i]}.svg)` }}
            />
          )}
        />
        <Sample
          name="Свой геккон"
          description="Дай геккону имя и выбери его реакцию в награду за верный ответ."
          items={geckoMoods.map(([, label]) => label)}
          start={0}
          render={(i) => (
            <div className="plus-sky absolute inset-0 grid place-items-center">
              <div className="mb-5 w-24">
                <PetArt key={i} mood={geckoMoods[i][0]} />
              </div>
            </div>
          )}
        />
        <Sample
          name="Аватар и рамки"
          description="GIF или видео, семь рамок и кристалл Plus рядом с аватаром."
          items={frames.map((f) => f[1])}
          start={3}
          render={(i) => (
            <div className="plus-portrait absolute inset-0 grid place-items-center pb-5">
              <PersonAvatar
                name={user?.full_name ?? ""}
                url={user?.avatar_url}
                size={80}
                preview={{ frame: frames[i][0], motion: null }}
              />
            </div>
          )}
        />
        <Sample
          wide
          name="Эффекты решений"
          description="За верный ответ — салют, пиксельное сердце или один из пяти других эффектов."
          items={scenes.map((f) => titles[f])}
          render={(i) => <SolutionDemo key={i} effect={scenes[i]} />}
        />
        <Sample
          wide
          name="Реакции и эффекты в чате"
          description="Реагируй на сообщения и отправляй свои со звёздами, сердцами, огнём или конфетти."
          items={emoji.map((_, i) => `Реакция ${i + 1} из 6`)}
          render={(i) => (
            <div className="plus-sky absolute inset-0 grid place-items-center pb-5">
              <span className="relative rounded-2xl rounded-bl-sm bg-surface px-4 py-2 text-sm font-medium text-fg shadow-sm">
                Получилось! ✨
                <span
                  key={i}
                  className="absolute -right-3 -bottom-3 grid size-8 place-items-center rounded-full bg-surface text-lg shadow-md motion-safe:animate-[solution-pop_.4s_ease-out]"
                >
                  {emoji[i]}
                </span>
              </span>
            </div>
          )}
        />
      </div>
    </section>
  );
}
