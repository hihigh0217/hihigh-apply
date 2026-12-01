// 내 새: 단계 · 상자 · 뽑기 · 꾸미기 · 조각 교환(bird.mjs) + /me/bird/* 핸들러 + 랭킹 노출 + 운영진 상자 주기
import assert from 'node:assert/strict';
import test from 'node:test';
import { boxesAvailable, collectedAll, forestBird, ITEMS, newBird, openBox, PITY, publicBird, setEquip, SPECIES, stageOf, syncBird } from '../../bird.mjs';
import { createHandler } from '../../my-activities.mjs';
import { buildForest } from '../../forest.mjs';
import { createHandler as createMemberHandler } from '../../member-auth.mjs';

const MEMBER = 'a'.repeat(32);
const seq = (...xs) => { let i = 0; return () => xs[i++ % xs.length]; };

test('단계: 0회 빼꼼 · 1회 아기 · 2회 청소년 · 4회 어른', () => {
  assert.deepEqual([0, 1, 2, 3, 4, 9].map(stageOf), [1, 2, 3, 3, 4, 4]);
});

test('알 고르기: 0~6번만, 새는 서버가 고른다', () => {
  assert.throws(() => newBird(7), /고를 수 없는 알/);
  assert.throws(() => newBird('x'), /고를 수 없는 알/);
  const b = newBird(3, () => 0.99);
  assert.equal(b.egg, 3);
  assert.equal(b.species, SPECIES[SPECIES.length - 1]);
});

test('상자 수 = 가입 선물 1 + 참여 횟수 + 운영진 선물 − 연 것', () => {
  const b = newBird(0, () => 0);
  assert.equal(boxesAvailable(b, 0), 1);
  assert.equal(boxesAvailable(b, 3, 2), 6);
  assert.equal(boxesAvailable({ ...b, opened: 6 }, 3, 2), 0);
  assert.equal(boxesAvailable(null, 5), 0);
});

test('상자 열기: 확률 구간대로 등급, 이미 가진 건 안 나옴, 없으면 409', () => {
  let b = newBird(0, () => 0);
  // 0.1 → 일반(70% 안), 다음 0 → 그 등급 첫 아이템
  let r = openBox(b, 0, 0, seq(0.1, 0));
  assert.equal(r.result.tier, 0);
  assert.equal(r.result.itemId, ITEMS.find((i) => i.tier === 0).id);
  assert.equal(r.bird.opened, 1);
  assert.throws(() => openBox(r.bird, 0, 0, seq(0.1, 0)), /열 수 있는 상자가 없어요/);
  const first = r.result.itemId;
  r = openBox(r.bird, 1, 0, seq(0.1, 0)); // 같은 자리를 뽑아도 남은 일반 아이템 중에서
  assert.notEqual(r.result.itemId, first);
  assert.equal(r.bird.items.length, 2);
  assert.equal(r.bird.shards, undefined);
  assert.equal(openBox(b, 0, 0, seq(0.8, 0)).result.tier, 1); // 70~95 희귀
  assert.equal(openBox(b, 0, 0, seq(0.97, 0)).result.tier, 2); // 95~ 전설
});

test(`천장: ${PITY}번째까지 일반만 나오면 ${PITY}번째는 희귀 이상`, () => {
  let b = newBird(0, () => 0);
  for (let i = 0; i < PITY - 1; i += 1) b = openBox(b, 20, 0, seq(0.1, 0)).bird;
  assert.equal(b.dry, PITY - 1);
  const r = openBox(b, 20, 0, seq(0.1, 0));
  assert.ok(r.result.tier >= 1);
  assert.equal(r.bird.dry, 0);
});

test('꾸미기: 부화 전 409, 가진 것 · 맞는 칸만', () => {
  const b = { ...newBird(0, () => 0), items: ['sprout', 'sky'] };
  assert.throws(() => setEquip(b, 0, { head: 'sprout' }), /깨어나면/);
  assert.throws(() => setEquip(b, 1, { face: 'sprout' }), /입힐 수 없는/);
  assert.throws(() => setEquip(b, 1, { head: 'crown' }), /갖고 있지 않은/);
  assert.deepEqual(setEquip(b, 1, { head: 'sprout', bg: 'sky', face: '' }).equip, { head: 'sprout', bg: 'sky' });
});

test('그 등급을 다 모았으면 남은 등급에서, 다 모으면 상자를 열 수 없다', () => {
  const commons = ITEMS.filter((i) => i.tier === 0).map((i) => i.id);
  const b = { ...newBird(0, () => 0), items: commons };
  const r = openBox(b, 20, 0, seq(0.1, 0.1, 0));
  assert.ok(r.result.tier >= 1);
  assert.ok(!commons.includes(r.result.itemId));
  let all = newBird(0, () => 0);
  for (let i = 0; i < ITEMS.length; i += 1) all = openBox(all, 30, 0, seq(Math.random(), Math.random(), Math.random())).bird;
  assert.equal(new Set(all.items).size, ITEMS.length);
  assert.equal(collectedAll(all), true);
  assert.throws(() => openBox(all, 30, 0), /모두 모았어요/);
  assert.equal(publicBird(all, 30).boxes, 0);
  assert.equal(publicBird(all, 30).complete, true);
});

test('부화 전에는 무슨 새인지 화면 · 랭킹에 보내지 않는다', () => {
  const b = { ...newBird(2, () => 0), equip: { head: 'sprout' } };
  assert.equal(publicBird(b, 0).species, undefined);
  assert.deepEqual(publicBird(b, 0).equip, {});
  assert.equal(publicBird(b, 1).species, SPECIES[0]);
  assert.deepEqual(forestBird(b, 0), { egg: 2, stage: 1 });
  assert.equal(forestBird(b, 4).species, SPECIES[0]);
  const rows = buildForest({ members: [{ memberId: MEMBER, name: '가', bird: b }], applications: [], activities: [], now: Date.now() });
  assert.deepEqual(rows[0].bird, { egg: 2, stage: 1 });
});

// /me/bird/* 핸들러: 메모리 흉내
const fakeClient = (member) => {
  const store = { ...member };
  return {
    store,
    async send(cmd) {
      const name = cmd.constructor.name; const i = cmd.input;
      if (name === 'QueryCommand') return { Items: [] };
      if (name === 'BatchGetCommand') return { Responses: {} };
      if (name === 'GetCommand') return { Item: structuredClone(store) };
      if (name === 'UpdateCommand') {
        if (i.ConditionExpression?.includes('attribute_not_exists(bird)') && store.bird) throw Object.assign(new Error('c'), { name: 'ConditionalCheckFailedException' });
        if (i.ConditionExpression === 'bird.v = :v' && store.bird?.v !== i.ExpressionAttributeValues[':v']) throw Object.assign(new Error('c'), { name: 'ConditionalCheckFailedException' });
        store.bird = structuredClone(i.ExpressionAttributeValues[':b']);
        return {};
      }
      throw new Error(`unexpected ${name}`);
    }
  };
};
const ev = (action, body = {}) => ({ httpMethod: 'POST', resource: `/me/bird/${action}`, body: JSON.stringify(body), requestContext: { authorizer: { memberId: MEMBER, memberName: '가' } } });

test('핸들러: 알 고르기 → 한 번만, 상자 열기 → 결과 + 남은 상자, 꾸미기 저장', async () => {
  const client = fakeClient({ memberId: MEMBER });
  const h = createHandler(client, 'acts', 'apps', () => Date.now(), 'members', seq(0, 0.1, 0));
  let res = await h(ev('egg', { egg: 4 }));
  assert.equal(res.statusCode, 200, res.body);
  let body = JSON.parse(res.body);
  assert.equal(body.bird.egg, 4);
  assert.equal(body.bird.species, undefined, '부화 전 비밀');
  assert.equal(body.bird.boxes, 1);
  assert.equal((await h(ev('egg', { egg: 1 }))).statusCode, 409);
  res = await h(ev('open'));
  body = JSON.parse(res.body);
  assert.equal(res.statusCode, 200, res.body);
  assert.ok(body.result.itemId);
  assert.equal(body.bird.boxes, 0);
  assert.equal((await h(ev('open'))).statusCode, 409);
  assert.equal((await h(ev('equip', { equip: { head: body.result.itemId } }))).statusCode, 409, '부화 전');
});

test('핸들러: 다른 기기에서 먼저 바뀌면 409', async () => {
  const client = fakeClient({ memberId: MEMBER, bird: { ...newBird(0, () => 0), v: 3 } });
  const orig = client.send.bind(client);
  client.send = async (cmd) => { if (cmd.constructor.name === 'UpdateCommand') client.store.bird.v = 99; return orig(cmd); };
  const h = createHandler(client, 'acts', 'apps', () => Date.now(), 'members', seq(0.1, 0));
  assert.equal((await h(ev('open'))).statusCode, 409);
});

test('운영진 상자 주기: 같은 key는 한 번만, 잘못된 값은 400', async () => {
  const given = new Map();
  const store = { giftBox: async (id, key) => { const k = `${id}|${key}`; if (given.has(k)) return false; given.set(k, 1); return true; } };
  const h = createMemberHandler(store, () => Date.now(), async () => 0);
  const req = (body) => h({ httpMethod: 'POST', resource: '/admin/members/bird-gift', body: JSON.stringify(body), requestContext: { authorizer: { adminName: '운영진' } } });
  const ids = ['a'.repeat(32), 'b'.repeat(32)];
  let r = JSON.parse((await req({ memberIds: ids, key: 'act:ACT-1' })).body);
  assert.equal(r.given, 2);
  r = JSON.parse((await req({ memberIds: ids, key: 'act:ACT-1' })).body);
  assert.equal(r.given, 0);
  assert.equal((await req({ memberIds: ['x'], key: 'act:ACT-1' })).statusCode, 400);
  assert.equal((await req({ memberIds: ids, key: '' })).statusCode, 400);
});

test('기수 리셋으로 참여 횟수가 줄어도 단계 · 받은 상자는 그대로, 다시 참여하면 그만큼 더', () => {
  let b = syncBird(newBird(0, () => 0), 5).bird;
  assert.equal(b.peak, 4);
  assert.equal(boxesAvailable(b, 5), 6);
  b = syncBird(b, 0).bird; // 리셋
  assert.equal(publicBird(b, 0).stage, 4);
  assert.equal(boxesAvailable(b, 0), 6);
  assert.equal(boxesAvailable(b, 2), 8);
  assert.equal(syncBird(b, 0).changed, false);
});

test('예전 부엉이(buong)는 동박이(dongbak)로 보여 준다 · 새로 고르는 새에 부엉이는 없다', async () => {
  const { SPECIES, speciesOf } = await import('../../bird.mjs');
  assert.equal(speciesOf('buong'), 'dongbak');
  assert.equal(speciesOf('ori'), 'ori');
  assert.ok(SPECIES.includes('dongbak'));
  assert.ok(!SPECIES.includes('buong'));
});
