// 신청 시작 전 푸시 알림 API(addon-api.mjs) 테스트
import assert from 'node:assert/strict';
import test from 'node:test';
import { createAddonApi } from '../../addon-api.mjs';

// DynamoDB 흉내(메모리). addon-api.mjs 가 쓰는 명령만 지원한다.
const fakeDynamo = (activities = []) => {
  const items = new Map();
  const k = (key) => `${key.pk}|${key.sk}`;
  return {
    items,
    async send(cmd) {
      const i = cmd.input;
      switch (cmd.constructor.name) {
        case 'GetCommand': return { Item: items.get(k(i.Key)) };
        case 'PutCommand':
          if (i.ConditionExpression && items.has(k(i.Item))) throw Object.assign(new Error('exists'), { name: 'ConditionalCheckFailedException' });
          items.set(k(i.Item), structuredClone(i.Item));
          return {};
        case 'DeleteCommand': items.delete(k(i.Key)); return {};
        case 'UpdateCommand': {
          const item = items.get(k(i.Key));
          for (const part of i.UpdateExpression.replace(/^SET /, '').split(', ')) {
            const [n, v] = part.split(' = ');
            item[i.ExpressionAttributeNames[n]] = i.ExpressionAttributeValues[v];
          }
          return {};
        }
        case 'QueryCommand': return { Items: [...items.values()].filter((x) => x.pk === i.ExpressionAttributeValues[':pk']).map((x) => structuredClone(x)) };
        case 'ScanCommand': return { Items: activities };
        default: throw new Error(`unsupported ${cmd.constructor.name}`);
      }
    }
  };
};

const NOW = Date.parse('2026-11-20T19:50:00+09:00'); // 신청 시작 10분 전
const ACTIVITY = { activityId: 'ACT-1', name: '연탄 나눔 봉사', activityDate: '2026-11-23', memberOpenAt: '2026-11-20T20:00:00+09:00', publicStatus: 'PUBLIC', memberRecruitmentStatus: 'OPEN', activityStatus: 'ACTIVE', memberCapacity: 20 };
const ENDPOINT = 'https://fcm.googleapis.com/fcm/send/abc';
const MEMBER = { memberId: 'm'.repeat(32), memberName: '테스트1', memberSecret: 'm:x' };
const ADMIN = { adminName: '회장' };

const setup = () => {
  const client = fakeDynamo([ACTIVITY]);
  const pushes = [];
  const clock = { ms: NOW };
  const api = createAddonApi({
    client,
    addonTable: 'addon',
    activitiesTable: 'acts',
    siteUrl: 'https://example.com',
    now: () => clock.ms,
    fetchImpl: async (url, init) => { pushes.push({ url, init }); return { status: 201 }; }
  });
  const call = async (httpMethod, resource, { body, authorizer } = {}) => {
    const res = await api.handler({ httpMethod, resource, body: body && JSON.stringify(body), requestContext: { authorizer } });
    return { status: res.statusCode, data: JSON.parse(res.body) };
  };
  return { api, client, pushes, clock, call };
};

test('설정: 처음엔 기본값(10분 전 알림), 푸시 키는 한 번 만들어 계속 같은 값', async () => {
  const { call, client } = setup();
  const first = await call('GET', '/addon/config');
  assert.equal(first.status, 200);
  assert.equal(first.data.rules[0].offsetMin, 10);
  assert.match(first.data.vapidPublicKey, /^[\w-]{80,}$/);
  assert.equal((await call('GET', '/addon/config')).data.vapidPublicKey, first.data.vapidPublicKey);
  const privateKey = client.items.get('CONFIG|VAPID').privateKey;
  assert.ok(privateKey, '개인키는 표에만 있다');
  assert.equal(JSON.stringify(first.data).includes(privateKey), false, '응답에는 개인키가 없다');
});

test('임원진만 설정을 저장하고, 잘못된 값은 400', async () => {
  const { call } = setup();
  const rules = [{ id: 'r1', offsetMin: 30, title: '{분}분 뒤 시작' }];
  assert.equal((await call('PUT', '/admin/addon/config', { body: { rules }, authorizer: MEMBER })).status, 401);
  assert.equal((await call('PUT', '/admin/addon/config', { body: { rules: [{ offsetMin: -1, title: 'x' }] }, authorizer: ADMIN })).status, 400);
  assert.equal((await call('PUT', '/admin/addon/config', { body: { rules }, authorizer: ADMIN })).status, 200);
  const saved = (await call('GET', '/addon/config')).data;
  assert.equal(saved.rules[0].offsetMin, 30);
  assert.deepEqual(Object.keys(saved).sort(), ['rules', 'vapidPublicKey']);
  assert.equal((await call('GET', '/admin/push/status', { authorizer: MEMBER })).status, 401);
});

test('부원만 기기를 등록하고, 1분 확인은 같은 알림을 한 번만 보냄', async () => {
  const { call, api, pushes, client } = setup();
  assert.equal((await call('POST', '/push/subscriptions', { body: { endpoint: ENDPOINT } })).status, 401);
  assert.equal((await call('POST', '/push/subscriptions', { body: { endpoint: 'https://evil.example.com/x' }, authorizer: MEMBER })).status, 400);
  const body = { endpoint: ENDPOINT, keys: { p256dh: 'p', auth: 'a' }, deviceId: 'device-aaaa-1111', browser: 'chrome', installed: true };
  assert.equal((await call('POST', '/push/subscriptions', { body, authorizer: MEMBER })).status, 200);
  const sub = [...client.items.values()].find((x) => x.pk === 'PUSHSUB');
  assert.equal(sub.memberId, MEMBER.memberId);

  assert.deepEqual(await api.tick(), { sent: 1 });
  assert.deepEqual(await api.tick(), { sent: 0 });
  assert.equal(pushes.length, 1);
  assert.equal(pushes[0].url, ENDPOINT);
  assert.match(pushes[0].init.headers.Authorization, /^vapid t=/);

  const recent = (await call('GET', '/push/recent')).data.notifications;
  assert.equal(recent[0].title, '10분 뒤 신청이 시작돼요');
  assert.match(recent[0].body, /연탄 나눔 봉사/);
  const log = [...client.items.values()].find((x) => x.pk === 'PUSHLOG');
  assert.deepEqual([log.targets, log.ok, typeof log.expiresAt], [1, 1, 'number']);

  const status = (await call('GET', '/admin/push/status', { authorizer: ADMIN })).data;
  assert.deepEqual([status.subscriptions, status.byBrowser.chrome], [1, 1]);
  assert.equal((await call('POST', '/admin/push/test', { body: { endpoint: ENDPOINT }, authorizer: ADMIN })).status, 200);
  assert.equal((await call('DELETE', '/push/subscriptions', { body: { endpoint: ENDPOINT, deviceId: 'device-aaaa-1111' }, authorizer: MEMBER })).status, 200);
  assert.equal([...client.items.values()].some((x) => x.pk === 'PUSHSUB'), false);
  assert.equal((await call('GET', '/nope')).status, 404);
});
