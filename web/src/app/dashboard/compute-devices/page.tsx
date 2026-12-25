"use client";
import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import { useLoad, errorText } from "@/lib/hooks";
import type { Device } from "@/components/compute/types";

const base = "/api/compute/v1/devices";
const btn = "rounded-lg border border-line px-3 py-2 hover:bg-muted";
export default function Devices() {
  const { data, error, reload } = useLoad(() => api<Device[]>(base));
  const [code, setCode] = useState(""),
    [name, setName] = useState("Мой Mac"),
    [busy, setBusy] = useState(false),
    [failure, setFailure] = useState("");
  useEffect(() => {
    const read = () => {
      const value = window.location.hash.slice(1);
      if (/^[a-f0-9]{64}$/.test(value)) setCode(value);
    };
    const id = setTimeout(read, 0);
    window.addEventListener("hashchange", read);
    return () => {
      clearTimeout(id);
      window.removeEventListener("hashchange", read);
    };
  }, []);
  async function act(device?: Device, action?: string) {
    if (busy || (action === "revoke" && !confirm("Отключить компьютер и отозвать его ключ?"))) return;
    setBusy(true);
    setFailure("");
    try {
      await api(base + (device ? "/" + device.id : ""), {
        method: "POST",
        body: device ? { action } : { fingerprint: code, name },
      });
      if (!device) {
        setCode("");
        window.history.replaceState(null, "", window.location.pathname);
      }
      await reload();
    } catch (e) {
      setFailure(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="mx-auto max-w-3xl space-y-4 text-sm">
      <h1 className="text-2xl font-semibold">ТестМатика ИИ-анализ</h1>
      <p>Откройте приложение на своём Mac и нажмите «Подключить». Сверьте код на обоих экранах.</p>
      {code && (
        <section className="space-y-3 rounded-xl border border-brand bg-surface p-4">
          <h2 className="font-semibold">Новый компьютер · {code.slice(0, 10).toUpperCase()}</h2>
          <p>Подтверждайте только свой код. Устройство получит доступ к кадрам ваших заявок.</p>
          <input
            aria-label="Название компьютера"
            className={btn + " mr-2 bg-surface"}
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={60}
          />
          <button
            className="rounded-lg bg-brand-fill px-3 py-2 text-on-brand"
            disabled={busy || !name.trim()}
            onClick={() => act()}
          >
            Код совпадает, подключить
          </button>
        </section>
      )}
      <div className="flex items-center justify-between">
        <b>Мои устройства</b>
        <button className={btn} onClick={reload}>
          Обновить
        </button>
      </div>
      {(error || failure) && (
        <p role="alert" className="text-danger">
          {error || failure}
        </p>
      )}
      {data?.length === 0 && <p>Нет подключённых компьютеров</p>}
      {data?.map((d) => (
        <div key={d.id} className="flex flex-wrap items-center gap-3 rounded-xl border border-line bg-surface p-4">
          <div className="mr-auto">
            <strong>
              {d.name} · {d.paused ? "Пауза" : d.chip || "Ожидание связи"}
            </strong>
            <p className="text-xs text-fg-soft">
              {d.network ? "Сеть и свои заявки" : "Только свои заявки"} ·{" "}
              {d.seen ? new Date(d.seen).toLocaleString("ru-RU") : "Нет сигнала"}
            </p>
          </div>
          <span title="Изменяется только в приложении на Mac">Автоприём · {d.auto?"включён":"выключен"}</span>
          <button className={btn} disabled={busy} onClick={() => act(d, d.paused ? "resume" : "pause")}>
            {d.paused ? "Возобновить" : "Пауза"}
          </button>
          <button className={btn + " text-danger"} disabled={busy} onClick={() => act(d, "revoke")}>
            Отозвать
          </button>
        </div>
      ))}
    </div>
  );
}
