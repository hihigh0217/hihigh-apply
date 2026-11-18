// 로그인 화면 왼쪽: 두 잎이 펼쳐진 새싹 + 바닥에 누운 회녹색 고리 3개 (SVG)
// - 새싹: 밑동(흙)은 고정, 줄기 · 잎만 약 5초 주기로 ±2.4도 이내로 아주 부드럽게 흔들림
// - 고리: 수평으로 누운 채 26 ~ 34초에 한 바퀴씩 천천히 돎(짧은 끊김 + 작은 점으로 회전이 은은하게 보이게)
// - 화면 밖 · 숨은 탭에서는 멈춤, '동작 줄이기'면 정지 화면
const NS = 'http://www.w3.org/2000/svg';
const C = {
  leaf: '#94BE78', leafDark: '#6F9A5E', stem: '#7AA466', soil: '#DCC7A8', soilDark: '#CDB592',
  ring: '#8FA88E', dot: '#8FAF86', grass: '#8DB57A'
};
const W = 600; const H = 420;
const CX = 300; const GROUND = 292; // 새싹 밑동(흙 가운데)
const FLAT = 0.25; // 고리를 눕힌 정도(세로 / 가로)
const RINGS = [
  { r: 92, period: 30, dir: 1, opacity: 0.55, dash: [0.58, 0.03, 0.36, 0.03] },
  { r: 152, period: 34, dir: -1, opacity: 0.45, dash: [0.71, 0.025, 0.24, 0.025], dot: 0.4 },
  { r: 222, period: 26, dir: 1, opacity: 0.35, dash: [0.46, 0.02, 0.5, 0.02], dot: 2.6 }
];
const SWAY_PERIOD = 5; // 초
const SWAY_DEG = 2.4;

const el = (name, attrs = {}, parent) => {
  const n = document.createElementNS(NS, name);
  Object.entries(attrs).forEach(([k, v]) => n.setAttribute(k, v));
  if (parent) parent.appendChild(n);
  return n;
};

export const initGateScene = (host) => {
  if (!host) return undefined;
  const svg = el('svg', { viewBox: `0 0 ${W} ${H}`, preserveAspectRatio: 'xMidYMid slice', 'aria-hidden': 'true', focusable: 'false' });

  // 1) 바닥 고리 3개: 원을 돌린 뒤 세로로 눌러서(수평으로 누운 모양 유지) 회전만 보이게
  const ringParts = RINGS.map((ring) => {
    const g = el('g', { transform: `translate(${CX} ${GROUND + 4}) scale(1 ${FLAT})` }, svg);
    const len = 2 * Math.PI * ring.r;
    const circle = el('circle', {
      r: ring.r, fill: 'none', stroke: C.ring, 'stroke-width': 1.3, 'stroke-opacity': ring.opacity,
      'vector-effect': 'non-scaling-stroke', 'stroke-linecap': 'round',
      'stroke-dasharray': ring.dash.map((k) => (k * len).toFixed(1)).join(' ')
    }, g);
    const dot = ring.dot === undefined ? null : el('circle', { r: 3.2, fill: C.dot, 'fill-opacity': Math.min(1, ring.opacity + 0.3) }, svg);
    return { ring, circle, dot };
  });

  // 2) 작은 풀 두 포기(최소한)
  const grass = (x, y, s) => el('path', {
    d: `M${x} ${y}q-2-9-7-14M${x} ${y}q1-10 5-16M${x + 2} ${y}q4-6 9-8`, transform: `translate(${x} ${y}) scale(${s}) translate(${-x} ${-y})`,
    stroke: C.grass, 'stroke-width': 2.4, 'stroke-linecap': 'round', fill: 'none', opacity: 0.85
  }, svg);
  grass(176, 262, 1); grass(430, 270, 0.9);

  // 3) 새싹: 흙(고정) + 줄기 · 잎(밑동을 축으로 흔들림)
  el('ellipse', { cx: CX, cy: GROUND + 2, rx: 46, ry: 10, fill: C.soil }, svg);
  el('path', { d: `M${CX - 20} ${GROUND + 3}q20 -4 40 1`, stroke: C.soilDark, 'stroke-width': 2, fill: 'none', 'stroke-linecap': 'round', opacity: 0.7 }, svg);
  const plant = el('g', {}, svg);
  const TOP = GROUND - 118;
  el('path', { d: `M${CX} ${GROUND + 2} C${CX + 4} ${GROUND - 40} ${CX - 5} ${GROUND - 80} ${CX + 1} ${TOP}`, stroke: C.stem, 'stroke-width': 10, 'stroke-linecap': 'round', fill: 'none' }, plant);
  const leaves = el('g', { transform: `translate(${CX + 1} ${TOP})` }, plant);
  const leafPath = 'M0 0C-3-13-17-24-31-19C-35-7-20 3 0 0Z';
  el('path', { d: leafPath, fill: C.leaf, transform: 'rotate(4) scale(2.7)' }, leaves);
  el('path', { d: leafPath, fill: C.leafDark, transform: 'scale(-1 1) rotate(10) scale(3.1)' }, leaves);
  // 잎맥(아주 옅게)
  el('path', { d: 'M-6 -4q-28-14-66-30', stroke: '#fff', 'stroke-opacity': 0.22, 'stroke-width': 2, fill: 'none', 'stroke-linecap': 'round' }, leaves);
  el('path', { d: 'M6 -6q30-18 76-36', stroke: '#fff', 'stroke-opacity': 0.16, 'stroke-width': 2, fill: 'none', 'stroke-linecap': 'round' }, leaves);

  host.replaceChildren(svg);

  const render = (t) => {
    const phase = (t / SWAY_PERIOD) * Math.PI * 2;
    const sway = SWAY_DEG * Math.sin(phase);
    plant.setAttribute('transform', `rotate(${sway.toFixed(3)} ${CX} ${GROUND + 2})`);
    leaves.setAttribute('transform', `translate(${CX + 1} ${TOP}) rotate(${(1.2 * Math.sin(phase - 0.7)).toFixed(3)})`);
    ringParts.forEach(({ ring, circle, dot }) => {
      const deg = ring.dir * (t / ring.period) * 360;
      circle.setAttribute('transform', `rotate(${deg.toFixed(2)})`);
      if (dot) {
        const a = (deg * Math.PI) / 180 + ring.dot;
        dot.setAttribute('cx', (CX + ring.r * Math.cos(a)).toFixed(1));
        dot.setAttribute('cy', (GROUND + 4 + ring.r * FLAT * Math.sin(a)).toFixed(1));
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
    const hidden = host.closest('.hidden');
    if (reduce.matches) { stop(); render(0); return; }
    if (visible && onScreen && !hidden) { if (!raf) raf = requestAnimationFrame(frame); } else stop();
  };
  document.addEventListener('visibilitychange', () => { visible = document.visibilityState === 'visible'; sync(); });
  if ('IntersectionObserver' in window) new IntersectionObserver(([entry]) => { onScreen = entry.isIntersecting; sync(); }).observe(host);
  reduce.addEventListener?.('change', sync);
  render(0);
  sync();
  // 시험용: 특정 시점 그림 보기
  return { renderAt: (t) => { frozen = true; stop(); render(t); } };
};
