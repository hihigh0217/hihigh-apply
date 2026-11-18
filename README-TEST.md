# 시험용 신청 사이트 (volunteer-club-api-test)

운영 중인 신청 사이트(`volunteer-club-api` 폴더 · `volunteer-club-api-dev` 스택)를 **복제한 시험용 사이트**예요.
디자인 · 기능을 마음껏 바꿔보고, 괜찮은 것만 나중에 운영 쪽으로 옮겨요.

## 운영과 무엇이 다른가요
| | 운영 | 시험용(이 폴더) |
| --- | --- | --- |
| 스택 | volunteer-club-api-dev | **volunteer-club-api-test** |
| 활동 표 | club-activities-dev (손으로 만든 표) | **hihigh-test-activities** (배포하면 자동 생성) |
| 신청 표 | club-applications-dev | **hihigh-test-applications** |
| 임원진 로그인 | 1인 1계정(Cognito) | **공통 비밀번호 + 이름** (사이트에서 비번 변경) |
| 화면 | 그대로 | 위에 빨간 "시험용 사이트예요" 띠, 앱 이름 "Hi-high 테스트", 검색 노출 안 함 |

운영 데이터는 하나도 복사하지 않았어요. 시험용은 빈 표에서 시작해요.

## 처음 한 번 준비
- AWS CLI · SAM CLI · Node.js가 설치돼 있어야 해요 (운영 사이트 배포할 때 쓰던 그대로).
- `club-admin` 프로필로 로그인돼 있어야 해요. 만료됐다면 평소처럼 다시 로그인하세요.

## 1. 배포하기
PowerShell을 열고:
```powershell
cd <이 저장소를 받은 폴더>
powershell -ExecutionPolicy Bypass -File .\deploy-test.ps1
```
- 중간에 바뀔 목록이 나오면 **스택 이름이 `volunteer-club-api-test`인지 확인**하고 `y`.
- 처음엔 10~15분쯤 걸려요(CloudFront 만드는 시간).
- 끝나면 `완료! 시험용 사이트 주소: https://xxxx.cloudfront.net`이 나와요.

화면(web 폴더)만 고쳤을 땐 서버 배포를 건너뛰어 더 빨라요:
```powershell
powershell -ExecutionPolicy Bypass -File .\deploy-test.ps1 -WebOnly
```

## 2. 화면만 내 컴퓨터에서 보기 (배포 없이)
1번을 한 번 해서 `web/src/config.js`가 채워진 뒤:
```powershell
cd web
npm run dev
```
→ 나오는 `http://localhost:5173` 주소로 열어요. 데이터는 시험용 API를 써요.

## 3. 임원진 비밀번호 (공통 비번 + 이름)
임원진은 계정 없이 **공통 비밀번호 하나 + 각자 이름**으로 로그인해요.

**처음 한 번 (또는 비번을 아무도 모를 때)** — AWS 권한 있는 사람만:
```powershell
powershell -ExecutionPolicy Bypass -File .\reset-admin-password.ps1
```
→ 화면에 임시 비밀번호가 나와요. 사이트 임원진 로그인 후 **[비밀번호 변경]**에서 바로 바꾸세요.

**평소 (인계 포함)** — 사이트 안에서:
- 임원진 화면 위쪽 **[비밀번호 변경]** → 지금 비번 · 새 비번 입력.
- 바꾸는 순간 다른 기기는 전부 로그아웃돼요(퇴임자 차단).
- 기수 교체 때: 전 회장이 새 비번으로 바꾸고 → 새 회장에게 직접 전달.

**안전장치**
- 같은 곳에서 5번 틀리면 10분 잠겨요.
- 로그인은 한 기기에서 7일 유지돼요.
- 신청 취소 · 출석 변경 같은 "바꾸는" 작업은 누가(적은 이름) · 언제 · 어떤 주소로 했는지 `AdminAuditTable`(배포 결과의 AdminAuditTableName)에 13개월 동안 남아요.

## 4. 부원 로그인 (명단 + 이름 · 생년월일 + PIN)
사이트에 들어오면 먼저 부원 로그인 화면이 나와요. 명단에 있는 사람만 활동을 보고 신청할 수 있어요.

**임원진: 명단 올리기**
1. 임원진 로그인 → 왼쪽(폰은 위쪽) 메뉴 **[명단]** → **[명단 올리기]**
2. 엑셀에서 **이름 · 생년월일 두 칸**을 복사해 붙여넣기 (990101 · 19990101 · 1999-01-01 다 돼요)
3. 미리보기에서 몇 명 읽었는지 · 잘못된 줄 확인 → **[N명 올리기]**
- 이미 있는 사람은 건너뛰어요(PIN 유지). 신입이 생기면 그 사람만 다시 붙여넣으면 돼요.
- 목록에서 **PIN 초기화**(PIN 잊었을 때) · **명단에서 빼기**(탈퇴, 그 사람 로그인 바로 끊김).
- 생년월일은 원문을 저장하지 않아요. 목록엔 "2005년생"까지만 보여요.

**부원: 로그인**
- 처음: 이름 + 생년월일 → PIN 4자리 정하기 → 이 기기에서 180일 유지
- 새 기기: 이름 + 생년월일 + PIN
- 신청 · 취소 때 이름 · 비밀번호를 적지 않아요(로그인한 사람으로 자동). 동명이인도 따로 구분돼요.
- PIN 5번 틀리면 10분 잠겨요.

## 5. 내 활동 (부원)
- 로그인 후 활동 목록 위 **[내 활동]** → 지금까지 참여 · 이번 달 · 봉사/버킷 · 참여 예정 횟수와 활동별 상태(참여 · 참여 예정 · 불참 · 대기 · 취소).
- 참여 횟수 규칙은 임원진 "활동 횟수 · MVP"와 같아요(확정 + 시작 시간 지남 + 불참 아님, 같은 활동은 1회).
- 부원 로그인 이후 신청분만 보여요(로그인 번호로 찾아서 동명이인이 안 섞여요).

**가짜 기록 넣기 (시험용 전용)**
```powershell
powershell -ExecutionPolicy Bypass -File .\seed-demo.ps1
```
→ 명단에 올린 이름 · 생년월일을 입력하면 [테스트] 활동 7개와 그 사람 기록(참여 3 · 불참 1 · 취소 1 · 예정 1, 1개는 미신청)이 들어가요.
운영으로 옮길 때는 `demo-seed.mjs` · `DemoSeedFunction` · `seed-demo.ps1`을 빼요.

## 6. 시험 데이터
- 운영자 화면에서 활동을 몇 개 만들고, 가짜 이름(예: 테스트1, 테스트2)으로 신청해 보세요.
- **실제 부원 이름 · 생년월일 같은 진짜 정보는 넣지 않아요.**

## 꼭 지킬 것
- 배포는 **이 폴더에서만**. 원래 `volunteer-club-api` 폴더에서 `sam deploy`를 치면 **운영 사이트가 바뀌어요**.
- `deploy-test.ps1`은 폴더 이름 · 스택 이름이 `-test`로 끝나지 않으면 멈추도록 돼 있어요.
- `web/src/config.js`는 스크립트가 자동으로 쓰니 손으로 고치지 않아요.

## 비용
안 쓸 때는 거의 0원이에요(DynamoDB · Lambda · API Gateway 모두 쓴 만큼). CloudFront · S3도 시험 트래픽이면 무료 범위예요.

## 다 쓰고 지우기
```powershell
aws s3 rm s3://<WebBucketName> --recursive --profile club-admin
sam delete --stack-name volunteer-club-api-test --profile club-admin --region ap-northeast-2
```
- 표 · 로그인 풀은 스택과 같이 지워져요.
- 화면 버킷(S3)은 안전을 위해 남게 돼 있어요. 콘솔 S3에서 `volunteer-club-api-test-webbucket-…` 버킷을 직접 지워주세요(버전 기록이 있으면 "비우기" 후 삭제).
