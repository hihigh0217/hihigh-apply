// 홍보 사이트 읽기 전용 목록(GET /reader/activities)과 기수 리셋 전 활동 요약 보관
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { describe, it } from 'node:test';
import { createHandler as createResetHandler } from '../../admin-season-reset.mjs';
import { archiveActivities, summarizeActivity } from '../../activity-archive.mjs';
import { createHandler, READER_AUDIENCE, READER_ISSUER, verifyReaderToken } from '../../reader-activities.mjs';

const SECRET = 'reader-secret-for-tests-0123456789abcdef';
const NOW = Date.parse('2026-12-10T00:00:00Z');
const nowSec = Math.floor(NOW / 1000);
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
const sign = (claims = {}, { secret = SECRET, alg = 'HS256' } = {}) => {
  const head = b64({ alg, typ: 'JWT' });
  const body = b64({ iss: READER_ISSUER, aud: READER_AUDIENCE, role: 'reader', iat: nowSec - 10, exp: nowSec + 3000, ...claims });
  return `${head}.${body}.${createHmac('sha256', secret).update(`${head}.${body}`).digest('base64url')}`;
};

describe('verifyReaderToken', () => {
  it('올바른 토큰은 통과한다(Bearer 있어도 없어도)', () => {
    assert.equal(verifyReaderToken(sign(), SECRET, nowSec), true);
    assert.equal(verifyReaderToken(`Bearer ${sign()}`, SECRET, nowSec), true);
  });
  it('다른 비밀값 · 만료 · 다른 대상 · 다른 역할 · 너무 긴 수명 · alg 바꿔치기는 막는다', () => {
    assert.equal(verifyReaderToken(sign({}, { secret: 'x'.repeat(40) }), SECRET, nowSec), false);
    assert.equal(verifyReaderToken(sign({ exp: nowSec - 1 }), SECRET, nowSec), false);
    assert.equal(verifyReaderToken(sign({ aud: 'hihigh-apply' }), SECRET, nowSec), false); // 임원진 로그인 토큰은 여기서 안 통한다
    assert.equal(verifyReaderToken(sign({ role: 'admin' }), SECRET, nowSec), false);
    assert.equal(verifyReaderToken(sign({ iss: 'other' }), SECRET, nowSec), false);
    assert.equal(verifyReaderToken(sign({ exp: nowSec + 99999 }), SECRET, nowSec), false);
    assert.equal(verifyReaderToken(sign({}, { alg: 'none' }), SECRET, nowSec), false);
  });
  it('비밀값이 없거나 형식이 틀리면 막는다', () => {
    assert.equal(verifyReaderToken(sign(), '', nowSec), false);
    assert.equal(verifyReaderToken(undefined, SECRET, nowSec), false);
    assert.equal(verifyReaderToken('abc', SECRET, nowSec), false);
  });
});

const fakeClient = (tables) => ({
  send: async (cmd) => {
    const name = cmd.constructor.name;
    if (name === 'ScanCommand') return { Items: (tables[cmd.input.TableName] || []).map((x) => ({ ...x })) };
    if (name === 'GetCommand') return { Item: (tables[cmd.input.TableName] || []).find((x) => x.pk === cmd.input.Key.pk) };
    if (name === 'BatchWriteCommand') {
      for (const [t, reqs] of Object.entries(cmd.input.RequestItems)) {
        for (const r of reqs) {
          if (r.PutRequest) tables[t] = [...(tables[t] || []).filter((x) => x.activityId !== r.PutRequest.Item.activityId), { ...r.PutRequest.Item }];
          if (r.DeleteRequest) tables[t] = (tables[t] || []).filter((x) => !Object.entries(r.DeleteRequest.Key).every(([k, v]) => x[k] === v));
        }
      }
      return {};
    }
    throw new Error(name);
  }
});

describe('GET /reader/activities', () => {
  const tables = {
    acts: [
      { activityId: 'live1', name: '지금 활동', type: 'VOLUNTEER', activityDate: '2027-03-10', publicStatus: 'PRIVATE', memberCapacity: 10, confirmedCount: 3, secretNote: '나오면 안 되는 값' },
      { activityId: 'dup', name: '살아 있는 쪽', activityDate: '2027-03-12' }
    ],
    arch: [
      { activityId: 'old1', name: '지난 활동', type: 'BUCKET', activityDate: '2027-01-05', season: 13, archivedAt: 'x' },
      { activityId: 'dup', name: '보관된 쪽', activityDate: '2027-03-12' }
    ]
  };
  const handler = createHandler(fakeClient(tables), { activities: 'acts', archive: 'arch' }, SECRET, () => NOW);
  const call = (token) => handler({ headers: token ? { Authorization: `Bearer ${token}` } : {} });

  it('토큰이 없거나 틀리면 401, 비밀값이 설정되지 않았으면 503', async () => {
    assert.equal((await call()).statusCode, 401);
    assert.equal((await call(sign({}, { secret: 'y'.repeat(40) }))).statusCode, 401);
    assert.equal((await createHandler(fakeClient(tables), { activities: 'acts' }, '', () => NOW)({ headers: {} })).statusCode, 503);
  });
  it('지금 활동(비공개 포함)과 보관된 활동을 날짜순으로 합치고, 같은 활동은 지금 쪽을 쓴다', async () => {
    const res = await call(sign());
    assert.equal(res.statusCode, 200);
    const { activities } = JSON.parse(res.body);
    assert.deepEqual(activities.map((a) => a.activityId), ['old1', 'live1', 'dup']);
    assert.equal(activities.find((a) => a.activityId === 'dup').name, '살아 있는 쪽');
    assert.equal(activities.find((a) => a.activityId === 'live1').publicStatus, 'PRIVATE');
  });
  it('허용한 필드만 내보낸다(보관 메타 · 임의 필드 없음), 캐시 금지 · CORS 없음', async () => {
    const res = await call(sign());
    const { activities } = JSON.parse(res.body);
    const keys = new Set(activities.flatMap((a) => Object.keys(a)));
    assert.equal(keys.has('secretNote'), false);
    assert.equal(activities.find((a) => a.activityId === 'old1').season, 13); // 보관분은 보관할 때의 기수를 준다
    assert.equal('season' in activities.find((a) => a.activityId === 'live1'), false); // 설정 표가 없으면 지금 활동에는 기수를 붙이지 않는다
    assert.equal(keys.has('archivedAt'), false);
    assert.equal(res.headers['Cache-Control'], 'no-store');
    assert.equal(res.headers['Access-Control-Allow-Origin'], undefined);
  });
});

describe('GET /reader/activities — 기수', () => {
  it('지금 활동은 설정 표의 지금 기수, 보관된 활동은 보관할 때의 기수를 붙인다', async () => {
    const tables = {
      acts: [{ activityId: 'live1', name: '지금', activityDate: '2027-03-10' }],
      arch: [{ activityId: 'old1', name: '지난', activityDate: '2026-12-20', season: 13, archivedAt: 'x' }, { activityId: 'old0', name: '기수 모름', activityDate: '2026-12-01' }],
      set: [{ pk: 'ARCHIVE_SEASON', season: 14 }, { pk: 'ADMIN_PASSWORD', passwordHash: 'secret' }]
    };
    const res = await createHandler(fakeClient(tables), { activities: 'acts', archive: 'arch', settings: 'set' }, SECRET, () => NOW)({ headers: { authorization: `Bearer ${sign()}` } });
    const byId = Object.fromEntries(JSON.parse(res.body).activities.map((a) => [a.activityId, a]));
    assert.equal(byId.live1.season, 14);
    assert.equal(byId.old1.season, 13);
    assert.equal('season' in byId.old0, false);
    assert.equal(res.body.includes('secret'), false);
  });
  it('기수를 못 읽어도 목록은 준다(기수 없이)', async () => {
    const base = fakeClient({ acts: [{ activityId: 'live1', name: '지금', activityDate: '2027-03-10' }] });
    const client = { send: async (cmd) => { if (cmd.constructor.name === 'GetCommand') throw new Error('권한 없음'); return base.send(cmd); } };
    const res = await createHandler(client, { activities: 'acts', settings: 'set' }, SECRET, () => NOW)({ headers: { Authorization: `Bearer ${sign()}` } });
    assert.equal(res.statusCode, 200);
    assert.equal('season' in JSON.parse(res.body).activities[0], false);
  });
});

describe('기수 리셋 전 활동 요약 보관', () => {
  const mk = () => ({
    acts: [
      { activityId: 'past1', name: '지난 봉사', type: 'VOLUNTEER', activityDate: '2026-12-01', startTime: '10:00', place: '서울', publicStatus: 'PUBLIC', confirmedCount: 5, fee: 3000 },
      { activityId: 'next1', name: '다음 활동', activityDate: '2027-02-01' }
    ],
    apps: [{ activityId: 'past1', applicantKey: 'a', status: 'CONFIRMED' }],
    adj: [], arch: []
  });
  const resetBody = { body: JSON.stringify({ confirm: '리셋', backupConfirmed: true }), requestContext: { authorizer: { adminName: '회장' } } };

  it('지우기 전에 요약(제목 · 날짜 · 장소 · 종류)만 보관 표에 남긴다', async () => {
    const tables = mk();
    const handler = createResetHandler(fakeClient(tables), { activities: 'acts', applications: 'apps', adjustments: 'adj', archive: 'arch' }, () => NOW, async () => {});
    const res = await handler(resetBody);
    assert.equal(res.statusCode, 200);
    assert.equal(JSON.parse(res.body).archived, 1);
    assert.deepEqual(tables.acts.map((a) => a.activityId), ['next1']);
    assert.equal(tables.arch.length, 1);
    assert.equal(tables.arch[0].name, '지난 봉사');
    assert.equal(tables.arch[0].place, '서울');
    assert.equal(tables.arch[0].fee, undefined);
    assert.equal(tables.arch[0].confirmedCount, undefined);
  });
  it('보관에 실패하면 아무것도 지우지 않는다', async () => {
    const tables = mk();
    const base = fakeClient(tables);
    const client = { send: async (cmd) => { if (cmd.constructor.name === 'BatchWriteCommand' && cmd.input.RequestItems.arch) throw new Error('boom'); return base.send(cmd); } };
    const handler = createResetHandler(client, { activities: 'acts', applications: 'apps', adjustments: 'adj', archive: 'arch' }, () => NOW, async () => {});
    const res = await handler(resetBody);
    assert.equal(res.statusCode, 500);
    assert.equal(tables.acts.length, 2);
    assert.equal(tables.apps.length, 1);
  });
  it('archiveActivities: 처리 못 한 항목은 다시 시도하고 끝내 못 하면 오류', async () => {
    let calls = 0;
    const client = { send: async (cmd) => { calls += 1; return { UnprocessedItems: { arch: cmd.input.RequestItems.arch } }; } };
    await assert.rejects(archiveActivities(client, 'arch', [summarizeActivity({ activityId: 'x' }, { archivedAt: 't' })], async () => {}), /보관하지 못했어요/);
    assert.equal(calls, 5);
  });
});
