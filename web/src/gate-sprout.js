// 로그인 화면 왼쪽: 귀여운 새싹 → 작은 연두빛으로 모임 → 하이하이 손 로고 '뿅' → 한 번 인사 (SVG, 한 주기 약 9.2초)
// - 새싹과 손을 억지로 변형하지 않고, 빛이 모이는 짧은 순간으로 이어 준다
// - 화면 밖이거나 탭이 숨겨지면 멈춤, '동작 줄이기'면 완성된 손 정지 화면
// - 크기는 고정(viewBox)이라 애니메이션이 패널 · 폼 위치를 움직이지 않음
import { HAND_PATH, HAND_VIEWBOX } from './hand-path.js';

const NS = 'http://www.w3.org/2000/svg';
const LOGO = '#285445';
const LEAF = '#7DB867';
const LEAF_DARK = '#5E9E4F';
const GLOW = '#D9F49A';
const CYCLE = 9.2; // 초

const clamp = (v) => Math.max(0, Math.min(1, v));
const seg = (t, a, b) => clamp((t - a) / (b - a));
const easeInOut = (x) => (x < 0.5 ? 4 * x * x * x : 1 - (-2 * x + 2) ** 3 / 2);
const easeOut = (x) => 1 - (1 - x) ** 3;
const easeIn = (x) => x * x * x;
// 살짝 넘쳤다 돌아오는 부드러운 탄성(과하지 않게)
const softBack = (x) => { const c = 1.25; return 1 + (c + 1) * (x - 1) ** 3 + c * (x - 1) ** 2; };
const mix = (a, b, k) => a + (b - a) * k;
const el = (name, attrs = {}, parent) => {
  const n = document.createElementNS(NS, name);
  Object.entries(attrs).forEach(([k, v]) => n.setAttribute(k, v));
  if (parent) parent.appendChild(n);
  return n;
};

export const initGateSprout = (host) => {
  if (!host) return undefined;
  const { w, h } = HAND_VIEWBOX;
  // 새싹 · 빛 · 손 로고가 모두 같은 중심(손 로고의 가운데)에 맞춰진다
  const cx = w / 2; const cy = h / 2;
  const svg = el('svg', { viewBox: `0 0 ${w} ${h}`, role: 'img', 'aria-label': 'HI-HIGH 손 로고', class: 'sprout-svg', overflow: 'visible' });
  const uid = `gs${Math.random().toString(36).slice(2, 7)}`;
  const defs = el('defs', {}, svg);
  const orbGrad = el('radialGradient', { id: `${uid}o` }, defs);
  el('stop', { offset: '0%', 'stop-color': '#FFFFFF', 'stop-opacity': 1 }, orbGrad);
  el('stop', { offset: '45%', 'stop-color': GLOW, 'stop-opacity': 1 }, orbGrad);
  el('stop', { offset: '100%', 'stop-color': GLOW, 'stop-opacity': 0 }, orbGrad);
  const haloGrad = el('radialGradient', { id: `${uid}h` }, defs);
  el('stop', { offset: '0%', 'stop-color': GLOW, 'stop-opacity': 0.75 }, haloGrad);
  el('stop', { offset: '60%', 'stop-color': GLOW, 'stop-opacity': 0.3 }, haloGrad);
  el('stop', { offset: '100%', 'stop-color': GLOW, 'stop-opacity': 0 }, haloGrad);

  // 1) 새싹: 짧은 줄기 + 둥글고 통통한 잎 두 장 (기존 새싹 그림의 색)
  const sprout = el('g', {}, svg);
  const stemTop = { x: cx, y: cy + 4 };
  const stem = el('path', { d: `M${cx} ${cy + 44} C${cx + 1} ${cy + 30} ${cx - 1} ${cy + 16} ${stemTop.x} ${stemTop.y}`, stroke: LEAF_DARK, 'stroke-width': 5, 'stroke-linecap': 'round', fill: 'none' }, sprout);
  const leaves = el('g', { transform: `translate(${stemTop.x} ${stemTop.y})` }, sprout);
  const leafPath = 'M0 0C-3-13-17-24-31-19C-35-7-20 3 0 0Z';
  const leafL = el('path', { d: leafPath, fill: LEAF }, leaves);
  const leafR = el('path', { d: leafPath, fill: LEAF_DARK, transform: 'scale(-1 1)' }, leaves);
  const leafRWrap = el('g', {}, leaves); leafRWrap.appendChild(leafR);
  // 흙 한 줌(새싹이 서 있는 자리)
  const soil = el('ellipse', { cx, cy: cy + 45, rx: 16, ry: 4.5, fill: '#B98A62' }, sprout);
  svg.insertBefore(soil, sprout); // 새싹 뒤에

  // 2) 빛: 가운데로 모이는 작은 연두빛 + 퍼지는 원형 광채
  const halo = el('circle', { cx, cy, r: 0, fill: `url(#${uid}h)` }, svg);
  const orb = el('circle', { cx, cy, r: 0, fill: `url(#${uid}o)` }, svg);

  // 3) 손 로고(원본 외곽선 그대로)
  const handG = el('g', {}, svg);
  el('path', { d: HAND_PATH, fill: LOGO, 'fill-rule': 'evenodd' }, handG);

  host.replaceChildren(svg);
  const stemLen = stem.getTotalLength();
  stem.style.strokeDasharray = stemLen;

  const render = (t) => {
    // ── 새싹 (0 ~ 2.6초)
    const rise = easeInOut(seg(t, 0.1, 0.9));
    stem.style.strokeDashoffset = stemLen * (1 - rise);
    const open = softBack(seg(t, 0.65, 1.45)); // 잎이 펼쳐짐
    const fold = easeInOut(seg(t, 2.55, 3.05)); // 잎이 가운데로 오므라듦
    const leafAngle = mix(55, 0, Math.min(open, 1.08)) + fold * 38;
    const leafScale = clamp(seg(t, 0.6, 0.95)) * mix(1, 0.85, fold);
    leafL.setAttribute('transform', `rotate(${leafAngle.toFixed(2)}) scale(${leafScale.toFixed(3)})`);
    leafRWrap.setAttribute('transform', `rotate(${(-leafAngle).toFixed(2)}) scale(${leafScale.toFixed(3)})`);
    // 살짝 커지면서 좌우로 아주 작게 흔들림(1.5 ~ 2.6초)
    const grow = easeInOut(seg(t, 1.45, 2.2));
    const swayK = seg(t, 1.5, 2.6);
    const sway = Math.sin(swayK * Math.PI * 2) * 3.2 * Math.sin(swayK * Math.PI);
    // 작아지며 빛으로 모임(2.7 ~ 3.15초)
    const shrink = easeIn(seg(t, 2.7, 3.15));
    const SPROUT = 1.75; // 손 로고 크기에 어울리게 새싹을 키움
    const sScale = SPROUT * mix(1, 1.12, grow) * (1 - shrink);
    const pivotY = cy + 44;
    sprout.setAttribute('transform', `translate(${cx} ${pivotY + (cy - pivotY) * shrink}) rotate(${sway.toFixed(2)}) scale(${Math.max(sScale, 0.001).toFixed(3)}) translate(${-cx} ${-pivotY})`);
    sprout.style.opacity = t < 0.12 ? 0 : 1 - seg(t, 3.0, 3.15);
    soil.style.opacity = clamp(seg(t, 0.0, 0.4)) * (1 - easeInOut(seg(t, 2.6, 3.0)));
    soil.setAttribute('rx', (16 * (0.6 + 0.4 * seg(t, 0, 0.4))).toFixed(2));

    // ── 빛 (2.75 ~ 3.6초): 작은 연두빛 → 부드러운 원형 광채
    const gather = easeOut(seg(t, 2.75, 3.15));
    const orbFade = easeInOut(seg(t, 3.25, 3.6));
    orb.setAttribute('r', (24 * gather * (1 + 0.3 * orbFade)).toFixed(2));
    orb.style.opacity = gather * (1 - orbFade);
    const spread = easeOut(seg(t, 3.15, 3.6));
    halo.setAttribute('r', (mix(18, 150, spread)).toFixed(1));
    halo.style.opacity = spread > 0 ? (1 - spread) * 0.9 : 0;

    // ── 손 로고 (3.2초 ~): 나타나며 '뿅'(약 7% 커졌다가 돌아옴)
    const appear = easeOut(seg(t, 3.2, 3.5));
    const popUp = easeOut(seg(t, 3.2, 3.55));
    const settle = easeInOut(seg(t, 3.55, 3.95));
    const hScale = mix(0.55, 1.07, popUp) - 0.07 * settle;
    // 한 번 인사: 손목 아래를 축으로 살짝 기울었다 돌아옴(4.2 ~ 5.0초)
    const wave = seg(t, 4.2, 5.0);
    const tilt = -7 * Math.sin(wave * Math.PI) * (wave < 1 ? 1 : 0);
    // 3초 유지 → 7.6 ~ 8.3초 은은하게 사라짐 → 쉼
    const out = easeInOut(seg(t, 7.6, 8.3));
    handG.setAttribute('transform', `translate(${cx} ${cy}) scale(${hScale.toFixed(4)}) translate(${-cx} ${-cy}) rotate(${tilt.toFixed(2)} ${cx} ${h})`);
    handG.style.opacity = appear * (1 - out);
  };

  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)');
  let raf = 0; let startAt = 0; let elapsed = 0; let visible = document.visibilityState !== 'hidden'; let onScreen = true; let frozen = false;
  const frame = (now) => {
    if (!startAt) startAt = now - elapsed * 1000;
    elapsed = ((now - startAt) / 1000) % CYCLE;
    render(elapsed);
    raf = requestAnimationFrame(frame);
  };
  const stop = () => { cancelAnimationFrame(raf); raf = 0; startAt = 0; };
  const sync = () => {
    if (frozen) return;
    if (reduce.matches) { stop(); render(6); return; } // 완성된 손 로고만 정지 화면
    if (visible && onScreen) { if (!raf) raf = requestAnimationFrame(frame); } else stop();
  };
  document.addEventListener('visibilitychange', () => { visible = document.visibilityState === 'visible'; sync(); });
  if ('IntersectionObserver' in window) new IntersectionObserver(([entry]) => { onScreen = entry.isIntersecting; sync(); }).observe(host);
  reduce.addEventListener?.('change', sync);
  render(reduce.matches ? 6 : 0);
  sync();
  // 시험용: 특정 시점 그림 보기
  return { renderAt: (t) => { frozen = true; stop(); render(t); } };
};
