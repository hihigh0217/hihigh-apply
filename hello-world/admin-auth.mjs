// 임원진 공통 비밀번호 로그인 (Cognito 대체)
// - POST /admin/login     { name, password }            → { token, name, expiresAt }
// - POST /admin/password  { currentPassword, newPassword } (로그인 필요) → 새 token
// - 직접 호출 { action: 'reset' } (AWS 권한 있는 사람만) → 임시 비밀번호 발급
// - authorizerHandler: API Gateway REQUEST 권한 확인 + 변경 요청 기록
import { createHmac, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, GetCommand, PutCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';

const dynamo = DynamoDBDocumentClient.from(new DynamoDBClient({}));

export const PASSWORD_KEY = 'ADMIN_PASSWORD';
export const SIGNING_KEY = 'SIGNING_KEY';
export const SESSION_DAYS = 7;
export const MAX_FAILURES = 5;
export const LOCK_MINUTES = 10;

const jsonResponse = (statusCode, body) => ({
  statusCode,
  headers: { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' },
  body: JSON.stringify(body)
});

const b64url = (input) => Buffer.from(input).toString('base64url');

// ---------- 순수 함수 (테스트 대상) ----------
export const normalizeAdminName = (value) => String(value ?? '').normalize('NFC').trim().replace(/\s+/g, ' ');

export const validateAdminName = (value) => {
  const name = normalizeAdminName(value);
  return name.length >= 2 && name.length <= 20 ? name : null;
};

// 공통 비밀번호: 8자 이상, 영문과 숫자를 모두 포함
export const isValidSharedPassword = (value) => typeof value === 'string'
  && value.length >= 8 && value.length <= 64
  && /[A-Za-z]/.test(value) && /[0-9]/.test(value);

export const hashPassword = (password, salt = randomBytes(16).toString('hex')) => ({
  passwordSalt: salt,
  passwordHash: scryptSync(password, salt, 64).toString('hex')
});

export const passwordMatches = (password, record) => {
  if (typeof password !== 'string' || !record?.passwordSalt || !record?.passwordHash) return false;
  try {
    const expected = Buffer.from(record.passwordHash, 'hex');
    const actual = scryptSync(password, record.passwordSalt, expected.length);
    return expected.length > 0 && timingSafeEqual(expected, actual);
  } catch {
    return false;
  }
};

export const signToken = (payload, key) => {
  const body = b64url(JSON.stringify(payload));
  const sig = createHmac('sha256', key).update(body).digest('base64url');
  return `${body}.${sig}`;
};

export const verifyToken = (token, key, now = Date.now()) => {
  if (typeof token !== 'string') return null;
  const raw = token.replace(/^Bearer\s+/i, '');
  const [body, sig, extra] = raw.split('.');
  if (!body || !sig || extra !== undefined) return null;
  const expected = createHmac('sha256', key).update(body).digest();
  let given;
  try { given = Buffer.from(sig, 'base64url'); } catch { return null; }
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  try {
    const payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    if (typeof payload.exp !== 'number' || payload.exp <= now) return null;
    if (typeof payload.v !== 'number' || typeof payload.n !== 'string') return null;
    return payload;
  } catch {
    return null;
  }
};

export const generateTemporaryPassword = (random = randomBytes) => {
  const letters = 'abcdefghjkmnpqrstuvwxyz';
  const digits = '23456789';
  const bytes = random(8);
  let out = '';
  for (let i = 0; i < 6; i += 1) out += letters[bytes[i] % letters.length];
  out += digits[bytes[6] % digits.length] + digits[bytes[7] % digits.length];
  return out; // 예: kfqzrt47 (영문 6 + 숫자 2)
};

const parseBody = (event) => {
  try { return JSON.parse(event?.body || '{}'); } catch { return null; }
};

const headerValue = (headers, name) => {
  if (!headers) return undefined;
  const key = Object.keys(headers).find((k) => k.toLowerCase() === name.toLowerCase());
  return key ? headers[key] : undefined;
};

// ---------- 저장소 ----------
export const createStore = (client = dynamo, settingsTable = process.env.ADMIN_SETTINGS_TABLE, auditTable = process.env.ADMIN_AUDIT_TABLE) => ({
  async getPassword() {
    const r = await client.send(new GetCommand({ TableName: settingsTable, Key: { pk: PASSWORD_KEY }, ConsistentRead: true }));
    return r.Item || null;
  },
  async setPassword({ passwordSalt, passwordHash }, { updatedBy, expectedVersion }) {
    const now = new Date().toISOString();
    const params = {
      TableName: settingsTable,
      Key: { pk: PASSWORD_KEY },
      UpdateExpression: 'SET passwordSalt = :s, passwordHash = :h, updatedAt = :t, updatedBy = :b ADD version :one',
      ExpressionAttributeValues: { ':s': passwordSalt, ':h': passwordHash, ':t': now, ':b': updatedBy, ':one': 1 },
      ReturnValues: 'ALL_NEW'
    };
    if (expectedVersion !== undefined) {
      params.ConditionExpression = 'version = :v';
      params.ExpressionAttributeValues[':v'] = expectedVersion;
    }
    const r = await client.send(new UpdateCommand(params));
    return r.Attributes;
  },
  // 서버 안에서만 쓰는 비밀 열쇠(처음 쓸 때 한 번 만들고 계속 같은 값을 쓴다)
  async getSecret(pk) {
    const r = await client.send(new GetCommand({ TableName: settingsTable, Key: { pk }, ConsistentRead: true }));
    if (r.Item?.key) return r.Item.key;
    const key = randomBytes(32).toString('hex');
    try {
      await client.send(new PutCommand({ TableName: settingsTable, Item: { pk, key }, ConditionExpression: 'attribute_not_exists(pk)' }));
      return key;
    } catch (error) {
      if (error?.name !== 'ConditionalCheckFailedException') throw error;
      const again = await client.send(new GetCommand({ TableName: settingsTable, Key: { pk }, ConsistentRead: true }));
      return again.Item.key;
    }
  },
  async getSigningKey() { return this.getSecret(SIGNING_KEY); },
  async getFailures(ip) {
    const r = await client.send(new GetCommand({ TableName: settingsTable, Key: { pk: `LOGIN_FAIL#${ip}` } }));
    const item = r.Item;
    if (!item || item.expiresAt * 1000 <= Date.now()) return 0;
    return item.count || 0;
  },
  async addFailure(ip) {
    const expiresAt = Math.floor(Date.now() / 1000) + LOCK_MINUTES * 60;
    await client.send(new UpdateCommand({
      TableName: settingsTable,
      Key: { pk: `LOGIN_FAIL#${ip}` },
      UpdateExpression: 'ADD #c :one SET expiresAt = :e',
      ExpressionAttributeNames: { '#c': 'count' },
      ExpressionAttributeValues: { ':one': 1, ':e': expiresAt }
    }));
  },
  async clearFailures(ip) {
    await client.send(new UpdateCommand({
      TableName: settingsTable,
      Key: { pk: `LOGIN_FAIL#${ip}` },
      UpdateExpression: 'SET #c = :zero, expiresAt = :e',
      ExpressionAttributeNames: { '#c': 'count' },
      ExpressionAttributeValues: { ':zero': 0, ':e': Math.floor(Date.now() / 1000) + 60 }
    }));
  },
  async audit({ name, method, path }) {
    if (!auditTable) return;
    const at = new Date().toISOString();
    await client.send(new PutCommand({
      TableName: auditTable,
      Item: {
        auditId: `${at}#${randomBytes(3).toString('hex')}`,
        at, name, method, path,
        expiresAt: Math.floor(Date.now() / 1000) + 400 * 24 * 60 * 60
      }
    }));
  }
});

const issueToken = async (store, name, version, now = Date.now()) => {
  const key = await store.getSigningKey();
  const exp = now + SESSION_DAYS * 24 * 60 * 60 * 1000;
  return { token: signToken({ n: name, v: version, exp }, key), name, expiresAt: new Date(exp).toISOString() };
};

// ---------- API 핸들러 (로그인 · 비밀번호 변경 · 비상 초기화) ----------
export const createHandler = (store = createStore()) => async (event) => {
  // AWS에서 직접 호출(reset-admin-password.ps1)할 때만: API Gateway 이벤트에는 httpMethod가 있다
  if (!event?.httpMethod) {
    if (event?.action !== 'reset') return { ok: false, message: 'unknown action' };
    const temporaryPassword = generateTemporaryPassword();
    const saved = await store.setPassword(hashPassword(temporaryPassword), { updatedBy: 'AWS 비상 초기화' });
    return { ok: true, temporaryPassword, version: saved.version };
  }

  const body = parseBody(event);
  if (!body) return jsonResponse(400, { message: '요청 형식이 올바르지 않아요.' });

  try {
    if (event.httpMethod === 'POST' && event.resource === '/admin/login') {
      const ip = event.requestContext?.identity?.sourceIp || 'unknown';
      if (await store.getFailures(ip) >= MAX_FAILURES) {
        return jsonResponse(429, { message: `비밀번호를 여러 번 틀려서 ${LOCK_MINUTES}분 동안 잠겼어요. 잠시 후 다시 해 주세요.` });
      }
      const name = validateAdminName(body.name);
      if (!name) return jsonResponse(400, { message: '이름을 2~20자로 적어 주세요.' });
      const record = await store.getPassword();
      if (!record) return jsonResponse(503, { message: '아직 임원진 비밀번호가 정해지지 않았어요. 담당자에게 초기 비밀번호 발급을 요청해 주세요.' });
      if (!passwordMatches(String(body.password ?? ''), record)) {
        await store.addFailure(ip);
        return jsonResponse(401, { message: '비밀번호가 맞지 않아요.' });
      }
      await store.clearFailures(ip);
      console.log(JSON.stringify({ event: 'admin_login', name }));
      return jsonResponse(200, await issueToken(store, name, record.version));
    }

    if (event.httpMethod === 'POST' && event.resource === '/admin/password') {
      const name = event.requestContext?.authorizer?.adminName;
      if (!name) return jsonResponse(401, { message: '다시 로그인해 주세요.' });
      if (!isValidSharedPassword(body.newPassword)) {
        return jsonResponse(400, { message: '새 비밀번호는 8자 이상, 영문과 숫자를 함께 넣어 주세요.' });
      }
      const record = await store.getPassword();
      if (!record || !passwordMatches(String(body.currentPassword ?? ''), record)) {
        return jsonResponse(400, { message: '지금 비밀번호가 맞지 않아요.' });
      }
      if (body.currentPassword === body.newPassword) {
        return jsonResponse(400, { message: '지금 비밀번호와 다른 비밀번호를 정해 주세요.' });
      }
      let saved;
      try {
        saved = await store.setPassword(hashPassword(body.newPassword), { updatedBy: name, expectedVersion: record.version });
      } catch (error) {
        if (error?.name === 'ConditionalCheckFailedException') {
          return jsonResponse(409, { message: '방금 다른 사람이 비밀번호를 바꿨어요. 다시 로그인해 주세요.' });
        }
        throw error;
      }
      console.log(JSON.stringify({ event: 'admin_password_changed', name, version: saved.version }));
      return jsonResponse(200, { message: '비밀번호를 바꿨어요. 다른 기기는 모두 로그아웃돼요.', ...(await issueToken(store, name, saved.version)) });
    }

    return jsonResponse(404, { message: '없는 주소예요.' });
  } catch (error) {
    console.error('admin auth failed', error);
    return jsonResponse(500, { message: '잠시 후 다시 시도해 주세요.' });
  }
};

// ---------- API Gateway 권한 확인 (REQUEST authorizer) ----------
const policy = (effect, resource, context) => ({
  principalId: 'club-admin',
  policyDocument: { Version: '2012-10-17', Statement: [{ Action: 'execute-api:Invoke', Effect: effect, Resource: resource }] },
  ...(context ? { context } : {})
});

export const createAuthorizer = (store = createStore()) => async (event) => {
  const token = headerValue(event?.headers, 'Authorization');
  const [key, record] = await Promise.all([store.getSigningKey(), store.getPassword()]);
  const payload = verifyToken(token, key);
  // 비밀번호를 바꾸면 version이 올라가서, 그 전에 받은 토큰은 모두 무효가 된다
  if (!payload || !record || payload.v !== record.version) throw new Error('Unauthorized');

  if (event.httpMethod && event.httpMethod !== 'GET') {
    try { await store.audit({ name: payload.n, method: event.httpMethod, path: event.path }); }
    catch (error) { console.warn('audit write failed', error?.name); }
  }
  // 이름은 header 값이 아니라 서명된 토큰에서 나온다
  return policy('Allow', event.methodArn, { adminName: payload.n });
};

export const lambdaHandler = createHandler();
export const authorizerHandler = createAuthorizer();
