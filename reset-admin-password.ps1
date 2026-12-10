# 임원진 공통 비밀번호 비상 초기화 / 처음 발급 (시험용 기본, 운영은 -Prod)
# AWS 권한(club-admin 프로필)이 있는 사람만 실행할 수 있어요. 사이트에서는 이 기능이 안 보여요.
# 사용법: powershell -ExecutionPolicy Bypass -File .\reset-admin-password.ps1        (시험)
#         powershell -ExecutionPolicy Bypass -File .\reset-admin-password.ps1 -Prod  (운영: 공용 계정 hihigh-apply 스택)
param([switch]$Prod)
$ErrorActionPreference = 'Stop'
$Region     = 'ap-northeast-2'
if ($Prod) {
  $StackName = 'hihigh-apply'; $AwsProfile = 'hihigh-club'
  $ca = Join-Path $HOME '.hihigh-secrets\aws-ca-bundle.pem'
  if ((Test-Path $ca) -and -not $env:AWS_CA_BUNDLE) { $env:AWS_CA_BUNDLE = $ca }
  $account = (aws sts get-caller-identity --query Account --output text --profile $AwsProfile).Trim()
  if ($LASTEXITCODE -ne 0 -or -not $account.EndsWith('3161')) { throw "공용 계정(끝자리 3161)이 아니에요: $account" }
} else {
  $StackName = 'volunteer-club-api-test'; $AwsProfile = 'club-admin'
  if ((Split-Path -Leaf $PSScriptRoot) -notmatch '-test$') { throw '시험용 폴더(volunteer-club-api-test)에서만 실행하세요. 운영은 -Prod.' }
}

$fn = aws cloudformation describe-stacks --stack-name $StackName --profile $AwsProfile --region $Region --query "Stacks[0].Outputs[?OutputKey=='AdminAuthFunctionName'].OutputValue" --output text
if ($LASTEXITCODE -ne 0 -or -not $fn -or $fn -eq 'None') { throw '배포 결과에서 AdminAuthFunctionName을 찾지 못했어요. deploy.ps1(시험은 deploy-test.ps1)을 먼저 실행하세요.' }

$answer = Read-Host '임원진 비밀번호를 새 임시 비밀번호로 바꿀까요? 지금 로그인한 기기는 모두 로그아웃돼요. (y/n)'
if ($answer -ne 'y') { Write-Host '취소했어요.'; exit 0 }

$payloadFile = Join-Path $env:TEMP 'hihigh-reset-payload.json'
$outFile     = Join-Path $env:TEMP 'hihigh-reset-result.json'
[System.IO.File]::WriteAllText($payloadFile, '{"action":"reset"}', (New-Object System.Text.UTF8Encoding $false))
try {
  aws lambda invoke --function-name $fn --cli-binary-format raw-in-base64-out --payload "fileb://$payloadFile" --profile $AwsProfile --region $Region $outFile | Out-Null
  if ($LASTEXITCODE -ne 0) { throw 'lambda invoke 실패' }
  $result = Get-Content $outFile -Raw | ConvertFrom-Json
  if (-not $result.ok) { throw "초기화 실패: $($result.message)" }
  Write-Host "`n임시 임원진 비밀번호: $($result.temporaryPassword)" -ForegroundColor Green
  Write-Host '사이트 임원진 로그인 후 [비밀번호 변경]에서 바로 새 비밀번호로 바꿔 주세요.'
} finally {
  Remove-Item $payloadFile, $outFile -ErrorAction SilentlyContinue
}
