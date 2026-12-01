// Network-only: never cache applicant data, authentication, or mutations.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));
self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET' || request.mode !== 'navigate'
    || new URL(request.url).origin !== self.location.origin) return;
  event.respondWith(fetch(request, { cache: 'no-store' }).catch(() => new Response(
    '<!doctype html><html lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Hi-high · 연결 확인</title><body style="font-family:system-ui;background:#F7F7F2;color:#171A18;padding:40px 24px"><h1>인터넷 연결을 확인해 주세요</h1><p>활동 신청과 최신 명단 조회에는 인터넷 연결이 필요합니다.</p><p>연결이 끊긴 동안에는 신청·취소 요청을 보관하거나 자동 전송하지 않습니다.</p><a href="/" style="color:#245C45">다시 연결하기</a></body></html>',
    { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } }
  )));
});

// 푸시 알림 받기(신청 시작 전 알림). 내용 없는 푸시를 받아 /push/recent 에서 문구를 읽어 띄운다.
// 2026-11-28: 대기 → 확정 개인 알림(암호화 내용) 받기 추가
importScripts('/addon/sw-push.js');
