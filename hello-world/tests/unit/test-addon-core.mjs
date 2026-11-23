// 신청 시작 전 푸시 알림 기능 본체 테스트 (hello-world/addon/)
import assert from "node:assert/strict";
import { createPublicKey, verify } from "node:crypto";
import { test } from "node:test";
import { earliestOffset, normalizeSettings } from "../../addon/settings.mjs";
import { AddonError, createAddon } from "../../addon/addon.mjs";
import { createMemoryStore } from "../memory-store.mjs";
import { dueNotifications, renderMessage } from "../../addon/schedule.mjs";
import { generateVapidKeys, isAllowedEndpoint, vapidAuthorization } from "../../addon/webpush.mjs";

const OPEN = Date.parse("2026-11-20T11:00:00.000Z"); // 한국 시간 20:00
const activity = (over = {}) => ({
  activityId: "a1",
  name: "연탄 나눔 봉사",
  activityDate: "2026-11-23",
  memberOpenAt: "2026-11-20T20:00:00+09:00",
  publicStatus: "PUBLIC",
  memberRecruitmentStatus: "OPEN",
  activityStatus: "ACTIVE",
  memberCapacity: 20,
  ...over,
});
const rule10 = { id: "r1", enabled: true, offsetMin: 10, title: "{분}분 뒤 신청이 시작돼요", body: "{활동명} · {시작시각} · {활동날짜}" };
const rule0 = { id: "r0", enabled: true, offsetMin: 0, title: "지금 신청이 열렸어요", body: "{활동명}" };
const min = 60000;

test("TC-29 보낼 시각: 10분 전부터 3분 동안만", () => {
  const at = (ms) => dueNotifications({ now: ms, activities: [activity()], rules: [rule10] }).length;
  assert.equal(at(OPEN - 10 * min - 1), 0, "10분 전보다 이르면 안 보냄");
  assert.equal(at(OPEN - 10 * min), 1, "정확히 10분 전");
  assert.equal(at(OPEN - 8 * min), 1, "2분 늦게 돌아도 따라잡음");
  assert.equal(at(OPEN - 7 * min), 0, "3분이 지나면 건너뜀");
});

test("TC-29 문구 자리 채우기와 키", () => {
  const [n] = dueNotifications({ now: OPEN - 10 * min, activities: [activity()], rules: [rule10] });
  assert.equal(n.title, "10분 뒤 신청이 시작돼요");
  assert.equal(n.body, "연탄 나눔 봉사 · 20:00 · 11/23");
  assert.equal(n.key, "a1#r1#2026-11-20T11:00:00.000Z");
  assert.equal(renderMessage("{활동명}", activity({ name: "가".repeat(50) }), rule10).length, 40);
});

test("TC-29 0분 규칙은 시작 시각부터, 비공개 · 취소 · 마감 · 정원 0 · 시각 없음은 제외", () => {
  const at = (ms, a, r = rule0) => dueNotifications({ now: ms, activities: [a], rules: [r] }).length;
  assert.equal(at(OPEN - 1, activity()), 0);
  assert.equal(at(OPEN + 2 * min, activity()), 1);
  for (const over of [
    { publicStatus: "PRIVATE" },
    { activityStatus: "CANCELLED" },
    { memberRecruitmentStatus: "CLOSED" },
    { memberCapacity: 0 },
    { memberOpenAt: "" },
  ]) {
    assert.equal(at(OPEN, activity(over)), 0, JSON.stringify(over));
  }
  assert.equal(at(OPEN - 10 * min, activity(), { ...rule10, enabled: false }), 0, "꺼진 규칙");
});

test("TC-29 신청 시작 시각을 바꾸면 키가 달라져 다시 보냄", () => {
  const a = dueNotifications({ now: OPEN - 10 * min, activities: [activity()], rules: [rule10] })[0];
  const moved = activity({ memberOpenAt: "2026-11-20T21:00:00+09:00" });
  const b = dueNotifications({ now: OPEN + 50 * min, activities: [moved], rules: [rule10] })[0];
  assert.notEqual(a.key, b.key);
});

const vapid = { ...generateVapidKeys(), subject: "https://example.com" };
const ENDPOINT = "https://fcm.googleapis.com/fcm/send/abc";

function makeAddon({ nowMs = OPEN - 10 * min, activities = [activity()], responses = {} } = {}) {
  const calls = [];
  const clock = { ms: nowMs };
  const store = createMemoryStore({ rules: [rule10] });
  const addon = createAddon({
    store,
    vapid,
    listActivities: async () => activities,
    now: () => clock.ms,
    fetchImpl: async (url, init) => {
      calls.push({ url, init });
      return { status: responses[url] ?? 201 };
    },
  });
  return { addon, store, calls, clock };
}

test("TC-30 같은 알림은 두 번 실행해도 한 번만 보냄", async () => {
  const { addon, calls } = makeAddon();
  await addon.subscribe({ id: "m1" }, { endpoint: ENDPOINT, keys: { p256dh: "k", auth: "a" } });
  assert.deepEqual(await addon.tick(), { sent: 1 });
  assert.deepEqual(await addon.tick(), { sent: 0 });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].init.headers.TTL, String(10 * 60 + 600));
  assert.match(calls[0].init.headers.Authorization, /^vapid t=[\w-]+\.[\w-]+\.[\w-]+, k=[\w-]+$/);
  const { notifications } = await addon.recent();
  assert.equal(notifications[0].title, "10분 뒤 신청이 시작돼요");
});

test("TC-30 사라진 기기(410)는 등록을 지우고, 15분 지난 알림은 recent 에서 빠짐", async () => {
  const gone = "https://fcm.googleapis.com/fcm/send/gone";
  const { addon, store, clock } = makeAddon({ responses: { [gone]: 410 } });
  await addon.subscribe({ id: "m1" }, { endpoint: ENDPOINT });
  await addon.subscribe({ id: "m2" }, { endpoint: gone });
  await addon.tick();
  assert.equal((await store.listSubscriptions()).length, 1);
  const status = await addon.status();
  assert.deepEqual([status.subscriptions, status.recent[0].targets, status.recent[0].ok], [1, 2, 1]);
  clock.ms += 16 * min;
  assert.equal((await addon.recent()).notifications.length, 0);
});

test("TC-30 부원 한 명당 기기 5대까지, 부원을 지우면 기기도 지움", async () => {
  const { addon, store, clock } = makeAddon();
  for (let i = 0; i < 7; i++) {
    clock.ms += 1000;
    await addon.subscribe({ id: "m1" }, { endpoint: `${ENDPOINT}${i}` });
  }
  const left = await store.listSubscriptions();
  assert.equal(left.length, 5);
  assert.ok(!left.some((s) => s.endpoint === `${ENDPOINT}0`), "가장 오래된 것부터 지움");
  await addon.removeMember("m1");
  assert.equal((await store.listSubscriptions()).length, 0);
});

test("TC-30 같은 기기가 껐다 켜면 옛 등록을 지워 한 번만 보냄, 지난 알림은 recent 에서 빠짐", async () => {
  const { addon, store, calls, clock } = makeAddon();
  const dev = "device-aaaa-1111";
  await addon.subscribe({ id: "x1" }, { endpoint: `${ENDPOINT}-old1`, deviceId: dev });
  await addon.subscribe({ id: "x2" }, { endpoint: `${ENDPOINT}-old2`, deviceId: dev });
  await addon.subscribe({ id: "x3" }, { endpoint: `${ENDPOINT}-new`, deviceId: dev, browser: "samsung", installed: true });
  await addon.subscribe({ id: "y1" }, { endpoint: `${ENDPOINT}-other`, deviceId: "device-bbbb-2222", browser: "chrome" });
  await addon.subscribe({ id: "z1" }, { endpoint: `${ENDPOINT}-legacy`, deviceId: "bad id!" });
  const subs = await store.listSubscriptions();
  assert.deepEqual(subs.map((s) => s.endpoint.split("-").pop()).sort(), ["legacy", "new", "other"]);
  assert.deepEqual((await addon.status()).byBrowser, { samsung: 1, chrome: 1, other: 1 });
  await addon.tick();
  assert.equal(calls.length, 3, "기기당 한 번");
  // 끄면 그 기기의 등록이 모두 사라짐
  await addon.unsubscribe({ endpoint: `${ENDPOINT}-gone-already`, deviceId: dev });
  assert.equal((await store.listSubscriptions()).length, 2);
  // 시험 알림은 1분, 실제 알림은 5분 동안만 recent 에 남음
  await addon.test({ endpoint: `${ENDPOINT}-other` });
  assert.equal((await addon.recent()).notifications.length, 2);
  clock.ms += 2 * min;
  assert.deepEqual((await addon.recent()).notifications.map((n) => n.title), ["10분 뒤 신청이 시작돼요"]);
  clock.ms += 4 * min;
  assert.equal((await addon.recent()).notifications.length, 0);
});

test("TC-30 푸시 키를 함수로 주면 처음 쓸 때 한 번만 읽고, 키가 없으면 알림 기능만 꺼짐", async () => {
  let reads = 0;
  const lazy = createAddon({ store: createMemoryStore({ rules: [rule10] }), vapid: async () => { reads += 1; return vapid; }, listActivities: async () => [activity()], now: () => OPEN - 10 * min, fetchImpl: async () => ({ status: 201 }) });
  assert.equal((await lazy.getConfig()).vapidPublicKey, vapid.publicKey);
  await lazy.subscribe({ id: "m1" }, { endpoint: ENDPOINT });
  assert.deepEqual(await lazy.tick(), { sent: 1 });
  assert.equal(reads, 1);
  const off = createAddon({ store: createMemoryStore(), vapid: async () => null, listActivities: async () => [activity()] });
  assert.equal((await off.getConfig()).vapidPublicKey, "");
  assert.deepEqual(await off.tick(), { sent: 0 });
  await assert.rejects(off.subscribe({ id: "m1" }, { endpoint: ENDPOINT }), (e) => e.status === 503);
});

test("TC-33 등록 주소 허용 목록 · 로그인 · 설정 검사", async () => {
  assert.ok(isAllowedEndpoint("https://fcm.googleapis.com/fcm/send/x"));
  assert.ok(isAllowedEndpoint("https://web.push.apple.com/abc"));
  assert.ok(isAllowedEndpoint("https://updates.push.services.mozilla.com/wpush/v2/x"));
  assert.ok(isAllowedEndpoint("https://wns2-pn1p.notify.windows.com/w/?token=x"));
  for (const bad of ["http://fcm.googleapis.com/x", "https://evil.example.com/x", "https://fcm.googleapis.com.evil.com/x", "https://user@fcm.googleapis.com/x", "nope"]) {
    assert.equal(isAllowedEndpoint(bad), false, bad);
  }
  const { addon } = makeAddon();
  await assert.rejects(addon.subscribe({ id: "m1" }, { endpoint: "https://evil.example.com/x" }), (e) => e instanceof AddonError && e.status === 400);
  await assert.rejects(addon.subscribe(null, { endpoint: ENDPOINT }), (e) => e.status === 401);
  await assert.rejects(addon.putConfig({ rules: [{ offsetMin: -1, title: "x" }] }), (e) => e.status === 400);
  await assert.rejects(addon.test({ endpoint: ENDPOINT }), (e) => e.status === 400);
  const saved = await addon.putConfig({ rules: [rule0] });
  assert.deepEqual(saved.rules.map((r) => r.id), ["r0"]);
  assert.deepEqual((await addon.getConfig()).rules.map((r) => r.id), ["r0"]);
});

test("TC-33 VAPID 서명이 공개키로 검증됨", () => {
  const header = vapidAuthorization(ENDPOINT, vapid, 1_800_000_000);
  const [, jwt, key] = header.match(/^vapid t=(.+), k=(.+)$/);
  const [h, c, s] = jwt.split(".");
  const claims = JSON.parse(Buffer.from(c, "base64url").toString());
  assert.deepEqual(claims, { aud: "https://fcm.googleapis.com", exp: 1_800_000_000 + 43200, sub: "https://example.com" });
  const raw = Buffer.from(key, "base64url");
  const publicKey = createPublicKey({ format: "jwk", key: { kty: "EC", crv: "P-256", x: raw.subarray(1, 33).toString("base64url"), y: raw.subarray(33).toString("base64url") } });
  assert.ok(verify("sha256", Buffer.from(`${h}.${c}`), { key: publicKey, dsaEncoding: "ieee-p1363" }, Buffer.from(s, "base64url")));
});

test("TC-33 설정 값 다듬기", () => {
  const s = normalizeSettings({ rules: [{ id: "a", offsetMin: 60, title: "  t  " }, { id: "a", offsetMin: 0, title: "u", enabled: false }] });
  assert.deepEqual(s.rules.map((r) => r.id), ["a", "ax"]);
  assert.equal(s.rules[0].title, "t");
  assert.deepEqual(Object.keys(s), ["rules"]);
  assert.equal(earliestOffset(s.rules), 60);
  assert.equal(earliestOffset([]), null);
  assert.equal(normalizeSettings({}).rules[0].offsetMin, 10, "규칙이 없으면 기본 10분 전");
  assert.throws(() => normalizeSettings({ rules: [{ offsetMin: 1441, title: "t" }] }), /1440/);
  assert.throws(() => normalizeSettings({ rules: [{ offsetMin: 5, title: " " }] }), /제목/);
  assert.throws(() => normalizeSettings({ rules: Array(6).fill({ offsetMin: 1, title: "t" }) }), /5개/);
});
