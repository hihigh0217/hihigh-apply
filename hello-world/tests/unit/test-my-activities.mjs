import assert from 'node:assert/strict';
import test from 'node:test';
import { createHandler, summarize } from '../../my-activities.mjs';
import { buildDemoItems } from '../../demo-seed.mjs';
import { createAdjustmentsHandler } from '../../admin-adjustments.mjs';

const NOW = Date.parse('2026-11-18T03:00:00+09:00');
const MEMBER = 'f'.repeat(32);

test('데모 데이터 → 내 활동: 참여 3 · 불참 1 · 취소 1 · 예정 1, 신청 안 한 활동은 안 보임', () => {
  const { activities, applications } = buildDemoItems({ memberId: MEMBER, memberName: '테스트1', secret: 'm:x', now: NOW });
  const mine = applications.filter((a) => a.memberId === MEMBER);
  const byId = new Map(activities.map((a) => [a.activityId, a]));
  const { summary, items } = summarize(mine, byId, NOW);
  assert.equal(items.length, 6);
  assert.deepEqual(items.map((i) => i.state), ['UPCOMING', 'CANCELLED', 'PARTICIPATED', 'PARTICIPATED', 'ABSENT', 'PARTICIPATED']);
  assert.equal(summary.participated, 3);
  assert.equal(summary.upcoming, 1);
  assert.equal(summary.bucket, 1);
  assert.equal(summary.volunteer, 2);
  assert.equal(summary.event, 0);
  assert.ok(applications.some((a) => !a.memberId), '다른 친구 신청도 들어감');
});

test('같은 활동에 일반 · 기자단 둘 다 있어도 1회', () => {
  const act = { activityId: 'ACT-1', name: 'a', type: 'VOLUNTEER', activityDate: '2026-11-01', startTime: '10:00' };
  const apps = [{ activityId: 'ACT-1', applicantRole: 'MEMBER', status: 'CONFIRMED' }, { activityId: 'ACT-1', applicantRole: 'REPORTER', status: 'CONFIRMED' }];
  assert.equal(summarize(apps, new Map([['ACT-1', act]]), NOW).summary.participated, 1);
});

test('취소된 활동(activityStatus CANCELLED)은 내역에서 빠짐', () => {
  const act = { activityId: 'ACT-1', name: 'a', type: 'VOLUNTEER', activityDate: '2026-11-01', startTime: '10:00', activityStatus: 'CANCELLED' };
  assert.equal(summarize([{ activityId: 'ACT-1', status: 'CONFIRMED' }], new Map([['ACT-1', act]]), NOW).items.length, 0);
});

test('핸들러: 로그인 정보의 memberId로만 조회', async () => {
  const sent = [];
  const client = { send: async (cmd) => {
    sent.push(cmd);
    if (cmd.constructor.name === 'QueryCommand') return { Items: [{ activityId: 'ACT-1', status: 'CONFIRMED', applicantRole: 'MEMBER' }] };
    return { Responses: { acts: [{ activityId: 'ACT-1', name: '연탄', type: 'VOLUNTEER', activityDate: '2026-11-01', startTime: '10:00' }] } };
  } };
  const h = createHandler(client, 'acts', 'apps', () => NOW);
  assert.equal((await h({ requestContext: { authorizer: {} } })).statusCode, 401);
  const res = await h({ requestContext: { authorizer: { memberId: MEMBER, memberName: '테스트1' } } });
  const body = JSON.parse(res.body);
  assert.equal(sent[0].input.IndexName, 'MemberIndex');
  assert.equal(sent[0].input.ExpressionAttributeValues[':m'], MEMBER);
  assert.equal(body.summary.participated, 1);
  assert.equal(body.name, '테스트1');
});

test('보정 기록: 공통 비번 로그인(adminName)으로도 저장되고 처리자는 그 이름', async () => {
  const sent = [];
  const h = createAdjustmentsHandler({ send: async (c) => { sent.push(c.input); return {}; } }, 'adj', () => new Date('2026-11-18T00:00:00Z'));
  const res = await h({ httpMethod: 'POST', body: JSON.stringify({ adjustmentId: '11111111-2222-3333-4444-555555555555', name: '테스트1', activityDate: '2026-11-01', count: 1, reason: 'OT 참여' }), requestContext: { authorizer: { adminName: '김성현' } } });
  assert.ok(res.statusCode < 300, res.body);
  assert.ok(JSON.stringify(sent).includes('김성현'));
});

test('열매 고르기: 8회 미만이면 거절, 8회 이상이면 본인 것만 저장, 목록에 없는 열매는 400', async () => {
  const fake = (n) => {
    const sent = [];
    const acts = Array.from({ length: n }, (_, i) => ({ activityId: `ACT-${i}`, name: 'a', type: 'VOLUNTEER', activityDate: '2026-11-01', startTime: '10:00' }));
    const client = { send: async (cmd) => {
      sent.push(cmd);
      const kind = cmd.constructor.name;
      if (kind === 'QueryCommand') return { Items: acts.map((a) => ({ activityId: a.activityId, status: 'CONFIRMED' })) };
      if (kind === 'BatchGetCommand') return { Responses: { acts } };
      if (kind === 'GetCommand') return { Item: { fruit: 'peach' } };
      return {};
    } };
    return { sent, h: createHandler(client, 'acts', 'apps', () => NOW, 'members') };
  };
  const ev = (fruit) => ({ httpMethod: 'POST', resource: '/me/fruit', body: JSON.stringify({ fruit }), requestContext: { authorizer: { memberId: MEMBER, memberName: '테스트1' } } });
  assert.equal((await fake(7).h(ev('apple'))).statusCode, 403);
  assert.equal((await fake(9).h(ev('banana'))).statusCode, 400);
  const ok = fake(8);
  assert.equal((await ok.h(ev('cherry'))).statusCode, 200);
  const update = ok.sent.find((c) => c.constructor.name === 'UpdateCommand').input;
  assert.deepEqual([update.Key.memberId, update.ExpressionAttributeValues[':f']], [MEMBER, 'cherry']);
  const got = JSON.parse((await ok.h({ requestContext: { authorizer: { memberId: MEMBER, memberName: '테스트1' } } })).body);
  assert.equal(got.fruit, 'peach');
});

test('대기 순번: 신청 시각 순, 같은 시각이면 applicantKey 순', async () => {
  const { waitlistPosition } = await import('../../my-activities.mjs');
  const mine = { applicantKey: 'k3', createdAt: '2026-11-10T01:00:00Z' };
  const list = [{ applicantKey: 'k1', createdAt: '2026-11-10T00:00:00Z' }, mine, { applicantKey: 'k2', createdAt: '2026-11-10T01:00:00Z' }, { applicantKey: 'k9', createdAt: '2026-11-11T00:00:00Z' }];
  assert.equal(waitlistPosition(mine, list), 3);
  assert.equal(waitlistPosition(list[0], list), 1);
});

test('핸들러: 대기 중인 활동에 waitlistNo, 순번 조회가 실패해도 목록은 보임', async () => {
  const act = { activityId: 'ACT-9', name: '연말 파티', type: 'BUCKET', activityDate: '2026-12-13', startTime: '18:00' };
  const mine = { activityId: 'ACT-9', status: 'WAITLISTED', applicantRole: 'MEMBER', applicantKey: 'me', createdAt: '2026-11-17T00:00:00Z' };
  const make = (fail) => ({ send: async (cmd) => {
    if (cmd.constructor.name === 'QueryCommand' && cmd.input.IndexName) return { Items: [mine] };
    if (cmd.constructor.name === 'QueryCommand') { if (fail) throw Object.assign(new Error('x'), { name: 'AccessDenied' }); return { Items: [{ applicantKey: 'a', createdAt: '2026-11-16T00:00:00Z' }, mine] }; }
    return { Responses: { acts: [act] } };
  } });
  const ok = JSON.parse((await createHandler(make(false), 'acts', 'apps', () => NOW)({ requestContext: { authorizer: { memberId: MEMBER } } })).body);
  assert.equal(ok.items[0].waitlistNo, 2);
  const res = await createHandler(make(true), 'acts', 'apps', () => NOW)({ requestContext: { authorizer: { memberId: MEMBER } } });
  assert.equal(res.statusCode, 200);
  assert.equal(JSON.parse(res.body).items[0].waitlistNo, undefined);
});
