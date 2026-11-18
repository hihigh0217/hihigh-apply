# 시험용 신청 사이트 배포 스크립트 (volunteer-club-api-test 폴더 전용)
# 사용법: 이 폴더에서  powershell -ExecutionPolicy Bypass -File .\deploy-test.ps1
#         화면(web)만 다시 올릴 때:  ... -File .\deploy-test.ps1 -WebOnly
param(
  [switch]$WebOnly
)

$ErrorActionPreference = 'Stop'
$StackName  = 'volunteer-club-api-test'
$AwsProfile = 'club-admin'
$Region     = 'ap-northeast-2'

function Step($msg) { Write-Host "`n== $msg ==" -ForegroundColor Cyan }
function Check($what) { if ($LASTEXITCODE -ne 0) { throw "$what 실패 (종료 코드 $LASTEXITCODE)" } }

# 안전장치: 운영 스택 · 운영 폴더에서는 절대 실행하지 않는다
if ($StackName -notmatch '-test$') { throw "스택 이름이 -test로 끝나지 않아요: $StackName" }
if ((Split-Path -Leaf $PSScriptRoot) -notmatch '-test$') { throw '시험용 폴더(volunteer-club-api-test)에서만 실행하세요.' }
Set-Location $PSScriptRoot

if (-not $WebOnly) {
  Step '1/4 서버(API) 빌드'
  sam build
  Check 'sam build'

  Step '2/4 서버(API) 배포 - 변경 목록이 나오면 확인 후 y'
  sam deploy --stack-name $StackName --profile $AwsProfile --region $Region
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
// 시험용 복제본: deploy-test.ps1이 자동으로 쓴 파일이에요. 손으로 고치지 마세요.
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

Write-Host "`n완료! 시험용 사이트 주소: $($out['WebUrl'])" -ForegroundColor Green
Write-Host "처음 한 번은 임원진 비밀번호를 발급하세요:  powershell -ExecutionPolicy Bypass -File .\reset-admin-password.ps1"
