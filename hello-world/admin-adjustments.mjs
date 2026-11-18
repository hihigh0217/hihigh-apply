import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, PutCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
const client = DynamoDBDocumentClient.from(new DynamoDBClient({}));
const response = (statusCode, body) => ({ statusCode, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' }, body: JSON.stringify(body) });

export const createAdjustmentsHandler = (db = client, table = process.env.ADJUSTMENTS_TABLE, now = () => new Date()) => async (event) => {
  const auth = event?.requestContext?.authorizer;
  if (!auth?.adminName && !auth?.claims?.sub) return response(401, { message: '관리자 로그인이 필요합니다.' });
  if (!table) return response(500, { message: '서버 설정 오류입니다.' });
  let body;
  try { body = JSON.parse(event.isBase64Encoded ? Buffer.from(event.body, 'base64').toString('utf8') : event.body); }
  catch { return response(400, { message: '올바른 입력이 아닙니다.' }); }
  const id = String(body?.adjustmentId || '');
  if (!/^[a-f0-9-]{36}$/i.test(id)) return response(400, { message: '기록 식별자가 올바르지 않습니다.' });
  const timestamp = now().toISOString();
  const todayKst = new Date(now().getTime() + 9 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const admin = auth.adminName || auth.claims?.email || auth.claims?.sub;
  try {
    if (event.httpMethod === 'DELETE') {
      await db.send(new UpdateCommand({ TableName: table, Key: { adjustmentId: id },
        UpdateExpression: 'SET #status = :cancelled, cancelledAt = :at, cancelledBy = :admin',
        ConditionExpression: 'attribute_exists(adjustmentId) AND #status = :active',
        ExpressionAttributeNames: { '#status': 'status' },
        ExpressionAttributeValues: { ':cancelled': 'CANCELLED', ':active': 'ACTIVE', ':at': timestamp, ':admin': admin } }));
      return response(200, { message: '보정 기록을 취소했습니다.' });
    }
    const name = String(body.name || '').normalize('NFKC').trim().replace(/\s+/g, ' ');
    const date = String(body.activityDate || '');
    const reason = String(body.reason || '').trim();
    const count = body.count;
    if (name.length < 2 || name.length > 30 || !/^\d{4}-\d{2}-\d{2}$/.test(date)
      || !Number.isFinite(Date.parse(date)) || new Date(date).toISOString().slice(0, 10) !== date
      || date > todayKst || !Number.isInteger(count) || count === 0 || Math.abs(count) > 100
      || reason.length < 2 || reason.length > 200) {
      return response(400, { message: '이름, 오늘까지의 활동 날짜, -100~100 사이의 0이 아닌 정수, 사유(2~200자)를 확인해 주세요.' });
    }
    await db.send(new PutCommand({ TableName: table, Item: { adjustmentId: id, name, normalizedName: name.toLocaleLowerCase('ko-KR'), activityDate: date, count, reason, status: 'ACTIVE', createdAt: timestamp, createdBy: admin }, ConditionExpression: 'attribute_not_exists(adjustmentId)' }));
    return response(201, { message: '수동 보정 기록을 저장했습니다.' });
  } catch (error) {
    if (error.name === 'ConditionalCheckFailedException') return response(409, { message: '이미 처리된 기록입니다. 통계를 다시 조회해 주세요.' });
    console.error('Adjustment failed', { name: error.name, message: error.message });
    return response(500, { message: '보정 기록을 저장하지 못했습니다.' });
  }
};
export const lambdaHandler = createAdjustmentsHandler();
