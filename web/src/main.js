import { initGateScene } from './gate-scene.js';
import { config } from './config.js';
import { BIRD_STAGES, birdStageOf, birdArt, birdName, speciesName, eggArt, itemArt, boxArt, preloadBird, ITEMS, ITEM, SLOTS, TIERS, EGG_COUNT } from './bird.js';
import './styles.css';
import './addon/addon.css';
import { watchRefreshSpam } from './easter.js';
import { createMedia, mediaIsOpen, mediaOpensAt, reporterBacklog, mediaCountLabel } from './media.js';

// 임원진 로그인: 공통 비밀번호 + 이름. 서버가 준 토큰을 이 기기에 보관한다(7일).
const ADMIN_TOKEN_KEY = 'hihighAdminToken';
const readAdminSession = () => {
  try {
    const token = localStorage.getItem(ADMIN_TOKEN_KEY);
    if (!token) return null;
    const payload = JSON.parse(atob(token.split('.')[0].replace(/-/g, '+').replace(/_/g, '/')));
    if (!payload.exp || payload.exp <= Date.now()) { localStorage.removeItem(ADMIN_TOKEN_KEY); return null; }
    return { token, name: decodeURIComponent(escape(payload.n || '')) };
  } catch { return null; }
};
// 부원 로그인 토큰(180일). 서버가 이름을 서명해 주므로 신청 때 이름 · 비번을 적지 않는다.
const MEMBER_TOKEN_KEY = 'hihighMemberToken';
const readMemberSession = () => {
  try {
    const token = localStorage.getItem(MEMBER_TOKEN_KEY);
    if (!token) return null;
    const payload = JSON.parse(decodeURIComponent(escape(atob(token.split('.')[0].replace(/-/g, '+').replace(/_/g, '/')))));
    if (!payload.exp || payload.exp <= Date.now()) { localStorage.removeItem(MEMBER_TOKEN_KEY); return null; }
    return { token, name: payload.n || '' };
  } catch { return null; }
};
const saveMemberToken = (token) => { try { localStorage.setItem(MEMBER_TOKEN_KEY, token); } catch { /* 저장 불가 브라우저 */ } };
const clearMemberToken = () => { try { localStorage.removeItem(MEMBER_TOKEN_KEY); } catch { /* 무시 */ } };
const saveAdminToken = (token) => { try { localStorage.setItem(ADMIN_TOKEN_KEY, token); } catch { /* 저장 불가 브라우저 */ } };
const clearAdminToken = () => { try { localStorage.removeItem(ADMIN_TOKEN_KEY); } catch { /* 무시 */ } };

const state = {
  activities: [],
  adminActivities: [],
  adminApplications: [],
  monthlyStats: null,
  selectedRole: 'MEMBER',
  selectedType: 'ALL',
  selectedActivity: null,
  editingActivityId: null,
  replacementTarget: null,
  deletingActivityId: null
};

const ids = [
  'memberView', 'adminView', 'activityStatus', 'activityList', 'roleFilters', 'typeFilters',
  'refreshActivitiesButton', 'adminOpenButton', 'homeButton', 'backToMemberButton',
  'applicationDialog', 'applicationForm', 'applicationDialogTitle', 'applicationDialogDescription',
  'applicationWho', 'applicationFormMessage', 'cancelDialog', 'cancelForm',
  'cancelDialogDescription', 'cancelWho', 'cancelFormMessage', 'resultDialog',
  'memberGate', 'memberPhoneForm', 'memberPhone', 'memberPhoneMessage', 'memberWho', 'memberLogoutButton', 'myActivitiesButton', 'myActivitiesDialog', 'myActivitiesTitle',
  'myActivitiesMessage', 'myActivitiesSummary', 'myActivitiesList', 'myActivitiesFilters', 'myTree', 'memberTreeChip', 'adminMembersPanel', 'membersUploadToggle', 'membersUploadForm',
  'membersText', 'membersPreview', 'membersUploadCancel', 'membersUploadSubmit', 'membersSearch', 'membersMessage', 'membersBody',
  'rosterDialog', 'rosterTitle', 'rosterDescription', 'rosterMessage', 'rosterContent',
  'resultIcon', 'resultTitle', 'resultMessage', 'resultDetails', 'toast', 'adminLoginPanel',
  'adminLoginForm', 'adminName', 'adminPassword', 'adminLoginMessage', 'adminDashboard',
  'adminCount', 'replacementCount', 'adminActivityFilter', 'adminStatusFilter', 'adminRoleFilter',
  'adminRefreshButton', 'adminLogoutButton', 'adminMessage', 'adminApplicationsBody',
  'adminApplicationsPanel', 'adminActivitiesPanel', 'adminMonthlyPanel', 'newActivityButton', 'adminActivitiesMessage',
  'adminActivitiesList', 'activityDialog', 'activityForm', 'activityDialogTitle', 'activityName',
  'activityType', 'activityDate', 'activityStartTime', 'activityPlace', 'activityMemberCapacity',
  'activityReporterCapacity', 'activityFee', 'activityMemberOpenAt', 'activityPublicStatus',
  'activityMemberRecruitmentStatus', 'activityReporterRecruitmentStatus', 'activityFormMessage',
  'newPasswordDialog', 'newPasswordForm', 'currentAdminPassword', 'newAdminPassword', 'newAdminPasswordConfirm',
  'newPasswordMessage', 'cancelNewPasswordButton', 'adminChangePasswordButton', 'adminSignedInName'
  , 'exportCsvButton', 'replacementDialog', 'replacementForm', 'replacementDescription',
  'replacementName', 'replacementPassword', 'replacementFormMessage', 'activityDeleteDialog',
  'activityDeleteForm', 'activityDeleteDescription', 'activityDeleteConfirmation',
  'activityDeleteFormMessage', 'monthlyStatsMonth',
  'monthlyStatsRefreshButton', 'monthlyStatsCsvButton', 'monthlyStatsSummary',
  'monthlyStatsMessage', 'monthlyStatsBody', 'statsMode', 'statsStartDate', 'statsEndDate',
  'statsMonthField', 'statsStartField', 'statsEndField', 'adjustmentsPanel',
  'adjustmentForm', 'adjustmentMessage', 'adjustmentBody'
];
const elements = Object.fromEntries(ids.map((id) => [id, document.getElementById(id)]));

// 종류 뱃지 색: 봉사(기본) · 버킷 · 행사
const typeTone = (type) => ({ 버킷: 'bucket', 행사: 'event' })[typeLabel(type)] || '';
const roleLabel = (role) => role === 'REPORTER' ? '기자단' : '일반 부원';
const typeLabel = (type) => ({ VOLUNTEER: '봉사', BUCKET: '버킷', EVENT: '행사', 봉사: '봉사', 버킷: '버킷', 행사: '행사' })[type] || type || '활동';
// 활동 종류 필터: 전체 · 봉사 · 버킷 · 행사(행사는 몇 개 없어서 버킷과 한 버튼, 2026-11-26)
const typeGroup = (type) => (typeLabel(type) === '봉사' ? 'VOLUNTEER' : 'BUCKET_EVENT');
const matchesType = (filter, type) => filter === 'ALL' || typeGroup(type) === filter;
const filterLabel = (filter) => ({ VOLUNTEER: '봉사', BUCKET_EVENT: '버킷 · 행사' })[filter] || '';
const statusLabel = (status) => ({ CONFIRMED: '확정', WAITLISTED: '대기', CANCELLED: '취소', REPLACEMENT_NEEDED: '대타 필요', ACTIVITY_CANCELLED: '활동 취소' })[status] || status || '-';
const attendanceLabel = (status) => status === 'ABSENT' ? '불참' : '참여';
const recruitmentLabel = (status) => status === 'CLOSED' ? '모집 마감' : '모집 중';

const escapeHtml = (value) => String(value ?? '')
  .replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
  .replaceAll('"', '&quot;').replaceAll("'", '&#039;');

const formatDate = (value) => {
  if (!value) return '날짜 미정';
  return new Intl.DateTimeFormat('ko-KR', { month: 'long', day: 'numeric', weekday: 'short' })
    .format(new Date(`${value}T00:00:00+09:00`));
};

const formatDateTime = (value) => {
  if (!value) return '-';
  return new Intl.DateTimeFormat('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })
    .format(new Date(value));
};

const apiRequest = async (path, options = {}) => {
  const response = await fetch(`${config.apiBaseUrl}${path}`, {
    ...options,
    headers: { 'Content-Type': 'application/json; charset=utf-8', ...(options.headers || {}) }
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(data.message || `요청을 처리하지 못했습니다. (${response.status})`);
    error.status = response.status;
    error.data = data;
    throw error;
  }
  return data;
};

// ---------- 부원 로그인 ----------
const showMemberGate = (message = '') => {
  elements.memberView.classList.add('hidden');
  // 임원진 화면을 보고 있으면 그 화면을 그대로 둔다(돌아올 때 로그인 화면이 보임)
  document.body.classList.remove('member-in', 'member-app');
  if (elements.adminView.classList.contains('hidden')) {
    elements.memberGate.classList.remove('hidden');
    document.body.classList.add('gate-open'); // 로그인 화면에서는 위쪽 머리말(앱 설치 · 임원진 로그인)을 숨긴다
  }
  elements.memberPhoneMessage.textContent = message;
};

const showMemberView = () => {
  const session = readMemberSession();
  elements.memberWho.textContent = session ? `${session.name}님` : '';
  $('greetTitle').textContent = session ? `${session.name}님, 안녕하세요` : '안녕하세요';
  document.body.classList.add('member-in', 'member-app');
  elements.memberGate.classList.add('hidden');
  document.body.classList.remove('gate-open');
  elements.memberView.classList.remove('hidden');
  elements.memberTreeChip.classList.add('hidden');
  const installProxy = document.querySelector('[data-proxy="installAppButton"]');
  if (installProxy) installProxy.hidden = document.getElementById('installAppButton')?.hidden ?? true;
  dash.forest = null;
  setView(location.hash.slice(1) || 'home', { push: false });
  loadActivities();
  setTimeout(() => maybePromptPush(), 0); // 알림 창 코드는 파일 아래쪽에 있어 한 박자 뒤에 부른다
};

const memberRequest = async (path, options = {}) => {
  const session = readMemberSession();
  if (!session) { showMemberGate('로그인이 끝났어요. 다시 로그인해 주세요.'); throw new Error('로그인이 필요해요.'); }
  try {
    return await apiRequest(path, { ...options, headers: { ...(options.headers || {}), Authorization: session.token } });
  } catch (error) {
    if (error.status === 401 || error.status === 403) {
      clearMemberToken();
      showMemberGate('로그인이 끝났어요. 전화번호로 다시 로그인해 주세요.');
      throw new Error('다시 로그인해 주세요.');
    }
    throw error;
  }
};

// ---------- 내 활동 ----------
const MY_STATE = {
  PARTICIPATED: ['참여', 'ok'], UPCOMING: ['참여 예정', 'soon'], ABSENT: ['불참', 'bad'],
  WAITLISTED: ['대기 중', 'wait'], MISSED: ['대기로 끝남', 'muted'], CANCELLED: ['취소', 'muted'], UNKNOWN: ['확인 중', 'muted']
};
const formatMyDate = (date, time) => {
  const [y, m, d] = String(date).split('-').map(Number);
  const day = ['일', '월', '화', '수', '목', '금', '토'][new Date(Date.UTC(y, m - 1, d)).getUTCDay()];
  return `${m}월 ${d}일 (${day}) ${String(time || '').slice(0, 5)}`;
};
// ---------- 내 새 키우기: 단계 · 그림은 bird.js (서버 hello-world/bird.mjs 와 같은 기준) ----------
// 배경 풍경(언덕 + 나무): 머리말 · 왼쪽 메뉴 아래 장식
const sceneSvg = (w = 320, h = 140) => {
  const t = (x, y, s, tone) => `<g transform="translate(${x} ${y}) scale(${s})"><rect x="-2.5" y="-4" width="5" height="22" rx="2" fill="#B9A58C"/><circle cx="0" cy="-14" r="13" fill="${tone}"/><circle cx="-8" cy="-6" r="9" fill="${tone}"/><circle cx="8" cy="-6" r="9" fill="${tone}"/></g>`;
  return `<svg viewBox="0 0 ${w} ${h}" preserveAspectRatio="xMaxYMax meet"><ellipse cx="${w * .62}" cy="${h + 30}" rx="${w * .55}" ry="80" fill="#E3EEDB"/><ellipse cx="${w * .2}" cy="${h + 40}" rx="${w * .45}" ry="70" fill="#EDF4E7"/>${t(w * .72, h - 36, 1.6, '#B8D6A6')}${t(w * .84, h - 30, 1.25, '#C9E0B9')}${t(w * .6, h - 26, 1.05, '#D3E6C5')}${t(w * .93, h - 22, .9, '#D9EACD')}<ellipse cx="${w * .3}" cy="${h * .28}" rx="18" ry="8" fill="#EEF2EC"/><ellipse cx="${w * .36}" cy="${h * .24}" rx="12" ry="7" fill="#EEF2EC"/></svg>`;
};

const renderTree = (count) => {
  const t = birdStageOf(count, dash.bird?.stage);
  const b = dash.bird ? { ...dash.bird, stage: t.stage } : null;
  elements.myTree.innerHTML = `
    <div class="my-tree-art">${birdArt(b)}</div>
    <div class="my-tree-text">
      <p class="eyebrow">MY BIRD · ${escapeHtml(t.name)}</p>
      <strong>${escapeHtml(birdName(b))}</strong>
      <span>${escapeHtml(t.line)}</span>
      <div class="my-tree-bar" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round(t.progress * 100)}"><i style="width:${Math.round(t.progress * 100)}%"></i></div>
      <small>${t.next ? `${t.remain}번 더 참여하면 ${escapeHtml(t.next.name)}` : '어른이 됐어요. 활동마다 깃털 상자를 받아요!'}</small>
    </div>`;
  elements.myTree.classList.remove('hidden');
  elements.memberTreeChip.textContent = `${b ? birdName(b) : '알 고르기'} · ${count}회`;
  elements.memberTreeChip.classList.remove('hidden');
};
// ---------- 부원 화면: 홈 · 활동 신청 · 나의 활동 · 나무숲 ----------
const dash = { bird: undefined, items: [], tab: 'APPLIED', byActivity: new Map(), count: 0, forest: null, forestTab: 'rank', homeType: 'ALL' };
const $ = (id) => document.getElementById(id);
const VIEWS = ['home', 'calendar', 'apply', 'my', 'forest'];
const stageRange = (i) => { const cur = BIRD_STAGES[i]; const next = BIRD_STAGES[i + 1]; if (i === 0) return '알 고르면 바로'; if (!next) return `${cur.min}회~`; return next.min - 1 === cur.min ? `${cur.min}회` : `${cur.min}~${next.min - 1}회`; };

// 메뉴 열고 닫기(폰)
const setMenu = (open) => {
  $('appSide')?.classList.toggle('open', open);
  $('appScrim').hidden = !open;
  $('appMenuButton')?.setAttribute('aria-expanded', String(open));
};
// 폰: 이름을 누르면 나오는 메뉴(알림 설정 · 앱 설치 · 임원진 로그인 · 로그아웃)
const setUserMenu = (open) => {
  const menu = $('userMenu');
  if (!menu) return;
  if (open) menu.querySelectorAll('[data-mirror]').forEach((b) => { b.hidden = document.getElementById(b.dataset.mirror)?.hidden ?? true; });
  menu.hidden = !open;
  $('userMenuButton')?.setAttribute('aria-expanded', String(open));
};
const setView = (view, { push = true } = {}) => {
  if (!VIEWS.includes(view)) view = 'home';
  document.querySelectorAll('[data-panel]').forEach((el) => el.classList.toggle('hidden', el.dataset.panel !== view));
  document.querySelectorAll('#appNav [data-view], #mTabbar [data-view]').forEach((b) => {
    const on = b.dataset.view === view;
    b.classList.toggle('active', on);
    if (on) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
  });
  setMenu(false);
  setUserMenu(false);
  if (push && location.hash !== `#${view}`) history.pushState(null, '', view === 'home' ? location.pathname : `#${view}`);
  if (view === 'forest') loadForest();
  if (view === 'calendar') renderCalendar();
  window.scrollTo({ top: 0 });
};
window.addEventListener('popstate', () => { if (!elements.memberView.classList.contains('hidden')) setView(location.hash.slice(1) || 'home', { push: false }); });

// 내 새 요약 카드(홈 · 폰 홈 · 나의 활동 공통): 둥근 무대 위 새 + 이름 · 단계 · 4단계 진행 줄 · 남은 횟수 · 상자
const treeSummaryHtml = (count, { big = false, grow = false } = {}) => {
  const t = birdStageOf(count, dash.bird?.stage);
  const b = dash.bird ? { ...dash.bird, stage: t.stage } : null;
  if (!b) {
    return `<div class="bs ${big ? 'bs-big' : ''} bs-empty"><div class="bs-stage" data-bird-slot>${birdArt(null)}</div><div class="bs-text"><p class="bs-eyebrow">MY BIRD</p><p class="bs-name"><b>알을 골라 주세요</b></p><p class="bs-next">나와 함께 자랄 알이 기다리고 있어요</p>${big ? '<button class="cta-button bird-cta" type="button" data-egg-open>알 고르기</button>' : ''}</div></div>`;
  }
  const f = Math.min(1, (t.index + t.progress) / (BIRD_STAGES.length - 1));
  const boxes = b.boxes || 0;
  const kind = b.species && t.stage >= 2 ? speciesName(b) : '수수께끼 알';
  return `<div class="bs ${big ? 'bs-big' : ''}">
    <div class="bs-stage" data-bird-slot>${birdArt(b)}</div>
    <div class="bs-text">
      <p class="bs-eyebrow">${kind === birdName(b) ? 'MY BIRD' : escapeHtml(kind)} · 활동 ${count}회</p>
      <p class="bs-name"><b>${escapeHtml(birdName(b))}</b><span class="bs-pill">${escapeHtml(t.name)}</span></p>
      <ol class="bs-steps${grow ? ' grow' : ''}" style="--f:${f.toFixed(3)}" aria-label="성장 단계 ${t.index + 1}/${BIRD_STAGES.length}"><span class="bs-fill" aria-hidden="true"></span>${BIRD_STAGES.map((st) => `<li class="${st.stage <= t.stage ? 'done' : ''}${st.stage === t.stage ? ' cur' : ''}">${escapeHtml(st.name)}</li>`).join('')}</ol>
      <div class="bs-foot">
        <p class="bs-next">${t.next ? `${escapeHtml(t.next.name)}까지 <b>${t.remain}회</b> 남았어요` : '다 자랐어요! 이제 마음껏 꾸며 봐요'}</p>
        ${boxes && !big ? `<span class="bs-box"><img src="/bird/box.png" alt="" width="128" height="128" draggable="false"><span>깃털 상자 <b>${boxes}</b>개</span></span>` : ''}
      </div>
    </div>
  </div>`;
};
const renderTrees = (count, { grow = false } = {}) => {
  const name = readMemberSession()?.name || '';
  $('homeTree').innerHTML = treeSummaryHtml(count, { grow });
  $('homeTreeM').innerHTML = treeSummaryHtml(count, { grow });
  const b = dash.bird;
  // 나의 활동 카드: 글은 줄이고 버튼 두 개만(상자 수는 버튼 안 숫자로)
  const actions = b ? `<div class="bird-actions">
      <button class="cta-button bird-box-button" type="button" data-box-open ${b.boxes ? '' : 'disabled'}><img src="/bird/box.png" alt="" width="128" height="128" draggable="false">${b.boxes ? `상자 열기<span class="btn-count">${b.boxes}</span>` : '상자 없음'}</button>
      <button class="cta-button ghost" type="button" data-deco-open>꾸미기</button>
    </div>` : '';
  $('dashTree').innerHTML = `<h2 class="tree-card-title sr-only">${escapeHtml(name)}님의 새</h2>${treeSummaryHtml(count, { big: true, grow })}${actions}<button class="my-extras-button m-only" type="button" data-my-extras aria-expanded="${dash.extrasOpen ? 'true' : 'false'}">${dash.extrasOpen ? '접기' : '성장 단계 보기'}</button>`;
};
// 성장 단계 안내: 부화했으면 내 새로, 아직이면 '?'(무슨 새인지 비밀)
const renderStageGuides = () => {
  const b = dash.bird;
  const html = BIRD_STAGES.map((st, i) => {
    const art = !b ? birdArt(null) : st.stage < 2 || b.species ? birdArt({ ...b, stage: st.stage }, { equip: {} }) : '<span class="bird bird-none"><span>?</span></span>';
    return `<li><span class="sg-art">${art}</span><b>${escapeHtml(st.name)}</b><small>${stageRange(i)}</small></li>`;
  }).join('') + `<li><span class="sg-art">${boxArt()}</span><b>꾸미기</b><small>상자 열어 꾸미기</small></li>`;
  document.querySelectorAll('[data-stage-guide]').forEach((el) => { el.innerHTML = html; });
};

const MY_CHIP = { UPCOMING: ['신청 완료', 'ok'], WAITLISTED: ['대기', 'wait'], PARTICIPATED: ['참여', 'done'] };
const shortDate = (date) => {
  const [y, m, d] = String(date).split('-').map(Number);
  const day = ['일', '월', '화', '수', '목', '금', '토'][new Date(Date.UTC(y, m - 1, d)).getUTCDay()];
  return `${m}.${d} (${day})`;
};
const renderDashMy = () => {
  const list$ = $('dashMyList');
  const applied = dash.items.filter((i) => i.state === 'UPCOMING' || i.state === 'WAITLISTED').sort((a, b) => `${a.activityDate}${a.startTime}`.localeCompare(`${b.activityDate}${b.startTime}`));
  const done = dash.items.filter((i) => i.state === 'PARTICIPATED');
  const counts = { APPLIED: applied.length, DONE: done.length };
  $('dashMyTabs')?.querySelectorAll('[data-my-tab]').forEach((b) => {
    const on = b.dataset.myTab === dash.tab; b.classList.toggle('active', on); b.setAttribute('aria-selected', String(on));
    let n = b.querySelector('.tab-count');
    if (!n) { n = document.createElement('span'); n.className = 'tab-count m-only'; b.append(n); }
    n.textContent = ` ${counts[b.dataset.myTab] ?? 0}`;
  });
  const list = dash.tab === 'APPLIED' ? applied : done;
  if (!list.length) {
    list$.innerHTML = `<li class="view-empty">${dash.tab === 'APPLIED' ? '아직 신청한 활동이 없어요.' : '참여를 마친 활동이 여기에 쌓여요. 첫 참여를 기다리고 있어요.'}</li>${dash.tab === 'APPLIED' ? '<li class="my-cta"><button class="cta-button" type="button" data-go="apply">다가오는 활동 신청하러 가기</button></li>' : ''}`;
    return;
  }
  list$.innerHTML = list.map((i) => {
    const [label0, tone] = MY_CHIP[i.state] || ['확인 중', ''];
    const label = i.state === 'WAITLISTED' && i.waitlistNo ? `대기 ${i.waitlistNo}번` : label0;
    return `<li><span class="mm-name">${escapeHtml(i.name)}</span><span class="mm-date">${escapeHtml(shortDate(i.activityDate))}</span><span class="mm-chip ${tone}">${label}</span></li>`;
  }).join('') + (dash.tab === 'APPLIED' && list.length < 3 ? '<li class="my-cta"><button class="cta-button ghost" type="button" data-go="apply">다른 활동 둘러보기</button></li>' : '');
};
// 내 활동 데이터(나무 · 내 활동 목록 · 신청 버튼 상태에 같이 씀). 실패해도 신청 목록은 보이게 조용히 넘어감
const loadMyDashboard = async () => {
  try {
    const data = await memberRequest('/me/activities');
    dash.items = data.items || [];
    dash.byActivity = new Map(dash.items.map((i) => [i.activityId, i]));
    dash.count = data.summary?.participated || 0;
    dash.bird = data.bird || null;
    dash.id1365 = data.id1365 || null;
    renderTrees(dash.count);
    renderTree(dash.count);
    renderStageGuides();
    renderDashMy();
    afterBirdLoaded();
  } catch {
    $('homeTree').innerHTML = '<p class="view-empty">내 새를 불러오지 못했어요.</p>';
    $('homeTreeM').innerHTML = $('homeTree').innerHTML;
    $('dashMyList').innerHTML = '<li class="view-empty">내 활동을 불러오지 못했어요.</li>';
  }
};

// 나무숲: 랭킹(상위 3 시상대 + 나머지 표) · 전체 나무숲 · 성장 단계
const crownSvg = '<svg class="crown" viewBox="0 0 40 24" aria-hidden="true"><path d="M4 20 2 5l10 8 8-11 8 11 10-8-2 15z" fill="#F2C14E"/><rect x="4" y="19" width="32" height="4" rx="1.5" fill="#E2AC2F"/></svg>';
const renderForest = () => {
  const rows = dash.forest || [];
  const status = $('forestStatus');
  $('forestTabs').querySelectorAll('[data-forest-tab]').forEach((b) => { const on = b.dataset.forestTab === dash.forestTab; b.classList.toggle('active', on); b.setAttribute('aria-selected', String(on)); });
  document.querySelectorAll('[data-forest-panel]').forEach((el) => el.classList.toggle('hidden', el.dataset.forestPanel !== dash.forestTab));
  if (dash.forestTab === 'stages') { status.classList.add('hidden'); return; }
  if (!rows.length) { status.textContent = '아직 명단에 부원이 없어요.'; status.classList.remove('hidden'); return; }
  status.classList.add('hidden');
  const meTag = (r) => (r.me ? '<span class="me-tag">나</span>' : '');
  // 내 순위 카드: 폰에서 내 줄이 아래에 묻히지 않게 위에 고정
  const me = rows.find((r) => r.me);
  const myRank = $('forestMyRank');
  myRank.classList.toggle('hidden', !me);
  if (me) {
    const higher = rows.filter((r) => r.count > me.count).map((r) => r.count);
    const gap = higher.length ? Math.min(...higher) - me.count : 0;
    myRank.innerHTML = `<span class="mr-rank"><small>내 순위</small><b>${me.rank}위</b></span><span class="mr-text"><span>${me.rank === 1 ? '지금 1위예요! 👑' : `다음 순위까지 <b>${gap}회</b>`}</span><small>참여 ${me.count}회</small></span>`;
  }
  const top = rows.slice(0, 3);
  const order = [top[1], top[0], top[2]].filter(Boolean);
  $('forestPodium').innerHTML = order.map((r) => {
    const place = r === top[0] ? 1 : r === top[1] ? 2 : 3;
    return `<div class="pod pod-${place} ${r.me ? 'is-me' : ''}">
      <div class="pod-tree">${place === 1 ? crownSvg : ''}${birdArt(r.bird || null)}<span class="pod-rank">${r.rank}</span></div>
      <div class="pod-base"><b>${escapeHtml(r.name)}${meTag(r)}</b><span>${r.count}회</span></div>
    </div>`;
  }).join('');
  const rest = rows.slice(3);
  $('forestTable').innerHTML = rest.length ? rest.map((r) => {
    return `<tr class="${r.me ? 'is-me' : ''}"><td class="rk">${r.rank}</td><td class="rn">${escapeHtml(r.name)}${meTag(r)}</td><td class="rs"><span class="rt-stage"><span class="rt-art">${birdArt(r.bird || null)}</span><span class="rt-name">${escapeHtml(r.bird ? birdName(r.bird) : '알 고르기 전')}</span></span></td><td class="rc">${r.count}회</td></tr>`;
  }).join('') : '<tr><td colspan="4" class="view-empty">4위부터는 아직 없어요.</td></tr>';
  $('forestGrid').innerHTML = [...rows].sort((a, b) => a.name.localeCompare(b.name, 'ko-KR')).map((r) => {
    const t = birdStageOf(r.count, r.bird?.stage);
    return `<li class="${r.me ? 'is-me' : ''}"><span class="fg-art">${birdArt(r.bird || null)}</span><b>${escapeHtml(r.name)}${meTag(r)}</b><small>${escapeHtml(r.bird ? t.name : '알 고르기 전')} · ${r.count}회</small></li>`;
  }).join('');
};
const loadForest = async () => {
  renderForest();
  try {
    const data = await memberRequest('/forest');
    dash.forest = data.members || [];
  } catch (error) {
    if (!dash.forest) { $('forestStatus').textContent = error.message; $('forestStatus').classList.remove('hidden'); return; }
  }
  renderForest();
};

// ---------- 내 새: 알 고르기 · 카드로 쏙 · 부화 알림 · 깃털 상자 열기 · 꾸미기 ----------
// 창 세 개를 처음 한 번 만들어 붙인다(index.html 을 무겁게 하지 않으려고)
document.body.insertAdjacentHTML('beforeend', `
  <dialog id="eggDialog" class="bird-dialog egg-dialog" aria-labelledby="eggTitle"><div class="bird-sheet">
    <h2 id="eggTitle">나와 함께 자랄 알을 골라 주세요</h2>
    <p class="bird-sub" id="eggSub">무슨 새가 나올지는 깨어날 때까지 비밀이에요. 한 번 고르면 바꿀 수 없어요.</p>
    <div class="egg-grid" id="eggGrid" role="radiogroup" aria-label="알 고르기"></div>
    <p class="form-message" id="eggMsg" role="alert"></p>
    <div class="bird-btns"><button class="cta-button ghost" type="button" id="eggReset" hidden>다시 고를게요</button><button class="cta-button" type="button" id="eggConfirm" disabled>알을 골라 주세요</button></div>
  </div></dialog>
  <dialog id="boxDialog" class="bird-dialog box-dialog" aria-labelledby="boxTitle"><div class="bird-sheet" id="boxSheet"></div></dialog>
  <dialog id="decoDialog" class="bird-dialog deco-dialog" aria-labelledby="decoTitle"><div class="bird-sheet" id="decoSheet"></div></dialog>`);

const birdKey = () => `hihighBirdSeen:${readMemberSession()?.name || ''}`;
const readSeen = () => { try { return JSON.parse(localStorage.getItem(birdKey()) || '{}'); } catch { return {}; } };
const writeSeen = (v) => { try { localStorage.setItem(birdKey(), JSON.stringify(v)); } catch { /* 이 기기 기억만 못 할 뿐 */ } };
const reduceMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
const shownSlot = () => [...document.querySelectorAll('[data-panel]:not(.hidden) [data-bird-slot]')].find((el) => el.offsetParent !== null);

// 데이터를 받은 뒤: 알을 안 골랐으면 알 고르기, 단계가 올랐으면 부화 · 성장 알림
const afterBirdLoaded = () => {
  if (dash.bird === null) { openEggPicker(); return; }
  if (!dash.bird) return;
  const seen = readSeen();
  const stage = birdStageOf(dash.count, dash.bird?.stage).stage;
  if (seen.stage && stage > seen.stage) {
    const b = { ...dash.bird, stage };
    if (seen.stage < 2 && stage >= 2) openCelebrate(`${speciesName(b)}가 태어났어요!`, `${birdName(b)} · 활동 ${dash.count}번 달성`, b);
    else showToast(`${birdName(b)}가 ${birdStageOf(dash.count, dash.bird?.stage).name}이 됐어요!`);
  }
  if (seen.boxes !== undefined && dash.bird.boxes > seen.boxes) setTimeout(() => showToast(`깃털 상자가 도착했어요! 지금 ${dash.bird.boxes}개`), 900);
  writeSeen({ stage, boxes: dash.bird.boxes });
};

// 1) 알 고르기
const eggState = { pick: null, busy: false };
const renderEggs = () => {
  $('eggGrid').innerHTML = Array.from({ length: EGG_COUNT }, (_, i) => `<button type="button" class="egg-pick${eggState.pick === i ? ' on' : ''}${eggState.pick !== null && eggState.pick !== i ? ' dim' : ''}" role="radio" aria-checked="${eggState.pick === i}" aria-label="${i + 1}번 알" data-egg="${i}" style="--d:${(i % 4) * 0.18}s">${eggArt(i)}</button>`).join('');
  $('eggConfirm').disabled = eggState.pick === null || eggState.busy;
  $('eggConfirm').textContent = eggState.busy ? '알을 옮기는 중' : eggState.pick === null ? '알을 골라 주세요' : '이 알로 할게요';
  $('eggReset').hidden = eggState.pick === null;
  $('eggTitle').textContent = eggState.pick === null ? '나와 함께 자랄 알을 골라 주세요' : '이 알로 할까요?';
};
const openEggPicker = () => {
  const d = $('eggDialog');
  if (d.open) return;
  eggState.pick = null; eggState.busy = false; $('eggMsg').textContent = '';
  preloadBird(Array.from({ length: EGG_COUNT }, (_, i) => `crack-${i}`));
  renderEggs();
  d.showModal();
  $('eggTitle').setAttribute('tabindex', '-1'); $('eggTitle').focus(); // 첫 알에 초점 테두리가 먼저 보이지 않게
};
$('eggGrid').addEventListener('click', (e) => { const b = e.target.closest('[data-egg]'); if (!b || eggState.busy) return; eggState.pick = Number(b.dataset.egg); renderEggs(); });
$('eggReset').addEventListener('click', () => { eggState.pick = null; renderEggs(); });
$('eggDialog').addEventListener('cancel', (e) => { if (eggState.busy) e.preventDefault(); });
$('eggConfirm').addEventListener('click', async () => {
  if (eggState.pick === null || eggState.busy) return;
  eggState.busy = true; renderEggs();
  const from = $('eggGrid').querySelector(`[data-egg="${eggState.pick}"] .bird`)?.getBoundingClientRect();
  try {
    const data = await memberRequest('/me/bird/egg', { method: 'POST', body: JSON.stringify({ egg: eggState.pick }) });
    dash.bird = data.bird;
    $('eggDialog').close();
    await flyEggToCard(eggState.pick, from);
    writeSeen({ stage: birdStageOf(dash.count, dash.bird?.stage).stage, boxes: dash.bird.boxes });
    showToast('알이 내 카드에 쏙 들어갔어요! 가입 선물로 깃털 상자 1개를 받았어요.');
  } catch (error) {
    $('eggMsg').textContent = error.message || '알을 고르지 못했어요. 잠시 후 다시 시도해 주세요.';
    if (/이미 알을/.test(error.message || '')) { $('eggDialog').close(); loadMyDashboard(); }
  } finally { eggState.busy = false; if ($('eggDialog').open) renderEggs(); }
});
// 2) 고른 알이 데굴데굴 굴러 카드 자리로 → 게이지가 차오른다
const flyEggToCard = async (egg, from) => {
  renderStageGuides();
  renderTree(dash.count);
  if (location.hash.slice(1) !== 'my' && !document.querySelector('[data-panel="home"]:not(.hidden)')) setView('home');
  renderTrees(dash.count);
  const slot = shownSlot();
  if (!slot || !from || reduceMotion()) { renderTrees(dash.count, { grow: true }); return; }
  slot.style.visibility = 'hidden';
  slot.scrollIntoView({ block: 'center', behavior: 'instant' });
  const to = slot.getBoundingClientRect();
  const ball = document.createElement('div');
  ball.className = 'egg-fly';
  ball.innerHTML = eggArt(egg);
  Object.assign(ball.style, { left: `${from.left}px`, top: `${from.top}px`, width: `${from.width}px`, height: `${from.height}px` });
  document.body.append(ball);
  const dx = to.left + to.width / 2 - (from.left + from.width / 2);
  const dy = to.top + to.height / 2 - (from.top + from.height / 2);
  const k = to.width / from.width;
  const anim = ball.animate([
    { transform: 'translate(0,0) rotate(0) scale(1)' },
    { transform: `translate(${dx * 0.45}px, ${dy * 0.45 - 120}px) rotate(-200deg) scale(${(1 + k) / 2})`, offset: 0.55 },
    { transform: `translate(${dx}px, ${dy}px) rotate(-360deg) scale(${k})` }
  ], { duration: 900, easing: 'cubic-bezier(.45,.05,.4,1)' });
  await anim.finished.catch(() => {});
  ball.remove();
  renderTrees(dash.count, { grow: true });
  const s = shownSlot();
  if (s) { s.classList.add('pop'); setTimeout(() => s.classList.remove('pop'), 700); }
};

// 부화 · 큰 소식 창(상자 창을 같이 쓴다)
const openCelebrate = (title, sub, bird) => {
  $('boxSheet').innerHTML = `<div class="celebrate"><div class="big-bird hatch">${birdArt(bird)}</div><h2 id="boxTitle">${escapeHtml(title)}</h2><p class="bird-sub">${escapeHtml(sub)}</p><div class="bird-btns"><button class="cta-button" type="button" data-bird-close>좋아요</button></div></div>`;
  if (!$('boxDialog').open) $('boxDialog').showModal();
};

// 3) 깃털 상자 열기: 톡톡 세 번 → 틈새 빛(등급 색) → 아이템 공개 · 입혀 보기
const boxState = { taps: 0, result: null, pending: null, error: '' };
const TIER_CLASS = ['t-common', 't-rare', 't-legend'];
const renderBoxTap = () => {
  $('boxSheet').innerHTML = `<div class="box-stage"><div class="box-shake" style="--k:${boxState.taps}" data-box-tap role="button" tabindex="0" aria-label="상자 두드리기">${boxArt()}</div>
    <h2 id="boxTitle">톡톡 두드려 보세요</h2><div class="tap-dots">${[0, 1, 2].map((i) => `<i class="${i < boxState.taps ? 'on' : ''}"></i>`).join('')}</div>
    <p class="form-message" role="alert">${escapeHtml(boxState.error)}</p></div>`;
};
const openBoxDialog = () => {
  if (!dash.bird?.boxes) { showToast('열 수 있는 상자가 없어요. 활동에 참여하면 상자를 받아요.'); return; }
  boxState.taps = 0; boxState.result = null; boxState.error = '';
  preloadBird(['box-open']);
  // 첫 두드림과 함께 서버에 뽑기를 맡긴다(결과는 서버가 정한다)
  boxState.pending = null;
  renderBoxTap();
  if (!$('boxDialog').open) $('boxDialog').showModal();
};
const tapBox = async () => {
  if (boxState.taps >= 3) return;
  if (!boxState.pending) {
    boxState.pending = memberRequest('/me/bird/open', { method: 'POST', body: '{}' }).then((data) => { boxState.result = data; dash.bird = data.bird; preloadBird([`item-${data.result.itemId}-${Math.max(2, data.bird.stage)}`]); return data; });
    boxState.pending.catch(() => {});
  }
  boxState.taps += 1;
  renderBoxTap();
  if (boxState.taps < 3) return;
  try { await boxState.pending; } catch (error) { boxState.taps = 0; boxState.pending = null; boxState.error = error.message || '상자를 열지 못했어요.'; renderBoxTap(); return; }
  const { result } = boxState.result;
  $('boxSheet').innerHTML = `<div class="box-stage"><div class="box-light ${TIER_CLASS[result.tier]}"></div><div class="box-open">${boxArt(true)}</div><h2 id="boxTitle">${['하얀 빛이 새어 나와요', '파란 빛 · 희귀!', '금빛이에요 · 전설!'][result.tier]}</h2></div>`;
  await new Promise((r) => setTimeout(r, reduceMotion() ? 200 : 1100));
  renderBoxReveal();
};
const renderBoxReveal = () => {
  const { result, bird } = boxState.result;
  const item = ITEM[result.itemId];
  const hatched = bird.stage >= 2;
  const art = hatched ? birdArt(bird, { preview: item.id }) : itemArt(item.id);
  $('boxSheet').innerHTML = `<div class="reveal ${TIER_CLASS[result.tier]}">
    <span class="tier-badge ${TIER_CLASS[result.tier]}">${TIERS[result.tier]} · ${SLOTS.find(([k]) => k === item.slot)[1]}</span>
    <div class="big-bird pop-in">${art}</div>
    <h2 id="boxTitle">${escapeHtml(item.name)}를 얻었어요!</h2>
    <p class="bird-sub">${hatched ? `${escapeHtml(birdName(bird))}에게 바로 입혀 봤어요.` : '알이 깨어나면 입힐 수 있어요.'}</p>
    ${bird.boxes ? `<p class="box-left">남은 깃털 상자 ${bird.boxes}개</p>` : ''}
    <div class="bird-btns">
      ${bird.boxes ? '<button class="cta-button ghost" type="button" data-box-next>다음 상자 열기</button>' : '<button class="cta-button ghost" type="button" data-bird-close>나중에</button>'}
      ${hatched ? `<button class="cta-button" type="button" data-wear="${item.id}">바로 입기</button>` : `<button class="cta-button" type="button" data-bird-close>좋아요</button>`}
    </div></div>`;
  renderTrees(dash.count); renderTree(dash.count);
  writeSeen({ ...readSeen(), boxes: bird.boxes });
};
const saveEquip = async (equip) => {
  const data = await memberRequest('/me/bird/equip', { method: 'POST', body: JSON.stringify({ equip }) });
  dash.bird = data.bird; dash.forest = null;
  renderTrees(dash.count); renderTree(dash.count);
};
$('boxDialog').addEventListener('click', async (e) => {
  if (e.target.closest('[data-box-tap]')) { tapBox(); return; }
  if (e.target.closest('[data-box-next]')) { openBoxDialog(); return; }
  if (e.target.closest('[data-bird-close]')) { $('boxDialog').close(); return; }
  const wear = e.target.closest('[data-wear]');
  if (wear) {
    wear.disabled = true;
    try { await saveEquip({ ...dash.bird.equip, [ITEM[wear.dataset.wear].slot]: wear.dataset.wear }); $('boxDialog').close(); showToast('입혔어요! 랭킹에서도 이 모습으로 보여요.'); } catch (error) { showToast(error.message); wear.disabled = false; }
  }
});
$('boxDialog').addEventListener('keydown', (e) => { if ((e.key === 'Enter' || e.key === ' ') && e.target.closest('[data-box-tap]')) { e.preventDefault(); tapBox(); } });

// 4) 꾸미기: 왼쪽(폰은 위) 큰 새, 오른쪽 [옷장 · 배경]. 옷장 안은 머리 · 얼굴 · 몸. 가진 아이템만 보여 준다(전체 개수는 비밀)
const WEAR_SLOTS = SLOTS.filter(([k]) => k !== 'bg');
const decoState = { cat: 'wear', slot: 'head', equip: {} };
const renderDeco = () => {
  const b = dash.bird;
  const hatched = b.stage >= 2;
  const owned = new Set(b.items || []);
  const slot = decoState.cat === 'bg' ? 'bg' : decoState.slot;
  const list = ITEMS.filter((i) => i.slot === slot && owned.has(i.id));
  const tab = (key, label, attr, on) => `<button type="button" role="tab" class="${on ? 'on' : ''}" aria-selected="${on}" ${attr}="${key}">${label}</button>`;
  const empty = slot === 'bg' ? '아직 배경이 없어요. 깃털 상자에서 나와요.' : `아직 ${SLOTS.find(([k]) => k === slot)[1]} 아이템이 없어요. 깃털 상자에서 나와요.`;
  $('decoSheet').innerHTML = `<button class="dialog-close" type="button" data-bird-close aria-label="닫기">×</button>
    <div class="deco-grid">
      <div class="deco-stage"><div class="big-bird">${hatched ? birdArt({ ...b, equip: decoState.equip }) : birdArt(b)}</div><b>${escapeHtml(birdName(b))}</b></div>
      <div class="deco-side">
        <h2 id="decoTitle">${escapeHtml(birdName(b))} 꾸미기</h2>
        ${hatched ? '' : '<p class="bird-sub">알이 깨어나면 입힐 수 있어요. 지금은 모은 아이템만 볼 수 있어요.</p>'}
        <div class="deco-tabs" role="tablist">${tab('wear', '옷장', 'data-deco-cat', decoState.cat === 'wear')}${tab('bg', '배경', 'data-deco-cat', decoState.cat === 'bg')}</div>
        ${decoState.cat === 'wear' ? `<div class="deco-sub" role="tablist">${WEAR_SLOTS.map(([k, n]) => tab(k, n, 'data-deco-slot', decoState.slot === k)).join('')}</div>` : ''}
        <div class="deco-items">${list.length ? list.map((i) => `<button type="button" class="deco-item ${decoState.equip[i.slot] === i.id ? 'on' : ''} ${TIER_CLASS[i.tier]}" data-deco-item="${i.id}" ${hatched ? '' : 'disabled'} aria-pressed="${decoState.equip[i.slot] === i.id}">${hatched ? birdArt({ ...b, equip: {} }, { preview: i.id }) : itemArt(i.id)}<span>${escapeHtml(i.name)}</span></button>`).join('') : `<p class="deco-empty">${empty}</p>`}</div>
        <div class="deco-box">${b.complete ? '<span>아이템을 모두 모았어요!</span>' : `<span>깃털 상자 <b>${b.boxes}</b>개</span>${b.boxes ? '<button class="mini-button" type="button" data-deco-box>상자 열기</button>' : ''}`}</div>
        <p class="deco-note">상자에서는 아직 없는 아이템만 나와요.</p>
        <div class="bird-btns"><button class="cta-button ghost" type="button" data-bird-close>닫기</button><button class="cta-button" type="button" data-deco-save ${hatched ? '' : 'disabled'}>저장하기</button></div>
      </div>
    </div>`;
};
const openDeco = () => {
  if (!dash.bird) { openEggPicker(); return; }
  decoState.equip = { ...(dash.bird.equip || {}) };
  renderDeco();
  if (!$('decoDialog').open) $('decoDialog').showModal();
};
$('decoDialog').addEventListener('click', async (e) => {
  const t = e.target;
  if (t.closest('[data-bird-close]')) { $('decoDialog').close(); return; }
  const cat = t.closest('[data-deco-cat]');
  if (cat) { decoState.cat = cat.dataset.decoCat; renderDeco(); return; }
  const slot = t.closest('[data-deco-slot]');
  if (slot) { decoState.slot = slot.dataset.decoSlot; renderDeco(); return; }
  const it = t.closest('[data-deco-item]');
  if (it) { const id = it.dataset.decoItem; const s = ITEM[id].slot; decoState.equip[s] = decoState.equip[s] === id ? null : id; renderDeco(); return; }
  if (t.closest('[data-deco-box]')) { $('decoDialog').close(); openBoxDialog(); return; }
  const save = t.closest('[data-deco-save]');
  if (save) {
    save.disabled = true;
    try { await saveEquip(Object.fromEntries(Object.entries(decoState.equip).filter(([, v]) => v))); $('decoDialog').close(); showToast('저장했어요! 랭킹에서도 이 모습으로 보여요.'); } catch (error) { showToast(error.message); save.disabled = false; }
  }
});
document.addEventListener('click', (e) => {
  if (e.target.closest?.('[data-egg-open]')) openEggPicker();
  if (e.target.closest?.('#dashTree [data-box-open]')) openBoxDialog();
  if (e.target.closest?.('#dashTree [data-deco-open]')) openDeco();
});

// 첫 화면 이름 옆 작은 표시(조용히 불러오고, 실패해도 아무것도 안 띄움)
const loadTreeChip = async () => {
  try { const data = await memberRequest('/me/activities'); if (dash.bird === undefined) dash.bird = data.bird || null; renderTree(data.summary?.participated || 0); } catch { /* 무시 */ }
};

// 많아져도 길게 늘어지지 않게: 다가오는 활동은 위에 따로, 지난 활동은 달별로 접어 둔다(최근 달만 펼침)
const myState = { items: [], filter: 'ALL' };
const MY_FILTERS = {
  ALL: () => true,
  DONE: (i) => i.state === 'PARTICIPATED',
  UPCOMING: (i) => i.state === 'UPCOMING' || i.state === 'WAITLISTED',
  OTHER: (i) => ['ABSENT', 'CANCELLED', 'MISSED'].includes(i.state)
};
const myItemHtml = (item) => {
  const [label, tone] = MY_STATE[item.state] || MY_STATE.UNKNOWN;
  return `<li class="my-item ${tone === 'muted' ? 'is-muted' : ''}">
    <div class="my-item-main"><strong>${escapeHtml(item.name)}</strong><span>${escapeHtml(formatMyDate(item.activityDate, item.startTime))} · ${escapeHtml(item.place || '')}</span></div>
    <div class="my-item-tags"><span class="my-type">${escapeHtml(typeLabel(item.type))}${item.role === 'REPORTER' ? ' · 기자단' : ''}</span><span class="my-state ${tone}">${label}</span>${item.role === 'REPORTER' && ['PARTICIPATED', 'UPCOMING'].includes(item.state) && mediaIsOpen(item) ? `<button class="mini-button" type="button" data-my-media="${escapeHtml(item.activityId)}">${publicActivityById(item.activityId)?.mediaCount > 0 ? '사진 더 올리기' : '사진 올리기'}</button>` : ''}</div>
  </li>`;
};
const renderMyActivities = () => {
  elements.myActivitiesFilters.querySelectorAll('[data-my-filter]').forEach((b) => b.classList.toggle('active', b.dataset.myFilter === myState.filter));
  const items = myState.items.filter(MY_FILTERS[myState.filter]);
  if (!items.length) { elements.myActivitiesList.innerHTML = '<p class="roster-empty">해당하는 활동이 없어요.</p>'; return; }
  const upcoming = items.filter((i) => i.state === 'UPCOMING' || i.state === 'WAITLISTED').reverse(); // 가까운 날 먼저
  const past = items.filter((i) => !(i.state === 'UPCOMING' || i.state === 'WAITLISTED'));
  const months = new Map();
  past.forEach((i) => { const k = i.activityDate.slice(0, 7); if (!months.has(k)) months.set(k, []); months.get(k).push(i); });
  let html = upcoming.length
    ? `<section class="my-group my-upcoming"><h3>다가오는 활동 <span>${upcoming.length}개</span></h3><ol class="my-list">${upcoming.map(myItemHtml).join('')}</ol></section>`
    : '';
  [...months.entries()].forEach(([month, list], index) => {
    const [y, m] = month.split('-').map(Number);
    const done = list.filter((i) => i.state === 'PARTICIPATED').length;
    html += `<details class="my-group my-month" ${index === 0 ? 'open' : ''}>
      <summary><b>${y}년 ${m}월</b><span>참여 ${done}회${list.length > done ? ` · 기타 ${list.length - done}` : ''}</span></summary>
      <ol class="my-list">${list.map(myItemHtml).join('')}</ol>
    </details>`;
  });
  elements.myActivitiesList.innerHTML = html;
};

const openMyActivities = async () => {
  elements.myTree.classList.add('hidden');
  elements.myActivitiesFilters.classList.add('hidden');
  elements.myActivitiesSummary.innerHTML = '';
  elements.myActivitiesList.innerHTML = '';
  elements.myActivitiesMessage.textContent = '활동 내역을 불러오는 중이에요.';
  elements.myActivitiesMessage.classList.remove('hidden');
  elements.myActivitiesDialog.showModal();
  try {
    const data = await memberRequest('/me/activities');
    const s = data.summary || {};
    elements.myActivitiesTitle.textContent = `${data.name}님의 활동`;
    renderTree(s.participated || 0);
    elements.myActivitiesSummary.innerHTML = `
      <article class="my-total"><span>지금까지 참여</span><strong>${s.participated || 0}<small>회</small></strong></article>
      <article><span>이번 달</span><strong>${s.thisMonth || 0}<small>회</small></strong></article>
      <article><span>봉사 · 버킷 · 행사</span><strong>${s.volunteer || 0}<small> · </small>${s.bucket || 0}<small> · </small>${s.event || 0}</strong></article>
      <article><span>참여 예정</span><strong>${s.upcoming || 0}<small>개</small></strong></article>`;
    const items = data.items || [];
    if (!items.length) {
      elements.myActivitiesMessage.textContent = '아직 신청한 활동이 없어요. 마음에 드는 활동을 신청해 보세요!';
      return;
    }
    myState.items = items;
    myState.filter = 'ALL';
    elements.myActivitiesMessage.classList.add('hidden');
    elements.myActivitiesFilters.classList.remove('hidden');
    renderMyActivities();
  } catch (error) {
    elements.myActivitiesMessage.textContent = error.message;
  }
};

// 010 뒤 8자리만. 숫자 아닌 건 지우고, 8자리가 차면 바로 로그인
const phoneDigits = () => elements.memberPhone.value.replace(/\D/g, '').slice(0, 8);
let phoneSubmitting = false;
const submitMemberPhone = async (event) => {
  event?.preventDefault();
  if (phoneSubmitting) return;
  const digits = phoneDigits();
  elements.memberPhoneMessage.textContent = '';
  if (digits.length !== 8) { elements.memberPhoneMessage.textContent = '010 뒤 8자리를 입력해 주세요.'; return; }
  phoneSubmitting = true;
  const button = elements.memberPhoneForm.querySelector('button[type="submit"]');
  button.disabled = true; button.textContent = '확인 중…';
  try {
    const data = await apiRequest('/member/login', { method: 'POST', body: JSON.stringify({ phone: `010${digits}` }) });
    saveMemberToken(data.token);
    setGateMood('success');
    await new Promise((r) => setTimeout(r, window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 520));
    elements.memberPhoneForm.reset();
    setGateMood(null);
    showMemberView();
    showToast(`${data.name}님, 반가워요!`);
  } catch (error) {
    elements.memberPhoneMessage.textContent = error.message;
    setGateMood('error');
    setTimeout(() => setGateMood(phoneDigits().length ? 'typing' : null), 700);
    elements.memberPhone.select();
  } finally { phoneSubmitting = false; button.disabled = false; button.textContent = '로그인'; }
};
// 로그인 화면 손 캐릭터: 마우스 · 손가락을 따라 살짝 기울고, 입력 중 · 틀림 · 성공에 반응한다
initGateScene(document.getElementById('gateScene'));
// 문의하기: 기존 안내(문의는 임원진에게)를 작게 펼쳐 보여 줌
document.getElementById('gateContactButton')?.addEventListener('click', (event) => {
  const note = document.getElementById('gateContactNote');
  const open = note.hidden;
  note.hidden = !open;
  event.currentTarget.setAttribute('aria-expanded', String(open));
});
const gateArt = document.getElementById('gateArt');
const setGateMood = (mood) => {
  if (!gateArt) return;
  gateArt.classList.remove('is-typing', 'is-error', 'is-success');
  if (mood) { void gateArt.offsetWidth; gateArt.classList.add(`is-${mood}`); }
};
// 왼쪽 그림: 새싹 → 가지 → 하이하이 손 로고 애니메이션(마우스 따라 기울기는 없앰)

const onPhoneInput = () => {
  const digits = phoneDigits();
  // 1234-5678 처럼 보이게(입력은 숫자만)
  const pretty = digits.length > 4 ? `${digits.slice(0, 4)}-${digits.slice(4)}` : digits;
  if (elements.memberPhone.value !== pretty) elements.memberPhone.value = pretty;
  if (digits.length === 8) submitMemberPhone();
};

const showAdminLogin = (message = '') => {
  elements.adminDashboard.classList.add('hidden');
  elements.adminLoginPanel.classList.remove('hidden');
  elements.adminLoginMessage.textContent = message;
};

const adminRequest = async (path, options = {}) => {
  const session = readAdminSession();
  if (!session) { showAdminLogin('로그인이 끝났어요. 다시 로그인해 주세요.'); throw new Error('로그인이 끝났어요. 다시 로그인해 주세요.'); }
  try {
    return await apiRequest(path, { ...options, headers: { ...(options.headers || {}), Authorization: session.token } });
  } catch (error) {
    if (error.status === 401 || error.status === 403) {
      clearAdminToken();
      showAdminLogin('비밀번호가 바뀌었거나 로그인이 끝났어요. 다시 로그인해 주세요.');
      throw new Error('다시 로그인해 주세요.');
    }
    throw error;
  }
};

const showToast = (message) => {
  elements.toast.textContent = message;
  elements.toast.classList.add('show');
  window.setTimeout(() => elements.toast.classList.remove('show'), 2600);
};

// ───── 회비 입금 안내(부원) ─────
// 회비가 있는 활동에 신청이 확정되면 '다음'으로 이 창을 연다. 계좌는 로그인한 부원만 받는다(GET /payment/account).
// 사이트는 돈을 옮기지 않는다: 계좌번호 복사 + (휴대폰이면) 토스 '보내기' 화면 열기까지만.
const won = (n) => `${Number(n || 0).toLocaleString('ko-KR')}원`;
let paymentCache; // undefined = 아직 안 읽음, null = 등록된 계좌 없음
const getPaymentAccount = async () => {
  if (paymentCache === undefined) paymentCache = (await memberRequest('/payment/account')).account || null;
  return paymentCache;
};
const copyText = async (text) => {
  try { await navigator.clipboard.writeText(text); return true; } catch { /* 아래 예비 방법 */ }
  const area = document.createElement('textarea');
  area.value = text; area.setAttribute('readonly', ''); area.style.position = 'fixed'; area.style.opacity = '0';
  document.body.appendChild(area); area.select();
  let ok = false;
  try { ok = document.execCommand('copy'); } catch { ok = false; }
  area.remove();
  return ok;
};
const isPhone = () => /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
const openPayment = async (activity) => {
  const fee = Number(activity?.fee || 0);
  const name = readMemberSession()?.name || '';
  $('payLead').innerHTML = `<b>${escapeHtml(activity?.name || '')}</b> 회비 <b>${escapeHtml(won(fee))}</b>을 아래 계좌로 입금해 주세요.`;
  $('payBody').innerHTML = '<p class="pay-loading">계좌를 불러오는 중이에요…</p>';
  $('payCopied').textContent = '';
  $('payTossLink').classList.add('hidden');
  $('payDialog').showModal();
  let account;
  try { account = await getPaymentAccount(); }
  catch (error) { $('payBody').innerHTML = `<p class="pay-empty">${escapeHtml(error.message)}</p>`; return; }
  if (!account) {
    $('payBody').innerHTML = '<p class="pay-empty">아직 회비 계좌가 등록되지 않았어요. 임원진 안내를 기다려 주세요.</p>';
    return;
  }
  const digits = account.accountNo.replace(/\D/g, '');
  $('payBody').innerHTML = `
    <button type="button" class="pay-account" id="payAccountButton" aria-label="${escapeHtml(account.bank)} ${escapeHtml(account.accountNo)} 계좌번호 복사">
      <span class="pay-bank">${escapeHtml(account.bank)}</span>
      <strong>${escapeHtml(account.accountNo)}</strong>
      <span class="pay-holder">예금주 ${escapeHtml(account.holder)}</span>
      <span class="pay-copy">눌러서 계좌번호 복사</span>
    </button>
    <dl class="pay-rows">
      <div><dt>보낼 금액</dt><dd><button type="button" class="pay-amount" id="payAmountButton">${escapeHtml(won(fee))}</button></dd></div>
      ${name ? `<div><dt>입금자명</dt><dd>${escapeHtml(name)} <small>(본인 이름으로)</small></dd></div>` : ''}
    </dl>`;
  $('payAccountButton').addEventListener('click', async () => {
    $('payCopied').textContent = (await copyText(digits)) ? '계좌번호를 복사했어요. 은행 앱에 붙여 넣으세요.' : `복사하지 못했어요. ${account.accountNo}를 직접 적어 주세요.`;
  });
  $('payAmountButton').addEventListener('click', async () => {
    $('payCopied').textContent = (await copyText(String(fee))) ? '금액을 복사했어요.' : '';
  });
  if (isPhone()) {
    // 토스 '보내기' 화면을 받는 사람 · 금액이 채워진 채로 연다(토스가 없으면 아무 일도 없음 → 복사해서 다른 은행 앱으로)
    const toss = $('payTossLink');
    toss.href = `supertoss://send?amount=${fee}&bank=${encodeURIComponent(account.bank)}&accountNo=${digits}`;
    toss.classList.remove('hidden');
  }
};

const showResult = ({ title, message, status, icon = '✓', urgent = false, next = null }) => {
  // next: { label, run } — 확인 대신 '다음' 버튼(예: 회비 입금 안내로 넘어가기)
  const nextButton = $('resultNextButton');
  nextButton.classList.toggle('hidden', !next);
  $('resultOkButton').classList.toggle('hidden', Boolean(next));
  nextButton.textContent = next?.label || '다음';
  nextButton.onclick = next ? () => { elements.resultDialog.close(); next.run(); } : null;
  elements.resultIcon.textContent = icon;
  elements.resultIcon.classList.toggle('urgent', urgent);
  elements.resultTitle.textContent = title;
  elements.resultMessage.textContent = message;
  elements.resultDetails.innerHTML = status
    ? `<span>처리 상태</span><strong>${escapeHtml(statusLabel(status))}</strong>` : '';
  elements.resultDialog.showModal();
};

// 인원 수 비공개(hideCount) 활동은 서버가 정원 · 신청 수 대신 꽉 찼는지(memberFull · reporterFull)만 준다
const getRoleAvailability = (activity) => {
  const hidden = activity.hideCount === true;
  if (state.selectedRole === 'REPORTER') {
    const count = activity.reporterCount || 0;
    const capacity = activity.reporterCapacity || 0;
    const manuallyClosed = activity.reporterRecruitmentStatus === 'CLOSED';
    const available = !manuallyClosed && (hidden ? !activity.reporterFull : capacity > count);
    return { count, capacity, available, hidden, label: available ? '신청 가능' : '모집 마감', action: available ? '신청하기' : '모집 마감' };
  }

  const count = activity.confirmedCount || 0;
  const capacity = activity.memberCapacity || 0;
  const openAt = activity.memberOpenAt ? new Date(activity.memberOpenAt) : null;
  const started = openAt && Date.now() >= openAt.getTime();
  const manuallyClosed = activity.memberRecruitmentStatus === 'CLOSED';
  const available = Boolean(started) && !manuallyClosed;
  return {
    count, capacity, available, openAt, hidden,
    label: manuallyClosed ? '모집 마감' : !started ? '신청 시작 전' : (hidden ? activity.memberFull : count >= capacity) ? '대기 신청 가능' : '신청 가능',
    action: manuallyClosed ? '모집 마감' : !started ? '신청 시작 전' : (hidden ? activity.memberFull : count >= capacity) ? '대기 신청' : '신청하기'
  };
};

// 대표 사진이 아직 없어서(활동 데이터에 사진 칸 없음) 유형별 그림 타일로 대신한다
// 이 활동에 대한 내 신청(내 활동 데이터 기준). 신청 완료 · 대기면 버튼이 취소로 바뀐다
const myApplicationFor = (activityId) => {
  const mine = dash.byActivity.get(activityId);
  return mine && (mine.state === 'UPCOMING' || mine.state === 'WAITLISTED') ? mine : null;
};
const todayKst = () => new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10);
// ---------- 사진 올리기(FN-S12 · S13 · S14) — 창과 올리기는 media.js ----------
const applyMediaChange = (activityId, m) => {
  const pub = state.activities.find((a) => a.activityId === activityId);
  const adm = state.adminActivities.find((a) => a.activityId === activityId);
  [pub, adm].forEach((a) => {
    if (!a) return;
    if (m.mediaCount !== undefined) a.mediaCount = m.mediaCount;
    if (a.mediaCount > 0 && !a.mediaFirstAt) a.mediaFirstAt = new Date().toISOString(); // 서버도 같은 때를 적는다 — 새로 고치기 전에도 30일 남기기가 맞게
    if (m.mediaWaived !== undefined) a.mediaWaived = m.mediaWaived;
  });
  if (adm && m.photos !== undefined) { adm.mediaPhotoCount = m.photos; adm.mediaVideoCount = m.videos; }
  if (adm && m.driveFolderId !== undefined) adm.driveFolderId = m.driveFolderId;
  renderActivities();
  if (adm) renderAdminActivities();
};
const media = createMedia({
  memberRequest: (path, options) => memberRequest(path, options),
  adminRequest: (path, options) => adminRequest(path, options),
  formatDate: (date) => formatDate(date),
  onChanged: applyMediaChange
});
// 활동 시작 시각이 되면 목록을 다시 그린다([사진 올리기]가 생기고 [신청 취소]가 사라진다)
let mediaOpenTimer = 0;
const scheduleMediaOpen = () => {
  window.clearTimeout(mediaOpenTimer);
  const now = Date.now();
  // 다음으로 화면이 바뀌는 때: 활동 당일 00시(기자단 [신청] → 회색 [사진 올리기]) 또는 시작 시각(눌리게)
  const dayStart = (a) => Date.parse(`${a.activityDate}T00:00:00+09:00`);
  const next = Math.min(...state.activities.flatMap((a) => [dayStart(a), mediaOpensAt(a)]).filter((t) => t > now));
  if (Number.isFinite(next) && next - now < 24 * 3600 * 1000) mediaOpenTimer = window.setTimeout(() => renderActivities(), next - now + 500);
};
// 오늘(한국 시간)부터 활동 날짜까지 며칠 남았는지
const daysUntil = (date) => {
  const [y, m, d] = String(date || '').split('-').map(Number);
  const [ty, tm, td] = todayKst().split('-').map(Number);
  if (!y || !m || !d) return -1;
  return Math.round((Date.UTC(y, m - 1, d) - Date.UTC(ty, tm - 1, td)) / 86400000);
};
// 캘린더: 소개 사이트 /schedule 과 같은 달력(이달의 활동 목록은 뺐다). 활동을 누르면 [활동 신청]의 그 카드로 간다
const cal = { month: null };
const renderCalendar = () => {
  if (!cal.month) cal.month = todayKst().slice(0, 7);
  const [year, mon] = cal.month.split('-').map(Number);
  const firstDay = new Date(Date.UTC(year, mon - 1, 1)).getUTCDay();
  const days = new Date(Date.UTC(year, mon, 0)).getUTCDate();
  const trailing = (7 - ((firstDay + days) % 7)) % 7; // 마지막 주의 남는 칸도 그려 격자가 끊기지 않게
  const today = todayKst();
  const items = state.activities.filter((a) => String(a.activityDate || '').startsWith(cal.month))
    .sort((a, b) => `${a.activityDate}${a.startTime}`.localeCompare(`${b.activityDate}${b.startTime}`));
  const canGo = (a) => a.activityDate >= today;
  const eventHtml = (a) => canGo(a)
    ? `<button type="button" class="cal-event" data-cal-go="${escapeHtml(a.activityId)}" title="${escapeHtml(a.name)}">${escapeHtml(a.name)}</button>`
    : `<span class="cal-event" title="${escapeHtml(a.name)}">${escapeHtml(a.name)}</span>`;
  $('calMonthTitle').textContent = `${year}년 ${mon}월`;
  $('calGrid').innerHTML = ['일', '월', '화', '수', '목', '금', '토'].map((d) => `<div class="cal-weekday">${d}</div>`).join('')
    + '<div class="cal-cell blank"></div>'.repeat(firstDay)
    + Array.from({ length: days }, (_, i) => {
      const date = `${cal.month}-${String(i + 1).padStart(2, '0')}`;
      const isToday = date === today;
      const goable = items.find((a) => a.activityDate === date && canGo(a)); // 폰에서는 막대가 얇아서 칸 전체를 눌러도 이동
      return `<div class="cal-cell${goable ? ' has-go' : ''}"${goable ? ` data-cal-go="${escapeHtml(goable.activityId)}"` : ''}${isToday ? ' data-today aria-current="date"' : ''}><strong>${i + 1}${isToday ? '<span class="sr-only"> (오늘)</span>' : ''}</strong>${items.filter((a) => a.activityDate === date).map(eventHtml).join('')}</div>`;
    }).join('')
    + '<div class="cal-cell blank"></div>'.repeat(trailing);
};
// 홈 카드 요약: 캘린더(이번 달 작은 달력) · 활동 신청(모집 중 개수 + 가까운 2개)
const renderHomeShortcuts = () => {
  const month = todayKst().slice(0, 7);
  const [y, m] = month.split('-').map(Number);
  const first = new Date(Date.UTC(y, m - 1, 1)).getUTCDay();
  const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const today = todayKst();
  const busy = new Set(state.activities.filter((a) => String(a.activityDate || '').startsWith(month)).map((a) => a.activityDate));
  const monthCount = state.activities.filter((a) => String(a.activityDate || '').startsWith(month)).length;
  $('homeCalMini').innerHTML = `<span class="hcm"><span class="hcm-title">${m}월 · 활동 ${monthCount}개</span><span class="hcm-count"><b>${monthCount}</b>개 일정 · ${m}월</span><span class="hcm-grid">${
    ['일', '월', '화', '수', '목', '금', '토'].map((d) => `<i class="hcm-w">${d}</i>`).join('')
    + '<i></i>'.repeat(first)
    + Array.from({ length: days }, (_, i) => { const d = `${month}-${String(i + 1).padStart(2, '0')}`; return `<i class="${busy.has(d) ? 'on' : ''}${d === today ? ' today' : ''}">${i + 1}</i>`; }).join('')
  }</span></span>`;
  const open = upcomingActivities('ALL');
  $('homeApplySummary').innerHTML = `<span class="has"><span class="has-count"><b>${open.length}</b>개 모집 중</span>${open.slice(0, 4).map((a) => {
    const n = daysUntil(a.activityDate);
    return `<span class="has-row"><em>${n === 0 ? '오늘' : n === 1 ? '내일' : `D-${n}`}</em><span>${escapeHtml(a.name)}</span></span>`;
  }).join('')}${open.length ? '' : '<span class="has-row muted">새 활동이 열리면 여기에 보여요</span>'}</span>`;
};
// 달력에서 활동을 누르면: [활동 신청]으로 가서 그 카드를 보여 준다
const goToActivity = (activityId) => {
  state.selectedType = 'ALL';
  setActiveFilter(elements.typeFilters, 'ALL', 'type');
  renderActivities();
  setView('apply');
  const card = document.querySelector(`#activityList .act-card[data-activity-id="${CSS.escape(activityId)}"]`);
  if (!card) return;
  setTimeout(() => { card.scrollIntoView({ behavior: 'smooth', block: 'center' }); card.classList.add('flash'); setTimeout(() => card.classList.remove('flash'), 1800); }, 50);
};
document.addEventListener('click', (event) => {
  const shift = event.target.closest?.('[data-cal-shift]')?.dataset.calShift;
  if (shift) {
    const [y, m] = cal.month.split('-').map(Number);
    const dt = new Date(Date.UTC(y, m - 1 + Number(shift), 1));
    cal.month = `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}`;
    renderCalendar();
    return;
  }
  const go = event.target.closest?.('[data-cal-go]')?.dataset.calGo;
  if (go) goToActivity(go);
});

const upcomingActivities = (type) => state.activities
  .filter((a) => a.activityDate >= todayKst())
  .filter((a) => matchesType(type, a.type))
  .sort((a, b) => `${a.activityDate}${a.startTime}`.localeCompare(`${b.activityDate}${b.startTime}`));
const ICON_CAL = '<svg viewBox="0 0 20 20" aria-hidden="true"><rect x="3" y="4.5" width="14" height="12" rx="2"/><path d="M3 8.5h14M7 2.8v3.4M13 2.8v3.4"/></svg>';
const ICON_PIN = '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M10 17.5s5.5-5 5.5-9.2a5.5 5.5 0 0 0-11 0c0 4.2 5.5 9.2 5.5 9.2z"/><circle cx="10" cy="8.3" r="2"/></svg>';
const ICON_PPL = '<svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="8" cy="7" r="3"/><path d="M2.5 16c.8-3 3-4.6 5.5-4.6s4.7 1.6 5.5 4.6M13.5 4.6a3 3 0 0 1 0 5.4M15.5 11.8c1.1.6 1.8 2 2 4.2"/></svg>';
// 남은 자리가 적다(빨간 글씨 · '마감 임박'): 정원 10명 이하는 3자리 이하, 그보다 크면 정원의 20% 이하
const seatsScarce = (left, capacity) => left > 0 && capacity > 0 && (capacity <= 10 ? left <= 3 : left <= capacity * 0.2);
const activityCardHtml = (activity) => {
  const availability = getRoleAvailability(activity);
  const left = Math.max(0, (availability.capacity || 0) - (availability.count || 0));
  const mine = myApplicationFor(activity.activityId);
  const notOpenYet = availability.openAt && Date.now() < availability.openAt.getTime();
  const seats = notOpenYet
    ? `${escapeHtml(formatDateTime(availability.openAt))} 신청 시작`
    : availability.hidden ? `신청 인원 비공개 · ${availability.available ? escapeHtml(availability.label) : '마감'}`
    : left > 0 ? `모집 ${availability.capacity}명 · <span class="${seatsScarce(left, availability.capacity) ? 'seats-low' : ''}">잔여 <b>${left}</b>자리</span>` : availability.available ? `모집 ${availability.capacity}명 · 대기 신청 가능` : `모집 ${availability.capacity}명 · 마감`;
  let action;
  const started = mediaIsOpen(activity); // 활동이 시작했다 — 취소는 뜻이 없고, 기자단은 사진을 올릴 수 있다
  // 기자단 탭: 활동 당일(00시)부터는 [신청] 대신 [사진 올리기]. 시작 시각 전에는 'HH:MM부터' 회색 버튼, 시작하면 눌린다
  const reporterDay = state.selectedRole === 'REPORTER' && activity.activityDate <= todayKst();
  const opensAt = String(activity.startTime || '').slice(0, 5);
  const mediaButton = started
    ? `<button class="act-btn media" type="button" data-media="${escapeHtml(activity.activityId)}">${activity.mediaCount > 0 ? '사진 더 올리기' : '사진 올리기'}</button>`
    : `<button class="act-btn media waiting" type="button" disabled>사진 올리기${opensAt ? `<small>${escapeHtml(opensAt)}부터</small>` : ''}</button>`;
  if (mine) {
    const waiting = mine.state === 'WAITLISTED';
    action = `<span class="act-mine ${waiting ? 'wait' : ''}">${waiting ? (mine.waitlistNo ? `대기 ${mine.waitlistNo}번` : '대기 중') : '신청 완료'}${mine.role === 'REPORTER' ? ' · 기자단' : ''}</span>
      ${!waiting && Number(activity.fee) > 0 ? `<button class="act-btn pay" type="button" data-pay="${escapeHtml(activity.activityId)}">회비 안내</button>` : ''}
      ${started ? '' : `<button class="act-btn ghost" type="button" data-cancel="${escapeHtml(activity.activityId)}" data-cancel-role="${escapeHtml(mine.role || 'MEMBER')}">${waiting ? '대기 취소' : '신청 취소'}</button>`}`;
    if (reporterDay) action += mediaButton;
  } else if (reporterDay) {
    action = mediaButton; // 내 활동이 아니어도 올릴 수 있다
  } else {
    const label = availability.action === '신청하기' ? '<span class="d-only">활동 </span>신청<span class="d-only">하기</span>' : escapeHtml(availability.action);
    action = `<button class="act-btn" type="button" data-apply="${escapeHtml(activity.activityId)}" ${availability.available ? '' : 'disabled'}>${label}</button>`;
  }
  const type = typeLabel(activity.type);
  // 폰 전용: 왼쪽 날짜 칸 + 한 줄 요약
  const [, mm, dd] = String(activity.activityDate || '').split('-').map(Number);
  const wd = shortDate(activity.activityDate).match(/\((.)\)/)?.[1] || '';
  const subSeats = notOpenYet ? `${formatDateTime(availability.openAt)} 오픈` : availability.hidden ? (availability.available ? availability.label : '마감') : left > 0 ? `${left}자리 남음` : availability.available ? '대기 신청 가능' : '마감';
  const scarce = !notOpenYet && !availability.hidden && seatsScarce(left, availability.capacity);
  const sub = [`${wd} ${String(activity.startTime || '').slice(0, 5)}`.trim(), activity.place || '장소 추후 공지'].filter(Boolean).join(' · ');
  const subHtml = `<span class="${scarce ? 'seats-low' : ''}">${escapeHtml(subSeats)}</span>${sub ? ` · ${escapeHtml(sub)}` : ''}`; // 남은 자리를 먼저(길면 뒤가 잘린다)
  const dleft = daysUntil(activity.activityDate);
  const badges = [
    dleft >= 0 && dleft <= 7 ? `<span class="act-dday${dleft <= 1 ? ' soon' : ''}">${dleft === 0 ? '오늘' : dleft === 1 ? '내일' : `D-${dleft}`}</span>` : '',
    !mine && !reporterDay && scarce ? '<span class="act-hot">마감 임박</span>' : ''
  ].join('');
  return `<li class="act-card" data-activity-id="${escapeHtml(activity.activityId)}">
    <div class="act-date m-only" aria-hidden="true"><small>${mm || ''}월</small><b>${String(dd || '').padStart(2, '0')}</b></div>
    <div class="act-info">
      <div class="act-top"><span class="act-type ${typeTone(type)}">${escapeHtml(type === '행사' ? type : `${type}활동`)}</span>${badges}<span class="act-links">${activity.hideCount || activity.hideNames ? '' : `<button class="act-roster" type="button" data-roster="${escapeHtml(activity.activityId)}">신청 현황</button>`}</span></div>
      <h3>${escapeHtml(activity.name)}</h3>
      <p class="act-meta">${ICON_CAL}<span>${escapeHtml(formatDate(activity.activityDate))} ${escapeHtml(String(activity.startTime || '').slice(0, 5))}</span></p>
      <p class="act-meta">${ICON_PIN}<span>${escapeHtml(activity.place || '장소 추후 공지')}</span></p>
      <p class="act-meta">${ICON_PPL}<span>${seats}</span></p>
      <p class="act-sub m-only">${subHtml}</p>
    </div>
    <div class="act-action ${mine ? 'has-mine' : ''}">${action}</div>
  </li>`;
};
// 기자단 목록: 날짜가 지났어도 사진이 아직 없는 활동(임원진이 내릴 때까지 남는다)
const ICON_CAM = '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M3 6.5h3l1.2-2h5.6l1.2 2h3v9H3z"/><circle cx="10" cy="10.8" r="2.8"/></svg>';
const mediaWaitCardHtml = (activity) => {
  const type = typeLabel(activity.type);
  const [, mm, dd] = String(activity.activityDate || '').split('-').map(Number);
  const uploaded = activity.mediaCount > 0;
  const status = uploaded ? `${activity.mediaCount}개 올렸어요` : '사진을 기다리고 있어요';
  const action = `<button class="act-btn" type="button" data-media="${escapeHtml(activity.activityId)}">${uploaded ? '사진 더 올리기' : '사진 올리기'}</button>`;
  return `<li class="act-card media-wait">
    <div class="act-date m-only" aria-hidden="true"><small>${mm || ''}월</small><b>${String(dd || '').padStart(2, '0')}</b></div>
    <div class="act-info">
      <div class="act-top"><span class="act-type ${typeTone(type)}">${escapeHtml(type === '행사' ? type : `${type}활동`)}</span><span class="act-dday media-tag${uploaded ? ' done' : ''}">${uploaded ? '사진 올림' : '사진 대기'}</span></div>
      <h3>${escapeHtml(activity.name)}</h3>
      <p class="act-meta">${ICON_CAL}<span>${escapeHtml(formatDate(activity.activityDate))} ${escapeHtml(String(activity.startTime || '').slice(0, 5))}</span></p>
      <p class="act-meta">${ICON_PIN}<span>${escapeHtml(activity.place || '')}</span></p>
      <p class="act-meta">${ICON_CAM}<span>${status}</span></p>
      <p class="act-sub m-only">${escapeHtml([status, activity.place].filter(Boolean).join(' · '))}</p>
    </div>
    <div class="act-action">${action}</div>
  </li>`;
};
const renderActivities = () => {
  const list = upcomingActivities(state.selectedType);
  const waiting = state.selectedRole === 'REPORTER'
    ? reporterBacklog(state.activities, todayKst()).filter((a) => matchesType(state.selectedType, a.type))
    : [];
  elements.activityStatus.classList.toggle('hidden', list.length + waiting.length > 0);
  elements.activityStatus.textContent = state.selectedType === 'ALL' ? '지금 모집 중인 활동이 없어요. 새 활동이 열리면 여기에 보여요.' : `지금 모집 중인 ${filterLabel(state.selectedType)} 활동이 없어요.`;
  elements.activityList.innerHTML = waiting.map(mediaWaitCardHtml).join('') + list.map(activityCardHtml).join('');
  scheduleMediaOpen();
  // 홈: 가까운 3개만
  const home = upcomingActivities(dash.homeType).slice(0, 3);
  const homeStatus = $('homeActivityStatus');
  homeStatus.classList.toggle('hidden', home.length > 0);
  homeStatus.textContent = '지금 모집 중인 활동이 없어요.';
  $('homeActivityList').innerHTML = home.map(activityCardHtml).join('');
  renderCalendar();
  renderHomeShortcuts();
};

const loadActivities = async () => {
  if (!readMemberSession()) return; // 부원 로그인 전에는 목록을 부르지 않는다(임원진 화면에서 고친 뒤 호출돼도 조용히 넘어감)
  elements.activityStatus.classList.remove('hidden');
  elements.activityStatus.textContent = '활동을 불러오는 중이에요.';
  try {
    const [data] = await Promise.all([memberRequest('/activities'), loadMyDashboard()]);
    state.activities = data.activities || [];
    renderActivities();
  } catch (error) {
    elements.activityList.innerHTML = '';
    $('homeActivityList').innerHTML = '';
    elements.activityStatus.textContent = `${error.message} 잠시 후 다시 시도해 주세요.`;
    $('homeActivityStatus').textContent = elements.activityStatus.textContent;
    $('homeActivityStatus').classList.remove('hidden');
  }
};

const publicActivityById = (activityId) => state.activities.find((item) => item.activityId === activityId);

const renderRosterGroup = (title, applicants, emptyMessage) => `
  <section class="roster-group">
    <div class="roster-group-heading"><h3>${escapeHtml(title)}</h3><span>${applicants.length}명</span></div>
    ${applicants.length
    ? `<ol class="roster-list">${applicants.map((applicant) => `<li><span>${escapeHtml(applicant.name)}</span></li>`).join('')}</ol>`
    : `<p class="roster-empty">${escapeHtml(emptyMessage)}</p>`}
  </section>`;

const openRoster = async (activityId) => {
  const activity = publicActivityById(activityId);
  if (!activity) return;

  const applicantRole = state.selectedRole;
  elements.rosterTitle.textContent = activity.name;
  elements.rosterDescription.textContent = `${roleLabel(applicantRole)} 신청자 명단`;
  elements.rosterMessage.textContent = '신청자 명단을 불러오는 중입니다.';
  elements.rosterMessage.classList.remove('hidden');
  elements.rosterContent.innerHTML = '';
  elements.rosterDialog.showModal();

  try {
    const data = await memberRequest(
      `/activities/${encodeURIComponent(activityId)}/applications?applicantRole=${encodeURIComponent(applicantRole)}`
    );
    const confirmed = data.confirmed || [];
    const waitlisted = data.waitlisted || [];

    if (data.hidden) {
      elements.rosterContent.innerHTML = `<p class="roster-hidden">${data.hidden === 'NAMES' ? `이 활동은 신청자 이름을 공개하지 않아요.<br><b>확정 ${data.confirmedCount || 0}명</b>${applicantRole === 'MEMBER' ? ` · 대기 ${data.waitlistCount || 0}명` : ''}` : '이 활동은 신청 현황을 공개하지 않아요.'}</p>`;
      elements.rosterMessage.classList.add('hidden');
      return;
    }
    elements.rosterContent.innerHTML =
      renderRosterGroup('확정', confirmed, '아직 확정된 신청자가 없습니다.')
      + (applicantRole === 'MEMBER'
        ? renderRosterGroup('대기', waitlisted, '현재 대기자가 없습니다.')
        : '');
    elements.rosterMessage.classList.add('hidden');
  } catch (error) {
    elements.rosterMessage.textContent = `${error.message} 잠시 후 다시 시도해 주세요.`;
  }
};

const openApplication = (activityId) => {
  state.selectedActivity = publicActivityById(activityId);
  if (!state.selectedActivity) return;
  elements.applicationDialogTitle.textContent = state.selectedActivity.name;
  elements.applicationDialogDescription.textContent = `${roleLabel(state.selectedRole)} · ${typeLabel(state.selectedActivity.type)} 신청`;
  elements.applicationFormMessage.textContent = '';
  elements.applicationForm.reset();
  elements.applicationWho.textContent = `${readMemberSession()?.name || ''}님 이름으로 신청해요.`;
  // 첫 봉사 신청이면 같은 창 안에서 1365 아이디를 받는다(누르는 횟수는 그대로)
  show1365Field(typeLabel(state.selectedActivity.type) === '봉사' && !dash.id1365);
  elements.applicationDialog.showModal();
};

const openCancellation = (activityId) => {
  state.selectedActivity = publicActivityById(activityId);
  if (!state.selectedActivity) return;
  elements.cancelDialogDescription.textContent = `${state.selectedActivity.name} · ${roleLabel(state.selectedRole)} 신청을 취소합니다.`;
  elements.cancelFormMessage.textContent = '';
  elements.cancelForm.reset();
  elements.cancelWho.textContent = `${readMemberSession()?.name || ''}님의 신청을 찾아서 취소해요.`;
  elements.cancelDialog.showModal();
};

const show1365Field = (on) => {
  $('id1365Field').hidden = !on;
  $('applyId1365').required = on;
  if (!on) $('applyId1365').value = '';
};
const submitApplication = async (event) => {
  event.preventDefault();
  const button = event.submitter || elements.applicationForm.querySelector('[type="submit"]');
  const need1365 = !$('id1365Field').hidden;
  const id1365 = $('applyId1365').value.trim();
  if (need1365 && !id1365) { elements.applicationFormMessage.textContent = '1365 아이디를 적어 주세요.'; $('applyId1365').focus(); return; }
  button.disabled = true; button.textContent = '신청 처리 중…'; elements.applicationFormMessage.textContent = '';
  try {
    const data = await memberRequest('/applications', { method: 'POST', body: JSON.stringify({ activityId: state.selectedActivity.activityId, applicantRole: state.selectedRole, ...(need1365 ? { id1365 } : {}) }) });
    if (need1365) dash.id1365 = id1365;
    elements.applicationDialog.close();
    const applied = state.selectedActivity;
    const fee = Number(applied?.fee || 0);
    const confirmed = data.status !== 'WAITLISTED';
    showResult({
      title: confirmed ? '신청이 완료되었어요' : '대기 신청이 접수되었어요',
      message: fee > 0 && !confirmed ? `${data.message || ''} 대기에서 확정되면 회비 ${won(fee)}을 입금해 주세요.`.trim() : data.message,
      status: data.status,
      icon: confirmed ? '✓' : '⌛',
      next: fee > 0 && confirmed ? { label: `다음 · 회비 ${won(fee)} 입금 안내`, run: () => openPayment(applied) } : null
    });
    await loadActivities();
  } catch (error) {
    elements.applicationFormMessage.textContent = error.message;
    if (error.data?.need1365) { show1365Field(true); $('applyId1365').focus(); } // 화면 정보가 오래돼 칸이 안 보였던 경우
  } finally { button.disabled = false; button.textContent = '신청하기'; }
};

const requestCancellation = (confirmVacancy = false) => memberRequest('/applications/cancel', { method: 'POST', body: JSON.stringify({ activityId: state.selectedActivity.activityId, applicantRole: state.selectedRole, confirmVacancy }) });

const submitCancellation = async (event) => {
  event.preventDefault();
  const button = event.submitter;
  button.disabled = true; button.textContent = '취소 내역 확인 중…'; elements.cancelFormMessage.textContent = '';
  try {
    let data = await requestCancellation(false);
    if (data.confirmationRequired) {
      if (!window.confirm(data.message)) return;
      data = await requestCancellation(true);
    }
    elements.cancelDialog.close();
    showResult({ title: data.replacementNeeded ? '취소되었어요. 임원진에게 연락해 주세요' : '신청이 취소되었어요', message: data.message, status: data.status, icon: data.replacementNeeded ? '!' : '✓', urgent: data.replacementNeeded });
    await loadActivities();
  } catch (error) { elements.cancelFormMessage.textContent = error.message; }
  finally { button.disabled = false; button.textContent = '취소 내역 확인'; }
};

const setActiveFilter = (container, target, attribute) => container.querySelectorAll('button').forEach((button) => button.classList.toggle('active', button.dataset[attribute] === target));

const showAdminDashboard = async () => {
  elements.adminSignedInName.textContent = readAdminSession()?.name || '';
  elements.adminLoginPanel.classList.add('hidden');
  elements.adminDashboard.classList.remove('hidden');
  await loadAdminActivities();
  await loadAdminApplications();
};

const openAdminView = async () => {
  elements.memberView.classList.add('hidden'); elements.memberGate.classList.add('hidden'); document.body.classList.remove('gate-open', 'member-app'); document.body.classList.add('admin-app'); elements.adminView.classList.remove('hidden'); window.scrollTo({ top: 0, behavior: 'smooth' });
  if (readAdminSession()) { try { await showAdminDashboard(); return; } catch { /* adminRequest가 로그인 화면으로 돌린다 */ return; } }
  showAdminLogin();
};

const closeAdminView = () => {
  elements.adminView.classList.add('hidden');
  document.body.classList.remove('admin-app'); setAdminMenu(false);
  document.title = '[테스트] HI-HIGH 활동 신청 시스템';
  if (readMemberSession()) { elements.memberGate.classList.add('hidden'); elements.memberView.classList.remove('hidden'); document.body.classList.add('member-app'); }
  else showMemberGate();
  window.scrollTo({ top: 0, behavior: 'smooth' });
};

const loginAdmin = async (event) => {
  event.preventDefault();
  const button = event.submitter;
  button.disabled = true; button.textContent = '로그인 중…'; elements.adminLoginMessage.textContent = '';
  try {
    const data = await apiRequest('/admin/login', {
      method: 'POST',
      body: JSON.stringify({ name: elements.adminName.value.trim(), password: elements.adminPassword.value })
    });
    saveAdminToken(data.token);
    elements.adminPassword.value = '';
    await showAdminDashboard();
    showToast(`${data.name}님, 로그인했어요.`);
  } catch (error) {
    elements.adminLoginMessage.textContent = error.message || '로그인하지 못했어요.';
  } finally { button.disabled = false; button.textContent = '로그인'; }
};

const isValidAdminPassword = (password) => password.length >= 8 && /[A-Za-z]/.test(password) && /[0-9]/.test(password);

const openChangePassword = () => {
  elements.newPasswordForm.reset();
  elements.newPasswordMessage.textContent = '';
  elements.newPasswordDialog.showModal();
  elements.currentAdminPassword.focus();
};

const submitNewPassword = async (event) => {
  event.preventDefault();
  const button = event.submitter;
  const password = elements.newAdminPassword.value;
  elements.newPasswordMessage.textContent = '';
  if (!isValidAdminPassword(password)) { elements.newPasswordMessage.textContent = '8자 이상, 영문과 숫자를 함께 넣어 주세요.'; return; }
  if (password !== elements.newAdminPasswordConfirm.value) { elements.newPasswordMessage.textContent = '새 비밀번호 두 개가 서로 달라요.'; return; }
  button.disabled = true; button.textContent = '바꾸는 중…';
  try {
    const data = await adminRequest('/admin/password', {
      method: 'POST',
      body: JSON.stringify({ currentPassword: elements.currentAdminPassword.value, newPassword: password })
    });
    saveAdminToken(data.token);
    elements.newPasswordDialog.close();
    elements.newPasswordForm.reset();
    showToast('비밀번호를 바꿨어요. 다른 기기는 모두 로그아웃돼요.');
  } catch (error) {
    elements.newPasswordMessage.textContent = error.message || '비밀번호를 바꾸지 못했어요.';
  } finally { button.disabled = false; button.textContent = '비밀번호 바꾸기'; }
};

const cancelNewPassword = () => { elements.newPasswordDialog.close(); elements.newPasswordForm.reset(); };

const adminActivityById = (activityId) => state.adminActivities.find((item) => item.activityId === activityId);
const isActivityCancelled = (activityId) => adminActivityById(activityId)?.activityStatus === 'CANCELLED';

const renderAdminActivityOptions = () => {
  const selected = elements.adminActivityFilter.value;
  elements.adminActivityFilter.innerHTML = '<option value="">전체 활동</option>' + state.adminActivities.map((activity) => `<option value="${escapeHtml(activity.activityId)}">${escapeHtml(activity.name)}${activity.activityStatus === 'CANCELLED' ? ' (활동 취소)' : activity.publicStatus === 'PRIVATE' ? ' (비공개)' : ''}</option>`).join('');
  elements.adminActivityFilter.value = selected;
};

const loadAdminApplications = async () => {
  elements.adminMessage.textContent = '불러오는 중이에요…'; elements.adminApplicationsBody.innerHTML = '';
  const namesReady = loadNameTags();
  try {
    const applications = [];
    let nextToken = '';

    do {
      const query = new URLSearchParams({ limit: '100' });
      if (elements.adminActivityFilter.value) query.set('activityId', elements.adminActivityFilter.value);
      if (elements.adminStatusFilter.value) query.set('status', elements.adminStatusFilter.value);
      if (elements.adminRoleFilter.value) query.set('applicantRole', elements.adminRoleFilter.value);
      if (nextToken) query.set('nextToken', nextToken);

      const data = await adminRequest(`/admin/applications?${query}`);
      applications.push(...(data.applications || []));
      nextToken = data.nextToken || '';
    } while (nextToken);

    state.adminApplications = applications;
    await namesReady;
    renderAdminApplications();
  } catch (error) { elements.adminMessage.textContent = error.message; }
};

// 동명이인 구분: 명단(부원 번호 → 뒤 4자리)을 같이 받아, 이름이 같은 부원이 둘 이상이면 이름 옆에 (…1234)를 붙인다
const nameTagState = { byId: new Map(), dupNames: new Set() };
const loadNameTags = async () => {
  try {
    const data = await adminRequest('/admin/members');
    const list = data.members || [];
    nameTagState.byId = new Map(list.map((m) => [m.memberId, m]));
    const count = new Map();
    list.forEach((m) => { const k = String(m.name || '').replace(/\s+/g, ''); count.set(k, (count.get(k) || 0) + 1); });
    nameTagState.dupNames = new Set([...count].filter(([, n]) => n > 1).map(([k]) => k));
  } catch { /* 명단을 못 받아도 신청 목록은 그대로 보여 준다 */ }
};
const phoneLast4Of = (application) => nameTagState.byId.get(application.memberId)?.phoneLast4 || '';
const id1365Of = (application) => nameTagState.byId.get(application.memberId)?.id1365 || '';
const isSameNameCase = (application, applications) => {
  const key = String(application.name || '').replace(/\s+/g, '');
  if (nameTagState.dupNames.has(key)) return true;
  // 명단에서 빠진 사람까지: 이번 목록에 같은 이름인데 다른 부원 번호가 있으면 동명이인
  return applications.some((a) => a.memberId && application.memberId && a.memberId !== application.memberId && String(a.name || '').replace(/\s+/g, '') === key);
};
const nameWithTag = (application, applications) => {
  const last4 = phoneLast4Of(application);
  const tag = last4 && isSameNameCase(application, applications) ? ` <small class="name-tag" title="전화번호 뒤 4자리(동명이인 구분)">…${escapeHtml(last4)}</small>` : '';
  return `${escapeHtml(application.name)}${tag}`;
};

const renderAdminApplications = () => {
  const applications = state.adminApplications;
  elements.adminCount.textContent = String(applications.length);
  elements.replacementCount.textContent = String(applications.filter((item) => item.status === 'REPLACEMENT_NEEDED' && !isActivityCancelled(item.activityId)).length);
  elements.adminMessage.textContent = applications.length ? `신청 ${applications.length}건` : '조건에 맞는 신청이 없어요.';

  const grouped = new Map([
    ['CONFIRMED', []],
    ['WAITLISTED', []],
    ['REPLACEMENT_NEEDED', []],
    ['CANCELLED', []],
    ['ACTIVITY_CANCELLED', []]
  ]);

  applications.forEach((application) => {
    const displayStatus = isActivityCancelled(application.activityId)
      ? 'ACTIVITY_CANCELLED'
      : application.status;
    if (!grouped.has(displayStatus)) grouped.set(displayStatus, []);
    grouped.get(displayStatus).push({ ...application, displayStatus });
  });

  const renderApplicationRow = (application) => {
    const activity = adminActivityById(application.activityId) || publicActivityById(application.activityId);
    const activityCancelled = application.displayStatus === 'ACTIVITY_CANCELLED';
    const replacementAction = application.status === 'REPLACEMENT_NEEDED' && !activityCancelled
      ? `<button class="mini-button" type="button" data-assign-replacement="${escapeHtml(application.applicationId)}">대타 확정</button>`
      : '';
    const editNameAction = `<button class="mini-button" type="button" data-edit-application-name="${escapeHtml(application.applicationId)}">이름 수정</button>`;
    const cancelApplicationAction = ['CONFIRMED', 'WAITLISTED'].includes(application.status) && !activityCancelled
      ? `<button class="mini-button danger" type="button" data-cancel-application="${escapeHtml(application.applicationId)}">신청 취소 처리</button>`
      : '';
    const attendanceStatus = application.attendanceStatus === 'ABSENT' ? 'ABSENT' : 'ATTENDED';
    const attendanceControl = application.status === 'CONFIRMED' && !activityCancelled
      ? `<select class="attendance-select ${escapeHtml(attendanceStatus.toLowerCase())}" data-attendance-application="${escapeHtml(application.applicationId)}" aria-label="${escapeHtml(application.name)} 출석 상태"><option value="ATTENDED" ${attendanceStatus === 'ATTENDED' ? 'selected' : ''}>참여</option><option value="ABSENT" ${attendanceStatus === 'ABSENT' ? 'selected' : ''}>불참</option></select>`
      : '<span class="muted-text">-</span>';
    return `<tr><td><strong>${escapeHtml(activity?.name || application.activityId)}</strong></td><td>${escapeHtml(roleLabel(application.applicantRole))}</td><td>${nameWithTag(application, state.adminApplications)}${id1365Of(application) ? `<small class="id1365-sub">1365 ${escapeHtml(id1365Of(application))}</small>` : ''}</td><td><span class="status-pill ${escapeHtml(application.displayStatus.toLowerCase())}">${escapeHtml(statusLabel(application.displayStatus))}</span></td><td>${attendanceControl}</td><td>${escapeHtml(formatDateTime(application.createdAt))}</td><td><span class="table-actions">${editNameAction}${replacementAction}${cancelApplicationAction}</span></td></tr>`;
  };

  elements.adminApplicationsBody.innerHTML = [...grouped.entries()]
    .filter(([, items]) => items.length)
    .map(([status, items]) => {
      const sortedItems = [...items].sort((a, b) =>
        String(a.createdAt || '').localeCompare(String(b.createdAt || ''))
      );
      return `<tr class="application-group-heading ${escapeHtml(status.toLowerCase())}"><td colspan="7"><strong>${escapeHtml(statusLabel(status))}</strong><span>${items.length}명</span></td></tr>${sortedItems.map(renderApplicationRow).join('')}`;
    })
    .join('');
};

const updateAttendance = async (applicationId, attendanceStatus, select) => {
  const application = state.adminApplications.find((item) => item.applicationId === applicationId);
  if (!application) return;
  const previousStatus = application.attendanceStatus === 'ABSENT' ? 'ABSENT' : 'ATTENDED';
  select.disabled = true;

  try {
    const data = await adminRequest('/admin/applications/attendance', {
      method: 'PUT',
      body: JSON.stringify({
        activityId: application.activityId,
        applicantKey: application.applicantKey,
        applicationId: application.applicationId,
        attendanceStatus
      })
    });
    application.attendanceStatus = attendanceStatus;
    select.className = `attendance-select ${attendanceStatus.toLowerCase()}`;
    showToast(data.message);
  } catch (error) {
    select.value = previousStatus;
    select.className = `attendance-select ${previousStatus.toLowerCase()}`;
    showToast(error.message || '출석 상태를 저장하지 못했습니다.');
  } finally {
    select.disabled = false;
  }
};

const editApplicationName = async (applicationId) => {
  const application = state.adminApplications.find((item) => item.applicationId === applicationId);
  if (!application) return;

  const nextName = window.prompt(
    '수정할 이름을 입력하세요. 동명이인은 김성현 (고려대)처럼 구분해 주세요.',
    application.name
  );
  if (nextName === null || nextName.trim() === application.name) return;

  try {
    const data = await adminRequest('/admin/applications/name', {
      method: 'PUT',
      body: JSON.stringify({
        activityId: application.activityId,
        applicantKey: application.applicantKey,
        applicationId: application.applicationId,
        name: nextName
      })
    });
    showToast(data.message);
    await Promise.all([loadAdminApplications(), loadActivities()]);
  } catch (error) {
    showToast(error.message || '신청자 이름을 수정하지 못했습니다.');
  }
};

const cancelApplicationAsAdmin = async (applicationId) => {
  const application = state.adminApplications.find((item) => item.applicationId === applicationId);
  if (!application || !['CONFIRMED', 'WAITLISTED'].includes(application.status)) return;
  const activity = adminActivityById(application.activityId) || publicActivityById(application.activityId);
  const detail = application.status === 'CONFIRMED'
    ? '대기자가 있으면 첫 번째 대기자가 자동 확정되고, 없으면 대타 필요 상태로 변경됩니다.'
    : '대기 명단에서 취소 처리되고 대기 인원이 1명 감소합니다.';
  const confirmed = window.confirm(
    `${activity?.name || application.activityId}의 ${application.name}님 신청을 임원진 권한으로 취소하시겠습니까?\n\n${detail}\n\n취소 기록은 관리 목적으로 보존됩니다.`
  );
  if (!confirmed) return;

  try {
    const data = await adminRequest('/admin/applications/cancel', {
      method: 'POST',
      body: JSON.stringify({
        activityId: application.activityId,
        applicantKey: application.applicantKey,
        applicationId: application.applicationId
      })
    });
    showToast(data.message);
    await Promise.all([loadAdminApplications(), loadAdminActivities(), loadActivities()]);
    if (!elements.adminMonthlyPanel.classList.contains('hidden')) await loadMonthlyStats();
  } catch (error) {
    showToast(error.message || '신청을 취소 처리하지 못했습니다.');
  }
};

const csvCell = (value) => {
  let text = String(value ?? '');
  if (/^[=+\-@]/.test(text)) text = `'${text}`;
  return `"${text.replaceAll('"', '""')}"`;
};

const loadAllApplicationsForExport = async () => {
  const applications = [];
  let nextToken = '';
  do {
    const query = new URLSearchParams({ limit: '100' });
    if (elements.adminActivityFilter.value) query.set('activityId', elements.adminActivityFilter.value);
    if (elements.adminStatusFilter.value) query.set('status', elements.adminStatusFilter.value);
    if (elements.adminRoleFilter.value) query.set('applicantRole', elements.adminRoleFilter.value);
    if (nextToken) query.set('nextToken', nextToken);
    const data = await adminRequest(`/admin/applications?${query}`);
    applications.push(...(data.applications || []));
    nextToken = data.nextToken || '';
  } while (nextToken);
  return applications;
};

const exportApplicationsCsv = async () => {
  const button = elements.exportCsvButton;
  button.disabled = true;
  button.textContent = '파일 만드는 중…';
  try {
    const [applications] = await Promise.all([loadAllApplicationsForExport(), loadNameTags()]);
    if (!applications.length) throw new Error('다운로드할 신청자가 없습니다.');
    const headers = ['활동 ID', '활동명', '신청 구분', '이름', '전화 뒤 4자리', '1365 아이디', '상태', '출석', '접수 시각', '취소 시각', '대기 승격 시각', '대타 확정 시각'];
    const rows = applications.map((application) => {
      const activity = adminActivityById(application.activityId) || publicActivityById(application.activityId);
      const displayStatus = isActivityCancelled(application.activityId) ? 'ACTIVITY_CANCELLED' : application.status;
      return [
        application.activityId,
        activity?.name || '',
        roleLabel(application.applicantRole),
        application.name,
        phoneLast4Of(application),
        id1365Of(application),
        statusLabel(displayStatus),
        application.status === 'CONFIRMED' && displayStatus !== 'ACTIVITY_CANCELLED' ? attendanceLabel(application.attendanceStatus) : '-',
        application.createdAt || '',
        application.cancelledAt || '',
        application.promotedAt || '',
        application.assignedAsReplacementAt || application.replacementResolvedAt || ''
      ].map(csvCell).join(',');
    });
    const csv = `\uFEFF${headers.map(csvCell).join(',')}\r\n${rows.join('\r\n')}`;
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    const selectedActivity = adminActivityById(elements.adminActivityFilter.value);
    const safeName = (selectedActivity?.name || '전체활동').replace(/[\\/:*?"<>|]/g, '_');
    link.href = url;
    link.download = `신청자명단_${safeName}_${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
    showToast(`신청자 ${applications.length}명의 CSV를 만들었습니다.`);
  } catch (error) {
    showToast(error.message || 'CSV 파일을 만들지 못했습니다.');
  } finally {
    button.disabled = false;
    button.textContent = 'CSV 다운로드';
  }
};

// 운영진: 고른 활동의 참석자(확정 · 불참 아님 · 부원 로그인 신청)에게 깃털 상자 1개. 같은 활동으로는 한 번만
const giftBirdBoxes = async () => {
  const activityId = elements.adminActivityFilter.value;
  const activity = adminActivityById(activityId);
  if (!activity) { showToast('먼저 활동을 골라 주세요.'); return; }
  const ids = [...new Set(state.adminApplications.filter((a) => a.activityId === activityId && a.status === 'CONFIRMED' && a.attendanceStatus !== 'ABSENT' && a.memberId).map((a) => a.memberId))];
  if (!ids.length) { showToast('상자를 받을 참석자가 없어요. 상태를 전체 또는 확정으로 두고 조회해 주세요.'); return; }
  if (!window.confirm(`${activity.name} 참석자 ${ids.length}명에게 깃털 상자를 1개씩 줄까요? 같은 활동으로는 한 번만 받아요.`)) return;
  try {
    const data = await adminRequest('/admin/members/bird-gift', { method: 'POST', body: JSON.stringify({ memberIds: ids, key: `act:${activityId}` }) });
    showToast(data.message);
  } catch (error) { showToast(error.message); }
};
$('giftBoxesButton')?.addEventListener('click', giftBirdBoxes);

const renderMonthlyStats = (data) => {
  const winners = data.mode === 'total' ? (data.leaderboard || []).filter((person) => person.rank === 1) : data.mvp || [];
  const winnerText = winners.length
    ? winners.map((item) => { const tag = phoneLast4Of(item) && isSameNameCase(item, data.leaderboard || []) ? ` …${phoneLast4Of(item)}` : ''; return `${item.name}${tag} (${item.count}회)`; }).join(', ')
    : '아직 참여 기록이 없습니다.';

  elements.monthlyStatsSummary.innerHTML = `
    <article class="mvp-card"><span>${data.mode === 'total' ? '최다 참여' : '월간 MVP'}</span><strong>${escapeHtml(winnerText)}</strong></article>
    <article><span>집계 활동</span><strong>${data.activityCount}개</strong></article>
    <article><span>참여</span><strong>${data.attendedCount}건</strong></article>
    <article><span>불참</span><strong>${data.absentCount}건</strong></article>`;

  elements.monthlyStatsBody.innerHTML = (data.leaderboard || []).map((person) => `
    <tr class="${person.rank === 1 ? 'mvp-row' : ''}">
      <td><strong>${person.rank === 1 ? '🏆 ' : ''}${person.rank}위</strong></td>
      <td>${nameWithTag(person, data.leaderboard || [])}</td>
      <td><strong>${person.count}회</strong>${data.mode === 'total' ? `<br><small>사이트 ${person.siteCount}회 · 보정 ${person.manualCount > 0 ? '+' : ''}${person.manualCount}회</small>` : ''}</td>
    </tr>`).join('');

  elements.monthlyStatsMessage.textContent = data.leaderboard?.length
    ? `${data.periodLabel || data.month} 기준 ${data.leaderboard.length}명의 통합 참여 기록입니다. 동점자는 공동 순위입니다.`
    : `${data.periodLabel || data.month}에 참여로 처리된 기록이 없습니다.`;
  elements.adjustmentBody.innerHTML = (data.adjustments || []).map((item) => `<tr><td>${escapeHtml(item.name)}</td><td>${escapeHtml(item.activityDate)}</td><td>${item.count > 0 ? '+' : ''}${item.count}회</td><td>${escapeHtml(item.reason)}</td><td>${escapeHtml(item.createdBy)}</td><td><button class="danger-outline-button compact-button" type="button" data-cancel-adjustment="${escapeHtml(item.adjustmentId)}">보정 취소</button></td></tr>`).join('');
};

const loadMonthlyStats = async () => {
  const month = elements.monthlyStatsMonth.value;
  const total = elements.statsMode.value === 'total';
  if (!total && !month) {
    elements.monthlyStatsMessage.textContent = '조회할 월을 선택해 주세요.';
    return null;
  }

  elements.monthlyStatsMessage.textContent = '월간 통계를 불러오는 중입니다.';
  elements.monthlyStatsBody.innerHTML = '';
  try {
    const query = total
      ? new URLSearchParams({ mode: 'total', startDate: elements.statsStartDate.value, endDate: elements.statsEndDate.value })
      : new URLSearchParams({ month });
    const [data] = await Promise.all([adminRequest(`/admin/stats/monthly?${query}`), loadNameTags()]);
    state.monthlyStats = data;
    renderMonthlyStats(data);
    return data;
  } catch (error) {
    state.monthlyStats = null;
    elements.monthlyStatsSummary.innerHTML = '';
    elements.monthlyStatsMessage.textContent = error.message;
    return null;
  }
};

const exportMonthlyStatsCsv = async () => {
  const button = elements.monthlyStatsCsvButton;
  button.disabled = true;
  button.textContent = '파일 만드는 중…';

  try {
    const data = await loadMonthlyStats();
    if (!data?.leaderboard?.length) throw new Error('다운로드할 참여 기록이 없습니다.');
    const headers = ['순위', '이름', '전화 뒤 4자리', '참여 횟수', '사이트 기록', '수동 보정'];
    const rows = data.leaderboard.map((person) => [
      person.rank,
      person.name,
      phoneLast4Of(person),
      person.count,
      person.siteCount ?? person.count,
      person.manualCount ?? 0
    ].map(csvCell).join(','));
    const csv = `\uFEFF${headers.map(csvCell).join(',')}\r\n${rows.join('\r\n')}`;
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${data.mode === 'total' ? '누적활동횟수' : '월간MVP'}_${data.periodLabel || data.month}.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
    showToast('활동 통계 CSV를 만들었습니다.');
  } catch (error) {
    showToast(error.message || '월간 통계 CSV를 만들지 못했습니다.');
  } finally {
    button.disabled = false;
    button.textContent = 'CSV 다운로드';
  }
};

const openReplacementForm = (applicationId) => {
  const application = state.adminApplications.find((item) => item.applicationId === applicationId);
  if (!application || application.status !== 'REPLACEMENT_NEEDED') return;
  state.replacementTarget = application;
  const activity = adminActivityById(application.activityId) || publicActivityById(application.activityId);
  elements.replacementDescription.textContent = `${activity?.name || application.activityId}의 ${application.name}님을 대신할 ${roleLabel(application.applicantRole)}을 등록합니다.`;
  elements.replacementForm.reset();
  elements.replacementFormMessage.textContent = '';
  elements.replacementDialog.showModal();
  elements.replacementName.focus();
};

const submitReplacement = async (event) => {
  event.preventDefault();
  const button = event.submitter;
  const target = state.replacementTarget;
  if (!target) return;
  button.disabled = true;
  button.textContent = '대타 확정 중…';
  elements.replacementFormMessage.textContent = '';
  try {
    const data = await adminRequest('/admin/applications/replacement', {
      method: 'POST',
      body: JSON.stringify({
        activityId: target.activityId,
        originalApplicationId: target.applicationId,
        applicantRole: target.applicantRole,
        originalName: target.name,
        replacementName: elements.replacementName.value,
        password: elements.replacementPassword.value
      })
    });
    elements.replacementDialog.close();
    state.replacementTarget = null;
    showToast(data.message || '대타를 확정했습니다.');
    await Promise.all([loadAdminApplications(), loadAdminActivities(), loadActivities()]);
  } catch (error) {
    elements.replacementFormMessage.textContent = error.message;
  } finally {
    button.disabled = false;
    button.textContent = '대타 확정하기';
  }
};

// 임원진 목록의 사진 상태 한 줄(활동이 시작한 뒤부터 보인다)
const adminMediaLine = (activity) => {
  if (activity.activityStatus === 'CANCELLED' || !mediaIsOpen(activity)) return '';
  if (activity.mediaCount > 0) return `<p class="aa-media has">${escapeHtml(mediaCountLabel(activity.mediaPhotoCount, activity.mediaVideoCount) || `파일 ${activity.mediaCount}`)}</p>`;
  return `<p class="aa-media${activity.mediaWaived ? '' : ' none'}">${activity.mediaWaived ? '사진 없이 내림' : '사진 아직 없음'}</p>`;
};
const renderAdminActivities = () => {
  elements.adminActivitiesMessage.textContent = state.adminActivities.length ? `활동 ${state.adminActivities.length}개` : '등록된 활동이 없어요. [새 활동 등록]으로 시작해 주세요.';
  // 한 줄 목록: 이름 · 날짜 · 장소 | 신청 현황(일반 · 기자단) | 작은 작업 버튼(위험한 것만 붉은색)
  elements.adminActivitiesList.innerHTML = state.adminActivities.map((activity) => {
    const cancelled = activity.activityStatus === 'CANCELLED';
    const count = (label, n, cap, status) => `<span class="aa-count"><em>${label}</em><b>${n || 0}<small>/${cap}</small></b><i>${escapeHtml(recruitmentLabel(status))}</i></span>`;
    return `<article class="admin-activity-card ${cancelled ? 'cancelled' : ''}">
    <div class="admin-activity-main">
      <div class="admin-activity-badges"><span class="type-badge ${typeTone(activity.type)}">${escapeHtml(typeLabel(activity.type))}</span><span class="manage-pill ${activity.publicStatus === 'PUBLIC' ? 'public' : 'private'}">${activity.publicStatus === 'PUBLIC' ? '공개' : '비공개'}</span>${cancelled ? '<span class="manage-pill cancelled">활동 취소</span>' : ''}${activity.hideNames ? '<span class="manage-pill blind">이름 비공개</span>' : ''}${activity.hideCount ? '<span class="manage-pill blind">인원 비공개</span>' : ''}</div>
      <h3>${escapeHtml(activity.name)}</h3>
      <p>${escapeHtml(formatDate(activity.activityDate))} ${escapeHtml(activity.startTime)} · ${escapeHtml(activity.place)}</p>
      ${adminMediaLine(activity)}
    </div>
    <div class="admin-activity-counts">${count('일반', activity.confirmedCount, activity.memberCapacity, activity.memberRecruitmentStatus)}${count('기자단', activity.reporterCount, activity.reporterCapacity, activity.reporterRecruitmentStatus)}</div>
    <div class="admin-activity-actions">
      <button class="mini-button" type="button" data-edit-activity="${escapeHtml(activity.activityId)}">수정</button>
      <button class="mini-button" type="button" data-media-admin="${escapeHtml(activity.activityId)}">사진</button>
      <button class="mini-button ${cancelled ? '' : 'danger'}" type="button" data-cancel-activity="${escapeHtml(activity.activityId)}">${cancelled ? '취소 해제' : '활동 취소'}</button>
      <button class="mini-button danger" type="button" data-delete-activity="${escapeHtml(activity.activityId)}">삭제</button>
    </div>
  </article>`;
  }).join('');
};

const toggleActivityCancellation = async (activityId) => {
  const activity = adminActivityById(activityId);
  if (!activity) return;
  const cancelled = activity.activityStatus === 'CANCELLED';
  const confirmed = window.confirm(cancelled
    ? `“${activity.name}” 활동의 취소를 해제하시겠습니까? 다시 공개 신청과 MVP 집계 대상이 될 수 있습니다.`
    : `“${activity.name}” 활동을 취소하시겠습니까? 신청 기록은 보존되지만 공개 신청 화면과 MVP 집계에서 제외됩니다.`);
  if (!confirmed) return;

  try {
    const data = await adminRequest(`/admin/activities/${encodeURIComponent(activityId)}/cancellation`, {
      method: 'PUT',
      body: JSON.stringify({ cancelled: !cancelled })
    });
    showToast(data.message);
    await loadAdminActivities();
    await Promise.all([loadAdminApplications(), loadActivities()]);
    if (!elements.adminMonthlyPanel.classList.contains('hidden')) await loadMonthlyStats();
  } catch (error) {
    showToast(error.message || '활동 상태를 변경하지 못했습니다.');
  }
};

const loadAdminActivities = async () => {
  elements.adminActivitiesMessage.textContent = '불러오는 중이에요…';
  try {
    const data = await adminRequest('/admin/activities');
    state.adminActivities = data.activities || [];
    renderAdminActivities(); renderAdminActivityOptions();
  } catch (error) { elements.adminActivitiesMessage.textContent = error.message; }
};

const toDateTimeLocal = (value) => value ? value.slice(0, 16) : '';
// 시간 고르기: 시(00~23) · 분(10분 단위) 두 칸. 값은 옆의 숨은 input(HH:MM)에 들어간다.
// 예전에 1분 단위로 저장된 활동을 고칠 때는 그 분(예: 33분)도 목록에 잠깐 넣어서 값이 바뀌지 않게 한다.
const pad2 = (n) => String(n).padStart(2, '0');
const timePickOf = (id) => document.querySelector(`.time-pick[data-time-for="${id}"]`);
const syncTimePick = (id) => {
  const pick = timePickOf(id);
  $(id).value = `${pick.querySelector('[data-h]').value}:${pick.querySelector('[data-m]').value}`;
};
const setTimePick = (id, value) => {
  const pick = timePickOf(id);
  const [h, m] = /^\d{2}:\d{2}/.test(value || '') ? value.slice(0, 5).split(':') : ['10', '00'];
  const hSel = pick.querySelector('[data-h]');
  const mSel = pick.querySelector('[data-m]');
  hSel.innerHTML = Array.from({ length: 24 }, (_, i) => `<option value="${pad2(i)}">${pad2(i)}시</option>`).join('');
  const minutes = [0, 10, 20, 30, 40, 50].map(pad2);
  if (!minutes.includes(m)) minutes.push(m);
  mSel.innerHTML = minutes.sort().map((v) => `<option value="${v}">${v}분</option>`).join('');
  hSel.value = h; mSel.value = m;
  syncTimePick(id);
};
document.querySelectorAll('.time-pick').forEach((pick) => pick.addEventListener('change', () => syncTimePick(pick.dataset.timeFor)));
const toKoreanIso = (value) => value ? `${value.length === 16 ? `${value}:00` : value}+09:00` : '';

const openActivityForm = (activity = null) => {
  state.editingActivityId = activity?.activityId || null;
  elements.activityDialogTitle.textContent = activity ? '활동 수정' : '새 활동 등록';
  elements.activityForm.reset(); elements.activityFormMessage.textContent = '';
  elements.activityName.value = activity?.name || '';
  elements.activityType.value = activity?.type || 'VOLUNTEER';
  elements.activityDate.value = activity?.activityDate || '';
  setTimePick('activityStartTime', activity?.startTime || '10:00');
  elements.activityPlace.value = activity?.place || '';
  elements.activityMemberCapacity.value = activity?.memberCapacity ?? 20;
  elements.activityReporterCapacity.value = activity?.reporterCapacity ?? 2;
  elements.activityFee.value = activity?.fee ? String(activity.fee) : '';
  const openAt = toDateTimeLocal(activity?.memberOpenAt);
  $('activityMemberOpenDate').value = openAt.slice(0, 10);
  setTimePick('activityMemberOpenTime', openAt.slice(11, 16) || '22:00');
  elements.activityPublicStatus.value = activity?.publicStatus || 'PUBLIC';
  elements.activityMemberRecruitmentStatus.value = activity?.memberRecruitmentStatus || 'OPEN';
  elements.activityReporterRecruitmentStatus.value = activity?.reporterRecruitmentStatus || 'OPEN';
  $('activityHideNames').checked = activity?.hideNames === true;
  $('activityHideCount').checked = activity?.hideCount === true;
  paintActivityMedia(activity);
  elements.activityDialog.showModal(); elements.activityName.focus();
};

// ---------- 활동 수정 창의 [활동 사진] 칸: 폴더 잇기 · 드라이브에서 열기 · 사진 없이 내리기 (FN-S11 · S14) ----------
// 새 활동은 등록할 때 폴더가 만들어지므로 안내만 보인다. 여기 버튼은 [저장하기]와 따로, 누르는 즉시 반영된다.
const paintActivityMedia = (activity) => {
  $('activityMediaControls').classList.toggle('hidden', !activity);
  $('activityMediaNote').textContent = '';
  $('activityMediaHelp').textContent = !activity
    ? '등록하면 활동 아카이브에 ‘날짜 활동명’ 폴더가 자동으로 만들어져요.'
    : activity.driveFolderId ? '아카이브 폴더와 이어져 있어요. 다른 폴더로 바꾸려면 주소를 붙여 넣고 [폴더 잇기]를 눌러 주세요.'
    : '아직 폴더가 없어요. 첫 사진을 올릴 때 자동으로 만들어져요. 이미 만든 폴더가 있으면 주소를 붙여 넣어 주세요.';
  if (!activity) return;
  $('activityFolderUrl').value = activity.driveFolderId ? `https://drive.google.com/drive/folders/${activity.driveFolderId}` : '';
  const openLink = $('activityFolderOpen');
  openLink.classList.toggle('hidden', !activity.driveFolderId);
  if (activity.driveFolderId) openLink.href = `https://drive.google.com/drive/folders/${encodeURIComponent(activity.driveFolderId)}`; else openLink.removeAttribute('href');
  $('activityMediaWaive').textContent = activity.mediaWaived ? '기자단 목록에 다시 올리기' : '사진 없이 내리기';
};
const putActivityMedia = async (body, button) => {
  const activity = adminActivityById(state.editingActivityId);
  if (!activity) return;
  button.disabled = true; $('activityMediaNote').textContent = '처리하는 중이에요…';
  try {
    const data = await adminRequest(`/admin/activities/${encodeURIComponent(activity.activityId)}/media`, { method: 'PUT', body: JSON.stringify(body) });
    applyMediaChange(activity.activityId, data.media);
    paintActivityMedia(adminActivityById(activity.activityId));
    $('activityMediaNote').textContent = data.message;
  } catch (error) { $('activityMediaNote').textContent = error.message; }
  finally { button.disabled = false; }
};
$('activityFolderLink').addEventListener('click', (event) => putActivityMedia({ action: 'link', folderUrl: $('activityFolderUrl').value.trim() }, event.currentTarget));
$('activityMediaWaive').addEventListener('click', (event) => putActivityMedia({ action: 'waive', waived: adminActivityById(state.editingActivityId)?.mediaWaived !== true }, event.currentTarget));
$('activityFolderUrl').addEventListener('keydown', (event) => { if (event.key === 'Enter') { event.preventDefault(); $('activityFolderLink').click(); } });

// ---------- 설정 → 사진 아카이브: 올리기 창구(Apps Script) 주소 · 비밀값. 처음 한 번만 넣는다 ----------
// 이어진 뒤에는 입력 칸을 접어 둔다(바꿀 일이 거의 없다). [연결 값 보기 · 바꾸기]로 다시 편다.
const showArchiveForm = (open) => {
  $('archiveForm').classList.toggle('hidden', !open);
  $('archiveToggle').textContent = open ? '입력 칸 숨기기' : '연결 값 보기 · 바꾸기';
  $('archiveToggle').setAttribute('aria-expanded', String(open));
};
const paintArchiveStatus = (data) => {
  const connected = Boolean(data.url && data.hasSecret);
  $('archiveStatus').textContent = connected
    ? `드라이브와 이어져 있어요${data.season ? ` · 지금은 ${data.season}기 폴더에 담아요` : ''}${data.updatedAt ? ` · 마지막 저장 ${formatDateTime(new Date(data.updatedAt))}` : ''}`
    : '아직 이어지지 않았어요. 아래 두 칸을 넣고 저장해 주세요.';
  $('archiveToggle').classList.toggle('hidden', !connected); // 아직 안 이어졌으면 입력 칸을 늘 보여 준다
  showArchiveForm(!connected);
};
const loadArchiveSettings = async () => {
  $('archiveStatus').textContent = '불러오는 중…'; $('archiveMessage').textContent = '';
  try {
    const data = await adminRequest('/admin/media/settings');
    $('archiveUrl').value = data.url || '';
    $('archiveSecret').value = '';
    $('archiveSecret').placeholder = data.hasSecret ? '저장돼 있어요(바꿀 때만 적기)' : '';
    paintArchiveStatus(data);
  } catch (error) { $('archiveStatus').textContent = error.message; }
};
$('archiveToggle').addEventListener('click', () => showArchiveForm($('archiveForm').classList.contains('hidden')));
$('archiveForm').addEventListener('submit', async (event) => {
  event.preventDefault();
  const button = event.submitter;
  button.disabled = true; $('archiveMessage').textContent = '저장 중…';
  try {
    const data = await adminRequest('/admin/media/settings', { method: 'PUT', body: JSON.stringify({ url: $('archiveUrl').value.trim(), secret: $('archiveSecret').value.trim() }) });
    $('archiveSecret').value = ''; $('archiveSecret').placeholder = '저장돼 있어요(바꿀 때만 적기)';
    $('archiveMessage').textContent = ''; showToast(data.message);
    paintArchiveStatus(data); // 저장하면 입력 칸을 접는다
  } catch (error) { $('archiveMessage').textContent = error.message; }
  finally { button.disabled = false; }
});

const submitActivity = async (event) => {
  event.preventDefault();
  const button = event.submitter;
  button.disabled = true; button.textContent = '저장 중…'; elements.activityFormMessage.textContent = '';
  const body = {
    name: elements.activityName.value, type: elements.activityType.value,
    activityDate: elements.activityDate.value, startTime: elements.activityStartTime.value,
    place: elements.activityPlace.value, memberCapacity: Number(elements.activityMemberCapacity.value),
    reporterCapacity: Number(elements.activityReporterCapacity.value),
    memberOpenAt: toKoreanIso($('activityMemberOpenDate').value ? `${$('activityMemberOpenDate').value}T${$('activityMemberOpenTime').value}` : ''), publicStatus: elements.activityPublicStatus.value,
    memberRecruitmentStatus: elements.activityMemberRecruitmentStatus.value,
    reporterRecruitmentStatus: elements.activityReporterRecruitmentStatus.value,
    fee: elements.activityFee.value.trim() === '' ? 0 : Number(elements.activityFee.value),
    hideNames: $('activityHideNames').checked,
    hideCount: $('activityHideCount').checked
  };
  try {
    const editing = Boolean(state.editingActivityId);
    const path = editing ? `/admin/activities/${encodeURIComponent(state.editingActivityId)}` : '/admin/activities';
    const data = await adminRequest(path, { method: editing ? 'PUT' : 'POST', body: JSON.stringify(body) });
    elements.activityDialog.close(); showToast(data.message || '활동을 저장했습니다.');
    await Promise.all([loadAdminActivities(), loadActivities()]);
  } catch (error) { elements.activityFormMessage.textContent = error.message; }
  finally { button.disabled = false; button.textContent = '저장하기'; }
};

const openActivityDeleteForm = (activityId) => {
  const activity = adminActivityById(activityId);
  if (!activity) return;
  state.deletingActivityId = activityId;
  elements.activityDeleteForm.reset();
  const isReady = activity.publicStatus === 'PRIVATE'
    && activity.memberRecruitmentStatus === 'CLOSED'
    && activity.reporterRecruitmentStatus === 'CLOSED';
  elements.activityDeleteDescription.textContent = isReady
    ? `“${activity.name}” 활동을 영구 삭제하려면 아래에 활동명을 그대로 입력하세요.`
    : `먼저 “${activity.name}” 활동을 수정하여 비공개로 전환하고 일반 부원·기자단 모집을 모두 마감해야 합니다.`;
  elements.activityDeleteFormMessage.textContent = isReady
    ? ''
    : '현재 상태에서는 삭제할 수 없습니다. 이 창을 닫고 활동을 먼저 수정해 주세요.';
  elements.activityDeleteConfirmation.placeholder = activity.name;
  elements.activityDeleteDialog.showModal();
  elements.activityDeleteConfirmation.focus();
};

const submitActivityDelete = async (event) => {
  event.preventDefault();
  const button = event.submitter;
  const activity = adminActivityById(state.deletingActivityId);
  if (!activity) return;
  button.disabled = true;
  button.textContent = '삭제 중…';
  elements.activityDeleteFormMessage.textContent = '';
  try {
    const data = await adminRequest(`/admin/activities/${encodeURIComponent(activity.activityId)}`, {
      method: 'DELETE',
      body: JSON.stringify({ confirmationName: elements.activityDeleteConfirmation.value })
    });
    elements.activityDeleteDialog.close();
    state.deletingActivityId = null;
    showToast(data.message || '활동을 영구 삭제했습니다.');
    await Promise.all([loadAdminActivities(), loadAdminApplications(), loadActivities()]);
  } catch (error) {
    elements.activityDeleteFormMessage.textContent = error.message;
  } finally {
    button.disabled = false;
    button.textContent = '활동과 신청 기록 영구 삭제';
  }
};

// ---------- 임원진: 부원 명단 ----------
const membersState = { list: [], rows: [] };
// 010-1234-5678 · 01012345678 · 1234 5678 · 12345678 → '01012345678' (서버와 같은 규칙)
const normalizePhoneText = (value) => {
  let digits = String(value || '').replace(/\D/g, '');
  if (digits.startsWith('82')) digits = `0${digits.slice(2)}`;
  if (digits.length === 8) digits = `010${digits}`;
  return /^01[016789]\d{7,8}$/.test(digits) ? digits : null;
};
const parseMembersText = (text) => {
  const rows = []; const errors = [];
  String(text || '').split(/\r?\n/).forEach((line, index) => {
    const t = line.trim(); if (!t) return;
    let parts = t.split(/\t|,/).map((x) => x.trim()).filter(Boolean);
    if (parts.length === 1) { const m = t.match(/^(.*?)\s+([+\d][\d\s-]*)$/); parts = m ? [m[1], m[2]] : [t]; }
    if (index === 0 && parts[0] === '이름') return;
    const name = (parts[0] || '').normalize('NFKC').trim().replace(/\s+/g, ' ');
    const phone = normalizePhoneText(parts[1]);
    if (name.length < 2 || name.length > 30) errors.push(`${index + 1}번째 줄 "${t}": 이름을 확인해 주세요`);
    else if (!phone) errors.push(`${index + 1}번째 줄 "${t}": 전화번호를 읽을 수 없어요`);
    else rows.push({ name, phone });
  });
  const seen = new Map();
  rows.forEach((r) => seen.set(r.phone, (seen.get(r.phone) || 0) + 1));
  const dup = [...seen.values()].filter((n) => n > 1).length;
  if (dup) errors.push(`같은 번호가 두 번 이상 있는 경우 ${dup}건: 한 명만 올라가요`);
  return { rows, errors };
};
const renderMembersPreview = () => {
  const { rows, errors } = parseMembersText(elements.membersText.value);
  membersState.rows = rows;
  elements.membersUploadSubmit.disabled = rows.length === 0;
  elements.membersUploadSubmit.textContent = rows.length ? `${rows.length}명 올리기` : '올리기';
  elements.membersPreview.innerHTML = (rows.length || errors.length)
    ? `<p><strong>${rows.length}명</strong> 읽었어요${errors.length ? ` · <span class="members-error-count">${errors.length}줄은 확인 필요</span>` : ''}</p>${errors.length ? `<ul class="members-errors">${errors.slice(0, 10).map((e) => `<li>${escapeHtml(e)}</li>`).join('')}</ul>` : ''}`
    : '';
};
const formatShortDate = (value) => (value ? new Intl.DateTimeFormat('ko-KR', { year: '2-digit', month: 'numeric', day: 'numeric' }).format(new Date(value)) : '-');
const renderMembers = () => {
  const q = elements.membersSearch.value.trim();
  const list = q ? membersState.list.filter((m) => m.name.includes(q)) : membersState.list;
  const loggedIn = membersState.list.filter((m) => m.lastLoginAt).length;
  elements.membersMessage.textContent = membersState.list.length
    ? `전체 ${membersState.list.length}명 · 로그인해 본 사람 ${loggedIn}명${q ? ` · 찾은 사람 ${list.length}명` : ''}`
    : '아직 명단이 없어요. [명단 추가]나 [새 기수 명단 맞추기]로 시작해 주세요.';
  elements.membersBody.innerHTML = list.map((m) => `<tr>
    <td>${escapeHtml(m.name)}</td><td>${m.phoneLast4 ? `010-****-${escapeHtml(m.phoneLast4)}` : '-'}</td>
    <td class="members-1365">${m.id1365 ? `<span class="id1365-tag">${escapeHtml(m.id1365)}</span>` : '<span class="muted-text">미입력</span>'}</td>
    <td>${formatShortDate(m.lastLoginAt)}</td>
    <td class="members-actions"><button class="mini-button" type="button" data-edit-1365="${escapeHtml(m.memberId)}" data-name="${escapeHtml(m.name)}" data-current="${escapeHtml(m.id1365 || '')}">1365 수정</button><button class="mini-button" type="button" data-force-logout="${escapeHtml(m.memberId)}" data-name="${escapeHtml(m.name)}" ${m.lastLoginAt ? '' : 'disabled'}>로그인 끊기</button><button class="mini-button danger" type="button" data-member-remove="${escapeHtml(m.memberId)}" data-name="${escapeHtml(m.name)}">명단에서 빼기</button></td>
  </tr>`).join('');
};

// ---------- 새 기수 명단 맞추기: 신입(이름 · 번호) 추가 + 연임(이름) 유지 + 나머지는 명단에서 삭제 ----------
const syncState = { rows: [], keepLines: [], issues: [], resolved: new Map(), plan: null, seq: 0 };
// 카톡 이름 정리: 괄호 안 · 기수 숫자 · 이모지 · 기호를 떼고 공백 없이 비교
const compactName = (value) => String(value || '').normalize('NFKC')
  .replace(/\([^)]*\)|\[[^\]]*\]|\{[^}]*\}/g, ' ')
  .replace(/\d+\s*기수?/g, ' ')
  .replace(/[^\p{Script=Hangul}A-Za-z]/gu, '')
  .toLowerCase();
const parseKeepNames = (text) => {
  const seen = new Set(); const names = [];
  String(text || '').split(/[\r\n,]+/).forEach((raw) => {
    const label = raw.trim(); const key = compactName(label);
    if (!key || seen.has(key)) return;
    seen.add(key); names.push({ label, key });
  });
  return names;
};
const memberOptionLabel = (m) => `${m.name} (…${m.phoneLast4 || '????'})`;
const nameChips = (list) => (list.length
  ? `<ul class="sync-names">${list.map((m) => `<li>${escapeHtml(m.name)}${m.phoneLast4 ? `<small>…${escapeHtml(m.phoneLast4)}</small>` : ''}</li>`).join('')}</ul>`
  : '<p class="sync-none">없어요.</p>');
const renderSyncResult = () => {
  const box = $('membersSyncResult');
  const { issues, plan } = syncState;
  const open = issues.filter((it) => !syncState.resolved.has(it.label));
  const sorted = [...membersState.list].sort((a, b) => a.name.localeCompare(b.name, 'ko-KR'));
  const errors = syncState.parseErrors?.length ? `<ul class="members-errors">${syncState.parseErrors.slice(0, 10).map((e) => `<li>${escapeHtml(e)}</li>`).join('')}</ul>` : '';
  const issueHtml = issues.length ? `<section class="sync-block">
      <div class="sync-block-head"><h3>확인이 필요한 연임 이름</h3><span class="sync-pill ${open.length ? 'warn' : 'done'}">${open.length ? `${open.length}개 남음` : '모두 확인함'}</span></div>
      <ul class="sync-issues">${issues.map((it) => {
        const choices = it.candidates.length ? it.candidates : sorted;
        const cur = syncState.resolved.get(it.label) || '';
        return `<li class="${cur ? 'is-done' : ''}"><div class="sync-issue-text"><b>${escapeHtml(it.label)}</b><small>${it.candidates.length ? `같은 이름이 ${it.candidates.length}명 있어요` : '명단에서 이 이름을 못 찾았어요'}</small></div>
          <select data-sync-issue="${escapeHtml(it.label)}" aria-label="${escapeHtml(it.label)} 연결할 부원">
            <option value="" ${cur ? '' : 'selected'}>누구인지 골라 주세요</option>
            <option value="skip" ${cur === 'skip' ? 'selected' : ''}>연임 아님 · 무시</option>
            ${choices.map((m) => `<option value="${escapeHtml(m.memberId)}" ${cur === m.memberId ? 'selected' : ''}>${escapeHtml(memberOptionLabel(m))}</option>`).join('')}
          </select></li>`;
      }).join('')}</ul>
    </section>` : '';
  const ready = plan && !open.length;
  const result = plan ? `<section class="sync-block">
      <div class="sync-block-head"><h3>대조 결과</h3></div>
      <div class="sync-counts">
        <div class="sync-count"><b>${plan.add.length}</b><span>🆕 신입 추가</span></div>
        <div class="sync-count"><b>${plan.keep.length}</b><span>✅ 연임 유지</span></div>
        <div class="sync-count rest"><b>${plan.remove.length}</b><span>🗑️ 명단에서 삭제</span></div>
        <div class="sync-count ${open.length ? 'warn' : ''}"><b>${open.length}</b><span>⚠️ 확인 필요</span></div>
      </div>
      <details class="sync-details"><summary>🗑️ 삭제될 사람 ${plan.remove.length}명</summary>${nameChips(plan.remove)}</details>
      <details class="sync-details"><summary>🆕 신입 ${plan.add.length}명</summary>${nameChips(plan.add)}</details>
      <details class="sync-details"><summary>✅ 연임 ${plan.keep.length}명</summary>${nameChips(plan.keep)}</details>
    </section>
    <div class="sync-apply"><p>${ready ? '숫자를 확인하고 적용해 주세요.' : '⚠️ 확인이 필요한 이름을 먼저 골라 주세요.'}</p><button class="primary-button" id="membersSyncApply" type="button" ${ready ? '' : 'disabled'}>이대로 적용</button></div>` : '';
  box.innerHTML = `${errors}${issueHtml}${result}`;
};
const keepIdsNow = () => {
  const ids = new Set(syncState.keepMatched);
  syncState.resolved.forEach((v) => { if (v && v !== 'skip') ids.add(v); });
  return [...ids];
};
const refreshSyncPlan = async () => {
  const seq = ++syncState.seq;
  try {
    const plan = await adminRequest('/admin/members/sync', { method: 'POST', body: JSON.stringify({ add: syncState.rows, keepIds: keepIdsNow(), dryRun: true }) });
    if (seq !== syncState.seq) return;
    syncState.plan = plan;
  } catch (error) {
    if (seq !== syncState.seq) return;
    syncState.plan = null;
    syncState.parseErrors = [...(syncState.parseErrors || []), error.message];
  }
  renderSyncResult();
};
const checkMembersSync = async (event) => {
  event.preventDefault();
  const button = $('membersSyncCheck');
  button.disabled = true; button.textContent = '대조하는 중…';
  try {
    const data = await adminRequest('/admin/members');
    membersState.list = data.members || []; renderMembers();
    const parsed = parseMembersText($('membersSyncNew').value);
    syncState.rows = parsed.rows; syncState.parseErrors = parsed.errors;
    const newcomerKeys = new Set(parsed.rows.map((r) => compactName(r.name)));
    syncState.keepMatched = []; syncState.issues = []; syncState.resolved = new Map(); syncState.plan = null;
    parseKeepNames($('membersSyncKeep').value).forEach(({ label, key }) => {
      const hits = membersState.list.filter((m) => compactName(m.name) === key);
      if (hits.length === 1) syncState.keepMatched.push(hits[0].memberId);
      else if (hits.length === 0 && newcomerKeys.has(key)) { /* 신입 명단에 같은 이름이 있으면 거기서 처리 */ }
      else syncState.issues.push({ label, candidates: hits });
    });
    if (!syncState.rows.length && !syncState.keepMatched.length && !syncState.issues.length) {
      syncState.parseErrors.push('신입이나 연임 명단을 넣어 주세요.'); renderSyncResult(); return;
    }
    await refreshSyncPlan();
  } catch (error) {
    $('membersSyncResult').innerHTML = `<p class="form-message">${escapeHtml(error.message)}</p>`;
  } finally { button.disabled = false; button.textContent = '대조하기'; }
};
const applyMembersSync = async () => {
  const plan = syncState.plan; if (!plan) return;
  const ok = window.confirm(`🆕 신입 ${plan.add.length}명 추가 · ✅ 연임 ${plan.keep.length}명 유지 · 🗑️ ${plan.remove.length}명 명단에서 삭제할까요?\n삭제된 사람은 바로 로그아웃돼요. 신청 기록은 남고, 같은 번호로 다시 올리면 이어져요.`);
  if (!ok) return;
  const button = $('membersSyncApply'); button.disabled = true; button.textContent = '적용하는 중…';
  try {
    const r = await adminRequest('/admin/members/sync', { method: 'POST', body: JSON.stringify({ add: syncState.rows, keepIds: keepIdsNow(), expectRemove: plan.remove.length }) });
    showToast(`신입 ${r.added}명 추가 · 연임 ${r.kept}명 유지 · ${r.removed}명 삭제했어요.`);
    $('membersSyncNew').value = ''; $('membersSyncKeep').value = '';
    Object.assign(syncState, { rows: [], issues: [], resolved: new Map(), plan: null, parseErrors: [] });
    $('membersSyncResult').innerHTML = ''; $('membersSyncForm').classList.add('hidden');
    await loadMembers();
  } catch (error) {
    showToast(error.message);
    button.disabled = false; button.textContent = '이대로 적용';
  }
};
const loadMembers = async () => {
  elements.membersMessage.textContent = '명단을 불러오는 중이에요.';
  try {
    const data = await adminRequest('/admin/members');
    membersState.list = data.members || [];
    renderMembers();
  } catch (error) { elements.membersMessage.textContent = error.message; }
};
const submitMembersUpload = async (event) => {
  event.preventDefault();
  if (!membersState.rows.length) return;
  const button = elements.membersUploadSubmit;
  button.disabled = true; button.textContent = '올리는 중…';
  try {
    const data = await adminRequest('/admin/members', { method: 'POST', body: JSON.stringify({ rows: membersState.rows }) });
    showToast(`새로 ${data.added}명 추가 · 이미 있던 ${data.existing}명은 그대로 뒀어요.`);
    elements.membersText.value = ''; renderMembersPreview();
    elements.membersUploadForm.classList.add('hidden');
    await loadMembers();
  } catch (error) { elements.membersPreview.innerHTML = `<p class="form-message">${escapeHtml(error.message)}</p>`; }
  finally { button.disabled = membersState.rows.length === 0; if (!membersState.rows.length) button.textContent = '올리기'; }
};

const ADMIN_TITLES = { applications: '신청자 관리', activities: '활동 관리', members: '명단', monthly: '활동 횟수 · MVP', payment: '회비 계좌', archive: '사진 아카이브', season: '기수 리셋', trend: '기수별 추이' };
const setAdminTitle = (title) => { const h = $('adminPageTitle'); if (h) h.textContent = title; document.title = `${title} · HI-HIGH 임원진`; };
// 임원진 메뉴 열고 닫기(폰)
const setAdminMenu = (open) => {
  $('adminSide')?.classList.toggle('open', open);
  const scrim = $('adminScrim'); if (scrim) scrim.hidden = !open;
  $('adminMenuButton')?.setAttribute('aria-expanded', String(open));
};
// ---------- 기수 리셋: 엑셀 백업(파일 3개) → '리셋' 적기 → 지난 활동 · 신청 · 보정 삭제 ----------
const seasonState = { backupDone: false, preview: null };
const downloadCsv = (fileName, headers, rows) => {
  const csv = `\uFEFF${[headers, ...rows].map((r) => r.map(csvCell).join(',')).join('\r\n')}`;
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url; link.download = fileName; document.body.append(link); link.click(); link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};
const paintSeasonButton = () => {
  const ready = seasonState.backupDone && $('seasonConfirmInput').value.trim() === '리셋';
  $('seasonResetButton').disabled = !ready;
};
const loadSeasonPreview = async () => {
  seasonState.backupDone = false; $('seasonConfirmInput').value = ''; paintSeasonButton();
  $('seasonMessage').textContent = '지울 개수를 세는 중이에요…';
  try {
    const p = await adminRequest('/admin/season/reset', { method: 'POST', body: JSON.stringify({ dryRun: true }) });
    seasonState.preview = p;
    $('seasonCountActivities').textContent = p.activities; $('seasonCountApplications').textContent = p.applications;
    $('seasonCountAdjustments').textContent = p.adjustments; $('seasonCountKeep').textContent = p.keepActivities;
    $('seasonNow').textContent = p.season ? `현재는 ${p.season}기입니다. 리셋하면 ${p.nextSeason}기로 넘어가고, 활동 사진은 아카이브의 ${p.nextSeason}기 폴더에 담겨요.` : '';
    $('seasonMessage').textContent = `${p.today} 기준이에요. 먼저 [백업 받기]를 눌러 주세요.`;
  } catch (error) { $('seasonMessage').textContent = error.message; }
};
const backupSeason = async () => {
  const button = $('seasonBackupButton'); button.disabled = true; button.textContent = '파일 만드는 중…';
  try {
    const day = new Date().toISOString().slice(0, 10);
    const [acts, totals] = await Promise.all([adminRequest('/admin/activities'), adminRequest('/admin/stats/monthly?mode=total'), loadNameTags()]);
    const activities = acts.activities || [];
    const actById = new Map(activities.map((a) => [a.activityId, a]));
    const applications = []; let nextToken = '';
    do {
      const q = new URLSearchParams({ limit: '100' }); if (nextToken) q.set('nextToken', nextToken);
      const d = await adminRequest(`/admin/applications?${q}`); applications.push(...(d.applications || [])); nextToken = d.nextToken || '';
    } while (nextToken);
    downloadCsv(`기수백업_활동_${day}.csv`, ['활동 ID', '활동명', '종류', '날짜', '시작', '장소', '일반 정원', '기자단 정원', '확정(일반)', '확정(기자단)', '상태'],
      activities.map((a) => [a.activityId, a.name, typeLabel(a.type), a.activityDate, a.startTime, a.place, a.memberCapacity, a.reporterCapacity, a.confirmedCount || 0, a.reporterCount || 0, a.activityStatus === 'CANCELLED' ? '활동 취소' : '진행']));
    downloadCsv(`기수백업_신청자_${day}.csv`, ['활동명', '날짜', '구분', '이름', '전화 뒤 4자리', '1365 아이디', '상태', '출석', '접수 시각'],
      applications.map((a) => { const act = actById.get(a.activityId); return [act?.name || a.activityId, act?.activityDate || '', roleLabel(a.applicantRole), a.name, phoneLast4Of(a), id1365Of(a), statusLabel(a.status), a.status === 'CONFIRMED' ? attendanceLabel(a.attendanceStatus) : '-', a.createdAt || '']; }));
    downloadCsv(`기수백업_누적참여횟수_${day}.csv`, ['순위', '이름', '전화 뒤 4자리', '참여 횟수', '사이트 기록', '수동 보정'],
      (totals.leaderboard || []).map((p) => [p.rank, p.name, phoneLast4Of(p), p.count, p.siteCount ?? p.count, p.manualCount ?? 0]));
    seasonState.backupDone = true; paintSeasonButton();
    $('seasonMessage').textContent = `백업 파일 3개를 내려받았어요(활동 ${activities.length}개 · 신청 ${applications.length}건). 확인 칸에 '리셋'을 적으면 버튼이 눌려요.`;
  } catch (error) { $('seasonMessage').textContent = error.message || '백업을 만들지 못했어요.'; }
  finally { button.disabled = false; button.textContent = '백업 받기'; }
};
const resetSeason = async () => {
  const p = seasonState.preview;
  if (!window.confirm(`${p?.season ? `현재는 ${p.season}기입니다. ${p.nextSeason}기로 가는 거 맞나요?\n\n` : ''}지난 활동 ${p?.activities ?? '?'}개와 신청 기록 ${p?.applications ?? '?'}건, 보정 ${p?.adjustments ?? '?'}건을 지울까요?\n모든 부원 나무가 씨앗부터 다시 시작해요. 되돌릴 수 없어요.`)) return;
  const button = $('seasonResetButton'); button.disabled = true; button.textContent = '지우는 중…';
  try {
    const r = await adminRequest('/admin/season/reset', { method: 'POST', body: JSON.stringify({ confirm: $('seasonConfirmInput').value.trim(), backupConfirmed: seasonState.backupDone, ...(p?.season ? { fromSeason: p.season } : {}) }) });
    showToast(r.message);
    await Promise.all([loadAdminActivities(), loadAdminApplications(), loadActivities()]);
    await loadSeasonPreview();
    $('seasonMessage').textContent = r.message;
  } catch (error) { $('seasonMessage').textContent = error.message; button.textContent = '기수 리셋'; paintSeasonButton(); }
  finally { button.textContent = '기수 리셋'; }
};
$('seasonBackupButton').addEventListener('click', backupSeason);
$('seasonConfirmInput').addEventListener('input', paintSeasonButton);
$('seasonResetButton').addEventListener('click', resetSeason);

// ───── 회비 계좌(임원진 설정 탭) ─────
const PAY_BANKS = ['카카오뱅크', '토스뱅크', '케이뱅크', 'KB국민', '신한', '우리', '하나', 'NH농협', 'IBK기업', 'SC제일', '새마을금고', '우체국', '신협', '수협', '부산', '대구', '경남', '광주', '전북', '제주'];
$('paymentBanks').innerHTML = PAY_BANKS.map((b) => `<option value="${escapeHtml(b)}"></option>`).join('');
const paintPaymentPreview = () => {
  const bank = $('paymentBank').value.trim(); const no = $('paymentAccountNo').value.trim(); const holder = $('paymentHolder').value.trim();
  $('paymentPreview').innerHTML = bank || no || holder
    ? `<span>부원에게 이렇게 보여요</span><strong>${escapeHtml(bank || '은행')} ${escapeHtml(no || '계좌번호')}</strong><small>예금주 ${escapeHtml(holder || '—')}</small>`
    : '<span>아직 등록된 계좌가 없어요. 회비가 있는 활동에 신청하면 "계좌가 아직 없어요"라고 보여요.</span>';
};
const fillPaymentForm = (account) => {
  $('paymentBank').value = account?.bank || ''; $('paymentAccountNo').value = account?.accountNo || ''; $('paymentHolder').value = account?.holder || '';
  paintPaymentPreview();
};
const loadPaymentAccount = async () => {
  $('paymentMessage').textContent = '불러오는 중…';
  try { const data = await adminRequest('/admin/payment/account'); fillPaymentForm(data.account); $('paymentMessage').textContent = data.account?.updatedAt ? `마지막 저장 ${formatDateTime(new Date(data.account.updatedAt))}` : ''; }
  catch (error) { $('paymentMessage').textContent = error.message; }
};
const savePaymentAccount = async (body, button) => {
  button.disabled = true; $('paymentMessage').textContent = '저장 중…';
  try { const data = await adminRequest('/admin/payment/account', { method: 'PUT', body: JSON.stringify(body) }); fillPaymentForm(data.account); $('paymentMessage').textContent = data.message; showToast(data.message); paymentCache = undefined; }
  catch (error) { $('paymentMessage').textContent = error.message; }
  finally { button.disabled = false; }
};
$('paymentForm').addEventListener('input', paintPaymentPreview);
$('paymentForm').addEventListener('submit', (event) => {
  event.preventDefault();
  savePaymentAccount({ bank: $('paymentBank').value, accountNo: $('paymentAccountNo').value, holder: $('paymentHolder').value }, event.submitter);
});
$('paymentClearButton').addEventListener('click', (event) => {
  if (!window.confirm('회비 계좌를 지울까요? 지우면 부원에게 계좌 안내가 나오지 않아요.')) return;
  savePaymentAccount({ bank: '', accountNo: '', holder: '' }, event.currentTarget);
});


// ---------- 기수별 신청 추이 (임원진) ----------
// 막대 하나 = 한 기수의 신청 건수. 지난 기수는 리셋 때 저장한 값, 이번 기수(진하게)는 지금까지 쌓인 값.
const renderSeasonTrend = (data) => {
  trendData = data;
  const rows = [...(data.history || []).filter((r) => r.season < data.season), { season: data.season, total: data.current, live: true }].slice(-8);
  const prev = rows.length > 1 ? rows[rows.length - 2] : null;
  const pct = prev && prev.total > 0 ? Math.round((data.current / prev.total) * 100) : null;
  $('trendSummary').innerHTML = `<b>${data.season}기 진행 중 ${data.current.toLocaleString('ko-KR')}건</b>${prev ? ` · ${prev.season}기 ${prev.total.toLocaleString('ko-KR')}건${pct !== null ? `의 ${pct}%` : ''}` : ' · 지난 기수 숫자가 아직 없어요'}`;
  // 그래프 폭 = 실제 칸 폭(글자가 폰에서 작아지지 않게 viewBox 를 화면 px 와 같게)
  const W = Math.max(280, Math.round($('trendChart').clientWidth || 640)); const H = W < 480 ? 220 : 260; const top = 30; const bottom = 34; const side = 12;
  const max = Math.max(1, ...rows.map((r) => r.total));
  const slot = (W - side * 2) / rows.length;
  const bw = Math.min(64, slot * 0.56);
  const y = (v) => top + (H - top - bottom) * (1 - v / max);
  const bars = rows.map((r, i) => {
    const cx = side + slot * i + slot / 2; const yy = y(r.total); const h = Math.max(2, H - bottom - yy);
    const label = `${r.season}기 ${r.total.toLocaleString('ko-KR')}건${r.live ? ' (진행 중)' : ''}`;
    return `<g class="${r.live ? 'live' : ''}"><title>${escapeHtml(label)}</title>
      <path d="M${cx - bw / 2},${H - bottom} v${-(h - 4)} q0,-4 4,-4 h${bw - 8} q4,0 4,4 v${h - 4} z" class="trend-bar" />
      <text x="${cx}" y="${yy - 8}" class="trend-value">${r.total.toLocaleString('ko-KR')}</text>
      <text x="${cx}" y="${H - bottom + 20}" class="trend-label">${r.season}기${r.live ? ' · 진행 중' : ''}</text></g>`;
  }).join('');
  $('trendChart').innerHTML = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="기수별 신청 건수 막대그래프" preserveAspectRatio="xMidYMid meet">
    <line x1="${side}" x2="${W - side}" y1="${H - bottom}" y2="${H - bottom}" class="trend-axis" />${bars}</svg>`;
  $('trendTable').textContent = rows.map((r) => `${r.season}기 ${r.total}건${r.live ? '(진행 중)' : ''}`).join(', ');
  $('trendSeason').max = String(data.season - 1);
  if (!$('trendSeason').value) $('trendSeason').value = String(Math.max(1, data.season - 1));
};
let trendData = null;
window.addEventListener('resize', () => { if (trendData && !$('adminTrendPanel').classList.contains('hidden')) renderSeasonTrend(trendData); });
const loadSeasonTrend = async () => {
  $('trendMessage').textContent = '불러오는 중이에요.';
  try { renderSeasonTrend(await adminRequest('/admin/season/stats')); $('trendMessage').textContent = ''; }
  catch (error) { $('trendMessage').textContent = error.message; }
};
$('trendForm').addEventListener('submit', async (event) => {
  event.preventDefault();
  const raw = $('trendTotal').value.trim();
  const button = event.submitter; if (button) button.disabled = true;
  try {
    const data = await adminRequest('/admin/season/stats', { method: 'PUT', body: JSON.stringify({ season: Number($('trendSeason').value), total: raw === '' ? null : Number(raw) }) });
    renderSeasonTrend(data); $('trendTotal').value = ''; $('trendMessage').textContent = data.message || '저장했어요.';
  } catch (error) { $('trendMessage').textContent = error.message; }
  finally { if (button) button.disabled = false; }
});
const switchAdminTab = (tab) => {
  setAdminTitle(ADMIN_TITLES[tab] || '임원진 관리');
  setAdminMenu(false);
  window.scrollTo({ top: 0 });
  document.querySelectorAll('[data-admin-tab]').forEach((button) => button.classList.toggle('active', button.dataset.adminTab === tab));
  elements.adminApplicationsPanel.classList.toggle('hidden', tab !== 'applications');
  elements.adminActivitiesPanel.classList.toggle('hidden', tab !== 'activities');
  elements.adminMonthlyPanel.classList.toggle('hidden', tab !== 'monthly');
  elements.adminMembersPanel.classList.toggle('hidden', tab !== 'members');
  $('adminSeasonPanel').classList.toggle('hidden', tab !== 'season');
  $('adminPaymentPanel').classList.toggle('hidden', tab !== 'payment');
  $('adminArchivePanel').classList.toggle('hidden', tab !== 'archive');
  $('adminTrendPanel').classList.toggle('hidden', tab !== 'trend');
  if (tab === 'trend') loadSeasonTrend();
  if (tab === 'payment') loadPaymentAccount();
  if (tab === 'archive') loadArchiveSettings();
  if (tab === 'season') loadSeasonPreview();
  if (tab === 'monthly') loadMonthlyStats();
  if (tab === 'members') loadMembers();
};

elements.roleFilters.addEventListener('click', (event) => { const role = event.target.closest('[data-role]')?.dataset.role; if (role) { state.selectedRole = role; setActiveFilter(elements.roleFilters, role, 'role'); renderActivities(); } });
elements.typeFilters.addEventListener('click', (event) => { const type = event.target.closest('[data-type]')?.dataset.type; if (type) { state.selectedType = type; setActiveFilter(elements.typeFilters, type, 'type'); renderActivities(); } });
const onActivityClick = (event) => {
  const mediaId = event.target.closest('[data-media]')?.dataset.media;
  if (mediaId) { const a = publicActivityById(mediaId); if (a) media.open(a); return; }
  const payId = event.target.closest('[data-pay]')?.dataset.pay;
  if (payId) { const a = publicActivityById(payId); if (a) openPayment(a); return; }
  const applyId = event.target.closest('[data-apply]')?.dataset.apply;
  const rosterId = event.target.closest('[data-roster]')?.dataset.roster;
  const cancelBtn = event.target.closest('[data-cancel]');
  const cancelId = cancelBtn?.dataset.cancel;
  if (cancelBtn?.dataset.cancelRole && cancelBtn.dataset.cancelRole !== state.selectedRole) {
    state.selectedRole = cancelBtn.dataset.cancelRole;
    setActiveFilter(elements.roleFilters, state.selectedRole, 'role');
  }
  if (applyId) openApplication(applyId);
  if (rosterId) openRoster(rosterId);
  if (cancelId) openCancellation(cancelId);
};
elements.activityList.addEventListener('click', onActivityClick);
elements.myActivitiesList.addEventListener('click', (event) => {
  const id = event.target.closest('[data-my-media]')?.dataset.myMedia;
  const item = id && dash.items.find((i) => i.activityId === id);
  if (item) media.open(item);
});
$('homeActivityList').addEventListener('click', onActivityClick);
$('homeTypeFilters').addEventListener('click', (event) => { const t = event.target.closest('[data-type]')?.dataset.type; if (t) { dash.homeType = t; setActiveFilter($('homeTypeFilters'), t, 'type'); renderActivities(); } });
elements.memberView.addEventListener('click', (event) => {
  const go = event.target.closest('[data-go]')?.dataset.go;
  const nav = event.target.closest('[data-view]')?.dataset.view;
  const proxy = event.target.closest('[data-proxy]')?.dataset.proxy;
  if (go || nav) setView(go || nav);
  if (proxy) { setMenu(false); setUserMenu(false); document.getElementById(proxy)?.click(); }
});
$('userMenuButton').addEventListener('click', (event) => { event.stopPropagation(); setUserMenu($('userMenu').hidden); });
document.addEventListener('click', (event) => { if (!$('userMenu').hidden && !event.target.closest('#userMenu')) setUserMenu(false); });
document.addEventListener('keydown', (event) => { if (event.key === 'Escape') setUserMenu(false); });
// 폰 · 나의 활동: 열매 고르기와 성장 단계는 눌렀을 때만 펼친다
// 이스터에그: 나의 활동의 나무 그림을 빠르게 두 번 누르면 미니게임(게임 코드는 이때 처음 받는다)
let lastArtTap = 0;
const openSecretGames = async () => {
  try {
    const { openGames } = await import('./games/shell.js');
    openGames({
      get: (path) => memberRequest(path),
      post: (path, body) => memberRequest(path, { method: 'POST', body: JSON.stringify(body) }),
      // 게임 중 주운 깃털 상자: 상자 수만 바로 올리고, [지금 열기]면 상자 창으로
      onBox: (kind) => {
        if (dash.bird && kind === 'found') { dash.bird = { ...dash.bird, boxes: (dash.bird.boxes || 0) + 1 }; renderTrees(dash.count); renderTree(dash.count); }
        if (kind === 'open') openBoxDialog();
      }
    });
  } catch { showToast('게임을 불러오지 못했어요. 잠시 후 다시 해 주세요.'); }
};
$('dashTree').addEventListener('click', (event) => {
  if (!event.target.closest('.bs-stage')) return;
  const now = Date.now();
  if (now - lastArtTap < 450) { lastArtTap = 0; openSecretGames(); } else lastArtTap = now;
});
$('dashTree').addEventListener('click', (event) => {
  if (!event.target.closest('[data-my-extras]')) return;
  dash.extrasOpen = !dash.extrasOpen;
  document.querySelector('[data-panel="my"]').classList.toggle('extras-open', dash.extrasOpen);
  renderTrees(dash.count);
});
$('appMenuButton').addEventListener('click', () => setMenu(!$('appSide').classList.contains('open')));
$('appScrim').addEventListener('click', () => setMenu(false));
document.addEventListener('keydown', (event) => { if (event.key === 'Escape' && $('appSide').classList.contains('open')) setMenu(false); });
$('forestTabs').addEventListener('click', (event) => { const t = event.target.closest('[data-forest-tab]')?.dataset.forestTab; if (t) { dash.forestTab = t; renderForest(); } });
$('sideTrees').innerHTML = sceneSvg(240, 150);
// 홈 '하이하이 랭킹' 카드: 새 대신 1 · 2 · 3등 시상대 그림(2026-11-21, 새가 여러 마리 겹쳐 보여서)
$('homeForestArt').innerHTML = `<svg class="podium-art" viewBox="0 0 240 132" role="img" aria-label="1등 2등 3등 시상대">
  <path d="M120 10l7 9 10-6-3 14h-28l-3-14 10 6z" fill="#E7B53C" stroke="#B7862A" stroke-width="2" stroke-linejoin="round"/>
  <circle cx="120" cy="9" r="2.6" fill="#E7B53C"/>
  <rect x="86" y="36" width="68" height="94" rx="8" fill="#F2D27A"/><rect x="86" y="36" width="68" height="12" rx="6" fill="#F7E2A4"/>
  <rect x="16" y="62" width="68" height="68" rx="8" fill="#DCE3DE"/><rect x="16" y="62" width="68" height="12" rx="6" fill="#EDF1EE"/>
  <rect x="156" y="78" width="68" height="52" rx="8" fill="#EBC7A7"/><rect x="156" y="78" width="68" height="12" rx="6" fill="#F4DCC6"/>
  <g font-family="Fredoka, 'Noto Sans KR', sans-serif" font-weight="700" text-anchor="middle"><text x="120" y="96" font-size="36" fill="#9A6B12">1</text><text x="50" y="110" font-size="30" fill="#6E7A72">2</text><text x="190" y="118" font-size="26" fill="#9A5E33">3</text></g>
  <path d="M8 130h224" stroke="#D9CDB8" stroke-width="3" stroke-linecap="round"/>
</svg>`;
renderStageGuides();
elements.adminActivitiesList.addEventListener('click', (event) => {
  const mediaAdminId = event.target.closest('[data-media-admin]')?.dataset.mediaAdmin;
  if (mediaAdminId) { const a = adminActivityById(mediaAdminId); if (a) media.open(a, { admin: true }); return; }
  const editId = event.target.closest('[data-edit-activity]')?.dataset.editActivity;
  const cancelId = event.target.closest('[data-cancel-activity]')?.dataset.cancelActivity;
  const deleteId = event.target.closest('[data-delete-activity]')?.dataset.deleteActivity;
  if (editId) openActivityForm(adminActivityById(editId));
  if (cancelId) toggleActivityCancellation(cancelId);
  if (deleteId) openActivityDeleteForm(deleteId);
});
elements.adminApplicationsBody.addEventListener('click', (event) => {
  const cancelApplicationId = event.target.closest('[data-cancel-application]')?.dataset.cancelApplication;
  if (cancelApplicationId) {
    cancelApplicationAsAdmin(cancelApplicationId);
    return;
  }

  const replacementId = event.target.closest('[data-assign-replacement]')?.dataset.assignReplacement;
  if (replacementId) {
    openReplacementForm(replacementId);
    return;
  }

  const editNameId = event.target.closest('[data-edit-application-name]')?.dataset.editApplicationName;
  if (editNameId) editApplicationName(editNameId);
});
elements.adminApplicationsBody.addEventListener('change', (event) => {
  const select = event.target.closest('[data-attendance-application]');
  if (select) updateAttendance(select.dataset.attendanceApplication, select.value, select);
});
document.querySelectorAll('[data-close-dialog]').forEach((button) => button.addEventListener('click', () => document.getElementById(button.dataset.closeDialog).close()));
document.querySelector('.admin-tabs').addEventListener('click', (event) => { const tab = event.target.closest('[data-admin-tab]')?.dataset.adminTab; if (tab) switchAdminTab(tab); });
elements.applicationForm.addEventListener('submit', submitApplication);
elements.cancelForm.addEventListener('submit', submitCancellation);
elements.activityForm.addEventListener('submit', submitActivity);
elements.activityDeleteForm.addEventListener('submit', submitActivityDelete);
elements.replacementForm.addEventListener('submit', submitReplacement);
elements.newPasswordForm.addEventListener('submit', submitNewPassword);
elements.cancelNewPasswordButton.addEventListener('click', cancelNewPassword);
elements.newActivityButton.addEventListener('click', () => openActivityForm());
elements.refreshActivitiesButton.addEventListener('click', loadActivities);
watchRefreshSpam(elements.refreshActivitiesButton); // 이스터에그: 연타하면 화난 새 "그만."
elements.adminOpenButton.addEventListener('click', openAdminView);
elements.backToMemberButton.addEventListener('click', closeAdminView);
$('adminLoginBackButton')?.addEventListener('click', closeAdminView);
$('adminMenuButton')?.addEventListener('click', () => setAdminMenu(!$('adminSide').classList.contains('open')));
$('adminScrim')?.addEventListener('click', () => setAdminMenu(false));
// 폰 메뉴 서랍 맨 아래 버튼: 위쪽 같은 버튼을 대신 누른다
document.querySelectorAll('[data-admin-proxy]').forEach((b) => b.addEventListener('click', () => { setAdminMenu(false); $(b.dataset.adminProxy)?.click(); }));
// 알림 설정(addon이 메뉴에 넣는 버튼)을 누르면 제목도 바꾸고 폰 메뉴를 닫는다
$('adminSide')?.addEventListener('click', (event) => {
  if (event.target.closest('[data-addon-tab]')) { setAdminTitle('알림 설정'); setAdminMenu(false); }
  if (event.target.closest('#adminChangePasswordButton')) setAdminMenu(false);
});
elements.homeButton.addEventListener('click', closeAdminView);
elements.adminLoginForm.addEventListener('submit', loginAdmin);
elements.adminRefreshButton.addEventListener('click', loadAdminApplications);
elements.exportCsvButton.addEventListener('click', exportApplicationsCsv);
elements.monthlyStatsRefreshButton.addEventListener('click', loadMonthlyStats);
elements.monthlyStatsCsvButton.addEventListener('click', exportMonthlyStatsCsv);
elements.monthlyStatsMonth.addEventListener('change', loadMonthlyStats);
elements.statsMode.addEventListener('change', () => {
  const total = elements.statsMode.value === 'total';
  elements.statsMonthField.classList.toggle('hidden', total);
  elements.statsStartField.classList.toggle('hidden', !total);
  elements.statsEndField.classList.toggle('hidden', !total);
  elements.adjustmentsPanel.classList.toggle('hidden', !total);
  loadMonthlyStats();
});
let pendingAdjustmentId = null;
elements.adjustmentForm.addEventListener('input', () => { pendingAdjustmentId = null; });
elements.adjustmentForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const button = elements.adjustmentForm.querySelector('button[type="submit"]');
  if (button.disabled) return;
  const form = new FormData(elements.adjustmentForm);
  pendingAdjustmentId ||= crypto.randomUUID();
  button.disabled = true;
  elements.adjustmentMessage.textContent = '';
  try {
    const data = await adminRequest('/admin/stats/adjustments', { method: 'POST', body: JSON.stringify({ adjustmentId: pendingAdjustmentId, name: form.get('name'), activityDate: form.get('activityDate'), count: Number(form.get('count')), reason: form.get('reason') }) });
    elements.adjustmentMessage.textContent = data.message;
    elements.adjustmentForm.reset();
    pendingAdjustmentId = null;
    await loadMonthlyStats();
  } catch (error) { elements.adjustmentMessage.textContent = error.message; }
  finally { button.disabled = false; }
});
elements.adjustmentBody.addEventListener('click', async (event) => {
  const button = event.target.closest('[data-cancel-adjustment]');
  if (!button || button.disabled) return;
  if (!window.confirm('이 보정 기록을 취소하시겠습니까? 누적 횟수에서 해당 보정이 제외됩니다.')) return;
  button.disabled = true;
  try {
    const data = await adminRequest('/admin/stats/adjustments', { method: 'DELETE', body: JSON.stringify({ adjustmentId: button.dataset.cancelAdjustment }) });
    showToast(data.message);
    await loadMonthlyStats();
  } catch (error) { showToast(error.message); button.disabled = false; }
});
elements.adminActivityFilter.addEventListener('change', loadAdminApplications);
elements.adminStatusFilter.addEventListener('change', loadAdminApplications);
elements.adminRoleFilter.addEventListener('change', loadAdminApplications);
elements.adminChangePasswordButton.addEventListener('click', openChangePassword);
elements.memberPhoneForm.addEventListener('submit', submitMemberPhone);
elements.memberPhone.addEventListener('input', onPhoneInput);
document.getElementById('gateAdminButton')?.addEventListener('click', () => elements.adminOpenButton.click());
elements.myActivitiesButton.addEventListener('click', openMyActivities);
$('dashMyTabs').addEventListener('click', (event) => { const t = event.target.closest('[data-my-tab]')?.dataset.myTab; if (t) { dash.tab = t; renderDashMy(); } });
elements.myActivitiesFilters.addEventListener('click', (event) => { const f = event.target.closest('[data-my-filter]')?.dataset.myFilter; if (f) { myState.filter = f; renderMyActivities(); } });
elements.memberLogoutButton.addEventListener('click', () => { clearMemberToken(); state.activities = []; elements.activityList.innerHTML = ''; $('homeActivityList').innerHTML = ''; dash.items = []; dash.byActivity = new Map(); dash.forest = null; history.replaceState(null, '', location.pathname); showMemberGate(); showToast('로그아웃했어요.'); });
elements.membersUploadToggle.addEventListener('click', () => { $('membersSyncForm').classList.add('hidden'); elements.membersUploadForm.classList.toggle('hidden'); if (!elements.membersUploadForm.classList.contains('hidden')) elements.membersText.focus(); });
elements.membersUploadCancel.addEventListener('click', () => elements.membersUploadForm.classList.add('hidden'));
elements.membersText.addEventListener('input', renderMembersPreview);
elements.membersUploadForm.addEventListener('submit', submitMembersUpload);
elements.membersSearch.addEventListener('input', renderMembers);
$('membersSyncToggle').addEventListener('click', () => { const f = $('membersSyncForm'); f.classList.toggle('hidden'); elements.membersUploadForm.classList.add('hidden'); if (!f.classList.contains('hidden')) $('membersSyncNew').focus(); });
$('membersSyncCancel').addEventListener('click', () => $('membersSyncForm').classList.add('hidden'));
$('membersSyncForm').addEventListener('submit', checkMembersSync);
$('membersSyncResult').addEventListener('change', (event) => {
  const sel = event.target.closest('[data-sync-issue]'); if (!sel) return;
  if (sel.value) syncState.resolved.set(sel.dataset.syncIssue, sel.value); else syncState.resolved.delete(sel.dataset.syncIssue);
  refreshSyncPlan();
});
$('membersSyncResult').addEventListener('click', (event) => { if (event.target.closest('#membersSyncApply')) applyMembersSync(); });
elements.membersBody.addEventListener('click', async (event) => {
  const resetBtn = event.target.closest('[data-force-logout]');
  const removeBtn = event.target.closest('[data-member-remove]');
  const edit1365 = event.target.closest('[data-edit-1365]');
  if (edit1365) { open1365Dialog({ memberId: edit1365.getAttribute('data-edit-1365'), name: edit1365.dataset.name, current: edit1365.dataset.current }); return; }
  try {
    if (resetBtn && window.confirm(`${resetBtn.dataset.name}님 기기의 로그인을 모두 끊을까요? 폰을 잃어버렸을 때 써요. 본인은 번호로 다시 로그인하면 돼요.`)) {
      const data = await adminRequest(`/admin/members/${resetBtn.dataset.forceLogout}/logout`, { method: 'POST', body: '{}' });
      showToast(data.message); await loadMembers();
    }
    if (removeBtn && window.confirm(`${removeBtn.dataset.name}님을 명단에서 뺄까요? 바로 로그아웃돼요. 신청 기록은 남고, 같은 번호로 다시 올리면 이어져요.`)) {
      await adminRequest(`/admin/members/${removeBtn.dataset.memberRemove}`, { method: 'DELETE' });
      showToast('명단에서 뺐어요.'); await loadMembers();
    }
  } catch (error) { showToast(error.message); }
});
// ---------- 1365 아이디 바꾸기: 부원(내 것) · 임원진(명단의 한 사람) ----------
const id1365State = { memberId: null };
const open1365Dialog = ({ memberId = null, name = '', current = '' } = {}) => {
  id1365State.memberId = memberId;
  $('id1365Title').textContent = memberId ? `${name}님의 1365 아이디` : '내 1365 아이디';
  $('id1365Desc').textContent = memberId ? '부원이 잘못 적었을 때 고쳐 주세요. 봉사 시간 등록에만 써요.' : (current ? '잘못 적었거나 새로 가입했으면 바꿔 주세요. 봉사 시간 등록에만 써요.' : '첫 봉사 신청 때 적은 아이디가 없어요. 지금 적어 두면 신청할 때 다시 묻지 않아요.');
  $('id1365Input').value = current || '';
  $('id1365Message').textContent = '';
  $('id1365Dialog').showModal();
  setTimeout(() => $('id1365Input').focus(), 50);
};
// 도움말
document.addEventListener('click', (event) => {
  if (!event.target.closest?.('[data-open-help]')) return;
  setMenu(false); setUserMenu(false);
  $('helpDialog').showModal();
});
document.addEventListener('click', (event) => {
  if (!event.target.closest?.('[data-open-1365]')) return;
  setMenu(false); setUserMenu(false);
  open1365Dialog({ current: dash.id1365 || '' });
});
$('id1365Form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const value = $('id1365Input').value.trim();
  if (!value) { $('id1365Message').textContent = '1365 아이디를 적어 주세요.'; return; }
  const button = event.submitter || $('id1365Form').querySelector('[type="submit"]');
  button.disabled = true;
  try {
    if (id1365State.memberId) {
      const data = await adminRequest(`/admin/members/${id1365State.memberId}/id1365`, { method: 'POST', body: JSON.stringify({ id1365: value }) });
      showToast(data.message); await loadMembers();
    } else {
      const data = await memberRequest('/me/id1365', { method: 'POST', body: JSON.stringify({ id1365: value }) });
      dash.id1365 = data.id1365; showToast(data.message);
    }
    $('id1365Dialog').close();
  } catch (error) { $('id1365Message').textContent = error.message; }
  finally { button.disabled = false; }
});
// 부원 명단 엑셀(이름 · 전화 뒤 4자리 · 1365 아이디 · 최근 로그인)
$('membersExportButton').addEventListener('click', () => {
  if (!membersState.list.length) { showToast('명단이 비어 있어요.'); return; }
  const day = new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10);
  downloadCsv(`부원명단_${day}.csv`, ['이름', '전화 뒤 4자리', '1365 아이디', '최근 로그인'],
    membersState.list.map((m) => [m.name, m.phoneLast4 || '', m.id1365 || '', m.lastLoginAt ? formatShortDate(m.lastLoginAt) : '']));
});

elements.adminLogoutButton.addEventListener('click', () => { clearAdminToken(); state.adminApplications = []; state.adminActivities = []; state.monthlyStats = null; elements.adminDashboard.classList.add('hidden'); elements.adminLoginPanel.classList.remove('hidden'); showToast('로그아웃했습니다.'); });

elements.monthlyStatsMonth.value = new Date(Date.now() + (9 * 60 * 60 * 1000)).toISOString().slice(0, 7);
if (readMemberSession()) showMemberView(); else showMemberGate();

// Keep installation optional and use the existing online APIs for all actions.
const installAppButton = document.getElementById('installAppButton');
let installPrompt = null;
const standalone = () => window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
installAppButton.hidden = standalone();
window.addEventListener('beforeinstallprompt', (event) => {
  event.preventDefault();
  installPrompt = event;
});
window.addEventListener('appinstalled', () => {
  installPrompt = null;
  installAppButton.hidden = true;
  showToast('Hi-high가 설치되었습니다.');
});
installAppButton.addEventListener('click', async () => {
  if (installPrompt) {
    const prompt = installPrompt;
    installPrompt = null;
    await prompt.prompt();
    await prompt.userChoice;
    return;
  }
  window.alert('Hi-high 설치 안내\n\n아이폰: Safari에서 이 사이트 열기 → 공유 → 홈 화면에 추가 → 웹 앱으로 열기(표시되는 경우) → 추가\n\n안드로이드: Chrome에서 이 사이트 열기 → 메뉴(⋮) → 앱 설치 또는 홈 화면에 추가\n\n카카오톡 안에서 열었다면 Safari 또는 Chrome으로 먼저 열어 주세요.');
});
window.addEventListener('offline', () => showToast('인터넷 연결이 끊겼습니다. 연결 후 신청 내역을 확인해 주세요.'));
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' })
      .catch((error) => console.warn('App installation setup failed', error));
  });
}

// 신청 시작 전 푸시 알림 (web/src/addon/): [알림 받기] 버튼, 임원진 [알림 설정], 삼성 인터넷 → 크롬 안내
// 이 화면의 자리(.member-bar · 임원진 메뉴)와 로그인 토큰을 그대로 쓴다. 아래 두 줄을 빼면 기능 전체가 꺼진다.
window.hihighAddonHost = { config: { apiBase: config.apiBaseUrl }, memberBar: '#pushSlot' };
// ---------- 활동 신청 알림 창 ----------
// 처음 로그인했을 때 한 번(이 기기 기준) 어두운 배경 위에 띄우고, 그다음부터는 메뉴 [알림 설정]으로 연다.
// 버튼 · 알림 켜기 처리는 addon.js 가 #pushSlot 안에 만든다(지원하지 않는 브라우저면 버튼이 없고, 창도 안 띄운다)
const PUSH_PROMPT_KEY = 'hihighPushPromptSeen';
const pushDialog = document.getElementById('pushDialog');
const pushButtonNow = () => document.getElementById('addonPushButton');
const pushIsOn = () => pushButtonNow()?.getAttribute('aria-pressed') === 'true';
const paintPushDialog = () => {
  const on = pushIsOn();
  document.getElementById('pushDialogTitle').textContent = on ? '활동 신청 알림이 켜져 있어요' : '활동 신청 알림을 받아 보세요';
  document.getElementById('pushLaterButton').textContent = on ? '닫기' : '나중에 할게요';
};
const openPushDialog = () => {
  if (!pushButtonNow() || pushDialog.open) return;
  paintPushDialog();
  pushDialog.showModal();
};
const closePushDialog = () => {
  try { localStorage.setItem(PUSH_PROMPT_KEY, '1'); } catch { /* 저장이 막혀 있으면 다음에 다시 보여 줌 */ }
  if (pushDialog.open) pushDialog.close();
};
pushDialog.addEventListener('close', () => { try { localStorage.setItem(PUSH_PROMPT_KEY, '1'); } catch { /* 무시 */ } });
document.getElementById('pushDialogClose').addEventListener('click', closePushDialog);
document.getElementById('pushLaterButton').addEventListener('click', closePushDialog);
pushDialog.addEventListener('click', (event) => { if (event.target === pushDialog) closePushDialog(); }); // 바깥 어두운 곳을 누르면 닫기
// 버튼 상태(켜짐/꺼짐)가 바뀌면 제목도 맞춘다
new MutationObserver(paintPushDialog).observe(document.getElementById('pushSlot'), { subtree: true, attributes: true, attributeFilter: ['aria-pressed'], childList: true });
document.getElementById('pushSettingsButton').addEventListener('click', () => { setMenu?.(false); openPushDialog(); });
// addon.js 가 버튼을 만들 때까지 잠깐 기다렸다가: 메뉴 항목을 보이고, 처음이면 창을 띄운다
const maybePromptPush = () => {
  let tries = 0;
  const tick = () => {
    const btn = pushButtonNow();
    if (!btn) { if ((tries += 1) < 40) setTimeout(tick, 250); return; }
    document.getElementById('pushSettingsButton').hidden = false;
    let seen = false;
    try { seen = localStorage.getItem(PUSH_PROMPT_KEY) === '1'; } catch { /* 무시 */ }
    if (seen || pushIsOn() || elements.memberView.classList.contains('hidden')) return;
    setTimeout(() => { if (!document.querySelector('dialog[open]')) openPushDialog(); }, 600);
  };
  tick();
};
import('./addon/addon.js').catch((error) => console.warn('Addon setup failed', error));
