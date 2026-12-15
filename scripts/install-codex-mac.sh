#!/bin/bash
# Install for the current macOS user. The unpacked extension keeps its
# public key and ID across reloads; no browser profile files are edited.
set -euo pipefail
cd "$(dirname "$0")/.."
export PATH="$HOME/.cargo/bin:$PATH"
support="$HOME/Library/Application Support"
case "${1:-dia}" in
  dia) data="$support/Dia/User Data" ;;
  chrome) data="$support/Google/Chrome" ;;
  chromium) data="$support/Chromium" ;;
  *) echo 'Usage: scripts/install-codex-mac.sh [dia|chrome|chromium]' >&2; exit 2 ;;
esac
test "$(uname -s)" = Darwin
node -e "require('playwright-core')" || { echo 'Выполните npm install в папке Хостес.' >&2; exit 1; }
cargo build --release --locked --bin hostess-codex -j 5
root="$support/Hostess/Codex"
umask 077
mkdir -p "$root/bin" "$root/Resources" "$data/NativeMessagingHosts"
stage="$(mktemp -d "$root/.install.XXXXXXXX")"
trap 'rm -rf "$stage"' EXIT
install -m 700 "${CARGO_TARGET_DIR:-target}/release/hostess-codex" "$stage/hostess-codex"
codesign --force --sign - --identifier app.hostess.codex "$stage/hostess-codex"
codesign --verify --strict "$stage/hostess-codex"
cp -RL node_modules/playwright-core "$stage/playwright-core"
node - "$stage/app.hostess.codex.json" "$root/bin/hostess-codex" <<'JS'
const fs = require('node:fs')
const {createHash} = require('node:crypto')
const {key} = require('./Extension/manifest.json')
const id = createHash('sha256').update(Buffer.from(key,'base64')).digest('hex').slice(0,32)
  .replace(/./g,c=>String.fromCharCode(97+parseInt(c,16)))
if (id !== 'opdalhhchmnanmkhgeccedpbelcblocg') throw Error('Unexpected extension ID')
fs.writeFileSync(process.argv[2], JSON.stringify({
  name: 'app.hostess.codex', description: 'Хостес · Codex', type: 'stdio',
  path: process.argv[3], allowed_origins: ['chrome-extension://'+id+'/'],
}, null, 2)+'\n')
JS
library="$root/Resources/playwright-core"
if test -d "$library"; then mv "$library" "$stage/previous"; fi
mv "$stage/playwright-core" "$library" || { mv "$stage/previous" "$library"; exit 1; }
mv -f "$stage/hostess-codex" "$root/bin/hostess-codex"
mv -f "$stage/app.hostess.codex.json" "$data/NativeMessagingHosts/app.hostess.codex.json"
echo "Модуль Codex установлен для ${1:-dia}."
