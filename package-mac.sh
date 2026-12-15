#!/bin/bash
set -eu
cd "$(dirname "$0")"
export PATH="$HOME/.cargo/bin:$PATH"
export MACOSX_DEPLOYMENT_TARGET="${MACOSX_DEPLOYMENT_TARGET:-12.0}"
node scripts/prepare-orbit.cjs --optional
cargo build --locked --release --bin hostess -j 5
app="${1:-$PWD/dist/Хостес.app}"
stage=$(mktemp -d)
trap 'rm -rf "$stage"' EXIT
mkdir -p "$stage/App.app/Contents/MacOS" "$stage/App.app/Contents/Resources" "$stage/App.iconset"
contents="$stage/App.app/Contents"
cp "${CARGO_TARGET_DIR:-target}/release/hostess" "$contents/MacOS/hostess"
cp -R Extension "$contents/Resources/"
if [ -f node_modules/playwright-core/index.js ]; then
  cp -R node_modules/playwright-core "$contents/Resources/"
fi
for n in 16 32 128 256 512; do
  for factor in 1 2; do
    sz=$((n*factor))
    suf=""
    if [ "$factor" = 2 ]; then suf="@2x"; fi
    name="$stage/App.iconset/icon_${n}x${n}${suf}.png"
    if [ -e "icons/$sz.png" ]; then cp "icons/$sz.png" "$name"
    else sips -z "$sz" "$sz" icons/1024.png --out "$name" >/dev/null; fi
  done
done
iconutil -c icns "$stage/App.iconset" -o "$contents/Resources/Hostess.icns"
cat > "$contents/Info.plist" <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleIdentifier</key><string>app.hostess.coach</string>
<key>CFBundleExecutable</key><string>hostess</string>
<key>CFBundleIconFile</key><string>Hostess.icns</string>
<key>CFBundleName</key><string>Хостес</string>
<key>CFBundleDisplayName</key><string>Хостес</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleVersion</key><string>1</string>
<key>CFBundleShortVersionString</key><string>0.1.0</string>
<key>CFBundleDevelopmentRegion</key><string>ru</string>
<key>LSMinimumSystemVersion</key><string>12.0</string>
<key>NSHighResolutionCapable</key><true/>
<key>NSAccessibilityUsageDescription</key><string>Хостес ищет кнопки и пункты меню только в выбранном приложении, чтобы выделить следующий шаг урока.</string>
</dict></plist>
PLIST
plutil -lint "$contents/Info.plist"
codesign --force --sign - --identifier app.hostess.coach "$stage/App.app"
codesign --verify --strict "$stage/App.app"
mkdir -p "$(dirname "$app")"
if test -e "$app"; then
  test "$(plutil -extract CFBundleIdentifier raw "$app/Contents/Info.plist")" = "app.hostess.coach" || exit 3
  mv "$app" "$stage/previous.app"
fi
mv "$stage/App.app" "$app" || { test ! -d "$stage/previous.app" || mv "$stage/previous.app" "$app"; exit 4; }
echo "$app"
