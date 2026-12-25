#!/bin/bash
# Независимая пилотная сборка. Существующий архивный агент не заменяем.
set -eu
cd "$(dirname "$0")/../../.."
app="${APP_DIR:-$HOME/Applications}/ТестМатика ИИ-анализ.app"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
engine="${ENGINE_DIR:-/Applications/Ollama.app/Contents/Resources}"
test -x "$engine/ollama"
mkdir -p "$app/Contents/MacOS" "$app/Contents/Resources/engine"
case "${COMPUTE_BUILD:-prod}" in
  prod) flag=PRODUCTION_COMPUTE ;;
  local) flag=LOCAL_COMPUTE ;;
  *) exit 2 ;;
esac
swiftc -D "$flag" -target arm64-apple-macosx14.0 -O -parse-as-library infra/mac/compute/*.swift -o "$app/Contents/MacOS/Compute"
cp infra/mac/gecko.svg "$app/Contents/Resources/"
mkdir "$tmp/Analysis.iconset"
swift infra/mac/compute/tools/Icon.swift web/src/app/icon.svg "$tmp/Analysis.iconset"
cp "$tmp/Analysis.iconset/icon_128x128@2x.png" "$app/Contents/Resources/AnalysisMark.png"
iconutil -c icns "$tmp/Analysis.iconset" -o "$app/Contents/Resources/Analysis.icns"
cp -a "$engine"/{ollama,llama-server,lib*,mlx_metal*,*LICENSE*,*NOTICE*} "$app/Contents/Resources/engine/"
cat > "$app/Contents/Info.plist" <<'XML'
<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
<key>CFBundleExecutable</key><string>Compute</string>
<key>CFBundleIdentifier</key><string>ru.testmatica.analysis</string>
<key>CFBundleName</key><string>ТестМатика ИИ-анализ</string>
<key>CFBundleVersion</key><string>10</string>
<key>CFBundleShortVersionString</key><string>0.8.1</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleIconFile</key><string>Analysis.icns</string>
<key>CFBundleDisplayName</key><string>ТестМатика ИИ-анализ</string>
<key>LSMinimumSystemVersion</key><string>14.0</string>
<key>CFBundleDevelopmentRegion</key><string>ru</string>
<key>NSHighResolutionCapable</key><true/>
</dict></plist>
XML
codesign --force --sign - "$app"
codesign --verify --deep --strict "$app"
