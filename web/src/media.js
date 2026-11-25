// 활동 사진 · 영상 올리기 창 (SCR-S05 · FN-S12 · S13 · S14)
// - 파일은 서버가 준 "올리기 주소"로 이 브라우저가 구글 드라이브에 바로 보낸다(서버는 주소만 준다).
// - 여는 때: 활동 날짜(한국 시간)부터. 올릴 수 있는 사람: 그 활동의 기자단 확정자 · 임원진.
// - 고르기 버튼은 [갤러리에서 고르기] 하나. 확장자로 지정해야 폰에서 갤러리를 고를 수 있다(2026-11-24 갤럭시 확인).
// 화면 글자는 모두 textContent 로 넣는다(파일 이름 · 활동 이름은 사람이 적은 값).

const EXT_TYPE = {
  jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', heic: 'image/heic', heif: 'image/heif', webp: 'image/webp',
  mp4: 'video/mp4', mov: 'video/quicktime'
};
const ACCEPT = '.jpg,.jpeg,.png,.heic,.heif,.webp,.mp4,.mov';
// 서버(hello-world/media.mjs)와 같은 한도
const MAX_IMAGE = 20 * 1024 * 1024;
const MAX_VIDEO = 300 * 1024 * 1024;
const MAX_FILES = 50;
const PARALLEL = 3;

const typeOf = (file) => EXT_TYPE[String(file.name || '').split('.').pop().toLowerCase()] || file.type || '';
const isVideo = (mime) => String(mime || '').startsWith('video/');

export const mediaIsOpen = (activity, today) => Boolean(activity?.activityDate) && today >= activity.activityDate;

// 기자단 목록에 날짜가 지나도 남는 활동: 올린 것이 없고 임원진이 내리지 않은 것(+ 방금 올린 것은 이번에 화면을 닫을 때까지)
export const reporterBacklog = (activities, today, justUploaded = new Set()) => activities
  .filter((a) => a.activityDate < today && a.mediaWaived !== true && (!(a.mediaCount > 0) || justUploaded.has(a.activityId)))
  .sort((a, b) => `${a.activityDate}${a.startTime}`.localeCompare(`${b.activityDate}${b.startTime}`));

export const mediaCountLabel = (photos, videos) => [photos ? `사진 ${photos}` : '', videos ? `영상 ${videos}` : ''].filter(Boolean).join(' · ');

const el = (tag, className, text) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
};

export const createMedia = ({ memberRequest, adminRequest, formatDate, onChanged }) => {
  let current = null; // { activity, admin, files, busy }
  const justUploaded = new Set();

  // ---------- 창 뼈대 ----------
  const dialog = el('dialog', 'roster-dialog media-dialog');
  dialog.id = 'mediaDialog';
  const card = el('div');
  const close = el('button', 'dialog-close', '×');
  close.type = 'button'; close.setAttribute('aria-label', '닫기');
  const title = el('h2');
  const description = el('p', 'dialog-description');
  const message = el('p', 'notice media-message');
  message.setAttribute('role', 'status');
  const grid = el('ul', 'media-grid');
  const picker = el('input');
  picker.type = 'file'; picker.multiple = true; picker.accept = ACCEPT; picker.hidden = true;
  const pick = el('button', 'act-btn media-pick', '+ 갤러리에서 고르기');
  pick.type = 'button';
  const progress = el('p', 'media-progress');
  progress.setAttribute('role', 'status');
  const adminBox = el('section', 'media-admin');
  const viewer = el('div', 'media-viewer');
  viewer.hidden = true;
  const viewerImage = el('img');
  viewerImage.alt = '';
  viewerImage.referrerPolicy = 'no-referrer';
  const viewerClose = el('button', 'cta-button ghost', '닫기');
  viewerClose.type = 'button';
  viewer.append(viewerImage, viewerClose);
  card.append(close, el('p', 'eyebrow', 'ACTIVITY PHOTOS'), title, description, grid, message, picker, pick, progress, adminBox, viewer);
  dialog.append(card);
  document.body.append(dialog);

  const request = (path, options) => (current.admin ? adminRequest : memberRequest)(`${current.admin ? '/admin' : ''}/activities/${encodeURIComponent(current.activity.activityId)}${path}`, options);
  // 안내는 회색, 오류(isError)는 빨간 칸으로 눈에 띄게
  const say = (text, isError = false) => { message.textContent = text || ''; message.classList.toggle('hidden', !text); message.classList.toggle('is-error', Boolean(text) && isError); };

  const describe = (media) => {
    const counts = media ? mediaCountLabel(media.photos, media.videos) : '';
    description.textContent = [formatDate(current.activity.activityDate), counts].filter(Boolean).join(' · ');
  };

  // ---------- 올라온 것 미리 보기 ----------
  const tileFor = (file) => {
    const li = el('li', `media-tile${isVideo(file.mimeType) ? ' is-video' : ''}`);
    li.title = file.name;
    if (file.thumbnail) {
      const img = el('img');
      img.alt = file.name; img.loading = 'lazy'; img.referrerPolicy = 'no-referrer'; img.src = file.thumbnail;
      img.addEventListener('error', () => { img.remove(); li.classList.add('no-thumb'); });
      li.append(img);
      if (!isVideo(file.mimeType)) {
        li.tabIndex = 0;
        li.addEventListener('click', (event) => {
          if (event.target.closest('.media-remove')) return;
          viewerImage.src = file.thumbnail.replace(/=s\d+$/, '=s1600');
          viewer.hidden = false;
        });
      }
    } else {
      li.classList.add('no-thumb');
    }
    if (isVideo(file.mimeType)) li.append(el('span', 'media-play', '▶'));
    if (file.mine) {
      const remove = el('button', 'media-remove', '×');
      remove.type = 'button'; remove.setAttribute('aria-label', `${file.name} 지우기`);
      remove.addEventListener('click', async () => {
        if (current.busy || !window.confirm('이 파일을 지울까요?')) return;
        remove.disabled = true;
        try {
          const data = await request(`/media/${encodeURIComponent(file.fileId)}`, { method: 'DELETE' });
          li.remove();
          applyMedia(data.media);
          if (!grid.children.length) say('첫 사진을 올려 주세요.');
        } catch (error) { remove.disabled = false; say(error.message); }
      });
      li.append(remove);
    }
    return li;
  };

  const applyMedia = (media) => {
    if (!media) return;
    describe(media);
    onChanged(current.activity.activityId, media);
  };

  const load = async () => {
    grid.textContent = '';
    say('올라온 사진을 불러오는 중이에요.');
    try {
      const data = await request('/media');
      data.files.forEach((file) => grid.append(tileFor(file)));
      applyMedia(data.media);
      say(data.files.length ? '' : '첫 사진을 올려 주세요.');
    } catch (error) { say(error.message); }
  };

  // ---------- 올리기 ----------
  const send = (file, mime, url, tile) => new Promise((resolve) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', url);
    xhr.setRequestHeader('Content-Type', mime);
    xhr.upload.onprogress = (event) => { if (event.lengthComputable) tile.style.setProperty('--p', `${Math.round((event.loaded / event.total) * 100)}%`); };
    xhr.onload = () => resolve(xhr.status === 200 || xhr.status === 201);
    xhr.onerror = () => resolve(false);
    xhr.send(file);
  });

  const upload = async (picked) => {
    const files = [...picked];
    if (!files.length || current.busy) return;
    if (files.length > MAX_FILES) { say(`한 번에 ${MAX_FILES}개까지 올릴 수 있어요. 나눠서 올려 주세요.`, true); return; }
    const items = files.map((file) => ({ file, mime: typeOf(file) }));
    const wrong = items.find((i) => !Object.values(EXT_TYPE).includes(i.mime));
    if (wrong) { say(`${wrong.file.name}: 사진(JPG · PNG · HEIC · WEBP)과 영상(MP4 · MOV)만 올릴 수 있어요.`, true); return; }
    const big = items.find((i) => i.file.size > (isVideo(i.mime) ? MAX_VIDEO : MAX_IMAGE));
    if (big) { say(`${big.file.name}: ${isVideo(big.mime) ? '영상은 300MB' : '사진은 20MB'}까지 올릴 수 있어요.`, true); return; }

    current.busy = true;
    pick.disabled = true;
    say('');
    progress.textContent = '올릴 준비를 하고 있어요…';
    items.forEach((item) => {
      item.tile = el('li', `media-tile uploading${isVideo(item.mime) ? ' is-video' : ''}`);
      item.tile.title = item.file.name;
      item.tile.append(el('span', 'media-state', '대기'));
      grid.append(item.tile);
    });
    let done = 0;
    let failed = [];
    try {
      const started = await request('/media/start', { method: 'POST', body: JSON.stringify({ files: items.map((i) => ({ name: i.file.name, mimeType: i.mime, size: i.file.size })) }) });
      let next = 0;
      const tick = () => { progress.textContent = `${items.length}개 중 ${done}개 올렸어요. 화면을 켜 둔 채로 기다려 주세요.`; };
      const worker = async () => {
        while (next < items.length) {
          const item = items[next]; const ticket = started.uploads[next]; next += 1;
          item.tile.querySelector('.media-state').textContent = '올리는 중';
          const ok = ticket?.uploadUrl ? await send(item.file, item.mime, ticket.uploadUrl, item.tile) : false;
          if (ok) { done += 1; item.tile.remove(); } else {
            // 실패 이유: 창구가 준 이유(ticket.error), 없으면 드라이브로 보내다 끊긴 것
            item.reason = ticket?.error || '드라이브로 보내다가 끊겼어요';
            failed.push(item); item.tile.classList.add('failed'); item.tile.title = `${item.file.name}: ${item.reason}`;
            item.tile.querySelector('.media-state').textContent = '실패';
          }
          tick();
        }
      };
      tick();
      await Promise.all(Array.from({ length: PARALLEL }, worker));
      // 올린 수는 서버가 드라이브를 다시 세어 정한다
      const data = await request('/media/done', { method: 'POST' });
      [...grid.querySelectorAll('.media-tile:not(.uploading)')].forEach((node) => node.remove());
      const waiting = [...grid.children];
      data.files.forEach((file) => grid.insertBefore(tileFor(file), waiting[0] || null));
      if (done > 0) justUploaded.add(current.activity.activityId);
      applyMedia(data.media);
      progress.textContent = failed.length ? '' : `${done}개를 아카이브에 담았어요.`;
      if (failed.length) say(`${failed.length}개를 못 올렸어요. (${failed[0].reason}) 인터넷 연결을 확인하고 다시 골라서 올려 주세요.`, true);
    } catch (error) {
      items.forEach((item) => item.tile.remove());
      failed = [];
      progress.textContent = '';
      say(error.message || '올리지 못했어요. 잠시 후 다시 해 주세요.', true);
    } finally {
      current.busy = false;
      pick.disabled = false;
      picker.value = '';
    }
  };

  // ---------- 임원진 칸: 폴더 잇기 · 다시 세기 · 사진 없이 내리기 · 올리기 창구 설정 ----------
  const renderAdmin = () => {
    adminBox.textContent = '';
    adminBox.hidden = !current.admin;
    if (!current.admin) return;
    const activity = current.activity;
    const note = el('p', 'media-admin-note');
    const put = async (body) => {
      note.textContent = '처리하는 중이에요…';
      try {
        const data = await request('/media', { method: 'PUT', body: JSON.stringify(body) });
        note.textContent = data.message;
        Object.assign(activity, data.media.driveFolderId !== undefined ? { driveFolderId: data.media.driveFolderId } : {}, { mediaWaived: data.media.mediaWaived, mediaCount: data.media.mediaCount });
        onChanged(activity.activityId, { ...data.media, driveFolderId: activity.driveFolderId });
        return data;
      } catch (error) { note.textContent = error.message; return null; }
    };

    adminBox.append(el('h3', '', '임원진'));
    const folderLabel = el('label', '', '드라이브 폴더 주소(비워 두면 첫 올리기 때 만들어요)');
    const folderInput = el('input');
    folderInput.type = 'url'; folderInput.placeholder = 'https://drive.google.com/drive/folders/…';
    folderInput.value = activity.driveFolderId ? `https://drive.google.com/drive/folders/${activity.driveFolderId}` : '';
    folderLabel.append(folderInput);
    const row = el('div', 'media-admin-row');
    const link = el('button', 'mini-button', '폴더 잇기');
    const recount = el('button', 'mini-button', '다시 세기');
    const waive = el('button', 'mini-button', activity.mediaWaived ? '기자단 목록에 다시 올리기' : '사진 없이 내리기');
    const openDrive = el('a', 'mini-button', '드라이브에서 열기');
    openDrive.target = '_blank'; openDrive.rel = 'noopener';
    openDrive.hidden = !activity.driveFolderId;
    if (activity.driveFolderId) openDrive.href = `https://drive.google.com/drive/folders/${activity.driveFolderId}`;
    [link, recount, waive].forEach((b) => { b.type = 'button'; });
    link.addEventListener('click', async () => { if (await put({ action: 'link', folderUrl: folderInput.value })) { renderAdmin(); if (mediaIsOpen(activity, current.today)) load(); } });
    recount.addEventListener('click', async () => { if (await put({ action: 'recount' })) describe(null); });
    waive.addEventListener('click', async () => { if (await put({ action: 'waive', waived: !activity.mediaWaived })) renderAdmin(); });
    row.append(link, recount, waive, openDrive);

    // 올리기 창구(Apps Script) 주소 · 비밀값 — 처음 한 번만 넣는다. 비밀값은 저장만 되고 다시 보이지 않는다.
    const settings = el('details', 'media-settings');
    settings.append(el('summary', '', '올리기 창구 설정(처음 한 번)'));
    const urlLabel = el('label', '', '웹 앱 URL');
    const urlInput = el('input'); urlInput.type = 'url'; urlInput.placeholder = 'https://script.google.com/macros/s/…/exec'; urlInput.autocomplete = 'off';
    urlLabel.append(urlInput);
    const secretLabel = el('label', '', '비밀값');
    const secretInput = el('input'); secretInput.type = 'password'; secretInput.autocomplete = 'off';
    secretLabel.append(secretInput);
    const save = el('button', 'mini-button', '저장');
    save.type = 'button';
    const settingsNote = el('p', 'media-admin-note');
    settings.append(urlLabel, secretLabel, save, settingsNote);
    settings.addEventListener('toggle', async () => {
      if (!settings.open || settings.dataset.loaded) return;
      settings.dataset.loaded = '1';
      try {
        const data = await adminRequest('/admin/media/settings');
        urlInput.value = data.url || '';
        secretInput.placeholder = data.hasSecret ? '저장돼 있어요(바꿀 때만 적기)' : '';
      } catch (error) { settingsNote.textContent = error.message; }
    });
    save.addEventListener('click', async () => {
      settingsNote.textContent = '저장하는 중이에요…';
      try {
        const data = await adminRequest('/admin/media/settings', { method: 'PUT', body: JSON.stringify({ url: urlInput.value.trim(), secret: secretInput.value.trim() }) });
        secretInput.value = ''; secretInput.placeholder = '저장돼 있어요(바꿀 때만 적기)';
        settingsNote.textContent = data.message;
      } catch (error) { settingsNote.textContent = error.message; }
    });

    adminBox.append(folderLabel, row, note, settings);
  };

  // ---------- 열고 닫기 ----------
  const tryClose = () => {
    if (current?.busy && !window.confirm('아직 올리는 중이에요. 닫으면 남은 파일은 올라가지 않아요. 닫을까요?')) return;
    if (current?.busy) window.location.reload(); // 보내던 것을 확실히 멈춘다
    dialog.close();
  };
  close.addEventListener('click', tryClose);
  dialog.addEventListener('cancel', (event) => { event.preventDefault(); if (!viewer.hidden) { viewer.hidden = true; return; } tryClose(); });
  viewerClose.addEventListener('click', () => { viewer.hidden = true; });
  viewer.addEventListener('click', (event) => { if (event.target === viewer) viewer.hidden = true; });
  pick.addEventListener('click', () => picker.click());
  picker.addEventListener('change', () => upload(picker.files));

  const open = (activity, { admin = false, today }) => {
    current = { activity, admin, today, busy: false };
    title.textContent = activity.name;
    describe(null);
    progress.textContent = '';
    grid.textContent = '';
    viewer.hidden = true;
    const openNow = mediaIsOpen(activity, today);
    pick.hidden = !openNow;
    renderAdmin();
    dialog.showModal();
    if (openNow) load(); else say('사진은 활동 날부터 올릴 수 있어요.');
  };

  return { open, justUploaded };
};
