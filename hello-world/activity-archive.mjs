// 기수 리셋이 지우는 지난 활동의 '요약'을 영구 보관한다(홍보 사이트 일정이 기수를 넘어 남게).
// 보관하는 것은 제목 · 날짜 · 시간 · 장소 · 종류 · 상태뿐이다. 신청자 · 인원 · 회비 · 사진 같은 값은 넣지 않는다.
import { BatchWriteCommand } from '@aws-sdk/lib-dynamodb';

export const ARCHIVE_FIELDS = ['activityId', 'name', 'type', 'activityDate', 'startTime', 'place', 'publicStatus', 'activityStatus', 'memberRecruitmentStatus'];

export const summarizeActivity = (activity, { season = null, archivedAt }) => {
  const summary = {};
  for (const key of ARCHIVE_FIELDS) if (activity[key] !== undefined && activity[key] !== null && activity[key] !== '') summary[key] = activity[key];
  return { ...summary, season, archivedAt };
};

// 25개씩 올리고, 다 처리되지 못한 것은 잠깐 쉬었다 다시(같은 활동을 다시 올려도 덮어쓸 뿐이라 안전하다)
export const archiveActivities = async (client, TableName, summaries, sleep = (ms) => new Promise((r) => setTimeout(r, ms))) => {
  for (let i = 0; i < summaries.length; i += 25) {
    let requests = summaries.slice(i, i + 25).map((Item) => ({ PutRequest: { Item } }));
    for (let attempt = 0; requests.length && attempt < 5; attempt += 1) {
      if (attempt) await sleep(200 * attempt);
      const result = await client.send(new BatchWriteCommand({ RequestItems: { [TableName]: requests } }));
      requests = result?.UnprocessedItems?.[TableName] || [];
    }
    if (requests.length) throw new Error('활동 요약을 보관하지 못했어요. 잠시 후 다시 눌러 주세요.');
  }
};
