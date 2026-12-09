# apply.hi-high.kr 연결 절차

도메인 `hi-high.kr`은 공용 가비아 계정 소유(2029-12-02까지). 지금 가비아 DNS에는 `hi-high.kr`을 Vercel로 보내는 A 레코드와 `www` CNAME이 들어 있다. **이 둘은 지우거나 바꾸지 않는다.** 아래는 레코드를 **추가**만 한다.
AWS 쪽 명령은 모두 `--profile hihigh-club`, 실행 전 `aws sts get-caller-identity`로 계정 끝자리 `3161` 확인. 한 칸씩 승연 확인 후 진행.

## 0. 선행 조건
- [ ] 첫 배포(`deploy.ps1`, 도메인 없이)가 끝나 CloudFront 주소 `https://xxxx.cloudfront.net`가 열린다.
- [ ] 가비아에 로그인할 수 있다(승연).

## 1. 인증서 요청 (AWS, us-east-1 필수)
CloudFront는 **us-east-1** 인증서만 쓴다. 서울에서 만들면 못 붙인다.
```powershell
$env:AWS_CA_BUNDLE = "$HOME\.hihigh-secrets\aws-ca-bundle.pem"
aws acm request-certificate --region us-east-1 --profile hihigh-club `
  --domain-name apply.hi-high.kr --validation-method DNS --query CertificateArn --output text
```
→ 나온 `CertificateArn`을 기록(예: `arn:aws:acm:us-east-1:<공용 계정 번호>:certificate/...`).

## 2. 인증서 확인용 CNAME 값 읽기
```powershell
aws acm describe-certificate --region us-east-1 --profile hihigh-club --certificate-arn <위 ARN> `
  --query "Certificate.DomainValidationOptions[0].ResourceRecord"
```
→ `Name`(`_xxxx.apply.hi-high.kr.`)과 `Value`(`_yyyy.acm-validations.aws.`)가 나온다. (처음엔 값이 몇 초 늦게 뜰 수 있다.)

## 3. 가비아 DNS에 확인용 CNAME 추가 (승연)
가비아 → My가비아 → 도메인 관리 → `hi-high.kr` → DNS 정보/관리 → 레코드 추가
| 타입 | 호스트 | 값/위치 | TTL |
| --- | --- | --- | --- |
| CNAME | `_xxxx.apply` (Name에서 `.hi-high.kr.` 뺀 부분) | `_yyyy.acm-validations.aws.` (Value 그대로) | 기본 |
- 호스트에 `.hi-high.kr`까지 쓰면 이중으로 붙는지 가비아 화면의 예시를 보고 맞춘다.
- **이 레코드는 인증서를 쓰는 동안(갱신 포함) 계속 둔다.**

## 4. 인증서 발급 확인
```powershell
aws acm describe-certificate --region us-east-1 --profile hihigh-club --certificate-arn <ARN> --query Certificate.Status --output text
```
→ `ISSUED`가 될 때까지(보통 몇 분~30분) 기다린다. `PENDING_VALIDATION`이 오래가면 3의 호스트 · 값 오타를 확인.

## 5. CloudFront에 도메인 붙이기 (AWS, 실제 사이트 변경 → 승연 확인)
```powershell
.\deploy.ps1 -SiteDomain apply.hi-high.kr -CertArn <ARN>
```
- 변경 목록에서 `WebDistribution`이 수정되는지(별칭 · 인증서 추가) 확인하고 `y`.
- 이 뒤 서버 배포 때도 **항상** `-SiteDomain` · `-CertArn`을 같이 준다(빠지면 별칭이 풀린다).
- 끝나면 출력의 `CloudFront 주소`(`xxxx.cloudfront.net`)를 기록한다 — 다음 단계에서 쓴다.

## 6. 가비아에 사이트 CNAME 추가 (승연)
| 타입 | 호스트 | 값/위치 | TTL |
| --- | --- | --- | --- |
| CNAME | `apply` | `xxxx.cloudfront.net` (5단계에서 기록한 값, 끝 점 여부는 가비아 형식대로) | 기본 |
- 기존 `@`(A, Vercel)와 `www`(CNAME)는 그대로 둔다.

## 7. 확인
- `nslookup apply.hi-high.kr` → CloudFront로 풀리는지(전파에 몇 분~수 시간).
- 브라우저에서 `https://apply.hi-high.kr` 열림, 자물쇠 정상, 로그인 화면이 뜸.
- `https://hi-high.kr`(홍보 사이트)이 그대로 열리는지 함께 확인.
- 폰 390px 폭에서 가로 넘침 · 단어 중간 줄바꿈 확인.

## 8. 연결 바꾸기
- [ ] 구글 앱스 스크립트 `apps-script/ArchiveUpload.gs`의 허용 주소 목록(35~36행 근처)에 `https://apply.hi-high.kr`(와 새 CloudFront 주소)를 추가하고 다시 배포(구글 쪽 작업, 승연).
- [ ] 홍보 사이트 Vercel(`hihigh0217/hi-high`)의 신청 사이트 API 주소 환경변수 · 운영 시트의 신청 사이트 주소를 새 값으로 — **이 판의 API 주소 · 설정 이름이 옛 복제본과 같은지 먼저 확인**(옛 이름은 `HIHIGH_API_BASE` · `apply_url`).
- [ ] 푸시 알림: 주소가 바뀌어 기존 기기 구독은 못 쓴다. 부원이 앱을 지우고 다시 설치 · 알림을 다시 켠다.

## 9. 문제 해결
| 증상 | 확인 |
| --- | --- |
| 인증서가 `PENDING_VALIDATION`에 머문다 | 3의 CNAME 호스트 · 값, 이중 `.hi-high.kr` |
| `sam deploy`가 인증서 오류 | ARN이 `us-east-1`인지, 상태가 `ISSUED`인지 |
| `apply.hi-high.kr`이 403 / "Bad request" | 5단계가 끝났는지(별칭 미등록), 6의 값이 맞는지 |
| 주소는 열리는데 옛 화면 | CloudFront 캐시: `deploy.ps1 -WebOnly -SiteDomain ... -CertArn ...` |
| 인증서 갱신 실패 | 3의 CNAME을 지우지 않았는지 |

## 진행 체크
- [x] 1 인증서 요청 (ARN: arn:aws:acm:us-east-1:<공용 계정 번호>:certificate/4f75a9a4-fa3c-4cb7-b164-ae92a044dad5)
- [x] 3 확인 CNAME 추가
- [x] 4 ISSUED
- [x] 5 CloudFront 연결
- [x] 6 apply CNAME 추가
- [x] 7 확인
- [ ] 8 연결 바꾸기
