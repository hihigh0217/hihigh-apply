// 임원진: 기수 리셋  POST /admin/season/reset  (ClubAdminAuthorizer)
// (지우기 전에 지난 활동의 요약(제목 · 날짜 · 장소 등)을 보관 표에 남긴다 — 홍보 사이트 일정이 기수를 넘어 남게. 보관에 실패하면 아무것도 지우지 않는다)
// 새 기수를 시작할 때 사이트를 가볍게: 지난 활동(활동 날짜가 오늘(한국 시간)보다 앞)과 그 신청 기록, 수동 보정 기록을 지운다.
// - 오늘 이후 활동과 그 신청은 남긴다(새 기수 활동).
// - 나무 · 나무숲 · 활동 횟수는 신청 기록으로 세기 때문에, 지우면 모두 씨앗부터 다시 시작한다.
// - 부원 명단 · 임원진 비밀번호 · 알림 설정은 그대로.
// - 기수가 1 올라간다(설정 표의 ARCHIVE_SEASON, 처음 값 12). 아카이브에 새 기수 폴더('13기' + 부서 폴더)를 만든다 — 그 뒤 등록하는 활동의 사진은 새 기수 폴더로 간다.
//   폴더를 못 만들어도 리셋은 끝난 것이다(새 기수의 첫 활동을 등록할 때 만들어진다). 화면이 보낸 fromSeason 이 지금 기수와 다르면 거절한다(두 번 눌러 두 기수가 올라가지 않게).
// - 기수별 신청 추이: 리셋 직전에 이번 기수 신청 건수(지울 지난 활동의 신청 중 취소 · 대타 필요 빼고)를 설정 표 SEASON_STATS 에 저장한다.
//   GET /admin/season/stats → { season, current(지금 남은 신청 중 취소 빼고 — 진행 중인 기수), history: [{ season, total, source }] }
//   PUT /admin/season/stats { season, total } → 시스템 전 기수 숫자를 손으로 넣거나 고친다(total: null 이면 지움). 지금 기수보다 앞만.
//   GET /stats/seasons (공개, 인증 없음) → { season, current, history: [{ season, total }] } — 하이하이 웹(소개 사이트) 인사이트가 서버에서 읽는다.
//     기수별 합계 숫자만(이름 · 활동별 숫자 없음). 입력값이 없어 고칠 수 없다.
//   한 신청은 그 활동이 지워지는 기수에 한 번만 센다(리셋 때 남는 앞으로의 활동 신청은 다음 기수 몫).
// - { dryRun: true } 면 지울 개수와 지금 기수(season) · 다음 기수(nextSeason)만 돌려준다. 실제로 지우려면 { confirm: '리셋', backupConfirmed: true } (화면에서 엑셀 백업을 먼저 받아야 버튼이 눌린다).
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { BatchWriteCommand, DynamoDBDocumentClient, GetCommand, PutCommand, ScanCommand } from '@aws-sdk/lib-dynamodb';
import { createGateway, loadGatewayConfig, loadSeason, saveSeason } from './media.mjs';
import { archiveActivities, summarizeActivity } from './activity-archive.mjs';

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

// ---------- 기수별 신청 추이 ----------
export const SEASON_STATS_PK = 'SEASON_STATS';
const NOT_COUNTED = new Set(['CANCELLED', 'REPLACEMENT_NEEDED']);
export const countable = (application) => !NOT_COUNTED.has(application.status);
export const loadSeasonStats = async (client, settingsTable) => {
  const found = await client.send(new GetCommand({ TableName: settingsTable, Key: { pk: SEASON_STATS_PK } }));
  return found.Item?.totals && typeof found.Item.totals === 'object' ? found.Item.totals : {};
};
const saveSeasonStats = (client, settingsTable, totals, updatedBy, updatedAt) => client.send(new PutCommand({
  TableName: settingsTable, Item: { pk: SEASON_STATS_PK, totals, updatedAt, updatedBy }
}));
const statsHistory = (totals) => Object.entries(totals)
  .map(([season, v]) => ({ season: Number(season), total: Number(v?.total) || 0, source: v?.source === 'manual' ? 'manual' : 'reset', savedAt: v?.savedAt || null }))
  .filter((r) => Number.isInteger(r.season))
  .sort((a, b) => a.season - b.season);

export const todayKst = (nowMs) => new Date(nowMs + 9 * 60 * 60 * 1000).toISOString().slice(0, 10);

export const planReset = ({ activities, applications, adjustments, today }) => {
  const past = new Set(activities.filter((a) => String(a.activityDate || '') < today).map((a) => a.activityId));
  return {
    activityKeys: [...past].map((activityId) => ({ activityId })),
    archiveItems: activities.filter((a) => past.has(a.activityId)),
    applicationKeys: applications.filter((a) => past.has(a.activityId)).map((a) => ({ activityId: a.activityId, applicantKey: a.applicantKey })),
    adjustmentKeys: adjustments.map((a) => ({ adjustmentId: a.adjustmentId })),
    keepActivities: activities.length - past.size
  };
};

export const createHandler = (
  client = dynamo,
  tables = { activities: process.env.ACTIVITIES_TABLE, applications: process.env.APPLICATIONS_TABLE, adjustments: process.env.ADJUSTMENTS_TABLE, archive: process.env.ACTIVITY_ARCHIVE_TABLE },
  now = () => Date.now(),
  sleep = (ms) => new Promise((r) => setTimeout(r, ms)),
  gateway = null // 올리기 창구 호출(새 기수 폴더 만들기). tables.settings 가 없으면 기수를 다루지 않는다
) => async (event) => {
  // ---------- 공개 합계(소개 사이트용) ----------
  if (String(event?.resource || event?.path || '').endsWith('/stats/seasons') && event.httpMethod === 'GET') {
    if (!tables.settings) return jsonResponse(500, { message: '서버 설정 오류가 발생했습니다.' });
    try {
      const [season, totals, applications] = await Promise.all([
        loadSeason(client, tables.settings), loadSeasonStats(client, tables.settings),
        scanAll(client, tables.applications, '#s', { '#s': 'status' })
      ]);
      return jsonResponse(200, { season, current: applications.filter(countable).length, history: statsHistory(totals).map(({ season: s, total }) => ({ season: s, total })) });
    } catch (error) {
      console.error('public season stats failed', error);
      return jsonResponse(500, { message: '추이를 불러오지 못했어요.' });
    }
  }
  const adminName = event?.requestContext?.authorizer?.adminName;
  if (!adminName) return jsonResponse(401, { message: '임원진 로그인이 필요해요.' });
  let body = {};
  try { body = JSON.parse(event.body || '{}'); } catch { return jsonResponse(400, { message: '요청 형식이 올바르지 않아요.' }); }
  // ---------- 기수별 신청 추이 ----------
  if (String(event?.resource || event?.path || '').endsWith('/admin/season/stats')) {
    if (!tables.settings) return jsonResponse(500, { message: '서버 설정 오류가 발생했습니다.' });
    try {
      const [season, totals] = await Promise.all([loadSeason(client, tables.settings), loadSeasonStats(client, tables.settings)]);
      if (event.httpMethod === 'PUT') {
        const target = Number(body.season);
        if (!Number.isInteger(target) || target < 1 || target >= season) return jsonResponse(400, { message: `지난 기수(1~${season - 1}기)만 넣을 수 있어요.` });
        if (body.total === null) delete totals[target];
        else {
          const total = Number(body.total);
          if (!Number.isInteger(total) || total < 0 || total > 100000) return jsonResponse(400, { message: '신청 건수는 0 이상 정수로 넣어 주세요.' });
          totals[target] = { total, source: 'manual', savedAt: new Date(now()).toISOString() };
        }
        await saveSeasonStats(client, tables.settings, totals, adminName, new Date(now()).toISOString());
      }
      const applications = await scanAll(client, tables.applications, 'activityId, #s', { '#s': 'status' });
      return jsonResponse(200, { season, current: applications.filter(countable).length, history: statsHistory(totals), ...(event.httpMethod === 'PUT' ? { message: '저장했어요.' } : {}) });
    } catch (error) {
      console.error('season stats failed', error);
      return jsonResponse(500, { message: '추이를 불러오지 못했어요. 잠시 후 다시 시도해 주세요.' });
    }
  }
  try {
    const [activities, applications, adjustments] = await Promise.all([
      scanAll(client, tables.activities, 'activityId, activityDate, #n, #t, startTime, place, publicStatus, activityStatus, memberRecruitmentStatus', { '#n': 'name', '#t': 'type' }),
      scanAll(client, tables.applications, 'activityId, applicantKey, #s', { '#s': 'status' }),
      tables.adjustments ? scanAll(client, tables.adjustments, 'adjustmentId') : Promise.resolve([])
    ]);
    const today = todayKst(now());
    const plan = planReset({ activities, applications, adjustments, today });
    const season = tables.settings ? await loadSeason(client, tables.settings) : null;
    const counts = { activities: plan.activityKeys.length, applications: plan.applicationKeys.length, adjustments: plan.adjustmentKeys.length, keepActivities: plan.keepActivities, today, ...(season ? { season, nextSeason: season + 1 } : {}) };
    if (body.dryRun) return jsonResponse(200, { dryRun: true, ...counts });
    if (body.confirm !== RESET_WORD || body.backupConfirmed !== true) {
      return jsonResponse(400, { message: `엑셀 백업을 받고, 확인 칸에 '${RESET_WORD}'를 적어 주세요.` });
    }
    if (season && body.fromSeason !== undefined && Number(body.fromSeason) !== season) {
      return jsonResponse(409, { message: `이미 ${season}기로 넘어가 있어요. 화면을 새로 고쳐 주세요.` });
    }
    // 지우기 전에 이번 기수 신청 건수를 남긴다(추이 그래프). 중간에 멈춰 다시 누르면 남은 것만 세므로 더 큰 값을 지킨다
    if (season) {
      const past = new Set(plan.activityKeys.map((k) => k.activityId));
      const total = applications.filter((a) => past.has(a.activityId) && countable(a)).length;
      const totals = await loadSeasonStats(client, tables.settings);
      const before = totals[season]?.source === 'reset' ? Number(totals[season].total) || 0 : -1;
      if (total > before) {
        totals[season] = { total, source: 'reset', savedAt: new Date(now()).toISOString() };
        await saveSeasonStats(client, tables.settings, totals, adminName, new Date(now()).toISOString());
      }
      counts.seasonTotal = Math.max(total, before);
    }
    // 지울 활동의 요약을 먼저 보관한다(실패하면 여기서 멈춰 아무것도 지우지 않는다)
    if (tables.archive && plan.archiveItems.length) {
      const archivedAt = new Date(now()).toISOString();
      await archiveActivities(client, tables.archive, plan.archiveItems.map((a) => summarizeActivity(a, { season, archivedAt })), sleep);
      counts.archived = plan.archiveItems.length;
    }
    // 신청 기록 → 활동 → 보정 순서(중간에 멈춰도 활동 없는 신청이 남지 않게)
    await deleteAll(client, tables.applications, plan.applicationKeys, sleep);
    await deleteAll(client, tables.activities, plan.activityKeys, sleep);
    if (tables.adjustments) await deleteAll(client, tables.adjustments, plan.adjustmentKeys, sleep);
    // 기수를 올리고 아카이브에 새 기수 폴더를 만든다
    let seasonNote = '';
    let folderMade = false;
    if (season) {
      const next = season + 1;
      await saveSeason(client, tables.settings, next, adminName, new Date(now()).toISOString());
      if (gateway) folderMade = await gateway('ensureSeason', { season: next }).then(() => true).catch(() => false);
      Object.assign(counts, { season: next, nextSeason: next + 1, previousSeason: season, folderMade });
      seasonNote = folderMade
        ? ` 이제 ${next}기예요. 아카이브에 ${next}기 폴더를 만들었어요.`
        : ` 이제 ${next}기예요. ${next}기 폴더는 새 활동을 등록할 때 만들어져요.`;
    }
    console.log(JSON.stringify({ event: 'season_reset', by: adminName, ...counts }));
    return jsonResponse(200, { ...counts, message: `지난 활동 ${counts.activities}개 · 신청 기록 ${counts.applications}건 · 보정 ${counts.adjustments}건을 지웠어요.${seasonNote}` });
  } catch (error) {
    console.error('season reset failed', error);
    return jsonResponse(500, { message: error.message?.includes('지우지 못했어요') ? error.message : '리셋하지 못했어요. 잠시 후 다시 시도해 주세요.' });
  }
};

export const lambdaHandler = createHandler(
  dynamo,
  { activities: process.env.ACTIVITIES_TABLE, applications: process.env.APPLICATIONS_TABLE, adjustments: process.env.ADJUSTMENTS_TABLE, settings: process.env.ADMIN_SETTINGS_TABLE, archive: process.env.ACTIVITY_ARCHIVE_TABLE },
  undefined, undefined,
  createGateway(() => loadGatewayConfig(dynamo, process.env.ADMIN_SETTINGS_TABLE), globalThis.fetch, 20000)
);
