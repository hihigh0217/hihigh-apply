// FN-S02 · S03 · S04 서버 쪽(신청 시작 전 푸시 알림) — 신청 사이트 서버에 끼워 넣는 기능 묶음(프레임워크 · DB에 묶이지 않음)
//
// 쓰는 법(README "서버에 연결하기"):
//   const addon = createAddon({ store, vapid, listActivities });
//   경로마다 addon.함수(...) 를 부르고, 1분마다 addon.tick() 을 부른다.
//   부원 · 임원진 로그인 확인은 사이트의 기존 방법으로 하고, 통과한 뒤에 부른다.
//
// store 는 아래 7개 함수만 있으면 된다(예: memory-store.mjs, DynamoDB 예시는 README):
//   getSettings() → { rules } | null                putSettings(settings)
//   putSubscription(sub)                             deleteSubscription(id)
//   listSubscriptions() → sub[]
//   markSent(key, record) → boolean (이미 있으면 false — 반드시 "없을 때만 쓰기")
//   listSent(limit) → record[] (최근 것부터)          updateSent(key, patch)
import { DEFAULT_SETTINGS, normalizeSettings } from "./settings.mjs";
import { dueNotifications } from "./schedule.mjs";
import { isAllowedEndpoint, sendPush, subscriptionId } from "./webpush.mjs";

export class AddonError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const RECENT_MS = 5 * 60 * 1000; // 서비스 워커가 받아 갈 "방금 보낸 알림" 범위. 넓으면 지난 알림이 다음 푸시 때 다시 뜬다
const RECENT_TEST_MS = 60 * 1000; // 시험 알림은 1분만(다른 기기의 다음 알림에 섞이지 않게)
const cleanDeviceId = (v) => (typeof v === "string" && /^[A-Za-z0-9-]{8,64}$/.test(v) ? v : "");
const MAX_PER_MEMBER = 5;
const SEND_PARALLEL = 20;

const kstText = (iso) => {
  const d = new Date(Date.parse(iso) + 9 * 3600e3);
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getUTCMonth() + 1}/${d.getUTCDate()} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}`;
};

export function createAddon({ store, vapid, listActivities, now = () => Date.now(), fetchImpl = fetch, extraPushHosts = [] }) {
  // vapid 는 { publicKey, privateKey, subject } 또는 그것을 돌려주는 (비동기) 함수 — 키를 DB에 두는 서버는 함수로 준다
  let vapidCache = null;
  async function loadVapid() {
    if (vapidCache) return vapidCache;
    const v = typeof vapid === "function" ? await vapid() : vapid;
    if (v?.publicKey && v?.privateKey) vapidCache = v;
    return vapidCache;
  }

  async function settings() {
    const saved = await store.getSettings();
    try {
      return normalizeSettings(saved || DEFAULT_SETTINGS);
    } catch (e) {
      console.warn("[addon] 저장된 설정이 올바르지 않아 기본값을 씁니다:", e.message);
      return normalizeSettings(DEFAULT_SETTINGS);
    }
  }

  async function deliver(subs, ttlSeconds) {
    const keys = await loadVapid();
    const cache = new Map();
    const result = { targets: subs.length, ok: 0, gone: 0, failed: 0 };
    for (let i = 0; i < subs.length; i += SEND_PARALLEL) {
      await Promise.all(
        subs.slice(i, i + SEND_PARALLEL).map(async (sub) => {
          const outcome = await sendPush(sub.endpoint, { vapid: keys, ttlSeconds, fetchImpl, cache, onFailure: (why) => console.warn("[addon] push failed:", why) });
          result[outcome] += 1;
          if (outcome === "gone") await store.deleteSubscription(sub.id);
        }),
      );
    }
    return result;
  }

  return {
    /** GET /addon/config (누구나) — 화면이 알림 규칙 · 공개키를 읽는다 */
    async getConfig() {
      const s = await settings();
      const keys = await loadVapid();
      return { rules: s.rules, vapidPublicKey: keys ? keys.publicKey : "" };
    },

    /** PUT /admin/addon/config (임원진) */
    async putConfig(body) {
      let next;
      try {
        next = normalizeSettings(body);
      } catch (e) {
        throw new AddonError(400, e.message);
      }
      await store.putSettings({ ...next, updatedAt: new Date(now()).toISOString() });
      return { message: "설정을 저장했습니다.", ...next };
    },

    /** POST /push/subscriptions (부원 로그인 필요) — member: { id, name } */
    async subscribe(member, body) {
      if (!(await loadVapid())) throw new AddonError(503, "알림 기능이 아직 준비되지 않았습니다.");
      if (!member?.id) throw new AddonError(401, "로그인이 필요합니다.");
      const endpoint = String(body?.endpoint || "");
      if (endpoint.length > 1000 || !isAllowedEndpoint(endpoint, extraPushHosts)) {
        let hostName = "(주소 아님)";
        try {
          hostName = new URL(endpoint).host;
        } catch {
          /* 그대로 */
        }
        console.warn("[addon] subscribe rejected: push host not allowed:", hostName);
        throw new AddonError(400, "이 브라우저의 알림 주소는 등록할 수 없습니다.");
      }
      const id = subscriptionId(endpoint);
      const at = new Date(now()).toISOString();
      const all = await store.listSubscriptions();
      const existing = all.find((s) => s.id === id);
      // 같은 기기(브라우저)가 알림을 껐다 켜서 새 주소로 다시 등록한 경우: 옛 등록을 지워 알림이 한 번만 가게 한다
      const deviceId = cleanDeviceId(body?.deviceId);
      if (deviceId) {
        for (const old of all.filter((s) => s.deviceId === deviceId && s.id !== id)) await store.deleteSubscription(old.id);
      }
      // 부원 한 명당 기기 5대까지 — 넘으면 가장 오래된 등록을 지운다
      const mine = all.filter((s) => s.memberId === member.id && s.id !== id).sort((a, b) => (a.lastSeenAt < b.lastSeenAt ? -1 : 1));
      for (const old of mine.slice(0, Math.max(0, mine.length - (MAX_PER_MEMBER - 1)))) await store.deleteSubscription(old.id);
      await store.putSubscription({
        id,
        endpoint,
        p256dh: String(body?.keys?.p256dh || "").slice(0, 200), // 나중에 개인 알림(내용 암호화)에 쓸 키
        auth: String(body?.keys?.auth || "").slice(0, 100),
        memberId: member.id,
        deviceId,
        browser: ["samsung", "chrome", "ios", "other"].includes(body?.browser) ? body.browser : "other", // 어느 브라우저에서 안 되는지 보려고
        installed: body?.installed === true,
        createdAt: existing?.createdAt || at,
        lastSeenAt: at,
      });
      return { ok: true };
    },

    /** DELETE /push/subscriptions — 주소를 아는 기기만 지울 수 있다(로그아웃 직후에도 오므로 로그인 없이 받는다) */
    async unsubscribe(body) {
      const endpoint = String(body?.endpoint || "");
      if (endpoint) await store.deleteSubscription(subscriptionId(endpoint));
      const deviceId = cleanDeviceId(body?.deviceId);
      if (deviceId) {
        for (const old of (await store.listSubscriptions()).filter((s) => s.deviceId === deviceId)) await store.deleteSubscription(old.id);
      }
      return { ok: true };
    },

    /** 부원 삭제 · PIN 초기화 때 그 부원의 기기를 모두 지운다 */
    async removeMember(memberId) {
      const all = await store.listSubscriptions();
      for (const s of all.filter((x) => x.memberId === memberId)) await store.deleteSubscription(s.id);
    },

    /** GET /push/recent (누구나) — 서비스 워커가 방금(5분 안, 시험 알림은 1분 안) 보낸 알림 문구를 받는다 */
    async recent() {
      const rows = (await store.listSent(20)).filter((r) => now() - Date.parse(r.sentAt) <= (r.test ? RECENT_TEST_MS : RECENT_MS));
      return { notifications: rows.map((r) => ({ id: r.key, title: r.title, body: r.body, url: r.url || "/" })) };
    },

    /** GET /admin/push/status (임원진) */
    async status() {
      const [subs, sent] = await Promise.all([store.listSubscriptions(), store.listSent(20)]);
      const byBrowser = {};
      for (const sub of subs) byBrowser[sub.browser || "other"] = (byBrowser[sub.browser || "other"] || 0) + 1;
      return {
        subscriptions: subs.length,
        byBrowser,
        recent: sent.map((r) => ({ title: r.title, body: r.body, sentAt: r.sentAt, sentAtText: kstText(r.sentAt), targets: r.targets ?? 0, ok: r.ok ?? 0 })),
      };
    },

    /** POST /admin/push/test (임원진) — body.endpoint 한 기기에만 */
    async test(body) {
      if (!(await loadVapid())) throw new AddonError(503, "알림 기능이 아직 준비되지 않았습니다.");
      const id = subscriptionId(String(body?.endpoint || ""));
      const sub = (await store.listSubscriptions()).find((s) => s.id === id);
      if (!sub) throw new AddonError(400, "이 기기는 알림이 켜져 있지 않습니다. 신청 화면에서 [알림 받기]를 먼저 켜 주세요.");
      const sentAt = new Date(now()).toISOString();
      const key = `test#${sentAt}`;
      await store.markSent(key, { key, title: "시험 알림이에요", body: "알림이 잘 도착했어요.", url: "/", sentAt, test: true });
      const result = await deliver([sub], 120);
      await store.updateSent(key, result);
      if (!result.ok) throw new AddonError(502, "알림을 보내지 못했습니다. 이 기기에서 알림을 껐다가 다시 켜 주세요.");
      return { message: "시험 알림을 보냈습니다." };
    },

    /** 1분마다 부른다 — 보낼 알림을 찾아 한 번씩만 보낸다 */
    async tick() {
      if (!(await loadVapid())) return { sent: 0 };
      const { rules } = await settings();
      if (!rules.some((r) => r.enabled)) return { sent: 0 };
      const due = dueNotifications({ now: now(), activities: await listActivities(), rules });
      let sent = 0;
      for (const n of due) {
        const sentAt = new Date(now()).toISOString();
        const fresh = await store.markSent(n.key, { key: n.key, title: n.title, body: n.body, url: n.url, sentAt, activityId: n.activityId, ruleId: n.ruleId });
        if (!fresh) continue; // 다른 실행이 이미 보냄
        const result = await deliver(await store.listSubscriptions(), n.ttlSeconds);
        await store.updateSent(n.key, result);
        sent += 1;
      }
      return { sent };
    },
  };
}
