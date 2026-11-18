// 로그인 화면 왼쪽: 보내준 예시 그림 그대로의 새싹 장면 (SVG, 좌표는 예시 그림을 그대로 따라 그림)
// - 납작한 연두 땅 + 베이지 흙 + 풀 3포기(고정), 끝이 둥근 두 잎 새싹(밑동 고정, 줄기 · 잎만 5초 주기 ±2도 흔들림)
// - 바닥 고리 2개: 수평으로 누운 채 끊긴 구간 · 작은 점만 28 ~ 32초에 한 바퀴씩 천천히 돎
// - 화면 밖 · 숨은 탭에서는 멈춤, '동작 줄이기'면 정지 화면
const NS = 'http://www.w3.org/2000/svg';
const W = 1120; const H = 660;
const BASE = { x: 562, y: 422 }; // 줄기 밑동(흙에 닿는 점) — 흔들림의 축
const JOINT = { x: 552, y: 230 }; // 잎이 갈라지는 곳
const RINGS = [
  { cx: 555, cy: 452, rx: 440, ry: 126, period: 32, dir: -1, dash: [0.78, 0.035, 0.16, 0.025] },
  { cx: 555, cy: 458, rx: 518, ry: 168, period: 28, dir: 1, dash: [0.55, 0.03, 0.39, 0.03], dot: 0.93 }
];
const SWAY_PERIOD = 5; // 초
const SWAY_DEG = 2;

const svgMarkup = `
<svg viewBox="0 0 ${W} ${H}" aria-hidden="true" focusable="false">
  <g class="gs-rings"></g>
  <ellipse cx="558" cy="448" rx="360" ry="82" fill="#C6E1A4"/>
  <ellipse cx="570" cy="433" rx="140" ry="30" fill="#D9C5A6"/>
  <g stroke="#62A645" stroke-width="10" stroke-linecap="round" fill="none">
    <path d="M300 405C295 392 287 382 276 376M300 405C306 388 316 375 330 369"/>
    <path d="M836 414C831 401 822 390 810 384M836 414C842 398 850 388 862 383"/>
    <path d="M498 527C493 513 484 502 471 496M498 527C504 511 513 499 528 493"/>
  </g>
  <g class="gs-plant">
    <path d="M562 422C566 380 584 345 580 305C577 275 566 252 552 230" stroke="#8EBD63" stroke-width="21" stroke-linecap="round" fill="none"/>
    <g class="gs-leaves">
      <path d="M548 232C520 170 420 100 320 98C275 97 252 112 258 132C268 168 330 200 420 222C470 233 520 236 548 232Z" fill="#AECF81"/>
      <path d="M548 232C470 190 360 150 260 140C275 172 335 202 420 222C470 233 520 236 548 232Z" fill="#A1C673"/>
      <path d="M556 226C575 160 660 80 760 50C815 33 858 45 852 75C845 110 780 160 690 195C630 218 580 228 556 226Z" fill="#9DC370"/>
      <path d="M556 226C640 160 760 90 852 68C846 108 780 160 690 195C630 218 580 228 556 226Z" fill="#8CB361"/>
    </g>
  </g>
</svg>`;

export const initGateScene = (host) => {
  if (!host) return undefined;
  host.innerHTML = svgMarkup;
  const svg = host.querySelector('svg');
  const ringLayer = svg.querySelector('.gs-rings');
  const plant = svg.querySelector('.gs-plant');
  const leaves = svg.querySelector('.gs-leaves');

  // 고리: 원을 돌린 뒤 세로로 눌러서(누운 모양 유지) 끊긴 구간 · 점만 도는 것처럼 보이게
  const ringParts = RINGS.map((ring) => {
    const g = document.createElementNS(NS, 'g');
    g.setAttribute('transform', `translate(${ring.cx} ${ring.cy}) scale(1 ${ring.ry / ring.rx})`);
    const circle = document.createElementNS(NS, 'circle');
    const len = 2 * Math.PI * ring.rx;
    Object.entries({
      r: ring.rx, fill: 'none', stroke: '#A9C694', 'stroke-width': 1.3, 'vector-effect': 'non-scaling-stroke', 'stroke-linecap': 'round',
      'stroke-dasharray': ring.dash.map((k) => (k * len).toFixed(1)).join(' ')
    }).forEach(([k, v]) => circle.setAttribute(k, v));
    g.appendChild(circle);
    ringLayer.appendChild(g);
    let dot = null;
    if (ring.dot !== undefined) {
      dot = document.createElementNS(NS, 'circle');
      dot.setAttribute('r', 12); dot.setAttribute('fill', '#A3C288');
      ringLayer.appendChild(dot);
    }
    return { ring, circle, dot };
  });

  const render = (t) => {
    const phase = (t / SWAY_PERIOD) * Math.PI * 2;
    plant.setAttribute('transform', `rotate(${(SWAY_DEG * Math.sin(phase)).toFixed(3)} ${BASE.x} ${BASE.y})`);
    leaves.setAttribute('transform', `rotate(${(0.8 * Math.sin(phase - 0.7)).toFixed(3)} ${JOINT.x} ${JOINT.y})`);
    ringParts.forEach(({ ring, circle, dot }) => {
      const deg = ring.dir * (t / ring.period) * 360;
      circle.setAttribute('transform', `rotate(${deg.toFixed(2)})`);
      if (dot) {
        const a = (deg * Math.PI) / 180 + ring.dot;
        dot.setAttribute('cx', (ring.cx + ring.rx * Math.cos(a)).toFixed(1));
        dot.setAttribute('cy', (ring.cy + ring.ry * Math.sin(a)).toFixed(1));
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
