// 부원: 하이하이 나무숲(랭킹 · 전체 부원 나무)  GET /forest  (MemberAuthorizer 통과한 부원만)
// 참여 횟수 규칙은 '내 활동'과 같다(확정 + 시작 시간 지남 + 불참 아님, 같은 활동은 1회).
// 부원 로그인 이후 신청분(memberId 있는 신청)만 센다. 전화번호 · 부원 번호는 응답에 넣지 않는다(이름 · 횟수 · 고른 열매 · 내 새(부화 전에는 알 색만)).
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, ScanCommand } from '@aws-sdk/lib-dynamodb';
import { stateOf } from './my-activities.mjs';
import { forestBird } from './bird.mjs';

const dynamo = DynamoDBDocumentClient.from(new DynamoDBClient({}));
const CACHE_MS = 60 * 1000; // 같은 Lambda 안에서 1분 동안은 다시 세지 않는다(170명 규모라 충분)

const jsonResponse = (statusCode, body) => ({
  statusCode,
  headers: { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' },
  body: JSON.stringify(body)
});

const scanAll = async (client, TableName, ProjectionExpression, ExpressionAttributeNames) => {
  const items = []; let start;
  do {
    const r = await client.send(new ScanCommand({ TableName, ProjectionExpression, ExpressionAttributeNames, ExclusiveStartKey: start }));
    items.push(...(r.Items || [])); start = r.LastEvaluatedKey;
  } while (start);
  return items;
};

// 부원별 참여 횟수 → 순위(같은 횟수는 같은 순위, 이름 가나다순으로 나열)
export const buildForest = ({ members, applications, activities, now }) => {
  const activityById = new Map(activities.map((a) => [a.activityId, a]));
  const done = new Map(); // memberId → Set(activityId)
  for (const app of applications) {
    if (!app.memberId) continue;
    const activity = activityById.get(app.activityId);
    if (!activity || activity.activityStatus === 'CANCELLED') continue;
    if (stateOf(app, activity, now) !== 'PARTICIPATED') continue;
    if (!done.has(app.memberId)) done.set(app.memberId, new Set());
    done.get(app.memberId).add(app.activityId);
  }
  const rows = members
    .map((m) => { const count = done.get(m.memberId)?.size || 0; const bird = forestBird(m.bird, count); return { memberId: m.memberId, name: m.name, count, ...(m.fruit ? { fruit: m.fruit } : {}), ...(bird ? { bird } : {}) }; })
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'ko-KR'));
  let rank = 0; let prev = null;
  rows.forEach((row, i) => { if (row.count !== prev) { rank = i + 1; prev = row.count; } row.rank = rank; });
  return rows;
};

export const createHandler = (
  client = dynamo,
  tables = { members: process.env.MEMBERS_TABLE, applications: process.env.APPLICATIONS_TABLE, activities: process.env.ACTIVITIES_TABLE },
  now = () => Date.now()
) => {
  let cache = null;
  return async (event) => {
    const me = event?.requestContext?.authorizer?.memberId;
    if (!me) return jsonResponse(401, { message: '로그인이 필요해요.' });
    try {
      if (!cache || now() - cache.at > CACHE_MS) {
        const [members, applications, activities] = await Promise.all([
          scanAll(client, tables.members, 'memberId, #n, fruit, bird', { '#n': 'name' }),
          scanAll(client, tables.applications, 'activityId, memberId, #s, attendanceStatus', { '#s': 'status' }),
          scanAll(client, tables.activities, 'activityId, activityDate, startTime, activityStatus')
        ]);
        cache = { at: now(), rows: buildForest({ members, applications, activities, now: now() }) };
      }
      const rows = cache.rows.map(({ memberId, ...rest }) => (memberId === me ? { ...rest, me: true } : rest));
      return jsonResponse(200, { members: rows, updatedAt: new Date(cache.at).toISOString() });
    } catch (error) {
      console.error('forest failed', error);
      return jsonResponse(500, { message: '나무숲을 불러오지 못했어요. 잠시 후 다시 시도해 주세요.' });
    }
  };
};

export const lambdaHandler = createHandler();
