// 대기 → 확정 알림 — 대기하던 부원이 확정되면 그 부원이 알림을 켜 둔 기기에만 푸시를 보낸다.
// 부르는 곳: cancellation.mjs(부원 취소) · admin-application-cancellation.mjs(임원진 취소) · admin-activities.mjs(정원 늘림)
// 알림은 덤이다 — 실패해도 취소 · 수정은 그대로 성공으로 돌려준다(로그만 남긴다). 전체 4초까지만 기다린다.
//
// 읽는 것(AddonTable): CONFIG/VAPID(푸시 키 — 없으면 아무것도 안 보냄, 여기서 새로 만들지 않는다) · PUSHSUB/*(알림을 켠 기기)
// 읽는 것(활동 테이블): 활동 이름 · 날짜(알림 문구)
import { GetCommand, QueryCommand } from '@aws-sdk/lib-dynamodb';
import { encryptPayload } from './addon/push-payload.mjs';
import { sendPush } from './addon/webpush.mjs';

const LIMIT_MS = 4000;
const TTL_SECONDS = 24 * 3600; // 폰이 꺼져 있어도 하루 안에 켜지면 받는다

const dateText = (ymd) => {
  const m = /^\d{4}-(\d{2})-(\d{2})$/.exec(String(ymd || ''));
  return m ? `${Number(m[1])}/${Number(m[2])}` : '';
};

/** 알림 문구(순수 함수) */
export const promotedMessage = (activity, memberId) => {
  const name = String(activity?.name || '신청한 활동').slice(0, 60);
  const day = dateText(activity?.activityDate);
  return {
    id: `promoted#${activity?.activityId || ''}#${memberId}`,
    title: '대기에서 확정됐어요',
    body: `${day ? `${day} ` : ''}${name} 자리가 나서 참여가 확정됐어요.`,
    url: '/#my'
  };
};

const listSubscriptions = async (client, table) => {
  const items = [];
  let start;
  do {
    const r = await client.send(new QueryCommand({
      TableName: table,
      KeyConditionExpression: 'pk = :pk',
      ExpressionAttributeValues: { ':pk': 'PUSHSUB' },
      ExclusiveStartKey: start
    }));
    items.push(...(r.Items || []));
    start = r.LastEvaluatedKey;
  } while (start);
  return items;
};

export const createPromotionNotifier = ({
  client,
  addonTable = process.env.ADDON_TABLE,
  activitiesTable = process.env.ACTIVITIES_TABLE,
  siteUrl = process.env.SITE_URL || 'https://example.com',
  fetchImpl = fetch,
  limitMs = LIMIT_MS
} = {}) => {
  const run = async (activityId, memberIds) => {
    const vapidItem = (await client.send(new GetCommand({ TableName: addonTable, Key: { pk: 'CONFIG', sk: 'VAPID' } }))).Item;
    if (!vapidItem?.publicKey || !vapidItem?.privateKey) return { sent: 0, reason: 'no-vapid' };
    const wanted = new Set(memberIds);
    const subs = (await listSubscriptions(client, addonTable))
      .filter((s) => wanted.has(s.memberId) && s.p256dh && s.auth && s.endpoint);
    if (!subs.length) return { sent: 0, reason: 'no-device' };
    const activity = activitiesTable
      ? (await client.send(new GetCommand({ TableName: activitiesTable, Key: { activityId } }))).Item
      : null;
    const vapid = { publicKey: vapidItem.publicKey, privateKey: vapidItem.privateKey, subject: siteUrl };
    const cache = new Map();
    const result = { sent: 0, gone: 0, failed: 0 };
    await Promise.all(subs.map(async (sub) => {
      try {
        const body = encryptPayload(JSON.stringify(promotedMessage({ activityId, ...activity }, sub.memberId)), sub);
        const outcome = await sendPush(sub.endpoint, { vapid, ttlSeconds: TTL_SECONDS, fetchImpl, cache, body, onFailure: (why) => console.warn('promotion push failed', why) });
        if (outcome === 'ok') result.sent += 1;
        else result[outcome] += 1;
      } catch (error) {
        result.failed += 1;
        console.warn('promotion push skipped', { message: error.message });
      }
    }));
    return result;
  };

  /** 확정된 부원들(memberId 있는 신청만)에게 알림. 절대 throw 하지 않는다. */
  return async (activityId, applications) => {
    const memberIds = [...new Set((applications || []).map((a) => a?.memberId).filter(Boolean))];
    if (!addonTable || !activityId || !memberIds.length) return { sent: 0, reason: 'skip' };
    let timer;
    try {
      const result = await Promise.race([
        run(activityId, memberIds),
        new Promise((resolve) => { timer = setTimeout(() => resolve({ sent: 0, reason: 'timeout' }), limitMs); })
      ]);
      console.info('promotion push', { activityId, members: memberIds.length, ...result });
      return result;
    } catch (error) {
      console.warn('promotion push error', { name: error.name, message: error.message });
      return { sent: 0, reason: 'error' };
    } finally {
      clearTimeout(timer);
    }
  };
};
