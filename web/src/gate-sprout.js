// 로그인 화면 왼쪽: 땅에 심긴 새싹 → 작은 연두빛으로 모임 → 빛이 떠오르며 하이하이 손 로고 '뿅' → 한 번 인사
// (SVG, 한 주기 약 9.2초)
// - 새싹은 밑동(흙)이 바닥 그림자 바로 위에 고정되고 줄기 · 잎만 위로 자란다
// - 손 로고만 떠오르고, 그때 바닥 그림자가 조금 넓고 흐려진다(새싹은 심겨 있고, 손은 떠 있는 차이)
// - 화면 밖이거나 탭이 숨겨지면 멈춤, '동작 줄이기'면 완성된 손 정지 화면
// - 크기는 고정(viewBox)이라 애니메이션이 패널 · 폼 위치를 움직이지 않음
import { HAND_PATH, HAND_VIEWBOX } from './hand-path.js';

const NS = 'http://www.w3.org/2000/svg';
const LOGO = '#285445';
const LEAF = '#7DB867';
const LEAF_DARK = '#5E9E4F';
const SOIL = '#B98A62';
const SHADOW = '#5F7E68'; // 배경과 어울리는 회녹색 그림자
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
  const cx = w / 2; const cy = h / 2; // 손 로고의 가운데
  const GROUND = h - 2; // 바닥(그림자) 높이
  const BASE = GROUND - 7; // 새싹 밑동(흙 타원 가운데) — 그림자 바로 위
  const SPROUT = 1.75; // 손 로고 크기에 어울리게 새싹을 키움(밑동 기준)
  const SPROUT_MID = BASE - 30 * SPROUT; // 새싹이 빛으로 모이는 점(새싹의 가운데)
  const FLOAT = 16; // 완성된 손이 바닥에서 떠 있는 높이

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
  const blurFilter = el('filter', { id: `${uid}b`, x: '-50%', y: '-200%', width: '200%', height: '500%' }, defs);
  const blur = el('feGaussianBlur', { stdDeviation: 1.6 }, blurFilter);

  // 0) 바닥 그림자: 새싹일 때는 흙 바로 아래에 좁게, 손이 떠오르면 조금 넓고 흐리게
  const shadow = el('ellipse', { cx, cy: GROUND, rx: 22, ry: 3.6, fill: SHADOW, filter: `url(#${uid}b)` }, svg);

  // 1) 새싹: 흙 한 줌 + 짧은 줄기 + 둥글고 통통한 잎 두 장(기존 새싹 그림의 색). 밑동 좌표 BASE 기준으로 그린다
  const sprout = el('g', {}, svg);
  const soil = el('ellipse', { cx, cy: BASE + 1, rx: 15, ry: 4.2, fill: SOIL }, sprout);
  const stemTopY = BASE - 40;
  const stem = el('path', { d: `M${cx} ${BASE} C${cx + 1} ${BASE - 14} ${cx - 1} ${BASE - 28} ${cx} ${stemTopY}`, stroke: LEAF_DARK, 'stroke-width': 5, 'stroke-linecap': 'round', fill: 'none' }, sprout);
  sprout.insertBefore(stem, soil); // 줄기 밑이 흙에 묻히게
  const leaves = el('g', { transform: `translate(${cx} ${stemTopY})` }, sprout);
  const leafPath = 'M0 0C-3-13-17-24-31-19C-35-7-20 3 0 0Z';
  const leafL = el('path', { d: leafPath, fill: LEAF }, leaves);
  const leafRWrap = el('g', {}, leaves);
  el('path', { d: leafPath, fill: LEAF_DARK, transform: 'scale(-1 1)' }, leafRWrap);

  // 2) 빛: 새싹 자리에서 작게 모였다가 손 로고 자리로 떠오름 + 은은한 원형 광채
  const halo = el('circle', { cx, cy, r: 0, fill: `url(#${uid}h)` }, svg);
  const orb = el('circle', { cx, cy: SPROUT_MID, r: 0, fill: `url(#${uid}o)` }, svg);

  // 3) 손 로고(원본 외곽선 그대로)
  const handG = el('g', {}, svg);
  el('path', { d: HAND_PATH, fill: LOGO, 'fill-rule': 'evenodd' }, handG);

  host.replaceChildren(svg);
  const stemLen = stem.getTotalLength();
  stem.style.strokeDasharray = stemLen;

  const render = (t) => {
    // ── 새싹 (0 ~ 2.6초): 밑동은 그대로, 줄기 · 잎만 위로
    const sproutIn = seg(t, 0, 0.35);
    const rise = easeInOut(seg(t, 0.15, 0.95));
    stem.style.strokeDashoffset = stemLen * (1 - rise);
    const open = softBack(seg(t, 0.7, 1.5)); // 잎이 펼쳐짐
    const fold = easeInOut(seg(t, 2.55, 3.05)); // 잎이 가운데로 오므라듦
    const leafAngle = mix(55, 0, Math.min(open, 1.08)) + fold * 38;
    const leafScale = clamp(seg(t, 0.65, 1.0)) * mix(1, 0.85, fold);
    leafL.setAttribute('transform', `rotate(${leafAngle.toFixed(2)}) scale(${leafScale.toFixed(3)})`);
    leafRWrap.setAttribute('transform', `rotate(${(-leafAngle).toFixed(2)}) scale(${leafScale.toFixed(3)})`);
    // 살짝 커지면서 좌우로 아주 작게 흔들림(1.5 ~ 2.6초) — 밑동을 축으로
    const grow = easeInOut(seg(t, 1.5, 2.2));
    const swayK = seg(t, 1.55, 2.6);
    const sway = Math.sin(swayK * Math.PI * 2) * 3 * Math.sin(swayK * Math.PI);
    // 작아지며 새싹 가운데의 작은 빛으로 모임(2.7 ~ 3.15초)
    const shrink = easeIn(seg(t, 2.7, 3.15));
    const sScale = SPROUT * mix(1, 1.1, grow) * (1 - shrink);
    const pivotY = BASE + (SPROUT_MID - BASE) * shrink; // 모일 때만 가운데로
    sprout.setAttribute('transform', `translate(${cx} ${pivotY}) rotate(${sway.toFixed(2)}) scale(${Math.max(sScale, 0.001).toFixed(3)}) translate(${-cx} ${-BASE})`);
    sprout.style.opacity = sproutIn * (1 - seg(t, 3.0, 3.15));

    // ── 빛 (2.75 ~ 3.6초): 새싹 자리에서 모인 빛이 손 로고 자리로 부드럽게 떠오름
    const gather = easeOut(seg(t, 2.75, 3.15));
    const lift = easeInOut(seg(t, 3.05, 3.5));
    const orbY = mix(SPROUT_MID, cy - FLOAT, lift);
    const orbFade = easeInOut(seg(t, 3.4, 3.7));
    orb.setAttribute('cy', orbY.toFixed(1));
    orb.setAttribute('r', (22 * gather * (1 + 0.3 * orbFade)).toFixed(2));
    orb.style.opacity = gather * (1 - orbFade);
    const spread = easeOut(seg(t, 3.35, 3.8));
    halo.setAttribute('cy', (cy - FLOAT).toFixed(1));
    halo.setAttribute('r', (mix(18, 150, spread)).toFixed(1));
    halo.style.opacity = spread > 0 ? (1 - spread) * 0.9 : 0;

    // ── 손 로고 (3.35초 ~): 빛 자리에서 나타나 위로 살짝 떠오르며 '뿅'(약 7% 커졌다 돌아옴)
    const appear = easeOut(seg(t, 3.35, 3.65));
    const popUp = easeOut(seg(t, 3.35, 3.7));
    const settle = easeInOut(seg(t, 3.7, 4.1));
    const hScale = mix(0.55, 1.07, popUp) - 0.07 * settle;
    const floatUp = easeOut(seg(t, 3.35, 4.0));
    const hy = mix(28, -FLOAT, floatUp); // 조금 아래에서 시작해 바닥 위로 떠오름
    // 한 번 인사: 손목 아래를 축으로 살짝 기울었다 돌아옴(4.35 ~ 5.15초)
    const wave = seg(t, 4.35, 5.15);
    const tilt = -7 * Math.sin(wave * Math.PI) * (wave < 1 ? 1 : 0);
    // 3초 유지 → 7.7 ~ 8.4초 은은하게 사라짐 → 쉼
    const out = easeInOut(seg(t, 7.7, 8.4));
    handG.setAttribute('transform', `translate(0 ${hy.toFixed(2)}) translate(${cx} ${cy}) scale(${hScale.toFixed(4)}) translate(${-cx} ${-cy}) rotate(${tilt.toFixed(2)} ${cx} ${h})`);
    handG.style.opacity = appear * (1 - out);

    // ── 바닥 그림자: 새싹(좁고 진하게) → 떠 있는 손(조금 넓고 흐리게) → 함께 사라짐
    const lifted = easeInOut(seg(t, 3.35, 4.0));
    shadow.setAttribute('rx', mix(mix(14, 22, rise), 64, lifted).toFixed(1));
    shadow.setAttribute('ry', mix(3.6, 6, lifted).toFixed(2));
    blur.setAttribute('stdDeviation', mix(1.6, 4.5, lifted).toFixed(2));
    const shadowOn = t < 3.0 ? sproutIn * 0.42 * (1 - 0.5 * shrink) : mix(0.42 * 0.5, 0.26, lifted);
    shadow.style.opacity = shadowOn * (1 - out);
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
