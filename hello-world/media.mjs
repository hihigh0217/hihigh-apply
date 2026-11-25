// 활동 사진 · 영상 올리기 (FN-S11 · S12 · S14, ADR-27~29)
// 부원(MemberAuthorizer): POST /activities/{id}/media/start · POST …/media/done · GET …/media · DELETE …/media/{fileId}
// 임원진(ClubAdminAuthorizer): 같은 네 가지를 /admin/… 아래에서 + PUT /admin/activities/{id}/media { action: link | waive | recount }
//                           GET · PUT /admin/media/settings (올리기 창구 주소 · 비밀값 — 비밀값은 다시 내려 주지 않는다)
//
// 파일은 이 서버를 지나가지 않는다. 구글 드라이브 "이어 올리기 주소"를 올리기 창구(Apps Script, 공용 계정)에서 받아
// 브라우저에 넘기고, 브라우저가 그 주소로 바로 보낸다. 드라이브를 읽고 쓰는 일은 모두 그 창구가 한다.
// - 여는 때: 활동 날짜 · 시작 시각(한국 시간)부터. 신청 시작 시각(memberOpenAt)과 무관하다.
// - 활동 폴더는 활동을 등록할 때 만든다(admin-activities.mjs → ensureActivityFolder). 그때 못 만들었으면 첫 올리기 때 만든다.
// - 올릴 수 있는 사람: 로그인한 부원 누구나, 임원진(2026-11-25에 "그 활동의 기자단 확정자만"에서 넓혔다).
//   지우기는 자기가 올린 것만(임원진은 전부) — 창구가 올린 사람 번호로 확인한다.
// - 올린 수는 활동 항목에 적어 둔다(mediaCount). 목록을 열 때마다 드라이브를 읽지 않는다.
// - 처음 올린 때도 적어 둔다(mediaFirstAt). 화면은 그때부터 30일 동안 기자단 목록에 남겨 더 올릴 수 있게 한다.
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, GetCommand, PutCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';

const dynamo = DynamoDBDocumentClient.from(new DynamoDBClient({}));

const jsonResponse = (statusCode, body) => ({
  statusCode,
  headers: { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' },
  body: JSON.stringify(body)
});

// 올리기 창구(apps-script/ArchiveUpload.gs)와 같은 값이어야 한다
export const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/heic', 'image/heif', 'image/webp'];
export const VIDEO_TYPES = ['video/mp4', 'video/quicktime'];
export const MAX_IMAGE_BYTES = 20 * 1024 * 1024;
export const MAX_VIDEO_BYTES = 300 * 1024 * 1024;
export const MAX_FILES = 50;

export const kstDate = (now) => new Date(now + 9 * 60 * 60 * 1000).toISOString().slice(0, 10);

// 사진 올리기는 활동 날짜 · 시작 시각(한국 시간)부터 열린다. 시작 시각이 없거나 이상하면 그날 0시.
export const mediaOpensAt = (activity) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(activity?.activityDate || ''))) return NaN;
  const time = /^\d{2}:\d{2}/.test(String(activity.startTime || '')) ? String(activity.startTime).slice(0, 5) : '00:00';
  return Date.parse(`${activity.activityDate}T${time}:00+09:00`);
};
export const mediaOpen = (activity, now) => now >= mediaOpensAt(activity);

// 화면 · 임원진 목록에 주는 사진 상태
export const mediaSummary = (activity) => ({
  mediaCount: activity.mediaCount || 0,
  mediaWaived: activity.mediaWaived === true
});

// 고른 파일 검사. 반환: { files } 또는 { error }
export const checkFiles = (input) => {
  if (!Array.isArray(input) || input.length < 1 || input.length > MAX_FILES) {
    return { error: `파일은 한 번에 1개부터 ${MAX_FILES}개까지 올릴 수 있어요.` };
  }
  const files = [];
  for (const raw of input) {
    const name = String(raw?.name || '').normalize('NFC').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 200);
    const mimeType = String(raw?.mimeType || '').toLowerCase();
    const size = Number(raw?.size);
    const isImage = IMAGE_TYPES.includes(mimeType);
    const isVideo = VIDEO_TYPES.includes(mimeType);
    if (!name) return { error: '파일 이름을 읽지 못했어요.' };
    if (!isImage && !isVideo) return { error: `${name}: 사진(JPG · PNG · HEIC · WEBP)과 영상(MP4 · MOV)만 올릴 수 있어요.` };
    if (!Number.isInteger(size) || size < 1) return { error: `${name}: 파일 크기를 읽지 못했어요.` };
    if (size > (isImage ? MAX_IMAGE_BYTES : MAX_VIDEO_BYTES)) return { error: `${name}: ${isImage ? '사진은 20MB' : '영상은 300MB'}까지 올릴 수 있어요.` };
    files.push({ name, mimeType, size });
  }
  return { files };
};

// 드라이브 폴더 주소 또는 ID에서 폴더 ID만 꺼낸다
export const folderIdFrom = (value) => {
  const text = String(value || '').trim();
  const fromUrl = text.match(/\/folders\/([A-Za-z0-9_-]{10,})/);
  if (fromUrl) return fromUrl[1];
  return /^[A-Za-z0-9_-]{10,}$/.test(text) ? text : null;
};

// 폴더 안 파일 목록 → 사진 · 영상 수
export const countMedia = (files) => {
  const list = Array.isArray(files) ? files : [];
  const photos = list.filter((f) => String(f.mimeType || '').startsWith('image/')).length;
  const videos = list.filter((f) => String(f.mimeType || '').startsWith('video/')).length;
  return { photos, videos, total: photos + videos };
};

class GatewayError extends Error {}

// 올리기 창구 주소 · 비밀값은 임원진이 화면에서 넣어 설정 표(AdminSettingsTable)에 둔다(배포 값을 늘리지 않으려고)
export const SETTINGS_PK = 'ARCHIVE_GATEWAY';
// 지금 기수. 설정 표에 따로 둔다(창구 설정이 없어도 기수는 있다). 기수 리셋(admin-season-reset.mjs)이 1씩 올린다.
// 창구는 이 숫자로 '아카이브 / N기 / 부서' 폴더를 찾는다.
export const SEASON_PK = 'ARCHIVE_SEASON';
export const DEFAULT_SEASON = 12;
export const loadSeason = async (client, settingsTable) => {
  if (!settingsTable) return DEFAULT_SEASON;
  const found = await client.send(new GetCommand({ TableName: settingsTable, Key: { pk: SEASON_PK } }));
  const season = found.Item?.season;
  return Number.isInteger(season) && season >= 1 && season <= 999 ? season : DEFAULT_SEASON;
};
export const saveSeason = (client, settingsTable, season, updatedBy, updatedAt) => client.send(new PutCommand({
  TableName: settingsTable, Item: { pk: SEASON_PK, season, updatedAt, updatedBy }
}));
export const GATEWAY_URL = /^https:\/\/script\.google\.com\/macros\/s\/[A-Za-z0-9_-]+\/exec$/;

// 올리기 창구 호출. 창구가 거절한 이유(message)는 그대로 화면에 보여 줄 수 있는 문장이다.
// config: { url, secret, season? } 또는 그것을 돌려주는 함수. season 은 요청마다 함께 보낸다(payload 에 있으면 그 값이 먼저).
export const createGateway = (config, fetcher = globalThis.fetch, timeoutMs = 25000) => async (action, payload) => {
  const { url, secret, season } = (typeof config === 'function' ? await config() : config) || {};
  if (!url || !secret) throw new GatewayError('사진 올리기 설정이 아직 안 됐어요. 임원진에게 알려 주세요.');
  const response = await fetcher(url, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain; charset=utf-8' },
    body: JSON.stringify({ ...(season ? { season } : {}), ...payload, action, secret }),
    signal: AbortSignal.timeout(timeoutMs)
  });
  let data;
  try { data = await response.json(); } catch { data = null; }
  if (!data || data.ok !== true) {
    console.error(JSON.stringify({ event: 'archive_gateway_refused', action, status: response.status, code: data?.code, message: data?.message }));
    throw new GatewayError(data?.message || '드라이브에 닿지 못했어요. 잠시 뒤 다시 해 주세요.');
  }
  return data;
};

// 설정 표에서 올리기 창구 주소 · 비밀값을 읽는다(없으면 null)
export const loadGatewayConfig = async (client, settingsTable) => {
  if (!settingsTable) return null;
  const [found, season] = await Promise.all([
    client.send(new GetCommand({ TableName: settingsTable, Key: { pk: SETTINGS_PK } })),
    loadSeason(client, settingsTable)
  ]);
  return found.Item ? { url: found.Item.url, secret: found.Item.secret, updatedAt: found.Item.updatedAt, season } : null;
};

// 활동 폴더(`YYYY-MM-DD 활동명`)를 아카이브에 만들고 활동에 잇는다. 활동을 등록할 때 부른다.
// 실패해도 던지지 않는다 — 활동 등록은 그대로 되고, 폴더는 첫 올리기 때 만들어진다. 반환: 폴더 ID 또는 null
export const ensureActivityFolder = async (client, activitiesTable, activity, callGateway) => {
  try {
    const made = await callGateway('ensureFolder', { type: activity.type, date: activity.activityDate, title: activity.name });
    if (!folderIdFrom(made.folderId)) return null;
    await client.send(new UpdateCommand({
      TableName: activitiesTable, Key: { activityId: activity.activityId },
      UpdateExpression: 'SET driveFolderId = if_not_exists(driveFolderId, :f)',
      ConditionExpression: 'attribute_exists(activityId)',
      ExpressionAttributeValues: { ':f': made.folderId }
    }));
    return made.folderId;
  } catch (error) {
    console.warn(JSON.stringify({ event: 'activity_folder_not_created', activityId: activity.activityId, name: error?.name, message: error?.message }));
    return null;
  }
};

const parseBody = (event) => {
  try {
    const raw = event?.isBase64Encoded ? Buffer.from(event.body || '', 'base64').toString('utf8') : event?.body;
    const body = typeof raw === 'string' && raw ? JSON.parse(raw) : raw;
    return body && typeof body === 'object' && !Array.isArray(body) ? body : {};
  } catch {
    return null;
  }
};

export const createHandler = (
  client = dynamo,
  activitiesTable = process.env.ACTIVITIES_TABLE,
  applicationsTable = process.env.APPLICATIONS_TABLE,
  gateway = null,
  now = () => Date.now(),
  settingsTable = process.env.ADMIN_SETTINGS_TABLE
) => {
  const loadConfig = () => loadGatewayConfig(client, settingsTable);
  const callGateway = gateway || createGateway(loadConfig);

  // 드라이브 폴더를 다시 읽어 올린 수를 활동에 적는다
  const recount = async (activity) => {
    if (!activity.driveFolderId) return { files: [], counts: countMedia([]) };
    const listed = await callGateway('listFiles', { folderId: activity.driveFolderId });
    const files = Array.isArray(listed.files) ? listed.files : [];
    const counts = countMedia(files);
    await client.send(new UpdateCommand({
      TableName: activitiesTable, Key: { activityId: activity.activityId },
      // 올린 것이 있으면 처음 올린 때를 한 번만 적는다(다시 세어도 바뀌지 않는다)
      UpdateExpression: `SET mediaCount = :n, mediaPhotoCount = :p, mediaVideoCount = :v, mediaUpdatedAt = :t${counts.total > 0 ? ', mediaFirstAt = if_not_exists(mediaFirstAt, :t)' : ''}`,
      ConditionExpression: 'attribute_exists(activityId)',
      ExpressionAttributeValues: { ':n': counts.total, ':p': counts.photos, ':v': counts.videos, ':t': new Date(now()).toISOString() }
    }));
    return { files, counts };
  };

  const publicFile = (file, who) => ({
    fileId: file.id,
    name: file.name,
    mimeType: file.mimeType,
    size: Number(file.size) || 0,
    createdAt: file.createdTime,
    thumbnail: file.thumbnailLink || null,
    mine: who.admin || (Boolean(file.uploader) && file.uploader === who.memberId)
  });

  return async (event) => {
    if (!activitiesTable || !applicationsTable) {
      console.error('ACTIVITIES_TABLE or APPLICATIONS_TABLE environment variable is missing');
      return jsonResponse(500, { message: '서버 설정 오류가 발생했습니다.' });
    }
    const path = String(event?.resource || event?.path || '');
    const method = event?.httpMethod;
    const auth = event?.requestContext?.authorizer || {};
    const admin = path.startsWith('/admin/');
    const who = admin
      ? { admin: true, memberId: null, name: '임원진' }
      : { admin: false, memberId: auth.memberId, name: auth.memberName };
    if (!admin && (!who.memberId || !who.name)) return jsonResponse(401, { message: '로그인이 필요해요.' });

    const body = parseBody(event);
    if (body === null) return jsonResponse(400, { message: '요청 본문은 올바른 JSON 형식이어야 합니다.' });

    // ---------- 임원진: 올리기 창구 설정 ----------
    if (admin && path.endsWith('/admin/media/settings')) {
      if (!settingsTable) return jsonResponse(500, { message: '서버 설정 오류가 발생했습니다.' });
      try {
        const current = await loadConfig();
        const season = current?.season || await loadSeason(client, settingsTable);
        if (method === 'GET') return jsonResponse(200, { url: current?.url || '', hasSecret: Boolean(current?.secret), updatedAt: current?.updatedAt || null, season });
        const url = String(body.url || '').trim();
        const secret = String(body.secret || '').trim() || current?.secret || '';
        if (!GATEWAY_URL.test(url)) return jsonResponse(400, { message: '웹 앱 URL은 https://script.google.com/macros/s/…/exec 꼴이어야 해요.' });
        if (secret.length < 24 || secret.length > 200) return jsonResponse(400, { message: '비밀값을 넣어 주세요(24자 이상).' });
        const updatedAt = new Date(now()).toISOString();
        await client.send(new PutCommand({ TableName: settingsTable, Item: { pk: SETTINGS_PK, url, secret, updatedAt, updatedBy: auth.adminName || 'admin' } }));
        return jsonResponse(200, { message: '저장했어요.', url, hasSecret: true, updatedAt, season });
      } catch (error) {
        console.error('Failed to handle media settings', { name: error?.name, message: error?.message });
        return jsonResponse(500, { message: '설정 처리 중 오류가 발생했습니다.' });
      }
    }

    const activityId = String(event?.pathParameters?.activityId || '').trim();
    if (!activityId) return jsonResponse(400, { message: '활동을 찾지 못했어요.' });

    try {
      const found = await client.send(new GetCommand({ TableName: activitiesTable, Key: { activityId } }));
      const activity = found.Item;
      if (!activity) return jsonResponse(404, { message: '활동을 찾지 못했어요.' });

      // ---------- 임원진: 폴더 잇기 · 사진 없이 내리기 · 다시 세기 ----------
      if (admin && method === 'PUT' && path.endsWith('/media')) {
        if (body.action === 'waive') {
          const waived = body.waived === true;
          await client.send(new UpdateCommand({
            TableName: activitiesTable, Key: { activityId },
            UpdateExpression: 'SET mediaWaived = :w, mediaUpdatedAt = :t',
            ConditionExpression: 'attribute_exists(activityId)',
            ExpressionAttributeValues: { ':w': waived, ':t': new Date(now()).toISOString() }
          }));
          return jsonResponse(200, { message: waived ? '기자단 목록에서 내렸어요.' : '기자단 목록에 다시 올렸어요.', media: { ...mediaSummary(activity), mediaWaived: waived } });
        }
        if (body.action === 'link') {
          if (!String(body.folderUrl || '').trim()) {
            await client.send(new UpdateCommand({
              TableName: activitiesTable, Key: { activityId },
              UpdateExpression: 'SET mediaCount = :z, mediaPhotoCount = :z, mediaVideoCount = :z, mediaUpdatedAt = :t REMOVE driveFolderId',
              ConditionExpression: 'attribute_exists(activityId)',
              ExpressionAttributeValues: { ':z': 0, ':t': new Date(now()).toISOString() }
            }));
            return jsonResponse(200, { message: '폴더 연결을 풀었어요.', media: { mediaCount: 0, mediaWaived: activity.mediaWaived === true, driveFolderId: null } });
          }
          const folderId = folderIdFrom(body.folderUrl);
          if (!folderId) return jsonResponse(400, { message: '드라이브 폴더 주소를 확인해 주세요.' });
          const checked = await callGateway('checkFolder', { folderId });
          await client.send(new UpdateCommand({
            TableName: activitiesTable, Key: { activityId },
            UpdateExpression: 'SET driveFolderId = :f',
            ConditionExpression: 'attribute_exists(activityId)',
            ExpressionAttributeValues: { ':f': folderId }
          }));
          const { counts } = await recount({ ...activity, driveFolderId: folderId });
          return jsonResponse(200, { message: `'${checked.name}' 폴더와 이었어요.`, media: { mediaCount: counts.total, photos: counts.photos, videos: counts.videos, mediaWaived: activity.mediaWaived === true, driveFolderId: folderId, folderUrl: checked.folderUrl } });
        }
        if (body.action === 'recount') {
          const { counts } = await recount(activity);
          return jsonResponse(200, { message: '다시 세었어요.', media: { mediaCount: counts.total, photos: counts.photos, videos: counts.videos, mediaWaived: activity.mediaWaived === true, driveFolderId: activity.driveFolderId || null } });
        }
        return jsonResponse(400, { message: '알 수 없는 요청이에요.' });
      }

      // ---------- 여기부터는 올리기 · 보기 · 지우기(로그인한 부원 · 임원진) ----------
      // 거절은 409로 답한다 — 화면(web/src/main.js)이 401 · 403을 '로그인이 끝났다'로 받아 로그아웃시키기 때문
      if (activity.activityStatus === 'CANCELLED') return jsonResponse(409, { message: '취소된 활동이에요.' });
      if (!mediaOpen(activity, now())) return jsonResponse(409, { message: '사진은 활동이 시작한 뒤부터 올릴 수 있어요.' });

      if (method === 'POST' && path.endsWith('/media/start')) {
        const checked = checkFiles(body.files);
        if (checked.error) return jsonResponse(400, { message: checked.error });
        const origin = String(event?.headers?.origin || event?.headers?.Origin || '');
        const started = await callGateway('startUploads', {
          origin,
          type: activity.type,
          date: activity.activityDate,
          title: activity.name,
          ...(activity.driveFolderId ? { folderId: activity.driveFolderId } : {}),
          uploader: who.name,
          uploaderId: who.memberId || 'admin',
          files: checked.files
        });
        if (!activity.driveFolderId && started.folderId) {
          await client.send(new UpdateCommand({
            TableName: activitiesTable, Key: { activityId },
            UpdateExpression: 'SET driveFolderId = if_not_exists(driveFolderId, :f)',
            ConditionExpression: 'attribute_exists(activityId)',
            ExpressionAttributeValues: { ':f': started.folderId }
          }));
        }
        console.log(JSON.stringify({ event: 'media_upload_started', activityId, by: who.memberId || 'admin', files: checked.files.length }));
        return jsonResponse(200, {
          uploads: (started.uploads || []).map((u) => ({ name: u.name, ...(u.uploadUrl ? { uploadUrl: u.uploadUrl } : { error: u.error || '올리기 주소를 받지 못했어요.' }) }))
        });
      }

      if ((method === 'POST' && path.endsWith('/media/done')) || (method === 'GET' && path.endsWith('/media'))) {
        const { files, counts } = await recount(activity);
        return jsonResponse(200, {
          media: { mediaCount: counts.total, photos: counts.photos, videos: counts.videos, ...(admin ? { driveFolderId: activity.driveFolderId || null } : {}) },
          files: files.map((f) => publicFile(f, who))
        });
      }

      if (method === 'DELETE' && path.endsWith('/media/{fileId}')) {
        const fileId = String(event?.pathParameters?.fileId || '').trim();
        if (!fileId || !activity.driveFolderId) return jsonResponse(404, { message: '파일을 찾지 못했어요.' });
        await callGateway('trashFile', { folderId: activity.driveFolderId, fileId, ...(admin ? { admin: true } : { uploaderId: who.memberId }) });
        const { counts } = await recount(activity);
        return jsonResponse(200, { message: '지웠어요.', media: { mediaCount: counts.total, photos: counts.photos, videos: counts.videos } });
      }

      return jsonResponse(404, { message: '알 수 없는 요청이에요.' });
    } catch (error) {
      if (error instanceof GatewayError) return jsonResponse(502, { message: error.message });
      if (error?.name === 'TimeoutError' || error?.name === 'AbortError') return jsonResponse(504, { message: '드라이브가 늦게 답해요. 잠시 뒤 다시 해 주세요.' });
      console.error('Failed to handle activity media', { activityId, name: error?.name, message: error?.message });
      return jsonResponse(500, { message: '사진 올리기 처리 중 오류가 발생했습니다.' });
    }
  };
};

export const lambdaHandler = createHandler();
