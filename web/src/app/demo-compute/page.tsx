import { notFound } from "next/navigation";
import Console from "@/components/compute/console";
import type { Snapshot } from "@/components/compute/types";

function fixture(): Snapshot {
  const date = (seconds = 0) =>
    new Date(Date.UTC(2026, 11, 25, 11, 36, 12) + seconds * 1000).toISOString();
  const devices = [
    "Лаборатория 01",
    "Студия 02",
    "Кабинет 305",
    "Домашний Mac",
    "Студия 04",
    "Серверная 02",
    "Ноутбук 07",
    "Мини 08",
    "Студия 09",
    "Кабинет 210",
    "Домашний 11",
    "Мини 12",
  ].map((name, i) => ({
    name,
    id: "mac" + i,
    chip: ["M4 Pro", "M2 Max", "M3", "M1 Pro", "M4", "M3 Max"][i % 6],
    ram: [24, 32, 16, 16, 24, 36][i % 6],
    version: i < 9 ? "0.6.1" : "0.6.0",
    network: i !== 3 && i !== 10,
    auto: i % 3 !== 2,
    paused: i === 9,
    revoked: false,
    seen: date(i >= 10 ? -720 * i : -i - 1),
  }));
  const orders = ["8421", "8419", "8417", "8414", "8412", "8409"].map(
    (id, i) => ({
      id,
      scope: i === 1 ? "personal" : "network",
      created: date(-1200 - i * 1400),
      expires: date(60000),
      state: i === 5 ? "completed" : "open",
    }),
  );
  const units = orders.flatMap(({ id }, i) =>
    Array.from({ length: [36, 18, 24, 14, 9, 38][i] }, (_, j) => {
      const done = j < [23, 6, 19, 0, 0, 38][i],
        d = [[0, 1, 2], [3], [4, 5, 6], [], [], []][i][
          j - [23, 6, 19, 0, 0, 38][i]
        ],
        frames = 20 + ((j * 7) % 29);
      return {
        id: id + "-" + j,
        order: id,
        device: done
          ? "mac" + (i === 1 ? 3 : j % 7)
          : d != null
            ? "mac" + d
            : null,
        frames,
        checked: done ? frames : d != null ? 4 + (j % 10) : 0,
        tries: done || d != null ? 1 + (j % 17 === 2 ? 1 : 0) : 0,
        until: d != null ? date(104) : null,
        finished: done ? date(-100 - j * 41) : null,
      };
    }),
  );
  const counts = [
    32, 41, 85, 110, 67, 48, 31, 20, 14, 22, 11, 9, 12, 17, 29, 75, 124, 159,
    105, 117, 185, 158, 198, 134,
  ];
  const history = devices.flatMap((d, i) =>
    counts.map((n, j) => ({
      device: d.id,
      hour: date((j - 23) * 3600 - 2172),
      count: i >= 9 && j > 19 ? 0 : Math.round(n * (1 - i * 0.061)),
      ms: Math.round(n * (1 - i * 0.061)) * (3710 + i * 431),
    })),
  );
  return { at: date(), devices, orders, units, history };
}
export default function Demo() {
  if (process.env.NODE_ENV !== "development") notFound();
  return (
    <main className="mx-auto w-full max-w-[1440px] px-4 py-6 lg:px-8">
      <Console demo={fixture()} />
    </main>
  );
}
