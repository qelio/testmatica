#!/usr/bin/env bash
# Проверяем реальные файлы Compose. Вместо SSH, образов и рабочих контейнеров используем локальные заглушки.
set -euo pipefail
cd "$(dirname "$0")/../.."
root=$PWD
export REAL_DOCKER=$(command -v docker)
export LAB=$(mktemp -d)
trap 'python3 -c "import shutil,sys;shutil.rmtree(sys.argv[1])" "$LAB"' EXIT
old=5e3e79b5d75df7ecda61483126b04d2cf3acc650
new=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
mkdir -p "$LAB/incoming" "$LAB/infra/timeweb" "$LAB/infra/prod"
git show "$old:compose.prod.yaml" > "$LAB/compose.prod.yaml"
cp compose.prod.yaml "$LAB/incoming/"
for f in deploy.sh postgres-init.sh postgres-backup.sh; do
  git show "$old:infra/prod/$f" > "$LAB/$f"
  cp "infra/prod/$f" "$LAB/incoming/"
done
cp infra/prod/pilot-access.sh "$LAB/infra/prod/"
cd "$LAB"
printf 'AI_PILOT_TEACHER_ID=00000000-0000-4000-8000-000000000001\n' > infra/timeweb/pilot.env
sed -E 's/^([A-Z0-9_]+)=$/\1=fixture/;s/^REGISTRY=.*/REGISTRY=local/;s/^TAG=.*/TAG='"$old"'/' "$root/infra/prod/env.example" > .env
printf '\nS3_ENDPOINT=https://storage.invalid\nS3_REGION=fixture\n' >> .env
cat > ssh <<'SH'
#!/bin/sh
set -eu
sed 's|^cd /opt/testmatica$|cd "$LAB"|' | bash -s
SH
cat > docker <<'SH'
#!/bin/sh
set -eu
case "$*" in
  "image inspect "*) test -z "${MISSING:-}" ;;
  "compose "*" config "*) exec "$REAL_DOCKER" "$@" ;;
  "compose "*" exec -T postgres psql "*)
    case "$*" in
      *proctor_recordings*) echo "${RECORDING:-f}" ;;
      *information_schema*) echo t ;;
      *"FROM assignments"*) echo "${ASSIGNMENTS:-f}" ;;
      *"FROM users"*|*"FROM subscriptions"*) echo 1 ;;
      *"identity"*"FROM alembic_version"*) echo "${IDENTITY_REV:-e82930d311ce}" ;;
      *"content"*"FROM alembic_version"*) echo e2af3d2debb1 ;;
      *"media"*"FROM alembic_version"*) echo dc7795b519db ;;
      *"assessment"*"FROM alembic_version"*) echo 68e9179789da ;;
      *"compute"*"FROM alembic_version"*) echo df4f04a91a98 ;;
      *"proctoring"*"FROM alembic_version"*) echo 002d42ccf670 ;;
      *) exit 2 ;;
    esac ;;
  "compose "*" exec -T "*" python "*)
    case "$*" in
      *AI_PILOT_TEACHER_ID*) read -r expected; grep -Fxq "AI_PILOT_TEACHER_ID=$expected" .env ;;
      *) exit 0 ;;
    esac ;;
  "compose "*" up "*)
    if [ -n "${FAULT:-}" ] && ! grep -qx AI_PILOT_TEACHER_ID= .env; then exit 1; fi ;;
  *) exit 2 ;;
esac
SH
chmod +x ssh docker
export PATH="$LAB:$PATH"
switch() { sh "$root/infra/prod/switch-release.sh" "$@"; }
access() { bash infra/prod/pilot-access.sh "$@"; }
state() { cksum .env compose.prod.yaml deploy.sh postgres-init.sh postgres-backup.sh; }
blocked() {
  before=$(state)
  if switch "$@"; then echo "Пропущена опасная смена версии"; exit 1; fi
  test "$before" = "$(state)"
}
closed() {
  grep -qx AI_PILOT_TEACHER_ID= .env
  grep -qx PROCTORING_MODE=off .env
  grep -qx COMPOSE_PROFILES= .env
}
IDENTITY_REV=unknown blocked "$new" incoming "$old"
MISSING=1 blocked "$new" incoming "$old"
RECORDING=t blocked "$new" incoming "$old"
switch "$new" incoming "$old"
closed
access check
if FAULT=1 access enable; then exit 1; fi
closed
access enable
grep -Fxf infra/timeweb/pilot.env .env >/dev/null
access check
access personal
grep -qx PROCTORING_MODE=compute .env
access check
access stop-compute
grep -qx PROCTORING_MODE=off .env
grep -Fxf infra/timeweb/pilot.env .env >/dev/null
blocked "$old" "releases/$old" "$new" rollback
access disable
closed
ASSIGNMENTS=t blocked "$old" "releases/$old" "$new" rollback
RECORDING=t blocked "$old" "releases/$old" "$new" rollback
switch "$old" "releases/$old" "$new" rollback
closed
docker compose -f compose.prod.yaml config --format json | python3 -c '
import sys,json
s=json.load(sys.stdin)["services"]
for name in ("assessment","identity","media","content"):
    assert s[name]["command"][:2]==["uvicorn","app.main:app"]
assert "proctoring" not in s'
switch "$new" "releases/$new" "$old" rollback
closed
cmp incoming/compose.prod.yaml compose.prod.yaml
previous=5939b29af64fb36d3aa09c828658dd2a7b8ed11a
mkdir -p previous
git -C "$root" show "$previous:compose.prod.yaml" > previous/compose.prod.yaml
for file in deploy.sh postgres-init.sh postgres-backup.sh; do
  git -C "$root" show "$previous:infra/prod/$file" > "previous/$file"
done
switch "$previous" previous "$new" rollback
closed
docker compose -f compose.prod.yaml config --format json | python3 -c '
import sys,json
s=json.load(sys.stdin)["services"]
assert s["assessment"]["command"][:2]==["uvicorn","app.main:app"]
assert "analytics" not in s'
echo "Переключение, ограничения и возврат проверены"
