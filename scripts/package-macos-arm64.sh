#!/bin/bash
# Run on Apple Silicon from a clean checkout after building frontend/dist.
set -euo pipefail
cd "$(dirname "$0")/.."
root=$PWD
[[ $(uname -s)-$(uname -m) == Darwin-arm64 ]]
[[ -f frontend/dist/index.html && -d frontend/dist/assets ]]
[[ $# == 1 ]] || { echo 'usage: scripts/package-macos-arm64.sh /absolute/output.zip' >&2; exit 2; }
[[ $1 == /* && $1 == *.zip && ! -e $1 ]]
out=$1
stage=$(mktemp -d)
trap 'rm -rf "$stage"' EXIT
archive='cpython-3.12.16%2B20261201-aarch64-apple-darwin-install_only_stripped.tar.gz'
url="https://github.com/astral-sh/python-build-standalone/releases/download/20261201/$archive"
sha=36a3944fac60849b70a557f7b3ae6bbe71ffd8776a903b836e9517067de83f65
if [[ -n ${JOBSIN_PYTHON_ARCHIVE:-} ]]; then
  cp "$JOBSIN_PYTHON_ARCHIVE" "$stage/runtime.tar.gz"
else
  curl --fail --location --retry 2 "$url" -o "$stage/runtime.tar.gz"
fi
printf '%s  %s\n' "$sha" "$stage/runtime.tar.gz" | shasum -a 256 -c -
app="$stage/JobsIn"
# Only tracked source files and the explicit frontend build are included.
mkdir -p "$app"
git archive HEAD | tar -xf - -C "$app"
cp -R "$root/frontend/dist" "$app/frontend/"
tar -xzf "$stage/runtime.tar.gz" -C "$stage"
mv "$stage/python" "$app/runtime"
"$app/runtime/bin/python3" -m pip --isolated install --no-cache-dir --no-compile --only-binary=:all: -r "$app/backend/requirements.macos-arm64.txt"
"$app/runtime/bin/python3" -m pip check
# Keep the upstream licenses and third-party wheel metadata inside the runtime.
printf 'Python: %s\nSHA-256: %s\nDependencies: backend/requirements.macos-arm64.txt\n' "$url" "$sha" > "$app/RUNTIME-NOTICE.txt"
(cd "$stage" && /usr/bin/zip -qry -X "$out" JobsIn)
