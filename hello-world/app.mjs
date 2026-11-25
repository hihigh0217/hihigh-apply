import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, ScanCommand } from '@aws-sdk/lib-dynamodb';
import { newestActivityFirst } from './activity-order.mjs';

const dynamo = DynamoDBDocumentClient.from(new DynamoDBClient({}));

const jsonResponse = (statusCode, body) => ({
  statusCode,
  headers: {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*'
  },
  body: JSON.stringify(body)
});

// 부원 · 기자단 화면용 활동. 인원 수 비공개면 정원 · 신청 수를 보내지 않고 '꽉 찼는지'만 보낸다(대기 신청 안내용)
export const publicActivity = (activity) => {
  const hideCount = activity.hideCount === true;
  const memberCount = activity.confirmedCount || 0;
  const reporterCount = activity.reporterCount || 0;
  return {
    activityId: activity.activityId,
    name: activity.name,
    type: activity.type,
    activityDate: activity.activityDate,
    startTime: activity.startTime,
    place: activity.place,
    memberOpenAt: activity.memberOpenAt,
    publicStatus: activity.publicStatus,
    memberRecruitmentStatus: activity.memberRecruitmentStatus || 'OPEN',
    reporterRecruitmentStatus: activity.reporterRecruitmentStatus || 'OPEN',
    fee: activity.fee || 0,
    hideNames: activity.hideNames === true,
    hideCount,
    // 사진 올리기(FN-S13): 기자단 목록은 올린 것이 없고 임원진이 내리지 않은 활동을 날짜가 지나도 보여 준다
    mediaCount: activity.mediaCount || 0,
    mediaWaived: activity.mediaWaived === true,
    mediaFirstAt: activity.mediaFirstAt || null, // 처음 사진을 올린 때 — 화면이 30일 동안 기자단 목록에 남긴다
    ...(hideCount
      ? { memberFull: memberCount >= (activity.memberCapacity || 0), reporterFull: reporterCount >= (activity.reporterCapacity || 0) }
      : { memberCapacity: activity.memberCapacity, reporterCapacity: activity.reporterCapacity, confirmedCount: memberCount, reporterCount })
  };
};

export const createHandler = (
  documentClient = dynamo,
  tableName = process.env.ACTIVITIES_TABLE
) => async () => {
  if (!tableName) {
    console.error('ACTIVITIES_TABLE environment variable is missing');
    return jsonResponse(500, { message: '서버 설정 오류가 발생했습니다.' });
  }

  try {
    const activities = [];
    let lastEvaluatedKey;

    do {
      const result = await documentClient.send(new ScanCommand({
        TableName: tableName,
        ExclusiveStartKey: lastEvaluatedKey,
        FilterExpression: '#publicStatus = :publicStatus AND (attribute_not_exists(#activityStatus) OR #activityStatus <> :cancelled)',
        ExpressionAttributeNames: {
          '#publicStatus': 'publicStatus',
          '#activityStatus': 'activityStatus'
        },
        ExpressionAttributeValues: {
          ':publicStatus': 'PUBLIC',
          ':cancelled': 'CANCELLED'
        }
      }));

      activities.push(...(result.Items || []));
      lastEvaluatedKey = result.LastEvaluatedKey;
    } while (lastEvaluatedKey);

    const publicActivities = activities
      .sort(newestActivityFirst)
      .map((activity) => publicActivity(activity));

    return jsonResponse(200, {
      count: publicActivities.length,
      activities: publicActivities
    });
  } catch (error) {
    console.error('Failed to load activities', {
      name: error.name,
      message: error.message
    });
    return jsonResponse(500, { message: '활동 목록을 불러오지 못했습니다.' });
  }
};

export const lambdaHandler = createHandler();
