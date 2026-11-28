// 개인 알림 내용 암호화 — RFC 8291(Message Encryption for Web Push) · RFC 8188(aes128gcm). 외부 패키지 없음.
// 기기 등록 때 받은 p256dh(기기 공개키) · auth(비밀 16바이트)로 그 기기만 풀 수 있게 잠근다.
// 푸시 서비스(구글 · 애플)는 내용을 못 본다. 서비스 워커(sw-push.js)는 event.data.json() 으로 받는다.
import { createCipheriv, createECDH, hkdfSync, randomBytes } from "node:crypto";

const RECORD_SIZE = 4096;
const MAX_PLAINTEXT = 3000; // 푸시 서비스 한도(4KB)보다 넉넉히 작게

const hkdf = (salt, ikm, info, length) => Buffer.from(hkdfSync("sha256", ikm, salt, info, length));

/** @returns {Buffer} 요청 본문(Content-Encoding: aes128gcm) */
export function encryptPayload(plaintext, { p256dh, auth }, { salt = randomBytes(16), ecdh = null } = {}) {
  const uaPublic = Buffer.from(String(p256dh || ""), "base64url");
  const authSecret = Buffer.from(String(auth || ""), "base64url");
  if (uaPublic.length !== 65 || uaPublic[0] !== 4) throw new Error("기기 공개키(p256dh) 형식이 달라요.");
  if (authSecret.length !== 16) throw new Error("기기 비밀값(auth) 형식이 달라요.");
  const data = Buffer.from(plaintext);
  if (data.length > MAX_PLAINTEXT) throw new Error("알림 내용이 너무 길어요.");

  const server = ecdh || createECDH("prime256v1");
  if (!ecdh) server.generateKeys();
  const asPublic = server.getPublicKey();
  const shared = server.computeSecret(uaPublic);

  const keyInfo = Buffer.concat([Buffer.from("WebPush: info\0"), uaPublic, asPublic]);
  const ikm = hkdf(authSecret, shared, keyInfo, 32);
  const cek = hkdf(salt, ikm, Buffer.from("Content-Encoding: aes128gcm\0"), 16);
  const nonce = hkdf(salt, ikm, Buffer.from("Content-Encoding: nonce\0"), 12);

  const cipher = createCipheriv("aes-128-gcm", cek, nonce);
  const body = Buffer.concat([cipher.update(Buffer.concat([data, Buffer.from([2])])), cipher.final(), cipher.getAuthTag()]);

  const rs = Buffer.alloc(4);
  rs.writeUInt32BE(RECORD_SIZE);
  return Buffer.concat([salt, rs, Buffer.from([asPublic.length]), asPublic, body]);
}
