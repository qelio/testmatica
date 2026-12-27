"use client";
import Image from "next/image";
import Link from "next/link";
import { useState } from "react";
import { FileSpreadsheet, ImageIcon, ScanSearch } from "lucide-react";
import { box, button, picked } from "@/components/learning/types";
import all from "./results.json";
import wall from "./wall.png";
import open from "./open.png";
import roads from "./roads.png";
import truth from "./truth.png";
import ip from "./ip.png";

import url from "./url.png";
import barrier from "./barrier.png";
const images = { wall, open, roads, truth, ip, url, barrier };
const titles = [
  "Робот · свободное поле",
  "Робот · перегородка",
  "Дороги между городами",
  "Логическая функция",
  "Продажи магазинов",
  "Числа в строках",
  "График процессов",
  "Адрес компьютера",
  "Пути автомата",
  "Адрес документа",
  "Температура",
  "Срок проекта",
];
const same = (a: string[], b: string[]) => a.length === b.length && a.every((s) => b.includes(s));

const exam = (r: (typeof all)[number]) => (r.exam === "oge" ? "ОГЭ" : "ЕГЭ") + " №" + r.number;

export function Examples() {
  const [index, pick] = useState(1);
  const [control, group] = useState(false);
  const results = control ? all.slice(8) : all.slice(0, 8);
  const correct = (k: "before" | "after") => results.filter((r) => same(r.expected, r[k])).length;
  const offset = control ? 8 : 0;
  const r = results[index];
  const img = images[r.file.split(".")[0] as keyof typeof images];
  return (
    <main className="mx-auto max-w-[1270px] space-y-3 p-3 text-xs text-fg md:p-6">
      <header className="flex flex-wrap items-center gap-3">
        <ScanSearch size={22} className="text-brand-text" />
        <h1 className="mr-auto text-lg font-semibold">ЕГЭ и ОГЭ · разбор вложений</h1>
        <Link className={button} href="/demo-learning/practice">
          Индивидуальные работы →
        </Link>
      </header>
      <section className={box + " flex flex-wrap items-center gap-4 p-3"}>
        <div className="mr-auto">
          <b>Qwen2.5-VL 7B и правила проверки</b>
          <p className="mt-1 text-fg-soft">
            Сохранённый локальный прогон · {results.length} задач · полное совпадение навыков
          </p>
        </div>
        {(["before", "after"] as const).map((k) => (
          <div key={k} className="border-l border-line pl-4">
            <p className="text-fg-soft">{k === "before" ? "Только условие" : "С вложением"}</p>
            <b className="text-base">
              {correct(k)} / {results.length}
            </b>
          </div>
        ))}
      </section>
      <div className="grid items-start gap-3 lg:grid-cols-[300px_minmax(0,1fr)_320px]">
        <aside className={box + " overflow-hidden"}>
          <div className="flex flex-wrap gap-1 p-2">
            {["Настройка · 8", "Контроль · 4"].map((name, i) => (
              <button
                key={name}
                aria-pressed={control === Boolean(i)}
                className={control === Boolean(i) ? picked : button}
                onClick={() => {
                  group(Boolean(i));
                  pick(0);
                }}
              >
                {name}
              </button>
            ))}
          </div>
          {results.map((s, i) => {
            const Icon = s.rows ? FileSpreadsheet : ImageIcon;
            return (
              <button
                key={s.file}
                aria-pressed={i === index}
                onClick={() => {
                  pick(i);
                }}
                className={
                  "flex w-full items-center gap-2 border-t border-line p-3 text-left hover:bg-muted " +
                  (i === index ? "bg-brand/10" : "")
                }
              >
                <Icon size={16} className="text-brand-text" />
                <span className="mr-auto">
                  <span className="block text-[11px] text-fg-soft">
                    {exam(s)} · {s.file}
                  </span>
                  <b>{titles[i + offset]}</b>
                </span>
                <span className={same(s.after, s.expected) ? "text-brand-text" : "text-fg-soft"}>
                  {same(s.after, s.expected) ? "Совпало" : "Сверить"}
                </span>
              </button>
            );
          })}
        </aside>
        <section className={box + " min-w-0 space-y-3 p-4"}>
          <p className="font-semibold text-brand-text">{exam(r)}</p>
          <h2 className="text-base font-semibold">{titles[index + offset]}</h2>
          <p className="text-sm leading-relaxed">{r.text}</p>
          <div className="overflow-auto rounded-lg border border-line">
            {img ? (
              <Image
                className="mx-auto max-h-72 w-auto max-w-full object-contain"
                src={img}
                alt={titles[index + offset]}
                unoptimized
              />
            ) : (
              <table className="w-full text-center">
                {r.rows?.map((row, i) => (
                  <tbody key={i}>
                    <tr>
                      {row.map((v, j) => (
                        <td key={j} className="border border-line p-2">
                          {v}
                        </td>
                      ))}
                    </tr>
                  </tbody>
                ))}
              </table>
            )}
          </div>
          <p className="text-fg-soft">{r.label}</p>
          {[
            ["Эталон", r.expected],
            ["Без файла", r.before],
            ["С файлом", r.after],
          ].map(([k, v]) => (
            <div className="grid grid-cols-[80px_1fr] gap-2 border-t border-line pt-2" key={String(k)}>
              <span className="text-fg-soft">{k}</span>
              <b>{(v as string[]).join(" · ") || "Нет подсказки"}</b>
            </div>
          ))}
        </section>
        <section className="min-w-0 space-y-3">
          <div className={box + " space-y-3 p-3"}>
            <h2 className="font-semibold">Автоматический разбор</h2>
            <div className="flex flex-wrap gap-1">
              {r.after.map((x) => (
                <b className="rounded-md bg-brand/10 px-2 py-1 text-brand-text" key={x}>
                  {x}
                </b>
              ))}
            </div>
            {r.note && <p>{r.note}</p>}
            <p className="text-fg-soft">{r.evidence}</p>
            <Link className={button + " inline-block"} href="/demo-learning/passports">
              Паспорта заданий →
            </Link>
          </div>
        </section>
      </div>
    </main>
  );
}
