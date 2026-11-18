// FN-S04 알림 규칙 값 검사 — 순수 함수(임원진 화면 · 서버 · node 테스트 공용)

export const MAX_RULES = 5;
export const PLACEHOLDERS = ["{활동명}", "{분}", "{시작시각}", "{활동날짜}"];

export const DEFAULT_SETTINGS = Object.freeze({
  rules: [
    {
      id: "r1",
      enabled: true,
      offsetMin: 10,
      title: "{분}분 뒤 신청이 시작돼요",
      body: "{활동명} · {시작시각}부터 신청할 수 있어요",
    },
  ],
});

const text = (v, max) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, max);

/** 잘못된 값이면 화면에 그대로 보여 줄 수 있는 한글 메시지로 Error 를 던진다. */
export function normalizeSettings(input) {
  const src = input && typeof input === "object" ? input : {};

  const rawRules = Array.isArray(src.rules) ? src.rules : DEFAULT_SETTINGS.rules;
  if (rawRules.length > MAX_RULES) throw new Error(`알림 규칙은 ${MAX_RULES}개까지 둘 수 있어요.`);
  const seen = new Set();
  const rules = rawRules.map((r, i) => {
    const offsetMin = Number(r?.offsetMin);
    if (!Number.isInteger(offsetMin) || offsetMin < 0 || offsetMin > 1440) {
      throw new Error("알림 시각은 0~1440분 전 사이로 넣어 주세요.");
    }
    const title = text(r?.title, 40);
    if (!title) throw new Error("알림 제목을 넣어 주세요.");
    let id = /^[A-Za-z0-9_-]{1,20}$/.test(String(r?.id ?? "")) ? String(r.id) : `r${i + 1}`;
    while (seen.has(id)) id = `${id}x`;
    seen.add(id);
    return { id, enabled: r?.enabled !== false, offsetMin, title, body: text(r?.body, 80) };
  });

  return { rules };
}

/** 켜진 규칙 중 가장 이른(가장 많은 분 전) 알림 — 안내 문구용. 없으면 null */
export function earliestOffset(rules) {
  const on = (rules || []).filter((r) => r.enabled !== false).map((r) => r.offsetMin);
  return on.length ? Math.max(...on) : null;
}
