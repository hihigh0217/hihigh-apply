// GET /reader/activities — 홍보 사이트(서버)가 일정을 읽는 읽기 전용 목록.
// 지금 활동(전부: 비공개 · 지난 활동 포함)과 기수 리셋 때 보관한 지난 활동 요약을 합쳐 준다. 신청자 · 인원 정보는 없다.
// 활동마다 기수(season)를 함께 준다: 지금 활동 = 지금 기수(설정 표), 보관된 활동 = 보관할 때의 기수 → 홍보 사이트 로드맵이 기수 탭을 나눈다.
// 로그인 방식이 달라(부원 · 임원진 로그인과 따로) 홍보 사이트만 아는 비밀값(READER_SECRET)으로 서명한 토큰만 받는다.
// 이 토큰은 이 경로에서만 통한다(다른 경로 · 임원진 화면은 열지 않는다).
import { createHmac, timingSafeEqual } from 'node:crypto';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, GetCommand, ScanCommand } from '@aws-sdk/lib-dynamodb';
import { ARCHIVE_FIELDS } from './activity-archive.mjs';

export const READER_ISSUER = 'hihigh-web';
export const READER_AUDIENCE = 'hihigh-apply-reader';
export const READER_ROLE = 'reader';
const MAX_TOKEN_LIFETIME_SECONDS = 2 * 60 * 60;

const dynamo = DynamoDBDocumentClient.from(new DynamoDBClient({}));

const jsonResponse = (statusCode, body) => ({
  statusCode,
  headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
  body: JSON.stringify(body)
});

const b64urlJson = (part) => JSON.parse(Buffer.from(part, 'base64url').toString('utf8'));

// HS256 토큰 확인: 알고리즘 · 서명 · 발급자 · 대상 · 역할 · 만료
export const verifyReaderToken = (authorization, secret, nowSeconds = Math.floor(Date.now() / 1000)) => {
  if (!secret || typeof authorization !== 'string') return false;
  const match = /^Bearer\s+(\S+)$/i.exec(authorization.trim());
  const parts = (match ? match[1] : authorization.trim()).split('.');
  if (parts.length !== 3) return false;
  try {
    const header = b64urlJson(parts[0]);
    if (header.alg !== 'HS256') return false;
    const expected = createHmac('sha256', secret).update(`${parts[0]}.${parts[1]}`).digest();
    const given = Buffer.from(parts[2], 'base64url');
    if (given.length !== expected.length || !timingSafeEqual(given, expected)) return false;
    const claims = b64urlJson(parts[1]);
    const audiences = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
    return claims.iss === READER_ISSUER
      && audiences.includes(READER_AUDIENCE)
      && claims.role === READER_ROLE
      && Number.isFinite(claims.exp) && claims.exp > nowSeconds
      && Number.isFinite(claims.iat) && claims.iat <= nowSeconds + 60
      && claims.exp - claims.iat <= MAX_TOKEN_LIFETIME_SECONDS;
  } catch {
    return false;
  }
};

const scanAll = async (client, TableName) => {
  const items = []; let start;
  do {
    const r = await client.send(new ScanCommand({
      TableName,
      ProjectionExpression: '#a, #n, #t, #s, activityDate, startTime, place, publicStatus, activityStatus, memberRecruitmentStatus, memberCapacity, confirmedCount',
      ExpressionAttributeNames: { '#a': 'activityId', '#n': 'name', '#t': 'type', '#s': 'season' },
      ExclusiveStartKey: start
    }));
    items.push(...(r.Items || [])); start = r.LastEvaluatedKey;
  } while (start);
  return items;
};

const validSeason = (value) => (Number.isInteger(value) && value >= 1 && value <= 999 ? value : null);

const toReaderActivity = (a, season) => {
  const out = {};
  for (const key of [...ARCHIVE_FIELDS, 'memberCapacity', 'confirmedCount']) if (a[key] !== undefined) out[key] = a[key];
  if (validSeason(season)) out.season = season;
  return out;
};

// 지금 기수(media.mjs 의 ARCHIVE_SEASON 과 같은 항목). 못 읽으면 기수 없이 보낸다
export const READER_SEASON_PK = 'ARCHIVE_SEASON';
const loadCurrentSeason = async (client, settingsTable) => {
  if (!settingsTable) return null;
  const found = await client.send(new GetCommand({ TableName: settingsTable, Key: { pk: READER_SEASON_PK } }));
  return validSeason(found.Item?.season);
};

export const createHandler = (
  client = dynamo,
  tables = { activities: process.env.ACTIVITIES_TABLE, archive: process.env.ACTIVITY_ARCHIVE_TABLE, settings: process.env.ADMIN_SETTINGS_TABLE },
  secret = process.env.READER_SECRET,
  now = () => Date.now()
) => async (event) => {
  if (!secret || !tables.activities) return jsonResponse(503, { message: '읽기 연결이 아직 설정되지 않았어요.' });
  const headers = event?.headers || {};
  const authorization = headers.Authorization ?? headers.authorization;
  if (!verifyReaderToken(authorization, secret, Math.floor(now() / 1000))) return jsonResponse(401, { message: 'Unauthorized' });
  try {
    const [live, archived, currentSeason] = await Promise.all([
      scanAll(client, tables.activities),
      tables.archive ? scanAll(client, tables.archive) : Promise.resolve([]),
      loadCurrentSeason(client, tables.settings).catch(() => null)
    ]);
    const liveIds = new Set(live.map((a) => a.activityId));
    const activities = [
      ...live.map((a) => toReaderActivity(a, currentSeason)),
      ...archived.filter((a) => !liveIds.has(a.activityId)).map((a) => toReaderActivity(a, a.season))
    ]
      .sort((a, b) => String(a.activityDate || '').localeCompare(String(b.activityDate || '')));
    return jsonResponse(200, { activities });
  } catch (error) {
    console.error('reader activities failed', error);
    return jsonResponse(500, { message: '목록을 불러오지 못했어요.' });
  }
};

export const lambdaHandler = createHandler();
