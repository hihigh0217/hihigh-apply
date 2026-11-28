// FN-S03 푸시 받기 — 사이트의 서비스 워커(sw.js) 맨 아래에 한 줄로 붙인다:
//   importScripts("/addon/sw-push.js");
// 모두에게 가는 알림은 내용 없이 온다 → GET {apiBase}/push/recent 로 문구를 받아 띄운다.
// 한 사람에게 가는 알림(대기 → 확정)은 암호화된 내용이 함께 온다 → 그대로 띄운다.
// (아이폰은 푸시를 받고 알림을 안 띄우는 일이 반복되면 등록을 끊으므로, 못 받아도 기본 알림을 반드시 하나 띄운다)

// 알림 그림. icon = 알림 안의 손바닥(투명 배경 PNG), badge = 상태 표시줄의 작은 그림(흰색 실루엣 PNG).
// badge 에 색 있는 그림을 주면 안드로이드가 흰 네모로 그린다. 사이트 설정(icon · badge)으로 바꿀 수 있다.
const ADDON_ICON = "/icons/hihigh-notify.png";
const ADDON_BADGE = "/icons/hihigh-badge.png";
const ADDON_FALLBACK = { id: "hihigh-open-soon", title: "신청이 곧 시작돼요", body: "눌러서 활동을 확인해 주세요.", url: "/" };

async function addonRecent() {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4000);
  try {
    // API 주소 · 아이콘: 화면(addon.js)이 Cache 저장소에 적어 둔 값을 먼저 쓰고, 없으면 설정 파일을 받는다
    let config = null;
    try {
      const saved = await (await caches.open("hihigh-addon-config")).match("/__addon-config");
      if (saved) config = await saved.json();
    } catch {
      /* 아래에서 파일로 */
    }
    if (!config) config = await fetch("/addon/addon-config.json", { cache: "no-store", signal: controller.signal }).then((r) => r.json());
    const apiBase = String(config.apiBase || "").replace(/\/$/, "");
    const res = await fetch(`${apiBase}/push/recent`, { cache: "no-store", signal: controller.signal });
    const data = await res.json();
    return { icon: config.icon, badge: config.badge, list: Array.isArray(data.notifications) ? data.notifications : [] };
  } catch {
    return { list: [] };
  } finally {
    clearTimeout(timer);
  }
}

// 이미 띄운 알림 번호를 기억해, 다음 푸시 때 지난 알림을 다시 띄우지 않는다(서비스 워커는 Cache 저장소만 쓸 수 있다)
const ADDON_SHOWN = "hihigh-addon-shown";
async function addonNotShownYet(list) {
  try {
    const cache = await caches.open(ADDON_SHOWN);
    const fresh = [];
    for (const n of list) {
      const key = `/__shown/${encodeURIComponent(String(n.id))}`;
      if (await cache.match(key)) continue;
      await cache.put(key, new Response("1"));
      fresh.push(n);
    }
    const keys = await cache.keys();
    for (const old of keys.slice(0, Math.max(0, keys.length - 100))) await cache.delete(old);
    return fresh;
  } catch {
    return list; // 기억하지 못하는 브라우저면 그대로 띄운다
  }
}

// 한 사람에게 온 알림(대기 → 확정 등)은 내용이 암호화돼 함께 온다 — 브라우저가 풀어서 event.data 로 준다
function addonPersonal(event) {
  try {
    const n = event.data ? event.data.json() : null;
    return n && typeof n.title === "string" ? n : null;
  } catch {
    return null;
  }
}

self.addEventListener("push", (event) => {
  const personal = addonPersonal(event);
  event.waitUntil(
    (async () => {
      if (personal) {
        await self.registration.showNotification(String(personal.title).slice(0, 80), {
          body: String(personal.body || "").slice(0, 200),
          tag: String(personal.id || "hihigh-personal"),
          icon: ADDON_ICON,
          badge: ADDON_BADGE,
          data: { url: typeof personal.url === "string" && personal.url.startsWith("/") ? personal.url : "/" },
        });
        return;
      }
      const { list, icon = ADDON_ICON, badge = ADDON_BADGE } = await addonRecent();
      const fresh = await addonNotShownYet(list);
      // 새 알림이 없으면(같은 알림의 푸시가 또 온 경우) 가장 최근 것을 같은 번호로 다시 띄운다 — 같은 번호는 겹쳐서 하나로 보인다.
      // 푸시를 받고 아무것도 안 띄우면 브라우저가 "백그라운드에서 업데이트됨" 알림을 대신 띄우거나(안드로이드) 등록을 끊는다(아이폰).
      const items = fresh.length ? fresh : list.length ? [list[0]] : [ADDON_FALLBACK];
      await Promise.all(
        items.map((n) =>
          self.registration.showNotification(String(n.title || ADDON_FALLBACK.title), {
            body: String(n.body || ""),
            tag: String(n.id || ADDON_FALLBACK.id), // 같은 알림이 두 번 와도 하나로 합쳐진다
            icon,
            badge,
            data: { url: typeof n.url === "string" && n.url.startsWith("/") ? n.url : "/" },
          }),
        ),
      );
    })(),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = new URL(event.notification.data?.url || "/", self.location.origin).href;
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      const open = windows.find((w) => new URL(w.url).origin === self.location.origin);
      if (open) {
        await open.focus();
        // 알림이 가리키는 화면(예: /#my 나의 활동)으로 옮긴다 — 못 옮기는 브라우저면 열린 화면 그대로
        if (open.url !== url && "navigate" in open) await open.navigate(url).catch(() => {});
        return;
      }
      await self.clients.openWindow(url);
    })(),
  );
});
