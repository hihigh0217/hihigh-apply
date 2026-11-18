// 부원: 내 활동 내역  GET /me/activities  (MemberAuthorizer 통과한 본인 것만)
// 신청 기록의 memberId(부원 로그인 이후 신청분)로 찾는다. 이름으로 찾지 않아서 동명이인이 섞이지 않는다.
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { BatchGetCommand, DynamoDBDocumentClient, QueryCommand } from '@aws-sdk/lib-dynamodb';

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
      upcoming: items.filter((i) => i.state === 'UPCOMING').length
    },
    items
  };
};

export const createHandler = (
  client = dynamo,
  activitiesTable = process.env.ACTIVITIES_TABLE,
  applicationsTable = process.env.APPLICATIONS_TABLE,
  now = () => Date.now()
) => async (event) => {
  const auth = event?.requestContext?.authorizer;
  if (!auth?.memberId) return jsonResponse(401, { message: '로그인이 필요해요.' });
  try {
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
    return jsonResponse(200, { name: auth.memberName, ...summarize(applications, activityById, now()) });
  } catch (error) {
    console.error('my activities failed', error);
    return jsonResponse(500, { message: '활동 내역을 불러오지 못했어요. 잠시 후 다시 시도해 주세요.' });
  }
};

export const lambdaHandler = createHandler();
