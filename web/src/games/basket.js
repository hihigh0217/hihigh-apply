// 하이 슛 (농구 공 던지기)
// - 공을 위로 슉 밀어 던져서(스와이프) 골대에 넣는다. 넣을 때마다 +1, 한 번이라도 놓치면 끝 → 점수 = 연속으로 넣은 개수.
// - 5골부터 골대가 좌우로 움직이고, 넣을수록 더 빠르고 넓게 움직인다. 15골부터는 위아래로도 흔들리고, 20골부터 골대가 좁아진다.
// - 화면 크기와 상관없이 같은 세계(360×640)를 보고, 120Hz 고정 계산.
const STEP = 1 / 120;
const W = 360; const H = 640;
const GRAV = 1100; const BALL_Y = 560; const RIM_Y = 210;
const T_HOOP = 0.95; // 공이 골대 깊이까지 가는 시간(초). 이때쯤 림 높이를 내려오며 지나야 골
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

export const createGame = (canvas, { onOver, best = 0 } = {}) => {
  const ctx = canvas.getContext('2d');
  let s; let raf = 0; let last = 0; let acc = 0; let state = 'ready';
  let cw = 360; let ch = 640; let scale = 1; let offX = 0; let offY = 0;

  const reset = () => {
    s = { t: 0, score: 0, hx: W / 2, hy: RIM_Y, phase: 0, ball: null, pops: [], drag: null, net: 0, missT: 0 };
    newBall();
  };
  const newBall = () => { s.ball = { x: W / 2, y: BALL_Y, vx: 0, vy: 0, z: 0, ft: 0, mode: 'hold', scored: false, spin: 0, board: false, rimHits: 0 }; };
  const rimHalf = () => (s.score >= 20 ? Math.max(28, 36 - (s.score - 20) * 0.4) : 36);
  const radius = (z) => 26 - 12 * clamp(z, 0, 1.1); // 멀어질수록 작게

  const throwBall = (vx, vy) => {
    const b = s.ball; if (b.mode !== 'hold' || state !== 'run') return;
    b.vx = clamp(vx, -260, 260); b.vy = vy; b.mode = 'fly'; b.spin = b.vx / 60 + 2;
  };

  const step = (dt) => {
    s.t += dt;
    // 골대 움직임(5골부터)
    const sc = s.score;
    if (sc >= 5) {
      const w = Math.min(2.8, 0.9 + (sc - 5) * 0.09); const A = Math.min(125, 45 + (sc - 5) * 7);
      s.phase += w * dt; s.hx = W / 2 + Math.sin(s.phase) * A;
      s.hy = RIM_Y + (sc >= 15 ? Math.sin(s.phase * 1.7) * Math.min(40, (sc - 14) * 4) : 0);
    }
    s.net = Math.max(0, s.net - dt * 3);
    for (const p of s.pops) p.t += dt;
    s.pops = s.pops.filter((p) => p.t < 0.9);
    const b = s.ball;
    if (b.mode === 'fly') {
      const prevY = b.y;
      b.ft += dt; if (!b.board) b.z = b.ft / T_HOOP;
      b.vy += GRAV * dt; b.x += b.vx * dt; b.y += b.vy * dt;
      const half = rimHalf();
      // 백보드: 너무 세게 던져 골대 깊이에서 림보다 높으면 판에 맞고 떨어짐(뱅크슛 가능)
      if (!b.board && !b.scored && b.z >= 1 && b.y < s.hy - 4 && b.y > s.hy - 100 && Math.abs(b.x - s.hx) < 62) {
        b.board = true; b.vx *= 0.45;
        if (b.y > s.hy - 40) { b.z = 1; b.vy = Math.max(b.vy, 0) * 0.3 + 40; } // 네모 칸 근처: 뱅크슛으로 들어갈 수 있음
        else { b.z = 1.3; b.vy = Math.max(b.vy, 0) * 0.3 + 120; } // 너무 높게 맞으면 튕겨 나감
      }
      // 림 높이를 내려오며 지날 때 골대 깊이 근처(0.75~1.25)면 판정
      if (!b.scored && b.vy > 0 && prevY < s.hy && b.y >= s.hy && b.z > 0.75 && b.z < 1.25) {
        const off = Math.abs(b.x - s.hx);
        if (off < half - 7) {
          b.scored = true; s.score += 1; s.net = 1; b.z = 1; b.board = true; b.vx *= 0.3;
          s.pops.push({ x: s.hx, y: s.hy - 30, t: 0, text: b.rimHits ? '+1' : '+1 깔끔!' });
        } else if (off < half + 12 && b.rimHits < 2) { // 림에 맞고 튕김 — 한 번 더 기회
          b.rimHits += 1; b.vy = -Math.abs(b.vy) * 0.38; b.vx = Math.sign(b.x - s.hx || 1) * -40 + b.vx * 0.3; b.board = true; b.z = 1;
        }
      }
      if (b.scored && b.y > s.hy + 110) newBall();
      else if (!b.scored && (b.y > H + 40 || b.x < -60 || b.x > W + 60 || (b.z >= 1.25 && b.y > s.hy + 60))) return over();
    }
  };

  // ---------- 입력: 공을 위로 밀어 던지기 ----------
  const toWorld = (e) => { const r = canvas.getBoundingClientRect(); return { x: (e.clientX - r.left - offX) / scale, y: (e.clientY - r.top - offY) / scale }; };
  const down = (e) => { e.preventDefault(); if (state !== 'run' || s.ball.mode !== 'hold') return; const p = toWorld(e); s.drag = { id: e.pointerId, pts: [{ ...p, t: performance.now() }] }; };
  const moveP = (e) => {
    if (!s?.drag || s.drag.id !== e.pointerId) return;
    const p = toWorld(e); s.drag.pts.push({ ...p, t: performance.now() }); if (s.drag.pts.length > 8) s.drag.pts.shift();
    // 충분히 위로 밀었으면 손을 떼기 전이라도 바로 던짐
    const a = s.drag.pts[0]; if (a.y - p.y > 90) release(e);
  };
  const release = (e) => {
    if (!s?.drag || s.drag.id !== e.pointerId) return;
    const pts = s.drag.pts; s.drag = null;
    if (pts.length < 2) return;
    const a = pts[0]; const z = pts[pts.length - 1]; const dt = Math.max(0.03, (z.t - a.t) / 1000);
    const dy = z.y - a.y; const dx = z.x - a.x;
    if (dy > -25) return; // 위로 민 게 아니면 무시
    // 미는 속도 → 던지는 힘(완만하게: 너무 예민하지 않게), 옆으로 민 만큼 옆으로
    const power = clamp(((-dy / dt) - 300) / 1800, 0, 1); // 보통 손 빠르기(초당 약 1,200)가 가운데
    // 처음엔 너그럽게(힘 · 방향 오차를 줄여 줌) → 넣을수록 손맛 그대로(약 15골부터 보정 없음)
    const k = Math.min(1, 0.35 + s.score * 0.045);
    const raw = 760 + power * 300;
    throwBall((dx / dt) * 0.22 * (0.5 + k * 0.5), -(910 + (raw - 910) * k));
  };

  // ---------- 그리기 ----------
  const fit = () => {
    const dpr = Math.min(3, window.devicePixelRatio || 1);
    cw = canvas.clientWidth || 360; ch = canvas.clientHeight || 640;
    canvas.width = Math.round(cw * dpr); canvas.height = Math.round(ch * dpr);
    scale = Math.min(cw / W, ch / H); offX = (cw - W * scale) / 2; offY = (ch - H * scale) / 2;
    ctx.setTransform(scale * dpr, 0, 0, scale * dpr, offX * dpr, offY * dpr);
    if (state !== 'run' && s) draw();
  };
  const rr = (x, y, w, h, r) => { ctx.beginPath(); ctx.roundRect(x, y, w, h, r); ctx.fill(); };
  const drawBall = (x, y, r, spin) => {
    ctx.save(); ctx.translate(x, y); ctx.rotate(spin);
    ctx.fillStyle = 'rgba(30,42,34,.12)'; ctx.beginPath(); ctx.ellipse(2, r * 0.9, r * 0.8, r * 0.22, 0, 0, 7); ctx.fill();
    ctx.fillStyle = '#F08A3C'; ctx.beginPath(); ctx.arc(0, 0, r, 0, 7); ctx.fill();
    ctx.strokeStyle = '#A9521C'; ctx.lineWidth = Math.max(1.2, r * 0.08);
    ctx.beginPath(); ctx.moveTo(-r, 0); ctx.lineTo(r, 0); ctx.moveTo(0, -r); ctx.lineTo(0, r); ctx.stroke();
    ctx.beginPath(); ctx.arc(-r * 1.25, 0, r * 0.95, -0.75, 0.75); ctx.stroke(); ctx.beginPath(); ctx.arc(r * 1.25, 0, r * 0.95, Math.PI - 0.75, Math.PI + 0.75); ctx.stroke();
    ctx.restore();
  };
  const draw = () => {
    if (!s) return;
    const L = -offX / scale; const T = -offY / scale; const R = W + offX / scale; const B = H + offY / scale;
    // 바닥 · 벽
    ctx.fillStyle = '#F4EFE4'; ctx.fillRect(L, T, R - L, B - T);
    ctx.fillStyle = '#E9D9BC'; ctx.fillRect(L, 470, R - L, B - 470);
    ctx.strokeStyle = '#DCC59E'; ctx.lineWidth = 2; for (let x = L - (L % 40); x < R; x += 40) { ctx.beginPath(); ctx.moveTo(x, 470); ctx.lineTo(x + (x - W / 2) * 0.6, B); ctx.stroke(); }
    ctx.strokeStyle = '#FFFFFF'; ctx.lineWidth = 3; ctx.beginPath(); ctx.ellipse(W / 2, 600, 120, 26, 0, Math.PI, 0); ctx.stroke();
    const half = rimHalf(); const hx = s.hx; const hy = s.hy;
    // 백보드
    ctx.fillStyle = '#FFFFFF'; rr(hx - 62, hy - 96, 124, 84, 8);
    ctx.strokeStyle = '#C9D3C4'; ctx.lineWidth = 3; ctx.strokeRect(hx - 62, hy - 96, 124, 84);
    ctx.strokeStyle = '#E8604C'; ctx.lineWidth = 3; ctx.strokeRect(hx - 22, hy - 52, 44, 34);
    ctx.fillStyle = '#9AA39C'; ctx.fillRect(hx - 4, hy - 12, 8, 12);
    const b = s.ball; const r = radius(b.z);
    // 골대 깊이까지 간 공은 림 · 그물 뒤에 그림
    const behind = b.mode === 'fly' && b.z >= 0.92;
    if (behind) drawBall(b.x, b.y, r, b.spin * s.t);
    // 그물
    const sway = s.net * 6;
    ctx.strokeStyle = 'rgba(255,255,255,.95)'; ctx.lineWidth = 1.6;
    for (let i = 0; i <= 6; i += 1) { const x0 = hx - half + (half * 2) * i / 6; const x1 = hx - half * 0.55 + (half * 1.1) * i / 6; ctx.beginPath(); ctx.moveTo(x0, hy); ctx.lineTo(x1 + (i % 2 ? sway : -sway), hy + 38 + sway); ctx.stroke(); }
    for (let k = 1; k <= 3; k += 1) { const yy = hy + k * 12 + sway * k / 3; const ww = half * (1 - k * 0.15); ctx.beginPath(); ctx.moveTo(hx - ww, yy); ctx.lineTo(hx + ww, yy); ctx.stroke(); }
    // 림
    ctx.strokeStyle = '#E8604C'; ctx.lineWidth = 5; ctx.beginPath(); ctx.ellipse(hx, hy, half, 6, 0, 0, 7); ctx.stroke();
    if (!behind) drawBall(b.x, b.y, r, b.spin * s.t);
    // 던지기 안내 화살표
    if (state === 'run' && b.mode === 'hold' && s.score < 2) {
      const a = (Math.sin(s.t * 4) + 1) / 2; ctx.globalAlpha = 0.35 + a * 0.4; ctx.fillStyle = '#1E5A41';
      ctx.beginPath(); ctx.moveTo(W / 2, BALL_Y - 60 - a * 10); ctx.lineTo(W / 2 - 12, BALL_Y - 44 - a * 10); ctx.lineTo(W / 2 + 12, BALL_Y - 44 - a * 10); ctx.fill();
      ctx.globalAlpha = 1; ctx.font = '600 13px Pretendard Variable, Pretendard, sans-serif'; ctx.textAlign = 'center'; ctx.fillStyle = '#4F6A57'; ctx.fillText('공을 위로 슉!', W / 2, BALL_Y + 46);
    }
    // +1 표시
    for (const p of s.pops) { ctx.globalAlpha = 1 - p.t / 0.9; ctx.fillStyle = '#1E5A41'; ctx.font = '800 22px Pretendard Variable, Pretendard, sans-serif'; ctx.textAlign = 'center'; ctx.fillText(p.text, p.x, p.y - p.t * 40); ctx.globalAlpha = 1; }
    // 점수
    ctx.textAlign = 'center'; ctx.fillStyle = '#1E2A22'; ctx.font = '800 46px Pretendard Variable, Pretendard, sans-serif'; ctx.fillText(String(s.score), W / 2, 70);
    ctx.fillStyle = '#7A857D'; ctx.font = '600 12px Pretendard Variable, Pretendard, sans-serif'; ctx.fillText(s.score >= 5 && s.score < 7 ? '골대가 움직여요!' : `최고 ${Math.max(best, state === 'over' ? s.score : 0)}골`, W / 2, 92);
  };

  const loop = (now) => {
    const dt = Math.min(0.1, (now - last) / 1000 || 0); last = now; acc += dt;
    while (state === 'run' && acc >= STEP) { step(STEP); acc -= STEP; }
    draw();
    if (state === 'run') raf = requestAnimationFrame(loop);
  };
  const over = () => { state = 'over'; cancelAnimationFrame(raf); draw(); onOver?.(s.score, s.t); };

  const onHide = () => { if (document.hidden && state === 'run') over(); };
  canvas.addEventListener('pointerdown', down);
  window.addEventListener('pointermove', moveP);
  window.addEventListener('pointerup', release); window.addEventListener('pointercancel', release);
  document.addEventListener('visibilitychange', onHide);
  window.addEventListener('resize', fit);

  reset(); fit(); draw();
  requestAnimationFrame(() => { fit(); draw(); });
  return {
    start() { reset(); state = 'run'; acc = 0; last = performance.now(); raf = requestAnimationFrame(loop); },
    setBest(v) { best = v; draw(); },
    get state() { return state; },
    // 테스트용: 지정한 속도로 던지기
    _throw: (vx, vy) => throwBall(vx, vy),
    destroy() {
      state = 'over'; cancelAnimationFrame(raf);
      canvas.removeEventListener('pointerdown', down); window.removeEventListener('pointermove', moveP);
      window.removeEventListener('pointerup', release); window.removeEventListener('pointercancel', release);
      document.removeEventListener('visibilitychange', onHide); window.removeEventListener('resize', fit);
    }
  };
};
