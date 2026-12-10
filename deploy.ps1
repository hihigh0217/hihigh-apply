# 운영 신청 사이트 배포 (공용 AWS 계정 <공용 계정 번호>, 스택 hihigh-apply)
# 사용법: 이 폴더에서  powershell -ExecutionPolicy Bypass -File .\deploy.ps1
#   처음(주소는 CloudFront 기본 주소):          .\deploy.ps1
#   도메인 연결(인증서 발급 뒤):                .\deploy.ps1 -SiteDomain apply.hi-high.kr -CertArn arn:aws:acm:us-east-1:...
#   화면(web)만 다시 올릴 때:                   .\deploy.ps1 -WebOnly [-SiteDomain ... -CertArn ...]
# 도메인은 한 번 연결한 뒤에도 서버 배포 때마다 -SiteDomain · -CertArn 을 같이 줘야 해요(빠지면 CloudFront 별칭이 풀려요).
param(
  [switch]$WebOnly,
  [string]$SiteDomain = '',
  [string]$CertArn = ''
)

$ErrorActionPreference = 'Stop'
$StackName   = 'hihigh-apply'
$AwsProfile  = 'hihigh-club'
$Region      = 'ap-northeast-2'
$AccountTail = '3161'   # 공용 계정 <공용 계정 번호>

function Step($msg) { Write-Host "`n== $msg ==" -ForegroundColor Cyan }
function Check($what) { if ($LASTEXITCODE -ne 0) { throw "$what 실패 (종료 코드 $LASTEXITCODE)" } }

# 이 PC 는 백신의 HTTPS 검사 때문에 인증서 묶음을 지정해야 AWS CLI 가 된다
$ca = Join-Path $HOME '.hihigh-secrets\aws-ca-bundle.pem'
if ((Test-Path $ca) -and -not $env:AWS_CA_BUNDLE) { $env:AWS_CA_BUNDLE = $ca }
Set-Location $PSScriptRoot

if (($SiteDomain -and -not $CertArn) -or ($CertArn -and -not $SiteDomain)) { throw '-SiteDomain 과 -CertArn 은 같이 줘야 해요.' }
if ($CertArn -and $CertArn -notmatch '^arn:aws:acm:us-east-1:') { throw '인증서는 us-east-1 에서 발급한 것이어야 해요.' }

Step '0/4 계정 확인'
$account = (aws sts get-caller-identity --query Account --output text --profile $AwsProfile).Trim()
Check 'sts get-caller-identity'
if (-not $account.EndsWith($AccountTail)) { throw "계정이 달라요($account). 공용 계정(끝자리 $AccountTail)이 아니면 멈춰요." }
Write-Host "계정 $account · 스택 $StackName · 리전 $Region"

if (-not $WebOnly) {
  Step '1/4 서버(API · 화면 버킷 · CloudFront) 빌드'
  sam build
  Check 'sam build'

  Step '2/4 서버 배포 - 변경 목록이 나오면 스택 이름 · 바뀌는 것을 확인하고 y'
  $overrides = @('EnvName=prod', 'ActivitiesTableName=hihigh-apply-activities', 'ApplicationsTableName=hihigh-apply-applications')
  if ($SiteDomain) { $overrides += "SiteDomain=$SiteDomain"; $overrides += "SiteCertificateArn=$CertArn" }
  # 홍보 사이트가 일정을 읽을 때 쓰는 비밀값(GET /reader/activities). 파일은 레포 밖에 두고 화면에 찍지 않는다.
  # 이 파일이 없으면 값이 빈 채로 배포돼 그 경로가 503을 돌려준다(홍보 사이트 연결 전 상태).
  $readerFile = Join-Path $HOME '.hihigh-secrets\apply-reader-secret.txt'
  if (Test-Path $readerFile) {
    $readerSecret = (Get-Content $readerFile -Raw).Trim()
    if ($readerSecret.Length -lt 32) { throw 'apply-reader-secret.txt 는 32자 이상이어야 해요.' }
    $overrides += "ApplyReaderSecret=$readerSecret"
  } else { Write-Host '(읽기 연결 비밀값 파일이 없어 홍보 사이트 읽기 경로는 꺼진 채로 배포해요)' -ForegroundColor Yellow }
  # sam 이 파라미터 값을 그대로 출력하므로 비밀값이 든 줄은 걸러서 보여 준다
  sam deploy --config-env prod --profile $AwsProfile --parameter-overrides @overrides 2>&1 | Where-Object { $_ -notmatch 'ApplyReaderSecret' }
  Check 'sam deploy'
}

Step '3/4 배포 결과 읽고 화면 설정(config.js) 쓰기'
$json = aws cloudformation describe-stacks --stack-name $StackName --profile $AwsProfile --region $Region --query 'Stacks[0].Outputs' --output json
Check 'describe-stacks'
$out = @{}
foreach ($o in ($json | ConvertFrom-Json)) { $out[$o.OutputKey] = $o.OutputValue }
foreach ($k in 'ActivitiesApiUrl','AdminAuthFunctionName','WebBucketName','WebDistributionId','WebUrl') {
  if (-not $out[$k]) { throw "배포 결과에 $k 값이 없어요" }
}
$apiBase = $out['ActivitiesApiUrl'] -replace '/activities$', ''
$configJs = @"
// deploy.ps1이 배포 결과(운영 API 주소)로 자동으로 쓴 파일이에요. 손으로 고치지 마세요.
export const config = {
  apiBaseUrl: '$apiBase',
  region: '$Region'
};
"@
[System.IO.File]::WriteAllText((Join-Path $PSScriptRoot 'web\src\config.js'), $configJs, (New-Object System.Text.UTF8Encoding $false))

Step '4/4 화면(web) 빌드 후 업로드'
Push-Location web
try {
  npm ci
  Check 'npm ci'
  npm run build
  Check 'npm run build'
} finally { Pop-Location }

aws s3 sync web/dist "s3://$($out['WebBucketName'])" --delete --profile $AwsProfile --region $Region
Check 's3 sync'
aws cloudfront create-invalidation --distribution-id $out['WebDistributionId'] --paths '/*' --profile $AwsProfile | Out-Null
Check 'cloudfront invalidation'

Write-Host "`n완료!" -ForegroundColor Green
Write-Host "  CloudFront 주소: $($out['WebUrl'])"
if ($out['SiteUrl']) { Write-Host "  부원이 쓰는 주소: $($out['SiteUrl'])" }
Write-Host "  API 주소(Vercel HIHIGH_API_BASE 에 쓸 값 확인용): $apiBase"
Write-Host "처음 한 번은 임원진 비밀번호를 발급하세요:  powershell -ExecutionPolicy Bypass -File .\reset-admin-password.ps1 -Prod"
