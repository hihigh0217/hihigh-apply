// 하이 달려 (달려달려 모티브, 오리지널 그림)
// - 캐릭터가 대각선으로 계속 달린다. 화면을 누르면(스페이스) 왼쪽 ↔ 오른쪽 방향이 바뀐다. 길 밖으로 나가거나 돌에 부딪히면 끝.
// - 길은 꼬불꼬불 꺾이고, 시간이 갈수록 빨라지고(약 80초에 최고), 길이 좁아지고, 꺾이는 간격이 짧아지고, 돌이 많아진다.
// - 공정하게: 앞을 내다보는 거리(480)와 가로 폭(360)은 모든 기기에서 같다. 120Hz 고정 계산.
const STEP = 1 / 120;
const W = 360; const AHEAD = 480; const SLOPE = 0.75;
export const SPEED = { start: 150, max: 360, accel: 2.6 };
export const METER = 15;
const rand = (a, b) => a + Math.random() * (b - a);
const widthAt = (y) => Math.max(46, 112 - y / 260);

export const createGame = (canvas, { onOver, best = 0 } = {}) => {
  const ctx = canvas.getContext('2d');
  let s; let raf = 0; let last = 0; let acc = 0; let state = 'ready';
  let cw = 360; let ch = 640; let scale = 1; let offX = 0;

  // 길: 꺾이는 점들 [{ y, x }] (y는 위로 갈수록 커짐). 구간마다 기울기 ±0.75 — 캐릭터 달리는 각도와 같아서 꺾이는 곳에서만 누르면 된다
  const extend = () => {
    while (s.pts[s.pts.length - 1].y < s.y + AHEAD + 200) {
      const lastP = s.pts[s.pts.length - 1]; const dir = -s.lastDir;
      const minL = Math.max(36, 120 - lastP.y / 180); const maxL = Math.max(minL + 30, 260 - lastP.y / 120);
      let len = rand(minL, maxL);
      const margin = widthAt(lastP.y) / 2 + 12;
      const room = dir > 0 ? (W - margin - lastP.x) / SLOPE : (lastP.x - margin) / SLOPE;
      len = Math.max(30, Math.min(len, room));
      const p = { y: lastP.y + len, x: lastP.x + dir * len * SLOPE };
      s.pts.push(p); s.lastDir = dir;
      // 돌: 15초쯤(약 2,500) 지나면 가끔, 갈수록 자주. 길 한쪽에 놓여서 반대쪽으로 비켜 가야 함
      if (lastP.y > 2500 && Math.random() < Math.min(0.7, 0.2 + lastP.y / 40000) && len > 70) {
        const ry = lastP.y + len * rand(0.35, 0.7); const side = Math.random() < 0.5 ? -1 : 1;
        s.rocks.push({ y: ry, side, r: 9 });
      }
    }
    const cut = s.y - 600;
    while (s.pts.length > 3 && s.pts[1].y < cut) s.pts.shift();
    s.rocks = s.rocks.filter((r) => r.y > cut);
  };
  const centerAt = (y) => {
    for (let i = 1; i < s.pts.length; i += 1) {
      const a = s.pts[i - 1]; const b = s.pts[i];
      if (y <= b.y) return a.x + (b.x - a.x) * ((y - a.y) / (b.y - a.y || 1));
    }
    return s.pts[s.pts.length - 1].x;
  };

  const reset = () => {
    s = { t: 0, y: 0, x: W / 2, dir: 1, speed: SPEED.start, pts: [{ y: -400, x: W / 2 }, { y: 140, x: W / 2 }], lastDir: -1, rocks: [], trail: [], dead: 0 };
    // 처음 140은 곧은 길(준비 구간) → 이어서 오른쪽부터 꺾임
    s.pts[1].x = W / 2; s.lastDir = -1;
    extend();
    s.x = centerAt(0); s.dir = 1;
  };
  const score = () => Math.floor(s.y / METER);

  const step = (dt) => {
    s.t += dt;
    s.speed = Math.min(SPEED.max, SPEED.start + SPEED.accel * s.t);
    const before = s.y;
    s.y += s.speed * dt;
    // 첫 곧은 구간에서는 위로만 달림
    s.x += s.y < 140 ? 0 : s.dir * s.speed * SLOPE * dt;
    if (before < 140 && s.y >= 140) s.x = centerAt(s.y);
    extend();
    if (Math.floor(s.t * 30) !== Math.floor((s.t - dt) * 30)) { s.trail.push({ x: s.x, y: s.y }); if (s.trail.length > 14) s.trail.shift(); }
    const c = centerAt(s.y); const w = widthAt(s.y);
    if (Math.abs(s.x - c) > w / 2 - 5) return over();
    for (const r of s.rocks) {
      const rx = centerAt(r.y) + r.side * widthAt(r.y) * 0.24;
      if (Math.hypot(rx - s.x, r.y - s.y) < r.r + 9) return over();
    }
  };
  const toggle = () => { if (state === 'run' && s.y >= 140) s.dir = -s.dir; };

  // ---------- 그리기 ----------
  const fit = () => {
    const dpr = Math.min(3, window.devicePixelRatio || 1);
    cw = canvas.clientWidth || 360; ch = canvas.clientHeight || 640;
    canvas.width = Math.round(cw * dpr); canvas.height = Math.round(ch * dpr);
    scale = Math.min(cw / W, ch / 640); offX = (cw - W * scale) / 2;
    ctx.setTransform(scale * dpr, 0, 0, scale * dpr, offX * dpr, 0);
    if (state !== 'run' && s) draw();
  };
  // 세계 y → 화면 y: 캐릭터 위로 정확히 AHEAD 만큼 보이게
  const top = () => s.y + AHEAD;
  const toY = (y) => top() - y;
  const draw = () => {
    const viewH = ch / scale; const L = -offX / scale; const R = W + offX / scale;
    ctx.fillStyle = '#CFE3BE'; ctx.fillRect(L, 0, R - L, viewH);
    ctx.save(); ctx.beginPath(); ctx.rect(0, 0, W, viewH); ctx.clip();
    // 풀 무늬
    ctx.fillStyle = '#BFD8AC'; for (let k = 0; k < 40; k += 1) { const gy = Math.floor((top() - k * 60) / 60) * 60 + ((k * 37) % 60); const gx = (k * 97) % W; ctx.fillRect(gx, toY(gy), 6, 2); }
    // 길(위에서 아래로 띠 모양)
    const yFrom = top(); const yTo = top() - viewH; const left = []; const right = [];
    for (let y = yFrom + 10; y >= yTo - 10; y -= 8) { const c = centerAt(y); const w = widthAt(y); left.push([c - w / 2, toY(y)]); right.push([c + w / 2, toY(y)]); }
    ctx.beginPath(); left.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y))); right.reverse().forEach(([x, y]) => ctx.lineTo(x, y)); ctx.closePath();
    ctx.fillStyle = '#F3E6C4'; ctx.fill(); ctx.lineWidth = 4; ctx.strokeStyle = '#E2CF9F'; ctx.stroke();
    // 돌
    for (const r of s.rocks) {
      const rx = centerAt(r.y) + r.side * widthAt(r.y) * 0.24; const ry = toY(r.y);
      ctx.fillStyle = '#9AA39C'; ctx.beginPath(); ctx.ellipse(rx, ry, r.r + 1, r.r, 0, 0, 7); ctx.fill();
      ctx.fillStyle = '#B9C0BA'; ctx.beginPath(); ctx.ellipse(rx - 3, ry - 3, r.r * .45, r.r * .35, 0, 0, 7); ctx.fill();
    }
    // 발자국 흔적
    ctx.fillStyle = 'rgba(180,150,90,.35)'; for (const p of s.trail) { ctx.beginPath(); ctx.arc(p.x, toY(p.y), 2.4, 0, 7); ctx.fill(); }
    // 캐릭터
    const px = s.x; const py = toY(s.y); const k = state === 'over' ? Math.max(0.2, 1 - s.dead) : 1;
    ctx.save(); ctx.translate(px, py); ctx.scale(k, k); ctx.rotate(s.y < 140 ? 0 : s.dir * 0.35);
    ctx.fillStyle = 'rgba(30,60,40,.15)'; ctx.beginPath(); ctx.ellipse(0, 6, 11, 4, 0, 0, 7); ctx.fill();
    ctx.fillStyle = '#2F7A55'; ctx.beginPath(); ctx.roundRect(-11, -14, 22, 22, 8); ctx.fill();
    ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(-4.5, -7, 3.6, 0, 7); ctx.arc(4.5, -7, 3.6, 0, 7); ctx.fill();
    ctx.fillStyle = '#1E2A22'; ctx.beginPath(); ctx.arc(-4, -8, 1.7, 0, 7); ctx.arc(5, -8, 1.7, 0, 7); ctx.fill();
    ctx.fillStyle = '#F7A3A3'; ctx.beginPath(); ctx.ellipse(-8, -2, 2.2, 1.4, 0, 0, 7); ctx.ellipse(8, -2, 2.2, 1.4, 0, 0, 7); ctx.fill();
    ctx.restore();
    ctx.restore();
    // 점수
    ctx.textAlign = 'right'; ctx.fillStyle = '#1E2A22'; ctx.font = '800 22px Pretendard Variable, Pretendard, sans-serif'; ctx.fillText(`${score()}m`, W - 12, 44);
    ctx.fillStyle = '#4F6A57'; ctx.font = '600 12px Pretendard Variable, Pretendard, sans-serif'; ctx.fillText(`최고 ${Math.max(best, state === 'over' ? score() : 0)}m`, W - 12, 62);
  };

  const loop = (now) => {
    const dt = Math.min(0.1, (now - last) / 1000 || 0); last = now; acc += dt;
    while (state === 'run' && acc >= STEP) { step(STEP); acc -= STEP; }
    draw();
    if (state === 'run') raf = requestAnimationFrame(loop);
  };
  const over = () => {
    state = 'over'; cancelAnimationFrame(raf);
    const t0 = performance.now();
    const anim = (now) => { s.dead = Math.min(1, (now - t0) / 450); draw(); if (s.dead < 1) requestAnimationFrame(anim); };
    requestAnimationFrame(anim);
    onOver?.(score(), s.t);
  };

  const onPointer = (e) => { e.preventDefault(); toggle(); };
  const onKey = (e) => { if (['Space', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'KeyA', 'KeyD'].includes(e.code)) { e.preventDefault(); if (!e.repeat) toggle(); } };
  const onHide = () => { if (document.hidden && state === 'run') over(); };
  canvas.addEventListener('pointerdown', onPointer);
  window.addEventListener('keydown', onKey);
  document.addEventListener('visibilitychange', onHide);
  window.addEventListener('resize', fit);

  reset(); fit(); draw();
  requestAnimationFrame(() => { fit(); draw(); });
  return {
    start() { reset(); state = 'run'; acc = 0; last = performance.now(); raf = requestAnimationFrame(loop); },
    setBest(v) { best = v; draw(); },
    get state() { return state; },
    destroy() {
      state = 'over'; cancelAnimationFrame(raf);
      canvas.removeEventListener('pointerdown', onPointer); window.removeEventListener('keydown', onKey);
      document.removeEventListener('visibilitychange', onHide); window.removeEventListener('resize', fit);
    }
  };
};
