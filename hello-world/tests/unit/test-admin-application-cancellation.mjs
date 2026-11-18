import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createAdminApplicationCancellationHandler } from '../../admin-application-cancellation.mjs';

const application = (overrides = {}) => ({
  activityId: 'ACT-TEST-001',
  applicantKey: 'MEMBER#홍길동#KEY',
  applicationId: 'application-1',
  applicantRole: 'MEMBER',
  name: '홍길동',
  status: 'CONFIRMED',
  createdAt: '2026-07-21T01:00:00.000Z',
  ...overrides
});

const event = (overrides = {}) => ({
  body: JSON.stringify({
    activityId: 'ACT-TEST-001',
    applicantKey: 'MEMBER#홍길동#KEY',
    applicationId: 'application-1',
    ...overrides
  }),
  requestContext: { authorizer: { claims: { email: 'admin@example.com' } } }
});

const handlerWith = (client) => createAdminApplicationCancellationHandler(
  client,
  'club-activities-dev',
  'club-applications-dev',
  () => new Date('2026-07-21T08:00:00.000Z')
);

describe('POST /admin/applications/cancel', () => {
  it('확정자를 취소하고 첫 번째 대기자를 자동 승격한다', async () => {
    const waiting = application({
      applicantKey: 'MEMBER#김대기#KEY',
      applicationId: 'application-2',
      name: '김대기',
      status: 'WAITLISTED',
      createdAt: '2026-07-21T02:00:00.000Z'
    });
    const commands = [];
    const client = {
      send: async (command) => {
        commands.push(command);
        if (command.constructor.name === 'GetCommand') return { Item: application() };
        if (command.constructor.name === 'QueryCommand') return { Items: [waiting] };
        return {};
      }
    };

    const result = await handlerWith(client)(event());
    const body = JSON.parse(result.body);
    const transaction = commands[2].input.TransactItems;

    assert.equal(result.statusCode, 200);
    assert.equal(body.promotedWaitingApplicant, true);
    assert.equal(transaction[0].Update.ExpressionAttributeValues[':adminEmail'], 'admin@example.com');
    assert.equal(transaction[1].Update.ExpressionAttributeValues[':confirmed'], 'CONFIRMED');
  });

  it('대기자가 없으면 대타 필요로 전환하고 확정 인원을 줄인다', async () => {
    const commands = [];
    const client = {
      send: async (command) => {
        commands.push(command);
        if (command.constructor.name === 'GetCommand') return { Item: application() };
        if (command.constructor.name === 'QueryCommand') return { Items: [] };
        return {};
      }
    };

    const result = await handlerWith(client)(event());
    const transaction = commands[2].input.TransactItems;

    assert.equal(result.statusCode, 200);
    assert.equal(JSON.parse(result.body).status, 'REPLACEMENT_NEEDED');
    assert.equal(transaction[0].Update.ExpressionAttributeValues[':replacementNeeded'], 'REPLACEMENT_NEEDED');
    assert.equal(transaction[1].Update.ExpressionAttributeNames['#count'], 'confirmedCount');
  });

  it('대기 신청은 취소하고 대기 인원만 줄인다', async () => {
    const commands = [];
    const client = {
      send: async (command) => {
        commands.push(command);
        if (command.constructor.name === 'GetCommand') {
          return { Item: application({ status: 'WAITLISTED' }) };
        }
        return {};
      }
    };

    const result = await handlerWith(client)(event());
    const transaction = commands[1].input.TransactItems;

    assert.equal(result.statusCode, 200);
    assert.equal(JSON.parse(result.body).status, 'CANCELLED');
    assert.match(transaction[1].Update.UpdateExpression, /memberWaitlistCount/);
  });

  it('신청 식별자가 다르면 변경하지 않는다', async () => {
    const client = { send: async () => ({ Item: application() }) };
    const result = await handlerWith(client)(event({ applicationId: 'wrong-id' }));

    assert.equal(result.statusCode, 404);
  });

  it('잘못된 요청은 DynamoDB 호출 전에 거부한다', async () => {
    const client = { send: async () => { throw new Error('호출하면 안 됩니다'); } };
    const result = await handlerWith(client)(event({ activityId: 'wrong' }));

    assert.equal(result.statusCode, 400);
  });
});
