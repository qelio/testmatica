#!/usr/bin/env bash
# Репетиция только в отдельной сети и одноразовом PostgreSQL. Источник — локальные БД разработки.
set -euo pipefail
cd "$(dirname "$0")/../.."
base=${1:-5e3e79b5d75df7ecda61483126b04d2cf3acc650}
git cat-file -e "$base^{commit}"
test "$(docker context show)" = desktop-linux || { echo "Нужен локальный контекст Docker Desktop"; exit 1; }
test -z "${DOCKER_HOST:-}" || exit 1
work=$(mktemp -d)
lab="tm-pilot-check-$$"
cleanup() {
  docker rm -f "$lab" >/dev/null 2>&1 || true
  docker network rm "$lab" >/dev/null 2>&1 || true
  python3 -c 'import shutil,sys;shutil.rmtree(sys.argv[1])' "$work"
}
trap cleanup EXIT
docker network create --internal "$lab" >/dev/null
docker run -d --name "$lab" --network "$lab" --network-alias postgres --tmpfs /var/lib/postgresql/data:rw,size=1g \
  -e POSTGRES_PASSWORD=temporary postgres:17-alpine >/dev/null
git archive "$base" services/{assessment,identity,content,media} libs/platform-common | tar -xf - -C "$work"
pg() { docker exec -i "$lab" psql -X -v ON_ERROR_STOP=1 -U postgres -Atq -d "$@"; }
for i in {1..30}; do docker exec "$lab" pg_isready -h 127.0.0.1 -U postgres >/dev/null && break; sleep 1; done
run() {
  docker run --rm -i --network "$lab" -v "$1/services/$db:/app:ro" -v "$1/libs/platform-common:/libs/platform-common:ro" \
    -e PYTHONDONTWRITEBYTECODE=1 -e SECRET_KEY=temporary -e RUN_BACKGROUND=false \
    -e DATABASE_URL="postgresql+asyncpg://$db:temporary@postgres/$db" "testmatica-$db" "${@:2}"
}
schema() { pg "$db" -c 'select version_num from alembic_version'; }
specs="identity:e82930d311ce:8ba7f962e7b6 assessment:dd4de725f08b:68e9179789da media:dc7795b519db:ba704788c305 content:e2af3d2debb1:84b071571c54 proctoring:base:002d42ccf670 analytics:base:0597ab610b8a"
if [ "$base" = "5939b29af64fb36d3aa09c828658dd2a7b8ed11a" ]; then
  specs="assessment:1766da08e69c:68e9179789da analytics:base:0597ab610b8a"
fi
for spec in $specs; do
  IFS=: read -r db old new <<<"$spec"
  echo "Проверка $db $old → $new"
  pg postgres -c "CREATE ROLE $db LOGIN PASSWORD 'temporary'"
  pg postgres -c "CREATE DATABASE $db OWNER $db"
  if [ "$old" != base ]; then
    docker compose -p testmatica -f compose.yaml exec -T postgres pg_dump -U postgres -Fc "$db" |
      docker exec -i "$lab" pg_restore -U postgres -d "$db" -e
    case "$(schema)" in
      "$new") run "$PWD" alembic downgrade "$old" ;;
      "$old") ;;
      *) echo "Неожиданная ревизия копии"; exit 1 ;;
    esac
    test "$(schema)" = "$old"
    run "$work" alembic upgrade head
    test "$(schema)" = "$old"
  fi
  run "$PWD" alembic upgrade head
  test "$(schema)" = "$new"
  run "$PWD" alembic check
  if [ "$old" != base ]; then
    # Старый образ запускается без Alembic. Проверяем чтение его моделями расширенной схемы.
    run "$work" python - <<'PY'
import asyncio
from sqlalchemy import select
from sqlalchemy.ext.asyncio import create_async_engine
from app.config import settings
from app.models import Base
async def check():
    engine=create_async_engine(settings.database_url)
    async with engine.connect() as conn:
        for table in Base.metadata.tables.values():
            await conn.execute(select(table).limit(1))
    print("Таблиц прежней версии проверено",len(Base.metadata.tables))
    await engine.dispose()
asyncio.run(check())
PY
    test "$(schema)" = "$new"
  fi
  run "$PWD" alembic downgrade "$old"
  if [ "$old" = base ]; then test -z "$(schema)"; else test "$(schema)" = "$old"; fi
  run "$PWD" alembic upgrade head
  test "$(schema)" = "$new"
  echo "Готово $db"
done
