// 임원진: 기수 리셋  POST /admin/season/reset  (ClubAdminAuthorizer)
// 새 기수를 시작할 때 사이트를 가볍게: 지난 활동(활동 날짜가 오늘(한국 시간)보다 앞)과 그 신청 기록, 수동 보정 기록을 지운다.
// - 오늘 이후 활동과 그 신청은 남긴다(새 기수 활동).
// - 나무 · 나무숲 · 활동 횟수는 신청 기록으로 세기 때문에, 지우면 모두 씨앗부터 다시 시작한다.
// - 부원 명단 · 임원진 비밀번호 · 알림 설정은 그대로.
// - { dryRun: true } 면 지울 개수만 돌려준다. 실제로 지우려면 { confirm: '리셋', backupConfirmed: true } (화면에서 엑셀 백업을 먼저 받아야 버튼이 눌린다).
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { BatchWriteCommand, DynamoDBDocumentClient, ScanCommand } from '@aws-sdk/lib-dynamodb';

const dynamo = DynamoDBDocumentClient.from(new DynamoDBClient({}));
export const RESET_WORD = '리셋';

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

// 25개씩 지우고, 다 처리되지 못한 것은 잠깐 쉬었다 다시
const deleteAll = async (client, TableName, keys, sleep) => {
  for (let i = 0; i < keys.length; i += 25) {
    let requests = keys.slice(i, i + 25).map((Key) => ({ DeleteRequest: { Key } }));
    for (let attempt = 0; requests.length && attempt < 6; attempt += 1) {
      if (attempt) await sleep(100 * 2 ** attempt);
      const r = await client.send(new BatchWriteCommand({ RequestItems: { [TableName]: requests } }));
      requests = r.UnprocessedItems?.[TableName] || [];
    }
    if (requests.length) throw new Error(`일부를 지우지 못했어요(${TableName}). 잠시 후 다시 눌러 주세요.`);
  }
  return keys.length;
};

export const todayKst = (nowMs) => new Date(nowMs + 9 * 60 * 60 * 1000).toISOString().slice(0, 10);

export const planReset = ({ activities, applications, adjustments, today }) => {
  const past = new Set(activities.filter((a) => String(a.activityDate || '') < today).map((a) => a.activityId));
  return {
    activityKeys: [...past].map((activityId) => ({ activityId })),
    applicationKeys: applications.filter((a) => past.has(a.activityId)).map((a) => ({ activityId: a.activityId, applicantKey: a.applicantKey })),
    adjustmentKeys: adjustments.map((a) => ({ adjustmentId: a.adjustmentId })),
    keepActivities: activities.length - past.size
  };
};

export const createHandler = (
  client = dynamo,
  tables = { activities: process.env.ACTIVITIES_TABLE, applications: process.env.APPLICATIONS_TABLE, adjustments: process.env.ADJUSTMENTS_TABLE },
  now = () => Date.now(),
  sleep = (ms) => new Promise((r) => setTimeout(r, ms))
) => async (event) => {
  const adminName = event?.requestContext?.authorizer?.adminName;
  if (!adminName) return jsonResponse(401, { message: '임원진 로그인이 필요해요.' });
  let body = {};
  try { body = JSON.parse(event.body || '{}'); } catch { return jsonResponse(400, { message: '요청 형식이 올바르지 않아요.' }); }
  try {
    const [activities, applications, adjustments] = await Promise.all([
      scanAll(client, tables.activities, 'activityId, activityDate'),
      scanAll(client, tables.applications, 'activityId, applicantKey'),
      tables.adjustments ? scanAll(client, tables.adjustments, 'adjustmentId') : Promise.resolve([])
    ]);
    const today = todayKst(now());
    const plan = planReset({ activities, applications, adjustments, today });
    const counts = { activities: plan.activityKeys.length, applications: plan.applicationKeys.length, adjustments: plan.adjustmentKeys.length, keepActivities: plan.keepActivities, today };
    if (body.dryRun) return jsonResponse(200, { dryRun: true, ...counts });
    if (body.confirm !== RESET_WORD || body.backupConfirmed !== true) {
      return jsonResponse(400, { message: `엑셀 백업을 받고, 확인 칸에 '${RESET_WORD}'를 적어 주세요.` });
    }
    // 신청 기록 → 활동 → 보정 순서(중간에 멈춰도 활동 없는 신청이 남지 않게)
    await deleteAll(client, tables.applications, plan.applicationKeys, sleep);
    await deleteAll(client, tables.activities, plan.activityKeys, sleep);
    if (tables.adjustments) await deleteAll(client, tables.adjustments, plan.adjustmentKeys, sleep);
    console.log(JSON.stringify({ event: 'season_reset', by: adminName, ...counts }));
    return jsonResponse(200, { ...counts, message: `지난 활동 ${counts.activities}개 · 신청 기록 ${counts.applications}건 · 보정 ${counts.adjustments}건을 지웠어요.` });
  } catch (error) {
    console.error('season reset failed', error);
    return jsonResponse(500, { message: error.message?.includes('지우지 못했어요') ? error.message : '리셋하지 못했어요. 잠시 후 다시 시도해 주세요.' });
  }
};

export const lambdaHandler = createHandler();
