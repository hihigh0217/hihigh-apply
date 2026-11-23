# [한 번만 실행] 깃허브가 시험 사이트를 자동 배포할 수 있게 AWS를 준비해요.
# 사용법: 시험용 폴더(volunteer-club-api-test)에서
#   aws login --profile club-admin --region ap-northeast-2   (로그인이 끊겼을 때만)
#   powershell -ExecutionPolicy Bypass -File .\setup-github-deploy.ps1
# 만드는 것(여러 번 실행해도 안전, 이미 있으면 맞춰서 고침):
#   1) 깃허브 로그인 연결(OIDC)  2) 배포 파일 임시 보관 버킷(30일 뒤 자동 삭제)
#   3) CloudFormation 전용 역할(시험 스택 자원만, IAM은 volunteer-club-api-test-* 역할만)
#   4) 깃허브용 역할(SHK500/hihigh-apply 저장소의 feat/... 브랜치만, 시험 스택 · 시험 사이트 버킷 · 시험 CloudFront만)
# 비밀번호 · 키는 어디에도 저장하지 않아요. 운영 스택(volunteer-club-api-dev)에는 아무 권한도 주지 않아요.
$ErrorActionPreference = 'Stop'
$StackName  = 'volunteer-club-api-test'
$AwsProfile = 'club-admin'
$Region     = 'ap-northeast-2'
$Repo       = 'SHK500/hihigh-apply'
# 깃허브 새 형식(2026-07 이후 만든 저장소): 이름 뒤에 바뀌지 않는 번호가 붙음. 저장소 이름을 바꿔도 같은 저장소만 통과
$RepoSub    = 'SHK500@220650022/hihigh-apply@1462290173'
$GhRole     = 'hihigh-apply-test-github-deploy'
$CfnRole    = "$StackName-cfn-exec"
$GhHost     = 'token.actions.githubusercontent.com'

if ($StackName -notmatch '-test$') { throw '시험 스택에만 쓸 수 있어요.' }
if ((Split-Path -Leaf $PSScriptRoot) -notmatch '-test$') { throw '시험용 폴더(volunteer-club-api-test)에서만 실행하세요.' }

function Step($msg) { Write-Host "`n== $msg ==" -ForegroundColor Cyan }
# aws 명령 실행(실패해도 멈추지 않고 결과 코드만 돌려줌: '있는지 확인'용)
function Test-Aws { $old = $ErrorActionPreference; $ErrorActionPreference = 'Continue'; $out = & aws @args --profile $AwsProfile --region $Region 2>$null; $code = $LASTEXITCODE; $ErrorActionPreference = $old; return [pscustomobject]@{ Code = $code; Out = $out } }
# aws 명령 실행(실패하면 멈춤)
function Invoke-Aws { $out = & aws @args --profile $AwsProfile --region $Region; if ($LASTEXITCODE -ne 0) { throw "aws $($args[0]) $($args[1]) 실패" }; return $out }
$tmp = Join-Path $env:TEMP 'hihigh-gh-setup'
New-Item -ItemType Directory -Force -Path $tmp | Out-Null
function JsonFile($name, $obj) { $p = Join-Path $tmp $name; [System.IO.File]::WriteAllText($p, ($obj | ConvertTo-Json -Depth 10), (New-Object System.Text.UTF8Encoding $false)); return "file://$p" }

Step '0/4 계정 · 시험 스택 확인'
$Account = (Invoke-Aws sts get-caller-identity --query Account --output text).Trim()
$outs = (Invoke-Aws cloudformation describe-stacks --stack-name $StackName --query 'Stacks[0].Outputs' --output json) -join "`n" | ConvertFrom-Json
$o = @{}; foreach ($x in $outs) { $o[$x.OutputKey] = $x.OutputValue }
$WebBucket = $o['WebBucketName']; $DistId = $o['WebDistributionId']
if (-not $WebBucket -or -not $DistId) { throw '시험 스택에서 WebBucketName / WebDistributionId를 못 찾았어요. deploy-test.ps1을 먼저 한 번 실행하세요.' }
Write-Host "계정 $Account · 시험 사이트 버킷 $WebBucket · CloudFront $DistId"

Step '1/4 깃허브 로그인 연결(OIDC)'
$providerArn = "arn:aws:iam::${Account}:oidc-provider/$GhHost"
if ((Test-Aws iam get-open-id-connect-provider --open-id-connect-provider-arn $providerArn).Code -ne 0) {
  Invoke-Aws iam create-open-id-connect-provider --url "https://$GhHost" --client-id-list sts.amazonaws.com --thumbprint-list 6938fd4d98bab03faadb97b34396831e3780aea1 | Out-Null
  Write-Host '만들었어요.'
} else { Write-Host '이미 있어요.' }

Step '2/4 배포 파일 임시 보관 버킷'
$ArtBucket = "hihigh-apply-test-deploy-$Account"
if ((Test-Aws s3api head-bucket --bucket $ArtBucket).Code -ne 0) {
  Invoke-Aws s3api create-bucket --bucket $ArtBucket --create-bucket-configuration "LocationConstraint=$Region" | Out-Null
  Write-Host "만들었어요: $ArtBucket"
} else { Write-Host "이미 있어요: $ArtBucket" }
Invoke-Aws s3api put-public-access-block --bucket $ArtBucket --public-access-block-configuration 'BlockPublicAcls=true,IgnorePublicAcls=true,BlockPublicPolicy=true,RestrictPublicBuckets=true' | Out-Null
$life = JsonFile 'life.json' @{ Rules = @(@{ ID = 'expire-30d'; Status = 'Enabled'; Filter = @{ Prefix = '' }; Expiration = @{ Days = 30 } }) }
Invoke-Aws s3api put-bucket-lifecycle-configuration --bucket $ArtBucket --lifecycle-configuration $life | Out-Null

Step '3/4 CloudFormation 전용 역할'
$cfnTrust = JsonFile 'cfn-trust.json' @{ Version = '2012-10-17'; Statement = @(@{ Effect = 'Allow'; Principal = @{ Service = 'cloudformation.amazonaws.com' }; Action = 'sts:AssumeRole' }) }
if ((Test-Aws iam get-role --role-name $CfnRole).Code -ne 0) {
  Invoke-Aws iam create-role --role-name $CfnRole --assume-role-policy-document $cfnTrust --description 'CloudFormation role for the HI-HIGH test stack only' | Out-Null
} else { Invoke-Aws iam update-assume-role-policy --role-name $CfnRole --policy-document $cfnTrust | Out-Null }
Invoke-Aws iam attach-role-policy --role-name $CfnRole --policy-arn 'arn:aws:iam::aws:policy/PowerUserAccess' | Out-Null
$cfnIam = JsonFile 'cfn-iam.json' @{ Version = '2012-10-17'; Statement = @(@{
  Effect = 'Allow'
  Action = @('iam:CreateRole','iam:DeleteRole','iam:GetRole','iam:PassRole','iam:TagRole','iam:UntagRole','iam:UpdateRole','iam:UpdateAssumeRolePolicy','iam:AttachRolePolicy','iam:DetachRolePolicy','iam:PutRolePolicy','iam:DeleteRolePolicy','iam:GetRolePolicy','iam:ListRolePolicies','iam:ListAttachedRolePolicies','iam:ListRoleTags')
  Resource = "arn:aws:iam::${Account}:role/$StackName-*" }) }
Invoke-Aws iam put-role-policy --role-name $CfnRole --policy-name test-stack-roles-only --policy-document $cfnIam | Out-Null
Write-Host "준비됐어요: $CfnRole"

Step '4/4 깃허브용 역할'
$ghTrust = JsonFile 'gh-trust.json' @{ Version = '2012-10-17'; Statement = @(@{
  Effect = 'Allow'; Principal = @{ Federated = $providerArn }; Action = 'sts:AssumeRoleWithWebIdentity'
  Condition = @{ StringEquals = @{ "${GhHost}:aud" = 'sts.amazonaws.com' }; StringLike = @{ "${GhHost}:sub" = "repo:${RepoSub}:ref:refs/heads/feat/*" } } }) }
if ((Test-Aws iam get-role --role-name $GhRole).Code -ne 0) {
  Invoke-Aws iam create-role --role-name $GhRole --assume-role-policy-document $ghTrust --max-session-duration 3600 --description 'GitHub Actions deploy for HI-HIGH test stack only' | Out-Null
} else { Invoke-Aws iam update-assume-role-policy --role-name $GhRole --policy-document $ghTrust | Out-Null }
$stackArn = "arn:aws:cloudformation:${Region}:${Account}:stack/$StackName/*"
$ghPolicy = JsonFile 'gh-policy.json' @{ Version = '2012-10-17'; Statement = @(
  @{ Sid = 'TestStackOnly'; Effect = 'Allow'; Resource = $stackArn
     Action = @('cloudformation:CreateChangeSet','cloudformation:DescribeChangeSet','cloudformation:ExecuteChangeSet','cloudformation:DeleteChangeSet','cloudformation:ListChangeSets','cloudformation:DescribeStacks','cloudformation:DescribeStackEvents','cloudformation:DescribeStackResource','cloudformation:DescribeStackResources','cloudformation:ListStackResources','cloudformation:GetTemplate') },
  @{ Sid = 'SamTransform'; Effect = 'Allow'; Action = 'cloudformation:CreateChangeSet'; Resource = "arn:aws:cloudformation:${Region}:aws:transform/Serverless-2016-10-31" },
  @{ Sid = 'TemplateRead'; Effect = 'Allow'; Action = @('cloudformation:GetTemplateSummary','cloudformation:ValidateTemplate'); Resource = '*' },
  @{ Sid = 'PassCfnRole'; Effect = 'Allow'; Action = 'iam:PassRole'; Resource = "arn:aws:iam::${Account}:role/$CfnRole"; Condition = @{ StringEquals = @{ 'iam:PassedToService' = 'cloudformation.amazonaws.com' } } },
  @{ Sid = 'Buckets'; Effect = 'Allow'; Action = @('s3:ListBucket','s3:GetBucketLocation'); Resource = @("arn:aws:s3:::$ArtBucket", "arn:aws:s3:::$WebBucket") },
  @{ Sid = 'BucketObjects'; Effect = 'Allow'; Action = @('s3:GetObject','s3:PutObject','s3:DeleteObject'); Resource = @("arn:aws:s3:::$ArtBucket/*", "arn:aws:s3:::$WebBucket/*") },
  @{ Sid = 'Invalidate'; Effect = 'Allow'; Action = 'cloudfront:CreateInvalidation'; Resource = "arn:aws:cloudfront::${Account}:distribution/$DistId" }
) }
Invoke-Aws iam put-role-policy --role-name $GhRole --policy-name test-deploy-only --policy-document $ghPolicy | Out-Null
Remove-Item -Recurse -Force $tmp -ErrorAction SilentlyContinue

$roleArn = "arn:aws:iam::${Account}:role/$GhRole"
Write-Host "`n완료! 아래 한 줄을 Claude에게 그대로 보내 주세요." -ForegroundColor Green
Write-Host $roleArn -ForegroundColor Yellow
