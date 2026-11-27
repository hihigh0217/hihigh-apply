import assert from 'node:assert/strict';
import test from 'node:test';
import { createHandler, periodAt, plausible, rankRows, GAMES, ANCHOR } from '../../games.mjs';

const ME = 'a'.repeat(32);
const dino = GAMES.find((g) => g.id === 'dino');
const ev = (method, path, body) => ({ httpMethod: method, resource: path, body: body && JSON.stringify(body), requestContext: { authorizer: { memberId: ME, memberName: '김성현' } } });

test('기간: 2026-11-16(월)부터 2주씩, 끝 날짜 포함', () => {
  const p0 = periodAt(ANCHOR + 1000);
  assert.deepEqual([p0.id, p0.start, p0.end], ['p0', '2026-11-16', '2026-11-29']);
  assert.equal(periodAt(ANCHOR + 14 * 86400000).id, 'p1');
});

test('점수 검사: 걸린 시간 대비 불가능하면 거절', () => {
  assert.equal(plausible(dino, 200, 10000), true);
  assert.equal(plausible(dino, 5000, 10000), false);
  assert.equal(plausible(dino, 1.5, 10000), false);
  assert.equal(plausible(dino, -1, 10000), false);
});

test('랭킹: 높은 점수 순, 같은 점수는 같은 순위, 내 순위', () => {
  const r = rankRows([{ memberId: 'x', name: 'A', best: 100 }, { memberId: ME, name: '나', best: 300 }, { memberId: 'y', name: 'B', best: 100 }, { memberId: 'z', name: 'C', best: 0 }], ME);
  assert.deepEqual(r.top.map((t) => [t.rank, t.name]), [[1, '나'], [2, 'A'], [2, 'B']]);
  assert.equal(r.me.rank, 1);
  assert.equal(r.players, 3);
});

const fakeTable = () => {
  const rows = new Map();
  return { rows, send: async (cmd) => {
    const n = cmd.constructor.name; const i = cmd.input;
    const k = i.Key && `${i.Key.board}|${i.Key.memberId}`;
    if (n === 'GetCommand') return { Item: rows.get(k) && { ...rows.get(k) } }; // 실제 DynamoDB처럼 복사본
    if (n === 'QueryCommand') return { Items: [...rows.values()].filter((r) => r.board === i.ExpressionAttributeValues[':b']) };
    if (n === 'UpdateCommand') {
      const cur = rows.get(k) || { ...i.Key };
      if (i.ConditionExpression === 'runId = :r' && cur.runId !== i.ExpressionAttributeValues[':r']) throw Object.assign(new Error('c'), { name: 'ConditionalCheckFailedException' });
      const v = i.ExpressionAttributeValues || {};
      if (i.UpdateExpression.startsWith('SET runId')) Object.assign(cur, { runId: v[':r'], runStart: v[':t'], name: v[':n'] });
      if (i.UpdateExpression.includes('REMOVE runId')) { delete cur.runId; delete cur.runStart; }
      if (v[':one']) cur.plays = (cur.plays || 0) + 1;
      if (v[':s'] !== undefined) { cur.best = v[':s']; cur.bestAt = v[':at']; }
      rows.set(k, cur); return {};
    }
    throw new Error(n);
  } };
};

test('한 판 흐름: 시작 → 점수 저장 → 같은 판 다시 보내면 거절 → 랭킹에 보임', async () => {
  const db = fakeTable(); let t = ANCHOR + 1000;
  const h = createHandler(db, 'scores', () => t);
  const { runId } = JSON.parse((await h(ev('POST', '/games/start'))).body);
  t += 20000;
  const ok = await h(ev('POST', '/games/score', { runId, score: 300 }));
  assert.equal(ok.statusCode, 200);
  assert.equal(JSON.parse(ok.body).newBest, true);
  assert.equal((await h(ev('POST', '/games/score', { runId, score: 300 }))).statusCode, 409);
  const cur = JSON.parse((await h(ev('GET', '/games/current'))).body);
  assert.equal(cur.game.id, 'dino');
  assert.equal(cur.me.best, 300);
  assert.equal(cur.top[0].name, '김성현');
});

test('너무 빠른 점수는 저장하지 않고, 낮은 점수는 최고 기록을 덮지 않음', async () => {
  const db = fakeTable(); let t = ANCHOR + 1000;
  const h = createHandler(db, 'scores', () => t);
  let { runId } = JSON.parse((await h(ev('POST', '/games/start'))).body);
  t += 5000;
  assert.equal((await h(ev('POST', '/games/score', { runId, score: 9999 }))).statusCode, 400);
  ({ runId } = JSON.parse((await h(ev('POST', '/games/start'))).body)); t += 30000;
  await h(ev('POST', '/games/score', { runId, score: 500 }));
  ({ runId } = JSON.parse((await h(ev('POST', '/games/start'))).body)); t += 30000;
  const r = JSON.parse((await h(ev('POST', '/games/score', { runId, score: 100 }))).body);
  assert.deepEqual([r.best, r.newBest], [500, false]);
});

test('게임 고르기: 테스트 사이트(picker)에서만 ?game= 이 먹고, 운영은 로테이션 그대로', async () => {
  const db = fakeTable(); const t = ANCHOR + 1000;
  const test1 = JSON.parse((await createHandler(db, 'scores', () => t, true)({ ...ev('GET', '/games/current'), queryStringParameters: { game: 'stairs' } })).body);
  assert.equal(test1.game.id, 'stairs');
  assert.ok(test1.picker && test1.games.length >= 2);
  const live = JSON.parse((await createHandler(db, 'scores', () => t, false)({ ...ev('GET', '/games/current'), queryStringParameters: { game: 'stairs' } })).body);
  assert.equal(live.game.id, 'dino');
  assert.equal(live.picker, undefined);
});

// 게임 중 깃털 상자 줍기
import { dropBox, DROP_DAILY_MAX } from '../../games.mjs';
import { ITEMS } from '../../bird.mjs';
const memberDb = (item) => ({ item, send: async function (cmd) {
  const i = cmd.input; const it = this.item;
  if (cmd.constructor.name === 'GetCommand') return { Item: it };
  const fail = () => { const e = new Error('cond'); e.name = 'ConditionalCheckFailedException'; throw e; };
  if (!it) fail();
  const d = i.ExpressionAttributeValues[':d'];
  if (i.ConditionExpression.includes('birdGameDrops < :max')) {
    if (!(it.birdGameDay === d && it.birdGameDrops < i.ExpressionAttributeValues[':max'])) fail();
    it.birdGameDrops += 1;
  } else {
    if (it.birdGameDay === d) fail();
    it.birdGameDay = d; it.birdGameDrops = 1;
  }
  it.birdGifts = (it.birdGifts || 0) + 1;
  return {};
} });

test(`게임 상자: 하루 ${DROP_DAILY_MAX}개까지, 다음 날 다시, 알 없거나 다 모으면 없음`, async () => {
  const t = Date.UTC(2026, 10, 24, 3);
  const db = memberDb({ memberId: 'm', bird: { items: [] } });
  for (let i = 0; i < DROP_DAILY_MAX; i += 1) assert.equal(await dropBox(db, 'members', 'm', t), true);
  assert.equal(await dropBox(db, 'members', 'm', t), false);
  assert.equal(db.item.birdGifts, DROP_DAILY_MAX);
  assert.equal(await dropBox(db, 'members', 'm', t + 86400000), true);
  assert.equal(db.item.birdGameDrops, 1);
  assert.equal(await dropBox(memberDb({ memberId: 'm' }), 'members', 'm', t), false);
  assert.equal(await dropBox(memberDb({ memberId: 'm', bird: { items: ITEMS.map((x) => x.id) } }), 'members', 'm', t), false);
});

test('게임 상자: 20초 넘은 판 · 1% 안에서만 응답에 box', async () => {
  const t0 = Date.UTC(2026, 10, 24, 3);
  const run = async (elapsed, roll) => {
    let t = t0; const db = fakeTable(); const mem = memberDb({ memberId: 'm1', bird: { items: [] } });
    const client = { send: (cmd) => (cmd.input.TableName === 'members' ? mem.send(cmd) : db.send(cmd)) };
    const h = createHandler(client, 'scores', () => t, false, 'members', () => roll);
    const { runId } = JSON.parse((await h(ev('POST', '/games/start', {}))).body);
    t += elapsed;
    return JSON.parse((await h(ev('POST', '/games/score', { runId, score: 1 }))).body);
  };
  assert.equal((await run(25000, 0.005)).box, true);
  assert.equal((await run(25000, 0.5)).box, undefined);
  assert.equal((await run(10000, 0.005)).box, undefined);
});
