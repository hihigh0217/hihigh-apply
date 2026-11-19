import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import {
  DynamoDBDocumentClient,
  ScanCommand
} from '@aws-sdk/lib-dynamodb';

const dynamo = DynamoDBDocumentClient.from(new DynamoDBClient({}));

const jsonResponse = (statusCode, body) => ({
  statusCode,
  headers: {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*'
  },
  body: JSON.stringify(body)
});

const parseQuery = (event) => {
  const query = event?.queryStringParameters || {};
  const month = String(query.month || '').trim();
  const mode = String(query.mode || 'monthly');
  const startDate = String(query.startDate || '').trim();
  const endDate = String(query.endDate || '').trim();

  if (mode === 'total') {
    const validDate = (value) => /^\d{4}-\d{2}-\d{2}$/.test(value)
      && Number.isFinite(Date.parse(value))
      && new Date(value).toISOString().slice(0, 10) === value;
    if ((startDate && !validDate(startDate)) || (endDate && !validDate(endDate))
      || (startDate && endDate && startDate > endDate)) {
      return { error: '조회 시작일과 종료일을 올바르게 입력해 주세요.' };
    }
    return { value: { mode, startDate, endDate, month: null } };
  }

  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) {
    return { error: '조회 월은 YYYY-MM 형식이어야 합니다.' };
  }

  return { value: { mode: 'monthly', month } };
};

const scanAll = async (documentClient, input) => {
  const items = [];
  let lastEvaluatedKey;

  do {
    const result = await documentClient.send(new ScanCommand({
      ...input,
      ExclusiveStartKey: lastEvaluatedKey
    }));
    items.push(...(result.Items || []));
    lastEvaluatedKey = result.LastEvaluatedKey;
  } while (lastEvaluatedKey);

  return items;
};

const normalizeName = (application) => String(
  application.normalizedName || application.name || ''
).normalize('NFKC').trim().replace(/\s+/g, ' ').toLocaleLowerCase('ko-KR');

const buildLeaderboard = (applications, activityById) => {
  const people = new Map();

  for (const application of applications) {
    if (application.status !== 'CONFIRMED'
      || application.attendanceStatus === 'ABSENT'
      || !activityById.has(application.activityId)) {
      continue;
    }

    // 같은 사람 판단: 전화번호 로그인 뒤 신청은 부원 번호(memberId)로, 그 전 신청은 이름으로
    const identity = application.memberId ? `m:${application.memberId}` : (normalizeName(application) ? `n:${normalizeName(application)}` : '');
    if (!identity) continue;

    if (!people.has(identity)) {
      people.set(identity, {
        memberId: application.memberId || undefined,
        nameKey: normalizeName(application),
        name: application.name,
        activities: new Set(),
        latestActivityDate: ''
      });
    }

    const person = people.get(identity);
    const activity = activityById.get(application.activityId);
    person.activities.add(application.activityId);
    if (String(activity.activityDate) >= person.latestActivityDate) {
      person.latestActivityDate = String(activity.activityDate);
      person.name = application.name;
    }
  }

  // 예전(이름만) 기록은 같은 이름의 부원이 딱 한 명일 때만 그 사람에게 합친다(동명이인이면 따로 둔다)
  const byNameKey = new Map();
  for (const [key, person] of people) if (key.startsWith('m:')) byNameKey.set(person.nameKey, [...(byNameKey.get(person.nameKey) || []), person]);
  for (const [key, person] of [...people]) {
    if (!key.startsWith('n:')) continue;
    const owners = byNameKey.get(person.nameKey) || [];
    if (owners.length !== 1) continue;
    person.activities.forEach((id) => owners[0].activities.add(id));
    people.delete(key);
  }

  const participants = [...people.values()]
    .map((person) => ({
      name: person.name,
      ...(person.memberId ? { memberId: person.memberId } : {}),
      count: person.activities.size
    }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'ko-KR'));

  let previousCount = null;
  let previousRank = 0;
  return participants.map((participant, index) => {
    if (participant.count !== previousCount) previousRank = index + 1;
    previousCount = participant.count;
    return { rank: previousRank, ...participant };
  });
};

export const createAdminMonthlyStatsHandler = (
  documentClient = dynamo,
  activitiesTable = process.env.ACTIVITIES_TABLE,
  applicationsTable = process.env.APPLICATIONS_TABLE,
  now = () => new Date(),
  adjustmentsTable = process.env.ADJUSTMENTS_TABLE
) => async (event) => {
  if (!activitiesTable || !applicationsTable) {
    console.error('Required table environment variable is missing');
    return jsonResponse(500, { message: '서버 설정 오류가 발생했습니다.' });
  }

  const parsed = parseQuery(event);
  if (parsed.error) return jsonResponse(400, { message: parsed.error });
  const { mode, month, startDate, endDate } = parsed.value;

  try {
    const [activities, applications] = await Promise.all([
      scanAll(documentClient, {
        TableName: activitiesTable,
        ProjectionExpression: 'activityId, #name, activityDate, startTime, activityStatus',
        ExpressionAttributeNames: { '#name': 'name' }
      }),
      scanAll(documentClient, {
        TableName: applicationsTable,
        ProjectionExpression: 'activityId, applicationId, memberId, applicantRole, #name, normalizedName, #status, attendanceStatus',
        ExpressionAttributeNames: { '#name': 'name', '#status': 'status' }
      })
    ]);

    const nowTimestamp = now().getTime();
    const monthlyActivities = activities.filter((activity) => {
      const activityDate = String(activity.activityDate || '');
      const startTime = String(activity.startTime || '23:59').slice(0, 5);
      const startTimestamp = Date.parse(`${activityDate}T${startTime}:00+09:00`);
      const inPeriod = mode === 'total'
        ? (!startDate || activityDate >= startDate) && (!endDate || activityDate <= endDate)
        : activityDate.startsWith(`${month}-`);
      return inPeriod
        && activity.activityStatus !== 'CANCELLED'
        && Number.isFinite(startTimestamp)
        && startTimestamp <= nowTimestamp;
    });
    const activityById = new Map(monthlyActivities.map((activity) => [activity.activityId, activity]));
    const relevantConfirmed = applications.filter((application) =>
      activityById.has(application.activityId)
      && application.status === 'CONFIRMED'
    );
    const leaderboard = buildLeaderboard(applications, activityById);
    const adjustments = mode === 'total' && adjustmentsTable
      ? (await scanAll(documentClient, { TableName: adjustmentsTable })).filter((item) =>
          item.status === 'ACTIVE' && item.activityDate <= new Date(now().getTime() + 9 * 60 * 60 * 1000).toISOString().slice(0, 10)
          && (!startDate || item.activityDate >= startDate) && (!endDate || item.activityDate <= endDate))
      : [];
    const people = new Map(leaderboard.map((person) => [person.memberId ? `m:${person.memberId}` : `n:${normalizeName(person)}`, { ...person, siteCount: person.count, manualCount: 0 }]));
    // 수동 보정은 이름으로 적으므로: 같은 이름이 한 명이면 그 사람에게, 동명이인이거나 없으면 이름 줄로 따로
    for (const adjustment of adjustments) {
      const nameKey = normalizeName(adjustment);
      const same = [...people.entries()].filter(([, p]) => normalizeName(p) === nameKey);
      const key = same.length === 1 ? same[0][0] : `n:${nameKey}`;
      if (!people.has(key)) people.set(key, { name: adjustment.name, siteCount: 0, manualCount: 0 });
      people.get(key).manualCount += adjustment.count;
    }
    const combined = [...people.values()].map((person) => ({ ...person, count: Math.max(0, person.siteCount + person.manualCount) }))
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'ko-KR'));
    let rank = 0;
    combined.forEach((person, index) => { if (!index || person.count !== combined[index - 1].count) rank = index + 1; person.rank = rank; });
    const attendedCount = relevantConfirmed.filter((item) => item.attendanceStatus !== 'ABSENT').length;
    const absentCount = relevantConfirmed.filter((item) => item.attendanceStatus === 'ABSENT').length;

    console.info('Admin monthly stats viewed', {
      adminEmail: event?.requestContext?.authorizer?.adminName || event?.requestContext?.authorizer?.claims?.email || 'unknown',
      month,
      participantCount: leaderboard.length
    });

    return jsonResponse(200, {
      mode,
      month,
      periodLabel: mode === 'total'
        ? `${startDate || '전체 시작일'} ~ ${endDate || '현재'}`
        : month,
      activityCount: monthlyActivities.length,
      confirmedCount: relevantConfirmed.length,
      attendedCount,
      absentCount,
      mvp: leaderboard.filter((participant) => participant.rank === 1),
      adjustments: adjustments.sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
      leaderboard: mode === 'total' ? combined : leaderboard
    });
  } catch (error) {
    console.error('Failed to load admin monthly stats', {
      name: error.name,
      message: error.message
    });
    return jsonResponse(500, { message: '월간 활동 통계를 불러오지 못했습니다.' });
  }
};

export const lambdaHandler = createAdminMonthlyStatsHandler();
