// 하이 점프 (공룡 달리기 모티브, 오리지널 그림)
// - 탭/스페이스 = 점프(낮게), 공중에서 한 번 더 누르면 더블 점프. 시간이 갈수록 빨라지고 장애물 조합이 늘어 변별력이 생긴다.
// - 높은 탑은 더블 점프로만 넘고, 높게 나는 새는 뛰지 말고 그냥 지나가야 한다.
// - 화면을 꽉 채우되, 앞을 내다보는 가로 폭은 모든 기기에서 360으로 같다(넓은 화면은 양옆 여백). 120Hz 고정 계산이라 기기에 따라 유불리가 없다.
// - 점수 = 달린 거리(m). 최고 속도에서 1초에 약 24m(서버 점수 검사 기준과 맞춤).
export const HELP = '탭(스페이스)으로 점프, 공중에서 한 번 더 누르면 더블 점프!';
export const W = 360;
const MIN_H = 300;
const STEP = 1 / 120;
export const SPEED = { start: 245, max: 465, accel: 3.4 }; // 초당 가속 — 약 65초 뒤 최고 속도
export const METER = 19.5;

const rand = (a, b) => a + Math.random() * (b - a);
// 날아오는 새 = 화난 초록 새(public/easter/angry-bird.webp, 467×344). 판정 상자(30×18)는 그대로, 그림만 조금 크게 가운데 맞춤
const ANGRY = new Image(); ANGRY.src = '/easter/angry-bird.webp';
const ANGRY_W = 40; const ANGRY_H = ANGRY_W * 344 / 467;

export const createGame = (canvas, { onOver, best = 0 } = {}) => {
  const ctx = canvas.getContext('2d');
  let s; let raf = 0; let last = 0; let acc = 0; let holding = false; let state = 'ready';
  let H = MIN_H; let GROUND = 240; let scale = 1; let offX = 0;

  const reset = () => {
    s = { t: 0, dist: 0, speed: SPEED.start, y: GROUND, vy: 0, onGround: true, jumps: 0, puff: 0, obs: [], next: 0.9, clouds: [{ x: 90, y: -150 }, { x: 260, y: -110 }, { x: 420, y: -170 }], flash: 0, lastHundred: 0 };
  };
  const score = () => Math.floor(s.dist / METER);

  // 장애물: 콘(작음) · 기둥 · 콘 2~3개 · 새(낮게/높게) · 탑(더블 점프 필요)
  // 점프 높이: 한 번 약 62, 더블 약 116 → 탑(80)은 더블로만, 높은 새(바닥 위 56~74)는 뛰면 부딪힘
  const spawn = () => {
    const t = s.t; const pool = ['cone', 'cone', 'pole'];
    if (t > 5) pool.push('double');
    if (t > 10) pool.push('tower');
    if (t > 14) pool.push('birdLow', 'birdHigh');
    if (t > 28) pool.push('triple', 'tower', 'pole');
    const k = pool[Math.floor(Math.random() * pool.length)];
    const o = { k, x: W + 20 };
    if (k === 'cone') Object.assign(o, { w: 18, h: 28, y: GROUND - 28 });
    if (k === 'pole') Object.assign(o, { w: 20, h: 44, y: GROUND - 44 });
    if (k === 'double') Object.assign(o, { w: 40, h: 28, y: GROUND - 28 });
    if (k === 'triple') Object.assign(o, { w: 60, h: 30, y: GROUND - 30 });
    if (k === 'birdLow') Object.assign(o, { w: 30, h: 18, y: GROUND - 40 });
    if (k === 'birdHigh') Object.assign(o, { w: 30, h: 18, y: GROUND - 74 }); // 그냥 달리면 지나감, 뛰면 부딪힘
    if (k === 'tower') Object.assign(o, { w: 22, h: 80, y: GROUND - 80 }); // 더블 점프로만 넘음
    s.obs.push(o);
    // 다음 장애물까지 시간: 처음엔 넉넉하다가 점점 촘촘하게(최소 0.55초)
    const tight = Math.max(0.5, 0.85 - t / 160);
    s.next = Math.max(0.6, rand(0.85, 1.6) * tight + (k === 'triple' || k === 'tower' ? 0.3 : 0)); // 탑 · 콘 3개 뒤에는 착지할 여유
  };

  const step = (dt) => {
    s.t += dt;
    s.speed = Math.min(SPEED.max, SPEED.start + SPEED.accel * s.t);
    s.dist += s.speed * dt;
    if (!s.onGround) { s.vy += 2900 * dt; s.y += s.vy * dt; }
    if (s.y >= GROUND) { s.y = GROUND; s.vy = 0; s.onGround = true; s.jumps = 0; }
    s.puff = Math.max(0, s.puff - dt * 3);
    s.next -= dt; if (s.next <= 0) spawn();
    for (const o of s.obs) o.x -= s.speed * dt;
    s.obs = s.obs.filter((o) => o.x + o.w > -10);
    for (const c of s.clouds) { c.x -= s.speed * 0.15 * dt; if (c.x < -60) { c.x = W + rand(20, 120); c.y = -rand(100, 180); } }
    const hundred = Math.floor(score() / 100);
    if (hundred > s.lastHundred) { s.lastHundred = hundred; s.flash = 0.6; }
    s.flash = Math.max(0, s.flash - dt);
    // 충돌(여유 4px)
    const px = 48; const pw = 30; const ph = 32; const py = s.y - ph;
    for (const o of s.obs) {
      if (px + 4 < o.x + o.w - 3 && px + pw - 4 > o.x + 3 && py + 4 < o.y + o.h - 2 && py + ph - 2 > o.y + 3) return over();
    }
  };

  // 한 번: 낮게(약 62), 공중에서 한 번 더: 더블 점프(합쳐 약 116)
  const jump = () => {
    if (state !== 'run') return;
    if (s.onGround) { s.vy = -600; s.onGround = false; s.jumps = 1; }
    else if (s.jumps === 1) { s.vy = -560; s.jumps = 2; s.puff = 1; s.puffY = s.y; }
  };

  // ---------- 그리기 ----------
  const fit = () => {
    const dpr = Math.min(3, window.devicePixelRatio || 1);
    const cw = canvas.clientWidth || W; const ch = canvas.clientHeight || MIN_H;
    canvas.width = Math.round(cw * dpr); canvas.height = Math.round(ch * dpr);
    scale = Math.min(cw / W, ch / MIN_H); offX = (cw - W * scale) / 2;
    const oldGround = GROUND;
    H = ch / scale; GROUND = Math.round(H - Math.max(40, H * 0.2));
    if (s) { s.y += GROUND - oldGround; for (const o of s.obs) o.y += GROUND - oldGround; }
    ctx.setTransform(scale * dpr, 0, 0, scale * dpr, offX * dpr, 0);
    if (state !== 'run') draw?.();
  };
  const rr = (x, y, w, h, r) => { ctx.beginPath(); ctx.roundRect(x, y, w, h, r); ctx.fill(); };
  const drawPlayer = () => {
    const x = 48; const y = s.y - 32; const squash = s.onGround ? Math.sin(s.t * 22) * 1.2 : 0;
    ctx.fillStyle = 'rgba(30,60,40,.12)'; ctx.beginPath(); ctx.ellipse(63, GROUND + 3, 14 - (GROUND - s.y) / 12, 3, 0, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#2F7A55'; rr(x, y + squash, 30, 32 - squash, 11);
    ctx.fillStyle = '#E6F2E0'; rr(x + 6, y + 14 + squash, 18, 14, 7);
    ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(x + 12, y + 10 + squash, 4.2, 0, 7); ctx.arc(x + 22, y + 10 + squash, 4.2, 0, 7); ctx.fill();
    ctx.fillStyle = '#1E2A22'; ctx.beginPath(); ctx.arc(x + 13.5, y + 10.5 + squash, 2, 0, 7); ctx.arc(x + 23, y + 9.5 + squash, 2, 0, 7); ctx.fill();
    ctx.fillStyle = '#F7A3A3'; ctx.beginPath(); ctx.ellipse(x + 7, y + 15 + squash, 2.6, 1.6, 0, 0, 7); ctx.ellipse(x + 27, y + 15 + squash, 2.6, 1.6, 0, 0, 7); ctx.fill();
    ctx.strokeStyle = '#2F7A55'; ctx.lineWidth = 4; ctx.lineCap = 'round';
    const leg = s.onGround ? Math.sin(s.t * 22) * 3 : 2;
    ctx.beginPath(); ctx.moveTo(x + 9, y + 31); ctx.lineTo(x + 9 + leg, s.y + 1); ctx.moveTo(x + 21, y + 31); ctx.lineTo(x + 21 - leg, s.y + 1); ctx.stroke();
  };
  const drawObs = (o) => {
    if (o.k.startsWith('bird') && ANGRY.complete && ANGRY.naturalWidth) {
      ctx.drawImage(ANGRY, o.x + o.w / 2 - ANGRY_W / 2, o.y + o.h / 2 - ANGRY_H / 2, ANGRY_W, ANGRY_H);
      return;
    }
    if (o.k.startsWith('bird')) { // 그림을 아직 못 받았을 때
      const flap = Math.sin(s.t * 18) * 5;
      ctx.fillStyle = '#7A6FD8'; ctx.beginPath(); ctx.ellipse(o.x + 15, o.y + 10, 13, 8, 0, 0, 7); ctx.fill();
      ctx.beginPath(); ctx.moveTo(o.x + 10, o.y + 8); ctx.lineTo(o.x + 18, o.y - 2 + flap); ctx.lineTo(o.x + 22, o.y + 8); ctx.fill();
      ctx.fillStyle = '#F29A3A'; ctx.beginPath(); ctx.moveTo(o.x + 1, o.y + 10); ctx.lineTo(o.x - 6, o.y + 12); ctx.lineTo(o.x + 2, o.y + 14); ctx.fill();
      ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(o.x + 7, o.y + 8, 2.6, 0, 7); ctx.fill(); ctx.fillStyle = '#1E2A22'; ctx.beginPath(); ctx.arc(o.x + 6.5, o.y + 8.3, 1.2, 0, 7); ctx.fill();
      return;
    }
    const n = o.k === 'double' ? 2 : o.k === 'triple' ? 3 : 1; const w = o.w / n;
    for (let i = 0; i < n; i += 1) {
      const x = o.x + i * w;
      if (o.k === 'pole') { ctx.fillStyle = '#C9824A'; rr(x + 3, o.y, w - 6, o.h, 4); ctx.fillStyle = '#E8A86E'; rr(x, o.y, w, 8, 3); continue; }
      if (o.k === 'tower') { ctx.fillStyle = '#A8B4C9'; rr(x, o.y + 6, w, o.h - 6, 4); ctx.fillStyle = '#8D9AB2'; for (let yy = o.y + 16; yy < o.y + o.h - 6; yy += 14) ctx.fillRect(x + 4, yy, w - 8, 3); ctx.fillStyle = '#E8604C'; ctx.beginPath(); ctx.moveTo(x - 2, o.y + 8); ctx.lineTo(x + w / 2, o.y - 4); ctx.lineTo(x + w + 2, o.y + 8); ctx.fill(); continue; }
      ctx.fillStyle = '#F2894B'; ctx.beginPath(); ctx.moveTo(x + w / 2, o.y); ctx.lineTo(x + w - 1, o.y + o.h); ctx.lineTo(x + 1, o.y + o.h); ctx.closePath(); ctx.fill();
      ctx.fillStyle = '#fff'; ctx.fillRect(x + w * .3, o.y + o.h * .5, w * .4, 3.5);
    }
  };
  const draw = () => {
    if (!s) return;
    const L = -offX / scale; const R = W + offX / scale; // 화면 전체(양옆 여백 포함)
    ctx.fillStyle = s.flash > 0 && Math.floor(s.flash * 10) % 2 ? '#EEF6E4' : '#F7F9F2'; ctx.fillRect(L, 0, R - L, H);
    ctx.fillStyle = '#DCE6D3'; ctx.fillRect(L, GROUND, R - L, H - GROUND);
    ctx.save(); ctx.beginPath(); ctx.rect(0, 0, W, H); ctx.clip(); // 게임 세계는 가로 360만 보이게(넓은 화면이라고 더 멀리 보이지 않게)
    ctx.fillStyle = '#E3EBDD'; for (const c of s.clouds) { const cy = GROUND + c.y; ctx.beginPath(); ctx.ellipse(c.x, cy, 22, 8, 0, 0, 7); ctx.ellipse(c.x + 14, cy - 5, 14, 8, 0, 0, 7); ctx.fill(); }
    ctx.fillStyle = '#C3D2B8'; const off = s.dist % 40; for (let x = -off; x < W; x += 40) ctx.fillRect(x, GROUND + 10, 14, 2);
    for (const o of s.obs) drawObs(o);
    if (s.puff > 0) { ctx.globalAlpha = s.puff; ctx.fillStyle = '#FFFFFF'; ctx.beginPath(); ctx.ellipse(63, s.puffY + 4, 16 * (2 - s.puff), 4, 0, 0, 7); ctx.fill(); ctx.globalAlpha = 1; }
    drawPlayer();
    ctx.restore();
    if (offX > 2) { const g = ctx.createLinearGradient(W, 0, W + 24, 0); g.addColorStop(0, 'rgba(247,249,242,0)'); g.addColorStop(1, 'rgba(247,249,242,1)'); ctx.fillStyle = g; ctx.fillRect(W - 24, 0, 24, H); }
    ctx.fillStyle = '#1E2A22'; ctx.font = '800 22px Pretendard Variable, Pretendard, sans-serif'; ctx.textAlign = 'right';
    ctx.fillText(`${score()}m`, W - 12, 44);
    ctx.fillStyle = '#7A857D'; ctx.font = '600 12px Pretendard Variable, Pretendard, sans-serif';
    ctx.fillText(`최고 ${Math.max(best, state === 'over' ? score() : 0)}m`, W - 12, 62);
  };

  const loop = (now) => {
    const dt = Math.min(0.1, (now - last) / 1000 || 0); last = now; acc += dt;
    while (state === 'run' && acc >= STEP) { step(STEP); acc -= STEP; }
    draw();
    if (state === 'run') raf = requestAnimationFrame(loop);
  };
  const over = () => { state = 'over'; holding = false; cancelAnimationFrame(raf); draw(); onOver?.(score(), s.t); };

  const press = (e) => {
    if (e.type === 'keydown') { if (!['Space', 'ArrowUp', 'KeyW'].includes(e.code)) return; e.preventDefault(); if (e.repeat) return; }
    else e.preventDefault();
    holding = true;
    if (state === 'run') jump();
  };
  const release = (e) => { if (e.type === 'keyup' && !['Space', 'ArrowUp', 'KeyW'].includes(e.code)) return; holding = false; };
  const onHide = () => { if (document.hidden && state === 'run') over(); }; // 다른 앱으로 나가면 그 판은 끝
  canvas.addEventListener('pointerdown', press);
  window.addEventListener('pointerup', release);
  window.addEventListener('keydown', press);
  window.addEventListener('keyup', release);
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
      canvas.removeEventListener('pointerdown', press); window.removeEventListener('pointerup', release);
      window.removeEventListener('keydown', press); window.removeEventListener('keyup', release);
      document.removeEventListener('visibilitychange', onHide); window.removeEventListener('resize', fit);
    }
  };
};
