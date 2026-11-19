// 미니게임 공통 틀: 이스터에그 창 · 이번 기간 게임 불러오기 · 한 판 시작/점수 저장 · 랭킹
// main.js 에서 나의 활동 나무 그림을 빠르게 두 번 누르면 import('./games/shell.js') 로 처음 불러온다(평소엔 안 받음).
const LOADERS = { dino: () => import('./dino.js') };

let dialog = null;
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const shortDay = (d) => { const [, m, day] = String(d).split('-').map(Number); return `${m}.${day}`; };

const build = () => {
  dialog = document.createElement('dialog');
  dialog.className = 'game-dialog';
  dialog.setAttribute('aria-labelledby', 'gameTitle');
  dialog.innerHTML = `
    <div class="game-card">
      <div class="game-head">
        <div><p class="game-eyebrow">SECRET GAME</p><h2 id="gameTitle">불러오는 중…</h2><p class="game-period" id="gamePeriod"></p></div>
        <button class="game-close" type="button" aria-label="닫기">×</button>
      </div>
      <div class="game-stage"><canvas id="gameCanvas" aria-label="게임 화면"></canvas>
        <div class="game-overlay" id="gameOverlay"><p id="gameOverlayText"></p><button class="game-start" type="button" id="gameStartButton">시작하기</button></div>
      </div>
      <p class="game-help" id="gameHelp"></p>
      <div class="game-rank"><div class="game-rank-head"><b>이번 기간 랭킹</b><span id="gamePlayers"></span></div><ol id="gameRankList"></ol><p class="game-me" id="gameMe"></p></div>
    </div>`;
  document.body.append(dialog);
  dialog.querySelector('.game-close').addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', () => { current?.game?.destroy(); current = null; });
};

let current = null;

const renderRank = (data) => {
  const unit = data.game?.unit || '';
  dialog.querySelector('#gamePlayers').textContent = data.players ? `${data.players}명 참여` : '';
  dialog.querySelector('#gameRankList').innerHTML = data.top?.length
    ? data.top.map((r) => `<li class="${r.me ? 'me' : ''}"><span class="gr-rank">${r.rank}</span><span class="gr-name">${esc(r.name)}${r.me ? ' <em>나</em>' : ''}</span><b>${r.best}${esc(unit)}</b></li>`).join('')
    : '<li class="empty">아직 기록이 없어요. 첫 기록의 주인공이 되어 보세요!</li>';
  dialog.querySelector('#gameMe').textContent = data.me ? `내 최고 ${data.me.best}${unit} · ${data.me.rank}위` : '아직 내 기록이 없어요.';
};

export const openGames = async ({ get, post }) => {
  if (!dialog) build();
  if (!dialog.open) dialog.showModal();
  const overlay = dialog.querySelector('#gameOverlay');
  const text = dialog.querySelector('#gameOverlayText');
  const startBtn = dialog.querySelector('#gameStartButton');
  overlay.hidden = false; text.textContent = '불러오는 중…'; startBtn.hidden = true;
  let data;
  try { data = await get('/games/current'); } catch (error) { text.textContent = error.message || '게임을 불러오지 못했어요.'; return; }
  const loader = LOADERS[data.game.id];
  if (!loader) { text.textContent = '준비 중인 게임이에요.'; return; }
  dialog.querySelector('#gameTitle').textContent = data.game.name;
  dialog.querySelector('#gamePeriod').textContent = `${shortDay(data.period.start)} ~ ${shortDay(data.period.end)} · 기간이 끝나면 다음 게임으로 바뀌어요`;
  renderRank(data);
  const mod = await loader();
  dialog.querySelector('#gameHelp').textContent = mod.HELP || '';
  current?.game?.destroy();
  let runId = null;
  const game = mod.createGame(dialog.querySelector('#gameCanvas'), {
    best: data.me?.best || 0,
    onOver: async (score) => {
      overlay.hidden = false; startBtn.hidden = false; startBtn.textContent = '다시 하기';
      text.innerHTML = `<b>${score}${esc(data.game.unit)}</b>`;
      if (!runId) { text.innerHTML += '<small>기록 저장은 인터넷이 연결됐을 때만 돼요.</small>'; return; }
      try {
        const r = await post('/games/score', { runId, score });
        if (r.newBest) text.innerHTML += '<small>🎉 내 최고 기록!</small>';
        game.setBest(r.best);
        data = await get('/games/current'); renderRank(data);
      } catch (error) { text.innerHTML += `<small>${esc(error.message)}</small>`; }
      runId = null;
    }
  });
  current = { game };
  text.textContent = '준비됐나요?'; startBtn.hidden = false; startBtn.textContent = '시작하기';
  startBtn.onclick = async () => {
    startBtn.disabled = true;
    try { runId = (await post('/games/start', {})).runId; } catch { runId = null; }
    startBtn.disabled = false;
    overlay.hidden = true;
    game.start();
  };
};
