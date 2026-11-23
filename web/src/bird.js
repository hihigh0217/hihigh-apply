// 내 새(도트 그림) — 서버 hello-world/bird.mjs 와 같은 값(새 · 아이템 id · 단계 기준)
// 그림: public/bird/*.png (128×128, web/tools/bird-art 에서 만든다). 몸 · 아이템 · 배경을 같은 칸에 겹쳐 그린다
export const EGG_COUNT = 7;
export const SPECIES = {
  chamsae: { name: '짹짹이', stages: { 2: '짹짹', 3: '짹짹이', 4: '대장짹' } },
  byeong: { name: '꼬꼬', stages: { 2: '삐약', 3: '꼬꼬롱', 4: '대장꼬꼬' } },
  penguin: { name: '펭펭이', stages: { 2: '펭콩', 3: '펭펭이', 4: '대장펭' } },
  ori: { name: '꽥꽥이', stages: { 2: '꽥꽥', 3: '꽥꽥이', 4: '대장꽥' } },
  buong: { name: '부엉이', stages: { 2: '부엉콩', 3: '부엉롱', 4: '박사부엉' } },
  aengmu: { name: '앵무새', stages: { 2: '앵콩', 3: '앵앵이', 4: '대장앵무' } },
  kkachi: { name: '까치', stages: { 2: '깍깍', 3: '깍깍이', 4: '대장까치' } }
};
export const SLOTS = [['head', '머리'], ['face', '얼굴'], ['body', '몸'], ['bg', '배경']];
export const TIERS = ['일반', '희귀', '전설'];
export const ITEMS = [
  ['sprout', 'head', 0, '새싹 머리핀'], ['beanie', 'head', 0, '딸기 비니'], ['ribbon', 'head', 0, '리본 머리띠'], ['party', 'head', 1, '고깔모자'], ['crown', 'head', 2, '반짝 왕관'],
  ['hearts', 'face', 0, '볼터치 하트'], ['glasses', 'face', 0, '동글 안경'], ['stars', 'face', 1, '별 선글라스'],
  ['scarf', 'body', 0, '빨간 목도리'], ['bowtie', 'body', 0, '나비넥타이'], ['tee', 'body', 1, '하이하이 단체티'], ['tongs', 'body', 1, '연탄 집게'],
  ['sky', 'bg', 0, '구름 하늘'], ['flower', 'bg', 0, '꽃밭'], ['rainbow', 'bg', 2, '무지개']
].map(([id, slot, tier, name]) => ({ id, slot, tier, name }));
export const ITEM = Object.fromEntries(ITEMS.map((i) => [i.id, i]));
export const SHARD_COST = 5;

// 참여 횟수 → 단계(서버 STAGE_MIN 과 같게): 빼꼼(금 간 알) → 아기(부화) → 청소년 → 어른
export const BIRD_STAGES = [
  { stage: 1, min: 0, name: '빼꼼', line: '알에 금이 갔어요. 활동 1번이면 깨어나요!' },
  { stage: 2, min: 1, name: '아기', line: '알에서 깨어났어요!' },
  { stage: 3, min: 2, name: '청소년', line: '깃털이 자라고 있어요.' },
  { stage: 4, min: 4, name: '어른', line: '어엿한 어른 새! 활동마다 깃털 상자를 받아요.' }
];
// minStage: 서버가 기억한 가장 높았던 단계(기수 리셋으로 횟수가 0이 돼도 단계는 그대로)
export const birdStageOf = (count, minStage = 1) => {
  let index = Math.max(0, (minStage || 1) - 1);
  BIRD_STAGES.forEach((s, i) => { if (count >= s.min && i > index) index = i; });
  const cur = BIRD_STAGES[index];
  const next = BIRD_STAGES[index + 1] || null;
  return { index, ...cur, next, remain: next ? next.min - count : 0, progress: next ? (count - cur.min) / (next.min - cur.min) : 1 };
};

const src = (name) => `/bird/${name}.png`;
const img = (name, cls = '') => `<img src="${src(name)}" alt="" class="${cls}" draggable="false">`;

// 이 새 이름(단계별). 부화 전이면 '수수께끼 알'
export const birdName = (bird, stage = bird?.stage) => (bird?.species && stage >= 2 ? SPECIES[bird.species].stages[stage] : '수수께끼 알');
export const speciesName = (bird) => (bird?.species ? SPECIES[bird.species].name : '');

// 겹친 그림. bird 가 없으면(아직 알을 안 골랐으면) 빈 알 자리
export const birdArt = (bird, { stage = bird?.stage, equip = bird?.equip, preview = null, label = '' } = {}) => {
  if (!bird) return `<span class="bird bird-none" role="img" aria-label="아직 고른 알이 없어요"><span>?</span></span>`;
  const aria = label || (bird.species && stage >= 2 ? `${birdName(bird, stage)}(${speciesName(bird)})` : '금이 간 수수께끼 알');
  if (!bird.species || stage < 2) return `<span class="bird is-egg" role="img" aria-label="${aria}">${img(`crack-${bird.egg}`)}</span>`;
  const wear = { ...(equip || {}), ...(preview ? { [ITEM[preview].slot]: preview } : {}) };
  const layers = [
    wear.bg ? img(`bg-${wear.bg}`, 'bird-bg') : '',
    img(`${bird.species}-${stage}`),
    ...['body', 'face', 'head'].map((slot) => (wear[slot] ? img(`item-${wear[slot]}-${stage}`) : ''))
  ];
  return `<span class="bird${wear.bg ? ' has-bg' : ''}" role="img" aria-label="${aria}">${layers.join('')}</span>`;
};
export const eggArt = (i, cls = '') => `<span class="bird ${cls}">${img(`egg-${i}`)}</span>`;
export const itemArt = (id) => `<span class="bird">${ITEM[id].slot === 'bg' ? img(`bg-${id}`, 'bird-bg') : img(`item-${id}-4`)}</span>`;
export const boxArt = (open = false) => `<span class="bird">${img(open ? 'box-open' : 'box')}</span>`;

// 미리 받아 두기(연출 중 깜빡임 방지)
export const preloadBird = (names) => names.forEach((n) => { const i = new Image(); i.src = src(n); });
