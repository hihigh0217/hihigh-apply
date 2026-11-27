// 기수 폴더: 지금 기수를 설정 표에 두고, 기수 리셋이 1 올리며 아카이브에 새 기수 폴더를 만든다
import assert from 'node:assert/strict';
import test from 'node:test';
import { createHandler as createResetHandler } from '../../admin-season-reset.mjs';
import { createGateway, DEFAULT_SEASON, loadGatewayConfig, loadSeason, SEASON_PK, SETTINGS_PK } from '../../media.mjs';

// 활동 · 신청 · 보정 표 + 설정 표를 가진 가짜 DynamoDB
const fakeDb = (settings = {}) => {
  const tables = {
    acts: [{ activityId: 'old1', activityDate: '2026-10-01' }, { activityId: 'next', activityDate: '2026-12-01' }],
    apps: [{ activityId: 'old1', applicantKey: 'a' }, { activityId: 'next', applicantKey: 'd' }],
    adj: []
  };
  const keyOf = { acts: (k) => k.activityId, apps: (k) => `${k.activityId}/${k.applicantKey}`, adj: (k) => k.adjustmentId };
  return {
    tables, settings,
    send: async (cmd) => {
      const name = cmd.constructor.name;
      if (name === 'ScanCommand') return { Items: tables[cmd.input.TableName].map((x) => ({ ...x })) };
      if (name === 'BatchWriteCommand') {
        for (const [t, reqs] of Object.entries(cmd.input.RequestItems)) {
          const del = new Set(reqs.map((r) => keyOf[t](r.DeleteRequest.Key)));
          tables[t] = tables[t].filter((x) => !del.has(keyOf[t](x)));
        }
        return {};
      }
      if (name === 'GetCommand') return { Item: settings[cmd.input.Key.pk] };
      if (name === 'PutCommand') { settings[cmd.input.Item.pk] = cmd.input.Item; return {}; }
      throw new Error(name);
    }
  };
};
const NOW = Date.parse('2026-11-19T01:00:00Z');
const admin = (body) => ({ body: JSON.stringify(body), requestContext: { authorizer: { adminName: '회장' } } });
const tbl = { activities: 'acts', applications: 'apps', adjustments: 'adj', settings: 'settings' };
const fakeGateway = (fail = false) => {
  const calls = [];
  const gateway = async (action, payload) => { calls.push({ action, payload }); if (fail) throw new Error('창구 꺼짐'); return { ok: true }; };
  gateway.calls = calls;
  return gateway;
};
const GO = { confirm: '리셋', backupConfirmed: true };

test('지금 기수: 적어 둔 것이 없으면 12기, 이상한 값도 12기', async () => {
  assert.equal(DEFAULT_SEASON, 12);
  assert.equal(await loadSeason(fakeDb(), 'settings'), 12);
  assert.equal(await loadSeason(fakeDb({ [SEASON_PK]: { pk: SEASON_PK, season: 14 } }), 'settings'), 14);
  assert.equal(await loadSeason(fakeDb({ [SEASON_PK]: { pk: SEASON_PK, season: '열셋' } }), 'settings'), 12);
  assert.equal(await loadSeason(fakeDb(), undefined), 12);
});

test('미리보기는 지금 기수와 다음 기수를 알려 주고 아무것도 바꾸지 않는다', async () => {
  const db = fakeDb(); const gateway = fakeGateway();
  const r = JSON.parse((await createResetHandler(db, tbl, () => NOW, async () => {}, gateway)(admin({ dryRun: true }))).body);
  assert.deepEqual([r.season, r.nextSeason], [12, 13]);
  assert.equal(db.settings[SEASON_PK], undefined);
  assert.equal(gateway.calls.length, 0);
});

test('리셋하면 기수가 1 올라가고 아카이브에 새 기수 폴더를 만든다', async () => {
  const db = fakeDb(); const gateway = fakeGateway();
  const res = await createResetHandler(db, tbl, () => NOW, async () => {}, gateway)(admin({ ...GO, fromSeason: 12 }));
  const r = JSON.parse(res.body);
  assert.equal(res.statusCode, 200);
  assert.equal(db.settings[SEASON_PK].season, 13);
  assert.equal(db.settings[SEASON_PK].updatedBy, '회장');
  assert.deepEqual(gateway.calls, [{ action: 'ensureSeason', payload: { season: 13 } }]);
  assert.deepEqual([r.previousSeason, r.season, r.folderMade], [12, 13, true]);
  assert.match(r.message, /이제 13기예요\. 아카이브에 13기 폴더를 만들었어요/);
  assert.deepEqual(db.tables.acts.map((a) => a.activityId), ['next']);
});

test('폴더를 못 만들어도 리셋과 기수 올리기는 끝난다', async () => {
  const db = fakeDb({ [SEASON_PK]: { pk: SEASON_PK, season: 13 } });
  const res = await createResetHandler(db, tbl, () => NOW, async () => {}, fakeGateway(true))(admin({ ...GO, fromSeason: 13 }));
  const r = JSON.parse(res.body);
  assert.equal(res.statusCode, 200);
  assert.equal(db.settings[SEASON_PK].season, 14);
  assert.equal(r.folderMade, false);
  assert.match(r.message, /14기 폴더는 새 활동을 등록할 때 만들어져요/);
});

test('화면이 본 기수와 지금 기수가 다르면 거절한다(두 번 눌러 두 기수가 올라가지 않게)', async () => {
  const db = fakeDb({ [SEASON_PK]: { pk: SEASON_PK, season: 13 } }); const gateway = fakeGateway();
  const res = await createResetHandler(db, tbl, () => NOW, async () => {}, gateway)(admin({ ...GO, fromSeason: 12 }));
  assert.equal(res.statusCode, 409);
  assert.match(JSON.parse(res.body).message, /이미 13기/);
  assert.equal(db.settings[SEASON_PK].season, 13);
  assert.equal(db.tables.acts.length, 2);
  assert.equal(gateway.calls.length, 0);
});

test('창구를 부를 때마다 지금 기수를 함께 보낸다(요청에 기수가 있으면 그 값)', async () => {
  const db = fakeDb({
    [SETTINGS_PK]: { pk: SETTINGS_PK, url: 'https://script.google.com/macros/s/abc/exec', secret: 's'.repeat(32) },
    [SEASON_PK]: { pk: SEASON_PK, season: 13 }
  });
  const config = await loadGatewayConfig(db, 'settings');
  assert.equal(config.season, 13);
  const sent = [];
  const fetcher = async (url, options) => { sent.push(JSON.parse(options.body)); return { status: 200, json: async () => ({ ok: true }) }; };
  const call = createGateway(() => loadGatewayConfig(db, 'settings'), fetcher);
  await call('ensureFolder', { type: 'BUCKET', date: '2026-12-01', title: '송년 버킷' });
  await call('ensureSeason', { season: 14 });
  assert.equal(sent[0].season, 13);
  assert.equal(sent[0].action, 'ensureFolder');
  assert.equal(sent[1].season, 14);
});

// ---------- 기수별 신청 추이 ----------
import { SEASON_STATS_PK } from '../../admin-season-reset.mjs';
const statsEv = (method, body) => ({ httpMethod: method, resource: '/admin/season/stats', body: body ? JSON.stringify(body) : null, requestContext: { authorizer: { adminName: '회장' } } });

test('추이: 리셋 때 이번 기수 신청 건수(취소 · 대타 필요 빼고, 지난 활동만)를 남기고 다음 기수로', async () => {
  const db = fakeDb();
  db.tables.apps.push({ activityId: 'old1', applicantKey: 'z1', status: 'CANCELLED' }, { activityId: 'old1', applicantKey: 'z2', status: 'REPLACEMENT_NEEDED' });
  const h = createResetHandler(db, tbl, () => NOW, async () => {});
  const before = JSON.parse((await h(statsEv('GET'))).body);
  assert.equal(before.season, 12);
  assert.equal(before.current, db.tables.apps.filter((a) => !['CANCELLED', 'REPLACEMENT_NEEDED'].includes(a.status)).length);
  assert.deepEqual(before.history, []);
  const res = JSON.parse((await h({ ...admin({ confirm: '리셋', backupConfirmed: true }) })).body);
  const pastCounted = 1; // old1 의 a (취소 · 대타 필요 2건 제외, 앞으로의 활동 next 는 다음 기수 몫)
  assert.equal(res.seasonTotal, pastCounted);
  assert.equal(db.settings[SEASON_STATS_PK].totals[12].total, pastCounted);
  const after = JSON.parse((await h(statsEv('GET'))).body);
  assert.equal(after.season, 13);
  assert.deepEqual(after.history.map((r) => [r.season, r.total, r.source]), [[12, pastCounted, 'reset']]);
  assert.equal(after.current, db.tables.apps.length); // 남은 'next' 신청이 13기 몫
});

test('추이: 지난 기수 숫자를 손으로 넣고 고치고 지우기 — 지금 기수 이후는 거절', async () => {
  const db = fakeDb(); const h = createResetHandler(db, tbl, () => NOW, async () => {});
  assert.equal((await h(statsEv('PUT', { season: 12, total: 5 }))).statusCode, 400); // 지금 기수(12)
  assert.equal((await h(statsEv('PUT', { season: 11, total: -1 }))).statusCode, 400);
  let r = JSON.parse((await h(statsEv('PUT', { season: 11, total: 518 }))).body);
  assert.deepEqual(r.history.map((x) => [x.season, x.total, x.source]), [[11, 518, 'manual']]);
  r = JSON.parse((await h(statsEv('PUT', { season: 11, total: null }))).body);
  assert.deepEqual(r.history, []);
});

test('추이: 공개 GET /stats/seasons 는 로그인 없이 기수별 합계 숫자만(누가 · 언제 고쳤는지는 빼고), PUT 은 못 한다', async () => {
  const db = fakeDb(); const h = createResetHandler(db, tbl, () => NOW, async () => {});
  await h(statsEv('PUT', { season: 11, total: 518 }));
  const pub = (method) => h({ httpMethod: method, resource: '/stats/seasons', body: method === 'PUT' ? JSON.stringify({ season: 10, total: 1 }) : null, requestContext: {} });
  const r = await pub('GET');
  assert.equal(r.statusCode, 200);
  const body = JSON.parse(r.body);
  assert.deepEqual(Object.keys(body).sort(), ['current', 'history', 'season']);
  assert.deepEqual(body.history, [{ season: 11, total: 518 }]);
  assert.equal(body.current, db.tables.apps.filter((a) => !['CANCELLED', 'REPLACEMENT_NEEDED'].includes(a.status)).length);
  assert.equal((await pub('PUT')).statusCode, 401);
  assert.equal(db.settings[SEASON_STATS_PK].totals[10], undefined);
});
