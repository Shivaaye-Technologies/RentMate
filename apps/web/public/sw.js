self.addEventListener("push", (event) => {
  let payload = {};
  try {
    payload = event.data ? event.data.json() : {};
  } catch {
    payload = { body: "You have a new RentMate update." };
  }
  const title = typeof payload.title === "string" ? payload.title.slice(0, 80) : "RentMate";
  const body = typeof payload.body === "string" ? payload.body.slice(0, 180) : "You have a new update.";
  const requestedTarget = typeof payload.url === "string" ? payload.url : "/";
  let target = "/";
  try {
    const parsedTarget = new URL(requestedTarget, self.location.origin);
    if (
      parsedTarget.origin === self.location.origin &&
      requestedTarget.startsWith("/") &&
      !requestedTarget.startsWith("//")
    ) {
      target = parsedTarget.pathname + parsedTarget.search + parsedTarget.hash;
    }
  } catch {
    target = "/";
  }
  event.waitUntil(
    self.registration.showNotification(title, {
      body,
      icon: "/favicon.svg",
      badge: "/favicon.svg",
      tag: typeof payload.tag === "string" ? payload.tag.slice(0, 100) : "rentmate-update",
      data: { url: target },
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const target =
    event.notification.data && typeof event.notification.data.url === "string"
      ? event.notification.data.url
      : "/";
  event.waitUntil(
    clients.matchAll({ type: "window", includeUncontrolled: true }).then((windows) => {
      for (const client of windows) {
        if ("focus" in client) {
          client.navigate(target);
          return client.focus();
        }
      }
      return clients.openWindow(target);
    }),
  );
});
