/* Allo 서비스 워커: 브라우저 푸시 수신 */
// 이미 열려 있던 탭도 바로 이 워커가 맡게 해서 알림을 눌렀을 때 그 탭에서 링크로 이동할 수 있게 한다
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

self.addEventListener("push", (event) => {
  let data = { title: "Allo", body: "", link: "/notifications" };
  try {
    data = { ...data, ...event.data.json() };
  } catch {}
  event.waitUntil(
    self.registration.showNotification(data.title, {
      body: data.body,
      icon: "/icon.svg",
      badge: "/icon.svg",
      data: { link: data.link },
      // 응답이 늦어 다시 보낸 같은 알림은 새로 쌓지 않고 바꿔 놓는다
      ...(data.tag ? { tag: data.tag } : {}),
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = new URL(event.notification.data?.link || "/", self.location.origin).href;
  event.waitUntil(
    // navigate는 이 워커가 맡은 탭에서만 되므로 그런 탭만 찾는다
    self.clients.matchAll({ type: "window" }).then((list) => {
      for (const c of list) {
        if (c.url.startsWith(self.location.origin) && "focus" in c) {
          // 알림 클릭 직후 잠깐만 포커스가 허용되므로 페이지 이동을 기다리지 않고 먼저 포커스한다.
          // 포커스 실패는 무시하고, 이동이 실패했을 때만 새 창으로 연다
          c.focus().catch(() => {});
          return c.navigate(url).catch(() => self.clients.openWindow(url));
        }
      }
      return self.clients.openWindow(url);
    }),
  );
});
