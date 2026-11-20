// 회비 입금 안내 (활동별 회비 + 총무 계좌)
//   활동 회비: 활동 항목의 fee(원, 0이면 회비 없음) — 임원진이 활동 등록 · 수정 때 적는다(admin-activities.mjs).
//   총무 계좌: AddonTable CONFIG / PAYMENT { bank, accountNo, holder, updatedAt, updatedBy } — 임원진 탭 '회비 계좌'에서 저장(addon-api.mjs).
//   부원은 로그인한 뒤에만 계좌를 받는다(GET /payment/account). 사이트는 돈을 받거나 옮기지 않고, 입금 확인도 하지 않는다 — 안내만.

export const MAX_FEE = 1_000_000;

/** 은행 이름(토스 '보내기' 화면이 알아듣는 이름 그대로). 목록 밖 은행은 '기타'로 받고 이름은 그대로 보여 준다. */
export const BANKS = ['카카오뱅크', '토스뱅크', '케이뱅크', 'KB국민', '신한', '우리', '하나', 'NH농협', 'IBK기업', 'SC제일', '새마을금고', '우체국', '신협', '수협', '부산', '대구', '경남', '광주', '전북', '제주'];

export class PaymentError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

/** 활동 회비: 빈칸 · 없음 → 0, 정수 0 ~ 1,000,000원(쉼표 · '원' 허용). 아니면 null(입력 오류). */
export const normalizeFee = (value) => {
  if (value === undefined || value === null || value === '') return 0;
  const n = typeof value === 'number' ? value : Number(String(value).replace(/[,\s원]/g, ''));
  return Number.isInteger(n) && n >= 0 && n <= MAX_FEE ? n : null;
};

/** 총무 계좌 입력 검사 · 정리. 계좌번호는 숫자와 하이픈만(숫자 8 ~ 20자리). */
export const normalizeAccount = (body) => {
  const bank = String(body?.bank || '').normalize('NFKC').trim();
  const accountNo = String(body?.accountNo || '').normalize('NFKC').trim().replace(/\s+/g, '');
  const holder = String(body?.holder || '').normalize('NFKC').trim().replace(/\s+/g, ' ');
  if (bank.length < 2 || bank.length > 20) throw new PaymentError(400, '은행 이름을 골라 주세요.');
  if (!/^[0-9-]+$/.test(accountNo)) throw new PaymentError(400, '계좌번호는 숫자와 - 만 적어 주세요.');
  const digits = accountNo.replace(/-/g, '');
  if (digits.length < 8 || digits.length > 20) throw new PaymentError(400, '계좌번호 자릿수를 확인해 주세요.');
  if (holder.length < 1 || holder.length > 20) throw new PaymentError(400, '예금주 이름을 적어 주세요.');
  return { bank, accountNo, holder };
};

/** 계좌를 지우려면 셋 다 비워서 저장한다. */
export const isEmptyAccount = (body) => !String(body?.bank || '').trim() && !String(body?.accountNo || '').trim() && !String(body?.holder || '').trim();

/** 부원 · 임원진에게 돌려줄 모양. 저장된 게 없으면 null. */
export const publicAccount = (item) => (item && item.accountNo ? { bank: item.bank, accountNo: item.accountNo, holder: item.holder, updatedAt: item.updatedAt } : null);
