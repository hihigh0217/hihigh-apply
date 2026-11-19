import assert from 'node:assert/strict';
import test from 'node:test';
import { createHandler, todayKst } from '../../admin-season-reset.mjs';

const fakeDb = () => {
  const tables = {
    acts: [{ activityId: 'old1', activityDate: '2026-10-01' }, { activityId: 'old2', activityDate: '2026-11-18' }, { activityId: 'today', activityDate: '2026-11-19' }, { activityId: 'next', activityDate: '2026-12-01' }],
    apps: [{ activityId: 'old1', applicantKey: 'a' }, { activityId: 'old1', applicantKey: 'b' }, { activityId: 'old2', applicantKey: 'c' }, { activityId: 'next', applicantKey: 'd' }],
    adj: [{ adjustmentId: 'x1' }, { adjustmentId: 'x2' }]
  };
  const keyOf = { acts: (k) => k.activityId, apps: (k) => `${k.activityId}/${k.applicantKey}`, adj: (k) => k.adjustmentId };
  return {
    tables,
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
      throw new Error(name);
    }
  };
};
const NOW = Date.parse('2026-11-19T01:00:00Z'); // 한국 시간 11/19 10:00
const admin = (body) => ({ body: JSON.stringify(body), requestContext: { authorizer: { adminName: '회장' } } });
const tbl = { activities: 'acts', applications: 'apps', adjustments: 'adj' };

test('오늘(한국 시간) 날짜', () => { assert.equal(todayKst(Date.parse('2026-11-18T15:30:00Z')), '2026-11-19'); });

test('미리보기는 지우지 않고 개수만, 오늘 · 이후 활동은 남김', async () => {
  const db = fakeDb(); const h = createHandler(db, tbl, () => NOW, async () => {});
  const r = JSON.parse((await h(admin({ dryRun: true }))).body);
  assert.deepEqual([r.activities, r.applications, r.adjustments, r.keepActivities], [2, 3, 2, 2]);
  assert.equal(db.tables.apps.length, 4);
});

test('확인 문구 · 백업 확인이 없으면 거절, 있으면 지난 활동 · 그 신청 · 보정만 삭제', async () => {
  const db = fakeDb(); const h = createHandler(db, tbl, () => NOW, async () => {});
  assert.equal((await h(admin({ confirm: '리셋' }))).statusCode, 400);
  assert.equal((await h(admin({ confirm: '네', backupConfirmed: true }))).statusCode, 400);
  assert.equal((await h({ body: '{}' })).statusCode, 401);
  const res = await h(admin({ confirm: '리셋', backupConfirmed: true }));
  assert.equal(res.statusCode, 200);
  assert.deepEqual(db.tables.acts.map((a) => a.activityId), ['today', 'next']);
  assert.deepEqual(db.tables.apps.map((a) => a.applicantKey), ['d']);
  assert.equal(db.tables.adj.length, 0);
});
