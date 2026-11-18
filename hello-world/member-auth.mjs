// 부원 로그인 (명단 + 이름 · 생년월일 + PIN 4자리) 과 임원진 명단 관리
// - POST /member/login                       { name, birth, pin? }  → { needsPin, isNew } 또는 { token, name }
// - GET  /admin/members                      (임원진)                → 명단
// - POST /admin/members                      (임원진) { rows: [{ name, birth }] } → 추가 결과
// - DELETE /admin/members/{memberId}         (임원진)                → 명단에서 삭제(그 기기 로그인도 끊김)
// - POST /admin/members/{memberId}/pin-reset (임원진)                → PIN 초기화
// - memberAuthorizerHandler: 부원 화면 API 권한 확인
// 생년월일은 원문을 저장하지 않는다. memberId = HMAC(서버 비밀, 이름|생년월일) 로만 쓴다.
import { createHmac, timingSafeEqual } from 'node:crypto';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import {
  DeleteCommand, DynamoDBDocumentClient, GetCommand, PutCommand, ScanCommand, UpdateCommand
} from '@aws-sdk/lib-dynamodb';
import { createStore as createSettingsStore, hashPassword, passwordMatches } from './admin-auth.mjs';

const dynamo = DynamoDBDocumentClient.from(new DynamoDBClient({}));

export const MEMBER_KEY = 'MEMBER_KEY';
export const MEMBER_SESSION_DAYS = 180;
export const MEMBER_MAX_FAILURES = 5;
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

const isRealDate = (y, m, d) => {
  const date = new Date(Date.UTC(y, m - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d;
};

// 990101 · 19990101 · 1999-01-01 · 1999.1.1 · 1999/01/01 → '1999-01-01'
export const parseBirth = (value, thisYear = new Date().getUTCFullYear()) => {
  const raw = String(value ?? '').trim();
  let y; let m; let d;
  let match = raw.match(/^(\d{4})[-./\s](\d{1,2})[-./\s](\d{1,2})\.?$/);
  if (match) { [, y, m, d] = match.map(Number); }
  else if ((match = raw.match(/^(\d{4})(\d{2})(\d{2})$/))) { [, y, m, d] = match.map(Number); }
  else if ((match = raw.match(/^(\d{2})(\d{2})(\d{2})$/))) {
    const yy = Number(match[1]);
    y = yy + 2000 > thisYear ? 1900 + yy : 2000 + yy;
    m = Number(match[2]); d = Number(match[3]);
  } else return null;
  if (y < 1900 || y > thisYear || !isRealDate(y, m, d)) return null;
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
};

export const isValidPin = (value) => typeof value === 'string' && /^\d{4}$/.test(value);

export const memberIdFor = (name, birthIso, key) => createHmac('sha256', key)
  .update(`${normalizeMemberName(name).toLocaleLowerCase('ko-KR')}|${birthIso}`)
  .digest('hex')
  .slice(0, 32);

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
    if (p.t !== 'm' || typeof p.id !== 'string' || typeof p.pv !== 'number' || typeof p.exp !== 'number' || p.exp <= now) return null;
    return p;
  } catch { return null; }
};

// 엑셀에서 복사한 두 칸(탭) · 쉼표 · 공백 구분 모두 받는다. 첫 줄이 '이름'이면 제목줄로 보고 건너뛴다.
export const parseRosterText = (text, thisYear) => {
  const rows = []; const errors = [];
  String(text ?? '').split(/\r?\n/).forEach((line, index) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    let parts = trimmed.split(/\t|,/).map((p) => p.trim()).filter(Boolean);
    if (parts.length === 1) {
      const words = trimmed.split(/\s+/);
      parts = words.length >= 2 ? [words.slice(0, -1).join(' '), words.at(-1)] : words;
    }
    if (index === 0 && /^이름$/.test(parts[0])) return;
    const name = normalizeMemberName(parts[0]);
    const birth = parseBirth(parts[1], thisYear);
    if (name.length < 2 || name.length > 30) errors.push({ line: index + 1, text: trimmed, reason: '이름은 2~30자' });
    else if (!birth) errors.push({ line: index + 1, text: trimmed, reason: '생년월일을 읽을 수 없어요' });
    else rows.push({ name, birth });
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
  async get(memberId) {
    const r = await client.send(new GetCommand({ TableName: membersTable, Key: { memberId }, ConsistentRead: true }));
    return r.Item || null;
  },
  async list() {
    const items = []; let start;
    do {
      const r = await client.send(new ScanCommand({
        TableName: membersTable, ExclusiveStartKey: start,
        ProjectionExpression: 'memberId, #n, birthYear, pinHash, createdAt, lastLoginAt',
        ExpressionAttributeNames: { '#n': 'name' }
      }));
      items.push(...(r.Items || [])); start = r.LastEvaluatedKey;
    } while (start);
    return items;
  },
  // 이미 있는 사람은 건드리지 않는다(PIN 보존). 새로 넣었으면 true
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
  // hash는 hashPassword() 결과 그대로 { passwordSalt, passwordHash }
  async setPin(memberId, { passwordSalt: pinSalt, passwordHash: pinHash }, { onlyIfEmpty }) {
    if (!pinSalt || !pinHash) throw new Error('setPin: hash missing');
    try {
      await client.send(new UpdateCommand({
        TableName: membersTable, Key: { memberId },
        UpdateExpression: 'SET pinSalt = :s, pinHash = :h, failCount = :z, lastLoginAt = :t',
        ConditionExpression: onlyIfEmpty ? 'attribute_exists(memberId) AND attribute_not_exists(pinHash)' : 'attribute_exists(memberId)',
        ExpressionAttributeValues: { ':s': pinSalt, ':h': pinHash, ':z': 0, ':t': new Date().toISOString() }
      }));
      return true;
    } catch (error) {
      if (error?.name === 'ConditionalCheckFailedException') return false;
      throw error;
    }
  },
  async resetPin(memberId) {
    try {
      const r = await client.send(new UpdateCommand({
        TableName: membersTable, Key: { memberId },
        UpdateExpression: 'REMOVE pinSalt, pinHash, lockedUntil SET failCount = :z ADD pinVersion :one',
        ConditionExpression: 'attribute_exists(memberId)',
        ExpressionAttributeValues: { ':z': 0, ':one': 1 },
        ReturnValues: 'ALL_NEW'
      }));
      return r.Attributes;
    } catch (error) {
      if (error?.name === 'ConditionalCheckFailedException') return null;
      throw error;
    }
  },
  async recordFailure(memberId, failCount, lockedUntil) {
    await client.send(new UpdateCommand({
      TableName: membersTable, Key: { memberId },
      UpdateExpression: lockedUntil ? 'SET failCount = :c, lockedUntil = :l' : 'SET failCount = :c',
      ConditionExpression: 'attribute_exists(memberId)',
      ExpressionAttributeValues: lockedUntil ? { ':c': failCount, ':l': lockedUntil } : { ':c': failCount }
    })).catch(() => {});
  },
  async recordLogin(memberId) {
    await client.send(new UpdateCommand({
      TableName: membersTable, Key: { memberId },
      UpdateExpression: 'SET failCount = :z, lastLoginAt = :t REMOVE lockedUntil',
      ConditionExpression: 'attribute_exists(memberId)',
      ExpressionAttributeValues: { ':z': 0, ':t': new Date().toISOString() }
    })).catch(() => {});
  }
});

const issueMemberToken = (member, key, now = Date.now()) => {
  const exp = now + MEMBER_SESSION_DAYS * 24 * 60 * 60 * 1000;
  return { token: signMemberToken({ id: member.memberId, n: member.name, pv: member.pinVersion || 1, exp }, key), name: member.name, memberId: member.memberId };
};

// ---------- API ----------
export const createHandler = (store = createMemberStore(), clock = () => Date.now()) => async (event) => {
  const body = parseBody(event);
  if (!body) return jsonResponse(400, { message: '요청 형식이 올바르지 않아요.' });
  const route = `${event.httpMethod} ${event.resource}`;

  try {
    if (route === 'POST /member/login') {
      const key = await store.getMemberKey();
      let member;
      if (body.memberId !== undefined) {
        // 이 기기에서 전에 로그인한 사람: 기기에 기억한 부원 번호 + PIN만으로 로그인
        if (typeof body.memberId !== 'string' || !/^[a-f0-9]{32}$/.test(body.memberId)) return jsonResponse(400, { message: '이름 · 생년월일로 다시 로그인해 주세요.', needsIdentity: true });
        member = await store.get(body.memberId);
        if (!member || !member.pinHash) {
          return jsonResponse(404, { message: '이 기기의 로그인 기억이 더 이상 맞지 않아요. 이름 · 생년월일로 다시 로그인해 주세요.', needsIdentity: true });
        }
      } else {
        const name = normalizeMemberName(body.name);
        const birth = parseBirth(body.birth);
        if (name.length < 2 || !birth) return jsonResponse(400, { message: '이름과 생년월일(예: 050314)을 확인해 주세요.' });
        member = await store.get(memberIdFor(name, birth, key));
        if (!member) return jsonResponse(404, { message: '명단에서 찾지 못했어요. 이름 · 생년월일을 확인하거나 임원진에게 물어봐 주세요.' });
      }
      if (member.lockedUntil && member.lockedUntil > clock()) {
        return jsonResponse(429, { message: `PIN을 여러 번 틀려서 ${MEMBER_LOCK_MINUTES}분 동안 잠겼어요. 잠시 후 다시 해 주세요.` });
      }

      const pin = body.pin === undefined || body.pin === null || body.pin === '' ? null : String(body.pin);
      if (!member.pinHash) {
        if (pin === null) return jsonResponse(200, { needsPin: true, isNew: true, name: member.name });
        if (!isValidPin(pin)) return jsonResponse(400, { message: 'PIN은 숫자 4자리로 정해 주세요.' });
        if (!(await store.setPin(member.memberId, hashPassword(pin), { onlyIfEmpty: true }))) {
          return jsonResponse(409, { message: '방금 다른 기기에서 PIN을 정했어요. 그 PIN으로 로그인해 주세요.' });
        }
        return jsonResponse(200, issueMemberToken(member, key, clock()));
      }

      if (pin === null) return jsonResponse(200, { needsPin: true, isNew: false, name: member.name });
      if (!passwordMatches(pin, { passwordSalt: member.pinSalt, passwordHash: member.pinHash })) {
        const failCount = (member.failCount || 0) + 1;
        const lock = failCount >= MEMBER_MAX_FAILURES ? clock() + MEMBER_LOCK_MINUTES * 60 * 1000 : null;
        await store.recordFailure(member.memberId, lock ? 0 : failCount, lock);
        return jsonResponse(401, { message: lock ? `PIN을 여러 번 틀려서 ${MEMBER_LOCK_MINUTES}분 동안 잠겼어요.` : `PIN이 맞지 않아요. (${failCount}/${MEMBER_MAX_FAILURES})` });
      }
      await store.recordLogin(member.memberId);
      return jsonResponse(200, issueMemberToken(member, key, clock()));
    }

    // ---- 아래는 임원진 전용(ClubAdminAuthorizer 통과) ----
    const adminName = event.requestContext?.authorizer?.adminName;
    if (!adminName) return jsonResponse(401, { message: '임원진 로그인이 필요해요.' });

    if (route === 'GET /admin/members') {
      const members = (await store.list())
        .map((m) => ({ memberId: m.memberId, name: m.name, birthYear: m.birthYear, hasPin: Boolean(m.pinHash), createdAt: m.createdAt, lastLoginAt: m.lastLoginAt || null }))
        .sort((a, b) => a.name.localeCompare(b.name, 'ko-KR') || String(a.birthYear).localeCompare(String(b.birthYear)));
      return jsonResponse(200, { members });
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
        const birth = parseBirth(row?.birth);
        if (name.length < 2 || name.length > 30 || !birth) { result.invalid.push({ index: i, name: String(row?.name ?? '') }); return; }
        const memberId = memberIdFor(name, birth, key);
        if (seen.has(memberId)) { result.existing += 1; return; }
        seen.add(memberId);
        valid.push({ memberId, name, normalizedName: name.toLocaleLowerCase('ko-KR'), birthYear: Number(birth.slice(0, 4)), pinVersion: 1, failCount: 0, createdAt, createdBy: adminName });
      });
      for (let i = 0; i < valid.length; i += 20) {
        const done = await Promise.all(valid.slice(i, i + 20).map((item) => store.addIfMissing(item)));
        done.forEach((added) => { if (added) result.added += 1; else result.existing += 1; });
      }
      console.log(JSON.stringify({ event: 'members_uploaded', by: adminName, ...result, invalid: result.invalid.length }));
      return jsonResponse(200, result);
    }

    const memberId = event.pathParameters?.memberId;
    if (memberId && !/^[a-f0-9]{32}$/.test(memberId)) return jsonResponse(400, { message: '잘못된 부원 번호예요.' });

    if (route === 'DELETE /admin/members/{memberId}') {
      await store.remove(memberId);
      console.log(JSON.stringify({ event: 'member_removed', by: adminName, memberId }));
      return jsonResponse(200, { message: '명단에서 뺐어요.' });
    }

    if (route === 'POST /admin/members/{memberId}/pin-reset') {
      const updated = await store.resetPin(memberId);
      if (!updated) return jsonResponse(404, { message: '명단에 없는 부원이에요.' });
      console.log(JSON.stringify({ event: 'member_pin_reset', by: adminName, memberId }));
      return jsonResponse(200, { message: `${updated.name}님 PIN을 초기화했어요. 다음 로그인 때 새로 정해요.` });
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
  // 명단에서 빠졌거나 PIN이 초기화되면(pinVersion 증가) 그 전 로그인은 무효
  if (!member || (member.pinVersion || 1) !== payload.pv || !member.pinHash) throw new Error('Unauthorized');
  return {
    principalId: `member-${member.memberId}`,
    policyDocument: { Version: '2012-10-17', Statement: [{ Action: 'execute-api:Invoke', Effect: 'Allow', Resource: event.methodArn }] },
    context: { memberId: member.memberId, memberName: member.name, memberSecret: memberSecretFor(member.memberId, key) }
  };
};

export const lambdaHandler = createHandler();
export const memberAuthorizerHandler = createMemberAuthorizer();
