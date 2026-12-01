// 내 새 키우기(순수 로직): 알 고르기 · 성장 단계 · 깃털 상자 뽑기 · 꾸미기
// 상자에서는 아직 없는 아이템만 나온다(중복 · 조각 없음, 2026-11-24). 다 모으면 상자를 열 수 없다
// 화면(web/src/bird.js)과 같은 값이어야 한다: SPECIES · ITEMS id · STAGE_MIN
// 저장: 부원 표(members)의 bird 지도 { egg, species, items, equip, opened, dry, seen, earned, peak, v } (예전 shards 값은 쓰지 않음) + 운영진이 준 상자 birdGifts(숫자)
// 기수 리셋으로 참여 횟수가 0이 돼도 새 단계(peak)와 받은 상자(earned)는 줄지 않는다
export const EGG_COUNT = 7;
export const SPECIES = ['chamsae', 'byeong', 'penguin', 'ori', 'dongbak', 'aengmu', 'kkachi'];
// 2026-12-01 부엉이(buong) → 동박이(dongbak). 이미 저장된 buong 은 보여 줄 때 동박이로 바꾼다(DB는 그대로)
const LEGACY_SPECIES = { buong: 'dongbak' };
export const speciesOf = (species) => LEGACY_SPECIES[species] || species;
export const SLOTS = ['head', 'face', 'body', 'bg'];
// tier: 0 일반 · 1 희귀 · 2 전설
export const ITEMS = [
  { id: 'sprout', slot: 'head', tier: 0 }, { id: 'beanie', slot: 'head', tier: 0 }, { id: 'ribbon', slot: 'head', tier: 0 },
  { id: 'party', slot: 'head', tier: 1 }, { id: 'crown', slot: 'head', tier: 2 },
  { id: 'hearts', slot: 'face', tier: 0 }, { id: 'glasses', slot: 'face', tier: 0 }, { id: 'stars', slot: 'face', tier: 1 },
  { id: 'scarf', slot: 'body', tier: 0 }, { id: 'bowtie', slot: 'body', tier: 0 }, { id: 'tee', slot: 'body', tier: 1 }, { id: 'tongs', slot: 'body', tier: 1 },
  { id: 'sky', slot: 'bg', tier: 0 }, { id: 'flower', slot: 'bg', tier: 0 }, { id: 'rainbow', slot: 'bg', tier: 2 }
];
const ITEM_BY_ID = new Map(ITEMS.map((i) => [i.id, i]));
export const TIER_WEIGHTS = [70, 25, 5]; // %
export const PITY = 10; // 10번째까지 희귀 이상이 없으면 10번째는 희귀 이상
// 참여 횟수 → 단계: 1 빼꼼(금 간 알) · 2 아기(부화) · 3 청소년 · 4 어른
export const STAGE_MIN = { 2: 1, 3: 2, 4: 4 };
export const stageOf = (participated) => (participated >= STAGE_MIN[4] ? 4 : participated >= STAGE_MIN[3] ? 3 : participated >= STAGE_MIN[2] ? 2 : 1);

export class BirdError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

// 참여 횟수 반영: 늘어난 만큼 상자(earned)를 더하고, 가장 높았던 단계(peak)를 기억한다. 리셋으로 줄면 기준(seen)만 낮춘다
export const syncBird = (bird, participated) => {
  if (!bird) return { bird, changed: false };
  const seen = bird.seen || 0;
  const earned = (bird.earned || 0) + Math.max(0, participated - seen);
  const peak = Math.max(bird.peak || 1, stageOf(participated));
  const changed = seen !== participated || earned !== (bird.earned || 0) || peak !== (bird.peak || 1);
  return { bird: changed ? { ...bird, seen: participated, earned, peak, v: (bird.v || 0) + 1 } : bird, changed };
};
const stageNow = (bird, participated) => Math.max(stageOf(participated), bird?.peak || 1);

// 상자: 알 고를 때 1개(가입 선물) + 참여 1번마다 1개(earned) + 운영진이 준 것 − 연 것
export const boxesAvailable = (bird, participated, gifts = 0) => {
  if (!bird) return 0;
  const earned = syncBird(bird, participated).bird.earned || 0;
  return Math.max(0, 1 + earned + (Number(gifts) || 0) - (bird.opened || 0));
};

export const newBird = (egg, rng = Math.random) => {
  const n = Number(egg);
  if (!Number.isInteger(n) || n < 0 || n >= EGG_COUNT) throw new BirdError(400, '고를 수 없는 알이에요.');
  return { egg: n, species: SPECIES[Math.floor(rng() * SPECIES.length) % SPECIES.length], items: [], equip: {}, opened: 0, dry: 0, seen: 0, earned: 0, peak: 1, v: 1 };
};

const pickTier = (dry, rng) => {
  if (dry >= PITY - 1) { // 천장: 희귀 · 전설 비율대로
    return rng() * (TIER_WEIGHTS[1] + TIER_WEIGHTS[2]) < TIER_WEIGHTS[1] ? 1 : 2;
  }
  const r = rng() * 100;
  return r < TIER_WEIGHTS[0] ? 0 : r < TIER_WEIGHTS[0] + TIER_WEIGHTS[1] ? 1 : 2;
};

// 다 모았는가
export const collectedAll = (bird) => new Set(bird?.items || []).size >= ITEMS.length;

// 상자 하나 열기 → { bird: 바뀐 값, result: { itemId, tier } }. 아직 없는 아이템만 나온다
// 뽑힌 등급에 남은 아이템이 없으면 남은 등급 중에서 같은 비율로 다시 고른다
export const openBox = (bird, participated, gifts = 0, rng = Math.random) => {
  if (!bird) throw new BirdError(409, '먼저 알을 골라 주세요.');
  if (collectedAll(bird)) throw new BirdError(409, '아이템을 모두 모았어요!');
  if (boxesAvailable(bird, participated, gifts) < 1) throw new BirdError(409, '열 수 있는 상자가 없어요. 활동에 참여하면 상자를 받아요.');
  const owned = new Set(bird.items || []);
  const left = (t) => ITEMS.filter((i) => i.tier === t && !owned.has(i.id));
  let tier = pickTier(bird.dry || 0, rng);
  if (!left(tier).length) {
    const tiers = [0, 1, 2].filter((t) => left(t).length);
    const total = tiers.reduce((a, t) => a + TIER_WEIGHTS[t], 0);
    let r = rng() * total;
    tier = tiers.find((t) => (r -= TIER_WEIGHTS[t]) < 0) ?? tiers[tiers.length - 1];
  }
  const pool = left(tier);
  const item = pool[Math.floor(rng() * pool.length) % pool.length];
  const next = {
    ...bird,
    items: [...owned, item.id],
    opened: (bird.opened || 0) + 1,
    dry: tier >= 1 ? 0 : (bird.dry || 0) + 1,
    v: (bird.v || 0) + 1
  };
  return { bird: next, result: { itemId: item.id, tier } };
};

// 꾸미기 저장: 가진 아이템만, 칸이 맞는 것만. 부화(아기) 전에는 입힐 수 없다
export const setEquip = (bird, participated, equip) => {
  if (!bird) throw new BirdError(409, '먼저 알을 골라 주세요.');
  if (stageNow(bird, participated) < 2) throw new BirdError(409, '알이 깨어나면 꾸밀 수 있어요.');
  const owned = new Set(bird.items || []);
  const next = {};
  for (const slot of SLOTS) {
    const id = equip?.[slot];
    if (id === undefined || id === null || id === '') continue;
    const item = ITEM_BY_ID.get(String(id));
    if (!item || item.slot !== slot) throw new BirdError(400, '이 칸에 입힐 수 없는 아이템이에요.');
    if (!owned.has(item.id)) throw new BirdError(403, '아직 갖고 있지 않은 아이템이에요.');
    next[slot] = item.id;
  }
  return { ...bird, equip: next, v: (bird.v || 0) + 1 };
};

// 화면에 보낼 값: 부화 전에는 무슨 새인지 보내지 않는다(비밀)
export const publicBird = (bird, participated, gifts = 0) => {
  if (!bird) return null;
  const stage = stageNow(bird, participated);
  return {
    egg: bird.egg,
    stage,
    ...(stage >= 2 ? { species: speciesOf(bird.species) } : {}),
    items: bird.items || [],
    equip: stage >= 2 ? bird.equip || {} : {},
    boxes: collectedAll(bird) ? 0 : boxesAvailable(bird, participated, gifts),
    complete: collectedAll(bird),
    pityLeft: PITY - (bird.dry || 0)
  };
};

// 랭킹(나무숲 자리)용: 알 색 · (부화했으면) 새 · 입힌 것만
export const forestBird = (bird, count) => {
  if (!bird) return null;
  const stage = stageNow(bird, count);
  return { egg: bird.egg, stage, ...(stage >= 2 ? { species: speciesOf(bird.species), equip: bird.equip || {} } : {}) };
};
