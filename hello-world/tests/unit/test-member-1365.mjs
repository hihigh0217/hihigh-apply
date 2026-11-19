import assert from 'node:assert/strict';
import test from 'node:test';
import { normalize1365, require1365ForVolunteer } from '../../member-1365.mjs';
import { createApplicationHandler } from '../../application.mjs';

const MEMBER = 'a'.repeat(32);
const fakeClient = ({ type = 'VOLUNTEER', saved = null } = {}) => {
  const updates = [];
  return {
    updates,
    send: async (cmd) => {
      const n = cmd.constructor.name;
      if (n === 'GetCommand' && cmd.input.TableName === 'acts') return { Item: { type } };
      if (n === 'GetCommand' && cmd.input.TableName === 'members') return { Item: saved ? { id1365: saved } : { memberId: MEMBER } };
      if (n === 'UpdateCommand') { updates.push(cmd.input); return {}; }
      throw new Error('unexpected ' + n);
    }
  };
};

test('1365 아이디 정리: 앞뒤 공백 · 보이지 않는 글자 제거, 빈칸 · 41자 이상은 거절', () => {
  assert.equal(normalize1365('  abc123​ '), 'abc123');
  assert.equal(normalize1365(''), null);
  assert.equal(normalize1365('   '), null);
  assert.equal(normalize1365('x'.repeat(41)), null);
  assert.equal(normalize1365(123), null);
  assert.equal(normalize1365('아무거나'), '아무거나', '형식은 검사하지 않음');
});

test('첫 봉사 신청: 아이디 없으면 막고(need1365), 적으면 명단에 저장', async () => {
  const c1 = fakeClient();
  const blocked = await require1365ForVolunteer({ client: c1, membersTable: 'members', activitiesTable: 'acts', memberId: MEMBER, activityId: 'ACT-1', given: '' });
  assert.equal(blocked.status, 400);
  assert.equal(blocked.body.need1365, true);
  assert.equal(c1.updates.length, 0);
  const c2 = fakeClient();
  assert.equal(await require1365ForVolunteer({ client: c2, membersTable: 'members', activitiesTable: 'acts', memberId: MEMBER, activityId: 'ACT-1', given: ' hh1365 ' }), null);
  assert.equal(c2.updates[0].ExpressionAttributeValues[':v'], 'hh1365');
  assert.equal(c2.updates[0].Key.memberId, MEMBER);
});

test('이미 아이디가 있거나 버킷 활동이면 묻지도 저장하지도 않음', async () => {
  const c1 = fakeClient({ saved: 'old' });
  assert.equal(await require1365ForVolunteer({ client: c1, membersTable: 'members', activitiesTable: 'acts', memberId: MEMBER, activityId: 'ACT-1', given: 'new' }), null);
  assert.equal(c1.updates.length, 0);
  const c2 = fakeClient({ type: 'BUCKET' });
  assert.equal(await require1365ForVolunteer({ client: c2, membersTable: 'members', activitiesTable: 'acts', memberId: MEMBER, activityId: 'ACT-1' }), null);
  assert.equal(c2.updates.length, 0);
});

test('신청 핸들러: 첫 봉사 신청에 아이디가 없으면 신청을 만들지 않고 400', async () => {
  const sent = [];
  const client = { send: async (cmd) => {
    sent.push(cmd.constructor.name);
    if (cmd.constructor.name === 'GetCommand' && cmd.input.TableName === 'acts') return { Item: { type: 'VOLUNTEER' } };
    if (cmd.constructor.name === 'GetCommand' && cmd.input.TableName === 'members') return { Item: { memberId: MEMBER } };
    return {};
  } };
  const h = createApplicationHandler(client, 'acts', 'apps', () => new Date(), () => 'uuid', () => 'salt', 'members', 'acts');
  const res = await h({ body: JSON.stringify({ activityId: 'ACT-TEST-1', applicantRole: 'MEMBER' }), requestContext: { authorizer: { memberId: MEMBER, memberName: '김성현', memberSecret: 'm:x' } } });
  assert.equal(res.statusCode, 400);
  assert.equal(JSON.parse(res.body).need1365, true);
  assert.ok(!sent.includes('TransactWriteCommand'), '신청은 만들어지지 않음');
});
