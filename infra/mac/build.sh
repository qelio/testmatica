#!/bin/bash
set -eu
cd "$(dirname "$0")/../.."
app="$HOME/Applications/ТестМатика Проверка.app"
mkdir -p "$app/Contents/MacOS" "$app/Contents/Resources"
swiftc -parse-as-library infra/mac/Menu.swift infra/mac/Dashboard.swift -o "$app/Contents/MacOS/Review"
cp infra/mac/gecko.svg web/src/app/{icon.svg,apple-icon.png} "$app/Contents/Resources/"
cp infra/mac/{archive,archive_read,runner}.py "$app/Contents/Resources/"
if [ -f infra/timeweb/terraform.tfstate ]; then
  /usr/bin/python3 -c 'import json,ipaddress;print(ipaddress.ip_address(json.load(open("infra/timeweb/terraform.tfstate"))["outputs"]["server_ip"]["value"]))' > "$app/Contents/Resources/server"
fi
cat > "$app/Contents/Info.plist" <<'XML'
<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
<key>CFBundleExecutable</key><string>Review</string>
<key>CFBundleIdentifier</key><string>ru.testmatica.review</string>
<key>CFBundleName</key><string>ТестМатика Проверка</string>
<key>CFBundleVersion</key><string>1</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>LSUIElement</key><true/>
</dict></plist>
XML
codesign --force --sign - "$app"
