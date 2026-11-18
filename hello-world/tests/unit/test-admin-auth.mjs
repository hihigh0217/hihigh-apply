import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createAuthorizer, createHandler, generateTemporaryPassword, hashPassword, isValidSharedPassword,
  passwordMatches, signToken, validateAdminName, verifyToken, MAX_FAILURES
} from '../../admin-auth.mjs';

const memoryStore = (initialPassword) => {
  const s = {
    record: initialPassword ? { ...hashPassword(initialPassword), version: 1 } : null,
    key: 'k'.repeat(64), failures: 0, audits: [],
    async getPassword() { return s.record; },
    async setPassword(hash, { updatedBy, expectedVersion }) {
      if (expectedVersion !== undefined && s.record?.version !== expectedVersion) {
        const e = new Error('cond'); e.name = 'ConditionalCheckFailedException'; throw e;
      }
      s.record = { ...hash, updatedBy, version: (s.record?.version || 0) + 1 };
      return s.record;
    },
    async getSigningKey() { return s.key; },
    async getFailures() { return s.failures; },
    async addFailure() { s.failures += 1; },
    async clearFailures() { s.failures = 0; },
    async audit(entry) { s.audits.push(entry); }
  };
  return s;
};

const apiEvent = (resource, body, extra = {}) => ({
  httpMethod: 'POST', resource, path: resource, body: JSON.stringify(body),
  requestContext: { identity: { sourceIp: '1.2.3.4' }, ...(extra.requestContext || {}) }
});

test('비밀번호 해시와 비교', () => {
  const h = hashPassword('hihigh2026');
  assert.equal(passwordMatches('hihigh2026', h), true);
  assert.equal(passwordMatches('hihigh2027', h), false);
  assert.equal(passwordMatches('x', null), false);
});

test('공통 비밀번호 규칙: 8자 이상, 영문 + 숫자', () => {
  assert.equal(isValidSharedPassword('abcd1234'), true);
  assert.equal(isValidSharedPassword('abcdefgh'), false);
  assert.equal(isValidSharedPassword('1234567'), false);
});

test('이름: 공백 정리 후 2~20자', () => {
  assert.equal(validateAdminName('  김  성현 '), '김 성현');
  assert.equal(validateAdminName('김'), null);
});

test('토큰: 서명 · 만료 · 변조 확인', () => {
  const now = Date.now();
  const t = signToken({ n: '성현', v: 1, exp: now + 1000 }, 'key');
  assert.equal(verifyToken(t, 'key', now).n, '성현');
  assert.equal(verifyToken(t, 'other', now), null);
  assert.equal(verifyToken(t, 'key', now + 2000), null);
  const [body, sig] = t.split('.');
  const forged = Buffer.from(JSON.stringify({ n: '해커', v: 1, exp: now + 1000 })).toString('base64url');
  assert.equal(verifyToken(`${forged}.${sig}`, 'key', now), null);
  assert.equal(verifyToken(`${body}`, 'key', now), null);
});

test('임시 비밀번호는 공통 비밀번호 규칙을 만족', () => {
  for (let i = 0; i < 20; i += 1) assert.equal(isValidSharedPassword(generateTemporaryPassword()), true);
});

test('로그인 성공 → 토큰, 권한 확인 통과', async () => {
  const store = memoryStore('hihigh2026');
  const res = await createHandler(store)(apiEvent('/admin/login', { name: '성현', password: 'hihigh2026' }));
  assert.equal(res.statusCode, 200);
  const { token } = JSON.parse(res.body);
  const auth = await createAuthorizer(store)({ headers: { authorization: token }, httpMethod: 'POST', path: '/admin/x', methodArn: 'arn' });
  assert.equal(auth.context.adminName, '성현');
  assert.deepEqual(store.audits, [{ name: '성현', method: 'POST', path: '/admin/x' }]);
});

test('조회(GET)는 기록하지 않음', async () => {
  const store = memoryStore('hihigh2026');
  const { token } = JSON.parse((await createHandler(store)(apiEvent('/admin/login', { name: '성현', password: 'hihigh2026' }))).body);
  await createAuthorizer(store)({ headers: { Authorization: token }, httpMethod: 'GET', path: '/admin/applications', methodArn: 'arn' });
  assert.equal(store.audits.length, 0);
});

test('틀린 비밀번호 5번이면 잠김', async () => {
  const store = memoryStore('hihigh2026');
  const handler = createHandler(store);
  for (let i = 0; i < MAX_FAILURES; i += 1) {
    assert.equal((await handler(apiEvent('/admin/login', { name: '성현', password: 'wrong123' }))).statusCode, 401);
  }
  assert.equal((await handler(apiEvent('/admin/login', { name: '성현', password: 'hihigh2026' }))).statusCode, 429);
});

test('비밀번호가 아직 없으면 503', async () => {
  const res = await createHandler(memoryStore(null))(apiEvent('/admin/login', { name: '성현', password: 'abc12345' }));
  assert.equal(res.statusCode, 503);
});

test('비밀번호 변경 → 예전 토큰은 무효, 새 토큰은 유효', async () => {
  const store = memoryStore('hihigh2026');
  const handler = createHandler(store);
  const authorizer = createAuthorizer(store);
  const old = JSON.parse((await handler(apiEvent('/admin/login', { name: '퇴임자', password: 'hihigh2026' }))).body).token;
  const res = await handler(apiEvent('/admin/password', { currentPassword: 'hihigh2026', newPassword: 'newpass2027' }, { requestContext: { authorizer: { adminName: '회장' } } }));
  assert.equal(res.statusCode, 200);
  assert.equal(store.record.updatedBy, '회장');
  await assert.rejects(authorizer({ headers: { Authorization: old }, httpMethod: 'GET', methodArn: 'arn' }), /Unauthorized/);
  const fresh = JSON.parse(res.body).token;
  assert.equal((await authorizer({ headers: { Authorization: fresh }, httpMethod: 'GET', methodArn: 'arn' })).context.adminName, '회장');
});

test('비밀번호 변경: 지금 비번이 틀리면 거절', async () => {
  const store = memoryStore('hihigh2026');
  const res = await createHandler(store)(apiEvent('/admin/password', { currentPassword: 'nope1234', newPassword: 'newpass2027' }, { requestContext: { authorizer: { adminName: '회장' } } }));
  assert.equal(res.statusCode, 400);
  assert.equal(store.record.version, 1);
});

test('토큰 없으면 권한 거절', async () => {
  await assert.rejects(createAuthorizer(memoryStore('hihigh2026'))({ headers: {}, httpMethod: 'GET', methodArn: 'arn' }), /Unauthorized/);
});

test('AWS 직접 호출 reset → 임시 비밀번호로 로그인 가능', async () => {
  const store = memoryStore(null);
  const handler = createHandler(store);
  const out = await handler({ action: 'reset' });
  assert.equal(out.ok, true);
  const res = await handler(apiEvent('/admin/login', { name: '성현', password: out.temporaryPassword }));
  assert.equal(res.statusCode, 200);
});
