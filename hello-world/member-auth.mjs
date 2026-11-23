// 부원 로그인 (명단 = 이름 + 전화번호, 로그인 = 전화번호만) 과 임원진 명단 관리
// - POST   /admin/... 는 임원진(ClubAdminAuthorizer)만
// - POST   /member/login                         { phone }               → { token, name }
// - GET    /admin/members                        (임원진)                 → 명단
// - POST   /admin/members                        (임원진) { rows: [{ name, phone }] } → 추가 결과
// - DELETE /admin/members/{memberId}             (임원진)                 → 명단에서 삭제(그 사람 로그인도 끊김)
// - POST   /admin/members/{memberId}/logout      (임원진)                 → 그 사람 기기 로그인 끊기(폰 분실 등)
// - POST   /admin/members/bird-gift              (임원진) { memberIds, key } → 깃털 상자 1개씩(같은 key로는 한 번만: 행사 · 활동마다)
// - memberAuthorizerHandler: 부원 화면 API 권한 확인
// 전화번호는 원문을 저장하지 않는다. memberId = HMAC(서버 비밀, 전화번호), 화면 표시는 뒤 4자리만.
import { createHmac, timingSafeEqual } from 'node:crypto';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import {
  DeleteCommand, DynamoDBDocumentClient, GetCommand, PutCommand, ScanCommand, UpdateCommand
} from '@aws-sdk/lib-dynamodb';
import { createStore as createSettingsStore } from './admin-auth.mjs';
import { createStore as createAddonStore } from './addon-api.mjs';
import { normalize1365, save1365, ID1365_MAX } from './member-1365.mjs';

const dynamo = DynamoDBDocumentClient.from(new DynamoDBClient({}));

export const MEMBER_KEY = 'MEMBER_KEY';
export const MEMBER_SESSION_DAYS = 180;
// 전화번호만으로 로그인하므로, 남의 번호를 막 넣어보는 걸 막기 위해 같은 곳(IP)에서 틀린 횟수를 센다
export const MEMBER_MAX_FAILURES = 15;
export const MEMBER_LOCK_MINUTES = 10;
export const MAX_ROWS_PER_UPLOAD = 500;

const jsonResponse = (statusCode, body) => ({
  statusCode,
  headers: { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' },
  body: JSON.stringify(body)
});

// ---------- 순수 함수 ----------
// 신청 · 취소(application.mjs, cancellation.mjs)와 똑같은 규칙
export const normalizeMemberName = (value) => String(value ?? '').normalize('NFKC').trim().replace(/\s+/g, ' ');

// 010-1234-5678 · 01012345678 · 1234 5678 · 12345678(8자리면 010 붙임) · +82 10-1234-5678 → '01012345678'
export const normalizePhone = (value) => {
  let digits = String(value ?? '').replace(/\D/g, '');
  if (digits.startsWith('82')) digits = `0${digits.slice(2)}`;
  if (digits.length === 8) digits = `010${digits}`;
  return /^01[016789]\d{7,8}$/.test(digits) ? digits : null;
};

export const phoneLast4 = (phone) => phone.slice(-4);

export const memberIdFor = (phone, key) => createHmac('sha256', key).update(`phone|${phone}`).digest('hex').slice(0, 32);

// 신청 · 취소에 쓰는 이 부원만의 비밀값(사용자가 입력하지 않음). 동명이인도 서로 다른 값이 된다.
export const memberSecretFor = (memberId, key) => `m:${createHmac('sha256', key).update(`secret|${memberId}`).digest('hex').slice(0, 32)}`;

const memberSigningKey = (key) => createHmac('sha256', key).update('member-token').digest('hex');

export const signMemberToken = (payload, key) => {
  const body = Buffer.from(JSON.stringify({ ...payload, t: 'm' })).toString('base64url');
  const sig = createHmac('sha256', memberSigningKey(key)).update(body).digest('base64url');
  return `${body}.${sig}`;
};

export const verifyMemberToken = (token, key, now = Date.now()) => {
  if (typeof token !== 'string') return null;
  const [body, sig, extra] = token.replace(/^Bearer\s+/i, '').split('.');
  if (!body || !sig || extra !== undefined) return null;
  const expected = createHmac('sha256', memberSigningKey(key)).update(body).digest();
  let given;
  try { given = Buffer.from(sig, 'base64url'); } catch { return null; }
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  try {
    const p = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    if (p.t !== 'm' || typeof p.id !== 'string' || typeof p.lv !== 'number' || typeof p.exp !== 'number' || p.exp <= now) return null;
    return p;
  } catch { return null; }
};

// 엑셀에서 복사한 두 칸(탭) · 쉼표 · 공백 구분 모두 받는다. 첫 줄이 '이름'이면 제목줄로 보고 건너뛴다.
export const parseRosterText = (text) => {
  const rows = []; const errors = [];
  String(text ?? '').split(/\r?\n/).forEach((line, index) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    let parts = trimmed.split(/\t|,/).map((p) => p.trim()).filter(Boolean);
    if (parts.length === 1) {
      // "김성현 010 1234 5678" 처럼 공백만 있으면: 숫자가 시작되는 곳부터 전화번호
      const m = trimmed.match(/^(.*?)\s+([+\d][\d\s-]*)$/);
      parts = m ? [m[1], m[2]] : [trimmed];
    }
    if (index === 0 && /^이름$/.test(parts[0])) return;
    const name = normalizeMemberName(parts[0]);
    const phone = normalizePhone(parts[1]);
    if (name.length < 2 || name.length > 30) errors.push({ line: index + 1, text: trimmed, reason: '이름은 2~30자' });
    else if (!phone) errors.push({ line: index + 1, text: trimmed, reason: '전화번호를 읽을 수 없어요' });
    else rows.push({ name, phone });
  });
  return { rows, errors };
};

const parseBody = (event) => {
  try {
    const raw = event?.isBase64Encoded ? Buffer.from(event.body || '', 'base64').toString('utf8') : event?.body;
    return JSON.parse(raw || '{}');
  } catch { return null; }
};

const headerValue = (headers, name) => {
  const key = Object.keys(headers || {}).find((k) => k.toLowerCase() === name.toLowerCase());
  return key ? headers[key] : undefined;
};

// ---------- 저장소 ----------
export const createMemberStore = (
  client = dynamo,
  membersTable = process.env.MEMBERS_TABLE,
  settings = createSettingsStore(client)
) => ({
  getMemberKey: () => settings.getSecret(MEMBER_KEY),
  // 같은 곳(IP)에서 틀린 횟수: 임원진 로그인과 같은 설정 표를 쓰되 열쇠 이름을 나눈다
  getFailures: (ip) => settings.getFailures(`member:${ip}`),
  addFailure: (ip) => settings.addFailure(`member:${ip}`),
  async get(memberId) {
    const r = await client.send(new GetCommand({ TableName: membersTable, Key: { memberId }, ConsistentRead: true }));
    return r.Item || null;
  },
  async list() {
    const items = []; let start;
    do {
      const r = await client.send(new ScanCommand({
        TableName: membersTable, ExclusiveStartKey: start,
        ProjectionExpression: 'memberId, #n, phoneLast4, createdAt, lastLoginAt, id1365',
        ExpressionAttributeNames: { '#n': 'name' }
      }));
      items.push(...(r.Items || [])); start = r.LastEvaluatedKey;
    } while (start);
    return items;
  },
  // 같은 번호가 이미 있으면 건드리지 않는다. 새로 넣었으면 true
  async addIfMissing(item) {
    try {
      await client.send(new PutCommand({ TableName: membersTable, Item: item, ConditionExpression: 'attribute_not_exists(memberId)' }));
      return true;
    } catch (error) {
      if (error?.name === 'ConditionalCheckFailedException') return false;
      throw error;
    }
  },
  async remove(memberId) {
    await client.send(new DeleteCommand({ TableName: membersTable, Key: { memberId } }));
  },
  // loginVersion을 올리면 그 전에 받은 로그인은 모두 무효
  async forceLogout(memberId) {
    try {
      const r = await client.send(new UpdateCommand({
        TableName: membersTable, Key: { memberId },
        UpdateExpression: 'ADD loginVersion :one',
        ConditionExpression: 'attribute_exists(memberId)',
        ExpressionAttributeValues: { ':one': 1 },
        ReturnValues: 'ALL_NEW'
      }));
      return r.Attributes;
    } catch (error) {
      if (error?.name === 'ConditionalCheckFailedException') return null;
      throw error;
    }
  },
  async set1365(memberId, id1365) {
    try { await save1365(client, membersTable, memberId, id1365); return true; } catch (error) {
      if (error?.name === 'ConditionalCheckFailedException') return false;
      throw error;
    }
  },
  // 깃털 상자 1개. 같은 key(예: act:ACT-123)로 이미 받았으면 건너뛴다. 받았으면 true
  async giftBox(memberId, key) {
    try {
      await client.send(new UpdateCommand({
        TableName: membersTable, Key: { memberId },
        UpdateExpression: 'ADD birdGifts :one, birdGiftKeys :ks',
        ConditionExpression: 'attribute_exists(memberId) AND NOT contains(birdGiftKeys, :k)',
        ExpressionAttributeValues: { ':one': 1, ':ks': new Set([key]), ':k': key }
      }));
      return true;
    } catch (error) {
      if (error?.name === 'ConditionalCheckFailedException') return false;
      throw error;
    }
  },
  async recordLogin(memberId) {
    await client.send(new UpdateCommand({
      TableName: membersTable, Key: { memberId },
      UpdateExpression: 'SET lastLoginAt = :t',
      ConditionExpression: 'attribute_exists(memberId)',
      ExpressionAttributeValues: { ':t': new Date().toISOString() }
    })).catch(() => {});
  }
});

const issueMemberToken = (member, key, now = Date.now()) => {
  const exp = now + MEMBER_SESSION_DAYS * 24 * 60 * 60 * 1000;
  return { token: signMemberToken({ id: member.memberId, n: member.name, lv: member.loginVersion || 1, exp }, key), name: member.name };
};

// 명단에서 빼거나 로그인을 끊으면 그 사람 기기의 '신청 시작 전 알림' 등록도 지운다(알림이 계속 가지 않게)
export const removePushFor = (client = dynamo, table = process.env.ADDON_TABLE) => async (memberId) => {
  if (!table) return 0;
  const addonStore = createAddonStore(client, table);
  const mine = (await addonStore.listSubscriptions()).filter((sub) => sub.memberId === memberId);
  await Promise.all(mine.map((sub) => addonStore.deleteSubscription(sub.id)));
  return mine.length;
};

// ---------- API ----------
export const createHandler = (store = createMemberStore(), clock = () => Date.now(), removePush = removePushFor()) => async (event) => {
  const body = parseBody(event);
  if (!body) return jsonResponse(400, { message: '요청 형식이 올바르지 않아요.' });
  const route = `${event.httpMethod} ${event.resource}`;

  try {
    if (route === 'POST /member/login') {
      const ip = event.requestContext?.identity?.sourceIp || 'unknown';
      if (await store.getFailures(ip) >= MEMBER_MAX_FAILURES) {
        return jsonResponse(429, { message: `여러 번 틀려서 ${MEMBER_LOCK_MINUTES}분 동안 잠겼어요. 잠시 후 다시 해 주세요.` });
      }
      const phone = normalizePhone(body.phone);
      if (!phone) return jsonResponse(400, { message: '전화번호 010 뒤 8자리를 확인해 주세요.' });
      const key = await store.getMemberKey();
      const member = await store.get(memberIdFor(phone, key));
      if (!member) {
        await store.addFailure(ip);
        return jsonResponse(404, { message: '명단에서 찾지 못했어요. 번호를 확인하거나 임원진에게 물어봐 주세요.' });
      }
      await store.recordLogin(member.memberId);
      return jsonResponse(200, issueMemberToken(member, key, clock()));
    }

    // ---- 아래는 임원진 전용(ClubAdminAuthorizer 통과) ----
    const adminName = event.requestContext?.authorizer?.adminName;
    if (!adminName) return jsonResponse(401, { message: '임원진 로그인이 필요해요.' });

    if (route === 'GET /admin/members') {
      const members = (await store.list())
        .map((m) => ({ memberId: m.memberId, name: m.name, phoneLast4: m.phoneLast4 || '', id1365: m.id1365 || '', createdAt: m.createdAt, lastLoginAt: m.lastLoginAt || null}))
        .sort((a, b) => a.name.localeCompare(b.name, 'ko-KR') || a.phoneLast4.localeCompare(b.phoneLast4));
      return jsonResponse(200, { members });
    }

    // 새 기수 명단 맞추기: 신입(이름 + 전화번호)은 추가, 연임(이미 명단에 있는 부원 번호)은 유지,
    // 둘 다 아닌 지금 부원은 명단에서 삭제(신청 기록은 남고, 같은 번호로 다시 올리면 기록이 이어짐).
    // dryRun이면 바꾸지 않고 결과만 미리 보여 준다. 적용할 때는 미리보기의 삭제 인원(expectRemove)과 지금 계산이 같을 때만 바꾼다
    if (route === 'POST /admin/members/sync') {
      const rows = Array.isArray(body.add) ? body.add : [];
      const keepIds = [...new Set(Array.isArray(body.keepIds) ? body.keepIds.map(String) : [])];
      if (rows.length + keepIds.length === 0) return jsonResponse(400, { message: '신입이나 연임 명단을 넣어 주세요.' });
      if (rows.length > MAX_ROWS_PER_UPLOAD || keepIds.length > MAX_ROWS_PER_UPLOAD) return jsonResponse(400, { message: `한 번에 ${MAX_ROWS_PER_UPLOAD}명까지 할 수 있어요.` });
      if (keepIds.some((id) => !/^[a-f0-9]{32}$/.test(id))) return jsonResponse(400, { message: '연임 명단에 잘못된 부원 번호가 있어요.' });
      const key = await store.getMemberKey();
      const members = await store.list();
      const byId = new Map(members.map((m) => [m.memberId, m]));
      if (keepIds.some((id) => !byId.has(id))) return jsonResponse(400, { message: '연임 명단에 지금 명단에 없는 사람이 있어요. 다시 대조해 주세요.' });
      const now = new Date(clock()).toISOString();
      const invalid = []; const newcomers = []; const target = new Set(keepIds); const seen = new Set();
      rows.forEach((row, i) => {
        const name = normalizeMemberName(row?.name);
        const phone = normalizePhone(row?.phone);
        if (name.length < 2 || name.length > 30 || !phone) { invalid.push({ index: i, name: String(row?.name ?? '') }); return; }
        const memberId = memberIdFor(phone, key);
        if (seen.has(memberId)) return;
        seen.add(memberId); target.add(memberId);
        if (!byId.has(memberId)) newcomers.push({ memberId, name, normalizedName: name.toLocaleLowerCase('ko-KR'), phoneLast4: phoneLast4(phone), loginVersion: 1, createdAt: now, createdBy: adminName });
      });
      if (invalid.length) return jsonResponse(400, { message: `신입 명단에 확인이 필요한 줄이 ${invalid.length}개 있어요.`, invalid });
      const pick = (m) => ({ memberId: m.memberId, name: m.name, phoneLast4: m.phoneLast4 || '' });
      const byName = (a, b) => a.name.localeCompare(b.name, 'ko-KR');
      const plan = {
        add: newcomers.map(pick).sort(byName),
        keep: members.filter((m) => target.has(m.memberId)).map(pick).sort(byName),
        remove: members.filter((m) => !target.has(m.memberId)).map(pick).sort(byName)
      };
      if (body.dryRun) return jsonResponse(200, { dryRun: true, ...plan });
      if (Number(body.expectRemove) !== plan.remove.length) return jsonResponse(409, { message: '대조한 뒤에 명단이 바뀌었어요. [대조하기]를 다시 눌러 주세요.' });
      for (let i = 0; i < newcomers.length; i += 20) await Promise.all(newcomers.slice(i, i + 20).map((item) => store.addIfMissing(item)));
      for (let i = 0; i < plan.remove.length; i += 20) {
        await Promise.all(plan.remove.slice(i, i + 20).map(async (m) => {
          await store.remove(m.memberId);
          await removePush(m.memberId).catch((error) => console.warn('push cleanup failed', error?.name));
        }));
      }
      const result = { added: plan.add.length, kept: plan.keep.length, removed: plan.remove.length };
      console.log(JSON.stringify({ event: 'members_synced', by: adminName, ...result }));
      return jsonResponse(200, result);
    }

    if (route === 'POST /admin/members') {
      const rows = Array.isArray(body.rows) ? body.rows : [];
      if (rows.length === 0) return jsonResponse(400, { message: '올릴 명단이 없어요.' });
      if (rows.length > MAX_ROWS_PER_UPLOAD) return jsonResponse(400, { message: `한 번에 ${MAX_ROWS_PER_UPLOAD}명까지 올릴 수 있어요.` });
      const key = await store.getMemberKey();
      const createdAt = new Date(clock()).toISOString();
      const result = { added: 0, existing: 0, invalid: [] };
      const valid = [];
      const seen = new Set();
      rows.forEach((row, i) => {
        const name = normalizeMemberName(row?.name);
        const phone = normalizePhone(row?.phone);
        if (name.length < 2 || name.length > 30 || !phone) { result.invalid.push({ index: i, name: String(row?.name ?? '') }); return; }
        const memberId = memberIdFor(phone, key);
        if (seen.has(memberId)) { result.existing += 1; return; }
        seen.add(memberId);
        valid.push({ memberId, name, normalizedName: name.toLocaleLowerCase('ko-KR'), phoneLast4: phoneLast4(phone), loginVersion: 1, createdAt, createdBy: adminName });
      });
      for (let i = 0; i < valid.length; i += 20) {
        const done = await Promise.all(valid.slice(i, i + 20).map((item) => store.addIfMissing(item)));
        done.forEach((added) => { if (added) result.added += 1; else result.existing += 1; });
      }
      console.log(JSON.stringify({ event: 'members_uploaded', by: adminName, ...result, invalid: result.invalid.length }));
      return jsonResponse(200, result);
    }

    if (route === 'POST /admin/members/bird-gift') {
      const key = String(body.key || '').trim();
      const ids = [...new Set(Array.isArray(body.memberIds) ? body.memberIds.map(String) : [])];
      if (!/^[\w:.-]{1,80}$/.test(key)) return jsonResponse(400, { message: '어떤 활동 · 행사의 선물인지 알 수 없어요.' });
      if (!ids.length || ids.length > 300 || ids.some((id) => !/^[a-f0-9]{32}$/.test(id))) return jsonResponse(400, { message: '받을 부원을 골라 주세요.' });
      let given = 0;
      for (let i = 0; i < ids.length; i += 20) {
        const r = await Promise.all(ids.slice(i, i + 20).map((id) => store.giftBox(id, key)));
        given += r.filter(Boolean).length;
      }
      console.log(JSON.stringify({ event: 'bird_box_gift', by: adminName, key, asked: ids.length, given }));
      return jsonResponse(200, { given, skipped: ids.length - given, message: given ? `${given}명에게 깃털 상자를 1개씩 줬어요.${ids.length - given ? ` (${ids.length - given}명은 이미 받았어요)` : ''}` : '모두 이미 받은 상자예요.' });
    }

    const memberId = event.pathParameters?.memberId;
    if (memberId && !/^[a-f0-9]{32}$/.test(memberId)) return jsonResponse(400, { message: '잘못된 부원 번호예요.' });

    if (route === 'DELETE /admin/members/{memberId}') {
      await store.remove(memberId);
      const pushRemoved = await removePush(memberId).catch((error) => { console.warn('push cleanup failed', error?.name); return 0; });
      console.log(JSON.stringify({ event: 'member_removed', by: adminName, memberId, pushRemoved }));
      return jsonResponse(200, { message: '명단에서 뺐어요.' });
    }

    // 1365 아이디 고치기(부원이 잘못 적었을 때)
    if (route === 'POST /admin/members/{memberId}/id1365') {
      const memberId = String(event.pathParameters?.memberId || '');
      if (!/^[a-f0-9]{32}$/.test(memberId)) return jsonResponse(400, { message: '잘못된 부원 번호예요.' });
      const id1365 = normalize1365(body.id1365);
      if (!id1365) return jsonResponse(400, { message: `1365 아이디를 1~${ID1365_MAX}자로 적어 주세요.` });
      if (!await store.set1365(memberId, id1365)) return jsonResponse(404, { message: '명단에 없는 부원이에요.' });
      console.log(JSON.stringify({ event: 'member_1365_set', by: adminName, memberId }));
      return jsonResponse(200, { id1365, message: '1365 아이디를 바꿨어요.' });
    }

    if (route === 'POST /admin/members/{memberId}/logout') {
      const updated = await store.forceLogout(memberId);
      if (!updated) return jsonResponse(404, { message: '명단에 없는 부원이에요.' });
      const pushRemoved = await removePush(memberId).catch((error) => { console.warn('push cleanup failed', error?.name); return 0; });
      console.log(JSON.stringify({ event: 'member_force_logout', by: adminName, memberId, pushRemoved }));
      return jsonResponse(200, { message: `${updated.name}님 기기의 로그인을 모두 끊었어요.` });
    }

    return jsonResponse(404, { message: '없는 주소예요.' });
  } catch (error) {
    console.error('member api failed', error);
    return jsonResponse(500, { message: '잠시 후 다시 시도해 주세요.' });
  }
};

// ---------- 부원 API 권한 확인 (REQUEST authorizer) ----------
export const createMemberAuthorizer = (store = createMemberStore()) => async (event) => {
  const key = await store.getMemberKey();
  const payload = verifyMemberToken(headerValue(event?.headers, 'Authorization'), key);
  if (!payload) throw new Error('Unauthorized');
  const member = await store.get(payload.id);
  // 명단에서 빠졌거나 임원진이 로그인을 끊으면(loginVersion 증가) 그 전 로그인은 무효
  if (!member || (member.loginVersion || 1) !== payload.lv) throw new Error('Unauthorized');
  return {
    principalId: `member-${member.memberId}`,
    policyDocument: { Version: '2012-10-17', Statement: [{ Action: 'execute-api:Invoke', Effect: 'Allow', Resource: event.methodArn }] },
    context: { memberId: member.memberId, memberName: member.name, memberSecret: memberSecretFor(member.memberId, key) }
  };
};

export const lambdaHandler = createHandler();
export const memberAuthorizerHandler = createMemberAuthorizer();
