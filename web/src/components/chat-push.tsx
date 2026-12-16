"use client";

import { Bell, BellRing } from "lucide-react";
import { useEffect, useState } from "react";
import { useAuth } from "@/lib/auth";
import { deviceOwner, disablePush, enablePush } from "@/lib/chat-push";

export function PushToggle() {
  const { user } = useAuth();
  const [enabled, setEnabled] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    if (!user || !("serviceWorker" in navigator) || !("PushManager" in window)) return;
    navigator.serviceWorker.getRegistration("/dashboard/chats").then(async (reg) => {
      const sub = await reg?.pushManager.getSubscription();
      setEnabled(!!sub && localStorage.getItem(deviceOwner) === user.id);
    }).catch(() => {});
  }, [user]);
  async function toggle() {
    if (!user || busy) return;
    setBusy(true);
    setError("");
    try {
      if (enabled) await disablePush();
      else await enablePush(user.id);
      setEnabled(!enabled);
    } catch (e) {
      setError(e instanceof Error && !(e instanceof DOMException) ? e.message : "Браузер не подключился к службе уведомлений. Проверьте разрешения и соединение.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="border-t border-line px-4 py-3 text-sm">
      <button type="button" aria-pressed={enabled} onClick={toggle} disabled={busy} className="flex w-full items-center gap-2 text-fg-soft hover:text-brand-text">
        {enabled ? <BellRing size={16} className="text-brand-text" /> : <Bell size={16} />}
        Уведомления браузера
        <span className="ml-auto text-xs font-semibold text-brand-text">{busy ? "…" : enabled ? "Вкл." : "Выкл."}</span>
      </button>
      {error && <p role="alert" className="mt-2 text-xs text-danger">{error}</p>}
    </div>
  );
}
