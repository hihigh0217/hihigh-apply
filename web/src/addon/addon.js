// 신청 사이트 붙임 기능 — 신청 시작 전 푸시 알림 (FN-S02 알림 받기 · FN-S04 임원진 알림 설정 · 삼성 인터넷 → 크롬)
// 사이트 화면 묶음을 고치지 않고 옆에 붙는다. 사이트와 만나는 곳은 아래 뿐이다.
//   · 화면 자리: .member-bar, #myActivitiesButton, #memberLogoutButton, 임원진 메뉴(.admin-menu) · 내용(.admin-content)
//   · 로그인 토큰(localStorage): hihighMemberToken, hihighAdminToken — Authorization 머리글에 그대로 실어 보냄
// 다른 사이트는 이 파일보다 먼저 window.hihighAddonHost 에 다른 점만 넣어 둔다.
import { MAX_RULES, PLACEHOLDERS, earliestOffset, normalizeSettings } from "./settings.js";

const MEMBER_TOKEN = "hihighMemberToken";
const ADMIN_TOKEN = "hihighAdminToken";
const SW_CONFIG_CACHE = "hihigh-addon-config"; // sw-push.js 와 같은 이름
const SW_CONFIG_KEY = "/__addon-config";
const PREVIEW_KEY = "hihighAddonSettingsPreview"; // 서버 연결 전: 이 기기에만 저장하는 설정
const ADMIN_PANELS = ["adminApplicationsPanel", "adminActivitiesPanel", "adminMonthlyPanel", "adminMembersPanel", "adminSeasonPanel"];
const base = new URL(".", import.meta.url); // 이 파일이 놓인 폴더(/addon/)

// 사이트마다 다른 부분. 기본값은 새 신청 사이트(부원 로그인 있음)이고,
// 다른 사이트는 이 파일보다 먼저 window.hihighAddonHost 에 바꿀 것만 넣어 둔다(예: apply-site/frontend/clone/clone.js).
const host = {
  memberToken: () => read(MEMBER_TOKEN), // 부원 토큰(Authorization 머리글). 로그인이 없는 사이트는 null
  adminToken: () => read(ADMIN_TOKEN),
  memberBar: ".member-bar", // [알림 받기] 버튼이 들어갈 자리
  adminMenu: "#adminDashboard .admin-menu",
  adminContent: "#adminDashboard .admin-content",
  adminPanels: ADMIN_PANELS,
  config: null, // { apiBase, vapidPublicKey?, icon?, badge? } 를 직접 주면 addon-config.json 을 받지 않는다(화면을 빌드하는 사이트용)
};

const $ = (id) => document.getElementById(id);
const read = (key) => {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
};

/** 태그 · 속성 · 자식으로 요소를 만든다. 글자는 항상 textContent 로 넣는다(HTML 로 넣지 않음). */
function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === false || v == null) continue;
    if (k === "class") node.className = v;
    else if (k === "text") node.textContent = v;
    else if (k in node && typeof v !== "string") node[k] = v;
    else node.setAttribute(k, v === true ? "" : v);
  }
  for (const c of children.flat()) if (c != null) node.append(c);
  return node;
}

/* ------------------------------------------------------------------ */
/* 설정 읽기: 서버(GET /addon/config) → 없으면 설정 파일 + 이 기기에 저장한 값   */
/* ------------------------------------------------------------------ */

const state = { apiBase: "", vapidPublicKey: "", icon: "/icons/hihigh-notify.png", badge: "/icons/hihigh-badge.png", settings: { rules: [] }, serverSettings: false };

async function api(path, { method = "GET", body, token } = {}) {
  const res = await fetch(state.apiBase + path, {
    method,
    headers: { ...(body ? { "content-type": "application/json" } : {}), ...(token ? { Authorization: token } : {}) },
    body: body ? JSON.stringify(body) : undefined,
    cache: "no-store",
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.message || "요청을 처리하지 못했어요."), { status: res.status });
  return data;
}

async function loadConfig() {
  const file =
    host.config ||
    (await fetch(new URL("addon-config.json", base), { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : {}))
      .catch(() => ({})));
  state.apiBase = String(file.apiBase || "").replace(/\/$/, "");
  state.vapidPublicKey = String(file.vapidPublicKey || "");
  // 알림 그림: icon = 알림 안에 보이는 손바닥(투명 배경), badge = 상태 표시줄의 작은 그림(흰색 실루엣 — 색 있는 그림을 주면 흰 네모로 보인다)
  if (typeof file.icon === "string" && file.icon.startsWith("/")) state.icon = file.icon;
  if (typeof file.badge === "string" && file.badge.startsWith("/")) state.badge = file.badge;
  let settings = { rules: file.rules };
  try {
    const remote = await api("/addon/config");
    settings = { rules: remote.rules };
    if (remote.vapidPublicKey) state.vapidPublicKey = remote.vapidPublicKey;
    state.serverSettings = true;
  } catch {
    // 서버에 아직 연결되지 않았으면 설정 파일 값 + 이 기기에 저장해 둔 값(임원진 미리보기)을 쓴다
    try {
      const saved = JSON.parse(read(PREVIEW_KEY) || "null");
      if (saved) settings = saved;
    } catch {
      /* 저장된 값이 깨졌으면 무시 */
    }
  }
  // 서비스 워커(sw-push.js)가 푸시를 받았을 때 쓸 API 주소 · 아이콘을 Cache 저장소에 적어 둔다(서비스 워커는 이 파일을 못 읽는다)
  try {
    const cache = await window.caches.open(SW_CONFIG_CACHE);
    await cache.put(SW_CONFIG_KEY, new Response(JSON.stringify({ apiBase: state.apiBase, icon: state.icon, badge: state.badge })));
  } catch {
    /* Cache 저장소를 못 쓰면 서비스 워커가 /addon/addon-config.json 을 직접 받는다 */
  }
  try {
    state.settings = normalizeSettings(settings);
  } catch (e) {
    console.warn("[addon] 설정 값이 올바르지 않아 기본값을 써요:", e.message);
    state.settings = normalizeSettings({});
  }
}

/* ------------------------------------------------------------------ */
/* FN-S02 알림 받기                                                     */
/* ------------------------------------------------------------------ */

const ua = navigator.userAgent || "";
const isIos = /iphone|ipad|ipod/i.test(ua) || (/macintosh/i.test(ua) && navigator.maxTouchPoints > 1);
const isInApp = /KAKAOTALK|Instagram|NAVER\(|FBAN|FBAV|Line\//i.test(ua);
const isStandalone = () => window.matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
const pushSupported = () => "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;

function keyBytes(b64url) {
  const b64 = b64url.replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(b64 + "=".repeat((4 - (b64.length % 4)) % 4));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}

const PHONE_OFF_KEY = "hihighAddonPhoneOff"; // "확인용 알림이 안 보였어요"라고 답한 기기 — 다시 열어도 '켜짐'이라고 하지 않는다
const push = { button: null, note: null, sub: null, chrome: null, off: null, ask: null, okMessage: "", phoneOff: read(PHONE_OFF_KEY) === "1", checking: false };
const isOn = () => Boolean(push.sub) && "Notification" in window && Notification.permission === "granted";

// 웹 페이지는 휴대폰의 "Chrome 알림 켜기" 창을 직접 띄울 수 없다(크롬이 처음 한 번만 스스로 띄운다).
// 대신 켠 직후와 [알림 켜짐]을 누를 때 확인용 알림을 바로 띄워, 안 보이면 휴대폰 설정에서 꺼져 있다는 것을 알 수 있게 한다.
// 사이트 알림은 허용돼 있어도 휴대폰에서 Chrome(또는 설치한 앱)의 알림이 꺼져 있으면 알림이 뜨지 않는다. 이때도 브라우저는 "허용됨"이라고만 알려 준다.
// 브라우저에 물어서는 알 수 없어서(2026-11-18 갤럭시 S26 크롬: 꺼져 있어도 "허용됨", 떠 있는 알림 목록에도 있다고 나옴)
// 확인용 알림을 띄운 뒤 사람에게 "보였나요?"를 묻는다.
const PHONE_OFF_HELP =
  "휴대폰에서 이 앱의 알림이 꺼져 있어서 알림이 오지 않아요. 휴대폰 설정 → 애플리케이션 → Chrome(앱을 설치했다면 하이하이 신청) → 알림을 켜 주세요. 켜고 이 화면으로 돌아오면 다시 확인해요.";
const CONFIRM_TAG = "hihigh-push-on";

/** 확인용 알림을 띄운다. 실제로 화면에 떴는지는 알 수 없다(아래 confirmAndReport 가 사람에게 묻는다). */
async function showConfirmNotification() {
  try {
    const reg = await navigator.serviceWorker.ready;
    const min = earliestOffset(state.settings.rules);
    await reg.showNotification("알림이 켜졌어요", {
      body: min == null ? "신청 알림을 이렇게 알려 드릴게요." : min === 0 ? "신청이 열리면 이렇게 알려 드릴게요." : `신청 시작 ${min}분 전에 이렇게 알려 드릴게요.`,
      tag: CONFIRM_TAG,
      icon: state.icon,
      badge: state.badge,
      data: { url: "/" },
    });
    return true;
  } catch (e) {
    return false;
  }
}

/** 확인용 알림을 띄우고 "보였나요?"를 묻는다. okMessage: 보였다고 답했을 때 보여 줄 문구 */
async function confirmAndReport(okMessage) {
  await showConfirmNotification();
  push.okMessage = okMessage;
  push.checking = true; // 답하기 전에는 '켜짐'이라고 하지 않는다
  paintPushButton();
  say("확인용 알림을 하나 보냈어요. 방금 휴대폰에 ‘알림이 켜졌어요’ 알림이 보였나요?");
  if (push.ask) push.ask.hidden = false;
}

function answerSeen(seen) {
  push.ask.hidden = true;
  push.checking = false;
  push.phoneOff = !seen;
  try {
    if (seen) window.localStorage.removeItem(PHONE_OFF_KEY);
    else window.localStorage.setItem(PHONE_OFF_KEY, "1");
  } catch {
    /* 무시 */
  }
  paintPushButton();
  say(seen ? push.okMessage || "알림이 켜져 있어요." : PHONE_OFF_HELP);
}

function say(message) {
  if (!push.note) return;
  push.note.textContent = message;
  push.note.hidden = !message;
  // 삼성 인터넷에서 막혔을 때: 같은 주소를 크롬으로 바로 여는 버튼(안드로이드 intent 주소)
  if (push.chrome) push.chrome.hidden = !(isSamsungBrowser && message.endsWith(SETTINGS_HELP));
  if (push.ask && !message.endsWith("보였나요?")) push.ask.hidden = true;
}

function paintPushButton() {
  if (!push.button) return;
  const on = isOn();
  if (push.off && !on) push.off.hidden = true;
  push.button.textContent = on ? (push.checking ? "알림 확인 중" : push.phoneOff ? "알림 꺼짐 · 설정 필요" : "알림 켜짐") : "알림 받기";
  push.button.setAttribute("aria-pressed", on ? "true" : "false");
  push.button.classList.toggle("is-on", on && !push.phoneOff && !push.checking);
  push.button.classList.toggle("is-warn", on && push.phoneOff && !push.checking);
}

async function currentSubscription() {
  const reg = await navigator.serviceWorker.ready;
  return reg.pushManager.getSubscription();
}

const WANTED_KEY = "hihighAddonPushWanted"; // [알림 받기]를 누른 적이 있음 — 설정에서 허용하고 돌아오면 이어서 등록한다
const isSamsungBrowser = /SamsungBrowser/i.test(navigator.userAgent || "");
const browserKind = isIos ? "ios" : isSamsungBrowser ? "samsung" : /Chrome\//i.test(ua) ? "chrome" : "other";
// 이 브라우저(기기)를 가리키는 무작위 번호. 알림을 껐다 켜면 등록 주소가 새로 생기는데,
// 서버가 같은 번호의 옛 등록을 지워 한 기기에 알림이 여러 번 가지 않게 한다. 이름 등 개인정보와 묶지 않는다.
const DEVICE_KEY = "hihighAddonDeviceId";
function deviceId() {
  let id = read(DEVICE_KEY);
  if (!id || !/^[A-Za-z0-9-]{8,64}$/.test(id)) {
    id = window.crypto?.randomUUID ? window.crypto.randomUUID() : `d-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
    try {
      window.localStorage.setItem(DEVICE_KEY, id);
    } catch {
      /* 저장이 막혀 있으면 매번 새 번호(중복 정리만 안 된다) */
    }
  }
  return id;
}
const subscriptionBody = (sub) => ({ ...sub.toJSON(), browser: browserKind, installed: isStandalone(), deviceId: deviceId() });
// 2026-11-18 갤럭시 S26 확인: 크롬은 설치한 앱에서 허용 창이 바로 뜬다. 삼성 인터넷은 설치는 되지만 설치한 앱 안에서는 허용 창이 뜨지 않았다.
// 알림 허용은 "브라우저 + 사이트" 단위라, 삼성 인터넷 앱(브라우저 화면)에서 먼저 허용해 두면 설치한 앱에도 적용된다.
// 삼성 인터넷은 허용 창 없이 바로 "denied"가 나왔다(2026-11-18) — 휴대폰이나 삼성 인터넷 설정에서 알림이 꺼져 있는 상태.
const SETTINGS_HELP = isSamsungBrowser
  ? "삼성 인터넷에서 이 사이트의 알림이 차단되어 있어 허용 창이 뜨지 않아요. 삼성 인터넷 설정 → 사이트 및 다운로드 → 알림 → 더보기(⋮) → 사이트 허용 또는 차단에서 이 사이트를 허용으로 바꿔 주세요. 가장 쉬운 방법은 아래 [크롬으로 열기]로 열어 설치하는 거예요."
  : "허용 창이 뜨지 않으면 휴대폰 설정 → 애플리케이션 → 이 앱(또는 Chrome) → 알림을 켠 뒤 이 화면으로 돌아와 주세요. 돌아오면 자동으로 이어서 켜져요.";

let subscribing = null;
/** 권한이 이미 허용된 상태에서 기기를 등록한다(여러 번 불려도 한 번만 진행). */
function finishTurnOn() {
  if (subscribing) return subscribing;
  subscribing = (async () => {
    const reg = await navigator.serviceWorker.ready;
    const sub = (await reg.pushManager.getSubscription()) || (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(state.vapidPublicKey) }));
    try {
      await api("/push/subscriptions", { method: "POST", body: subscriptionBody(sub), token: host.memberToken() });
    } catch (e) {
      await sub.unsubscribe().catch(() => {});
      say(e.status ? e.message : "알림 서버에 연결하지 못했어요. 잠시 후 다시 눌러 주세요.");
      return;
    }
    push.sub = sub;
    paintPushButton();
    const min = earliestOffset(state.settings.rules);
    const when = min == null ? "" : min === 0 ? " 신청이 열리면 알려 드릴게요." : ` 신청 시작 ${min}분 전에 알려 드릴게요.`;
    await confirmAndReport(`알림을 켰어요.${when} 방금 확인용 알림을 하나 보냈어요.`);
  })()
    .catch((e) => {
      console.warn("[addon] 알림 등록 실패", e);
      say(`알림을 켜지 못했어요. 잠시 후 다시 눌러 주세요. (${e?.name || "오류"})`);
    })
    .finally(() => {
      subscribing = null;
    });
  return subscribing;
}

async function turnOn() {
  if (isInApp) return say("이 화면에서는 알림을 켤 수 없어요. 사파리나 크롬으로 열어 주세요.");
  if (isIos && !isStandalone()) return say("아이폰은 홈 화면에 추가한 뒤 그 아이콘으로 열어야 알림을 켤 수 있어요. 위의 [앱 설치]를 눌러 방법을 확인해 주세요.");
  if (!pushSupported()) return say("이 브라우저는 알림을 지원하지 않아요.");
  try {
    window.localStorage.setItem(WANTED_KEY, "1");
  } catch {
    /* 저장이 막혀 있으면 자동 이어 켜기만 안 된다 */
  }
  if (Notification.permission === "granted") return finishTurnOn();
  if (Notification.permission === "denied") return say(`알림이 막혀 있어요. ${SETTINGS_HELP}`);

  say("알림을 허용할지 묻는 창에서 ‘허용’을 눌러 주세요.");
  // 설치한 웹앱에서는 허용 창이 아예 안 뜨고 답도 안 오는 경우가 있다(크롬의 조용한 알림 요청). 버튼이 멈춰 있지 않게 오래 기다리지 않는다.
  const asked = Notification.requestPermission();
  asked.then((p) => p === "granted" && !push.sub && finishTurnOn()).catch(() => {});
  const permission = await Promise.race([asked, new Promise((resolve) => setTimeout(() => resolve("waiting"), 6000))]);
  if (permission === "granted") return finishTurnOn();
  if (permission === "waiting") return say(SETTINGS_HELP);
  return say(`알림을 허용하지 않았어요. ${SETTINGS_HELP}`);
}

/** 설정에서 알림을 허용하고 돌아왔을 때: 전에 [알림 받기]를 눌렀던 기기면 이어서 등록한다 */
function resumeIfAllowed() {
  let wanted = false;
  try {
    wanted = window.localStorage.getItem(WANTED_KEY) === "1";
  } catch {
    /* 무시 */
  }
  if (wanted && pushSupported() && Notification.permission === "granted" && !push.sub) finishTurnOn();
  else if (push.phoneOff && isOn()) confirmAndReport("알림이 켜졌어요. 방금 확인용 알림을 하나 보냈어요.");
}

async function turnOff({ quiet = false, token = host.memberToken() } = {}) {
  const sub = push.sub || (pushSupported() ? await currentSubscription().catch(() => null) : null);
  if (!sub) return;
  // 서버 등록을 먼저 지운다(끝나기를 기다림). 로그아웃 직후에도 보내지도록 keepalive
  await fetch(state.apiBase + "/push/subscriptions", {
    method: "DELETE",
    keepalive: true,
    headers: { "content-type": "application/json", ...(token ? { Authorization: token } : {}) },
    body: JSON.stringify({ endpoint: sub.endpoint, deviceId: deviceId() }),
  }).catch(() => {});
  await sub.unsubscribe().catch(() => {});
  push.sub = null;
  try {
    window.localStorage.removeItem(WANTED_KEY);
  } catch {
    /* 무시 */
  }
  paintPushButton();
  if (!quiet) say("알림을 껐어요.");
}

/**
 * 알림 진단 — 주소 끝에 #push-debug 를 붙여 열면 [알림 받기] 아래에 이 기기가 알림을 받을 수 있는지 세 줄로 보여 준다.
 * 푸시 알림이 안정되면 이 함수와 setupPush 안의 #push-debug 부분, addon.css 의 .addon-diagnostics 를 지워도 된다.
 */
function showDiagnostics(box) {
  const lines = [
    `브라우저: ${{ samsung: "삼성 인터넷", chrome: "크롬 계열", ios: "아이폰 · 아이패드", other: "기타" }[browserKind]}`,
    `설치한 앱으로 열림: ${isStandalone() ? "예" : "아니오"}`,
    `알림 기능: 서비스 워커 ${"serviceWorker" in navigator ? "O" : "X"} · 푸시 ${"PushManager" in window ? "O" : "X"} · 알림 ${"Notification" in window ? "O" : "X"}`,
  ];
  box.replaceChildren(el("strong", { text: "알림 진단" }), el("pre", { text: lines.join(String.fromCharCode(10)) }));
}

async function setupPush() {
  if (!state.vapidPublicKey) return; // 알림 서버 키가 없으면 버튼을 보이지 않는다
  const bar = document.querySelector(host.memberBar);
  if (!bar) return;
  if (!pushSupported() && !isIos && !isInApp) return; // 지원하지 않는 브라우저

  push.button = el("button", { class: "secondary-button small addon-push-button", type: "button", id: "addonPushButton", text: "알림 받기" });
  push.note = el("p", { class: "addon-note", role: "status", hidden: true });
  const before = $("myActivitiesButton");
  bar.insertBefore(push.button, before && bar.contains(before) ? before : null);
  bar.after(push.note);
  push.off = el("button", { class: "text-button addon-push-off", type: "button", hidden: true, text: "알림 끄기" });
  const seenYes = el("button", { class: "primary-button addon-ask-button", type: "button", text: "보였어요" });
  const seenNo = el("button", { class: "secondary-button addon-ask-button", type: "button", text: "안 보였어요" });
  seenYes.addEventListener("click", () => answerSeen(true));
  seenNo.addEventListener("click", () => answerSeen(false));
  push.ask = el("div", { class: "addon-ask", hidden: true }, seenYes, seenNo);
  push.note.after(push.ask, push.off);
  push.off.addEventListener("click", async () => {
    push.off.disabled = true;
    await turnOff().catch(() => {});
    push.off.disabled = false;
    push.off.hidden = true;
  });
  if (isSamsungBrowser) {
    const target = `intent://${window.location.host}/#Intent;scheme=https;package=com.android.chrome;S.browser_fallback_url=${encodeURIComponent(window.location.origin + "/")};end`;
    push.chrome = el("a", { class: "secondary-button small addon-open-chrome", href: target, hidden: true, text: "크롬으로 열기" });
    push.note.after(push.chrome);
  }
  // 한 번 #push-debug 로 열면 이 브라우저에 기억해 두어, 같은 브라우저로 설치한 앱(주소를 못 바꿈)에서도 진단이 보인다. 끄기: #push-debug-off
  const DEBUG_KEY = "hihighAddonPushDebug";
  try {
    if (window.location.hash.includes("push-debug-off")) window.localStorage.removeItem(DEBUG_KEY);
    else if (window.location.hash.includes("push-debug")) window.localStorage.setItem(DEBUG_KEY, "1");
  } catch {
    /* 무시 */
  }
  if (read(DEBUG_KEY) === "1") {
    const box = el("div", { class: "addon-diagnostics" });
    push.note.after(box);
    showDiagnostics(box);
  }

  push.button.addEventListener("click", async () => {
    push.button.disabled = true;
    try {
      if (isOn()) {
        // 이미 켜져 있을 때: 바로 끄지 않고 확인용 알림을 다시 띄운다. 끄기는 아래 [알림 끄기]로.
        await confirmAndReport("알림이 켜져 있어요. 방금 확인용 알림을 하나 보냈어요.");
        push.off.hidden = false;
      } else {
        await turnOn();
      }
    } catch (e) {
      console.warn("[addon] 알림 설정 실패", e);
      say(`알림을 켜지 못했어요. 잠시 후 다시 눌러 주세요. (${e?.name || "오류"})`);
    } finally {
      push.button.disabled = false;
    }
  });

  // 로그아웃하면 이 기기의 알림 등록을 지운다(사이트가 토큰을 지우기 전에 읽으려고 capture)
  $("memberLogoutButton")?.addEventListener(
    "click",
    () => {
      turnOff({ quiet: true, token: host.memberToken() });
      say("");
    },
    true,
  );

  if (!pushSupported()) return;
  push.sub = await currentSubscription().catch(() => null);
  paintPushButton();
  // 휴대폰이 등록 정보를 바꾸는 일이 있어, 열 때마다 서버와 다시 맞춘다
  if (push.sub && Notification.permission === "granted") {
    api("/push/subscriptions", { method: "POST", body: subscriptionBody(push.sub), token: host.memberToken() }).catch(() => {});
  }
  resumeIfAllowed();
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") resumeIfAllowed();
  });
  window.addEventListener("focus", resumeIfAllowed);
}

/* ------------------------------------------------------------------ */
/* FN-S04 임원진 › 알림 설정                                             */
/* ------------------------------------------------------------------ */

const admin = { panel: null, button: null, message: null, rules: null, status: null };

function field(labelText, input, hint) {
  return el("label", {}, labelText, input, hint ? el("small", { text: hint }) : null);
}

function ruleRow(rule) {
  const row = el("div", { class: "addon-rule" });
  const enabled = el("input", { type: "checkbox", checked: rule.enabled !== false, "data-k": "enabled" });
  const offset = el("input", { type: "number", min: "0", max: "1440", step: "1", value: String(rule.offsetMin ?? 10), "data-k": "offsetMin", inputMode: "numeric" });
  const title = el("input", { type: "text", maxLength: 40, value: rule.title || "", "data-k": "title" });
  const body = el("input", { type: "text", maxLength: 80, value: rule.body || "", "data-k": "body" });
  const remove = el("button", { class: "text-button", type: "button", text: "규칙 지우기" });
  remove.addEventListener("click", () => {
    row.remove();
    paintRuleCount();
  });
  row.dataset.id = rule.id || "";
  row.append(
    el("label", { class: "addon-check" }, enabled, "이 알림 보내기"),
    field("신청 시작 몇 분 전", offset, "0을 넣으면 신청이 열리는 시각에 보내요."),
    field("제목", title),
    field("내용", body),
    remove,
  );
  return row;
}

function paintRuleCount() {
  const add = admin.panel.querySelector("#addonRuleAdd");
  add.disabled = admin.rules.children.length >= MAX_RULES;
}

function fillAdminForm() {
  admin.rules.replaceChildren(...state.settings.rules.map(ruleRow));
  paintRuleCount();
}

function readAdminForm() {
  const rules = [...admin.rules.children].map((row) => {
    const get = (k) => row.querySelector(`[data-k="${k}"]`);
    return {
      id: row.dataset.id,
      enabled: get("enabled").checked,
      offsetMin: Number(get("offsetMin").value),
      title: get("title").value,
      body: get("body").value,
    };
  });
  return normalizeSettings({ rules });
}

async function saveAdmin() {
  let settings;
  try {
    settings = readAdminForm();
  } catch (e) {
    admin.message.textContent = e.message;
    return;
  }
  const token = host.adminToken();
  try {
    await api("/admin/addon/config", { method: "PUT", body: settings, token });
    state.settings = settings;
    state.serverSettings = true;
    admin.message.textContent = "저장했어요. 모든 부원 화면에 바로 반영돼요.";
  } catch (e) {
    if (e.status === 400 || e.status === 401) {
      admin.message.textContent = e.message;
      return;
    }
    // 서버에 설정 저장 경로가 아직 없으면(합치기 전) 이 기기에만 저장해 화면을 미리 본다
    try {
      window.localStorage.setItem(PREVIEW_KEY, JSON.stringify(settings));
      state.settings = settings;
      admin.message.textContent = "서버에 아직 연결되지 않아 이 기기에만 저장했어요. 다른 사람 화면에는 반영되지 않아요.";
    } catch {
      admin.message.textContent = "저장하지 못했어요. 브라우저 저장 공간 설정을 확인해 주세요.";
    }
  }
  fillAdminForm();
}

async function loadAdminStatus() {
  admin.status.replaceChildren();
  try {
    const s = await api("/admin/push/status", { token: host.adminToken() });
const kinds = Object.entries(s.byBrowser || {}).map(([k, n]) => `${{ samsung: "삼성 인터넷", chrome: "크롬", ios: "아이폰", other: "기타" }[k] || k} ${n}`);
    admin.status.append(el("p", { class: "addon-status-line", text: `알림을 켠 기기 ${s.subscriptions}대${kinds.length ? ` (${kinds.join(" · ")})` : ""}` }));
    if (s.recent?.length) {
      const list = el("ul", { class: "addon-log" });
      for (const r of s.recent) {
        list.append(el("li", {}, el("strong", { text: r.title }), el("span", { text: `${r.sentAtText} · ${r.ok}/${r.targets}대 전달` })));
      }
      admin.status.append(list);
    } else {
      admin.status.append(el("p", { class: "addon-status-line", text: "아직 보낸 알림이 없어요." }));
    }
  } catch {
    admin.status.append(el("p", { class: "addon-status-line", text: "알림 서버에 아직 연결되지 않았어요. 연결되면 등록 기기 수와 보낸 기록이 여기에 보여요." }));
  }
}

async function sendTest() {
  try {
    const sub = pushSupported() ? await currentSubscription() : null;
    if (!sub) {
      admin.message.textContent = "이 기기에서 먼저 신청 화면의 [알림 받기]를 켜 주세요. 시험 알림은 이 기기로만 가요.";
      return;
    }
    await api("/admin/push/test", { method: "POST", body: { endpoint: sub.endpoint }, token: host.adminToken() });
    admin.message.textContent = "시험 알림을 보냈어요. 몇 초 안에 도착해요.";
  } catch (e) {
    admin.message.textContent = e.status ? e.message : "알림 서버에 아직 연결되지 않았어요.";
  }
}

function buildAdminPanel() {
  admin.rules = el("div", { class: "addon-rules" });
  admin.message = el("p", { class: "notice addon-admin-message", role: "status" });
  admin.status = el("div", { class: "addon-status" });

  const addRule = el("button", { class: "secondary-button", type: "button", id: "addonRuleAdd", text: "알림 규칙 추가" });
  addRule.addEventListener("click", () => {
    admin.rules.append(ruleRow({ id: "", enabled: true, offsetMin: 60, title: "{분}분 뒤 신청이 시작돼요", body: "{활동명} · {시작시각}부터 신청할 수 있어요" }));
    paintRuleCount();
  });
  const save = el("button", { class: "primary-button", type: "submit", text: "저장하기" });
  const test = el("button", { class: "secondary-button", type: "button", text: "시험 알림 보내기" });
  test.addEventListener("click", sendTest);

  const form = el(
    "form",
    { class: "addon-admin-form" },
    el(
      "fieldset",
      { class: "addon-card" },
      el("legend", { text: "신청 시작 전 알림" }),
      el("p", { class: "addon-help", text: `알림을 켠 부원에게 일반 신청 시작 시각을 기준으로 보내요. 문구에 넣을 수 있는 자리: ${PLACEHOLDERS.join(" ")}` }),
      admin.rules,
      addRule,
    ),
    el("div", { class: "addon-actions" }, save, test),
    admin.message,
  );
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    save.disabled = true;
    saveAdmin().finally(() => {
      save.disabled = false;
    });
  });

  return el(
    "section",
    { id: "addonAdminPanel", class: "hidden addon-admin" },
    el("div", { class: "activity-management-heading" }, el("div", {}, el("p", { class: "eyebrow", text: "NOTIFICATION" }), el("h2", { text: "알림 설정" }))),
    form,
    el("h3", { class: "addon-subhead", text: "알림 현황" }),
    admin.status,
  );
}

function setupAdmin() {
  const menu = document.querySelector(host.adminMenu);
  const content = document.querySelector(host.adminContent);
  if (!menu || !content) return;

  admin.button = el("button", { type: "button", "data-addon-tab": "settings", text: "알림 설정" });
  const anchor = $("adminChangePasswordButton");
  if (anchor) anchor.before(admin.button);
  else menu.append(admin.button);
  admin.panel = buildAdminPanel();
  content.append(admin.panel);

  admin.button.addEventListener("click", () => {
    // 사이트의 탭 처리는 자기 패널만 알기 때문에, 이 패널을 열 때는 여기서 직접 다른 패널을 숨긴다
    menu.querySelectorAll("[data-admin-tab]").forEach((b) => b.classList.remove("active"));
    for (const id of host.adminPanels) $(id)?.classList.add("hidden");
    admin.button.classList.add("active");
    admin.panel.classList.remove("hidden");
    admin.message.textContent = state.serverSettings ? "" : "서버에 아직 연결되지 않아, 저장하면 이 기기에만 반영돼요(미리보기).";
    fillAdminForm();
    loadAdminStatus();
  });
  menu.addEventListener("click", (event) => {
    if (!event.target.closest("[data-admin-tab]")) return;
    admin.button.classList.remove("active");
    admin.panel.classList.add("hidden");
  });
}

/* ------------------------------------------------------------------ */

/* ------------------------------------------------------------------ */
/* 삼성 인터넷 → 크롬으로 넘기기                                          */
/* 삼성 인터넷에서는 알림 허용 창이 뜨지 않아(2026-11-18 갤럭시 S26) 알림을 켤 수 없다.    */
/* 삼성 인터넷으로 열면 안내 창을 띄우고 같은 주소를 크롬으로 연다.                    */
/* ------------------------------------------------------------------ */

const STAY_KEY = "hihighAddonStaySamsung"; // 이번에 연 동안은 다시 묻지 않음(창을 닫았거나 이미 한 번 넘겼음)
function chromeIntentUrl() {
  const fallback = "https://play.google.com/store/apps/details?id=com.android.chrome"; // 크롬이 없으면 설치 화면으로
  return `intent://${window.location.host}${window.location.pathname}#Intent;scheme=https;package=com.android.chrome;S.browser_fallback_url=${encodeURIComponent(fallback)};end`;
}

function setupSamsungHandoff() {
  if (!isSamsungBrowser || host.samsungHandoff === false) return;
  let stay = false;
  try {
    stay = window.sessionStorage.getItem(STAY_KEY) === "1";
  } catch {
    /* 무시 */
  }
  if (stay) return;
  const remember = () => {
    try {
      window.sessionStorage.setItem(STAY_KEY, "1");
    } catch {
      /* 무시 */
    }
  };

  const go = el("a", { class: "primary-button full addon-handoff-go", href: chromeIntentUrl(), text: "크롬으로 열기" });
  const stayButton = el("button", { class: "text-button addon-handoff-stay", type: "button", text: "삼성 인터넷으로 계속 보기" });
  const status = el("p", { class: "addon-handoff-status", role: "status", text: "잠시 뒤 크롬으로 이동해요." });
  const dialog = el(
    "dialog",
    { class: "roster-dialog addon-dialog", id: "addonSamsungDialog" },
    el(
      "div",
      {},
      el("p", { class: "eyebrow", text: "OPEN IN CHROME" }),
      el("h2", { text: "크롬으로 열어 주세요" }),
      el("p", { class: "addon-handoff-text", text: "삼성 인터넷에서는 신청 알림을 받을 수 없어요. 크롬에서 열면 앱 설치와 알림이 모두 돼요." }),
      status,
      go,
      stayButton,
    ),
  );
  (document.getElementById("app") || document.body).append(dialog);
  let timer = null;
  const stop = () => {
    clearTimeout(timer);
    remember();
  };
  go.addEventListener("click", stop);
  stayButton.addEventListener("click", () => {
    stop();
    dialog.close();
  });
  dialog.addEventListener("close", stop);
  dialog.showModal();
  // 자동 이동: 브라우저가 막으면(직접 누르지 않은 이동) 창이 그대로 남아 버튼으로 열 수 있다
  timer = setTimeout(() => {
    remember();
    status.textContent = "자동으로 넘어가지 않으면 아래 버튼을 눌러 주세요.";
    window.location.href = chromeIntentUrl();
  }, 1500);
}

async function start() {
  Object.assign(host, window.hihighAddonHost || {});
  setupSamsungHandoff();
  await loadConfig();
  setupAdmin();
  setupPush().catch((e) => console.warn("[addon] 알림 준비 실패", e));
}

if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
else start();
