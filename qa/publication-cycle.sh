#!/usr/bin/env bash
# Один полный локальный прогон. Не изменяет исходные кадры и не обращается к кабинетам.
set -euo pipefail
cd "$(dirname "$0")/.."
sizes=('320 568' '321 320' '568 320' '350 340' '360 640 2' '640 360' '390 844' '768 1024' '1024 640' '1280 720')
n=${1:-1}
[[ $n =~ ^[1-9][0-9]*$ ]] || exit 2
read -r -a viewport <<< "${sizes[(n - 1) % 10]}"
sha=$(git rev-parse HEAD)
test -z "$(git status --porcelain)"
echo "START cycle=$n commit=$sha tree=$(git rev-parse HEAD^{tree}) screen=${viewport[*]} $(date -u +%FT%TZ)"
npm run verify
(cd release && sha256sum -c SHA256SUMS.txt)
node scripts/check-score.mjs
node scripts/measure-score.mjs
node scripts/check-catalog.mjs "${viewport[@]}"
node qa/web-roundtrip.mjs
npm run android:apk
(cd dist/android && sha256sum -c SHA256SUMS.txt)
sha256sum dist/rustore{,-demo}/index.html
npm run publication:pack
npm run check:publication
python3 qa/check-transfer.py
git diff --check
test "$(git rev-parse HEAD)" = "$sha"
test -z "$(git status --porcelain)"
echo "PASS cycle=$n commit=$sha $(date -u +%FT%TZ)"
