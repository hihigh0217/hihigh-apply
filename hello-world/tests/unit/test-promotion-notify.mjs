// 대기 → 확정 알림: 내용 암호화(RFC 8291) · 보낼 기기 고르기 · 취소 흐름에서 부르기
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createDecipheriv, createECDH, hkdfSync, randomBytes, scryptSync } from 'node:crypto';
import { encryptPayload } from '../../addon/push-payload.mjs';
import { generateVapidKeys } from '../../addon/webpush.mjs';
import { createPromotionNotifier, promotedMessage } from '../../promotion-notify.mjs';
import { createCancellationHandler } from '../../cancellation.mjs';

// 휴대폰(브라우저) 쪽 — 등록 키를 만들고, 받은 본문을 RFC 8291 대로 푼다
const makeDevice = () => {
  const ecdh = createECDH('prime256v1');
  ecdh.generateKeys();
  const auth = randomBytes(16);
  return { ecdh, keys: { p256dh: ecdh.getPublicKey().toString('base64url'), auth: auth.toString('base64url') }, auth };
};
const decrypt = (device, body) => {
  const salt = body.subarray(0, 16);
  const idlen = body[20];
  const asPublic = body.subarray(21, 21 + idlen);
  const data = body.subarray(21 + idlen);
  const shared = device.ecdh.computeSecret(asPublic);
  const info = Buffer.concat([Buffer.from('WebPush: info\0'), device.ecdh.getPublicKey(), asPublic]);
  const ikm = Buffer.from(hkdfSync('sha256', shared, device.auth, info, 32));
  const cek = Buffer.from(hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: aes128gcm\0'), 16));
  const nonce = Buffer.from(hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: nonce\0'), 12));
  const d = createDecipheriv('aes-128-gcm', cek, nonce);
  d.setAuthTag(data.subarray(data.length - 16));
  const plain = Buffer.concat([d.update(data.subarray(0, data.length - 16)), d.final()]);
  assert.equal(plain[plain.length - 1], 2); // 마지막 기록 표시
  return plain.subarray(0, plain.length - 1).toString();
};

describe('개인 알림 내용 암호화', () => {
  it('기기 키로만 풀린다 · 머리 구조(salt 16 · rs 4096 · 공개키 65)', () => {
    const device = makeDevice();
    const body = encryptPayload('{"title":"대기에서 확정됐어요"}', device.keys);
    assert.equal(body.readUInt32BE(16), 4096);
    assert.equal(body[20], 65);
    assert.equal(decrypt(device, body), '{"title":"대기에서 확정됐어요"}');
    assert.throws(() => decrypt(makeDevice(), body));
  });
  it('키 형식이 틀리면 거절', () => {
    assert.throws(() => encryptPayload('x', { p256dh: 'abc', auth: 'abc' }), /p256dh/);
  });
});

describe('알림 문구', () => {
  it('날짜 · 활동 이름 · 나의 활동으로 이동', () => {
    assert.deepEqual(promotedMessage({ activityId: 'A1', name: '연탄 나눔', activityDate: '2026-12-05' }, 'M1'), {
      id: 'promoted#A1#M1', title: '대기에서 확정됐어요', body: '12/5 연탄 나눔 자리가 나서 참여가 확정됐어요.', url: '/#my'
    });
  });
});

const fakeAddon = ({ vapid = true, subs = [], activity = { activityId: 'A1', name: '연탄 나눔', activityDate: '2026-12-05' } } = {}) => {
  const keys = generateVapidKeys();
  return {
    send: async (command) => {
      const input = command.input;
      if (input.TableName === 'addon' && input.Key?.sk === 'VAPID') return { Item: vapid ? { pk: 'CONFIG', sk: 'VAPID', ...keys } : undefined };
      if (input.TableName === 'addon' && input.KeyConditionExpression) return { Items: subs };
      if (input.TableName === 'acts') return { Item: activity };
      throw new Error(`unexpected ${input.TableName}`);
    }
  };
};

describe('대기 → 확정 알림 보내기', () => {
  it('확정된 부원의 기기에만, 암호화 내용으로', async () => {
    const mine = makeDevice();
    const subs = [
      { id: 's1', endpoint: 'https://fcm.googleapis.com/fcm/send/aaa', memberId: 'M1', ...mine.keys },
      { id: 's2', endpoint: 'https://fcm.googleapis.com/fcm/send/bbb', memberId: 'M2', ...makeDevice().keys },
      { id: 's3', endpoint: 'https://fcm.googleapis.com/fcm/send/ccc', memberId: 'M1' } // 키 없는 옛 등록 — 건너뜀
    ];
    const calls = [];
    const notify = createPromotionNotifier({
      client: fakeAddon({ subs }), addonTable: 'addon', activitiesTable: 'acts', siteUrl: 'https://test.example',
      fetchImpl: async (url, init) => { calls.push({ url, init }); return { status: 201 }; }
    });
    const result = await notify('A1', [{ memberId: 'M1' }, { name: '회원 아님' }]);
    assert.equal(result.sent, 1);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, subs[0].endpoint);
    assert.equal(calls[0].init.headers['Content-Encoding'], 'aes128gcm');
    assert.match(calls[0].init.headers.Authorization, /^vapid t=/);
    const message = JSON.parse(decrypt(mine, calls[0].init.body));
    assert.equal(message.body, '12/5 연탄 나눔 자리가 나서 참여가 확정됐어요.');
  });

  it('푸시 키가 없거나 · 부원 번호가 없으면 아무것도 안 보낸다', async () => {
    let called = 0;
    const fetchImpl = async () => { called += 1; return { status: 201 }; };
    const sub = { id: 's1', endpoint: 'https://fcm.googleapis.com/x', memberId: 'M1', ...makeDevice().keys };
    assert.equal((await createPromotionNotifier({ client: fakeAddon({ vapid: false, subs: [sub] }), addonTable: 'addon', activitiesTable: 'acts', fetchImpl })('A1', [{ memberId: 'M1' }])).reason, 'no-vapid');
    assert.equal((await createPromotionNotifier({ client: fakeAddon({ subs: [sub] }), addonTable: 'addon', activitiesTable: 'acts', fetchImpl })('A1', [{ name: '비회원' }])).reason, 'skip');
    assert.equal((await createPromotionNotifier({ client: fakeAddon({ subs: [sub] }), addonTable: undefined, fetchImpl })('A1', [{ memberId: 'M1' }])).reason, 'skip');
    assert.equal(called, 0);
  });

  it('DB 오류 · 너무 오래 걸려도 throw 하지 않는다', async () => {
    const broken = createPromotionNotifier({ client: { send: async () => { throw new Error('boom'); } }, addonTable: 'addon' });
    assert.equal((await broken('A1', [{ memberId: 'M1' }])).reason, 'error');
    const slow = createPromotionNotifier({ client: { send: () => new Promise(() => {}) }, addonTable: 'addon', limitMs: 20 });
    assert.equal((await slow('A1', [{ memberId: 'M1' }])).reason, 'timeout');
  });
});

describe('취소 흐름에서 부르기', () => {
  const salt = 'fixed-test-salt';
  const passwordHash = scryptSync('1234', salt, 64).toString('hex');
  const app = (o = {}) => ({ activityId: 'ACT-TEST-001', applicantKey: 'MEMBER#홍길동', applicationId: 'a1', applicantRole: 'MEMBER', name: '홍길동', normalizedName: '홍길동', passwordSalt: salt, passwordHash, createdAt: '2026-07-21T01:00:00.000Z', status: 'CONFIRMED', ...o });
  it('부원이 취소해 대기자가 확정되면 그 대기자에게 알림', async () => {
    const waiting = app({ applicantKey: 'MEMBER#김대기', applicationId: 'a2', name: '김대기', normalizedName: '김대기', memberId: 'M-WAIT', status: 'WAITLISTED' });
    const client = { send: async (c) => (c.input?.Key ? { Item: app() } : c.input?.KeyConditionExpression ? { Items: [waiting] } : {}) };
    const seen = [];
    const handler = createCancellationHandler(client, 'acts', 'apps', () => new Date('2026-07-21T08:00:00.000Z'), async (activityId, list) => { seen.push({ activityId, ids: list.map((a) => a.memberId) }); });
    const r = await handler({ body: JSON.stringify({ activityId: 'ACT-TEST-001', applicantRole: 'MEMBER', name: '홍길동', password: '1234' }) });
    assert.equal(JSON.parse(r.body).promotedWaitingApplicant, true, r.body);
    assert.deepEqual(seen, [{ activityId: 'ACT-TEST-001', ids: ['M-WAIT'] }]);
  });
});
