/**
 * 신청 사이트 → 활동 아카이브 올리기 창구 (FN-S11 · S12, ADR-27~29)
 *
 * 신청 사이트 서버(hello-world/media.mjs)만 부른다. 드라이브를 읽고 쓰는 일은 모두 여기서, 공용 계정 이름으로 한다.
 *  - startUploads: 활동 폴더를 찾거나 만들고, 파일마다 드라이브 "이어 올리기 주소"를 만들어 준다.
 *                  파일 내용은 이 스크립트를 지나가지 않는다 — 브라우저가 그 주소로 구글에 바로 보낸다.
 *  - ensureFolder: 활동을 등록할 때 활동 폴더를 미리 만든다(이미 있으면 그 폴더).
 *  - ensureSeason: 기수 리셋 때 새 기수 폴더('13기')와 그 안의 부서 폴더를 만든다.
 *  - listFiles:    활동 폴더 안 파일 목록(올린 수 세기 · 미리 보기)
 *  - trashFile:    파일 하나를 휴지통으로(올린 본인 것 또는 임원진)
 *  - checkFolder:  임원진이 붙여 넣은 폴더가 '아카이브 → N기 → 부서' 바로 아래인지 확인
 * 폴더 자리: 하이하이 활동 아카이브 / N기 / 부서(봉사부 · 문화부 · 공통) / 'YYYY-MM-DD 활동명'. 지금 기수는 사이트가 요청마다 알려 준다(season).
 * 올린 파일은 이 스크립트를 배포한 계정(공용 계정)의 용량에 쌓인다.
 *
 * 설치(공용 계정으로 로그인한 상태에서):
 *  1. script.google.com → 새 프로젝트 → 이 파일 내용을 붙여 넣는다.
 *  2. 함수 archiveSetup 을 [실행] → 권한 허용 → 실행 기록에 나온 비밀값을 적어 둔다.
 *  3. 배포 → 새 배포 → 유형 "웹 앱" → 실행 계정 "나" · 액세스 "모든 사용자" → 웹 앱 URL 을 적어 둔다.
 *  4. 웹 앱 URL · 비밀값을 신청 사이트 임원진 화면 → 설정 → 사진 아카이브에 한 번 넣는다.
 * 코드를 고친 뒤에는: 배포 → 배포 관리 → 수정(연필) → 버전 "새 버전" → 배포 (URL · 비밀값이 그대로다).
 * 비밀값이 맞지 않는 요청은 아무것도 하지 않는다. 쓰기는 아카이브의 기수 → 부서 폴더 바로 아래의 활동 폴더 안으로만 한다.
 */

// 아카이브 맨 위 폴더(하이하이 활동 아카이브). 그 아래에 기수 폴더('12기' · '13기' …), 그 안에 부서 폴더가 있다.
// 2026-11-25: 부서 폴더 ID를 고정해 쓰던 것을 '아카이브 → N기 → 부서'를 이름으로 찾도록 바꿨다(기수가 바뀌면 새 폴더로 가게).
const ARCHIVE_ROOT = '1c1NRBlMyVPDaM4K9H87Zm_pQbEgKjpZu';
// 활동 종류 → 부서 폴더 이름 (2026-11-24 결정: 봉사 → 봉사부, 버킷 → 문화부, 행사 → 공통)
const ARCHIVE_DEPT = { VOLUNTEER: '봉사부', BUCKET: '문화부', EVENT: '공통' };
// 새 기수 폴더를 만들 때 그 안에 함께 만드는 부서 폴더
const ARCHIVE_SEASON_DEPTS = ['홍보부', '봉사부', '문화부', '공통'];
// 사이트가 기수를 알려 주지 않을 때 쓰는 기수
const ARCHIVE_DEFAULT_SEASON = 12;
// 올리기를 허락하는 사이트 주소(브라우저의 Origin). localhost 는 시험용.
const ARCHIVE_ORIGINS = [
  'https://d3p76ppeizu0pc.cloudfront.net',
  'https://d1uxffzku5enxk.cloudfront.net',
  'http://localhost:8787',
];
// 아래 한도는 hello-world/media.mjs 와 같은 값이어야 한다
const ARCHIVE_IMAGE = ['image/jpeg', 'image/png', 'image/heic', 'image/heif', 'image/webp'];
const ARCHIVE_VIDEO = ['video/mp4', 'video/quicktime'];
const ARCHIVE_MAX_IMAGE = 20 * 1024 * 1024;
const ARCHIVE_MAX_VIDEO = 300 * 1024 * 1024;
const ARCHIVE_MAX_FILES = 50;
const ARCHIVE_API = 'https://www.googleapis.com/drive/v3/files';

/** 처음 한 번 실행: 비밀값을 만들고 드라이브 권한을 받는다. 다시 실행해도 비밀값은 바뀌지 않는다. */
function archiveSetup() {
  const props = PropertiesService.getScriptProperties();
  let secret = props.getProperty('ARCHIVE_UPLOAD_SECRET');
  if (!secret) {
    secret = Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, '');
    props.setProperty('ARCHIVE_UPLOAD_SECRET', secret);
  }
  const root = DriveApp.getFolderById(ARCHIVE_ROOT);
  console.log('아카이브 폴더: ' + root.getName());
  const seasons = root.getFolders();
  while (seasons.hasNext()) console.log(' └ ' + seasons.next().getName());
  console.log('실행 계정: ' + Session.getEffectiveUser().getEmail());
  console.log('비밀값: ' + secret);
}

function doGet() {
  return archiveReply_({ ok: true, message: '활동 아카이브 올리기 창구가 켜져 있어요.' });
}

function doPost(e) {
  let req;
  try {
    req = JSON.parse((e && e.postData && e.postData.contents) || '{}');
  } catch (err) {
    return archiveReply_({ ok: false, code: 'BAD_REQUEST', message: '요청을 읽지 못했어요.' });
  }
  const secret = PropertiesService.getScriptProperties().getProperty('ARCHIVE_UPLOAD_SECRET');
  if (!secret || secret.length < 24 || req.secret !== secret) {
    return archiveReply_({ ok: false, code: 'UNAUTHORIZED', message: '비밀값이 맞지 않아요.' });
  }
  try {
    switch (req.action) {
      case 'startUploads': return archiveReply_(archiveStartUploads_(req));
      case 'ensureFolder': return archiveReply_(archiveEnsureFolder_(req));
      case 'ensureSeason': return archiveReply_(archiveEnsureSeason_(req));
      case 'listFiles': return archiveReply_(archiveListFiles_(req));
      case 'trashFile': return archiveReply_(archiveTrashFile_(req));
      case 'checkFolder': return archiveReply_(archiveCheckFolder_(req));
      default: return archiveReply_({ ok: false, code: 'BAD_REQUEST', message: '알 수 없는 요청이에요.' });
    }
  } catch (err) {
    console.error('[ArchiveUpload] ' + req.action + ' 실패: ' + (err && err.stack ? err.stack : err));
    return archiveReply_({ ok: false, code: 'UPSTREAM', message: '드라이브 작업에 실패했어요: ' + (err && err.message ? err.message : err) });
  }
}

/**
 * 요청: { origin, season?, type, date, title, folderId?, uploader, uploaderId, files: [{ name, mimeType, size }] }
 * 응답: { ok, folderId, folderUrl, uploads: [{ name, uploadUrl } | { name, error }] }
 */
function archiveStartUploads_(req) {
  const origin = String(req.origin || '');
  if (ARCHIVE_ORIGINS.indexOf(origin) < 0) return { ok: false, code: 'BAD_REQUEST', message: '허락하지 않은 사이트 주소예요: ' + origin };
  const files = Array.isArray(req.files) ? req.files : [];
  if (!files.length || files.length > ARCHIVE_MAX_FILES) return { ok: false, code: 'BAD_REQUEST', message: '파일은 한 번에 1~' + ARCHIVE_MAX_FILES + '개예요.' };

  const folder = req.folderId ? archiveActivityFolder_(req.folderId) : archiveFindOrCreateFolder_(req);
  if (!folder) return { ok: false, code: 'BAD_REQUEST', message: '활동 폴더를 확인해 주세요(종류 · 날짜 · 이름 또는 폴더 위치).' };

  const token = ScriptApp.getOAuthToken();
  const uploader = archiveSafe_(req.uploader).slice(0, 20);
  const uploaderId = String(req.uploaderId || '').slice(0, 80);
  // 파일마다 검사하고, 통과한 것의 올리기 주소를 한꺼번에 받는다(하나씩 받으면 파일 수만큼 기다린다)
  const uploads = files.map(function (f) {
    const mime = String(f.mimeType || '');
    const size = Number(f.size);
    const isImage = ARCHIVE_IMAGE.indexOf(mime) >= 0;
    const isVideo = ARCHIVE_VIDEO.indexOf(mime) >= 0;
    if (!isImage && !isVideo) return { name: f.name, error: '사진(JPG · PNG · HEIC · WEBP) · 영상(MP4 · MOV)만 올릴 수 있어요.' };
    if (!(size > 0) || size > (isImage ? ARCHIVE_MAX_IMAGE : ARCHIVE_MAX_VIDEO)) return { name: f.name, error: isImage ? '사진은 20MB까지예요.' : '영상은 300MB까지예요.' };
    return {
      name: f.name,
      request: {
        url: 'https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable',
        method: 'post',
        contentType: 'application/json; charset=UTF-8',
        headers: {
          Authorization: 'Bearer ' + token,
          Origin: origin, // 브라우저가 이 주소로 보낼 수 있게(CORS)
          'X-Upload-Content-Type': mime,
          'X-Upload-Content-Length': String(size),
        },
        payload: JSON.stringify({
          name: archiveFileName_(f.name, uploader),
          parents: [folder.getId()],
          appProperties: uploaderId ? { uploader: uploaderId } : {}, // 누가 올렸는지(본인 것만 지우게)
        }),
        muteHttpExceptions: true,
      },
    };
  });
  const pending = uploads.filter(function (u) { return u.request; });
  const responses = pending.length ? UrlFetchApp.fetchAll(pending.map(function (u) { return u.request; })) : [];
  pending.forEach(function (u, i) {
    const headers = responses[i].getHeaders();
    const uploadUrl = headers.Location || headers.location;
    delete u.request; // 로그인 토큰이 응답에 섞여 나가지 않게
    if (responses[i].getResponseCode() !== 200 || !uploadUrl) u.error = '올리기 주소를 만들지 못했어요(' + responses[i].getResponseCode() + ').';
    else u.uploadUrl = uploadUrl;
  });
  return { ok: true, folderId: folder.getId(), folderUrl: folder.getUrl(), uploads: uploads };
}

/** 요청: { season?, type, date, title } → 응답: { ok, folderId, folderUrl } — 그 기수의, 종류에 맞는 부서 폴더 아래에 `YYYY-MM-DD 활동명` */
function archiveEnsureFolder_(req) {
  const folder = archiveFindOrCreateFolder_(req);
  if (!folder) return { ok: false, code: 'BAD_REQUEST', message: '활동 종류 · 날짜 · 이름을 확인해 주세요.' };
  return { ok: true, folderId: folder.getId(), folderUrl: folder.getUrl() };
}

/** 요청: { folderId } → 응답: { ok, files: [{ id, name, mimeType, size, createdTime, thumbnailLink, uploader }] } */
function archiveListFiles_(req) {
  const folder = archiveActivityFolder_(req.folderId);
  if (!folder) return { ok: false, code: 'BAD_REQUEST', message: '활동 폴더가 아카이브의 기수 → 부서 폴더 아래에 없어요.' };
  const files = [];
  let pageToken = '';
  do {
    const url = ARCHIVE_API + '?pageSize=200&orderBy=createdTime'
      + '&q=' + encodeURIComponent("'" + folder.getId() + "' in parents and trashed = false")
      + '&fields=' + encodeURIComponent('nextPageToken,files(id,name,mimeType,size,createdTime,thumbnailLink,appProperties)')
      + (pageToken ? '&pageToken=' + encodeURIComponent(pageToken) : '');
    const data = archiveDrive_('get', url);
    (data.files || []).forEach(function (f) {
      if (f.mimeType.indexOf('image/') !== 0 && f.mimeType.indexOf('video/') !== 0) return;
      files.push({
        id: f.id, name: f.name, mimeType: f.mimeType, size: f.size, createdTime: f.createdTime,
        thumbnailLink: f.thumbnailLink || null,
        uploader: (f.appProperties && f.appProperties.uploader) || null,
      });
    });
    pageToken = data.nextPageToken || '';
  } while (pageToken && files.length < 2000);
  return { ok: true, folderId: folder.getId(), folderUrl: folder.getUrl(), files: files };
}

/** 요청: { folderId, fileId, uploaderId? | admin: true } — 그 폴더 안 파일이고, 본인이 올린 것(또는 임원진)일 때만 휴지통으로 */
function archiveTrashFile_(req) {
  const folder = archiveActivityFolder_(req.folderId);
  if (!folder) return { ok: false, code: 'BAD_REQUEST', message: '활동 폴더를 확인해 주세요.' };
  const fileId = String(req.fileId || '');
  if (!/^[A-Za-z0-9_-]{10,}$/.test(fileId)) return { ok: false, code: 'BAD_REQUEST', message: '파일을 찾지 못했어요.' };
  const file = archiveDrive_('get', ARCHIVE_API + '/' + fileId + '?fields=' + encodeURIComponent('id,parents,appProperties'));
  if ((file.parents || []).indexOf(folder.getId()) < 0) return { ok: false, code: 'BAD_REQUEST', message: '이 활동 폴더의 파일이 아니에요.' };
  const owner = (file.appProperties && file.appProperties.uploader) || '';
  if (req.admin !== true && (!req.uploaderId || owner !== String(req.uploaderId))) {
    return { ok: false, code: 'FORBIDDEN', message: '본인이 올린 파일만 지울 수 있어요.' };
  }
  archiveDrive_('patch', ARCHIVE_API + '/' + fileId, { trashed: true });
  return { ok: true, fileId: fileId };
}

/** 요청: { folderId } → 응답: { ok, folderId, name, folderUrl } (아카이브 부서 폴더 바로 아래일 때만) */
function archiveCheckFolder_(req) {
  const folder = archiveActivityFolder_(req.folderId);
  if (!folder) return { ok: false, code: 'BAD_REQUEST', message: '아카이브의 기수 → 부서 폴더 바로 아래에 있는 활동 폴더만 이을 수 있어요.' };
  return { ok: true, folderId: folder.getId(), name: folder.getName(), folderUrl: folder.getUrl() };
}

/**
 * 요청: { season } → 응답: { ok, season, folderId, folderUrl }
 * 'N기' 폴더와 그 안의 부서 폴더(홍보부 · 봉사부 · 문화부 · 공통)를 만든다. 이미 있으면 그대로 둔다.
 */
function archiveEnsureSeason_(req) {
  const n = Number(req.season);
  if (!Number.isInteger(n) || n < 1 || n > 999) return { ok: false, code: 'BAD_REQUEST', message: '기수를 확인해 주세요.' };
  const folder = archiveLocked_(function () {
    const season = archiveChild_(DriveApp.getFolderById(ARCHIVE_ROOT), n + '기');
    ARCHIVE_SEASON_DEPTS.forEach(function (name) { archiveChild_(season, name); });
    return season;
  });
  return { ok: true, season: n, folderId: folder.getId(), folderUrl: folder.getUrl() };
}

/**
 * 편집기에서 직접 [실행]해 보는 확인용: 다음 기수('13기') 폴더와 부서 폴더 4개를 만든다(이미 있으면 그대로).
 * 사이트의 기수 리셋이 하는 일과 같다. 실행 기록에 폴더 주소가 나온다. 사이트의 기수 숫자는 바꾸지 않는다.
 */
function archiveMakeNextSeason() {
  const made = archiveEnsureSeason_({ season: ARCHIVE_DEFAULT_SEASON + 1 });
  console.log((ARCHIVE_DEFAULT_SEASON + 1) + '기 폴더: ' + JSON.stringify(made));
}

/** 기수 번호(1~999)면 그 숫자, 아니면 기본 기수 */
function archiveSeason_(value) {
  const n = Number(value);
  return Number.isInteger(n) && n >= 1 && n <= 999 ? n : ARCHIVE_DEFAULT_SEASON;
}

/** parent 바로 아래에서 이름이 name 인 폴더를 찾고, 없으면 만든다(부르는 쪽이 잠금을 잡고 있어야 한다) */
function archiveChild_(parent, name) {
  const found = parent.getFoldersByName(name);
  return found.hasNext() ? found.next() : parent.createFolder(name);
}

/** 잠금을 잡고 fn 을 실행한다 — 두 사람이 동시에 올려도 폴더가 두 개 생기지 않게 */
function archiveLocked_(fn) {
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    return fn();
  } finally {
    lock.releaseLock();
  }
}

/** 폴더 ID가 '아카이브 → N기 → 부서' 바로 아래의 폴더면 그 폴더, 아니면 null */
function archiveActivityFolder_(folderId) {
  const id = String(folderId || '');
  if (!/^[A-Za-z0-9_-]{10,}$/.test(id)) return null;
  let folder;
  try { folder = DriveApp.getFolderById(id); } catch (err) { return null; }
  const depts = folder.getParents();
  while (depts.hasNext()) {
    const seasons = depts.next().getParents();
    while (seasons.hasNext()) {
      const season = seasons.next();
      if (!/^\d+기$/.test(season.getName())) continue;
      const roots = season.getParents();
      while (roots.hasNext()) if (roots.next().getId() === ARCHIVE_ROOT) return folder;
    }
  }
  return null;
}

/** 'YYYY-MM-DD 활동명' 폴더를 그 기수의, 종류에 맞는 부서 폴더에서 찾거나 만든다 */
function archiveFindOrCreateFolder_(req) {
  const dept = ARCHIVE_DEPT[String(req.type || '')];
  const date = String(req.date || '');
  const title = archiveSafe_(req.title).slice(0, 60);
  if (!dept || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !title) return null;
  const season = archiveSeason_(req.season);
  return archiveLocked_(function () {
    const seasonFolder = archiveChild_(DriveApp.getFolderById(ARCHIVE_ROOT), season + '기');
    return archiveChild_(archiveChild_(seasonFolder, dept), date + ' ' + title);
  });
}

function archiveDrive_(method, url, body) {
  const options = { method: method, headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() }, muteHttpExceptions: true };
  if (body) { options.contentType = 'application/json; charset=UTF-8'; options.payload = JSON.stringify(body); }
  const res = UrlFetchApp.fetch(url, options);
  if (res.getResponseCode() >= 300) throw new Error('드라이브 응답 ' + res.getResponseCode());
  return JSON.parse(res.getContentText() || '{}');
}

/** `원래이름 - 올린사람.확장자` (지금 아카이브의 구글폼 파일 이름과 같은 꼴) */
function archiveFileName_(original, uploader) {
  const safe = archiveSafe_(original) || 'file';
  const dot = safe.lastIndexOf('.');
  const base = (dot > 0 ? safe.slice(0, dot) : safe).slice(0, 80);
  const ext = dot > 0 ? safe.slice(dot).slice(0, 10) : '';
  return base + (uploader ? ' - ' + uploader : '') + ext;
}

function archiveSafe_(value) {
  return String(value || '').replace(/[\/\\:*?"<>|\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim();
}

function archiveReply_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
