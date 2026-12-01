// FN-S03 Web Push 보내기 — 표준 VAPID(RFC 8292) 서명(외부 패키지 없음, Node 기본 crypto).
// 모두에게 가는 알림은 내용 없이 보내고, 서비스 워커(sw-push.js)가 GET /push/recent 로 문구를 받는다.
// 한 사람에게 가는 알림(대기 → 확정)은 body 에 암호화한 내용(push-payload.mjs)을 싣는다.
import { createHash, createPrivateKey, generateKeyPairSync, sign } from "node:crypto";

const b64url = (buf) => Buffer.from(buf).toString("base64url");

// 기기 등록 주소는 아래 푸시 서비스일 때만 저장 · 호출한다(서버가 엉뚱한 주소를 부르지 않게)
const ALLOWED_HOSTS = [
  /^fcm\.googleapis\.com$/,
  /^([a-z0-9-]+\.)*push\.apple\.com$/,
  /^updates\.push\.services\.mozilla\.com$/,
  /^([a-z0-9-]+\.)*notify\.windows\.com$/,
];

export function isAllowedEndpoint(endpoint, extraHosts = []) {
  try {
    const url = new URL(String(endpoint));
    if (url.protocol !== "https:" || url.username || url.password) return false;
    return ALLOWED_HOSTS.some((re) => re.test(url.hostname)) || extraHosts.includes(url.host);
  } catch {
    return false;
  }
}

export const subscriptionId = (endpoint) => createHash("sha256").update(String(endpoint)).digest("hex");

/** VAPID 키 한 쌍(base64url). 한 번 만들어 서버 비밀값으로 둔다 — 바꾸면 모든 기기 등록이 무효가 된다. */
export function generateVapidKeys() {
  const { publicKey, privateKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const pub = publicKey.export({ format: "jwk" });
  const priv = privateKey.export({ format: "jwk" });
  const raw = Buffer.concat([Buffer.from([4]), Buffer.from(pub.x, "base64url"), Buffer.from(pub.y, "base64url")]);
  return { publicKey: b64url(raw), privateKey: priv.d };
}

function signingKey({ publicKey, privateKey }) {
  const raw = Buffer.from(publicKey, "base64url");
  if (raw.length !== 65 || raw[0] !== 4) throw new Error("VAPID 공개키 형식이 올바르지 않습니다.");
  return createPrivateKey({
    format: "jwk",
    key: { kty: "EC", crv: "P-256", d: privateKey, x: b64url(raw.subarray(1, 33)), y: b64url(raw.subarray(33)) },
  });
}

/** 푸시 서비스(origin)별 Authorization 머리글. 12시간짜리 ES256 JWT */
export function vapidAuthorization(endpoint, vapid, nowSeconds = Math.floor(Date.now() / 1000)) {
  const header = b64url(JSON.stringify({ typ: "JWT", alg: "ES256" }));
  const claims = b64url(JSON.stringify({ aud: new URL(endpoint).origin, exp: nowSeconds + 12 * 3600, sub: vapid.subject }));
  const signature = sign("sha256", Buffer.from(`${header}.${claims}`), { key: signingKey(vapid), dsaEncoding: "ieee-p1363" });
  return `vapid t=${header}.${claims}.${b64url(signature)}, k=${vapid.publicKey}`;
}

/**
 * 한 기기에 푸시를 보낸다. body(암호화한 내용, aes128gcm)가 없으면 내용 없는 푸시.
 * @returns {"ok" | "gone" | "failed"} gone = 등록이 사라짐(404 · 410) → 저장소에서 지운다
 */
export async function sendPush(endpoint, { vapid, ttlSeconds = 600, fetchImpl = fetch, cache, onFailure, body = null }) {
  const origin = new URL(endpoint).origin;
  let authorization = cache?.get(origin);
  if (!authorization) {
    authorization = vapidAuthorization(endpoint, vapid);
    cache?.set(origin, authorization);
  }
  try {
    const res = await fetchImpl(endpoint, {
      method: "POST",
      headers: body
        ? { Authorization: authorization, TTL: String(ttlSeconds), Urgency: "high", "Content-Encoding": "aes128gcm", "Content-Type": "application/octet-stream" } // 길이는 fetch 가 붙인다
        : { Authorization: authorization, TTL: String(ttlSeconds), Urgency: "high", "Content-Length": "0" },
      ...(body ? { body } : {}),
      signal: AbortSignal.timeout(10000),
    });
    if (res.status === 404 || res.status === 410) return "gone";
    if (res.status >= 200 && res.status < 300) return "ok";
    onFailure?.(`${origin} → ${res.status}`); // 어느 푸시 서비스가 왜 거절했는지(주소 전체 · 내용은 남기지 않는다)
    return "failed";
  } catch (e) {
    onFailure?.(`${origin} → ${e?.name || "error"}`);
    return "failed";
  }
}
