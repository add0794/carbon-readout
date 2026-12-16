#!/bin/sh
# Usage: sh source/build.sh [--watch]
#
# Builds the extension for Chrome and Firefox alike, from one manifest.json:
#   source/dist/extension/   the folder to load in either browser
#   carbon-readout.zip       at the top of the project, ready to send: the
#                            extension, INSTALL.txt and PRIVACY.md
# Works from any folder: paths are relative to this script.
# --watch rebuilds whenever a source file changes (checks once a second);
# stop it with Ctrl+C. The browser still needs a reload to pick it up.

cd "$(dirname "$0")" || exit 1
case "$1" in
  "" | --watch) ;;
  *) echo "usage: sh source/build.sh [--watch]" >&2; exit 1 ;;
esac

FILES="manifest.json src panel.html assessment.html audit.html present.html PRIVACY.md"
OUT="dist/extension"

build() (
  set -e
  v=$(sed -n 's/.*"version": *"\([^"]*\)".*/\1/p' manifest.json | head -n 1)
  [ -n "$v" ] || { echo "manifest.json has no version" >&2; exit 1; }

  rm -rf "$OUT"
  mkdir -p "$OUT"
  cp -R $FILES "$OUT/"
  cp tools/INSTALL.txt "$OUT/INSTALL.txt"

  # Files at the top of the zip: Firefox loads the zip as it is, and
  # unzipping for Chrome makes a folder named after it.
  rm -f ../carbon-readout.zip
  (cd "$OUT" && zip -qrX ../../../carbon-readout.zip . -x '.*')
  echo "built carbon-readout.zip and source/$OUT ($v) at $(date +%H:%M:%S)"
)

if [ "$1" != "--watch" ]; then
  build
  exit
fi

# Watch: a stamp file marks the last build; anything newer triggers the next.
stamp="dist/.watch"
mkdir -p dist
build || echo "build failed; waiting for changes" >&2
touch "$stamp"
echo "watching for changes — Ctrl+C to stop"
while sleep 1; do
  if [ -n "$(find $FILES tools/INSTALL.txt -newer "$stamp" 2>/dev/null | head -n 1)" ]; then
    touch "$stamp"
    build || echo "build failed; waiting for changes" >&2
  fi
done
