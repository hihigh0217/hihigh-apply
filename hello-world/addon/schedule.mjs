// FN-S03 신청 시작 전 알림 — "지금 보내야 하는 (활동, 규칙)" 계산. 순수 함수(저장소 · 네트워크 없음)
// 활동은 신청 사이트 `GET /activities` 응답 모양 그대로 받는다:
//   { activityId, name, activityDate, memberOpenAt, publicStatus, memberRecruitmentStatus, activityStatus, memberCapacity }

export const GRACE_MS = 3 * 60 * 1000; // 실행이 한두 번 빠져도 따라잡는 여유. 이보다 늦으면 보내지 않는다

const pad = (n) => String(n).padStart(2, "0");
const kst = (ms) => new Date(ms + 9 * 3600e3);

export function eligible(activity) {
  return Boolean(
    activity &&
      activity.publicStatus !== "PRIVATE" &&
      activity.activityStatus !== "CANCELLED" &&
      activity.memberRecruitmentStatus !== "CLOSED" &&
      Number(activity.memberCapacity) > 0 &&
      activity.memberOpenAt &&
      !Number.isNaN(Date.parse(activity.memberOpenAt)),
  );
}

/** 문구의 {활동명} {분} {시작시각} {활동날짜} 자리를 채운다 */
export function renderMessage(template, activity, rule) {
  const open = kst(Date.parse(activity.memberOpenAt));
  const name = String(activity.name || "").length > 40 ? `${String(activity.name).slice(0, 39)}…` : String(activity.name || "");
  const [, m, d] = String(activity.activityDate || "").split("-");
  return String(template || "")
    .replaceAll("{활동명}", name)
    .replaceAll("{분}", String(rule.offsetMin))
    .replaceAll("{시작시각}", `${pad(open.getUTCHours())}:${pad(open.getUTCMinutes())}`)
    .replaceAll("{활동날짜}", m && d ? `${Number(m)}/${Number(d)}` : "");
}

/**
 * 지금(now, ms) 보내야 하는 알림 목록.
 * 보낸다: fireAt ≤ now < fireAt + 3분, 그리고 (0분 규칙이거나 now < 신청 시작 시각)
 * key 에 신청 시작 시각이 들어 있어, 시각을 바꾸면 새 시각으로 한 번 더 간다.
 */
export function dueNotifications({ now, activities, rules }) {
  const due = [];
  for (const activity of activities || []) {
    if (!eligible(activity)) continue;
    const openAt = Date.parse(activity.memberOpenAt);
    for (const rule of rules || []) {
      if (rule.enabled === false) continue;
      const fireAt = openAt - rule.offsetMin * 60000;
      if (now < fireAt || now >= fireAt + GRACE_MS) continue;
      if (rule.offsetMin > 0 && now >= openAt) continue;
      due.push({
        key: `${activity.activityId}#${rule.id}#${new Date(openAt).toISOString()}`,
        activityId: activity.activityId,
        ruleId: rule.id,
        title: renderMessage(rule.title, activity, rule),
        body: renderMessage(rule.body, activity, rule),
        url: "/",
        ttlSeconds: Math.max(60, Math.round((openAt - now) / 1000) + 600),
      });
    }
  }
  return due;
}
