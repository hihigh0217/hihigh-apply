// 하이 계단 (계단 오르기 모티브, 오리지널 그림)
// - 오른쪽 누르기 = 지금 방향으로 한 칸 오르기, 왼쪽 누르기 = 방향 바꿔서 한 칸 오르기. 계단이 없는 쪽으로 가면 떨어져서 끝.
// - 위쪽 시간 막대가 계속 줄어들고, 한 칸 오를 때마다 조금 찬다. 오를수록 줄어드는 속도가 빨라지고 꺾이는 계단이 많아져 변별력이 생긴다.
// - 키보드: ← / A = 방향 바꾸기, → / D / 스페이스 = 오르기
const STEP = 1 / 120;
const DRAIN = { start: 0.18, max: 0.62, per: 0.0016 }; // 1초에 줄어드는 양(가득 = 1), 계단 1칸마다 조금씩 빨라짐 → 약 290칸에서 최고
const GAIN = 0.07;   // 한 칸 오르면 차는 양
const TURN = { start: 0.22, max: 0.5, per: 0.0012 }; // 계단이 꺾일 확률

export const createGame = (canvas, { onOver, best = 0 } = {}) => {
  const ctx = canvas.getContext('2d');
  let s; let raf = 0; let last = 0; let acc = 0; let state = 'ready';
  let cw = 360; let ch = 640; let bs = 40;

  const nextStair = () => {
    const prev = s.stairs[s.stairs.length - 1]; const prevDir = s.dirs[s.dirs.length - 1] ?? 1;
    const turnP = Math.min(TURN.max, TURN.start + TURN.per * s.stairs.length);
    let dir = Math.random() < turnP ? -prevDir : prevDir;
    if (Math.abs(prev + dir) > 4) dir = -dir; // 화면 밖으로 너무 멀리 가지 않게
    s.dirs.push(dir); s.stairs.push(prev + dir);
  };
  const reset = () => {
    s = { stairs: [0], dirs: [], p: 0, face: 1, time: 1, t: 0, camX: 0, camY: 0, fromX: 0, fromY: 0, anim: 1, fall: 0 };
    s.dirs.push(1); s.stairs.push(1); // 첫 칸은 오른쪽
    while (s.stairs.length < 40) nextStair();
  };
  const score = () => s.p;
  const ease = (k) => 1 - (1 - k) * (1 - k);
  const visPos = () => { const k = ease(s.anim); return { x: s.fromX + (s.stairs[s.p] - s.fromX) * k, y: s.fromY + (s.p - s.fromY) * k, hop: Math.sin(Math.PI * s.anim) }; };
  // 카메라는 캐릭터를 부드럽게 따라감(프레임마다, 기기 주사율과 상관없이 같은 느낌)
  const follow = (dt) => { const v = visPos(); const k = 1 - Math.exp(-dt * 9); s.camX += (v.x - s.camX) * k; s.camY += (v.y - s.camY) * k; };

  const move = (turn) => {
    if (state !== 'run') return;
    if (turn) s.face = -s.face;
    const want = s.stairs[s.p] + s.face;
    if (s.stairs[s.p + 1] !== want) { s.fall = 0.001; return over(); }
    // 화면에 보이는 위치는 이전 칸에서 새 칸으로 짧게(0.1초) 통통 넘어가게 — 뚝 끊기지 않게
    const vis = visPos(); s.fromX = vis.x; s.fromY = vis.y; s.anim = 0;
    s.p += 1;
    s.time = Math.min(1, s.time + GAIN);
    while (s.stairs.length < s.p + 40) nextStair();
  };

  const step = (dt) => {
    s.t += dt;
    const drain = Math.min(DRAIN.max, DRAIN.start + DRAIN.per * s.p);
    s.time -= drain * dt;
    s.anim = Math.min(1, s.anim + dt / 0.1);
    if (s.time <= 0) { s.time = 0; over(); }
  };

  // ---------- 그리기 ----------
  const fit = () => {
    const dpr = Math.min(3, window.devicePixelRatio || 1);
    cw = canvas.clientWidth || 360; ch = canvas.clientHeight || 640;
    canvas.width = Math.round(cw * dpr); canvas.height = Math.round(ch * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    bs = Math.max(30, Math.min(64, Math.min(cw, ch) / 7.5));
    if (state !== 'run' && s) draw();
  };
  const rr = (x, y, w, h, r) => { ctx.beginPath(); ctx.roundRect(x, y, w, h, r); ctx.fill(); };
  const sky = () => {
    const k = Math.min(1, s.p / 300); // 오를수록 하늘이 저녁빛으로
    const g = ctx.createLinearGradient(0, 0, 0, ch);
    g.addColorStop(0, `hsl(${150 - k * 120}, ${30 + k * 20}%, ${95 - k * 8}%)`);
    g.addColorStop(1, `hsl(${100 - k * 70}, 30%, ${96 - k * 4}%)`);
    ctx.fillStyle = g; ctx.fillRect(0, 0, cw, ch);
  };
  const draw = () => {
    sky();
    const cx = cw / 2; const cy = ch * 0.62; const rise = bs * 0.62;
    const sx = (i) => cx + (s.stairs[i] - s.camX) * bs - bs / 2;
    const sy = (i) => cy - (i - s.camY) * rise;
    for (let i = Math.max(0, s.p - 8); i < s.p + 18 && i < s.stairs.length; i += 1) {
      const x = sx(i); const y = sy(i);
      if (y < -bs || y > ch + bs) continue;
      ctx.fillStyle = i % 10 === 0 && i > 0 ? '#E8C26A' : '#B9D3A6'; rr(x, y, bs - 2, rise * .9, 6);
      ctx.fillStyle = i % 10 === 0 && i > 0 ? '#D6A94A' : '#8FB57E'; rr(x, y + rise * .55, bs - 2, rise * .35, 4);
      if (i % 10 === 0 && i > 0) { ctx.fillStyle = '#7A5A12'; ctx.font = `700 ${Math.round(bs * .26)}px Pretendard Variable, Pretendard, sans-serif`; ctx.textAlign = 'center'; ctx.fillText(String(i), x + bs / 2, y + rise * .45); }
    }
    // 플레이어(초록 하이하이)
    const v = visPos();
    const px = cx + (v.x - s.camX) * bs; const py = cy - (v.y - s.camY) * rise + (state === 'over' && s.fall ? s.fall * 600 : 0);
    const h = bs * .8; const w = bs * .72; const hop = v.hop * bs * .22;
    ctx.save(); ctx.translate(px, py - hop); ctx.scale(s.face, 1);
    ctx.fillStyle = '#2F7A55'; rr(-w / 2, -h, w, h, w * .36);
    ctx.fillStyle = '#E6F2E0'; rr(-w * .3, -h * .5, w * .6, h * .4, w * .2);
    ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(w * .02, -h * .7, w * .14, 0, 7); ctx.arc(w * .3, -h * .7, w * .14, 0, 7); ctx.fill();
    ctx.fillStyle = '#1E2A22'; ctx.beginPath(); ctx.arc(w * .07, -h * .69, w * .065, 0, 7); ctx.arc(w * .34, -h * .7, w * .065, 0, 7); ctx.fill();
    ctx.fillStyle = '#F7A3A3'; ctx.beginPath(); ctx.ellipse(-w * .2, -h * .52, w * .08, w * .05, 0, 0, 7); ctx.ellipse(w * .44, -h * .52, w * .08, w * .05, 0, 0, 7); ctx.fill();
    ctx.restore();
    // 점수 · 최고 · 시간 막대
    ctx.textAlign = 'center'; ctx.fillStyle = '#1E2A22'; ctx.font = '800 40px Pretendard Variable, Pretendard, sans-serif'; ctx.fillText(String(score()), cw / 2, 92);
    ctx.fillStyle = '#7A857D'; ctx.font = '600 12px Pretendard Variable, Pretendard, sans-serif'; ctx.fillText(`최고 ${Math.max(best, state === 'over' ? score() : 0)}칸`, cw / 2, 112);
    const bw = Math.min(260, cw - 120); const bx = (cw - bw) / 2; const by = 26;
    ctx.fillStyle = 'rgba(30,42,34,.12)'; rr(bx, by, bw, 12, 6);
    ctx.fillStyle = s.time < 0.25 ? '#E8604C' : s.time < 0.5 ? '#F2A33A' : '#2F7A55'; rr(bx, by, Math.max(6, bw * s.time), 12, 6);
    // 아래 버튼 안내
    const bh = Math.min(84, ch * 0.12); const gap = 12; const half = (cw - gap * 3) / 2; const y = ch - bh - 18;
    ctx.globalAlpha = .9;
    ctx.fillStyle = '#FFFFFF'; rr(gap, y, half, bh, 18); rr(gap * 2 + half, y, half, bh, 18);
    ctx.globalAlpha = 1;
    ctx.fillStyle = '#1E5A41'; ctx.font = `700 ${Math.round(Math.min(18, bh * .24))}px Pretendard Variable, Pretendard, sans-serif`;
    ctx.fillText('⇄ 방향 바꾸기', gap + half / 2, y + bh / 2 + 6); ctx.fillText('오르기 ▲', gap * 2 + half * 1.5, y + bh / 2 + 6);
  };

  const loop = (now) => {
    const dt = Math.min(0.1, (now - last) / 1000 || 0); last = now; acc += dt;
    while (state === 'run' && acc >= STEP) { step(STEP); acc -= STEP; }
    follow(dt);
    draw();
    if (state === 'run') raf = requestAnimationFrame(loop);
  };
  const over = () => {
    state = 'over'; cancelAnimationFrame(raf);
    const t0 = performance.now(); // 떨어지는 모습 잠깐
    const fallAnim = (now) => { if (s.fall) s.fall = Math.min(1, (now - t0) / 500); draw(); if (s.fall && s.fall < 1) requestAnimationFrame(fallAnim); };
    requestAnimationFrame(fallAnim);
    onOver?.(score(), s.t);
  };

  const onPointer = (e) => { e.preventDefault(); const r = canvas.getBoundingClientRect(); move(e.clientX - r.left < r.width / 2); };
  const onKey = (e) => {
    if (['ArrowLeft', 'KeyA', 'KeyZ'].includes(e.code)) { e.preventDefault(); if (!e.repeat) move(true); }
    if (['ArrowRight', 'KeyD', 'KeyX', 'Space', 'ArrowUp'].includes(e.code)) { e.preventDefault(); if (!e.repeat) move(false); }
  };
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
