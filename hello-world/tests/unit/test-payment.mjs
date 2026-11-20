// 회비 입금 안내(payment.mjs · addon-api.mjs 회비 계좌 경로) 테스트
import assert from 'node:assert/strict';
import test from 'node:test';
import { createAddonApi } from '../../addon-api.mjs';
import { normalizeAccount, normalizeFee, PaymentError } from '../../payment.mjs';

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

const MEMBER = { memberId: 'm'.repeat(32), memberName: '테스트1', memberSecret: 'm:x' };
const ADMIN = { adminName: '총무' };

const setup = () => {
  const client = fakeDynamo([]);
  const api = createAddonApi({ client, addonTable: 'addon', activitiesTable: 'acts', now: () => Date.parse('2026-11-20T08:00:00Z') });
  const call = async (httpMethod, resource, { body, authorizer } = {}) => {
    const res = await api.handler({ httpMethod, resource, body: body && JSON.stringify(body), requestContext: { authorizer } });
    return { status: res.statusCode, data: JSON.parse(res.body) };
  };
  return { client, call };
};

test('회비: 빈칸은 0, 쉼표 · 원 허용, 범위 밖 · 소수는 null', () => {
  assert.equal(normalizeFee(''), 0);
  assert.equal(normalizeFee(undefined), 0);
  assert.equal(normalizeFee('30,000원'), 30000);
  assert.equal(normalizeFee(15000), 15000);
  assert.equal(normalizeFee(-1), null);
  assert.equal(normalizeFee('1000001'), null);
  assert.equal(normalizeFee('12.5'), null);
  assert.equal(normalizeFee('abc'), null);
});

test('계좌: 정리 · 검사', () => {
  assert.deepEqual(normalizeAccount({ bank: ' 카카오뱅크 ', accountNo: '3333-01-1234567', holder: ' 김 총무 ' }), { bank: '카카오뱅크', accountNo: '3333-01-1234567', holder: '김 총무' });
  assert.throws(() => normalizeAccount({ bank: '카카오뱅크', accountNo: '3333-0a', holder: '김' }), PaymentError);
  assert.throws(() => normalizeAccount({ bank: '카카오뱅크', accountNo: '1234', holder: '김' }), /자릿수/);
  assert.throws(() => normalizeAccount({ bank: '', accountNo: '33330112345', holder: '김' }), /은행/);
  assert.throws(() => normalizeAccount({ bank: '신한', accountNo: '33330112345', holder: '' }), /예금주/);
});

test('총무 계좌: 임원진이 저장 → 로그인한 부원만 받는다', async () => {
  const { call } = setup();
  assert.equal((await call('GET', '/payment/account', { authorizer: MEMBER })).data.account, null);
  assert.equal((await call('PUT', '/admin/payment/account', { body: { bank: '신한', accountNo: '110-123-456789', holder: '김총무' } })).status, 401);
  const saved = await call('PUT', '/admin/payment/account', { authorizer: ADMIN, body: { bank: '신한', accountNo: '110-123-456789', holder: '김총무' } });
  assert.equal(saved.status, 200);
  assert.equal(saved.data.account.accountNo, '110-123-456789');
  const mine = await call('GET', '/payment/account', { authorizer: MEMBER });
  assert.deepEqual({ ...mine.data.account, updatedAt: undefined }, { bank: '신한', accountNo: '110-123-456789', holder: '김총무', updatedAt: undefined });
  assert.equal(mine.data.account.updatedBy, undefined); // 누가 저장했는지는 부원에게 보내지 않는다
  assert.equal((await call('GET', '/payment/account')).status, 401);
  assert.equal((await call('GET', '/admin/payment/account', { authorizer: ADMIN })).data.account.bank, '신한');
});

test('총무 계좌: 잘못된 입력은 400, 셋 다 비우면 지운다', async () => {
  const { call } = setup();
  assert.equal((await call('PUT', '/admin/payment/account', { authorizer: ADMIN, body: { bank: '신한', accountNo: '12-34', holder: '김' } })).status, 400);
  await call('PUT', '/admin/payment/account', { authorizer: ADMIN, body: { bank: '신한', accountNo: '110123456789', holder: '김' } });
  const cleared = await call('PUT', '/admin/payment/account', { authorizer: ADMIN, body: { bank: '', accountNo: '', holder: '' } });
  assert.equal(cleared.data.account, null);
  assert.equal((await call('GET', '/payment/account', { authorizer: MEMBER })).data.account, null);
});
