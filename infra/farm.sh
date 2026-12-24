#!/usr/bin/env bash
# Smart Farm AWS tooling: check | plan | build | deploy | verify | outputs | telegram | https | destroy
# Never prints secrets. Billable steps (build, deploy) ask for confirmation unless FARM_CONFIRM=yes.
set -euo pipefail

HERE=$(cd "$(dirname "$0")" && pwd)
BACKEND=$(cd "$HERE/.." && pwd)
FRONTEND=${FRONTEND_DIR:-$(cd "$BACKEND/../smart-farm-iot-socket-frontend-aws" 2>/dev/null && pwd || echo "")}
PREFIX=${FARM_PREFIX:-smart-farm}
export AWS_REGION=${AWS_REGION:-us-east-1} AWS_DEFAULT_REGION=${AWS_REGION:-us-east-1}
BUILD_STACK="$PREFIX-build"
APP_STACK="$PREFIX"
STATE="$HERE/.state"            # gitignored: CSRs (public) and the last change set name
WEATHER_SOURCE=${WEATHER_SOURCE:-simulated}
ALERT_EMAIL=${ALERT_EMAIL:-}
ALLOWED_CIDR=${ALLOWED_CIDR:-0.0.0.0/0}

say() { printf '\033[1m==> %s\033[0m\n' "$*"; }
die() { printf 'ERROR: %s\n' "$*" >&2; exit 1; }
confirm() {
  [ "${FARM_CONFIRM:-}" = yes ] && return 0
  printf '%s Type "yes" to continue: ' "$1"; read -r answer; [ "$answer" = yes ] || die "cancelled"
}
py() { python3 -c "$@"; }

stack_status() { aws cloudformation describe-stacks --stack-name "$1" --query 'Stacks[0].StackStatus' --output text 2>/dev/null || echo NONE; }
stack_output() { aws cloudformation describe-stacks --stack-name "$1" --query "Stacks[0].Outputs[?OutputKey=='$2'].OutputValue" --output text; }

image_tag() {
  [ -n "$FRONTEND" ] || die "frontend worktree not found; set FRONTEND_DIR"
  # Last commit that changed an image input, so docs/infra commits do not force a rebuild.
  local backend frontend
  backend=$(git -C "$BACKEND" log -1 --format=%h --abbrev=8 -- app clients live requirements.txt Dockerfile .dockerignore)
  frontend=$(git -C "$FRONTEND" log -1 --format=%h --abbrev=8 -- . ':!*.md' ':!docs')
  echo "$backend-$frontend"
}

require_clean() {
  # Images are built from `git archive HEAD`; tracked edits would silently be left out.
  local repo=$1
  if [ -n "$(git -C "$repo" status --porcelain --untracked-files=no -- . ':!README.md')" ]; then
    git -C "$repo" status --short --untracked-files=no
    die "$repo has uncommitted tracked changes; commit them so the image matches a commit"
  fi
}

cmd_check() {
  say "Tools"
  for tool in aws git openssl python3 zip curl; do
    command -v "$tool" >/dev/null && echo "  ok  $tool" || die "$tool not found"
  done
  aws --version
  say "Credentials (account id only)"
  aws sts get-caller-identity --query Account --output text || die "no AWS credentials (aws configure sso / aws login)"
  echo "  region: $AWS_REGION"
  say "Git state"
  require_clean "$BACKEND"; require_clean "$FRONTEND"
  echo "  image tag: $(image_tag)"
  if command -v cfn-lint >/dev/null; then say "cfn-lint"; cfn-lint --regions "$AWS_REGION" -- "$HERE/build.yaml" "$HERE/farm.yaml"; fi
  say "Template validation (API, free)"
  aws cloudformation validate-template --template-body "file://$HERE/build.yaml" >/dev/null && echo "  ok  build.yaml"
  if [ "$(stack_status "$BUILD_STACK")" != NONE ]; then
    upload_template >/dev/null
    aws cloudformation validate-template --template-url "$(template_url)" >/dev/null && echo "  ok  farm.yaml"
  else
    echo "  farm.yaml is validated after the build stack exists (template > 51 KB inline limit is avoided via S3)"
  fi
}

cost_table() {
  cat <<'EOF'
Estimated us-east-1 on-demand prices (verify in the AWS Pricing Calculator; free tier not assumed)
  Resource                              ~USD/hour   Notes
  NAT Gateway (1) + data                 0.045+     +0.045/GB processed
  Application Load Balancer              0.0225+    +LCU (~0.008 at demo load)
  Public IPv4 x3 (ALB x2, NAT EIP)       0.015
  EC2 t4g.small (Server)                 0.0168
  EC2 t4g.micro (Clients)                0.0084
  EBS gp3 16 GB x2                       0.0035
  CloudWatch Logs + Flow Logs            ~0.005     0.50/GB ingested; retention 7 d / 3 d
  IoT Core, Rules, DynamoDB, Lambda, SNS ~0.003     on-demand, ~0.5 msg/s
  ECR storage, S3, SQS, SSM (standard)   ~0.000     cents per month
  ---------------------------------------------------------------
  Running total                          ~0.12/h    ~2.9/day, ~85/month if forgotten
  One-off: CodeBuild ARM small           ~0.02-0.05 per image build (5-10 min)
EOF
}

cmd_plan() {
  local tag; tag=$(image_tag)
  say "Plan (nothing is created by this command)"
  cat <<EOF
Region: $AWS_REGION   Prefix: $PREFIX   Image tag: $tag
Stack $BUILD_STACK: 3 ECR repos (immutable tags, empty on delete), S3 artifact bucket, ARM64 CodeBuild, 7-day log group
Stack $APP_STACK:
  VPC 10.20.0.0/16, 2 public + 2 private subnets, IGW, 1 NAT Gateway (public-a), VPC Flow Logs (3 d)
  Internet-facing HTTP ALB (public a/b) -> Server :80 only
  EC2 Server ($( [ -n "${SERVER_TYPE:-}" ] && echo "$SERVER_TYPE" || echo t4g.small)) + Client (t4g.micro), private-a, no public IP, no SSH; SSM Session Manager
  SG: ALB 80 from $ALLOWED_CIDR; Server 80 from ALB, 5050/8000 from Client SG; PostgreSQL not exposed
  IoT: things $PREFIX-pump / -client-a / -client-b, 2 certificates (keys only in SSM SecureString), least-privilege policies
  IoT Rule farm/field-01/+/telemetry -> DynamoDB telemetry + Lambda alerts (2 retries, SQS DLQ), errors -> CloudWatch
  DynamoDB x2 on-demand (TTL 7 d), SNS topic${ALERT_EMAIL:+ + email subscription (needs confirmation)}, 2 CloudWatch alarms
Secrets (SSM SecureString, created by deploy, deleted by destroy):
  /$PREFIX/server/demo-token, /$PREFIX/server/postgres-password (random)
  /$PREFIX/client/iot-key-a|b (generated locally, never written to the repo)
  /$PREFIX/client/cwa-api-key (only if CWA_API_KEY is in .env and WEATHER_SOURCE=cwa)
EOF
  cost_table
  if [ "$(stack_status "$APP_STACK")" != NONE ] && [ "$(stack_status "$BUILD_STACK")" != NONE ]; then
    say "Change set preview for existing stack"
    prepare_parameters "$tag" preview
    change_set "$APP_STACK" UPDATE preview || true
  fi
}

ensure_build_stack() {
  local status; status=$(stack_status "$BUILD_STACK")
  case "$status" in
    NONE)
      say "Creating $BUILD_STACK"
      aws cloudformation create-stack --stack-name "$BUILD_STACK" --template-body "file://$HERE/build.yaml" \
        --parameters "ParameterKey=Prefix,ParameterValue=$PREFIX" --capabilities CAPABILITY_IAM \
        --tags "Key=project,Value=$PREFIX" >/dev/null
      aws cloudformation wait stack-create-complete --stack-name "$BUILD_STACK" ;;
    *_COMPLETE)
      aws cloudformation update-stack --stack-name "$BUILD_STACK" --template-body "file://$HERE/build.yaml" \
        --parameters "ParameterKey=Prefix,ParameterValue=$PREFIX" --capabilities CAPABILITY_IAM >/dev/null 2>&1 \
        && aws cloudformation wait stack-update-complete --stack-name "$BUILD_STACK" || true ;;
    *) die "$BUILD_STACK is $status; fix or destroy first" ;;
  esac
  BUCKET=$(stack_output "$BUILD_STACK" ArtifactBucket)
  REGISTRY=$(stack_output "$BUILD_STACK" Registry)
}

images_exist() {
  local tag=$1 name
  for name in server client web; do
    aws ecr describe-images --repository-name "$PREFIX/$name" --image-ids "imageTag=$tag" >/dev/null 2>&1 || return 1
  done
}

cmd_build() {
  require_clean "$BACKEND"; require_clean "$FRONTEND"
  local tag; tag=$(image_tag)
  confirm "Build ARM64 images $tag in CodeBuild (creates $BUILD_STACK if missing; ~0.05 USD)."
  ensure_build_stack
  if images_exist "$tag"; then say "Images $tag already in ECR (tags are immutable); skipping build"; return; fi
  local work; work=$(mktemp -d)
  say "Packaging committed code (git archive HEAD; .env and untracked files are never included)"
  mkdir -p "$work/src"
  git -C "$BACKEND" archive --format=tar --prefix=backend/ HEAD | tar -x -C "$work/src"
  git -C "$FRONTEND" archive --format=tar --prefix=frontend/ HEAD | tar -x -C "$work/src"
  if find "$work/src" \( -name '.env' -o -name '*.pem' -o -name '*.key' \) | grep -q .; then die "secret-like file in archive"; fi
  (cd "$work/src" && zip -qr "$work/source.zip" .)
  aws s3 cp "$work/source.zip" "s3://$BUCKET/source/$tag.zip" --only-show-errors
  rm -rf "$work"
  say "Starting CodeBuild"
  local build_id status
  build_id=$(aws codebuild start-build --project-name "$PREFIX-images" \
    --environment-variables-override "name=IMAGE_TAG,value=$tag,type=PLAINTEXT" --query build.id --output text)
  echo "  $build_id (logs: /aws/codebuild/$PREFIX-images)"
  while :; do
    status=$(aws codebuild batch-get-builds --ids "$build_id" --query 'builds[0].buildStatus' --output text)
    [ "$status" = IN_PROGRESS ] || break
    sleep 15; printf '.'
  done; echo
  [ "$status" = SUCCEEDED ] || die "CodeBuild $status; see the log group above"
  images_exist "$tag" || die "build succeeded but images are missing"
  say "Images pushed: $REGISTRY/$PREFIX/{server,client,web}:$tag"
}

put_secret() {  # name, value from stdin; value never on the command line or in logs
  local name=$1 work; work=$(mktemp -d); chmod 700 "$work"
  py 'import json,sys; print(json.dumps({"Name": sys.argv[1], "Value": sys.stdin.read(), "Type": "SecureString", "Overwrite": True, "Tier": "Standard"}))' "$name" > "$work/in.json"
  aws ssm put-parameter --cli-input-json "file://$work/in.json" >/dev/null
  rm -rf "$work"
}
param_exists() { aws ssm get-parameter --name "$1" --query Parameter.Name --output text >/dev/null 2>&1; }

ensure_secrets() {
  say "Secrets in SSM Parameter Store (values are not printed)"
  param_exists "/$PREFIX/server/demo-token" || openssl rand -hex 24 | tr -d '\n' | put_secret "/$PREFIX/server/demo-token"
  param_exists "/$PREFIX/server/postgres-password" || openssl rand -hex 24 | tr -d '\n' | put_secret "/$PREFIX/server/postgres-password"
  if [ "$WEATHER_SOURCE" = cwa ]; then
    [ -f "$BACKEND/.env" ] || die "WEATHER_SOURCE=cwa needs CWA_API_KEY in .env"
    py 'import sys
for line in open(sys.argv[1], encoding="utf-8"):
    k, _, v = line.strip().partition("=")
    if k == "CWA_API_KEY": sys.stdout.write(v.strip().strip("\"\x27")); break' "$BACKEND/.env" | put_secret "/$PREFIX/client/cwa-api-key"
  fi
  mkdir -p "$STATE"; chmod 700 "$STATE"
  local group
  for group in a b; do
    if [ -s "$STATE/client-$group.csr" ] && param_exists "/$PREFIX/client/iot-key-$group"; then continue; fi
    # New key pair: private key goes straight to SSM and is deleted locally; only the CSR is kept.
    local work; work=$(mktemp -d); chmod 700 "$work"
    openssl ecparam -name prime256v1 -genkey -noout -out "$work/key.pem" 2>/dev/null
    openssl req -new -key "$work/key.pem" -subj "/CN=$PREFIX-client-$group" -out "$STATE/client-$group.csr" 2>/dev/null
    put_secret "/$PREFIX/client/iot-key-$group" < "$work/key.pem"
    rm -rf "$work"
    echo "  new IoT key pair for client $group"
  done
}

upload_lambda() {
  local work sha; work=$(mktemp -d)
  sha=$(git -C "$BACKEND" rev-parse --short=8 HEAD)
  git -C "$BACKEND" show "HEAD:cloud/alert_handler.py" > "$work/alert_handler.py"
  (cd "$work" && zip -q lambda.zip alert_handler.py)
  LAMBDA_KEY="lambda/alert_handler-$sha.zip"
  aws s3 cp "$work/lambda.zip" "s3://$BUCKET/$LAMBDA_KEY" --only-show-errors
  rm -rf "$work"
}
template_url() { echo "https://$BUCKET.s3.$AWS_REGION.amazonaws.com/templates/farm.yaml"; }
upload_template() {
  BUCKET=${BUCKET:-$(stack_output "$BUILD_STACK" ArtifactBucket)}
  aws s3 cp "$HERE/farm.yaml" "s3://$BUCKET/templates/farm.yaml" --only-show-errors
}

prepare_parameters() {
  local tag=$1 mode=${2:-}
  BUCKET=${BUCKET:-$(stack_output "$BUILD_STACK" ArtifactBucket)}
  REGISTRY=${REGISTRY:-$(stack_output "$BUILD_STACK" Registry)}
  if [ "$mode" != preview ]; then ensure_secrets; fi
  upload_lambda; upload_template
  local endpoint; endpoint=$(aws iot describe-endpoint --endpoint-type iot:Data-ATS --query endpointAddress --output text)
  mkdir -p "$STATE"
  py 'import json,sys,pathlib
a=dict(zip(sys.argv[1::2], sys.argv[2::2]))
state=pathlib.Path(a.pop("STATE"))
a["ClientACsr"]=(state/"client-a.csr").read_text(); a["ClientBCsr"]=(state/"client-b.csr").read_text()
print(json.dumps([{"ParameterKey":k,"ParameterValue":v} for k,v in a.items()]))' \
    STATE "$STATE" Prefix "$PREFIX" ImageTag "$tag" Registry "$REGISTRY" ArtifactBucket "$BUCKET" \
    LambdaKey "$LAMBDA_KEY" IotEndpoint "$endpoint" AlertEmail "$ALERT_EMAIL" AllowedCidr "$ALLOWED_CIDR" \
    WeatherSource "$WEATHER_SOURCE" ServerInstanceType "${SERVER_TYPE:-t4g.small}" ClientInstanceType "${CLIENT_TYPE:-t4g.micro}" \
    > "$STATE/parameters.json"
}

change_set() {  # stack, CREATE|UPDATE, [preview]
  local stack=$1 type=$2 mode=${3:-} name="deploy-$(date +%Y%m%d%H%M%S)"
  aws cloudformation create-change-set --stack-name "$stack" --change-set-name "$name" --change-set-type "$type" \
    --template-url "$(template_url)" --parameters "file://$STATE/parameters.json" \
    --capabilities CAPABILITY_IAM --tags "Key=project,Value=$PREFIX" >/dev/null
  if ! aws cloudformation wait change-set-create-complete --stack-name "$stack" --change-set-name "$name" 2>/dev/null; then
    local reason; reason=$(aws cloudformation describe-change-set --stack-name "$stack" --change-set-name "$name" --query StatusReason --output text)
    aws cloudformation delete-change-set --stack-name "$stack" --change-set-name "$name" >/dev/null 2>&1 || true
    if echo "$reason" | grep -q "didn't contain changes"; then echo "  no changes"; return 1; fi
    die "change set failed: $reason"
  fi
  aws cloudformation describe-change-set --stack-name "$stack" --change-set-name "$name" \
    --query 'Changes[].ResourceChange.[Action,LogicalResourceId,ResourceType,Replacement]' --output table
  if [ "$mode" = preview ]; then
    aws cloudformation delete-change-set --stack-name "$stack" --change-set-name "$name" >/dev/null; return 0
  fi
  CHANGE_SET=$name
}

cmd_deploy() {
  require_clean "$BACKEND"; require_clean "$FRONTEND"
  local tag; tag=$(image_tag)
  cost_table
  confirm "Deploy $APP_STACK with images $tag. This starts hourly charges (~0.12 USD/h) until destroy."
  ensure_build_stack
  images_exist "$tag" || die "images $tag not in ECR; run: infra/farm.sh build"
  prepare_parameters "$tag"
  local status type; status=$(stack_status "$APP_STACK")
  case "$status" in
    NONE|REVIEW_IN_PROGRESS) type=CREATE ;;
    ROLLBACK_COMPLETE) die "$APP_STACK is ROLLBACK_COMPLETE; run destroy first" ;;
    *_COMPLETE) type=UPDATE ;;
    *) die "$APP_STACK is $status" ;;
  esac
  say "Change set ($type)"
  change_set "$APP_STACK" "$type" || { cmd_outputs; return; }
  aws cloudformation execute-change-set --stack-name "$APP_STACK" --change-set-name "$CHANGE_SET"
  say "Waiting for $APP_STACK (about 5-8 minutes)"
  if [ "$type" = CREATE ]; then
    aws cloudformation wait stack-create-complete --stack-name "$APP_STACK" || failed_events
  else
    aws cloudformation wait stack-update-complete --stack-name "$APP_STACK" || failed_events
  fi
  cmd_outputs
  echo "Containers need 2-4 more minutes to boot; then run: infra/farm.sh verify"
}

failed_events() {
  aws cloudformation describe-stack-events --stack-name "$APP_STACK" \
    --query "StackEvents[?contains(ResourceStatus,'FAILED')].[LogicalResourceId,ResourceStatusReason]" --output table | head -30
  die "stack operation failed"
}

cmd_outputs() {
  aws cloudformation describe-stacks --stack-name "$APP_STACK" --query 'Stacks[0].Outputs[].[OutputKey,OutputValue]' --output table
  local server client
  server=$(stack_output "$APP_STACK" ServerInstanceId); client=$(stack_output "$APP_STACK" ClientInstanceId)
  echo "Shell:  aws ssm start-session --target $server   (Client: $client)"
}

check() { if eval "$2" 2>/dev/null; then echo "  PASS  $1"; else echo "  FAIL  $1"; FAILED=$((FAILED+1)); fi; }

cmd_verify() {
  FAILED=0
  local url server client origin
  url=$(stack_output "$APP_STACK" Url); server=$(stack_output "$APP_STACK" ServerInstanceId); client=$(stack_output "$APP_STACK" ClientInstanceId)
  origin=$(echo "$url" | tr "[:upper:]" "[:lower:]")  # browsers and the ALB lowercase the host
  say "Waiting for the ALB target (up to 6 minutes)"
  for _ in $(seq 1 36); do curl -fsS -m 5 "$url/api/v1/health" >/dev/null 2>&1 && break; sleep 10; printf '.'; done; echo
  # The Client host can finish booting a few minutes after the Server; give its devices time to report.
  for _ in $(seq 1 18); do
    curl -fsS -m 5 "$url/api/v1/dashboard" 2>/dev/null | python3 -c 'import json,sys; sys.exit(json.load(sys.stdin)["data"]["summary"]["online_devices"]!=4)' 2>/dev/null && break
    sleep 10; printf '.'
  done; echo
  say "Checks against $url"
  check "ALB health via nginx -> API" "curl -fsS -m 5 '$url/api/v1/health' >/dev/null"
  check "Web page served" "curl -fsS -m 5 '$url/' | grep -qi '<html'"
  check "4 devices online (TCP reports arriving)" \
    "curl -fsS -m 5 '$url/api/v1/dashboard' | python3 -c 'import json,sys; d=json.load(sys.stdin)[\"data\"]; sys.exit(d[\"summary\"][\"online_devices\"]!=4)'"
  check "PostgreSQL history enabled" \
    "curl -fsS -m 5 '$url/api/v1/dashboard' | python3 -c 'import json,sys; sys.exit(not json.load(sys.stdin)[\"data\"][\"history_enabled\"])'"
  check "AWS integration enabled" \
    "curl -fsS -m 5 '$url/api/v1/cloud/status' | grep -q '\"enabled\":true'"
  check "Cross-origin write rejected by nginx (403)" \
    "[ \"\$(curl -s -o /dev/null -w '%{http_code}' -m 5 -X POST -H 'Origin: http://evil.example' -H 'Content-Type: application/json' -d '{\"pump_on\":true}' '$url/api/v1/cloud/pump')\" = 403 ]"
  check "Pump ON acknowledged by Client B through the Shadow (<= 20 s)" "pump_round_trip '$url' '$origin' true"
  check "Pump returned to scenario control" "pump_round_trip '$url' '$origin' null"
  check "Cloud telemetry in DynamoDB (7-day query)" \
    "curl -fsS -m 10 '$url/api/v1/cloud/telemetry?device_id=soil-01&limit=5' | python3 -c 'import json,sys; sys.exit(len(json.load(sys.stdin)[\"data\"])==0)'"
  check "Server and Client registered in SSM" \
    "[ \"\$(aws ssm describe-instance-information --filters Key=InstanceIds,Values=$server,$client --query 'length(InstanceInformationList)' --output text)\" = 2 ]"
  check "Instances have no public IP" \
    "[ -z \"\$(aws ec2 describe-instances --instance-ids $server $client --query 'Reservations[].Instances[].PublicIpAddress' --output text)\" ]"
  check "Container logs in CloudWatch" \
    "[ \"\$(aws logs describe-log-streams --log-group-name /$PREFIX/client --query 'length(logStreams)' --output text)\" -ge 2 ]"
  check "IoT Rule has not logged errors" \
    "[ \"\$(aws logs describe-log-streams --log-group-name /$PREFIX/iot-rule-errors --query 'length(logStreams)' --output text)\" = 0 ]"
  check "Alert Lambda dead-letter queue empty" \
    "[ \"\$(aws sqs get-queue-attributes --queue-url \"$(stack_output "$APP_STACK" DeadLetterQueueUrl)\" --attribute-names ApproximateNumberOfMessages --query Attributes.ApproximateNumberOfMessages --output text)\" = 0 ]"
  echo
  echo "Manual (needs a person): SNS email confirmed; drought -> alert mail; disconnect -> offline + recovery mail."
  [ "$FAILED" = 0 ] || die "$FAILED check(s) failed"
  say "All automated checks passed"
}

pump_round_trip() {  # url origin true|false|null
  local url=$1 origin=$2 value=$3
  curl -fsS -m 10 -X POST -H "Origin: $origin" -H 'Content-Type: application/json' -d "{\"pump_on\":$value}" "$url/api/v1/cloud/pump" >/dev/null || return 1
  [ "$value" = null ] && return 0
  for _ in $(seq 1 20); do
    curl -fsS -m 5 "$url/api/v1/cloud/pump" | python3 -c "import json,sys; s=json.load(sys.stdin)['data']['state']; sys.exit(s.get('reported',{}).get('pump_on') is not $( [ "$value" = true ] && echo True || echo False ))" && return 0
    sleep 1
  done
  return 1
}

cmd_telegram() {
  aws sts get-caller-identity >/dev/null 2>&1 || die "AWS session expired; run: aws login"
  local value
  value=$(python3 "$HERE/telegram_setup.py") || die "Telegram not set up"
  printf '%s' "$value" | put_secret "/$PREFIX/alerts/telegram"
  say "Saved encrypted in SSM (/$PREFIX/alerts/telegram)"
}

cmd_https() {  # publish the Cloudflare Worker that serves the ALB over HTTPS
  local url; url=$(stack_output "$APP_STACK" Url) && [ -n "$url" ] || die "no $APP_STACK Url; log in and deploy first"
  WRANGLER_SEND_METRICS=false npx -y wrangler@4 deploy -c "$HERE/cloudflare/wrangler.toml" --name "$PREFIX" --var "UPSTREAM:$url"
}

cmd_destroy() {
  confirm "Delete stacks $APP_STACK and $BUILD_STACK, ECR images, artifacts, logs and /$PREFIX/* secrets. Data is not recoverable."
  CERT_IDS=""
  if [ "$(stack_status "$APP_STACK")" != NONE ]; then
    CERT_IDS="$(stack_output "$APP_STACK" ClientACertificateId) $(stack_output "$APP_STACK" ClientBCertificateId)"
    say "Deleting $APP_STACK (about 5-10 minutes; NAT and ENIs take the longest)"
    aws cloudformation delete-stack --stack-name "$APP_STACK"
    aws cloudformation wait stack-delete-complete --stack-name "$APP_STACK" || {
      aws cloudformation describe-stack-events --stack-name "$APP_STACK" \
        --query "StackEvents[?ResourceStatus=='DELETE_FAILED'].[LogicalResourceId,ResourceStatusReason]" --output table
      die "app stack delete failed; fix the resource above and rerun destroy"; }
  fi
  if [ "$(stack_status "$BUILD_STACK")" != NONE ]; then
    BUCKET=$(stack_output "$BUILD_STACK" ArtifactBucket)
    say "Emptying s3://$BUCKET"
    aws s3 rm "s3://$BUCKET" --recursive --only-show-errors || true
    say "Deleting $BUILD_STACK (ECR repositories are emptied automatically)"
    aws cloudformation delete-stack --stack-name "$BUILD_STACK"
    aws cloudformation wait stack-delete-complete --stack-name "$BUILD_STACK" || die "build stack delete failed"
  fi
  say "Deleting SSM parameters under /$PREFIX/"
  local names; names=$(aws ssm get-parameters-by-path --path "/$PREFIX" --recursive --query 'Parameters[].Name' --output text)
  [ -n "$names" ] && aws ssm delete-parameters --names $names >/dev/null
  rm -f "$STATE"/client-*.csr "$STATE/parameters.json"
  echo "If you published the HTTPS address, remove it too: npx wrangler@4 delete --name $PREFIX"
  cmd_leftovers
}

cmd_leftovers() {
  say "Leftover scan (should all be empty)"
  echo "  stacks:      $(aws cloudformation list-stacks --stack-status-filter CREATE_COMPLETE UPDATE_COMPLETE ROLLBACK_COMPLETE DELETE_FAILED --query "StackSummaries[?starts_with(StackName,'$PREFIX')].StackName" --output text)"
  echo "  log groups:  $(aws logs describe-log-groups --query "logGroups[?contains(logGroupName,'$PREFIX')].logGroupName" --output text)"
  echo "  ECR repos:   $(aws ecr describe-repositories --query "repositories[?starts_with(repositoryName,'$PREFIX/')].repositoryName" --output text 2>/dev/null)"
  echo "  IoT things:  $(aws iot list-things --query "things[?starts_with(thingName,'$PREFIX')].thingName" --output text)"
  echo "  EIPs:        $(aws ec2 describe-addresses --filters "Name=tag:Name,Values=$PREFIX-*" --query 'Addresses[].PublicIp' --output text)"
  echo "  NAT GWs:     $(aws ec2 describe-nat-gateways --filter "Name=tag:Name,Values=$PREFIX-*" "Name=state,Values=pending,available,deleting" --query 'NatGateways[].NatGatewayId' --output text)"
  echo "  volumes:     $(aws ec2 describe-volumes --filters Name=status,Values=available --query 'Volumes[].VolumeId' --output text) (unattached, any project)"
  local id; for id in ${CERT_IDS:-}; do
    aws iot describe-certificate --certificate-id "$id" >/dev/null 2>&1 && echo "  certificate still exists: $id"
  done
  echo "  SSM params:  $(aws ssm get-parameters-by-path --path "/$PREFIX" --recursive --query 'Parameters[].Name' --output text)"
}

case "${1:-}" in
  check|plan|build|deploy|verify|outputs|telegram|https|destroy|leftovers) "cmd_$1" ;;
  *) echo "usage: $0 {check|plan|build|deploy|verify|outputs|telegram|https|destroy|leftovers}"; exit 2 ;;
esac
