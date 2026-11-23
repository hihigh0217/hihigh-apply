// 신청 현황 블라인드: 이름 비공개 · 인원 수 비공개(부원 · 기자단 화면만)
import assert from 'node:assert/strict';
import test from 'node:test';
import { publicActivity } from '../../app.mjs';
import { createPublicApplicationsHandler } from '../../public-applications.mjs';

const base = { activityId: 'ACT-1', name: '연탄', type: 'VOLUNTEER', activityDate: '2026-12-01', startTime: '10:00', place: '중계', memberCapacity: 10, reporterCapacity: 2, confirmedCount: 10, reporterCount: 1, publicStatus: 'PUBLIC', memberOpenAt: '2026-11-20T13:00:00Z' };

test('인원 수 비공개면 정원 · 신청 수를 보내지 않고 꽉 찼는지만', () => {
  const open = publicActivity(base);
  assert.equal(open.confirmedCount, 10);
  assert.equal(open.hideCount, false);
  const hidden = publicActivity({ ...base, hideCount: true });
  assert.equal(hidden.confirmedCount, undefined);
  assert.equal(hidden.memberCapacity, undefined);
  assert.equal(hidden.reporterCount, undefined);
  assert.equal(hidden.memberFull, true);
  assert.equal(hidden.reporterFull, false);
  assert.deepEqual(Object.keys(hidden).filter((k) => /Capacity|^confirmedCount$|^reporterCount$/.test(k)), []);
});

const roster = (activity) => createPublicApplicationsHandler({
  send: async (cmd) => cmd.constructor.name === 'GetCommand'
    ? { Item: { ...base, ...activity } }
    : { Items: [{ applicantRole: 'MEMBER', name: '김확정', status: 'CONFIRMED', createdAt: '1' }, { applicantRole: 'MEMBER', name: '박대기', status: 'WAITLISTED', createdAt: '2' }] }
}, 'acts', 'apps')({ pathParameters: { activityId: 'ACT-1' }, queryStringParameters: { applicantRole: 'MEMBER' } });

test('이름 비공개면 명단 대신 인원만, 인원 비공개면 둘 다 숨김', async () => {
  let body = JSON.parse((await roster({ hideNames: true })).body);
  assert.equal(body.hidden, 'NAMES');
  assert.equal(body.confirmedCount, 1);
  assert.equal(body.waitlistCount, 1);
  assert.ok(!JSON.stringify(body).includes('김확정'));
  body = JSON.parse((await roster({ hideCount: true })).body);
  assert.equal(body.hidden, 'COUNT');
  assert.equal(body.confirmedCount, undefined);
  body = JSON.parse((await roster({})).body);
  assert.deepEqual(body.confirmed, [{ name: '김확정' }]);
});
