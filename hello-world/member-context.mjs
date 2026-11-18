// 부원 로그인(MemberAuthorizer)을 통과한 요청이면, 이름 · 신청 비밀값을 본문 대신 로그인 정보에서 가져온다.
// 그래서 부원은 신청 · 취소 때 이름 · 비밀번호를 적지 않고, 남의 이름으로 신청할 수도 없다.
export const memberFromEvent = (event) => {
  const a = event?.requestContext?.authorizer;
  return a?.memberId && a?.memberName && a?.memberSecret
    ? { id: a.memberId, name: a.memberName, secret: a.memberSecret }
    : null;
};
