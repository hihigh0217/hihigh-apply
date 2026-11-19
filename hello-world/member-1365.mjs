// 1365 자원봉사 포털 아이디: 부원 명단(MembersTable)의 id1365 칸에 부원당 하나.
// - 첫 봉사(VOLUNTEER) 신청 때 신청 확인 창에서 받는다. 이미 있으면 다시 묻지 않는다. 버킷 신청은 묻지 않는다.
// - 형식은 검사하지 않는다(아직 없으면 아무거나 적고 나중에 바꾸는 방식). 빈칸 · 너무 긴 값만 막는다.
// - 부원은 이름 메뉴에서, 임원진은 부원 명단에서 바꿀 수 있다. 명단에서 빠지면 줄째 지워져 아이디도 같이 사라진다.
import { GetCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';

export const ID1365_MAX = 40;

// 앞뒤 공백 · 보이지 않는 글자를 빼고, 비었거나 너무 길면 null
export const normalize1365 = (value) => {
  if (typeof value !== 'string') return null;
  const v = value.normalize('NFKC').replace(/[\u0000-\u001f\u007f​-‍﻿]/g, '').trim();
  return v && v.length <= ID1365_MAX ? v : null;
};

export const save1365 = async (client, membersTable, memberId, id1365) => {
  await client.send(new UpdateCommand({
    TableName: membersTable, Key: { memberId },
    UpdateExpression: 'SET id1365 = :v, id1365UpdatedAt = :t',
    ConditionExpression: 'attribute_exists(memberId)',
    ExpressionAttributeValues: { ':v': id1365, ':t': new Date().toISOString() }
  }));
};

// 신청 직전 확인: 봉사 활동인데 명단에 아이디가 없으면 이번에 적은 값을 저장, 안 적었으면 막는다.
// 반환: null(통과) 또는 { status, body }(거절)
export const require1365ForVolunteer = async ({ client, membersTable, activitiesTable, memberId, activityId, given }) => {
  if (!memberId || !membersTable) return null;
  const [activity, member] = await Promise.all([
    client.send(new GetCommand({ TableName: activitiesTable, Key: { activityId }, ProjectionExpression: '#t', ExpressionAttributeNames: { '#t': 'type' } })),
    client.send(new GetCommand({ TableName: membersTable, Key: { memberId }, ProjectionExpression: 'id1365' }))
  ]);
  if (activity.Item?.type !== 'VOLUNTEER' || member.Item?.id1365) return null;
  const id1365 = normalize1365(given);
  if (!id1365) {
    return { status: 400, body: { need1365: true, message: typeof given === 'string' && given.trim() ? `1365 아이디는 ${ID1365_MAX}자까지 적을 수 있어요.` : '첫 봉사 신청이라 1365 아이디를 적어 주세요.' } };
  }
  await save1365(client, membersTable, memberId, id1365);
  return null;
};
