#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")/.."
project=$PWD
version=$(node -p 'require("./package.json").version')
release="$project/output/windows"
installer="$release/WorkAgentFlow-Setup-$version-x64.exe"
stage=$(mktemp -d "${TMPDIR:-/tmp}/workbench-windows.XXXXXX")
trap 'rm -rf "$stage"' EXIT
payload="$stage/app"
node_version=24.15.0
node_archive="node-v$node_version-win-x64.zip"
node_sha256=cc5149eabd53779ce1e7bdc5401643622d0c7e6800ade18928a767e940bb0e62

command -v makensis >/dev/null || { echo '请先安装 NSIS（makensis）。' >&2; exit 1; }
mkdir -p "$payload"/{shared,server,runtime,browsers} "$release"
cp package.json package-lock.json "$payload/"
cp scripts/windows/desktop.mjs scripts/windows/start.cmd "$payload/"
cp shared/*.ts "$payload/shared/"
for file in server/*.ts; do
  [[ "$file" == *.test.ts ]] || cp "$file" "$payload/server/"
done
cp -R server/skill-library "$payload/server/"

npm exec -- tsc --noEmit
npm exec -- vite build --outDir "$payload/dist"
(
  cd "$payload"
  npm ci --omit=dev --ignore-scripts --os=win32 --cpu=x64 --no-audit --no-fund
)
test -f "$payload/node_modules/@resvg/resvg-js-win32-x64-msvc/resvgjs.win32-x64-msvc.node"
test -f "$payload/node_modules/@esbuild/win32-x64/esbuild.exe"
rm -f "$payload/package-lock.json" "$payload/node_modules/.package-lock.json"

curl --fail --silent --show-error --location --retry 3 \
  "https://nodejs.org/download/release/v$node_version/$node_archive" -o "$stage/$node_archive"
printf '%s  %s\n' "$node_sha256" "$stage/$node_archive" | shasum -a 256 -c -
for file in node.exe LICENSE; do
  unzip -p "$stage/$node_archive" "node-v$node_version-win-x64/$file" > "$payload/runtime/$file"
done

PLAYWRIGHT_HOST_PLATFORM_OVERRIDE=win64 PLAYWRIGHT_BROWSERS_PATH="$payload/browsers" \
  node "$payload/node_modules/playwright/cli.js" install chromium
test -n "$(find "$payload/browsers" -iname chrome.exe -print -quit)"
test -n "$(find "$payload/browsers" -iname chrome-headless-shell.exe -print -quit)"
rm -rf "$payload/browsers/.links"

node --input-type=module - "$payload/workbench.ico" <<'JS'
import { readFileSync, writeFileSync } from 'node:fs'
import { Resvg } from '@resvg/resvg-js'
const icon = new Resvg(readFileSync('public/mark.svg'), { fitTo: { mode: 'width', value: 64 } }).render().asPng()
const header = Buffer.alloc(22)
header.writeUInt16LE(1, 2)
header.writeUInt16LE(1, 4)
header[6] = header[7] = 64
header.writeUInt16LE(1, 10)
header.writeUInt16LE(32, 12)
header.writeUInt32LE(icon.length, 14)
header.writeUInt32LE(header.length, 18)
writeFileSync(process.argv[2], Buffer.concat([header, icon]))
JS

makensis -INPUTCHARSET UTF8 -DVERSION="$version" -DPAYLOAD="$payload" \
  -DOUTPUT="$stage/Setup.exe" scripts/windows/setup.nsi
mv "$stage/Setup.exe" "$installer"
(cd "$release" && shasum -a 256 "$(basename "$installer")" > SHA256SUMS.txt)
printf '\n%s\n' "$installer"
