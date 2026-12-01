import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import {
  DynamoDBDocumentClient,
  GetCommand,
  QueryCommand,
  TransactWriteCommand
} from '@aws-sdk/lib-dynamodb';
import { createPromotionNotifier } from './promotion-notify.mjs';

const dynamo = DynamoDBDocumentClient.from(new DynamoDBClient({}));

const jsonResponse = (statusCode, body) => ({
  statusCode,
  headers: {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*'
  },
  body: JSON.stringify(body)
});

const parseRequest = (event) => {
  try {
    const rawBody = event?.isBase64Encoded
      ? Buffer.from(event.body || '', 'base64').toString('utf8')
      : event?.body;
    const body = typeof rawBody === 'string' ? JSON.parse(rawBody) : rawBody;
    const activityId = String(body?.activityId || '').trim().toUpperCase();
    const applicantKey = String(body?.applicantKey || '').trim();
    const applicationId = String(body?.applicationId || '').trim();

    if (!/^ACT-[A-Z0-9-]{3,80}$/.test(activityId)) {
      return { error: '올바른 활동 ID가 아닙니다.' };
    }
    if (!applicantKey || applicantKey.length > 300 || !applicationId || applicationId.length > 100) {
      return { error: '올바른 신청 정보가 아닙니다.' };
    }

    return { value: { activityId, applicantKey, applicationId } };
  } catch {
    return { error: '요청 본문은 올바른 JSON 형식이어야 합니다.' };
  }
};

const findEarliestWaitlistedMember = async (documentClient, applicationsTable, activityId) => {
  const waiting = [];
  let lastEvaluatedKey;

  do {
    const result = await documentClient.send(new QueryCommand({
      TableName: applicationsTable,
      KeyConditionExpression: 'activityId = :activityId',
      FilterExpression: 'applicantRole = :member AND #status = :waitlisted',
      ExpressionAttributeNames: { '#status': 'status' },
      ExpressionAttributeValues: {
        ':activityId': activityId,
        ':member': 'MEMBER',
        ':waitlisted': 'WAITLISTED'
      },
      ConsistentRead: true,
      ExclusiveStartKey: lastEvaluatedKey
    }));
    waiting.push(...(result.Items || []));
    lastEvaluatedKey = result.LastEvaluatedKey;
  } while (lastEvaluatedKey);

  return waiting.sort((a, b) =>
    String(a.createdAt || '').localeCompare(String(b.createdAt || ''))
    || String(a.applicationId || '').localeCompare(String(b.applicationId || ''))
  )[0];
};

const applicationCondition = 'applicationId = :applicationId AND #status = :expectedStatus';
const applicationNames = { '#status': 'status' };

const adminAuditValues = (application, expectedStatus, cancelledAt, adminEmail) => ({
  ':applicationId': application.applicationId,
  ':expectedStatus': expectedStatus,
  ':cancelledAt': cancelledAt,
  ':adminEmail': adminEmail,
  ':adminSource': 'ADMIN'
});

const cancelWaitlistedTransaction = ({
  activitiesTable,
  applicationsTable,
  application,
  cancelledAt,
  adminEmail
}) => new TransactWriteCommand({
  TransactItems: [
    {
      Update: {
        TableName: applicationsTable,
        Key: { activityId: application.activityId, applicantKey: application.applicantKey },
        UpdateExpression: 'SET #status = :cancelled, cancelledAt = :cancelledAt, cancelledByAdmin = :adminEmail, cancellationSource = :adminSource',
        ConditionExpression: applicationCondition,
        ExpressionAttributeNames: applicationNames,
        ExpressionAttributeValues: {
          ...adminAuditValues(application, 'WAITLISTED', cancelledAt, adminEmail),
          ':cancelled': 'CANCELLED'
        }
      }
    },
    {
      Update: {
        TableName: activitiesTable,
        Key: { activityId: application.activityId },
        UpdateExpression: 'SET memberWaitlistCount = memberWaitlistCount - :one',
        ConditionExpression: 'memberWaitlistCount >= :one',
        ExpressionAttributeValues: { ':one': 1 }
      }
    }
  ]
});

const cancelAndPromoteTransaction = ({
  activitiesTable,
  applicationsTable,
  application,
  replacement,
  cancelledAt,
  adminEmail
}) => new TransactWriteCommand({
  TransactItems: [
    {
      Update: {
        TableName: applicationsTable,
        Key: { activityId: application.activityId, applicantKey: application.applicantKey },
        UpdateExpression: 'SET #status = :cancelled, cancelledAt = :cancelledAt, cancelledByAdmin = :adminEmail, cancellationSource = :adminSource',
        ConditionExpression: applicationCondition,
        ExpressionAttributeNames: applicationNames,
        ExpressionAttributeValues: {
          ...adminAuditValues(application, 'CONFIRMED', cancelledAt, adminEmail),
          ':cancelled': 'CANCELLED'
        }
      }
    },
    {
      Update: {
        TableName: applicationsTable,
        Key: { activityId: replacement.activityId, applicantKey: replacement.applicantKey },
        UpdateExpression: 'SET #status = :confirmed, promotedAt = :promotedAt',
        ConditionExpression: applicationCondition,
        ExpressionAttributeNames: applicationNames,
        ExpressionAttributeValues: {
          ':applicationId': replacement.applicationId,
          ':expectedStatus': 'WAITLISTED',
          ':confirmed': 'CONFIRMED',
          ':promotedAt': cancelledAt
        }
      }
    },
    {
      Update: {
        TableName: activitiesTable,
        Key: { activityId: application.activityId },
        UpdateExpression: 'SET memberWaitlistCount = memberWaitlistCount - :one',
        ConditionExpression: 'memberWaitlistCount >= :one AND confirmedCount >= :one',
        ExpressionAttributeValues: { ':one': 1 }
      }
    }
  ]
});

const cancelWithVacancyTransaction = ({
  activitiesTable,
  applicationsTable,
  application,
  cancelledAt,
  adminEmail
}) => {
  const countField = application.applicantRole === 'MEMBER' ? 'confirmedCount' : 'reporterCount';

  return new TransactWriteCommand({
    TransactItems: [
      {
        Update: {
          TableName: applicationsTable,
          Key: { activityId: application.activityId, applicantKey: application.applicantKey },
          UpdateExpression: 'SET #status = :replacementNeeded, cancelledAt = :cancelledAt, cancelledByAdmin = :adminEmail, cancellationSource = :adminSource',
          ConditionExpression: applicationCondition,
          ExpressionAttributeNames: applicationNames,
          ExpressionAttributeValues: {
            ...adminAuditValues(application, 'CONFIRMED', cancelledAt, adminEmail),
            ':replacementNeeded': 'REPLACEMENT_NEEDED'
          }
        }
      },
      {
        Update: {
          TableName: activitiesTable,
          Key: { activityId: application.activityId },
          UpdateExpression: 'SET #count = #count - :one',
          ConditionExpression: '#count >= :one',
          ExpressionAttributeNames: { '#count': countField },
          ExpressionAttributeValues: { ':one': 1 }
        }
      }
    ]
  });
};

export const createAdminApplicationCancellationHandler = (
  documentClient = dynamo,
  activitiesTable = process.env.ACTIVITIES_TABLE,
  applicationsTable = process.env.APPLICATIONS_TABLE,
  now = () => new Date(),
  notifyPromoted = createPromotionNotifier({ client: documentClient }) // 대기 → 확정 푸시(실패해도 취소는 성공)
) => async (event) => {
  if (!activitiesTable || !applicationsTable) {
    return jsonResponse(500, { message: '서버 설정 오류가 발생했습니다.' });
  }

  const parsed = parseRequest(event);
  if (parsed.error) return jsonResponse(400, { message: parsed.error });
  const { activityId, applicantKey, applicationId } = parsed.value;
  const adminEmail = event?.requestContext?.authorizer?.adminName || event?.requestContext?.authorizer?.claims?.email || 'unknown';

  try {
    const result = await documentClient.send(new GetCommand({
      TableName: applicationsTable,
      Key: { activityId, applicantKey },
      ConsistentRead: true
    }));
    const application = result.Item;

    if (!application || application.applicationId !== applicationId) {
      return jsonResponse(404, { message: '신청 내역을 찾을 수 없습니다.' });
    }
    if (['CANCELLED', 'REPLACEMENT_NEEDED'].includes(application.status)) {
      return jsonResponse(200, {
        message: application.status === 'CANCELLED'
          ? '이미 취소 처리된 신청입니다.'
          : '이미 취소되어 대타 모집이 필요한 신청입니다.',
        status: application.status,
        alreadyCancelled: true
      });
    }

    const cancelledAt = now().toISOString();

    if (application.status === 'WAITLISTED') {
      if (application.applicantRole !== 'MEMBER') {
        return jsonResponse(409, { message: '처리할 수 없는 대기 신청입니다.' });
      }
      await documentClient.send(cancelWaitlistedTransaction({
        activitiesTable,
        applicationsTable,
        application,
        cancelledAt,
        adminEmail
      }));
      return jsonResponse(200, {
        message: `${application.name}님의 대기 신청을 임원진 권한으로 취소했습니다.`,
        status: 'CANCELLED'
      });
    }

    if (application.status !== 'CONFIRMED') {
      return jsonResponse(409, { message: '현재 상태에서는 신청을 취소할 수 없습니다.' });
    }

    const replacement = application.applicantRole === 'MEMBER'
      ? await findEarliestWaitlistedMember(documentClient, applicationsTable, activityId)
      : undefined;

    if (replacement) {
      await documentClient.send(cancelAndPromoteTransaction({
        activitiesTable,
        applicationsTable,
        application,
        replacement,
        cancelledAt,
        adminEmail
      }));
      await notifyPromoted(activityId, [replacement]);
      return jsonResponse(200, {
        message: `${application.name}님의 신청을 취소하고 첫 번째 대기자를 자동 확정했습니다.`,
        status: 'CANCELLED',
        promotedWaitingApplicant: true
      });
    }

    await documentClient.send(cancelWithVacancyTransaction({
      activitiesTable,
      applicationsTable,
      application,
      cancelledAt,
      adminEmail
    }));
    return jsonResponse(200, {
      message: `${application.name}님의 신청을 취소했습니다. 대기자가 없어 대타 모집이 필요합니다.`,
      status: 'REPLACEMENT_NEEDED',
      replacementNeeded: true
    });
  } catch (error) {
    if (error?.name === 'TransactionCanceledException') {
      return jsonResponse(409, {
        message: '다른 신청이 동시에 변경되었습니다. 새로고침한 뒤 다시 시도해 주세요.'
      });
    }
    console.error('Failed to cancel application as admin', {
      name: error.name,
      message: error.message,
      activityId,
      applicationId
    });
    return jsonResponse(500, { message: '신청 취소 처리 중 오류가 발생했습니다.' });
  }
};

export const lambdaHandler = createAdminApplicationCancellationHandler();
