// 하이 점프업 (두들점프 모티브, 오리지널 그림)
// - 발판에 닿으면 저절로 통통 튀어 오른다. 화면 왼쪽/오른쪽을 누르고 있으면(키보드 ← →) 그쪽으로 움직인다. 화면 옆으로 나가면 반대편에서 나온다.
// - 아래로 떨어지면 끝. 점수 = 올라간 최고 높이(m).
// - 변별력: 높이 올라갈수록 발판 간격이 넓어지고, 움직이는 발판 · 밟으면 부서지는 가짜 발판이 늘고, 스프링은 줄어든다.
// - 공정하게: 가로 폭(360)과 위로 보이는 거리(400)는 모든 기기에서 같다. 120Hz 고정 계산.
const STEP = 1 / 120;
const W = 360; const ABOVE = 400; const VIEW = 640;
const G = 1500; const BOUNCE = 760; const SPRING = 1200; const MOVE = 270;
export const METER = 10;
const rand = (a, b) => a + Math.random() * (b - a);

export const createGame = (canvas, { onOver, best = 0 } = {}) => {
  const ctx = canvas.getContext('2d');
  let s; let raf = 0; let last = 0; let acc = 0; let state = 'ready';
  let cw = 360; let ch = 640; let scale = 1; let offX = 0;
  let left = false; let right = false;

  const gapAt = (h) => { const k = Math.min(1, h / 6000); return [48 + k * 62, 82 + k * 88]; }; // 최대 170 < 점프 높이 192
  const addPlatform = (y) => {
    const h = y; const k = Math.min(1, h / 6000);
    const moving = h > 800 && Math.random() < 0.12 + k * 0.38;
    const p = { x: rand(28, W - 28), y, w: Math.max(44, 64 - k * 18), kind: moving ? 'move' : 'normal', vx: moving ? (Math.random() < .5 ? -1 : 1) * (50 + k * 90) : 0 };
    if (!moving && Math.random() < Math.max(0.03, 0.1 - k * 0.07)) p.spring = true;
    s.plats.push(p);
    // 가짜(부서지는) 발판: 길은 아니지만 헷갈리게
    if (h > 500 && Math.random() < 0.08 + k * 0.32) s.plats.push({ x: rand(28, W - 28), y: y + rand(18, 40), w: 56, kind: 'break' });
  };
  const fill = () => { while (s.topY < s.camTop + 120) { const [a, b] = gapAt(s.topY); s.topY += rand(a, b); addPlatform(s.topY); } };

  const reset = () => {
    s = { t: 0, x: W / 2, y: 30, vx: 0, vy: BOUNCE, face: 1, plats: [{ x: W / 2, y: 20, w: 90, kind: 'normal' }], topY: 20, camTop: ABOVE + 30, maxH: 0, squish: 0, dead: 0 };
    fill();
  };
  const score = () => Math.floor(s.maxH / METER);

  const step = (dt) => {
    s.t += dt;
    const want = (right ? 1 : 0) - (left ? 1 : 0);
    s.vx += (want * MOVE - s.vx) * Math.min(1, dt * 14);
    if (want) s.face = want;
    s.x += s.vx * dt;
    if (s.x < -15) s.x += W + 30; if (s.x > W + 15) s.x -= W + 30;
    const prevY = s.y;
    s.vy -= G * dt; s.y += s.vy * dt;
    for (const p of s.plats) {
      if (p.kind === 'move') { p.x += p.vx * dt; if (p.x < p.w / 2 || p.x > W - p.w / 2) p.vx = -p.vx; }
      if (p.fall) { p.y -= 300 * dt; }
    }
    if (s.vy < 0) {
      for (const p of s.plats) {
        if (p.broken) continue;
        if (prevY >= p.y && s.y <= p.y && Math.abs(s.x - p.x) < p.w / 2 + 11) {
          if (p.kind === 'break') { p.broken = true; p.fall = true; continue; } // 부서지고 그대로 떨어짐
          s.y = p.y; s.vy = p.spring && Math.abs(s.x - p.x) < 16 ? SPRING : BOUNCE; s.squish = 1;
          break;
        }
      }
    }
    s.squish = Math.max(0, s.squish - dt * 6);
    s.maxH = Math.max(s.maxH, s.y - 30);
    s.camTop = Math.max(s.camTop, s.y + ABOVE);
    fill();
    const bottom = s.camTop - VIEW;
    s.plats = s.plats.filter((p) => p.y > bottom - 60);
    if (s.y < bottom - 20) over();
  };

  // ---------- 그리기 ----------
  const fit = () => {
    const dpr = Math.min(3, window.devicePixelRatio || 1);
    cw = canvas.clientWidth || 360; ch = canvas.clientHeight || 640;
    canvas.width = Math.round(cw * dpr); canvas.height = Math.round(ch * dpr);
    scale = Math.min(cw / W, ch / VIEW); offX = (cw - W * scale) / 2;
    ctx.setTransform(scale * dpr, 0, 0, scale * dpr, offX * dpr, 0);
    if (state !== 'run' && s) draw();
  };
  const toY = (y) => s.camTop - y;
  const rr = (x, y, w, h, r) => { ctx.beginPath(); ctx.roundRect(x, y, w, h, r); ctx.fill(); };
  const draw = () => {
    const viewH = ch / scale; const L = -offX / scale; const R = W + offX / scale;
    const k = Math.min(1, s.maxH / 8000); // 높이 올라갈수록 하늘이 짙어짐
    const g = ctx.createLinearGradient(0, 0, 0, viewH);
    g.addColorStop(0, `hsl(${200 + k * 40}, ${45 + k * 10}%, ${92 - k * 30}%)`); g.addColorStop(1, `hsl(${150 + k * 60}, 35%, ${95 - k * 22}%)`);
    ctx.fillStyle = g; ctx.fillRect(L, 0, R - L, viewH);
    if (k > 0.5) { ctx.fillStyle = `rgba(255,255,255,${(k - 0.5) * 1.6})`; for (let i = 0; i < 24; i += 1) { const sx = (i * 73) % W; const sy = ((i * 131 + s.camTop * 0.1) % viewH); ctx.fillRect(sx, sy, 2, 2); } }
    ctx.save(); ctx.beginPath(); ctx.rect(0, 0, W, viewH); ctx.clip();
    // 높이 표시줄(100m마다)
    ctx.strokeStyle = 'rgba(30,42,34,.12)'; ctx.lineWidth = 1; ctx.font = '600 10px Pretendard Variable, Pretendard, sans-serif'; ctx.fillStyle = 'rgba(30,42,34,.35)'; ctx.textAlign = 'left';
    for (let m = Math.ceil((s.camTop - viewH) / 1000) * 1000; m < s.camTop; m += 1000) { if (m <= 0) continue; const y = toY(m + 30); ctx.beginPath(); ctx.setLineDash([4, 6]); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke(); ctx.setLineDash([]); ctx.fillText(`${m / METER}m`, 6, y - 4); }
    for (const p of s.plats) {
      const x = p.x - p.w / 2; const y = toY(p.y);
      if (p.kind === 'break') { ctx.globalAlpha = p.broken ? 0.5 : 1; ctx.fillStyle = '#C9A57A'; rr(x, y, p.w / 2 - 2, 10, 4); rr(x + p.w / 2 + 2, y + (p.broken ? 4 : 0), p.w / 2 - 2, 10, 4); ctx.globalAlpha = 1; continue; }
      ctx.fillStyle = p.kind === 'move' ? '#6FA7D8' : '#6CC383'; rr(x, y, p.w, 11, 6);
      ctx.fillStyle = p.kind === 'move' ? '#9CC6EA' : '#9BDCAA'; rr(x + 3, y + 1, p.w - 6, 4, 3);
      if (p.spring) { ctx.fillStyle = '#F2A33A'; rr(p.x - 9, y - 9, 18, 9, 3); ctx.fillStyle = '#E08A22'; rr(p.x - 11, y - 11, 22, 4, 2); }
    }
    // 캐릭터
    const px = s.x; const py = toY(s.y); const sq = s.squish * 4; const kk = state === 'over' ? Math.max(0.3, 1 - s.dead * 0.6) : 1;
    ctx.save(); ctx.translate(px, py); ctx.scale(s.face * kk, kk);
    ctx.fillStyle = '#2F7A55'; rr(-14, -30 + sq, 28, 30 - sq, 10);
    ctx.fillStyle = '#E6F2E0'; rr(-8, -16 + sq * .5, 16, 12 - sq * .5, 6);
    ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(-1, -22 + sq * .6, 4, 0, 7); ctx.arc(8, -22 + sq * .6, 4, 0, 7); ctx.fill();
    ctx.fillStyle = '#1E2A22'; ctx.beginPath(); ctx.arc(0.5, -21.5 + sq * .6, 1.9, 0, 7); ctx.arc(9.5, -22.5 + sq * .6, 1.9, 0, 7); ctx.fill();
    ctx.fillStyle = '#F7A3A3'; ctx.beginPath(); ctx.ellipse(-8, -16, 2.4, 1.5, 0, 0, 7); ctx.ellipse(13, -16, 2.4, 1.5, 0, 0, 7); ctx.fill();
    ctx.strokeStyle = '#2F7A55'; ctx.lineWidth = 4; ctx.lineCap = 'round'; ctx.beginPath(); ctx.moveTo(-6, -1); ctx.lineTo(-7, 3); ctx.moveTo(6, -1); ctx.lineTo(7, 3); ctx.stroke();
    ctx.restore();
    ctx.restore();
    // 점수
    ctx.textAlign = 'right'; ctx.fillStyle = k > 0.6 ? '#fff' : '#1E2A22'; ctx.font = '800 22px Pretendard Variable, Pretendard, sans-serif'; ctx.fillText(`${score()}m`, W - 12, 44);
    ctx.fillStyle = k > 0.6 ? 'rgba(255,255,255,.8)' : '#4F6A57'; ctx.font = '600 12px Pretendard Variable, Pretendard, sans-serif'; ctx.fillText(`최고 ${Math.max(best, state === 'over' ? score() : 0)}m`, W - 12, 62);
  };

  const loop = (now) => {
    const dt = Math.min(0.1, (now - last) / 1000 || 0); last = now; acc += dt;
    while (state === 'run' && acc >= STEP) { step(STEP); acc -= STEP; }
    draw();
    if (state === 'run') raf = requestAnimationFrame(loop);
  };
  const over = () => {
    state = 'over'; cancelAnimationFrame(raf); left = right = false;
    const t0 = performance.now();
    const anim = (now) => { s.dead = Math.min(1, (now - t0) / 450); draw(); if (s.dead < 1) requestAnimationFrame(anim); };
    requestAnimationFrame(anim);
    onOver?.(score(), s.t);
  };

  // 누르고 있는 동안 그쪽으로(손가락을 옮기면 방향도 바뀜)
  const pointers = new Map();
  const sync = () => { const r = canvas.getBoundingClientRect(); left = right = false; for (const x of pointers.values()) { if (x - r.left < r.width / 2) left = true; else right = true; } };
  const down = (e) => { e.preventDefault(); pointers.set(e.pointerId, e.clientX); sync(); };
  const moveP = (e) => { if (pointers.has(e.pointerId)) { pointers.set(e.pointerId, e.clientX); sync(); } };
  const up = (e) => { pointers.delete(e.pointerId); sync(); };
  const key = (e) => {
    const on = e.type === 'keydown';
    if (['ArrowLeft', 'KeyA'].includes(e.code)) { e.preventDefault(); left = on; }
    if (['ArrowRight', 'KeyD'].includes(e.code)) { e.preventDefault(); right = on; }
  };
  const onHide = () => { if (document.hidden && state === 'run') over(); };
  canvas.addEventListener('pointerdown', down);
  window.addEventListener('pointermove', moveP);
  window.addEventListener('pointerup', up); window.addEventListener('pointercancel', up);
  window.addEventListener('keydown', key); window.addEventListener('keyup', key);
  document.addEventListener('visibilitychange', onHide);
  window.addEventListener('resize', fit);

  reset(); fit(); draw();
  requestAnimationFrame(() => { fit(); draw(); });
  return {
    start() { reset(); left = right = false; pointers.clear(); state = 'run'; acc = 0; last = performance.now(); raf = requestAnimationFrame(loop); },
    setBest(v) { best = v; draw(); },
    get state() { return state; },
    destroy() {
      state = 'over'; cancelAnimationFrame(raf);
      canvas.removeEventListener('pointerdown', down); window.removeEventListener('pointermove', moveP);
      window.removeEventListener('pointerup', up); window.removeEventListener('pointercancel', up);
      window.removeEventListener('keydown', key); window.removeEventListener('keyup', key);
      document.removeEventListener('visibilitychange', onHide); window.removeEventListener('resize', fit);
    }
  };
};
