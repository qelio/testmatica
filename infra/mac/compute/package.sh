#!/bin/bash
# Установочный образ для основной площадки. Упаковка не запускает агент и модель.
set -euo pipefail
cd "$(dirname "$0")/../../.."
export COMPUTE_BUILD=prod
stage=$(mktemp -d)
trap 'rm -rf "$stage"' EXIT
export APP_DIR="$stage/image"
bash infra/mac/compute/build.sh
app="$APP_DIR/ТестМатика ИИ-анализ.app"
version=$(plutil -extract CFBundleShortVersionString raw "$app/Contents/Info.plist")
volume="ТестМатика ИИ-анализ"
dest="${1:-$HOME/Downloads}/ТестМатика ИИ-анализ $version arm64.dmg"
test ! -e "$dest" || { echo "Файл уже существует: $dest"; exit 1; }
ln -s /Applications "$APP_DIR/Программы"
cat > "$APP_DIR/Установка.txt" <<'TXT'
ТестМатика ИИ-анализ · testmatica.ru

Для Mac с Apple Silicon. Целевая версия macOS 14 или новее.
Перетащите приложение в «Программы», извлеките диск и запустите приложение из «Программ».
Нажмите «Подключить» и сверьте код с открывшейся страницей ТестМатики.
Движок входит в приложение. При отсутствии модели её подготовка потребует загрузки около 6 ГБ.
Автоприём изначально выключен. На допущенных компьютерах можно отдельно включить «Автоприём паспортов» для разбора текста открытых задач ЕГЭ и ОГЭ. Для выхода нажмите правой кнопкой на геккона в строке меню и выберите «Завершить приложение» или нажмите ⌘Q.

Подключение через https://testmatica.ru доступно после включения сервиса для вашей учётной записи.
Подпись локальная, нотариализация Apple не проводилась.
TXT
hdiutil create -quiet -volname "$volume" -srcfolder "$APP_DIR" -fs HFS+ -format UDZO "$stage/result.dmg"
hdiutil verify "$stage/result.dmg" >/dev/null
mv "$stage/result.dmg" "$dest"
shasum -a 256 "$dest"
