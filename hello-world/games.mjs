// 이스터에그 미니게임: 로테이션 · 랭킹 · 점수 검사  (MemberAuthorizer)
//   GET  /games/current  → 이번 기간 게임 · 기간 · TOP 10 · 내 기록
//   POST /games/start    → 한 판 시작(서버가 시작 시각을 기록, runId 발급)
//   POST /games/score    → { runId, score } 끝난 판 점수. 걸린 시간에 비해 불가능한 점수는 거절, runId는 한 번만 쓸 수 있음
//                          20초 넘게 한 판이면 1% 확률로 깃털 상자 1개(부원 표 birdGifts +1, 하루 3개까지, 다 모은 사람 제외) → 응답 box: true
// 표(GameScoresTable): board = "게임id#기간id", memberId → 이름 · 최고 점수 · 판 수 · 진행 중인 판(runId, runStart)
// 기간별 최고 점수만 남기므로 계속 쌓이지 않는다. 게임 추가는 GAMES에 한 줄.
import { randomUUID } from 'node:crypto';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, GetCommand, QueryCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { collectedAll } from './bird.mjs';

const dynamo = DynamoDBDocumentClient.from(new DynamoDBClient({}));
const DAY = 86400000;
const KST = 9 * 3600000;

// maxRate: 1초에 올릴 수 있는 최대 점수(게임 안 최고 속도 기준) — 이보다 빠르면 조작으로 보고 거절
export const GAMES = [
  { id: 'dino', name: '하이 점프', unit: 'm', maxRate: 24, slack: 30 },
  { id: 'stairs', name: '하이 계단', unit: '칸', maxRate: 12, slack: 10 },
  { id: 'zigzag', name: '하이 달려', unit: 'm', maxRate: 25, slack: 20 },
  { id: 'jump', name: '하이 점프업', unit: 'm', maxRate: 90, slack: 400 }, // 대포(약 140m를 1초 남짓에) 때문에 넉넉하게
  { id: 'basket', name: '하이 슛', unit: '골', maxRate: 1.5, slack: 3 }
];
export const PERIOD_DAYS = 14;
// 게임 중 깃털 상자 줍기
export const DROP_RATE = 0.01;
export const DROP_MIN_MS = 20000;
export const DROP_DAILY_MAX = 3;
const kstDay = (t) => new Date(t + KST).toISOString().slice(0, 10);

// 당첨된 판에서 상자 하나 넣기. 오늘 받은 수가 한도면 넣지 않는다(동시에 와도 조건식으로 막힘)
export const dropBox = async (client, membersTable, memberId, t) => {
  const m = (await client.send(new GetCommand({ TableName: membersTable, Key: { memberId }, ProjectionExpression: 'bird' }))).Item;
  if (!m?.bird || collectedAll(m.bird)) return false;
  const day = kstDay(t);
  const base = { TableName: membersTable, Key: { memberId } };
  try {
    await client.send(new UpdateCommand({ ...base, UpdateExpression: 'ADD birdGifts :one, birdGameDrops :one', ConditionExpression: 'attribute_exists(memberId) AND birdGameDay = :d AND birdGameDrops < :max', ExpressionAttributeValues: { ':one': 1, ':d': day, ':max': DROP_DAILY_MAX } }));
    return true;
  } catch (error) { if (error?.name !== 'ConditionalCheckFailedException') throw error; }
  try {
    await client.send(new UpdateCommand({ ...base, UpdateExpression: 'SET birdGameDay = :d, birdGameDrops = :one ADD birdGifts :one', ConditionExpression: 'attribute_exists(memberId) AND (attribute_not_exists(birdGameDay) OR birdGameDay <> :d)', ExpressionAttributeValues: { ':one': 1, ':d': day } }));
    return true;
  } catch (error) { if (error?.name !== 'ConditionalCheckFailedException') throw error; }
  return false;
};
export const ANCHOR = Date.UTC(2026, 10, 16) - KST; // 2026-11-16(월) 00:00 KST부터 2주씩

export const periodAt = (now) => {
  const index = Math.max(0, Math.floor((now - ANCHOR) / (PERIOD_DAYS * DAY)));
  const start = ANCHOR + index * PERIOD_DAYS * DAY;
  const day = (t) => new Date(t + KST).toISOString().slice(0, 10);
  return { id: `p${index}`, index, start: day(start), end: day(start + PERIOD_DAYS * DAY - 1), endsAt: start + PERIOD_DAYS * DAY };
};
export const gameAt = (now) => GAMES[periodAt(now).index % GAMES.length];
export const boardOf = (game, period) => `${game.id}#${period.id}`;

// 점수 검사: 정수 · 0 이상 · 걸린 시간 대비 가능한 범위
export const plausible = (game, score, elapsedMs) => Number.isInteger(score) && score >= 0 && score <= 1e7
  && elapsedMs > 0 && elapsedMs <= 60 * 60000 && score <= (elapsedMs / 1000) * game.maxRate + game.slack;

export const rankRows = (items, memberId) => {
  const rows = items.filter((i) => Number.isFinite(i.best) && i.best > 0)
    .sort((a, b) => b.best - a.best || String(a.bestAt).localeCompare(String(b.bestAt)));
  let rank = 0; let prev = null;
  const ranked = rows.map((r, i) => { if (r.best !== prev) { rank = i + 1; prev = r.best; } return { rank, name: r.name, best: r.best, me: r.memberId === memberId }; });
  return { top: ranked.slice(0, 10), me: ranked.find((r) => r.me) || null, players: ranked.length };
};

const json = (statusCode, body) => ({ statusCode, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' }, body: JSON.stringify(body) });

// 테스트 사이트(ENV_NAME=test)에서만: ?game=… 로 게임을 직접 고를 수 있다(운영에서는 로테이션만)
export const createHandler = (client = dynamo, table = process.env.GAME_SCORES_TABLE, now = () => Date.now(), picker = process.env.ENV_NAME === 'test', membersTable = process.env.MEMBERS_TABLE, rng = Math.random) => async (event) => {
  const auth = event?.requestContext?.authorizer;
  if (!auth?.memberId) return json(401, { message: '로그인이 필요해요.' });
  const path = String(event?.resource || event?.path || '');
  const t = now();
  const period = periodAt(t);
  let body = {};
  if (event.body) { try { body = JSON.parse(event.body); } catch { return json(400, { message: '요청 형식이 올바르지 않아요.' }); } }
  const asked = picker ? GAMES.find((g) => g.id === (event.queryStringParameters?.game || body.game)) : null;
  const game = asked || gameAt(t);
  const board = boardOf(game, period);
  const key = { board, memberId: auth.memberId };
  try {
    if (event.httpMethod === 'GET' && path.endsWith('/games/current')) {
      const items = []; let start;
      do {
        const r = await client.send(new QueryCommand({ TableName: table, KeyConditionExpression: 'board = :b', ExpressionAttributeValues: { ':b': board }, ProjectionExpression: 'memberId, #n, best, bestAt', ExpressionAttributeNames: { '#n': 'name' }, ExclusiveStartKey: start }));
        items.push(...(r.Items || [])); start = r.LastEvaluatedKey;
      } while (start);
      return json(200, { game: { id: game.id, name: game.name, unit: game.unit }, period: { id: period.id, start: period.start, end: period.end }, ...(picker ? { picker: true, games: GAMES.map((g) => ({ id: g.id, name: g.name })) } : {}), ...rankRows(items, auth.memberId) });
    }
    if (event.httpMethod === 'POST' && path.endsWith('/games/start')) {
      const runId = randomUUID();
      await client.send(new UpdateCommand({
        TableName: table, Key: key,
        UpdateExpression: 'SET runId = :r, runStart = :t, gameId = :g, #n = :n',
        ExpressionAttributeNames: { '#n': 'name' },
        ExpressionAttributeValues: { ':r': runId, ':t': t, ':g': game.id, ':n': String(auth.memberName || '') }
      }));
      return json(200, { runId, game: { id: game.id }, period: { id: period.id } });
    }
    if (event.httpMethod === 'POST' && path.endsWith('/games/score')) {
      const { runId, score } = body;
      const cur = (await client.send(new GetCommand({ TableName: table, Key: key, ProjectionExpression: 'runId, runStart, best' }))).Item;
      if (!cur?.runId || cur.runId !== runId) return json(409, { message: '이번 판 기록을 찾지 못했어요. 다시 시작해 주세요.' });
      if (!plausible(game, score, t - cur.runStart)) {
        console.warn(JSON.stringify({ event: 'game_score_rejected', memberId: auth.memberId, game: game.id, score, elapsedMs: t - cur.runStart }));
        await client.send(new UpdateCommand({ TableName: table, Key: key, UpdateExpression: 'REMOVE runId, runStart' }));
        return json(400, { message: '기록을 저장하지 못했어요.' });
      }
      const better = !(cur.best >= score);
      // runId가 그대로일 때만(같은 판을 두 번 보내지 못하게) 판 수 +1, 최고 점수면 갱신
      await client.send(new UpdateCommand({
        TableName: table, Key: key,
        UpdateExpression: `REMOVE runId, runStart ADD plays :one${better ? ' SET best = :s, bestAt = :at' : ''}`,
        ConditionExpression: 'runId = :r',
        ExpressionAttributeValues: { ':r': runId, ':one': 1, ...(better ? { ':s': score, ':at': new Date(t).toISOString() } : {}) }
      }));
      let box = false;
      if (membersTable && t - cur.runStart >= DROP_MIN_MS && rng() < DROP_RATE) {
        try { box = await dropBox(client, membersTable, auth.memberId, t); } catch (error) { console.error('game box drop failed', error); }
      }
      return json(200, { best: better ? score : cur.best, newBest: better, ...(box ? { box: true } : {}) });
    }
    return json(404, { message: '없는 주소예요.' });
  } catch (error) {
    if (error?.name === 'ConditionalCheckFailedException') return json(409, { message: '이미 저장된 판이에요.' });
    console.error('games failed', error);
    return json(500, { message: '잠시 후 다시 시도해 주세요.' });
  }
};

export const lambdaHandler = createHandler();
