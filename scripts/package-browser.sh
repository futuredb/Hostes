#!/bin/bash
# One browser release, one native connector for both Mac architectures.
set -euo pipefail
cd "$(dirname "$0")/.."
export PATH="$HOME/.cargo/bin:$PATH"
export MACOSX_DEPLOYMENT_TARGET=12.0
build="${1:?Supply the GitHub Actions run number}"
mkdir -p dist
work=$(mktemp -d "$PWD/dist/.package.XXXXXXXX")
trap 'rm -rf "$work"' EXIT
out="$PWD/dist/stable"
mkdir -p "$work/bin" "$work/Resources" "$out"
if [[ -n "${2:-}" ]]; then
  node scripts/reuse-connector.cjs "$2" "${3:?Missing release tag}" "$work/bin/hostess-codex"
else
  cargo build --locked --release --bin hostess-codex
  cargo build --locked --release --bin hostess-codex --target x86_64-apple-darwin
  target="${CARGO_TARGET_DIR:-target}"
  lipo -create "$target/release/hostess-codex" "$target/x86_64-apple-darwin/release/hostess-codex" -output "$work/bin/hostess-codex"
  archs=$(lipo -archs "$work/bin/hostess-codex")
  [[ "$archs" == *arm64* && "$archs" == *x86_64* ]]
  codesign --force --sign - --identifier app.hostess.codex "$work/bin/hostess-codex"
  codesign --verify --strict "$work/bin/hostess-codex"
fi
cp "$work/bin/hostess-codex" "$out/Hostes"
cp -R node_modules/playwright-core "$work/Resources/"
# Local Orbit files, profiles, development tools and Codex CLI stay out.
git ls-files -z -- Extension | while IFS= read -r -d '' file; do
  test -f "$file" && test ! -L "$file" || exit 1
  mkdir -p "$work/$(dirname "$file")"
  cp "$file" "$work/$file"
done
node - "$work/Extension/manifest.json" "$build" <<'JS'
const fs = require('node:fs')
const manifest = require(process.argv[2])
const build = Number(process.argv[3])
if (!Number.isInteger(build) || build < 1 || build > 65535) throw Error('Invalid build number')
if (!/^\d+\.\d+\.\d+$/.test(manifest.version)) throw Error('Expected a three-part version')
manifest.version += '.' + build
manifest.version_name = manifest.version + ' (stable ' + build + ')'
fs.writeFileSync(process.argv[2], JSON.stringify(manifest, null, 2) + '\n')
JS
test -f "$work/Extension/updates.js"
test -f "$work/Extension/ui/connection.js"
test ! -e "$work/Extension/orbit"
test -f "$work/Resources/playwright-core/index.js"
(cd "$work" && zip -q -X -r "$work/browser.zip" Extension && zip -q -X -r "$work/Hostes.zip" Extension Resources bin)
mv "$work/browser.zip" "$out/browser.zip"
mv "$work/Hostes.zip" "$out/Hostes.zip"
