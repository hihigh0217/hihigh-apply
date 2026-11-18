import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createHandler, createMemberAuthorizer, createMemberStore, memberIdFor, memberSecretFor, normalizePhone, parseRosterText,
  signMemberToken, verifyMemberToken, MEMBER_MAX_FAILURES
} from '../../member-auth.mjs';
import { signToken } from '../../admin-auth.mjs';
import { memberFromEvent } from '../../member-context.mjs';

const KEY = 'a'.repeat(64);
const memoryStore = () => {
  const s = {
    members: new Map(), failures: new Map(),
    async getMemberKey() { return KEY; },
    async getFailures(ip) { return s.failures.get(ip) || 0; },
    async addFailure(ip) { s.failures.set(ip, (s.failures.get(ip) || 0) + 1); },
    async get(id) { return s.members.get(id) || null; },
    async list() { return [...s.members.values()]; },
    async addIfMissing(item) { if (s.members.has(item.memberId)) return false; s.members.set(item.memberId, { ...item }); return true; },
    async remove(id) { s.members.delete(id); },
    async forceLogout(id) { const m = s.members.get(id); if (!m) return null; m.loginVersion = (m.loginVersion || 1) + 1; return m; },
    async recordLogin(id) { const m = s.members.get(id); if (m) m.lastLoginAt = 'now'; },
    async setResting(id, resting, at) { const m = s.members.get(id); if (!m) return null; if (resting) { m.memberStatus = 'RESTING'; m.restingSince = at; m.loginVersion = (m.loginVersion || 1) + 1; } else { delete m.memberStatus; delete m.restingSince; } return m; }
  };
  return s;
};
const ev = (method, resource, body, extra = {}) => ({ httpMethod: method, resource, body: JSON.stringify(body ?? {}), requestContext: { identity: { sourceIp: '1.1.1.1' } }, ...extra });
const asAdmin = { requestContext: { authorizer: { adminName: '회장' } } };

test('전화번호 여러 형식 → 01012345678', () => {
  for (const v of ['010-1234-5678', '01012345678', '1234-5678', '12345678', '010 1234 5678', '+82 10-1234-5678']) {
    assert.equal(normalizePhone(v), '01012345678', v);
  }
  assert.equal(normalizePhone('1234567'), null);
  assert.equal(normalizePhone('02-123-4567'), null);
  assert.equal(normalizePhone(''), null);
});

test('명단 붙여넣기: 탭 · 쉼표 · 공백, 제목줄 건너뛰기, 오류 줄 표시', () => {
  const { rows, errors } = parseRosterText('이름\t전화번호\n김성현\t010-1234-5678\n이하늘, 01098765432\n박 민수 010 5555 6666\n최\t01011112222\n정다은\t02-123-4567');
  assert.deepEqual(rows.map((r) => [r.name, r.phone]), [['김성현', '01012345678'], ['이하늘', '01098765432'], ['박 민수', '01055556666']]);
  assert.equal(errors.length, 2);
});

test('memberId는 번호 원문 없이 같은 번호면 항상 같고, 번호가 다르면 다름', () => {
  assert.equal(memberIdFor('01012345678', KEY), memberIdFor(normalizePhone('010-1234-5678'), KEY));
  assert.notEqual(memberIdFor('01012345678', KEY), memberIdFor('01012345679', KEY));
  assert.match(memberIdFor('01012345678', KEY), /^[a-f0-9]{32}$/);
});

test('임원진 토큰은 부원 토큰으로 통하지 않음', () => {
  const adminLike = signToken({ n: '회장', v: 1, exp: Date.now() + 1e6 }, KEY);
  assert.equal(verifyMemberToken(adminLike, KEY), null);
  const t = signMemberToken({ id: 'x'.repeat(32), n: '김성현', lv: 1, exp: Date.now() + 1e6 }, KEY);
  assert.equal(verifyMemberToken(t, KEY).n, '김성현');
});

test('명단 올리기 → 전화번호 8자리만으로 바로 로그인', async () => {
  const store = memoryStore(); const h = createHandler(store);
  const up = JSON.parse((await h(ev('POST', '/admin/members', { rows: [{ name: '김성현', phone: '010-1234-5678' }, { name: '김성현 중복', phone: '01012345678' }, { name: '이하늘', phone: '01098765432' }, { name: 'x', phone: '1' }] }, asAdmin))).body);
  assert.deepEqual([up.added, up.existing, up.invalid.length], [2, 1, 1]);

  const res = await h(ev('POST', '/member/login', { phone: '12345678' }));
  assert.equal(res.statusCode, 200);
  const body = JSON.parse(res.body);
  assert.ok(body.token);
  assert.equal(body.name, '김성현');
  assert.equal((await h(ev('POST', '/member/login', { phone: '1234' }))).statusCode, 400);
});

test('명단에 없는 번호는 404, 같은 곳에서 많이 틀리면 잠김', async () => {
  const store = memoryStore(); const h = createHandler(store);
  await h(ev('POST', '/admin/members', { rows: [{ name: '김성현', phone: '01012345678' }] }, asAdmin));
  assert.equal((await h(ev('POST', '/member/login', { phone: '00000000' }))).statusCode, 404);
  for (let i = 1; i < MEMBER_MAX_FAILURES; i += 1) await h(ev('POST', '/member/login', { phone: `0000000${i % 10}` }));
  assert.equal((await h(ev('POST', '/member/login', { phone: '12345678' }))).statusCode, 429);
  // 다른 곳(IP)은 영향 없음
  const other = { ...ev('POST', '/member/login', { phone: '12345678' }), requestContext: { identity: { sourceIp: '2.2.2.2' } } };
  assert.equal((await h(other)).statusCode, 200);
});

test('임원진이 아니면 명단 API 거절', async () => {
  const h = createHandler(memoryStore());
  assert.equal((await h(ev('GET', '/admin/members'))).statusCode, 401);
});

test('권한 확인: 로그인 정보로 이름 · 비밀값 주입, 로그인 끊기 · 명단 삭제하면 무효', async () => {
  const store = memoryStore(); const h = createHandler(store); const auth = createMemberAuthorizer(store);
  await h(ev('POST', '/admin/members', { rows: [{ name: '김성현', phone: '01012345678' }] }, asAdmin));
  const { token } = JSON.parse((await h(ev('POST', '/member/login', { phone: '12345678' }))).body);
  const ok = await auth({ headers: { authorization: token }, methodArn: 'arn' });
  const id = memberIdFor('01012345678', KEY);
  assert.equal(ok.context.memberName, '김성현');
  assert.equal(ok.context.memberSecret, memberSecretFor(id, KEY));
  assert.deepEqual(memberFromEvent({ requestContext: { authorizer: ok.context } }), { id, name: '김성현', secret: memberSecretFor(id, KEY) });

  await h(ev('POST', '/admin/members/{memberId}/logout', {}, { ...asAdmin, pathParameters: { memberId: id } }));
  await assert.rejects(auth({ headers: { Authorization: token }, methodArn: 'arn' }), /Unauthorized/);

  const t2 = JSON.parse((await h(ev('POST', '/member/login', { phone: '01012345678' }))).body).token;
  assert.ok(await auth({ headers: { Authorization: t2 }, methodArn: 'arn' }));
  await h(ev('DELETE', '/admin/members/{memberId}', {}, { ...asAdmin, pathParameters: { memberId: id } }));
  await assert.rejects(auth({ headers: { Authorization: t2 }, methodArn: 'arn' }), /Unauthorized/);
});

test('명단 목록에는 전화번호 원문이 없음(뒤 4자리만)', async () => {
  const store = memoryStore(); const h = createHandler(store);
  await h(ev('POST', '/admin/members', { rows: [{ name: '김성현', phone: '01012345678' }] }, asAdmin));
  const body = (await h(ev('GET', '/admin/members', null, asAdmin))).body;
  assert.ok(!body.includes('1234') && !body.includes('0101'));
  assert.equal(JSON.parse(body).members[0].phoneLast4, '5678');
  for (const m of store.members.values()) assert.ok(!JSON.stringify(m).includes('01012345678'));
});

test('실제 저장소: 틀린 횟수는 설정 표에 부원용 열쇠로 따로 셈', async () => {
  const calls = [];
  const settings = { getSecret: async () => KEY, getFailures: async (k) => { calls.push(k); return 0; }, addFailure: async (k) => calls.push(k) };
  const store = createMemberStore({ send: async () => ({}) }, 'members', settings);
  await store.getFailures('9.9.9.9'); await store.addFailure('9.9.9.9');
  assert.deepEqual(calls, ['member:9.9.9.9', 'member:9.9.9.9']);
});

test('명단에서 빼기 · 로그인 끊기 → 그 사람 기기의 알림 등록도 지움', async () => {
  const store = memoryStore(); const removed = [];
  const h = createHandler(store, () => Date.now(), async (id) => { removed.push(id); return 1; });
  await h(ev('POST', '/admin/members', { rows: [{ name: '김성현', phone: '01012345678' }] }, asAdmin));
  const id = memberIdFor('01012345678', KEY);
  await h(ev('POST', '/admin/members/{memberId}/logout', {}, { ...asAdmin, pathParameters: { memberId: id } }));
  await h(ev('DELETE', '/admin/members/{memberId}', {}, { ...asAdmin, pathParameters: { memberId: id } }));
  assert.deepEqual(removed, [id, id]);
});

test('알림 정리 함수: 그 부원의 등록만 지움', async () => {
  const { removePushFor } = await import('../../member-auth.mjs');
  const items = [{ pk: 'PUSHSUB', sk: 'a', id: 'a', memberId: 'm1' }, { pk: 'PUSHSUB', sk: 'b', id: 'b', memberId: 'm2' }, { pk: 'PUSHSUB', sk: 'c', id: 'c', memberId: 'm1' }];
  const deleted = [];
  const client = { send: async (cmd) => { if (cmd.constructor.name === 'QueryCommand') return { Items: items }; deleted.push(cmd.input.Key.sk); return {}; } };
  assert.equal(await removePushFor(client, 'addon')('m1'), 2);
  assert.deepEqual(deleted.sort(), ['a', 'c']);
  assert.equal(await removePushFor(client, undefined)('m1'), 0);
});

test('새 기수 명단 맞추기: 신입 추가 · 연임 유지 · 나머지는 쉬는 중(기록 보존), 미리보기는 안 바꿈', async () => {
  const store = memoryStore(); const pushed = [];
  const h = createHandler(store, () => Date.now(), async (id) => { pushed.push(id); return 0; });
  await h(ev('POST', '/admin/members', { rows: [{ name: '연임자', phone: '01011110001' }, { name: '탈퇴자', phone: '01011110002' }, { name: '번호로연임', phone: '01011110003' }] }, asAdmin));
  const id = (p) => memberIdFor(p, KEY);
  const body = { add: [{ name: '신입', phone: '010-2222-0001' }, { name: '번호로연임', phone: '01011110003' }], keepIds: [id('01011110001')] };

  const preview = JSON.parse((await h(ev('POST', '/admin/members/sync', { ...body, dryRun: true }, asAdmin))).body);
  assert.deepEqual([preview.add.map((m) => m.name), preview.keep.map((m) => m.name).sort(), preview.rest.map((m) => m.name)], [['신입'], ['번호로연임', '연임자'], ['탈퇴자']]);
  assert.equal(store.members.size, 3, '미리보기는 아무것도 바꾸지 않음');

  assert.equal((await h(ev('POST', '/admin/members/sync', { ...body, expectRest: 5 }, asAdmin))).statusCode, 409);
  const applied = JSON.parse((await h(ev('POST', '/admin/members/sync', { ...body, expectRest: 1 }, asAdmin))).body);
  assert.deepEqual([applied.added, applied.kept, applied.reactivated, applied.rested], [1, 2, 0, 1]);
  assert.equal(store.members.get(id('01011110002')).memberStatus, 'RESTING');
  assert.deepEqual(pushed, [id('01011110002')]);

  // 쉬는 중이면 로그인 막힘, 다시 활성화하면 같은 번호로 그대로 로그인
  assert.equal((await h(ev('POST', '/member/login', { phone: '11110002' }))).statusCode, 403);
  await h(ev('POST', '/admin/members/{memberId}/activate', {}, { ...asAdmin, pathParameters: { memberId: id('01011110002') } }));
  assert.equal((await h(ev('POST', '/member/login', { phone: '11110002' }))).statusCode, 200);
});

test('명단 맞추기: 쉬는 중이던 사람이 연임 명단에 있으면 다시 활성화, 모르는 부원 번호 · 잘못된 줄은 거절', async () => {
  const store = memoryStore(); const h = createHandler(store, () => Date.now(), async () => 0);
  await h(ev('POST', '/admin/members', { rows: [{ name: '복귀자', phone: '01033330001' }] }, asAdmin));
  const back = memberIdFor('01033330001', KEY);
  await store.setResting(back, true, 'x');
  const r = JSON.parse((await h(ev('POST', '/admin/members/sync', { keepIds: [back], expectRest: 0 }, asAdmin))).body);
  assert.equal(r.reactivated, 1);
  assert.equal(store.members.get(back).memberStatus, undefined);
  assert.equal((await h(ev('POST', '/admin/members/sync', { keepIds: ['f'.repeat(32)], dryRun: true }, asAdmin))).statusCode, 400);
  assert.equal((await h(ev('POST', '/admin/members/sync', { add: [{ name: '김', phone: '1' }], dryRun: true }, asAdmin))).statusCode, 400);
  assert.equal((await h(ev('POST', '/admin/members/sync', { dryRun: true }))).statusCode, 401);
});

test('쉬는 중이 되면 그 전 로그인도 바로 무효', async () => {
  const store = memoryStore(); const h = createHandler(store, () => Date.now(), async () => 0); const auth = createMemberAuthorizer(store);
  await h(ev('POST', '/admin/members', { rows: [{ name: '김성현', phone: '01012345678' }] }, asAdmin));
  const { token } = JSON.parse((await h(ev('POST', '/member/login', { phone: '12345678' }))).body);
  assert.ok(await auth({ headers: { Authorization: token }, methodArn: 'arn' }));
  await h(ev('POST', '/admin/members/sync', { add: [{ name: '다른사람', phone: '01099990000' }], expectRest: 1 }, asAdmin));
  await assert.rejects(auth({ headers: { Authorization: token }, methodArn: 'arn' }), /Unauthorized/);
});
