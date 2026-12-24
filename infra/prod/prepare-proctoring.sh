#!/bin/sh
# Запуск из каталога действующей установки до замены compose.prod.yaml.
# Без --prepare только проверяет готовность. Пароль не передаётся в аргументах.
set -eu
umask 077
test -s .env && test -s compose.prod.yaml || exit 1
case "${1:-}" in ""|--prepare) ;; *) exit 2 ;; esac
pg() { docker compose -f compose.prod.yaml exec -T postgres "$@"; }
sql() { pg psql -X -qAt -v ON_ERROR_STOP=1 -U postgres -d postgres "$@"; }
role=$(sql -c "SELECT rolcanlogin AND NOT (rolsuper OR rolcreaterole OR rolcreatedb OR rolreplication OR rolbypassrls) FROM pg_roles WHERE rolname='proctoring'")
owner=$(sql -c "SELECT pg_get_userbyid(datdba) FROM pg_database WHERE datname='proctoring'")
case "$role/$owner" in /|t/|t/proctoring) ;; *) echo "Проверьте владельца БД и права роли proctoring"; exit 1 ;; esac
if ! grep -q '^PG_PASSWORD_PROCTORING=' .env; then
  if [ "${1:-}" != --prepare ] || [ -n "$role" ]; then
    echo "Нет PG_PASSWORD_PROCTORING. Для существующей роли восстановите исходный секрет."
    exit 1
  fi
  secret=$(openssl rand -hex 24)
  chmod 600 .env
  printf '\nPG_PASSWORD_PROCTORING=%s\n' "$secret" >> .env
fi
secret=$(sed -n 's/^PG_PASSWORD_PROCTORING=//p' .env)
case "$secret" in *[!a-zA-Z0-9]*|'') echo "Ожидается один буквенно-цифровой пароль"; exit 1 ;; esac
if [ "${1:-}" = --prepare ]; then
  if [ -z "$role" ]; then
    sql <<SQL
CREATE ROLE proctoring LOGIN PASSWORD '$secret' CONNECTION LIMIT 30;
SQL
  fi
  if [ -z "$owner" ]; then
    sql -c 'CREATE DATABASE proctoring OWNER proctoring'
  fi
  sql -c 'REVOKE ALL ON DATABASE proctoring FROM PUBLIC'
fi
# Проверяем пароль по TCP, а не через доверенный локальный сокет.
printf '%s\n' "$secret" | pg sh -ec '
  read -r PGPASSWORD
  export PGPASSWORD
  psql -X -w -h 127.0.0.1 -U proctoring -d proctoring -Atc "SELECT current_user"
' | grep -qx proctoring
echo "База proctoring доступна"
