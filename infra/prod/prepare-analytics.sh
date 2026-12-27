#!/bin/sh
# Запуск из каталога действующей установки до замены compose.prod.yaml.
# Без --prepare только проверяет готовность. Пароль не передаётся в аргументах.
set -eu
umask 077
test -s .env && test -s compose.prod.yaml || exit 1
case "${1:-}" in ""|--prepare) ;; *) exit 2 ;; esac
pg() { docker compose -f compose.prod.yaml exec -T postgres "$@"; }
sql() { pg psql -X -qAt -v ON_ERROR_STOP=1 -U postgres -d postgres "$@"; }
role=$(sql -c "SELECT rolcanlogin AND NOT (rolsuper OR rolcreaterole OR rolcreatedb OR rolreplication OR rolbypassrls) FROM pg_roles WHERE rolname='analytics'")
owner=$(sql -c "SELECT pg_get_userbyid(datdba) FROM pg_database WHERE datname='analytics'")
case "$role/$owner" in /|t/|t/analytics) ;; *) echo "Проверьте владельца БД и права роли analytics"; exit 1 ;; esac
if ! grep -q '^PG_PASSWORD_ANALYTICS=' .env; then
  if [ "${1:-}" != --prepare ] || [ -n "$role" ]; then
    echo "Нет PG_PASSWORD_ANALYTICS. Для существующей роли восстановите исходный секрет."
    exit 1
  fi
  secret=$(openssl rand -hex 24)
  chmod 600 .env
  printf '\nPG_PASSWORD_ANALYTICS=%s\n' "$secret" >> .env
fi
secret=$(sed -n 's/^PG_PASSWORD_ANALYTICS=//p' .env)
case "$secret" in *[!a-zA-Z0-9]*|'') echo "Ожидается один буквенно-цифровой пароль"; exit 1 ;; esac
if [ "${1:-}" = --prepare ]; then
  if [ -z "$role" ]; then
    sql <<SQL
CREATE ROLE analytics LOGIN PASSWORD '$secret' CONNECTION LIMIT 30;
SQL
  fi
  if [ -z "$owner" ]; then
    sql -c 'CREATE DATABASE analytics OWNER analytics'
  fi
  sql -c 'REVOKE ALL ON DATABASE analytics FROM PUBLIC'
fi
# Проверяем пароль по TCP, а не через доверенный локальный сокет.
printf '%s\n' "$secret" | pg sh -ec '
  read -r PGPASSWORD
  export PGPASSWORD
  psql -X -w -h 127.0.0.1 -U analytics -d analytics -Atc "SELECT current_user"
' | grep -qx analytics
echo "База analytics доступна"
