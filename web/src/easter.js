// 이스터에그: [새로고침]을 빠르게 5번 누르면 화난 초록 새가 튀어나와 "그만."
// - 2.5초 안에 5번. 2초 동안 강제로 보여 준다(눌러도 안 닫힘). 한 번 나오면 15초 동안은 다시 안 나온다.
// - 그림: public/easter/angry-full.webp(주변 효과 포함). 3번째 누를 때 미리 받아 둔다.
const TAPS = 5; const WINDOW = 2500; const COOLDOWN = 15000; const SHOW = 2000; // 이 시간 동안은 눌러도 안 닫힌다(화면 전체를 덮어 다른 것도 못 누름)
const SRC = '/easter/angry-full.webp';
let taps = []; let lastShown = 0; let preloaded = false;

const showStop = () => {
  const el = document.createElement('div');
  el.className = 'easter-stop';
  el.setAttribute('role', 'status');
  el.innerHTML = `<div class="easter-stop-card"><img src="${SRC}" alt="화난 초록 새" width="528" height="416" draggable="false"><p>그만.</p></div>`;
  el.addEventListener('click', (event) => event.stopPropagation()); // 누른다고 넘어가지 않게
  document.body.append(el);
  setTimeout(() => el.classList.add('out'), SHOW);
  setTimeout(() => el.remove(), SHOW + 400);
};

export const watchRefreshSpam = (button) => {
  if (!button) return;
  button.addEventListener('click', () => {
    const now = Date.now();
    taps = taps.filter((t) => now - t < WINDOW);
    taps.push(now);
    if (taps.length === 3 && !preloaded) { preloaded = true; new Image().src = SRC; }
    if (taps.length >= TAPS && now - lastShown > COOLDOWN) { taps = []; lastShown = now; showStop(); }
  });
};
