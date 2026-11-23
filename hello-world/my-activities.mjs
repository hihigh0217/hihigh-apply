// 부원: 내 활동 내역  GET /me/activities · 열매 고르기  POST /me/fruit(예전 나무, 남겨 둠)
// 내 새: POST /me/bird/egg { egg } · /me/bird/open · /me/bird/equip { equip } · /me/bird/exchange { itemId }  (MemberAuthorizer 통과한 본인 것만)
// 신청 기록의 memberId(부원 로그인 이후 신청분)로 찾는다. 이름으로 찾지 않아서 동명이인이 섞이지 않는다.
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { BatchGetCommand, DynamoDBDocumentClient, GetCommand, QueryCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { normalize1365, save1365, ID1365_MAX } from './member-1365.mjs';
import { BirdError, exchange, newBird, openBox, publicBird, setEquip, syncBird } from './bird.mjs';

const dynamo = DynamoDBDocumentClient.from(new DynamoDBClient({}));

const jsonResponse = (statusCode, body) => ({
  statusCode,
  headers: { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' },
  body: JSON.stringify(body)
});

const startTimestamp = (activity) => Date.parse(`${activity.activityDate}T${String(activity.startTime || '23:59').slice(0, 5)}:00+09:00`);
const kstMonth = (ms) => new Date(ms + 9 * 60 * 60 * 1000).toISOString().slice(0, 7);

// 화면에 보일 상태. 참여 횟수 규칙은 임원진 "활동 횟수 · MVP"와 같다(확정 + 시작 시간 지남 + 불참 아님).
export const stateOf = (application, activity, now) => {
  const started = startTimestamp(activity) <= now;
  if (application.status === 'CANCELLED' || application.status === 'REPLACEMENT_NEEDED') return 'CANCELLED';
  if (application.status === 'WAITLISTED') return started ? 'MISSED' : 'WAITLISTED';
  if (application.status === 'CONFIRMED') {
    if (application.attendanceStatus === 'ABSENT') return 'ABSENT';
    return started ? 'PARTICIPATED' : 'UPCOMING';
  }
  return 'UNKNOWN';
};

export const summarize = (applications, activityById, now) => {
  const byActivity = new Map();
  const rank = { PARTICIPATED: 6, UPCOMING: 5, ABSENT: 4, WAITLISTED: 3, MISSED: 2, CANCELLED: 1, UNKNOWN: 0 };
  for (const application of applications) {
    const activity = activityById.get(application.activityId);
    if (!activity || activity.activityStatus === 'CANCELLED') continue;
    const state = stateOf(application, activity, now);
    const prev = byActivity.get(activity.activityId);
    // 같은 활동에 일반 · 기자단 둘 다 있으면 더 의미 있는 상태 하나만(참여는 1회로 센다)
    if (!prev || rank[state] > rank[prev.state]) {
      byActivity.set(activity.activityId, {
        activityId: activity.activityId,
        name: activity.name,
        type: activity.type,
        activityDate: activity.activityDate,
        startTime: activity.startTime,
        place: activity.place,
        fee: activity.fee || 0,
        role: application.applicantRole,
        state
      });
    }
  }
  const items = [...byActivity.values()].sort((a, b) => `${b.activityDate}${b.startTime}`.localeCompare(`${a.activityDate}${a.startTime}`));
  const participated = items.filter((i) => i.state === 'PARTICIPATED');
  const month = kstMonth(now);
  return {
    summary: {
      participated: participated.length,
      thisMonth: participated.filter((i) => i.activityDate.startsWith(month)).length,
      volunteer: participated.filter((i) => i.type === 'VOLUNTEER').length,
      bucket: participated.filter((i) => i.type === 'BUCKET').length,
      event: participated.filter((i) => i.type === 'EVENT').length,
      upcoming: items.filter((i) => i.state === 'UPCOMING').length
    },
    items
  };
};

// 대기 순번: 같은 활동 · 같은 구분(일반/기자단)의 대기자 중 먼저 신청한 사람 수 + 1 (신청 현황 화면과 같은 순서: 신청 시각 순)
export const waitlistPosition = (mine, waitlisted) => 1 + waitlisted.filter((o) => o.applicantKey !== mine.applicantKey && (
  String(o.createdAt || '') < String(mine.createdAt || '')
  || (String(o.createdAt || '') === String(mine.createdAt || '') && String(o.applicantKey) < String(mine.applicantKey))
)).length;

const addWaitlistNumbers = async (client, applicationsTable, items, applications) => {
  await Promise.all(items.filter((i) => i.state === 'WAITLISTED').map(async (item) => {
    const mine = applications.find((a) => a.activityId === item.activityId && a.status === 'WAITLISTED' && a.applicantRole === item.role);
    if (!mine) return;
    try {
      const list = []; let start;
      do {
        const r = await client.send(new QueryCommand({
          TableName: applicationsTable,
          KeyConditionExpression: 'activityId = :a',
          FilterExpression: 'applicantRole = :r AND #s = :w',
          ProjectionExpression: 'applicantKey, createdAt',
          ExpressionAttributeNames: { '#s': 'status' },
          ExpressionAttributeValues: { ':a': item.activityId, ':r': item.role, ':w': 'WAITLISTED' },
          ExclusiveStartKey: start
        }));
        list.push(...(r.Items || [])); start = r.LastEvaluatedKey;
      } while (start);
      item.waitlistNo = waitlistPosition(mine, list);
    } catch (error) {
      console.warn('waitlist number skipped', item.activityId, error.name); // 순번은 없어도 화면은 보이게
    }
  }));
};

// 열매 나무(마지막 단계)가 되면 고를 수 있는 열매. 화면(web/src/main.js FRUITS · TREE_STAGES)과 같은 값이어야 한다
export const FRUITS = ['apple', 'peach', 'tangerine', 'cherry', 'lemon', 'grape'];
export const FRUIT_MIN = 8;

// 내 새 바꾸기. 두 기기에서 동시에 눌러도 꼬이지 않게 bird.v(버전)가 그대로일 때만 저장한다
const handleBird = async (client, membersTable, memberId, action, body, participated, rng) => {
  const key = { memberId };
  try {
    if (action === 'egg') {
      const bird = newBird(body.egg, rng);
      try {
        await client.send(new UpdateCommand({
          TableName: membersTable, Key: key, UpdateExpression: 'SET bird = :b',
          ConditionExpression: 'attribute_exists(memberId) AND attribute_not_exists(bird)', ExpressionAttributeValues: { ':b': bird }
        }));
      } catch (error) {
        if (error?.name === 'ConditionalCheckFailedException') return jsonResponse(409, { message: '이미 알을 골랐어요.' });
        throw error;
      }
      const m = await client.send(new GetCommand({ TableName: membersTable, Key: key, ProjectionExpression: 'birdGifts' }));
      return jsonResponse(200, { bird: publicBird(bird, participated, m.Item?.birdGifts) });
    }
    const m = await client.send(new GetCommand({ TableName: membersTable, Key: key, ProjectionExpression: 'bird, birdGifts', ConsistentRead: true }));
    const stored = m.Item?.bird;
    const cur = syncBird(stored, participated).bird;
    const gifts = m.Item?.birdGifts || 0;
    let next; let extra = {};
    if (action === 'open') { const r = openBox(cur, participated, gifts, rng); next = r.bird; extra = { result: r.result }; }
    if (action === 'equip') next = setEquip(cur, participated, body.equip);
    if (action === 'exchange') next = exchange(cur, body.itemId);
    try {
      await client.send(new UpdateCommand({
        TableName: membersTable, Key: key, UpdateExpression: 'SET bird = :b',
        ConditionExpression: 'bird.v = :v', ExpressionAttributeValues: { ':b': next, ':v': stored.v }
      }));
    } catch (error) {
      if (error?.name === 'ConditionalCheckFailedException') return jsonResponse(409, { message: '다른 기기에서 먼저 바뀌었어요. 새로고침 후 다시 해 주세요.' });
      throw error;
    }
    if (action === 'open') console.log(JSON.stringify({ event: 'bird_box_opened', memberId, ...extra.result }));
    return jsonResponse(200, { bird: publicBird(next, participated, gifts), ...extra });
  } catch (error) {
    if (error instanceof BirdError) return jsonResponse(error.status, { message: error.message });
    throw error;
  }
};

export const createHandler = (
  client = dynamo,
  activitiesTable = process.env.ACTIVITIES_TABLE,
  applicationsTable = process.env.APPLICATIONS_TABLE,
  now = () => Date.now(),
  membersTable = process.env.MEMBERS_TABLE,
  rng = Math.random
) => async (event) => {
  const auth = event?.requestContext?.authorizer;
  if (!auth?.memberId) return jsonResponse(401, { message: '로그인이 필요해요.' });
  try {
    // 내 1365 아이디 바꾸기
    if (event?.httpMethod === 'POST' && String(event?.resource || event?.path || '').endsWith('/me/id1365')) {
      let b = {};
      try { b = JSON.parse(event.body || '{}'); } catch { /* 아래에서 거절 */ }
      const id1365 = normalize1365(b.id1365);
      if (!id1365) return jsonResponse(400, { message: `1365 아이디를 1~${ID1365_MAX}자로 적어 주세요.` });
      await save1365(client, membersTable, auth.memberId, id1365);
      return jsonResponse(200, { id1365, message: '1365 아이디를 바꿨어요.' });
    }
    const path = String(event?.resource || event?.path || '');
    const birdAction = event?.httpMethod === 'POST' ? (path.match(/\/me\/bird\/(egg|open|equip|exchange)$/) || [])[1] : null;
    let birdBody = {};
    if (birdAction) { try { birdBody = JSON.parse(event.body || '{}') || {}; } catch { return jsonResponse(400, { message: '요청 형식이 올바르지 않아요.' }); } }
    const isFruit = event?.httpMethod === 'POST' && path.endsWith('/me/fruit');
    let fruit = null;
    if (isFruit) {
      let body = {};
      try { body = JSON.parse(event.body || '{}'); } catch { /* 아래에서 거절 */ }
      fruit = String(body.fruit || '');
      if (!FRUITS.includes(fruit)) return jsonResponse(400, { message: '고를 수 없는 열매예요.' });
    }
    const applications = [];
    let start;
    do {
      const r = await client.send(new QueryCommand({
        TableName: applicationsTable,
        IndexName: 'MemberIndex',
        KeyConditionExpression: 'memberId = :m',
        ExpressionAttributeValues: { ':m': auth.memberId },
        ExclusiveStartKey: start
      }));
      applications.push(...(r.Items || []));
      start = r.LastEvaluatedKey;
    } while (start);

    const ids = [...new Set(applications.map((a) => a.activityId))];
    const activityById = new Map();
    for (let i = 0; i < ids.length; i += 100) {
      let keys = ids.slice(i, i + 100).map((activityId) => ({ activityId }));
      for (let attempt = 0; keys.length && attempt < 4; attempt += 1) {
        const r = await client.send(new BatchGetCommand({ RequestItems: { [activitiesTable]: { Keys: keys } } }));
        (r.Responses?.[activitiesTable] || []).forEach((a) => activityById.set(a.activityId, a));
        keys = r.UnprocessedKeys?.[activitiesTable]?.Keys || [];
      }
    }
    const result = summarize(applications, activityById, now());
    if (isFruit) {
      if (result.summary.participated < FRUIT_MIN) return jsonResponse(403, { message: `${FRUIT_MIN}회 참여해서 열매 나무가 되면 고를 수 있어요.` });
      await client.send(new UpdateCommand({
        TableName: membersTable, Key: { memberId: auth.memberId },
        UpdateExpression: 'SET fruit = :f', ConditionExpression: 'attribute_exists(memberId)', ExpressionAttributeValues: { ':f': fruit }
      }));
      return jsonResponse(200, { fruit });
    }
    const participated = result.summary.participated;
    if (birdAction) return await handleBird(client, membersTable, auth.memberId, birdAction, birdBody, participated, rng);
    await addWaitlistNumbers(client, applicationsTable, result.items, applications);
    let saved = null;
    let id1365 = null;
    let bird = null;
    if (membersTable) {
      const m = await client.send(new GetCommand({ TableName: membersTable, Key: { memberId: auth.memberId }, ProjectionExpression: 'fruit, id1365, bird, birdGifts' }));
      saved = FRUITS.includes(m.Item?.fruit) ? m.Item.fruit : null;
      id1365 = m.Item?.id1365 || null;
      const synced = syncBird(m.Item?.bird, participated);
      if (synced.changed) {
        // 늘어난 참여 횟수만큼 상자 · 단계 기록. 다른 기기가 먼저 바꿨으면 다음에 다시 맞춘다
        await client.send(new UpdateCommand({
          TableName: membersTable, Key: { memberId: auth.memberId }, UpdateExpression: 'SET bird = :b',
          ConditionExpression: 'bird.v = :v', ExpressionAttributeValues: { ':b': synced.bird, ':v': m.Item.bird.v }
        })).catch((error) => { if (error?.name !== 'ConditionalCheckFailedException') throw error; });
      }
      bird = publicBird(synced.bird, participated, m.Item?.birdGifts);
    }
    return jsonResponse(200, { name: auth.memberName, fruit: saved, id1365, bird, ...result });
  } catch (error) {
    console.error('my activities failed', error);
    return jsonResponse(500, { message: '활동 내역을 불러오지 못했어요. 잠시 후 다시 시도해 주세요.' });
  }
};

export const lambdaHandler = createHandler();
