#!/bin/sh
# Usage: sh build.sh chrome|firefox
# Builds dist/<browser>/ with manifest.<browser>.json copied in as manifest.json,
# the only name either browser reads. Refuses to build if versions disagree.
set -e
b="$1"
[ -f "manifest.$b.json" ] || { echo "usage: sh build.sh chrome|firefox" >&2; exit 1; }

json_version() { sed -n 's/.*"version": *"\([^"]*\)".*/\1/p' "$1" | head -n 1; }
js_version() { sed -n "s/^const $2 = \"\([^\"]*\)\";/\1/p" "$1"; }

v=$(json_version manifest.chrome.json)
for other in \
  "manifest.firefox.json=$(json_version manifest.firefox.json)" \
  "WORKER_VERSION=$(js_version src/background.js WORKER_VERSION)" \
  "CONTENT_VERSION=$(js_version src/content.js CONTENT_VERSION)"; do
  if [ "${other#*=}" != "$v" ]; then
    echo "version mismatch: manifest.chrome.json is $v, ${other%%=*} is ${other#*=}" >&2
    exit 1
  fi
done

rm -rf "dist/$b"
mkdir -p "dist/$b"
cp -R src panel.html assessment.html "dist/$b/"
cp "manifest.$b.json" "dist/$b/manifest.json"
echo "built dist/$b ($v)"
