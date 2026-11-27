import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { checkFiles, countMedia, createGateway, createHandler, ensureActivityFolder, folderIdFrom, mediaOpen, MAX_FILES } from '../../media.mjs';

const KST = (iso) => Date.parse(`${iso}+09:00`);
const activity = { activityId: 'ACT-1', name: '할로윈 버킷', type: 'BUCKET', activityDate: '2026-10-31', activityStatus: 'ACTIVE' };

// 활동 1개 · 신청 기록을 가진 가짜 DynamoDB
const fakeClient = ({ item = activity, reporter = true } = {}) => {
  const updates = [];
  return {
    updates,
    send: async (command) => {
      const name = command.constructor.name;
      if (name === 'GetCommand') return { Item: item };
      if (name === 'QueryCommand') {
        assert.equal(command.input.ExpressionAttributeValues[':r'], 'REPORTER');
        assert.equal(command.input.ExpressionAttributeValues[':c'], 'CONFIRMED');
        return { Items: reporter ? [{ applicationId: 'APP-1' }] : [] };
      }
      if (name === 'UpdateCommand') { updates.push(command.input); return {}; }
      throw new Error(`unexpected ${name}`);
    }
  };
};

const fakeGateway = (replies = {}) => {
  const calls = [];
  const gateway = async (action, payload) => { calls.push({ action, payload }); return { ok: true, ...(replies[action] || {}) }; };
  gateway.calls = calls;
  return gateway;
};

const memberEvent = (method, resource, { body, fileId, origin = 'https://d3p76ppeizu0pc.cloudfront.net' } = {}) => ({
  httpMethod: method,
  resource,
  headers: { origin },
  pathParameters: { activityId: 'ACT-1', ...(fileId ? { fileId } : {}) },
  body: body ? JSON.stringify(body) : null,
  requestContext: { authorizer: { memberId: 'M-1', memberName: '김기자', memberSecret: 'm:x' } }
});
const adminEvent = (method, resource, body) => ({
  httpMethod: method, resource, headers: {}, pathParameters: { activityId: 'ACT-1' },
  body: body ? JSON.stringify(body) : null, requestContext: { authorizer: { adminName: '운영' } }
});

const START = '/activities/{activityId}/media/start';
const photo = { name: 'IMG_1.jpg', mimeType: 'image/jpeg', size: 3_000_000 };

describe('사진 올리기 규칙', () => {
  it('활동 날짜 · 시작 시각(한국 시간)부터 열린다 — 신청 시작 시각과 무관', () => {
    const timed = { ...activity, startTime: '14:00' };
    assert.equal(mediaOpen(timed, KST('2026-10-31T13:59:59')), false);
    assert.equal(mediaOpen(timed, KST('2026-10-31T14:00:00')), true);
    assert.equal(mediaOpen({ ...timed, memberOpenAt: '2026-12-01T00:00:00+09:00' }, KST('2026-11-05T12:00:00')), true);
  });

  it('시작 시각이 없으면 그날 0시부터, 날짜가 없으면 열리지 않는다', () => {
    assert.equal(mediaOpen(activity, KST('2026-10-30T23:59:59')), false);
    assert.equal(mediaOpen(activity, KST('2026-10-31T00:00:00')), true);
    assert.equal(mediaOpen({ ...activity, activityDate: '' }, KST('2026-11-05T12:00:00')), false);
    assert.equal(mediaOpen(null, KST('2026-11-05T12:00:00')), false);
  });

  it('활동 폴더 미리 만들기: 창구가 준 폴더를 활동에 잇고, 실패하면 조용히 null', async () => {
    const client = fakeClient();
    const gateway = fakeGateway({ ensureFolder: { folderId: 'FOLDER_ID_12345' } });
    assert.equal(await ensureActivityFolder(client, 'activities', activity, gateway), 'FOLDER_ID_12345');
    assert.deepEqual(gateway.calls[0], { action: 'ensureFolder', payload: { type: 'BUCKET', date: '2026-10-31', title: '할로윈 버킷' } });
    assert.equal(client.updates[0].ExpressionAttributeValues[':f'], 'FOLDER_ID_12345');
    assert.match(client.updates[0].UpdateExpression, /if_not_exists\(driveFolderId/);

    const failing = fakeClient();
    assert.equal(await ensureActivityFolder(failing, 'activities', activity, async () => { throw new Error('창구 꺼짐'); }), null);
    assert.equal(failing.updates.length, 0);
  });

  it('파일 검사: 종류 · 크기 · 개수', () => {
    assert.deepEqual(checkFiles([photo]).files, [photo]);
    assert.ok(checkFiles([{ name: 'a.mp4', mimeType: 'video/mp4', size: 300 * 1024 * 1024 }]).files);
    assert.match(checkFiles([{ name: 'a.mp4', mimeType: 'video/mp4', size: 300 * 1024 * 1024 + 1 }]).error, /300MB/);
    assert.match(checkFiles([{ ...photo, size: 20 * 1024 * 1024 + 1 }]).error, /20MB/);
    assert.match(checkFiles([{ name: 'a.gif', mimeType: 'image/gif', size: 10 }]).error, /사진/);
    assert.ok(checkFiles([]).error);
    assert.ok(checkFiles(Array.from({ length: MAX_FILES + 1 }, () => photo)).error);
    assert.ok(checkFiles('nope').error);
  });

  it('폴더 주소에서 ID를 꺼낸다', () => {
    assert.equal(folderIdFrom('https://drive.google.com/drive/folders/1TestFolderId00000000000000000000?usp=drive_link'), '1TestFolderId00000000000000000000');
    assert.equal(folderIdFrom('1TestFolderId00000000000000000000'), '1TestFolderId00000000000000000000');
    assert.equal(folderIdFrom('https://example.com/x'), null);
  });

  it('사진 · 영상 수를 센다', () => {
    assert.deepEqual(countMedia([{ mimeType: 'image/jpeg' }, { mimeType: 'video/mp4' }, { mimeType: 'application/pdf' }]), { photos: 1, videos: 1, total: 2 });
  });
});

describe('POST /activities/{activityId}/media/start', () => {
  const handlerAt = (client, gateway, iso = '2026-10-31T09:00:00') => createHandler(client, 'activities', 'applications', gateway, () => KST(iso));

  it('확정된 기자단에게 올리기 주소를 주고, 처음이면 폴더를 활동에 적는다', async () => {
    const client = fakeClient();
    const gateway = fakeGateway({ startUploads: { folderId: 'FOLDER-123456', uploads: [{ name: 'IMG_1.jpg', uploadUrl: 'https://upload.example/1' }] } });
    const result = await handlerAt(client, gateway)(memberEvent('POST', START, { body: { files: [photo] } }));
    assert.equal(result.statusCode, 200);
    assert.deepEqual(JSON.parse(result.body).uploads, [{ name: 'IMG_1.jpg', uploadUrl: 'https://upload.example/1' }]);
    const sent = gateway.calls[0].payload;
    assert.equal(sent.type, 'BUCKET');
    assert.equal(sent.date, '2026-10-31');
    assert.equal(sent.title, '할로윈 버킷');
    assert.equal(sent.uploader, '김기자');
    assert.equal(sent.uploaderId, 'M-1');
    assert.equal(sent.origin, 'https://d3p76ppeizu0pc.cloudfront.net');
    assert.equal(sent.folderId, undefined);
    assert.match(client.updates[0].UpdateExpression, /driveFolderId = if_not_exists/);
    assert.equal(client.updates[0].ExpressionAttributeValues[':f'], 'FOLDER-123456');
  });

  it('이미 이어 둔 폴더가 있으면 그 폴더로 올린다', async () => {
    const client = fakeClient({ item: { ...activity, driveFolderId: 'LINKED-FOLDER-1' } });
    const gateway = fakeGateway({ startUploads: { folderId: 'LINKED-FOLDER-1', uploads: [] } });
    await handlerAt(client, gateway)(memberEvent('POST', START, { body: { files: [photo] } }));
    assert.equal(gateway.calls[0].payload.folderId, 'LINKED-FOLDER-1');
    assert.equal(client.updates.length, 0);
  });

  it('활동 날 전에는 막는다', async () => {
    const gateway = fakeGateway();
    const result = await handlerAt(fakeClient(), gateway, '2026-10-30T22:00:00')(memberEvent('POST', START, { body: { files: [photo] } }));
    assert.equal(result.statusCode, 409);
    assert.match(JSON.parse(result.body).message, /시작한 뒤부터/);
    assert.equal(gateway.calls.length, 0);
  });

  it('그 활동의 기자단이 아니어도 로그인한 부원이면 올릴 수 있다(신청 기록을 보지 않는다)', async () => {
    const gateway = fakeGateway({ startUploads: { folderId: 'FOLDER_ID_12345', uploads: [{ name: 'IMG_1.jpg', uploadUrl: 'https://upload.example/1' }] } });
    const result = await handlerAt(fakeClient({ reporter: false }), gateway)(memberEvent('POST', START, { body: { files: [photo] } }));
    assert.equal(result.statusCode, 200);
    assert.equal(gateway.calls[0].action, 'startUploads');
    assert.equal(gateway.calls[0].payload.uploaderId, 'M-1');
  });

  it('취소된 활동 · 잘못된 파일 · 로그인 없음은 창구를 부르지 않는다', async () => {
    const gateway = fakeGateway();
    const cancelled = await handlerAt(fakeClient({ item: { ...activity, activityStatus: 'CANCELLED' } }), gateway)(memberEvent('POST', START, { body: { files: [photo] } }));
    assert.equal(cancelled.statusCode, 409);
    const bad = await handlerAt(fakeClient(), gateway)(memberEvent('POST', START, { body: { files: [{ name: 'a.exe', mimeType: 'application/x-msdownload', size: 5 }] } }));
    assert.equal(bad.statusCode, 400);
    const anonymous = await handlerAt(fakeClient(), gateway)({ ...memberEvent('POST', START, { body: { files: [photo] } }), requestContext: {} });
    assert.equal(anonymous.statusCode, 401);
    assert.equal(gateway.calls.length, 0);
  });

  it('임원진은 기자단 신청 없이 올릴 수 있다', async () => {
    const client = fakeClient({ reporter: false });
    const gateway = fakeGateway({ startUploads: { folderId: 'FOLDER-123456', uploads: [{ name: 'IMG_1.jpg', error: '사진은 20MB까지예요.' }] } });
    const result = await handlerAt(client, gateway)(adminEvent('POST', '/admin/activities/{activityId}/media/start', { files: [photo] }));
    assert.equal(result.statusCode, 200);
    assert.equal(gateway.calls[0].payload.uploader, '임원진');
    assert.deepEqual(JSON.parse(result.body).uploads, [{ name: 'IMG_1.jpg', error: '사진은 20MB까지예요.' }]);
  });
});

describe('올린 뒤 · 목록 · 지우기', () => {
  const linked = { ...activity, driveFolderId: 'LINKED-FOLDER-1' };
  const files = [
    { id: 'F1', name: 'IMG_1 - 김기자.jpg', mimeType: 'image/jpeg', size: '100', createdTime: '2026-10-31T10:00:00Z', thumbnailLink: 'https://thumb/1', uploader: 'M-1' },
    { id: 'F2', name: 'clip - 박기자.mp4', mimeType: 'video/mp4', size: '200', createdTime: '2026-10-31T10:01:00Z', uploader: 'M-2' }
  ];
  const handler = (client, gateway) => createHandler(client, 'activities', 'applications', gateway, () => KST('2026-11-02T09:00:00'));

  it('done: 드라이브를 다시 세어 활동에 적는다(브라우저 말만 믿지 않는다)', async () => {
    const client = fakeClient({ item: linked });
    const gateway = fakeGateway({ listFiles: { files } });
    const result = await handler(client, gateway)(memberEvent('POST', '/activities/{activityId}/media/done'));
    const body = JSON.parse(result.body);
    assert.equal(result.statusCode, 200);
    assert.deepEqual(body.media, { mediaCount: 2, photos: 1, videos: 1 });
    assert.deepEqual(body.files.map((f) => [f.fileId, f.mine]), [['F1', true], ['F2', false]]);
    assert.equal(client.updates[0].ExpressionAttributeValues[':n'], 2);
  });

  it('처음 올린 때를 한 번만 적는다(올린 것이 없으면 적지 않는다)', async () => {
    const withFiles = fakeClient({ item: { ...activity, driveFolderId: 'FOLDER_ID_12345' } });
    await handler(withFiles, fakeGateway({ listFiles: { files: [{ id: 'f1', name: 'a.jpg', mimeType: 'image/jpeg' }] } }))(memberEvent('GET', '/activities/{activityId}/media'));
    assert.match(withFiles.updates[0].UpdateExpression, /mediaFirstAt = if_not_exists\(mediaFirstAt, :t\)/);
    const empty = fakeClient({ item: { ...activity, driveFolderId: 'FOLDER_ID_12345' } });
    await handler(empty, fakeGateway({ listFiles: { files: [] } }))(memberEvent('GET', '/activities/{activityId}/media'));
    assert.doesNotMatch(empty.updates[0].UpdateExpression, /mediaFirstAt/);
  });

  it('폴더가 아직 없으면 0개', async () => {
    const gateway = fakeGateway();
    const result = await handler(fakeClient(), gateway)(memberEvent('GET', '/activities/{activityId}/media'));
    assert.deepEqual(JSON.parse(result.body), { media: { mediaCount: 0, photos: 0, videos: 0 }, files: [] });
    assert.equal(gateway.calls.length, 0);
  });

  it('지우기: 부원은 자기 번호로, 임원진은 admin 으로 창구에 넘긴다', async () => {
    const gateway = fakeGateway({ listFiles: { files: [files[1]] } });
    const mine = await handler(fakeClient({ item: linked }), gateway)(memberEvent('DELETE', '/activities/{activityId}/media/{fileId}', { fileId: 'F1' }));
    assert.equal(mine.statusCode, 200);
    assert.deepEqual(gateway.calls[0], { action: 'trashFile', payload: { folderId: 'LINKED-FOLDER-1', fileId: 'F1', uploaderId: 'M-1' } });
    assert.equal(JSON.parse(mine.body).media.mediaCount, 1);

    const adminGateway = fakeGateway({ listFiles: { files: [] } });
    await handler(fakeClient({ item: linked }), adminGateway)({ ...adminEvent('DELETE', '/admin/activities/{activityId}/media/{fileId}'), pathParameters: { activityId: 'ACT-1', fileId: 'F2' } });
    assert.equal(adminGateway.calls[0].payload.admin, true);
  });

  it('창구가 거절하면 그 이유를 502로 돌려준다', async () => {
    const gateway = async () => { throw new Error('boom'); };
    const result = await handler(fakeClient({ item: linked }), gateway)(memberEvent('GET', '/activities/{activityId}/media'));
    assert.equal(result.statusCode, 500);

    const refusing = createGateway({ url: 'https://gw.example', secret: 's'.repeat(32) }, async () => ({ status: 200, json: async () => ({ ok: false, code: 'FORBIDDEN', message: '본인이 올린 파일만 지울 수 있어요.' }) }));
    const refused = await handler(fakeClient({ item: linked }), refusing)(memberEvent('DELETE', '/activities/{activityId}/media/{fileId}', { fileId: 'F2' }));
    assert.equal(refused.statusCode, 502);
    assert.match(JSON.parse(refused.body).message, /본인이 올린/);
  });

  it('창구 설정이 없으면 안내 문구로 답한다', async () => {
    const result = await handler(fakeClient({ item: linked }), createGateway(null))(memberEvent('GET', '/activities/{activityId}/media'));
    assert.equal(result.statusCode, 502);
    assert.match(JSON.parse(result.body).message, /설정/);
  });
});

describe('PUT /admin/activities/{activityId}/media', () => {
  const PATH = '/admin/activities/{activityId}/media';
  const handler = (client, gateway) => createHandler(client, 'activities', 'applications', gateway, () => KST('2026-10-01T09:00:00'));

  it('사진 없이 내리기 · 되돌리기(활동 날 전에도 된다)', async () => {
    const client = fakeClient();
    const result = await handler(client, fakeGateway())(adminEvent('PUT', PATH, { action: 'waive', waived: true }));
    assert.equal(result.statusCode, 200);
    assert.equal(JSON.parse(result.body).media.mediaWaived, true);
    assert.equal(client.updates[0].ExpressionAttributeValues[':w'], true);
  });

  it('폴더 잇기: 창구가 위치를 확인한 폴더만 적고 바로 센다', async () => {
    const client = fakeClient();
    const gateway = fakeGateway({ checkFolder: { name: '2026-10-31 할로윈 버킷', folderUrl: 'https://drive/f' }, listFiles: { files: [{ mimeType: 'image/jpeg' }] } });
    const result = await handler(client, gateway)(adminEvent('PUT', PATH, { action: 'link', folderUrl: 'https://drive.google.com/drive/folders/1TestFolderId00000000000000000000' }));
    const body = JSON.parse(result.body);
    assert.equal(result.statusCode, 200);
    assert.equal(body.media.driveFolderId, '1TestFolderId00000000000000000000');
    assert.equal(body.media.mediaCount, 1);
    assert.deepEqual(gateway.calls.map((c) => c.action), ['checkFolder', 'listFiles']);
  });

  it('폴더 주소가 이상하면 400, 비우면 연결을 푼다', async () => {
    const bad = await handler(fakeClient(), fakeGateway())(adminEvent('PUT', PATH, { action: 'link', folderUrl: 'https://example.com' }));
    assert.equal(bad.statusCode, 400);
    const client = fakeClient({ item: { ...activity, driveFolderId: 'LINKED-FOLDER-1' } });
    const cleared = await handler(client, fakeGateway())(adminEvent('PUT', PATH, { action: 'link', folderUrl: '' }));
    assert.equal(cleared.statusCode, 200);
    assert.match(client.updates[0].UpdateExpression, /REMOVE driveFolderId/);
  });

  it('부원 주소로는 임원진 기능을 쓸 수 없다', async () => {
    const result = await handler(fakeClient(), fakeGateway())(memberEvent('PUT', '/activities/{activityId}/media', { body: { action: 'waive', waived: true } }));
    assert.notEqual(result.statusCode, 200);
  });
});

describe('GET · PUT /admin/media/settings', () => {
  const PATH = '/admin/media/settings';
  const URL_OK = 'https://script.google.com/macros/s/AKfycbx_test-1/exec';
  const settingsClient = (item) => {
    const puts = [];
    return { puts, send: async (command) => {
      const name = command.constructor.name;
      if (name === 'GetCommand') { assert.equal(command.input.TableName, 'settings'); return { Item: item }; }
      if (name === 'PutCommand') { puts.push(command.input.Item); return {}; }
      throw new Error('unexpected ' + name);
    } };
  };
  const handler = (client) => createHandler(client, 'activities', 'applications', null, () => KST('2026-11-24T09:00:00'), 'settings');
  const event = (method, body) => ({ httpMethod: method, resource: PATH, headers: {}, pathParameters: null, body: body ? JSON.stringify(body) : null, requestContext: { authorizer: { adminName: '운영' } } });

  it('비밀값은 다시 내려 주지 않는다', async () => {
    const result = await handler(settingsClient({ pk: 'ARCHIVE_GATEWAY', url: URL_OK, secret: 'x'.repeat(40) }))(event('GET'));
    const body = JSON.parse(result.body);
    assert.equal(body.url, URL_OK);
    assert.equal(body.hasSecret, true);
    assert.equal(result.body.includes('x'.repeat(40)), false);
  });

  it('주소 · 비밀값을 저장하고, 비밀값을 비우면 전 값을 그대로 둔다', async () => {
    const fresh = settingsClient(undefined);
    assert.equal((await handler(fresh)(event('PUT', { url: URL_OK, secret: 'y'.repeat(32) }))).statusCode, 200);
    assert.equal(fresh.puts[0].secret, 'y'.repeat(32));
    const kept = settingsClient({ pk: 'ARCHIVE_GATEWAY', url: URL_OK, secret: 'x'.repeat(40) });
    assert.equal((await handler(kept)(event('PUT', { url: URL_OK }))).statusCode, 200);
    assert.equal(kept.puts[0].secret, 'x'.repeat(40));
  });

  it('구글 Apps Script 주소가 아니거나 비밀값이 짧으면 거절한다', async () => {
    assert.equal((await handler(settingsClient(undefined))(event('PUT', { url: 'https://evil.example/exec', secret: 'y'.repeat(32) }))).statusCode, 400);
    assert.equal((await handler(settingsClient(undefined))(event('PUT', { url: URL_OK, secret: 'short' }))).statusCode, 400);
  });

  it('부원은 설정 주소에 닿지 못한다', async () => {
    const result = await handler(settingsClient(undefined))({ ...event('GET'), resource: '/media/settings', requestContext: { authorizer: { memberId: 'M-1', memberName: '김기자' } } });
    assert.equal(result.statusCode, 400);
  });
});
