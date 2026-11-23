// [시험용 전용] 가짜 활동 6개 + 내 신청 기록(일부 참여 · 불참 · 취소 · 예정)을 만든다.
// API 주소가 없고, AWS 권한 있는 사람이 seed-demo.ps1로 직접 호출할 때만 돈다. 운영으로 옮길 때는 빼요.
import { randomUUID, scryptSync } from 'node:crypto';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { BatchWriteCommand, DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { applicantKeyFor } from './applicant-key.mjs';
import { createMemberStore, memberIdFor, memberSecretFor, normalizeMemberName, normalizePhone } from './member-auth.mjs';

const dynamo = DynamoDBDocumentClient.from(new DynamoDBClient({}));
const DAY = 24 * 60 * 60 * 1000;
const kstDate = (ms) => new Date(ms + 9 * 60 * 60 * 1000).toISOString().slice(0, 10);

// mine: 내 신청 상태 (없으면 신청 안 함)
export const DEMO_ACTIVITIES = [
  { n: 1, offset: -40, name: '[테스트] 연탄 나눔 봉사', type: 'VOLUNTEER', place: '중계동 백사마을', time: '10:00', mine: { status: 'CONFIRMED', attendanceStatus: 'ATTENDED' } },
  { n: 2, offset: -26, name: '[테스트] 유기견 보호소 산책', type: 'VOLUNTEER', place: '양주 보호소', time: '13:00', mine: { status: 'CONFIRMED', attendanceStatus: 'ABSENT' } },
  { n: 3, offset: -12, name: '[테스트] 한강 플로깅', type: 'VOLUNTEER', place: '여의도 한강공원', time: '15:00', mine: { status: 'CONFIRMED' } },
  { n: 4, offset: -5, name: '[테스트] 버킷 · 볼링 친목', type: 'BUCKET', place: '홍대 볼링장', time: '18:30', mine: { status: 'CONFIRMED', attendanceStatus: 'ATTENDED' } },
  { n: 5, offset: -2, name: '[테스트] 어르신 말벗 봉사', type: 'VOLUNTEER', place: '마포 복지관', time: '14:00', mine: { status: 'CANCELLED' } },
  { n: 6, offset: 4, name: '[테스트] 무료 급식 봉사', type: 'VOLUNTEER', place: '서울역 급식소', time: '11:00', mine: { status: 'CONFIRMED' } },
  { n: 7, offset: 11, name: '[테스트] 버킷 · 방탈출', type: 'BUCKET', place: '강남 방탈출 카페', time: '19:00', mine: null }
];
// full(꽉 채우기) 모드에서만 더하는 지난 활동 4개 — 지난 활동을 전부 참여로 바꿔 9회(열매 나무)가 되게 한다
export const DEMO_EXTRA = [
  { n: 8, offset: -61, name: '[테스트] 벽화 그리기 봉사', type: 'VOLUNTEER', place: '이화동 벽화마을', time: '10:00' },
  { n: 9, offset: -54, name: '[테스트] 버킷 · 한강 피크닉', type: 'BUCKET', place: '반포 한강공원', time: '16:00' },
  { n: 10, offset: -47, name: '[테스트] 도서관 정리 봉사', type: 'VOLUNTEER', place: '마포 작은도서관', time: '13:00' },
  { n: 11, offset: -33, name: '[테스트] 김장 나눔 봉사', type: 'VOLUNTEER', place: '노원 복지관', time: '09:30' }
];
// 나무숲 랭킹이 비어 보이지 않게 가짜 친구 5명(가짜 번호 010-0000-09xx)도 명단에 넣는다
const FRIENDS = ['테스트친구A', '테스트친구B', '테스트친구C', '테스트친구D', '테스트친구E'].map((name, i) => ({ name, phone: `0100000090${i + 1}` }));

const applicationItem = ({ activityId, name, password, memberId, status, attendanceStatus, createdAt }) => {
  const normalizedName = normalizeMemberName(name).toLocaleLowerCase('ko-KR');
  const salt = randomUUID().replaceAll('-', '');
  return {
    activityId,
    applicantKey: applicantKeyFor({ activityId, applicantRole: 'MEMBER', normalizedName, password }),
    applicationId: randomUUID(),
    applicantRole: 'MEMBER',
    name: normalizeMemberName(name),
    normalizedName,
    passwordSalt: salt,
    passwordHash: scryptSync(password, salt, 64).toString('hex'),
    ...(memberId ? { memberId } : {}),
    status,
    ...(attendanceStatus ? { attendanceStatus } : {}),
    createdAt,
    seededDemo: true
  };
};

export const buildDemoItems = ({ memberId, memberName, secret, friends = FRIENDS.map((f) => ({ ...f, memberId: undefined, secret: '0000' })), now = Date.now(), full = false }) => {
  const activities = []; const applications = [];
  const list = full
    ? [...DEMO_ACTIVITIES, ...DEMO_EXTRA].map((a) => (a.offset < 0 ? { ...a, mine: { status: 'CONFIRMED', attendanceStatus: 'ATTENDED' } } : a))
    : DEMO_ACTIVITIES;
  for (const a of list) {
    const date = kstDate(now + a.offset * DAY);
    const activityId = `ACT-${date.replaceAll('-', '')}-DEMO${a.n}`;
    const createdAt = new Date(now + (a.offset - 7) * DAY).toISOString();
    const friendCount = ((a.n * 3) % friends.length) + 1;
    const myConfirmed = a.mine?.status === 'CONFIRMED' ? 1 : 0;
    activities.push({
      activityId, name: a.name, type: a.type, activityDate: date, startTime: a.time, place: a.place,
      memberCapacity: 10, reporterCapacity: 1,
      memberOpenAt: new Date(now + Math.min(a.offset - 7, -1) * DAY).toISOString(), // 앞으로 할 활동도 신청은 이미 열려 있게
      publicStatus: 'PUBLIC', memberRecruitmentStatus: a.offset < 0 ? 'CLOSED' : 'OPEN', reporterRecruitmentStatus: 'OPEN',
      confirmedCount: friendCount + myConfirmed, reporterCount: 0, memberWaitlistCount: 0, reporterWaitlistCount: 0,
      activityStatus: 'ACTIVE', createdAt, createdBy: 'demo-seed', updatedAt: createdAt, updatedBy: 'demo-seed', seededDemo: true
    });
    friends.slice(0, friendCount).forEach((friend) => applications.push(applicationItem({
      activityId, name: friend.name, password: friend.secret, memberId: friend.memberId, status: 'CONFIRMED', attendanceStatus: a.offset < 0 ? 'ATTENDED' : undefined, createdAt
    })));
    if (a.mine) {
      applications.push(applicationItem({ activityId, name: memberName, password: secret, memberId, createdAt, ...a.mine }));
    }
  }
  return { activities, applications };
};

const batchPut = async (client, table, items) => {
  for (let i = 0; i < items.length; i += 25) {
    let req = { [table]: items.slice(i, i + 25).map((Item) => ({ PutRequest: { Item } })) };
    for (let attempt = 0; req && Object.keys(req).length && attempt < 5; attempt += 1) {
      const r = await client.send(new BatchWriteCommand({ RequestItems: req }));
      req = r.UnprocessedItems && Object.keys(r.UnprocessedItems).length ? r.UnprocessedItems : null;
    }
  }
};

export const createHandler = (
  client = dynamo,
  memberStore = createMemberStore(),
  activitiesTable = process.env.ACTIVITIES_TABLE,
  applicationsTable = process.env.APPLICATIONS_TABLE
) => async (event) => {
  if (event?.httpMethod) return { statusCode: 404, body: '' }; // API로는 절대 열지 않는다
  const phone = normalizePhone(event?.phone);
  if (!phone) return { ok: false, message: 'phone을 넣어 주세요 (예: {"phone":"01012345678"})' };
  const key = await memberStore.getMemberKey();
  const memberId = memberIdFor(phone, key);
  const member = await memberStore.get(memberId);
  if (!member) return { ok: false, message: '그 전화번호가 명단에 없어요. 임원진 화면 [명단]에서 먼저 올려 주세요.' };
  const friends = [];
  for (const f of FRIENDS) {
    const id = memberIdFor(f.phone, key);
    await memberStore.addIfMissing({ memberId: id, name: f.name, normalizedName: f.name.toLocaleLowerCase('ko-KR'), phoneLast4: f.phone.slice(-4), loginVersion: 1, createdAt: new Date().toISOString(), createdBy: 'demo-seed' });
    friends.push({ ...f, memberId: id, secret: memberSecretFor(id, key) });
  }
  const full = event?.full === true;
  const { activities, applications } = buildDemoItems({ memberId, memberName: member.name, secret: memberSecretFor(memberId, key), friends, full });
  await batchPut(client, activitiesTable, activities);
  await batchPut(client, applicationsTable, applications);
  const participated = applications.filter((x) => x.memberId === memberId && x.attendanceStatus === 'ATTENDED').length;
  return { ok: true, member: member.name, activities: activities.length, applications: applications.length, participated };
};

export const lambdaHandler = createHandler();
