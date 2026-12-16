import { chat } from "./api";

export const deviceOwner = "tm:chat-push";

export async function disablePush() {
  if (!("serviceWorker" in navigator) || !("PushManager" in window)) return;
  const registration = await navigator.serviceWorker.getRegistration("/dashboard/chats");
  const sub = await registration?.pushManager.getSubscription();
  if (sub) {
    await sub.unsubscribe();
    await chat.unsubscribe(sub.endpoint);
  }
  localStorage.removeItem(deviceOwner);
}

export async function enablePush(userId: string) {
  if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window))
    throw new Error("Этот браузер не поддерживает push-уведомления. Используйте HTTPS или localhost.");
  if (await Notification.requestPermission() !== "granted")
    throw new Error("Разрешите уведомления в настройках сайта в браузере.");
  const key = await chat.pushKey();
  await navigator.serviceWorker.register("/chat-push.js");
  const registration = await navigator.serviceWorker.ready;
  const existing = await registration.pushManager.getSubscription();
  const sub = existing ?? await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
  try {
    await chat.subscribe(sub.toJSON());
    localStorage.setItem(deviceOwner, userId);
  } catch (e) {
    await sub.unsubscribe();
    throw e;
  }
}
