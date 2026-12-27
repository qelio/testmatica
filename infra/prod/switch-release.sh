#!/bin/sh
# Выполняется в каталоге сервера. Проверяем комплект до изменения рабочих файлов.
set -eu
umask 077
unset AI_PILOT_TEACHER_ID PROCTORING_MODE COMPOSE_PROFILES TAG
compose() { docker compose -f compose.prod.yaml "$@"; }
sql() {
  compose exec -T postgres psql -X -U postgres -d "$1" -v ON_ERROR_STOP=1 -Atq \
    -c "BEGIN READ ONLY; SET LOCAL statement_timeout='5s'; $2; COMMIT" </dev/null
}
fail() { echo "$1" >&2; exit 1; }
current=$(sed -n 's/^TAG=//p' .env)
target=$1
source_dir=$2
mode=${4:-deploy}
case "$mode" in rollback|deploy) ;; *) exit 1 ;; esac
case "$current$target" in *[!0-9a-f]*) exit 1 ;; esac
test -n "$current" && test -n "$target" && test "$target" != "$current"
test "$current" = "$3"
files="compose.prod.yaml deploy.sh postgres-init.sh postgres-backup.sh"
for file in $files; do
  test -s "$file" && test -s "$source_dir/$file" || exit 1
done
candidate=$(mktemp ./compose.check.XXXXXX)
trap 'rm -f "$candidate" "$candidate.env" "$candidate.images"' EXIT
cp "$source_dir/compose.prod.yaml" "$candidate"
old=0
new=0
grep -q '^  proctoring:$' compose.prod.yaml && old=1
grep -q '^  proctoring:$' "$candidate" && new=1
baseline=5e3e79b5d75df7ecda61483126b04d2cf3acc650
if [ "$old$new" = 01 ]; then
  test "$current" = "$baseline" || fail "Повторите репетицию для текущего релиза"
  for pair in identity:e82930d311ce:8ba7f962e7b6 assessment:dd4de725f08b:68e9179789da media:dc7795b519db:ba704788c305 content:e2af3d2debb1:84b071571c54; do
    db=${pair%%:*}
    revisions=${pair#*:}
    rev=$(sql "$db" 'SELECT version_num FROM alembic_version')
    case "$rev" in
      "${revisions%%:*}"|"${revisions#*:}") ;;
      *) fail "Неожиданная ревизия базы $db" ;;
    esac
  done
fi
if [ "$old$new" = 10 ]; then
  test -z "$(sed -n 's/^AI_PILOT_TEACHER_ID=//p' .env)" || fail "Сначала отключите пилот"
  test "$mode" = rollback && test "$target" = "$baseline" ||
    fail "Для прежнего релиза не проверена совместимость схем"
  # Старая версия Alembic не знает новых ревизий. Сохраняем расширенные схемы.
  awk '
    {print}
    /^  (assessment|identity|media|content):$/ {
      print "    command: [\"uvicorn\", \"app.main:app\", \"--host\", \"0.0.0.0\", \"--port\", \"8000\", \"--proxy-headers\", \"--forwarded-allow-ips=*\"]"
      count++
    }
    END {if (count != 4) exit 1}
  ' "$source_dir/compose.prod.yaml" > "$candidate"
fi
# Старый assessment не знает ревизии аналитики. Откат приложения сохраняет
# новые таблицы и ответы, поэтому пропускаем его запуск Alembic.
if [ "$old$new" = 11 ] && grep -q '^  analytics:$' compose.prod.yaml && ! grep -q '^  analytics:$' "$candidate"; then
  test "$mode" = rollback && test "$target" = 5939b29af64fb36d3aa09c828658dd2a7b8ed11a ||
    fail "Не проверена совместимость отката аналитики"
  test "$(sql assessment 'SELECT version_num FROM alembic_version')" = 68e9179789da ||
    fail "Неожиданная ревизия базы assessment"
  awk '
    {print}
    /^  assessment:$/ {
      print "    command: [\"uvicorn\", \"app.main:app\", \"--host\", \"0.0.0.0\", \"--port\", \"8000\", \"--proxy-headers\", \"--forwarded-allow-ips=*\"]"
      count++
    }
    END {if (count != 1) exit 1}
  ' "$source_dir/compose.prod.yaml" > "$candidate"
fi
sed "s/^TAG=.*/TAG=$target/" .env > "$candidate.env"
if [ "$mode" = rollback ] || [ "$old$new" = 01 ]; then
  # Возврат в любую сторону и первый старт всегда закрывают доступ.
  sed -E '/^[[:space:]]*(export[[:space:]]+)?(AI_PILOT_TEACHER_ID|PROCTORING_MODE|COMPOSE_PROFILES)[[:space:]]*=/d' .env |
    sed "s/^TAG=.*/TAG=$target/" > "$candidate.env"
  printf '\nAI_PILOT_TEACHER_ID=\nPROCTORING_MODE=off\nCOMPOSE_PROFILES=\n' >> "$candidate.env"
fi
config() { docker compose --env-file "$candidate.env" -f "$candidate" config "$@"; }
config -q
config --images > "$candidate.images"
test -s "$candidate.images"
while read -r image; do
  docker image inspect "$image" >/dev/null
done < "$candidate.images"
if [ "$old" != "$new" ]; then
  test "$(sql video "SELECT EXISTS(SELECT FROM proctor_recordings WHERE status='recording')")" = f ||
    fail "Не подтверждено завершение всех записей экрана"
fi
if [ "$old$new" = 10 ]; then
  # Даже закрытые назначения старая версия может показать другим педагогам класса.
  column=$(sql assessment "SELECT EXISTS(SELECT FROM information_schema.columns WHERE table_schema='public' AND table_name='assignments' AND column_name='ai_proctoring')")
  case "$column" in
    t) test "$(sql assessment 'SELECT EXISTS(SELECT FROM assignments WHERE ai_proctoring)')" = f ||
         fail "Обнаружены ИИ-назначения или ошибка проверки. Отключите пилот на текущей версии" ;;
    f) test "$(sql assessment 'SELECT version_num FROM alembic_version')" = dd4de725f08b || exit 1 ;;
    *) exit 1 ;;
  esac
fi
mkdir -p "releases/$current"
cp -p $files "releases/$current/"
for file in deploy.sh postgres-init.sh postgres-backup.sh; do
  cp -p "$source_dir/$file" "$file"
done
echo "$current" > previous-tag
mv "$candidate" compose.prod.yaml
mv "$candidate.env" .env
