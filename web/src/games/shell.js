// 미니게임 공통 틀: 화면을 꽉 채우는 게임 창 · 이번 기간 게임 불러오기 · 한 판 시작/점수 저장 · 죽으면 랭킹
// main.js 에서 나의 활동 나무 그림을 빠르게 두 번 누르면 import('./games/shell.js') 로 처음 불러온다(평소엔 안 받음).
const LOADERS = { dino: () => import('./dino.js'), stairs: () => import('./stairs.js'), zigzag: () => import('./zigzag.js'), jump: () => import('./jump.js'), basket: () => import('./basket.js') };

let dialog = null;
let current = null;
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const shortDay = (d) => { const [, m, day] = String(d).split('-').map(Number); return `${m}.${day}`; };
const $q = (sel) => dialog.querySelector(sel);

const build = () => {
  dialog = document.createElement('dialog');
  dialog.className = 'game-dialog';
  dialog.setAttribute('aria-label', '미니게임');
  dialog.innerHTML = `
    <canvas class="game-canvas" aria-label="게임 화면"></canvas>
    <button class="game-close" type="button" aria-label="게임 닫기">×</button>
    <div class="game-overlay" data-mode="loading"><div class="game-panel"></div></div>`;
  document.body.append(dialog);
  $q('.game-close').addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', () => { current?.game?.destroy(); current = null; document.documentElement.classList.remove('game-open'); });
  dialog.addEventListener('cancel', (e) => { if (current?.game?.state === 'run') e.preventDefault(); }); // 게임 중 Esc 실수 방지
};

const rankHtml = (data) => {
  const unit = esc(data.game?.unit || '');
  const top = (data.top || []).slice(0, 5);
  const rows = top.map((r) => `<li class="${r.me ? 'me' : ''}"><span>${r.rank}</span><span class="gn">${esc(r.name)}</span><b>${r.best}${unit}</b></li>`);
  if (data.me && !top.some((r) => r.me)) rows.push(`<li class="gap">⋯</li><li class="me"><span>${data.me.rank}</span><span class="gn">나</span><b>${data.me.best}${unit}</b></li>`);
  return rows.length ? `<ol class="game-rank">${rows.join('')}</ol><p class="game-sub">${data.players}명 참여 · ${shortDay(data.period.start)} ~ ${shortDay(data.period.end)}</p>` : '<p class="game-sub">아직 기록이 없어요.</p>';
};

// onBox(kind): 'found' = 판 끝에 깃털 상자를 주움(상자 수만 갱신), 'open' = [지금 열기]를 누름(게임 창은 여기서 닫는다)
export const openGames = async ({ get, post, onBox }, pick = null) => {
  if (!dialog) build();
  if (!dialog.open) { dialog.showModal(); document.documentElement.classList.add('game-open'); }
  const overlay = $q('.game-overlay'); const panel = $q('.game-panel');
  const show = (mode, html) => { overlay.hidden = false; overlay.dataset.mode = mode; panel.innerHTML = html; };
  show('loading', '<p class="game-sub">불러오는 중…</p>');
  let data;
  const q = pick ? `?game=${encodeURIComponent(pick)}` : '';
  try { data = await get(`/games/current${q}`); } catch (error) { show('error', `<p class="game-sub">${esc(error.message || '게임을 불러오지 못했어요.')}</p>`); return; }
  const loader = LOADERS[data.game.id];
  if (!loader) { show('error', '<p class="game-sub">준비 중인 게임이에요.</p>'); return; }
  const mod = await loader();
  current?.game?.destroy();
  let runId = null; let readyAt = 0;

  const start = async () => {
    if (Date.now() < readyAt) return; // 죽자마자 실수로 다시 시작되지 않게
    overlay.hidden = true;
    try { runId = (await post('/games/start', { game: data.game.id })).runId; } catch { runId = null; }
    game.start();
  };
  const showReady = () => {
    // 테스트 사이트에서만: 게임 고르기
    const picker = data.picker ? `<div class="game-picker" role="group" aria-label="게임 고르기">${data.games.map((g) => `<button type="button" data-pick="${esc(g.id)}" class="${g.id === data.game.id ? 'on' : ''}">${esc(g.name)}</button>`).join('')}</div><p class="game-sub">테스트용 게임 고르기 · 운영에선 기간마다 자동으로 바뀌어요</p>` : '';
    show('ready', `<p class="game-kicker">SECRET GAME</p><h2>${esc(data.game.name)}</h2><p class="game-tap">화면을 누르면 시작</p>${picker}`);
    panel.querySelectorAll('[data-pick]').forEach((b) => b.addEventListener('click', (e) => { e.stopPropagation(); if (b.dataset.pick !== data.game.id) openGames({ get, post, onBox }, b.dataset.pick); }));
  };
  const game = mod.createGame($q('.game-canvas'), {
    best: data.me?.best || 0,
    onOver: async (score) => {
      readyAt = Date.now() + 700;
      show('over', `<p class="game-kicker">GAME OVER</p><p class="game-score">${score}<small>${esc(data.game.unit)}</small></p><p class="game-badge" hidden></p><div class="game-drop" hidden></div><div class="game-rank-wrap"><p class="game-sub">기록 저장 중…</p></div><button class="game-again" type="button">다시 하기</button>`);
      const wrap = panel.querySelector('.game-rank-wrap'); const badge = panel.querySelector('.game-badge');
      panel.querySelector('.game-again').addEventListener('click', (e) => { e.stopPropagation(); readyAt = 0; start(); });
      if (runId) {
        try {
          const r = await post('/games/score', { runId, score, game: data.game.id }); game.setBest(r.best);
          if (r.newBest) { badge.hidden = false; badge.textContent = '내 최고 기록!'; }
          if (r.box) {
            const drop = panel.querySelector('.game-drop');
            drop.hidden = false;
            drop.innerHTML = '<img src="/bird/box.png" alt="" class="game-drop-box"><b>깃털 상자를 주웠어요!</b><button type="button" class="game-drop-open">지금 열기</button>';
            drop.querySelector('.game-drop-open').addEventListener('click', (e) => { e.stopPropagation(); dialog.close(); onBox?.('open'); });
            onBox?.('found');
          }
        }
        catch (error) { badge.hidden = false; badge.textContent = error.message; }
        runId = null;
      } else { badge.hidden = false; badge.textContent = '인터넷 연결이 없어 기록은 저장되지 않았어요.'; }
      try { data = await get(`/games/current?game=${encodeURIComponent(data.game.id)}`); wrap.innerHTML = rankHtml(data); } catch { wrap.innerHTML = ''; }
    }
  });
  current = { game };
  overlay.onclick = (e) => { if (overlay.dataset.mode === 'ready' || (overlay.dataset.mode === 'over' && !e.target.closest('.game-rank-wrap, .game-drop'))) start(); };
  showReady();
};
