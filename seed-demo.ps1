# [시험용] 가짜 활동 7개 + 내 신청 기록(참여 · 불참 · 취소 · 예정)을 넣어요.
# 먼저 임원진 화면 [명단]에 그 사람(이름 · 전화번호)이 올라가 있어야 해요. 여러 번 실행해도 같은 기록을 덮어써요.
# 사용법: powershell -ExecutionPolicy Bypass -File .\seed-demo.ps1
#         지난 활동을 전부 참여로 꽉 채우기(열매 나무 보기): ... -File .\seed-demo.ps1 -Full
param([switch]$Full)
$ErrorActionPreference = 'Stop'
$StackName  = 'volunteer-club-api-test'
$AwsProfile = 'club-admin'
$Region     = 'ap-northeast-2'
if ((Split-Path -Leaf $PSScriptRoot) -notmatch '-test$') { throw '시험용 폴더(volunteer-club-api-test)에서만 실행하세요.' }

$fn = aws cloudformation describe-stacks --stack-name $StackName --profile $AwsProfile --region $Region --query "Stacks[0].Outputs[?OutputKey=='DemoSeedFunctionName'].OutputValue" --output text
if ($LASTEXITCODE -ne 0 -or -not $fn -or $fn -eq 'None') { throw '배포 결과에서 DemoSeedFunctionName을 찾지 못했어요. deploy-test.ps1을 먼저 실행하세요.' }

$phone = Read-Host '명단에 올린 전화번호 (예: 01012345678)'

$payloadFile = Join-Path $env:TEMP 'hihigh-seed-payload.json'
$outFile     = Join-Path $env:TEMP 'hihigh-seed-result.json'
$payload = @{ phone = $phone; full = [bool]$Full } | ConvertTo-Json -Compress
[System.IO.File]::WriteAllText($payloadFile, $payload, (New-Object System.Text.UTF8Encoding $false))
try {
  aws lambda invoke --function-name $fn --cli-binary-format raw-in-base64-out --payload "fileb://$payloadFile" --profile $AwsProfile --region $Region $outFile | Out-Null
  if ($LASTEXITCODE -ne 0) { throw 'lambda invoke 실패' }
  $result = [System.IO.File]::ReadAllText($outFile, [System.Text.Encoding]::UTF8) | ConvertFrom-Json
  if (-not $result.ok) { throw $result.message }
  Write-Host "`n완료! $($result.member)님 기준으로 활동 $($result.activities)개, 신청 기록 $($result.applications)개를 넣었어요. (내 참여 $($result.participated)회)" -ForegroundColor Green
  Write-Host '사이트에서 그 전화번호로 로그인한 뒤 [내 활동]을 눌러 보세요.'
} finally {
  Remove-Item $payloadFile, $outFile -ErrorAction SilentlyContinue
}
