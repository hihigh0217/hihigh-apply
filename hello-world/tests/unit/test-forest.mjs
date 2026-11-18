import assert from 'node:assert/strict';
import test from 'node:test';
import { buildForest, createHandler } from '../../forest.mjs';

const NOW = Date.parse('2026-11-18T12:00:00+09:00');
const acts = [
  { activityId: 'A1', activityDate: '2026-11-01', startTime: '10:00' },
  { activityId: 'A2', activityDate: '2026-11-08', startTime: '10:00' },
  { activityId: 'A3', activityDate: '2026-11-30', startTime: '10:00' }, // 아직 안 함
  { activityId: 'A4', activityDate: '2026-11-02', startTime: '10:00', activityStatus: 'CANCELLED' }
];
const members = [{ memberId: 'm1', name: '가나' }, { memberId: 'm2', name: '다라' }, { memberId: 'm3', name: '마바' }];
const apps = [
  { activityId: 'A1', memberId: 'm1', status: 'CONFIRMED' },
  { activityId: 'A1', memberId: 'm1', status: 'CONFIRMED' }, // 기자단으로 또 신청 → 1회
  { activityId: 'A2', memberId: 'm1', status: 'CONFIRMED' },
  { activityId: 'A1', memberId: 'm2', status: 'CONFIRMED', attendanceStatus: 'ABSENT' },
  { activityId: 'A2', memberId: 'm2', status: 'CONFIRMED' },
  { activityId: 'A3', memberId: 'm2', status: 'CONFIRMED' },
  { activityId: 'A4', memberId: 'm3', status: 'CONFIRMED' },
  { activityId: 'A2', memberId: 'm3', status: 'CANCELLED' },
  { activityId: 'A2', status: 'CONFIRMED' } // 로그인 전 신청(memberId 없음)은 안 셈
];

test('참여 횟수 · 같은 횟수는 같은 순위', () => {
  const rows = buildForest({ members, applications: apps, activities: acts, now: NOW });
  assert.deepEqual(rows.map((r) => [r.name, r.count, r.rank]), [['가나', 2, 1], ['다라', 1, 2], ['마바', 0, 3]]);
});

test('핸들러: 부원 번호는 응답에 없고 내 줄에만 me 표시', async () => {
  const data = { members, apps, acts };
  const client = { send: async (cmd) => ({ Items: cmd.input.TableName === 'mem' ? data.members : cmd.input.TableName === 'app' ? data.apps : data.acts }) };
  const h = createHandler(client, { members: 'mem', applications: 'app', activities: 'act' }, () => NOW);
  assert.equal((await h({ requestContext: { authorizer: {} } })).statusCode, 401);
  const res = await h({ requestContext: { authorizer: { memberId: 'm2' } } });
  const body = JSON.parse(res.body);
  assert.ok(!res.body.includes('m1') && !res.body.includes('memberId'));
  assert.deepEqual(body.members.filter((r) => r.me).map((r) => r.name), ['다라']);
});

test('쉬는 중인 부원은 나무숲에서 빠짐', () => {
  const rows = buildForest({ members: [{ memberId: 'a', name: '가' }, { memberId: 'b', name: '나', memberStatus: 'RESTING' }], applications: [], activities: [], now: 0 });
  assert.deepEqual(rows.map((r) => r.name), ['가']);
});
