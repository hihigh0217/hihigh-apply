// 로그인 화면 왼쪽: 새싹이 자라 가지가 뻗고 → 하이하이 손 로고가 되는 애니메이션 (SVG, 한 주기 약 9.6초)
// - 화면 밖이거나 탭이 숨겨지면 멈춤, '동작 줄이기'면 완성된 손을 정지 화면으로
// - 크기는 고정(viewBox)이라 애니메이션이 패널 · 폼 위치를 움직이지 않음
import { HAND_PATH, HAND_VIEWBOX } from './hand-path.js';

const NS = 'http://www.w3.org/2000/svg';
const LOGO = '#285445';
const LEAF = '#7DB867';
const LEAF_DARK = '#5E9E4F';
const STEM = '#5E9E4F';
const CYCLE = 9.6; // 초

// 손 안쪽을 지나는 가지(손목 → 다섯 손가락) 중심선. 점을 이어 부드러운 곡선으로 만든다
const STEM_PTS = [[172, 400], [171, 372], [169, 342], [166, 316]];
const BRANCHES = [
  { pts: [[166, 316], [132, 306], [100, 286], [60, 240], [24, 193]], start: 2.15, dur: 1.35, width: 82, fat: 34 }, // 엄지
  { pts: [[166, 314], [122, 286], [84, 206], [59, 104], [50, 50]], start: 1.95, dur: 1.75, width: 62, fat: 32 }, // 검지
  { pts: [[166, 314], [137, 290], [129, 200], [124, 100], [121, 18]], start: 1.8, dur: 1.9, width: 66, fat: 40 }, // 중지
  { pts: [[166, 314], [170, 252], [181, 150], [193, 36]], start: 1.9, dur: 1.8, width: 62, fat: 34 }, // 약지
  { pts: [[166, 316], [205, 300], [225, 250], [244, 150], [252, 70]], start: 2.05, dur: 1.7, width: 66, fat: 32 } // 새끼
];

// Catmull-Rom → 베지어
const smoothPath = (pts) => {
  let d = `M${pts[0][0]} ${pts[0][1]}`;
  for (let i = 0; i < pts.length - 1; i += 1) {
    const p0 = pts[i - 1] || pts[i]; const p1 = pts[i]; const p2 = pts[i + 1]; const p3 = pts[i + 2] || p2;
    const c1 = [p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6];
    const c2 = [p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6];
    d += ` C${c1[0].toFixed(1)} ${c1[1].toFixed(1)} ${c2[0].toFixed(1)} ${c2[1].toFixed(1)} ${p2[0]} ${p2[1]}`;
  }
  return d;
};

const clamp = (v) => Math.max(0, Math.min(1, v));
const seg = (t, a, b) => clamp((t - a) / (b - a));
const easeInOut = (x) => (x < 0.5 ? 4 * x * x * x : 1 - (-2 * x + 2) ** 3 / 2);
const easeOut = (x) => 1 - (1 - x) ** 3;
// 자라는 속도에 완급: 빠르게 올라오다 잠깐 숨 고르고 다시 뻗음
const growEase = (x) => easeOut(x) * 0.86 + Math.sin(x * Math.PI) ** 2 * 0.0 + (x > 0.55 ? easeInOut((x - 0.55) / 0.45) * 0.14 : 0);
const mix = (a, b, k) => a + (b - a) * k;
const hexMix = (h1, h2, k) => {
  const p = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const [a, b] = [p(h1), p(h2)];
  return `rgb(${a.map((v, i) => Math.round(mix(v, b[i], k))).join(',')})`;
};
const el = (name, attrs = {}, parent) => {
  const n = document.createElementNS(NS, name);
  Object.entries(attrs).forEach(([k, v]) => n.setAttribute(k, v));
  if (parent) parent.appendChild(n);
  return n;
};

export const initGateSprout = (host) => {
  if (!host) return;
  const { w, h } = HAND_VIEWBOX;
  const svg = el('svg', { viewBox: `0 0 ${w} ${h}`, role: 'img', 'aria-label': 'HI-HIGH 손 로고', class: 'sprout-svg', overflow: 'visible' });
  const uid = `gs${Math.random().toString(36).slice(2, 7)}`;
  const defs = el('defs', {}, svg);
  const mask = el('mask', { id: `${uid}m`, maskUnits: 'userSpaceOnUse', x: 0, y: 0, width: w, height: h }, defs);
  el('rect', { x: 0, y: 0, width: w, height: h, fill: 'black' }, mask);
  const maskStem = el('path', { d: smoothPath(STEM_PTS), stroke: 'white', 'stroke-linecap': 'round', fill: 'none' }, mask);
  const maskBranches = BRANCHES.map((b) => el('path', { d: smoothPath(b.pts), stroke: 'white', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', fill: 'none' }, mask));
  const maskPalm = el('circle', { cx: 160, cy: 312, r: 0, fill: 'white' }, mask);
  const maskAll = el('rect', { x: 0, y: 0, width: w, height: h, fill: 'white', opacity: 0 }, mask);

  // 굵어진 줄기 끝이 바닥 아래로 둥글게 삐져나오지 않게 손 아래쪽 경계에서 자른다
  const clip = el('clipPath', { id: `${uid}c` }, defs);
  el('rect', { x: -60, y: -60, width: w + 120, height: h + 60 }, clip);
  const root = el('g', { class: 'sprout-root' }, svg);
  const hand = el('path', { d: HAND_PATH, fill: LOGO, 'fill-rule': 'evenodd', mask: `url(#${uid}m)` }, root);
  const lines = el('g', { 'clip-path': `url(#${uid}c)` }, root);
  const stem = el('path', { d: smoothPath(STEM_PTS), stroke: STEM, 'stroke-width': 7, 'stroke-linecap': 'round', fill: 'none' }, lines);
  const branches = BRANCHES.map((b) => el('path', { d: smoothPath(b.pts), stroke: STEM, 'stroke-width': 6, 'stroke-linecap': 'round', fill: 'none' }, lines));
  // 새싹 잎 두 장(기존 새싹 그림과 같은 모양 · 색)
  const leaves = el('g', {}, root);
  const leafL = el('path', { d: 'M0 0c-16 0-26-10-30-24 15-7 27 6 30 24z', fill: LEAF }, leaves);
  const leafR = el('path', { d: 'M0 0c16 0 26-10 30-24-15-7-27 6-30 24z', fill: LEAF_DARK }, leaves);

  host.replaceChildren(svg);

  const lens = { stem: stem.getTotalLength(), branches: branches.map((b) => b.getTotalLength()) };
  stem.style.strokeDasharray = lens.stem;
  maskStem.style.strokeDasharray = lens.stem;
  branches.forEach((b, i) => { b.style.strokeDasharray = lens.branches[i]; maskBranches[i].style.strokeDasharray = lens.branches[i]; });

  const render = (t) => {
    // 0 ~ 1.6초: 작은 줄기가 올라오고 잎이 펼쳐짐(새싹) → 1.6 ~ 2.0초: 줄기가 위로
    const appear = seg(t, 0, 0.5);
    const stemK = growEase(seg(t, 0.15, 2.0));
    stem.style.strokeDashoffset = lens.stem * (1 - stemK);
    // 잎: 줄기 끝을 따라가며 펼쳐졌다가(0.6~1.5) 가지가 뻗을 때 작아지며 사라짐(2.3~3.0)
    const tip = stem.getPointAtLength(Math.max(0.1, lens.stem * Math.min(stemK, 0.42)));
    const open = easeOut(seg(t, 0.6, 1.5));
    const away = easeInOut(seg(t, 2.3, 3.0));
    const leafScale = (0.2 + 0.8 * open) * (1 - 0.75 * away) * 0.95;
    leaves.setAttribute('transform', `translate(${tip.x} ${tip.y}) scale(${leafScale.toFixed(3)})`);
    leafL.setAttribute('transform', `rotate(${mix(40, 0, open)})`);
    leafR.setAttribute('transform', `rotate(${mix(-40, 0, open)})`);
    leaves.style.opacity = Math.min(appear, 1 - away);

    // 1.8 ~ 4.0초: 가지가 갈라져 다섯 손가락 쪽으로 뻗음(조금씩 시간차)
    const ks = BRANCHES.map((b) => growEase(seg(t, b.start, b.start + b.dur)));
    branches.forEach((p, i) => { p.style.strokeDashoffset = lens.branches[i] * (1 - ks[i]); });
    // 줄기 색: 새싹 초록 → 로고 짙은 초록
    const deepen = easeInOut(seg(t, 2.6, 4.2));
    const stroke = hexMix(STEM, LOGO, deepen);
    stem.style.stroke = stroke; branches.forEach((p) => { p.style.stroke = stroke; });
    // 3.9 ~ 4.8초: 가지가 둥글게 굵어지며 손가락 · 손목 모양이 됨
    const fat = easeInOut(seg(t, 3.9, 4.8));
    stem.style.strokeWidth = mix(mix(7, 9, deepen) + 2, 70, fat);
    branches.forEach((p, i) => { p.style.strokeWidth = mix(mix(7, 9, deepen), BRANCHES[i].fat, fat); });

    // 4.0 ~ 5.4초: 가지가 굵어지며 손가락 · 손목 모양으로 정리(손 로고가 가지에서부터 드러남), 가지 선은 사라짐
    const g = easeInOut(seg(t, 4.3, 5.2));
    maskStem.style.strokeDashoffset = lens.stem * (1 - stemK);
    maskStem.style.strokeWidth = 4 + g * 150;
    maskBranches.forEach((p, i) => { p.style.strokeDashoffset = lens.branches[i] * (1 - ks[i]); p.style.strokeWidth = 4 + g * BRANCHES[i].width; });
    maskPalm.setAttribute('r', (g * 70).toFixed(1));
    maskAll.setAttribute('opacity', easeInOut(seg(t, 4.9, 5.3)).toFixed(3));
    hand.style.opacity = seg(t, 4.3, 4.6);
    // 4.75 ~ 5.4초: 굵은 가지가 걷히면서 손 로고의 안쪽 모양(빈 곳)이 드러남
    const linesOut = easeInOut(seg(t, 4.75, 5.4));
    stem.style.opacity = 1 - linesOut; branches.forEach((p) => { p.style.opacity = 1 - linesOut; });

    // 5.4 ~ 5.85초: '뿅' 살짝 커졌다 제자리(짧고 부드러운 탄성)
    const pop = seg(t, 5.4, 5.85);
    const s = 1 + Math.sin(pop * Math.PI) * 0.06 * (1 - pop * 0.4);
    // 5.85 ~ 8.85초: 3초 유지 → 8.85 ~ 9.6초: 은은하게 사라짐
    const fade = easeInOut(seg(t, 8.85, 9.5));
    root.setAttribute('transform', `translate(${w / 2} ${h}) scale(${s.toFixed(4)}) translate(${-w / 2} ${-h})`);
    root.style.opacity = (1 - fade) * (t < 0.5 ? appear : 1);
  };

  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)');
  let raf = 0; let startAt = 0; let elapsed = 0; let visible = true; let onScreen = true; let frozen = false;
  const frame = (now) => {
    if (!startAt) startAt = now - elapsed * 1000;
    elapsed = ((now - startAt) / 1000) % CYCLE;
    render(elapsed);
    raf = requestAnimationFrame(frame);
  };
  const stop = () => { cancelAnimationFrame(raf); raf = 0; startAt = 0; };
  const sync = () => {
    if (frozen) return;
    if (reduce.matches) { stop(); render(7); return; } // 완성된 손 정지 화면
    if (visible && onScreen) { if (!raf) raf = requestAnimationFrame(frame); } else stop();
  };
  document.addEventListener('visibilitychange', () => { visible = document.visibilityState === 'visible'; sync(); });
  if ('IntersectionObserver' in window) new IntersectionObserver(([entry]) => { onScreen = entry.isIntersecting; sync(); }).observe(host);
  reduce.addEventListener?.('change', sync);
  render(reduce.matches ? 7 : 0);
  sync();
  // 시험용: 특정 시점 그림 보기
  return { renderAt: (t) => { frozen = true; stop(); render(t); } };
};
