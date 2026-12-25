#!/usr/bin/env bash
# Локальная команда. Проверка по умолчанию ничего не меняет. UUID не передаётся в аргументах SSH.
set -euo pipefail
cd "$(dirname "$0")/../.."
action=${1:-check}
case "$action" in
  check|enable|personal|stop-compute)
    owner=$(sed -n 's/^AI_PILOT_TEACHER_ID=//p' infra/timeweb/pilot.env)
    [[ "$owner" =~ ^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$ ]] || exit 2 ;;
  disable) owner="" ;;
  *) exit 2 ;;
esac
{
  printf 'action=%s\nowner=%s\n' "$action" "$owner"
  cat <<'REMOTE'
set -eu
cd /opt/testmatica
umask 077
unset AI_PILOT_TEACHER_ID PROCTORING_MODE COMPOSE_PROFILES TAG
compose() { docker compose -f compose.prod.yaml "$@"; }
sql() {
  compose exec -T postgres psql -X -U postgres -d "$1" -v ON_ERROR_STOP=1 -Atq \
    -c "BEGIN READ ONLY; SET LOCAL statement_timeout='5s'; $2; COMMIT" </dev/null
}
if [ "$action" != disable ]; then
  test "$(sql identity "SELECT count(*) FROM users u JOIN user_roles r ON r.user_id=u.id WHERE u.id='$owner' AND u.status='active' AND u.email_verified_at IS NOT NULL AND r.role='teacher'")" = 1
  test "$(sql billing "SELECT count(*) FROM subscriptions WHERE user_id='$owner' AND plan='basic' AND period_end>now()")" = 1
  echo "Подтверждены аккаунт учителя и активный Plus"
fi
if ! grep -q '^  proctoring:$' compose.prod.yaml; then
  echo "Версия с пилотом ещё не установлена"
  test "$action" = check
  exit
fi
services="assessment proctoring proctoring-cpu proctoring-analysis"
has_compute=0
if grep -q '^  compute:$' compose.prod.yaml; then
  services="$services compute"
  has_compute=1
fi
verify() {
  for svc in $services; do
    expected=$2
    if [ "$svc" = assessment ]; then expected=off; fi
    compose exec -T "$svc" python -c '
import os,sys
if os.environ["AI_PILOT_TEACHER_ID"] != sys.stdin.readline().strip(): sys.exit(1)
if os.getenv("PROCTORING_MODE","off") != sys.argv[1]: sys.exit(1)
' "$expected" <<VALUE || return 1
$1
VALUE
  done
  compose exec -T assessment python -c '
import json
from urllib.request import urlopen
import sys
for name in ["assessment","proctoring"] + (["compute"] if sys.argv[1]=="1" else []):
    with urlopen(f"http://{name}:8000/ready",timeout=3) as r:
        if json.load(r)["status"]!="ready": raise SystemExit(1)
' "$has_compute" </dev/null
}
if [ "$action" != disable ]; then
  assigned=$(sed -n 's/^AI_PILOT_TEACHER_ID=//p' .env)
  test -z "$assigned" || test "$assigned" = "$owner"
  current=$(sed -n 's/^PROCTORING_MODE=//p' .env)
  current=${current:-off}
  case "$current" in off|compute) ;; *) echo "Проверьте текущий режим"; exit 1 ;; esac
  verify "$assigned" "$current"
  if [ "$action" = check ]; then
    if [ -z "$assigned" ]; then echo "Пилот закрыт"; else echo "Допущен только заданный учитель"; fi
    echo "Режим обработки: $current"
    exit 0
  fi
  if [ "$action" = enable ]; then
    test -z "$assigned"
  else
    test "$assigned" = "$owner" && test "$has_compute" = 1 || exit 1
    test "$(sql compute 'SELECT version_num FROM alembic_version')" = df4f04a91a98
  fi
  test "$(sql assessment 'SELECT version_num FROM alembic_version')" = 1766da08e69c
  test "$(sql proctoring 'SELECT version_num FROM alembic_version')" = 002d42ccf670
fi
tmp=$(mktemp ./.env.pilot.XXXXXX)
trap 'rm -f "$tmp"' EXIT
apply() {
  sed -E '/^[[:space:]]*(export[[:space:]]+)?(AI_PILOT_TEACHER_ID|PROCTORING_MODE|COMPOSE_PROFILES)[[:space:]]*=/d' .env > "$tmp" || return 1
  printf '\nAI_PILOT_TEACHER_ID=%s\nPROCTORING_MODE=%s\nCOMPOSE_PROFILES=\n' "$1" "$2" >> "$tmp" || return 1
  compose --env-file "$tmp" config -q || return 1
  mv "$tmp" .env || return 1
  compose up -d --no-deps --force-recreate --pull never $services </dev/null || return 1
  for i in $(seq 1 20); do
    sleep 3
    if verify "$1" "$2" 2>/dev/null; then return 0; fi
  done
  return 1
}
mode=off
if [ "$action" = personal ]; then mode=compute; fi
if ! apply "$owner" "$mode"; then
  echo "Изменение не подтверждено. Проверьте контейнеры." >&2
  if [ "$action" = enable ]; then
    echo "Повторно закрываю пилот" >&2
    apply "" off || echo "СРОЧНО проверьте доступ вручную" >&2
  elif [ "$action" = personal ]; then
    apply "$owner" off || echo "СРОЧНО проверьте доступ вручную" >&2
  fi
  exit 1
fi
echo "Состояние доступа и режим $mode проверены"
REMOTE
} | ssh -i "${DEPLOY_KEY:-$HOME/.ssh/testmatica}" -o BatchMode=yes -o StrictHostKeyChecking=yes \
  "${DEPLOY_TARGET:-deploy@testmatica.ru}" 'bash -s'
