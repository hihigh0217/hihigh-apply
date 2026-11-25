// 하이 점프업 (두들점프 모티브, 오리지널 그림)
// - 발판에 닿으면 저절로 통통 튀어 오른다. 화면 왼쪽/오른쪽을 누르고 있으면(키보드 ← →) 그쪽으로 움직인다. 화면 옆으로 나가면 반대편에서 나온다.
// - 아래로 떨어지면 끝. 점수 = 올라간 최고 높이(m).
// - 변별력: 높이 올라갈수록 발판 간격이 넓어지고 벌칙 요소가 하나씩 늘어난다(500m 뒤로는 아주 천천히). 스프링 · 트램펄린 · 대포(2%)는 운 요소로 계속 나온다.
// - 올려 주는 것: 스프링 · 트램펄린(150m~) · 대포(2%, 쭉 발사 · 그동안 무적)
// - 벌칙: 부서지는(50m~) · 움직이는(80m~) · 한 번만 밟히는 구름(150m~) · 얼음(밀림, 250m~) · 끈끈이(낮게 튐, 250m~) · 벌(닿으면 끝, 위에서 밟으면 처치, 300m~) · 가시(밟으면 끝, 400m~)
// - 길이 막히지 않게: 끈끈이 · 가시 · 부서지는 발판은 항상 '추가' 발판이고, 길이 되는 발판은 언제나 점프로 닿는 거리에 있다.
// - 공정하게: 가로 폭(360)과 위로 보이는 거리(400)는 모든 기기에서 같다. 120Hz 고정 계산.
// - 이스터에그: 가끔(150~400m마다 30%) 화난 초록 새가 배경을 휙 가로질러 날아간다. 닿아도 아무 일 없음(점수 · 판정과 무관).
const STEP = 1 / 120;
const W = 360; const ABOVE = 400; const VIEW = 640;
const G = 1500; const BOUNCE = 760; const SPRING = 1200; const TRAMP = 1550; const STICKY = 470; const MOVE = 270;
const CANNON = { vy: 1300, time: 1.1 }; // 대포: 약 140m 쭉
export const METER = 10;
const rand = (a, b) => a + Math.random() * (b - a);
// 어려움 정도(0~0.8): 500m까지는 빠르게 오르고, 그 뒤로는 아주 천천히(1,250m에서 최대 0.8) — 500m 넘어서 너무 빡세지 않게
const CAMEO = new Image(); CAMEO.src = '/easter/angry-bird.webp'; // 467×344
const CAMEO_W = 150; const CAMEO_H = 110; const CAMEO_TIME = 2.6;
const hard = (h) => (h < 5000 ? h / 9000 : Math.min(0.8, 5000 / 9000 + (h - 5000) / 30000));

export const createGame = (canvas, { onOver, best = 0 } = {}) => {
  const ctx = canvas.getContext('2d');
  let s; let raf = 0; let last = 0; let acc = 0; let state = 'ready';
  let cw = 360; let ch = 640; let scale = 1; let offX = 0;
  let left = false; let right = false;

  const gapAt = (h) => { const k = hard(h); return [48 + k * 62, 82 + k * 88]; }; // 최대 152 < 점프 높이 192
  const addPlatform = (y) => {
    const h = y; const k = hard(h);
    // 길이 되는 발판: 보통 · 움직이는 · 구름(한 번만) · 얼음
    const r = Math.random(); let kind = 'normal';
    if (h > 800 && r < 0.12 + k * 0.3) kind = 'move';
    else if (h > 1500 && r < 0.12 + k * 0.3 + 0.08 + k * 0.1) kind = 'once';
    else if (h > 2500 && r < 0.12 + k * 0.3 + 0.08 + k * 0.1 + 0.06 + k * 0.08) kind = 'ice';
    const p = { x: rand(28, W - 28), y, w: Math.max(44, 64 - k * 18), kind, vx: kind === 'move' ? (Math.random() < .5 ? -1 : 1) * (50 + k * 90) : 0 };
    if (kind === 'normal') { // 운 요소: 계속 같은 확률
      const q = Math.random();
      if (h > 300 && q < 0.02) p.cannon = true;
      else if (h > 1500 && q < 0.06) p.tramp = true;
      else if (q < 0.16) p.spring = true;
    }
    s.plats.push(p);
    // 벌칙(추가 발판): 부서지는 · 끈끈이 · 가시
    if (h > 500 && Math.random() < 0.08 + k * 0.3) s.plats.push({ x: rand(28, W - 28), y: y + rand(18, 40), w: 56, kind: 'break' });
    if (h > 2500 && Math.random() < 0.06 + k * 0.14) s.plats.push({ x: rand(28, W - 28), y: y + rand(30, 60), w: 54, kind: 'sticky' });
    if (h > 4000 && Math.random() < 0.05 + k * 0.15) s.plats.push({ x: rand(28, W - 28), y: y + rand(40, 70), w: 52, kind: 'spike' });
    // 벌: 좌우로 왔다 갔다
    if (h > 3000 && Math.random() < 0.05 + k * 0.1) s.bees.push({ x: rand(30, W - 30), y: y + rand(60, 100), vx: (Math.random() < .5 ? -1 : 1) * rand(60, 60 + k * 80), dead: 0 });
  };
  const fill = () => { while (s.topY < s.camTop + 120) { const [a, b] = gapAt(s.topY); s.topY += rand(a, b); addPlatform(s.topY); } };

  const reset = () => {
    s = { t: 0, x: W / 2, y: 30, vx: 0, vy: BOUNCE, face: 1, plats: [{ x: W / 2, y: 20, w: 90, kind: 'normal' }], bees: [], topY: 20, camTop: ABOVE + 30, maxH: 0, squish: 0, dead: 0, cannon: 0, push: 0, flip: 0, cameo: null, nextCameo: rand(1500, 4000) };
    fill();
  };
  const score = () => Math.floor(s.maxH / METER);

  const step = (dt) => {
    s.t += dt;
    const want = (right ? 1 : 0) - (left ? 1 : 0);
    s.vx += (want * MOVE - s.vx) * Math.min(1, dt * 14);
    if (want) s.face = want;
    s.x += (s.vx + s.push) * dt; s.push *= Math.exp(-dt * 2.5); // 얼음에서 밀린 힘은 서서히 줄어듦
    if (s.x < -15) s.x += W + 30; if (s.x > W + 15) s.x -= W + 30;
    const prevY = s.y;
    if (s.cannon > 0) { s.cannon -= dt; s.vy = CANNON.vy; } else s.vy -= G * dt;
    s.y += s.vy * dt;
    s.flip = Math.max(0, s.flip - dt * 1.6);
    for (const p of s.plats) {
      if (p.kind === 'move') { p.x += p.vx * dt; if (p.x < p.w / 2 || p.x > W - p.w / 2) p.vx = -p.vx; }
      if (p.fall) { p.y -= 300 * dt; }
      if (p.fade) p.fade = Math.min(1, p.fade + dt * 4);
    }
    for (const e of s.bees) { if (e.dead) { e.dead += dt; e.y -= 200 * dt; continue; } e.x += e.vx * dt; if (e.x < 18 || e.x > W - 18) e.vx = -e.vx; }
    if (s.cannon <= 0) {
      // 벌: 위에서 밟으면 처치하고 튀어 오름, 그 밖엔 끝
      for (const e of s.bees) {
        if (e.dead) continue;
        if (Math.abs(s.x - e.x) < 20 && s.y - e.y < 14 && e.y - (s.y + 30) < 4) {
          if (s.vy < 0 && prevY >= e.y + 4) { e.dead = 0.001; s.vy = BOUNCE; s.squish = 1; } else return over();
        }
      }
      if (s.vy < 0) {
        for (const p of s.plats) {
          if (p.broken || p.gone) continue;
          if (prevY >= p.y && s.y <= p.y && Math.abs(s.x - p.x) < p.w / 2 + 11) {
            if (p.kind === 'break') { p.broken = true; p.fall = true; continue; } // 부서지고 그대로 떨어짐
            if (p.kind === 'spike') { s.y = p.y; return over(); }
            s.y = p.y; s.squish = 1;
            if (p.cannon && Math.abs(s.x - p.x) < 20) { s.cannon = CANNON.time; s.vy = CANNON.vy; p.fired = true; }
            else if (p.tramp && Math.abs(s.x - p.x) < 20) { s.vy = TRAMP; s.flip = 1; }
            else if (p.spring && Math.abs(s.x - p.x) < 16) s.vy = SPRING;
            else if (p.kind === 'sticky') s.vy = STICKY;
            else s.vy = BOUNCE;
            if (p.kind === 'ice') s.push = (Math.random() < .5 ? -1 : 1) * 230;
            if (p.kind === 'once') { p.gone = true; p.fade = 0.001; }
            break;
          }
        }
      }
    }
    s.squish = Math.max(0, s.squish - dt * 6);
    s.maxH = Math.max(s.maxH, s.y - 30);
    // 화난 새 카메오: 높이 기준으로 가끔, 화면 기준으로 가로질러 날아간다
    if (s.cameo) { s.cameo.t += dt; if (s.cameo.t > CAMEO_TIME) s.cameo = null; }
    else if (s.maxH > s.nextCameo) {
      if (Math.random() < 0.3) s.cameo = { t: 0, dir: Math.random() < 0.5 ? 1 : -1, y: rand(0.22, 0.5) };
      s.nextCameo = s.maxH + rand(1500, 4000);
    }
    s.camTop = Math.max(s.camTop, s.y + ABOVE);
    fill();
    const bottom = s.camTop - VIEW;
    s.plats = s.plats.filter((p) => p.y > bottom - 60 && !(p.fade >= 1));
    s.bees = s.bees.filter((e) => e.y > bottom - 60 && e.dead < 1);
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
    // 화난 새(배경 장식): 발판보다 뒤에 그린다
    if (s.cameo && CAMEO.complete && CAMEO.naturalWidth) {
      const f = s.cameo.t / CAMEO_TIME; const span = W + CAMEO_W * 2;
      const cx = s.cameo.dir > 0 ? -CAMEO_W + f * span : W + CAMEO_W - f * span;
      const cy = viewH * s.cameo.y + Math.sin(s.cameo.t * 9) * 6;
      ctx.drawImage(CAMEO, cx - CAMEO_W / 2, cy - CAMEO_H / 2, CAMEO_W, CAMEO_H);
    }
    for (const p of s.plats) {
      const x = p.x - p.w / 2; const y = toY(p.y);
      if (p.kind === 'break') { ctx.globalAlpha = p.broken ? 0.5 : 1; ctx.fillStyle = '#C9A57A'; rr(x, y, p.w / 2 - 2, 10, 4); rr(x + p.w / 2 + 2, y + (p.broken ? 4 : 0), p.w / 2 - 2, 10, 4); ctx.globalAlpha = 1; continue; }
      if (p.kind === 'once') { ctx.globalAlpha = 1 - (p.fade || 0); ctx.fillStyle = '#FFFFFF'; ctx.beginPath(); ctx.ellipse(p.x - p.w * .22, y + 6, p.w * .3, 7, 0, 0, 7); ctx.ellipse(p.x + p.w * .22, y + 6, p.w * .3, 7, 0, 0, 7); ctx.ellipse(p.x, y + 3, p.w * .28, 8, 0, 0, 7); ctx.fill(); ctx.globalAlpha = 1; continue; }
      if (p.kind === 'spike') { ctx.fillStyle = '#7E8794'; rr(x, y + 4, p.w, 9, 4); ctx.fillStyle = '#E8604C'; for (let i = 0; i < 5; i += 1) { const sx = x + 3 + i * (p.w - 6) / 5; ctx.beginPath(); ctx.moveTo(sx, y + 5); ctx.lineTo(sx + (p.w - 6) / 10, y - 6); ctx.lineTo(sx + (p.w - 6) / 5, y + 5); ctx.fill(); } continue; }
      const col = { move: ['#6FA7D8', '#9CC6EA'], ice: ['#9FDDEB', '#E4F7FB'], sticky: ['#A98BD6', '#C7B2EA'] }[p.kind] || ['#6CC383', '#9BDCAA'];
      ctx.fillStyle = col[0]; rr(x, y, p.w, 11, 6); ctx.fillStyle = col[1]; rr(x + 3, y + 1, p.w - 6, 4, 3);
      if (p.kind === 'sticky') { ctx.fillStyle = col[0]; for (const dx of [.2, .5, .78]) { ctx.beginPath(); ctx.ellipse(x + p.w * dx, y + 13, 2.4, 4, 0, 0, 7); ctx.fill(); } }
      if (p.kind === 'ice') { ctx.strokeStyle = '#FFFFFF'; ctx.lineWidth = 1.4; ctx.beginPath(); ctx.moveTo(x + 8, y + 8); ctx.lineTo(x + 14, y + 3); ctx.moveTo(x + p.w - 16, y + 8); ctx.lineTo(x + p.w - 10, y + 3); ctx.stroke(); }
      if (p.spring) { ctx.fillStyle = '#F2A33A'; rr(p.x - 9, y - 9, 18, 9, 3); ctx.fillStyle = '#E08A22'; rr(p.x - 11, y - 11, 22, 4, 2); }
      if (p.tramp) { ctx.strokeStyle = '#3B4A6B'; ctx.lineWidth = 3; ctx.beginPath(); ctx.moveTo(p.x - 18, y); ctx.lineTo(p.x - 14, y - 10); ctx.moveTo(p.x + 18, y); ctx.lineTo(p.x + 14, y - 10); ctx.stroke(); ctx.fillStyle = '#5B7FD6'; rr(p.x - 20, y - 13, 40, 5, 3); }
      if (p.cannon) { ctx.fillStyle = '#4A4F5C'; ctx.beginPath(); ctx.arc(p.x, y - 6, 9, Math.PI, 0); ctx.fill(); ctx.fillStyle = p.fired ? '#8A8F9C' : '#2F333D'; rr(p.x - 7, y - 26, 14, 20, 4); ctx.fillStyle = '#E8604C'; rr(p.x - 8, y - 27, 16, 4, 2); }
    }
    // 벌
    for (const e of s.bees) {
      const ex = e.x; const ey = toY(e.y); const flap = Math.sin(s.t * 30) * 3;
      ctx.save(); ctx.translate(ex, ey); if (e.dead) ctx.rotate(Math.PI); ctx.scale(e.vx < 0 ? -1 : 1, 1);
      ctx.fillStyle = 'rgba(255,255,255,.85)'; ctx.beginPath(); ctx.ellipse(-3, -9 - flap, 6, 4, -0.5, 0, 7); ctx.ellipse(4, -9 + flap, 6, 4, 0.5, 0, 7); ctx.fill();
      ctx.fillStyle = '#F6C343'; ctx.beginPath(); ctx.ellipse(0, 0, 13, 9, 0, 0, 7); ctx.fill();
      ctx.fillStyle = '#2B2B2B'; ctx.fillRect(-4, -8, 3, 16); ctx.fillRect(3, -8, 3, 16);
      ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(9, -2, 2.6, 0, 7); ctx.fill(); ctx.fillStyle = '#2B2B2B'; ctx.beginPath(); ctx.arc(9.6, -2, 1.3, 0, 7); ctx.fill();
      ctx.restore();
    }
    // 대포로 날아가는 중: 불꽃 꼬리
    if (s.cannon > 0) { const fy = toY(s.y); for (let i = 0; i < 5; i += 1) { ctx.globalAlpha = 0.6 - i * 0.1; ctx.fillStyle = i % 2 ? '#F2A33A' : '#E8604C'; ctx.beginPath(); ctx.ellipse(s.x + Math.sin(s.t * 40 + i) * 3, fy + 8 + i * 12, 7 - i, 9 - i, 0, 0, 7); ctx.fill(); } ctx.globalAlpha = 1; }
    // 캐릭터
    const px = s.x; const py = toY(s.y); const sq = s.squish * 4; const kk = state === 'over' ? Math.max(0.3, 1 - s.dead * 0.6) : 1;
    ctx.save(); ctx.translate(px, py); if (s.flip) { ctx.translate(0, -15); ctx.rotate((1 - s.flip) * Math.PI * 2); ctx.translate(0, 15); } ctx.scale(s.face * kk, kk);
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
    _warp(h) { s.y = h; s.camTop = h + ABOVE; s.topY = h - 300; s.plats = s.plats.filter(() => false); s.plats.push({ x: s.x, y: h - 10, w: 80, kind: 'normal' }); fill(); }, // 테스트용: 높은 곳 미리보기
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
