# Выкладка в Яндекс Облако

Схема (решения №28 и №38): одна ВМ с Docker Compose (`compose.prod.yaml`, в том числе PostgreSQL) + Object Storage + Container Registry + Cloud DNS + Timeweb (почта). Инфраструктура описана в `infra/terraform`, сборка и выкладка — GitHub Actions (`.github/workflows/deploy.yml`).

```
                 ┌────────────── ВМ testmatica-app (Ubuntu 24.04, Docker) ───────────────┐
 браузер ─443──▶ │ Traefik (HTTPS, Let's Encrypt) ─▶ web, /api/<сервис> ─▶ 14 сервисов   │
 браузер ─UDP──▶ │ LiveKit (7881/tcp, 7882/udp, TURN 3478/udp) ◀─ egress (запись)       │
                 │ PostgreSQL (14 баз), RabbitMQ, Redis, code-runner (изолированная сеть)│
                 └──────────────────────────────┬──────────────────────────────────────┘
                                                │ HTTPS
                          Object Storage (файлы, записи, копии баз)
```

## Размеры на старт

Рассчитано примерно на 10 пользователей (не одновременно), значения — в `infra/terraform/variables.tf`:
- ВМ: 2 vCPU с гарантированной долей 50%, 4 ГБ памяти + 2 ГБ подкачки, диск 30 ГБ SSD. Все контейнеры в боевом режиме занимают около 1,6 ГБ, запись занятия (Chrome) — ещё до 0,5 ГБ;
- PostgreSQL — контейнер на той же ВМ (решение №38: Managed PostgreSQL обходился дороже ВМ), данные — в томе `pg-data`, русская сортировка (ICU `ru-RU`).

Когда станет тесно (медленные страницы, заикается видео или запись) — поднять `vm_core_fraction` до 100, `vm_memory_gb` до 8 и выполнить `terraform apply`: ВМ перезапустится с новыми ресурсами, данные сохранятся.

## Что нужно один раз

### 1. Облако и инструменты (владелец)
1. Аккаунт в [console.yandex.cloud](https://console.yandex.cloud), платёжный аккаунт, каталог (например, `testmatica`).
2. Установить `yc` ([инструкция](https://yandex.cloud/ru/docs/cli/quickstart)) и выполнить `yc init`.
3. Установить Terraform. Если реестр HashiCorp недоступен — зеркало Яндекса в `~/.terraformrc`:
   ```
   provider_installation {
     network_mirror { url = "https://terraform-mirror.yandexcloud.net/" include = ["registry.terraform.io/*/*"] }
     direct { exclude = ["registry.terraform.io/*/*"] }
   }
   ```
4. SSH-ключ для сервера и выкладки: `ssh-keygen -t ed25519 -f ~/.ssh/testmatica -C deploy@testmatica`.

### 2. Инфраструктура
```bash
cd infra/terraform
cp terraform.tfvars.example terraform.tfvars   # cloud_id, folder_id — из yc config list; ssh_public_key — ~/.ssh/testmatica.pub
export YC_TOKEN=$(yc iam create-token)
terraform init
terraform plan      # проверить, что будет создано
terraform apply
```
Файл состояния `terraform.tfstate` содержит пароли — хранить только у себя (в git он не попадает).

### 3. Домен
У регистратора testmatica.ru указать NS-серверы: `ns1.yandexcloud.net`, `ns2.yandexcloud.net`. Записи `testmatica.ru`, `www` и `live` Terraform уже создал. Проверка: `dig +short testmatica.ru` показывает `terraform output vm_ip`.

### 4. Почта Timeweb

1. Создать ящик `no-reply@testmatica.ru`. У текущего DNS-провайдера добавить MX 10 mx1.timeweb.ru., MX 20 mx2.timeweb.ru., SPF `v=spf1 include:_spf.timeweb.ru ~all` и DKIM из панели Timeweb. Существующий SPF нужно объединить. Смена MX переносит всю входящую почту домена, проверьте остальные ящики.
2. Разрешить исходящий TCP 587 на сервере. В `/opt/testmatica/.env` указать `SMTP_HOST=smtp.timeweb.ru`, `SMTP_PORT=587` (STARTTLS), `MAILBOX_USERNAME=no-reply@testmatica.ru`, `MAILBOX_PASSWORD` из менеджера паролей. Для TLS с установления соединения можно выбрать порт 465. Старые SMTP_USERNAME и SMTP_PASSWORD приложение из файла сервера больше не читает.
3. После выкладки проверить авторизацию и доставку на контрольный адрес. Только после проверки включить `EMAIL_ENABLED=true`, пересоздать notification, затем identity. Проверить вход с кодом в отдельном браузере, сохранив текущую сессию. Переключатель также включает подтверждение регистрации, сброс пароля и смену адреса. При отключении почты действует режим без кодов (решение №29).

### 5. Переменные окружения сервера
```bash
cd infra/terraform
sh render-env.sh > ../../.env.prod          # значения из Terraform + новые случайные секреты
scp ../../.env.prod deploy@$(terraform output -raw vm_ip):/opt/testmatica/.env
ssh deploy@$(terraform output -raw vm_ip) chmod 600 /opt/testmatica/.env
```
`.env.prod` после копирования удалить или хранить в менеджере паролей: без него не восстановить секреты.

### 6. GitHub
1. Приватный репозиторий, `git push`.
2. Settings → Secrets and variables → Actions:
   - секреты: `YC_CI_KEY_JSON` (`terraform output -raw ci_key_json`), `SSH_PRIVATE_KEY` (содержимое `~/.ssh/testmatica`), `SSH_HOST` (`terraform output -raw vm_ip`), `SSH_USER` (`deploy`);
   - переменная: `REGISTRY` (`terraform output -raw registry`).
3. Settings → Environments → `production` (можно включить ручное подтверждение выкладки).

### 7. Первый запуск
**Выкладка сейчас (решение №71)** — с компьютера разработчика, GitHub Actions заблокированы:

- `make deploy dry=1` — что изменилось с прошлой выкладки и что будет собрано;
- `make deploy` — сборка образов сайта и изменившихся сервисов (linux/amd64, нужен Docker Desktop), перенос по SSH,
  копия баз перед новыми миграциями, переключение, проверка контейнеров и «Версия X.Y» на сайте, метка `vX.Y`;
- `make deploy all=1` — пересобрать все образы; `make rollback` — вернуть предыдущую версию (и обратно — ещё раз).
- Нужны SSH-ключ `~/.ssh/testmatica` (или `DEPLOY_KEY`) и доступ `deploy@testmatica.ru` (или `DEPLOY_TARGET`).

Раньше (пока работали GitHub Actions): Пуш в `main` → GitHub Actions: проверка веба → 16 образов → выкладка. Миграции применяются при старте сервисов. Сертификаты Let's Encrypt выдаются при первом запросе (домен уже должен смотреть на ВМ).

Администратор (пароль спросит):
```bash
ssh deploy@<vm_ip>
cd /opt/testmatica
docker compose -f compose.prod.yaml exec identity python -m app.cli create-user --email admin@testmatica.ru --last-name "<Фамилия>" --first-name "<Имя>" --role admin
```

### 8. Проверка после запуска
- https://testmatica.ru открывается, сертификат валиден, `http://` и `www.` переадресуют на `https://testmatica.ru`;
- регистрация: сразу пускает в кабинет (пока `EMAIL_ENABLED=false`); после включения почты — письмо с кодом приходит (не в спам);
- загрузка файла и фото профиля; видеозанятие из двух браузеров (в том числе с мобильного интернета) и запись;
- `https://testmatica.ru/api/identity/docs` — 404 (Swagger в проде закрыт);
- оплата тарифа по умолчанию выключена (`PAYMENT_PROVIDER=disabled`), тариф выдаёт администратор.

## Повседневное
- **Порядок изменений** (решение №30): крупное — ветка `feature/…` → PR в `main` (проверки и сборка без выкладки) → влить PR; мелкое — коммит сразу в `main`. Любой пуш в `main` выкладывает на сайт.
- **Обновление** — пуш в `main`. Тег образов = коммит.
- **Откат** — `ssh deploy@<vm_ip> sh /opt/testmatica/deploy.sh <предыдущий коммит>`.
- **Логи** — `docker compose -f compose.prod.yaml logs -f <сервис>`.
- **Резервные копии баз** — контейнер `postgres-backup` (`infra/prod/postgres-backup.sh`) раз в сутки около 01:00 UTC делает `pg_dump` каждой базы: на диск ВМ (том `pg-backups`, 7 дней) и в Object Storage `s3://testmatica-files/backups/postgres/<дата>/` (30 дней). Восстановить базу:
  ```
  docker compose -f compose.prod.yaml stop <сервис>
  docker compose -f compose.prod.yaml cp <svc>.dump postgres:/tmp/<svc>.dump
  docker compose -f compose.prod.yaml exec postgres sh -c "pg_restore -l /tmp/<svc>.dump | grep -v ' EXTENSION ' > /tmp/l && pg_restore -U postgres -d <svc> --clean --if-exists --no-owner --role=<svc> -L /tmp/l /tmp/<svc>.dump"
  docker compose -f compose.prod.yaml start <сервис>
  ```
  Файлы — в Object Storage.
- **Новая база** (новый сервис) — в `SERVICE_DATABASES` и `PG_PASSWORD_*` сервиса `postgres` в `compose.prod.yaml`, пароль — в `.env` и `gen-secrets.sh`. Скрипт `postgres-init.sh` работает только на пустом томе — на живом сервере базу и пользователя создать вручную (`CREATE ROLE … LOGIN PASSWORD …; CREATE DATABASE … OWNER …;`).
- **Изменить инфраструктуру** — правка `infra/terraform`, `terraform plan`, `terraform apply`.

## Сервер на Timeweb Cloud (с 2026-10-12, решение №45)

Перед первой выкладкой с сервисом proctoring выполнить [проверки и подготовку отдельной БД](ai-proctoring/load-test.md). На существующем томе одного обновления Compose недостаточно. До первого ИИ-назначения возможен make rollback с сохранённым комплектом releases. После создания ИИ-назначений использовать [отключение пилота с сохранением прав доступа](ai-proctoring/release.md).

Боевой сервер — Timeweb Cloud, Санкт-Петербург, `testmatica-app` (91.186.197.71), пользователь `deploy`, каталог `/opt/testmatica`.
Разделы выше про Yandex Cloud (ВМ, реестр, `YC_CI_KEY_JSON`) — история; хранилище и реестр теперь такие:

- **Инфраструктура** — `infra/timeweb` (сервер, IPv4, SSH-ключ, бакеты). Токен API — в `infra/timeweb/twc.env`
  (`TWC_TOKEN=…`, панель Timeweb → «API и Terraform»), запуск — `sh infra/timeweb/tf.sh plan|apply|output`.
  Ключи S3 — `sh infra/timeweb/tf.sh output -raw s3_access_key` / `s3_secret_key`.
- **`.env` на сервере**: `REGISTRY=ghcr.io/qelio/testmatica`, `S3_ENDPOINT=https://s3.twcstorage.ru`, `S3_REGION=ru-1`,
  ключи S3 Timeweb, остальные секреты — прежние. Копию `.env` хранить в менеджере паролей.
- **GitHub**: секреты `SSH_HOST` (адрес сервера), `SSH_USER`, `SSH_PRIVATE_KEY`; реестр — ghcr.io через `GITHUB_TOKEN`.
- **DNS**. Регистратор — REG.RU. Зона подготовлена в Timeweb Cloud. Перед сменой делегирования
  проверить на каждом из `ns1.timeweb.ru`, `ns2.timeweb.ru`, `ns3.timeweb.org`, `ns4.timeweb.org`
  адреса `testmatica.ru`, `www`, `live` (IPv4 сервера), MX, TXT корня и TXT `dkim._domainkey`.
  После смены проверить делегирование через `dig @a.dns.ripn.net testmatica.ru NS +norecurse`,
  HTTPS сайта и видеосвязи. До обновления кешей сохранить прежнюю зону.

## Заглушка: авария или технические работы

Страница «Сайт временно не работает» — `infra/maintenance/index.html` (без внешних файлов; причина — абзац `id="reason"`).
Она лежит в Object Storage, а не на ВМ, поэтому работает, даже когда ВМ недоступна:

- бакет `testmatica.ru` — статический сайт (любой адрес отдаёт заглушку), бакет `www.testmatica.ru` — перенаправление на `https://testmatica.ru`;
- HTTPS — сертификат Let's Encrypt `testmatica-stub` из Certificate Manager (продлевается сам: записи `_acme-challenge` в DNS не удалять).

Включить и выключить (переключаются записи `testmatica.ru` и `www` в Cloud DNS; TTL 5 минут — до всех доходит за 5–10 минут;
`live.testmatica.ru` не трогается):

```bash
infra/maintenance/switch.sh on    # перед этим поправьте причину в index.html — скрипт загрузит свежую страницу
infra/maintenance/switch.sh off   # домен обратно на ВМ
```

Пока заглушка включена, `terraform apply` вернул бы записи на ВМ — запускайте его после `off`. Впервые заглушку подняли
2026-10-09: ВМ в ru-central1-a не стартовала после инцидента в дата-центре Яндекса (облако отвечало «Resource allocation
is restricted» и в других зонах).

## Известные ограничения первого этапа
- Одна ВМ: при её перезагрузке сайт недоступен пару минут. Дальше — вторая ВМ под LiveKit или Managed Kubernetes.
- LiveKit и запись (egress) на одной ВМ: если запись не подключается к комнате (egress внутри сети Docker, а LiveKit объявляет публичный адрес), перевести `livekit` и `egress` на `network_mode: host` — проверить при первом видеозанятии.
- Код учеников выполняется в контейнере без сети и привилегий на той же ВМ; при росте — отдельная ВМ или gVisor.
- Состояние Terraform — локальный файл; при работе нескольких человек перенести в Object Storage (backend "s3").


## Оплата подписки

1. Для локальной проверки используйте симулятор или отдельный тестовый магазин. Во втором случае задайте в локальном `.env` значения `PAYMENT_PROVIDER=yookassa`, `YOOKASSA_SHOP_ID` и `YOOKASSA_SECRET_KEY` с префиксом `test_`. Оставьте `YOOKASSA_LIVE=false`. Пересоздайте billing. Тестовые платежи дают месяц только в локальной базе.
2. Перед запуском проверьте договор и порядок выдачи чеков. Для самозанятого [ЮKassa](https://yookassa.ru/developers/payment-acceptance/receipts/basics) указывает на ручное оформление через «Мой налог». Биллинг не выдаёт фискальные чеки и не обрабатывает возвраты автоматически.
3. В [ключах API](https://yookassa.ru/my/merchant/integration/api-keys) нужного магазина выпустите секрет и сохраните в менеджере паролей. Не вставляйте его в чат, команды, Git и клиентские переменные. На Timeweb через защищённый редактор файла `/opt/testmatica/.env` задайте `YOOKASSA_SHOP_ID` и `YOOKASSA_SECRET_KEY` (префикс `live_`). Ограничьте доступ к файлу владельцем. До выкладки оставьте `PAYMENT_PROVIDER=disabled`.
4. После выкладки настройте [HTTP-уведомления](https://yookassa.ru/my/merchant/integration/http-notifications) на `https://testmatica.ru/api/billing/yookassa/notifications` для `payment.succeeded` и `payment.canceled`. Для запуска задайте `PAYMENT_PROVIDER=yookassa` и `YOOKASSA_LIVE=true` на сервере и пересоздайте billing. Проверьте режим live в ответе /api/billing/subscription и отсутствие привязки карты. Не используйте реальные списания для технической проверки.
5. Если статус неизвестен, сверяйте по metadata.payment_id в магазине. До 23 часов после создания запрос повторяется с прежним ключом идемпотентности. Позже при отсутствии ответа с номером платежа нужна ручная сверка. Не создавайте второй платёж до выяснения статуса. При отключении провайдера сверка приостанавливается, при включении того же магазина возобновляется.

### Подготовка накопительной аналитики

Для существующего сервера перед первым релизом с `analytics` выполнить из каталога действующей установки на сервере `sh prepare-analytics.sh --prepare` с файлом из `infra/prod`. Повторный запуск без параметра проверяет роль, владельца и подключение. Пароль `PG_PASSWORD_ANALYTICS` остаётся в закрытом файле окружения. Для новой установки используется штатный генератор секретов и инициализация сервиса postgres. Отдельные ресурсы Terraform не нужны, база находится внутри существующей ВМ. Проверка готовности — `/api/analytics/ready`, актуальные ревизии assessment `eb78c5c900cf` и analytics `0597ab610b8a`. При откате вернуть предыдущие образы и Compose через `make rollback`, оставить новую базу и добавленную nullable-колонку. Не делать downgrade рабочих данных. Откат схемы проверяется только на одноразовых БД.

## Редакционные задания ЕГЭ и ОГЭ

При выпуске этапа 16 после проверки сервисов выполнить [перенос пакета информатики в публичный банк](ai-proctoring/bank-release.md). Обычная выкладка переносит код и схему. Для публикации заданий и вложений нужен отдельный шаг с контрольным архивом.

### Первый выпуск экзаменационного банка и аналитики

Для перехода с 5939b29 повторить `bash infra/prod/rehearse-pilot.sh 5939b29af64fb36d3aa09c828658dd2a7b8ed11a` в локальном Docker и `bash infra/prod/test-pilot-switch.sh`. Первая проверка использует изолированные копии БД. Проверяются обновление assessment до 68e9179789da, чтение предыдущими моделями и развёртывание analytics до 0597ab610b8a.

Перед переключением убедиться, что нет активных записей. При возврате командой `make rollback` на эту исходную версию сохраняется расширенная схема assessment. Старая версия стартует без запуска Alembic. Пилот закрывается, analytics убирается из Compose, база остаётся. Не откатывать рабочие таблицы вручную.

После запуска проверить план `docker compose -f compose.prod.yaml exec -T assessment python -m scripts.align_informatics`. Для стандартного старого каталога повторить с `--apply`. В ОГЭ №15 сохраняются задания Робота, включая развёрнутые ответы с однозначным началом условия про перемещение Робота по лабиринту. Код переходит в №16. При неоднозначном условии разделение пропускается. Повторный запуск в режиме проверки должен показать отсутствие изменений. [Публикация задач](ai-proctoring/bank-release.md) выполняется отдельно, после сверки каталога.
