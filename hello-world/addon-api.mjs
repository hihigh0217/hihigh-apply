// 신청 시작 전 푸시 알림 API
//   누구나     GET    /addon/config            알림 규칙 · 푸시 공개키
//   누구나     GET    /push/recent             방금 보낸 알림 문구(서비스 워커가 받아 감)
//   부원       POST   /push/subscriptions      이 기기에 알림 받기
//   부원       DELETE /push/subscriptions      이 기기 알림 끄기
//   임원진     PUT    /admin/addon/config      알림 규칙 저장
//   임원진     GET    /admin/push/status       알림을 켠 기기 수 · 최근 보낸 기록
//   임원진     POST   /admin/push/test         한 기기에 시험 알림
//   (1분마다)  tickHandler                     신청 시작 N분 전 알림 보내기
//   부원       GET    /payment/account         회비 입금할 총무 계좌(payment.mjs)
//   임원진     GET    /admin/payment/account   총무 계좌 보기
//   임원진     PUT    /admin/payment/account   총무 계좌 저장(셋 다 비우면 지움)
//
// 기능 본체는 addon/ 폴더(addon.mjs · schedule.mjs · webpush.mjs · settings.mjs)에 있고, 이 파일은 그것을 이 사이트의
// API Gateway · DynamoDB 에 연결한다. 외부 패키지는 쓰지 않는다(Web Push 는 Node 기본 crypto 로 서명, 내용 없는 푸시).
//
// AddonTable 항목 (pk / sk)
//   CONFIG  / SETTINGS                       알림 규칙(몇 분 전 · 제목 · 내용)
//   CONFIG  / PAYMENT                        총무 계좌(은행 · 계좌번호 · 예금주)
//   CONFIG  / VAPID                          푸시 키(처음 쓸 때 한 번 만든다. 지우면 켜 둔 알림이 모두 무효)
//   PUSHSUB / <등록 주소의 SHA-256>           알림을 켠 기기
//   PUSHLOG / <활동ID>#<규칙ID>#<신청 시작>     보낸 기록(expiresAt 으로 30일 뒤 자동 삭제)
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DeleteCommand, DynamoDBDocumentClient, GetCommand, PutCommand, QueryCommand, ScanCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { AddonError, createAddon } from './addon/addon.mjs';
import { generateVapidKeys } from './addon/webpush.mjs';
import { isEmptyAccount, normalizeAccount, PaymentError, publicAccount } from './payment.mjs';

const dynamo = DynamoDBDocumentClient.from(new DynamoDBClient({}));
const LOG_TTL_SECONDS = 30 * 24 * 60 * 60;
const MAX_SUBSCRIPTIONS = 2000;

const jsonResponse = (statusCode, body) => ({
  statusCode,
  headers: { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store' },
  body: JSON.stringify(body)
});

const parseBody = (event) => {
  if (!event.body) return {};
  try {
    return JSON.parse(event.isBase64Encoded ? Buffer.from(event.body, 'base64').toString('utf8') : event.body);
  } catch {
    throw new AddonError(400, '올바른 입력이 아닙니다.');
  }
};

export const createStore = (client, table, nowSeconds = () => Math.floor(Date.now() / 1000)) => {
  const partition = async (pk) => {
    const items = [];
    let start;
    do {
      const r = await client.send(new QueryCommand({
        TableName: table,
        KeyConditionExpression: 'pk = :pk',
        ExpressionAttributeValues: { ':pk': pk },
        ExclusiveStartKey: start
      }));
      items.push(...(r.Items || []));
      start = r.LastEvaluatedKey;
    } while (start);
    return items;
  };
  return {
    async getSettings() {
      const r = await client.send(new GetCommand({ TableName: table, Key: { pk: 'CONFIG', sk: 'SETTINGS' } }));
      return r.Item ? { rules: r.Item.rules } : null;
    },
    async putSettings(settings) {
      await client.send(new PutCommand({ TableName: table, Item: { pk: 'CONFIG', sk: 'SETTINGS', ...settings } }));
    },
    async getPayment() {
      const r = await client.send(new GetCommand({ TableName: table, Key: { pk: 'CONFIG', sk: 'PAYMENT' } }));
      return r.Item || null;
    },
    async putPayment(account) {
      await client.send(new PutCommand({ TableName: table, Item: { pk: 'CONFIG', sk: 'PAYMENT', ...account } }));
    },
    async deletePayment() {
      await client.send(new DeleteCommand({ TableName: table, Key: { pk: 'CONFIG', sk: 'PAYMENT' } }));
    },
    // 푸시 키: 없으면 한 번 만들어 "없을 때만" 저장하고, 누가 먼저 만들었으면 그것을 다시 읽는다
    async getVapid(subject) {
      const key = { pk: 'CONFIG', sk: 'VAPID' };
      let r = await client.send(new GetCommand({ TableName: table, Key: key, ConsistentRead: true }));
      if (!r.Item) {
        const fresh = generateVapidKeys();
        try {
          await client.send(new PutCommand({
            TableName: table,
            Item: { ...key, ...fresh, createdAt: new Date().toISOString() },
            ConditionExpression: 'attribute_not_exists(pk)'
          }));
        } catch (error) {
          if (error.name !== 'ConditionalCheckFailedException') throw error;
        }
        r = await client.send(new GetCommand({ TableName: table, Key: key, ConsistentRead: true }));
      }
      return r.Item ? { publicKey: r.Item.publicKey, privateKey: r.Item.privateKey, subject } : null;
    },
    async putSubscription(sub) {
      await client.send(new PutCommand({ TableName: table, Item: { pk: 'PUSHSUB', sk: sub.id, ...sub } }));
    },
    async deleteSubscription(id) {
      await client.send(new DeleteCommand({ TableName: table, Key: { pk: 'PUSHSUB', sk: id } }));
    },
    listSubscriptions: () => partition('PUSHSUB'),
    // 같은 알림이 두 번 가지 않게 "없을 때만" 쓴다
    async markSent(key, record) {
      try {
        await client.send(new PutCommand({
          TableName: table,
          Item: { pk: 'PUSHLOG', sk: key, ...record, expiresAt: nowSeconds() + LOG_TTL_SECONDS },
          ConditionExpression: 'attribute_not_exists(pk)'
        }));
        return true;
      } catch (error) {
        if (error.name === 'ConditionalCheckFailedException') return false;
        throw error;
      }
    },
    async updateSent(key, patch) {
      const names = {};
      const values = {};
      const parts = [];
      Object.entries(patch).forEach(([k, v], i) => {
        names[`#p${i}`] = k;
        values[`:p${i}`] = v;
        parts.push(`#p${i} = :p${i}`);
      });
      await client.send(new UpdateCommand({
        TableName: table,
        Key: { pk: 'PUSHLOG', sk: key },
        UpdateExpression: `SET ${parts.join(', ')}`,
        ExpressionAttributeNames: names,
        ExpressionAttributeValues: values
      }));
    },
    async listSent(limit = 20) {
      const rows = await partition('PUSHLOG');
      return rows.sort((a, b) => (a.sentAt < b.sentAt ? 1 : -1)).slice(0, limit);
    }
  };
};

// 알림을 보낼지 판단할 활동 목록. 공개 · 모집 중 · 취소 아님 · 정원 · 신청 시작 시각은 addon/schedule.mjs 가 거른다.
const scanActivities = async (client, table) => {
  const items = [];
  let start;
  do {
    const r = await client.send(new ScanCommand({
      TableName: table,
      ExclusiveStartKey: start,
      ProjectionExpression: 'activityId, #name, activityDate, memberOpenAt, publicStatus, memberRecruitmentStatus, activityStatus, memberCapacity',
      ExpressionAttributeNames: { '#name': 'name' }
    }));
    items.push(...(r.Items || []));
    start = r.LastEvaluatedKey;
  } while (start);
  return items;
};

export const createAddonApi = ({
  client = dynamo,
  addonTable = process.env.ADDON_TABLE,
  activitiesTable = process.env.ACTIVITIES_TABLE,
  siteUrl = process.env.SITE_URL || 'https://example.com',
  now = () => Date.now(),
  fetchImpl = fetch
} = {}) => {
  const store = createStore(client, addonTable, () => Math.floor(now() / 1000));
  const addon = createAddon({
    store,
    vapid: () => store.getVapid(siteUrl),
    listActivities: () => scanActivities(client, activitiesTable),
    now,
    fetchImpl
  });

  const routes = {
    'GET /addon/config': () => addon.getConfig(),
    'GET /push/recent': () => addon.recent(),
    'POST /push/subscriptions': async (event, auth) => {
      if (!auth?.memberId) throw new AddonError(401, '로그인이 필요해요.');
      if ((await store.listSubscriptions()).length >= MAX_SUBSCRIPTIONS) throw new AddonError(503, '알림 등록이 가득 찼어요. 임원진에게 알려 주세요.');
      return addon.subscribe({ id: auth.memberId, name: auth.memberName }, parseBody(event));
    },
    // 로그아웃 직후(토큰이 지워진 뒤)에도 오므로 로그인 없이 받는다. 등록 주소 · 기기 번호를 아는 그 기기만 지울 수 있다
    'DELETE /push/subscriptions': async (event) => addon.unsubscribe(parseBody(event)),
    'PUT /admin/addon/config': (event, auth) => {
      if (!auth?.adminName) throw new AddonError(401, '관리자 로그인이 필요합니다.');
      return addon.putConfig(parseBody(event));
    },
    'GET /admin/push/status': (event, auth) => {
      if (!auth?.adminName) throw new AddonError(401, '관리자 로그인이 필요합니다.');
      return addon.status();
    },
    'POST /admin/push/test': (event, auth) => {
      if (!auth?.adminName) throw new AddonError(401, '관리자 로그인이 필요합니다.');
      return addon.test(parseBody(event));
    },
    // 회비 계좌: 부원은 로그인했을 때만 받는다(공개 활동 목록에는 싣지 않음)
    'GET /payment/account': async (event, auth) => {
      if (!auth?.memberId) throw new AddonError(401, '로그인이 필요해요.');
      return { account: publicAccount(await store.getPayment()) };
    },
    'GET /admin/payment/account': async (event, auth) => {
      if (!auth?.adminName) throw new AddonError(401, '관리자 로그인이 필요합니다.');
      return { account: publicAccount(await store.getPayment()) };
    },
    'PUT /admin/payment/account': async (event, auth) => {
      if (!auth?.adminName) throw new AddonError(401, '관리자 로그인이 필요합니다.');
      const body = parseBody(event);
      if (isEmptyAccount(body)) {
        await store.deletePayment();
        console.info('payment account cleared', { adminName: auth.adminName });
        return { account: null, message: '회비 계좌를 지웠어요.' };
      }
      const account = { ...normalizeAccount(body), updatedAt: new Date(now()).toISOString(), updatedBy: auth.adminName };
      await store.putPayment(account);
      console.info('payment account saved', { adminName: auth.adminName });
      return { account: publicAccount(account), message: '회비 계좌를 저장했어요.' };
    }
  };

  const handler = async (event) => {
    if (!addonTable || !activitiesTable) {
      console.error('ADDON_TABLE or ACTIVITIES_TABLE environment variable is missing');
      return jsonResponse(500, { message: '서버 설정 오류가 발생했습니다.' });
    }
    const route = routes[`${event.httpMethod} ${event.resource}`];
    if (!route) return jsonResponse(404, { message: '없는 경로입니다.' });
    try {
      return jsonResponse(200, await route(event, event.requestContext?.authorizer));
    } catch (error) {
      if (error instanceof AddonError || error instanceof PaymentError) return jsonResponse(error.status, { message: error.message });
      console.error('addon api failed', { name: error.name, message: error.message });
      return jsonResponse(500, { message: '요청을 처리하지 못했어요. 잠시 후 다시 시도해 주세요.' });
    }
  };

  // EventBridge 가 1분마다 부른다. 보낸 기록을 조건부로 써서 같은 알림이 두 번 가지 않는다.
  const tick = async () => {
    const result = await addon.tick();
    if (result.sent) console.log(`push sent: ${result.sent}`);
    return result;
  };

  return { handler, tick, store, addon };
};

const api = createAddonApi();
export const lambdaHandler = api.handler;
export const tickHandler = api.tick;
