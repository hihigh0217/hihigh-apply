import assert from 'node:assert/strict';
import { it } from 'node:test';
import { createAdjustmentsHandler } from '../../admin-adjustments.mjs';
import { createAdminMonthlyStatsHandler } from '../../admin-monthly-stats.mjs';
const id = 'a1111111-1111-4111-8111-111111111111';
const event = (body, method = 'POST') => ({ httpMethod: method, body: JSON.stringify(body), requestContext: { authorizer: { claims: { sub: 'admin-id', email: 'admin@example.com' } } } });
const now = () => new Date('2026-11-17T12:00:00Z');
it('관리자만 유효한 보정 기록을 저장하고 처리자를 기록한다', async () => {
  let input;
  const handler = createAdjustmentsHandler({ send: async (command) => { input = command.input; return {}; } }, 'adjustments', now);
  const body = { adjustmentId: id, name: ' 김성현 ', activityDate: '2026-11-01', count: 2, reason: 'OT 참여 인정' };
  assert.equal((await handler({ body: JSON.stringify(body) })).statusCode, 401);
  assert.equal((await handler(event(body))).statusCode, 201);
  assert.equal(input.Item.name, '김성현');
  assert.equal(input.Item.createdBy, 'admin@example.com');
  assert.equal((await handler(event({ ...body, count: 0 }))).statusCode, 400);
  assert.equal((await handler(event({ ...body, activityDate: '2026-02-30' }))).statusCode, 400);
});
it('보정 취소는 기록을 보존하고 취소 처리자와 시각을 남긴다', async () => {
  let input;
  const handler = createAdjustmentsHandler({ send: async (command) => { input = command.input; return {}; } }, 'adjustments', now);
  assert.equal((await handler(event({ adjustmentId: id }, 'DELETE'))).statusCode, 200);
  assert.equal(input.ExpressionAttributeValues[':cancelled'], 'CANCELLED');
  assert.equal(input.ExpressionAttributeValues[':admin'], 'admin@example.com');
});
it('누적 집계에 보정을 합산하며 취소 기록 및 기간 밖 기록을 제외하고 월간 MVP는 유지한다', async () => {
  const db = { send: async (command) => ({ Items: command.input.TableName === 'activities'
    ? [{ activityId: 'ACT-001', activityDate: '2026-11-01', startTime: '10:00' }]
    : command.input.TableName === 'applications'
      ? [{ activityId: 'ACT-001', name: '김성현', status: 'CONFIRMED' }]
      : [
          { name: '김성현', count: 2, activityDate: '2026-11-02', status: 'ACTIVE', createdAt: '2026-11-02' },
          { name: '김성현', count: 9, activityDate: '2026-11-03', status: 'CANCELLED', createdAt: '2026-11-03' },
          { name: '김성현', count: 9, activityDate: '2026-10-03', status: 'ACTIVE', createdAt: '2026-10-03' },
          { name: '새부원', count: 1, activityDate: '2026-11-02', status: 'ACTIVE', createdAt: '2026-11-02' }
        ] }) };
  const handler = createAdminMonthlyStatsHandler(db, 'activities', 'applications', now, 'adjustments');
  const total = JSON.parse((await handler({ queryStringParameters: { mode: 'total', startDate: '2026-11-01' } })).body);
  assert.equal(total.leaderboard[0].count, 3);
  assert.equal(total.leaderboard[0].siteCount, 1);
  assert.equal(total.leaderboard[0].manualCount, 2);
  assert.equal(total.leaderboard[1].name, '새부원');
  const monthly = JSON.parse((await handler({ queryStringParameters: { month: '2026-11' } })).body);
  assert.equal(monthly.leaderboard[0].count, 1);
  assert.equal(monthly.leaderboard.length, 1);
});
