// 로그인 화면 왼쪽: 두 잎이 펼쳐진 새싹 + 납작한 연두 땅 + 바닥에 누운 회녹색 고리 3개 (SVG)
// - 새싹: 밑동(흙)은 고정, 줄기 · 잎만 5초 주기로 ±2도 이내로 아주 작게 흔들림
// - 고리: 수평으로 누운 채 27 ~ 33초에 한 바퀴씩 천천히 돎(짧은 끊김 + 작은 점으로 회전이 은은하게 보이게)
// - 화면 밖 · 숨은 탭에서는 멈춤, '동작 줄이기'면 정지 화면
const NS = 'http://www.w3.org/2000/svg';
const C = {
  leaf: '#9CC77E', leafShade: '#86B76A', leafDark: '#8ABB6E', leafDarkShade: '#73A65A', stem: '#7FAE66',
  ground: '#CFE4B0', soil: '#E0CBA8', ring: '#8FA88E', dot: '#8FAF86', grass: '#7FB060'
};
const W = 600; const H = 420;
const CX = 300; const GROUND = 262; // 새싹 밑동(흙 가운데)
const FLAT = 0.24; // 고리 · 땅을 눕힌 정도(세로 / 가로)
const RINGS = [
  { r: 112, period: 30, dir: 1, opacity: 0.5, dash: [0.6, 0.03, 0.34, 0.03] },
  { r: 143, period: 33, dir: -1, opacity: 0.42, dash: [0.72, 0.025, 0.23, 0.025] },
  { r: 178, period: 27, dir: 1, opacity: 0.36, dash: [0.47, 0.02, 0.49, 0.02], dot: 0.5 }
];
const SWAY_PERIOD = 5; // 초
const SWAY_DEG = 2;

const el = (name, attrs = {}, parent) => {
  const n = document.createElementNS(NS, name);
  Object.entries(attrs).forEach(([k, v]) => n.setAttribute(k, v));
  if (parent) parent.appendChild(n);
  return n;
};

// 끝이 부드럽게 좁아지는 타원형 잎(밑동 0,0 → 끝 1,-0.2 방향). 아래쪽 절반만 살짝 진하게(두 톤)
const LEAF = 'M0 0C.22-.3.66-.42 1-.2C.74.04.32.1 0 0Z';
const LEAF_SHADE = 'M0 0C.32.1.74.04 1-.2C.7-.1.3-.04 0 0Z';

export const initGateScene = (host) => {
  if (!host) return undefined;
  const svg = el('svg', { viewBox: `0 0 ${W} ${H}`, preserveAspectRatio: 'xMidYMid slice', 'aria-hidden': 'true', focusable: 'false' });

  // 1) 바닥 고리 3개: 원을 돌린 뒤 세로로 눌러서(수평으로 누운 모양 유지) 끊김 · 점만 도는 것처럼 보이게
  const ringParts = RINGS.map((ring) => {
    const g = el('g', { transform: `translate(${CX} ${GROUND + 2}) scale(1 ${FLAT})` }, svg);
    const len = 2 * Math.PI * ring.r;
    const circle = el('circle', {
      r: ring.r, fill: 'none', stroke: C.ring, 'stroke-width': 1.2, 'stroke-opacity': ring.opacity,
      'vector-effect': 'non-scaling-stroke', 'stroke-linecap': 'round',
      'stroke-dasharray': ring.dash.map((k) => (k * len).toFixed(1)).join(' ')
    }, g);
    const dot = ring.dot === undefined ? null : el('circle', { r: 3.4, fill: C.dot, 'fill-opacity': 0.85 }, svg);
    return { ring, circle, dot };
  });

  // 2) 납작한 연두 땅 + 가장자리 작은 풀 3포기
  el('ellipse', { cx: CX, cy: GROUND + 2, rx: 94, ry: 94 * FLAT, fill: C.ground }, svg);
  const grass = (x, y, s = 1) => el('path', {
    d: 'M0 0q-2-7-6-11M0 0q1-8 5-13', transform: `translate(${x} ${y}) scale(${s})`,
    stroke: C.grass, 'stroke-width': 2.6, 'stroke-linecap': 'round', fill: 'none'
  }, svg);
  grass(234, 252); grass(368, 254, 0.9); grass(282, 284, 0.85);

  // 3) 흙(고정) + 줄기 · 잎(밑동을 축으로 흔들림)
  el('ellipse', { cx: CX, cy: GROUND + 1, rx: 30, ry: 7, fill: C.soil }, svg);
  const plant = el('g', {}, svg);
  const TOP = GROUND - 104;
  el('path', { d: `M${CX} ${GROUND + 1} C${CX + 1} ${GROUND - 36} ${CX + 8} ${GROUND - 68} ${CX + 2} ${TOP}`, stroke: C.stem, 'stroke-width': 6.5, 'stroke-linecap': 'round', fill: 'none' }, plant);
  const leaves = el('g', { transform: `translate(${CX + 2} ${TOP})` }, plant);
  const leaf = (flip, len, angle, tone, shade) => {
    const g = el('g', { transform: `${flip ? 'scale(-1 1) ' : ''}rotate(${angle}) scale(${len})` }, leaves);
    el('path', { d: LEAF, fill: tone }, g);
    el('path', { d: LEAF_SHADE, fill: shade }, g);
  };
  leaf(true, 100, -14, C.leaf, C.leafShade); // 왼쪽 잎
  leaf(false, 112, -20, C.leafDark, C.leafDarkShade); // 오른쪽 잎(조금 더 길게)

  host.replaceChildren(svg);

  const render = (t) => {
    const phase = (t / SWAY_PERIOD) * Math.PI * 2;
    plant.setAttribute('transform', `rotate(${(SWAY_DEG * Math.sin(phase)).toFixed(3)} ${CX} ${GROUND + 1})`);
    leaves.setAttribute('transform', `translate(${CX + 2} ${TOP}) rotate(${(1 * Math.sin(phase - 0.7)).toFixed(3)})`);
    ringParts.forEach(({ ring, circle, dot }) => {
      const deg = ring.dir * (t / ring.period) * 360;
      circle.setAttribute('transform', `rotate(${deg.toFixed(2)})`);
      if (dot) {
        const a = (deg * Math.PI) / 180 + ring.dot;
        dot.setAttribute('cx', (CX + ring.r * Math.cos(a)).toFixed(1));
        dot.setAttribute('cy', (GROUND + 2 + ring.r * FLAT * Math.sin(a)).toFixed(1));
      }
    });
  };

  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)');
  let raf = 0; let startAt = 0; let elapsed = 0; let frozen = false;
  let visible = document.visibilityState !== 'hidden'; let onScreen = true;
  const frame = (now) => {
    if (!startAt) startAt = now - elapsed * 1000;
    elapsed = (now - startAt) / 1000;
    render(elapsed);
    raf = requestAnimationFrame(frame);
  };
  const stop = () => { cancelAnimationFrame(raf); raf = 0; startAt = 0; };
  const sync = () => {
    if (frozen) return;
    if (reduce.matches) { stop(); render(0); return; }
    if (visible && onScreen && !host.closest('.hidden')) { if (!raf) raf = requestAnimationFrame(frame); } else stop();
  };
  document.addEventListener('visibilitychange', () => { visible = document.visibilityState === 'visible'; sync(); });
  if ('IntersectionObserver' in window) new IntersectionObserver(([entry]) => { onScreen = entry.isIntersecting; sync(); }).observe(host);
  reduce.addEventListener?.('change', sync);
  render(0);
  sync();
  // 시험용: 특정 시점 그림 보기
  return { renderAt: (t) => { frozen = true; stop(); render(t); } };
};
