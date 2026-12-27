#!/bin/sh
# Собирает .env боевого окружения из terraform output и новых случайных секретов.
#   cd infra/terraform && sh render-env.sh > ../../.env.prod
# Файл .env.prod затем копируется на сервер как /opt/testmatica/.env (см. docs/deploy.md).
set -eu
# Terraform — установленный или из Docker (tf.sh).
if command -v terraform >/dev/null 2>&1; then TF="terraform"; else TF="sh $(dirname "$0")/tf.sh"; fi
$TF output -json | python3 -c '
import json, sys
o = {k: v["value"] for k, v in json.load(sys.stdin).items()}
print("DOMAIN=testmatica.ru")
print("LIVEKIT_DOMAIN=live.testmatica.ru")
print("ACME_EMAIL=info@testmatica.ru")
print("REGISTRY=" + o["registry"])
print("TAG=latest")
print("S3_ACCESS_KEY=" + o["s3_access_key"])
print("S3_SECRET_KEY=" + o["s3_secret_key"])
print("S3_BUCKET_FILES=testmatica-files")
print("S3_BUCKET_RECORDINGS=testmatica-recordings")
print("# true — когда проверена отправка с Timeweb (docs/deploy.md, шаг 4)")
print("EMAIL_ENABLED=false")
print("SMTP_HOST=smtp.timeweb.ru")
print("SMTP_PORT=587")
print("MAILBOX_USERNAME=no-reply@testmatica.ru")
print("MAILBOX_PASSWORD=")
print("PAYMENT_PROVIDER=disabled")
print("YOOKASSA_SHOP_ID=")
print("YOOKASSA_SECRET_KEY=")
print("YOOKASSA_LIVE=false")
'
sh "$(dirname "$0")/../prod/gen-secrets.sh"

cat <<'PROCTORING'
# UUID единственного педагога пилота. Пустое значение закрывает доступ.
AI_PILOT_TEACHER_ID=
PROCTORING_MODE=off
# Паспорта опубликованных задач. UUID доверенных устройств через запятую.
TASK_PROFILE_COMPUTE=false
TASK_PROFILE_DEVICE_IDS=
PROCTORING_VLLM_URL=
PROCTORING_VLLM_MODEL=Qwen/Qwen2.5-VL-7B-Instruct-AWQ
PROCTORING_VLLM_KEY=
PROCTORING

cat <<'IMMERS'

# Пилот immers.cloud. Только для профиля immers, расходы по умолчанию запрещены.
IMMERS_PROJECT_ID=
IMMERS_OWNER=
IMMERS_APP_ID=
IMMERS_APP_SECRET=
IMMERS_USER=
IMMERS_PASSWORD=
IMMERS_IMAGE_ID=
IMMERS_FLAVOR_ID=
IMMERS_NETWORK_ID=
IMMERS_KEY_NAME=
IMMERS_HOUR_KOP=0
IMMERS_EXTRAS_KOP=0
IMMERS_LIMIT_KOP=0
IMMERS_MAX_MINUTES=60
IMMERS_BUDGET_CONFIRMED=false
IMMERS
