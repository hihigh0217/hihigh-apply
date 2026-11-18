import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createHandler, createMemberAuthorizer, memberIdFor, memberSecretFor, parseBirth, parseRosterText,
  signMemberToken, verifyMemberToken, MEMBER_MAX_FAILURES
} from '../../member-auth.mjs';
import { signToken } from '../../admin-auth.mjs';
import { memberFromEvent } from '../../member-context.mjs';

const KEY = 'a'.repeat(64);
const memoryStore = () => {
  const s = {
    members: new Map(),
    async getMemberKey() { return KEY; },
    async get(id) { return s.members.get(id) || null; },
    async list() { return [...s.members.values()]; },
    async addIfMissing(item) { if (s.members.has(item.memberId)) return false; s.members.set(item.memberId, { ...item }); return true; },
    async remove(id) { s.members.delete(id); },
    async setPin(id, hash, { onlyIfEmpty }) { const m = s.members.get(id); if (!m || (onlyIfEmpty && m.pinHash)) return false; m.pinSalt = hash.passwordSalt; m.pinHash = hash.passwordHash; return true; },
    async resetPin(id) { const m = s.members.get(id); if (!m) return null; delete m.pinHash; delete m.pinSalt; m.pinVersion = (m.pinVersion || 1) + 1; return m; },
    async recordFailure(id, c, l) { const m = s.members.get(id); m.failCount = c; if (l) m.lockedUntil = l; },
    async recordLogin(id) { const m = s.members.get(id); m.failCount = 0; delete m.lockedUntil; }
  };
  return s;
};
const ev = (method, resource, body, extra = {}) => ({ httpMethod: method, resource, body: JSON.stringify(body ?? {}), ...extra });
const asAdmin = { requestContext: { authorizer: { adminName: '회장' } } };

test('생년월일 여러 형식', () => {
  assert.equal(parseBirth('050314', 2026), '2005-03-14');
  assert.equal(parseBirth('990101', 2026), '1999-01-01');
  assert.equal(parseBirth('19990101', 2026), '1999-01-01');
  assert.equal(parseBirth('1999.1.1', 2026), '1999-01-01');
  assert.equal(parseBirth('2005-02-30', 2026), null);
  assert.equal(parseBirth('abc', 2026), null);
});

test('명단 붙여넣기: 탭 · 쉼표 · 공백, 제목줄 건너뛰기, 오류 줄 표시', () => {
  const { rows, errors } = parseRosterText('이름\t생년월일\n김성현\t2005-03-14\n이하늘, 040822\n박 민수 20060105\n최\t050101\n정다은\t05-13-01', 2026);
  assert.deepEqual(rows.map((r) => r.name), ['김성현', '이하늘', '박 민수']);
  assert.equal(errors.length, 2);
});

test('memberId는 생년월일 원문 없이 같은 사람이면 항상 같고, 동명이인은 다름', () => {
  assert.equal(memberIdFor('김성현', '2005-03-14', KEY), memberIdFor(' 김성현 ', '2005-03-14', KEY));
  assert.notEqual(memberIdFor('김성현', '2005-03-14', KEY), memberIdFor('김성현', '2004-03-14', KEY));
  assert.match(memberIdFor('김성현', '2005-03-14', KEY), /^[a-f0-9]{32}$/);
});

test('임원진 토큰은 부원 토큰으로 통하지 않음', () => {
  const adminLike = signToken({ n: '회장', v: 1, exp: Date.now() + 1e6 }, KEY);
  assert.equal(verifyMemberToken(adminLike, KEY), null);
  const t = signMemberToken({ id: 'x'.repeat(32), n: '김성현', pv: 1, exp: Date.now() + 1e6 }, KEY);
  assert.equal(verifyMemberToken(t, KEY).n, '김성현');
});

test('명단 올리기 → 처음 로그인 PIN 정하기 → 다음엔 PIN 확인', async () => {
  const store = memoryStore(); const h = createHandler(store);
  const up = JSON.parse((await h(ev('POST', '/admin/members', { rows: [{ name: '김성현', birth: '050314' }, { name: '김성현', birth: '2005-03-14' }, { name: '이하늘', birth: '040822' }, { name: 'x', birth: '1' }] }, asAdmin))).body);
  assert.deepEqual([up.added, up.existing, up.invalid.length], [2, 1, 1]);

  const first = JSON.parse((await h(ev('POST', '/member/login', { name: '김성현', birth: '050314' }))).body);
  assert.deepEqual([first.needsPin, first.isNew], [true, true]);
  assert.equal((await h(ev('POST', '/member/login', { name: '김성현', birth: '050314', pin: '12a4' }))).statusCode, 400);
  const set = JSON.parse((await h(ev('POST', '/member/login', { name: '김성현', birth: '050314', pin: '1234' }))).body);
  assert.ok(set.token);

  const again = JSON.parse((await h(ev('POST', '/member/login', { name: '김성현', birth: '050314' }))).body);
  assert.deepEqual([again.needsPin, again.isNew], [true, false]);
  assert.equal((await h(ev('POST', '/member/login', { name: '김성현', birth: '050314', pin: '9999' }))).statusCode, 401);
  assert.equal((await h(ev('POST', '/member/login', { name: '김성현', birth: '050314', pin: '1234' }))).statusCode, 200);
});

test('명단에 없으면 404, 임원진 아니면 명단 API 거절', async () => {
  const h = createHandler(memoryStore());
  assert.equal((await h(ev('POST', '/member/login', { name: '모르는사람', birth: '050314' }))).statusCode, 404);
  assert.equal((await h(ev('GET', '/admin/members'))).statusCode, 401);
});

test('PIN 5번 틀리면 잠김', async () => {
  let now = 1_000_000;
  const store = memoryStore(); const h = createHandler(store, () => now);
  await h(ev('POST', '/admin/members', { rows: [{ name: '김성현', birth: '050314' }] }, asAdmin));
  await h(ev('POST', '/member/login', { name: '김성현', birth: '050314', pin: '1234' }));
  for (let i = 0; i < MEMBER_MAX_FAILURES; i += 1) await h(ev('POST', '/member/login', { name: '김성현', birth: '050314', pin: '0000' }));
  assert.equal((await h(ev('POST', '/member/login', { name: '김성현', birth: '050314', pin: '1234' }))).statusCode, 429);
  now += 11 * 60 * 1000;
  assert.equal((await h(ev('POST', '/member/login', { name: '김성현', birth: '050314', pin: '1234' }))).statusCode, 200);
});

test('권한 확인: 로그인 정보로 이름 · 비밀값 주입, PIN 초기화 · 명단 삭제하면 그 로그인은 무효', async () => {
  const store = memoryStore(); const h = createHandler(store); const auth = createMemberAuthorizer(store);
  await h(ev('POST', '/admin/members', { rows: [{ name: '김성현', birth: '050314' }] }, asAdmin));
  const { token } = JSON.parse((await h(ev('POST', '/member/login', { name: '김성현', birth: '050314', pin: '1234' }))).body);
  const ok = await auth({ headers: { authorization: token }, methodArn: 'arn' });
  const id = memberIdFor('김성현', '2005-03-14', KEY);
  assert.equal(ok.context.memberName, '김성현');
  assert.equal(ok.context.memberSecret, memberSecretFor(id, KEY));
  assert.deepEqual(memberFromEvent({ requestContext: { authorizer: ok.context } }), { id, name: '김성현', secret: memberSecretFor(id, KEY) });

  await h(ev('POST', '/admin/members/{memberId}/pin-reset', {}, { ...asAdmin, pathParameters: { memberId: id } }));
  await assert.rejects(auth({ headers: { Authorization: token }, methodArn: 'arn' }), /Unauthorized/);

  const relog = await h(ev('POST', '/member/login', { name: '김성현', birth: '050314', pin: '5678' }));
  const t2 = JSON.parse(relog.body).token;
  assert.ok(await auth({ headers: { Authorization: t2 }, methodArn: 'arn' }));
  await h(ev('DELETE', '/admin/members/{memberId}', {}, { ...asAdmin, pathParameters: { memberId: id } }));
  await assert.rejects(auth({ headers: { Authorization: t2 }, methodArn: 'arn' }), /Unauthorized/);
});

test('명단 목록에는 생년월일 원문이 없음', async () => {
  const store = memoryStore(); const h = createHandler(store);
  await h(ev('POST', '/admin/members', { rows: [{ name: '김성현', birth: '050314' }] }, asAdmin));
  const body = (await h(ev('GET', '/admin/members', null, asAdmin))).body;
  assert.ok(!body.includes('0314') && !body.includes('03-14'));
  assert.equal(JSON.parse(body).members[0].birthYear, 2005);
});

test('실제 저장소 setPin: hashPassword 결과를 그대로 DynamoDB 값으로 보냄', async () => {
  const { createMemberStore } = await import('../../member-auth.mjs');
  const { hashPassword } = await import('../../admin-auth.mjs');
  const sent = [];
  const client = { send: async (cmd) => { sent.push(cmd.input); return {}; } };
  const store = createMemberStore(client, 'members', { getSecret: async () => KEY });
  await store.setPin('a'.repeat(32), hashPassword('1234'), { onlyIfEmpty: true });
  const v = sent[0].ExpressionAttributeValues;
  assert.ok(v[':s'] && v[':h'], 'salt · hash 값이 비어 있으면 안 됨');
});

test('기억한 기기: 부원 번호 + PIN만으로 로그인, 틀리면 잠금 규칙 그대로, 명단에서 빠지면 이름부터 다시', async () => {
  const store = memoryStore(); const h = createHandler(store);
  await h(ev('POST', '/admin/members', { rows: [{ name: '김성현', birth: '050314' }] }, asAdmin));
  const first = JSON.parse((await h(ev('POST', '/member/login', { name: '김성현', birth: '050314', pin: '1234' }))).body);
  assert.match(first.memberId, /^[a-f0-9]{32}$/);
  const ask = JSON.parse((await h(ev('POST', '/member/login', { memberId: first.memberId }))).body);
  assert.deepEqual([ask.needsPin, ask.isNew], [true, false]);
  assert.equal((await h(ev('POST', '/member/login', { memberId: first.memberId, pin: '0000' }))).statusCode, 401);
  const ok = JSON.parse((await h(ev('POST', '/member/login', { memberId: first.memberId, pin: '1234' }))).body);
  assert.ok(ok.token);
  await h(ev('DELETE', '/admin/members/{memberId}', {}, { ...asAdmin, pathParameters: { memberId: first.memberId } }));
  const gone = await h(ev('POST', '/member/login', { memberId: first.memberId, pin: '1234' }));
  assert.equal(gone.statusCode, 404);
  assert.equal(JSON.parse(gone.body).needsIdentity, true);
  assert.equal((await h(ev('POST', '/member/login', { memberId: 'nope', pin: '1234' }))).statusCode, 400);
});
