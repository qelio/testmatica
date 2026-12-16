// В уведомлении нет имён и текста личной переписки.
self.addEventListener("push", (event) => {
  const { chat } = event.data.json();
  const url = "/dashboard/chats?c=" + encodeURIComponent(chat);
  event.waitUntil(self.registration.showNotification("ТестМатика", {
    body: "Новое сообщение в чате", tag: "chat-" + chat, data: { url },
  }));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = new URL(event.notification.data.url, self.location.origin).href;
  event.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((tabs) => {
    const tab = tabs.find((client) => client.url === url);
    return tab ? tab.focus() : self.clients.openWindow(url);
  }));
});
