#!/bin/sh
# Usage: sh source/build.sh zip
#        sh source/build.sh chrome|firefox [--watch]
# Builds dist/<browser>/ with manifest.<browser>.json copied in as manifest.json,
# the only name either browser reads, with the version from VERSION stamped in:
# VERSION is the one place to change it.
# zip builds both and packs each into carbon-readout-<browser>.zip at the top
# of the project, with install steps inside, ready to send to someone.
# Works from any folder: paths are relative to this script.
# --watch rebuilds whenever a source file changes (checks once a second);
# stop it with Ctrl+C. The browser still needs a reload to pick it up.
cd "$(dirname "$0")" || exit 1
b="$1"
if [ "$b" = "zip" ]; then
  set -e
  for b in chrome firefox; do
    sh ./build.sh "$b"
    out="carbon-readout-$b.zip"
    cp "tools/install/$b.txt" "dist/$b/INSTALL.txt"
    cp PRIVACY.md "dist/$b/PRIVACY.md"
    rm -f "../$out"
    # Files at the top of the zip: Firefox loads the zip as it is, and
    # unzipping for Chrome makes a folder named after it.
    (cd "dist/$b" && zip -qrX "../../../$out" . -x '.*')
    echo "packed $out"
  done
  exit
fi
[ -f "manifest.$b.json" ] || { echo "usage: sh source/build.sh zip | chrome|firefox [--watch]" >&2; exit 1; }

SOURCES="VERSION src panel.html assessment.html audit.html present.html manifest.chrome.json manifest.firefox.json"


build() (
  set -e
  v=$(tr -d ' \n\r' < VERSION)
  case "$v" in
    *[!0-9.]* | "" | .* | *. | *..*) echo "VERSION must be numbers and dots, like 8.17.0; it is '$v'" >&2; exit 1 ;;
  esac

  rm -rf "dist/$b"
  mkdir -p "dist/$b"
  cp -R src panel.html assessment.html audit.html present.html "dist/$b/"
  # The version goes in after "name", the line every manifest starts with.
  sed "s/^\(  \"name\": .*\)$/\1\\
  \"version\": \"$v\",/" "manifest.$b.json" > "dist/$b/manifest.json"
  grep -q "\"version\": \"$v\"" "dist/$b/manifest.json" || { echo "could not stamp the version into manifest.$b.json" >&2; exit 1; }
  echo "built source/dist/$b ($v) at $(date +%H:%M:%S)"
)

if [ "$2" != "--watch" ]; then
  build
  exit
fi

# Watch: a stamp file marks the last build; anything newer triggers the next.
stamp="dist/.watch-$b"
mkdir -p dist
build || echo "build failed; waiting for changes" >&2
touch "$stamp"
echo "watching for changes — Ctrl+C to stop"
while sleep 1; do
  if [ -n "$(find $SOURCES -newer "$stamp" 2>/dev/null | head -n 1)" ]; then
    touch "$stamp"
    build || echo "build failed; waiting for changes" >&2
  fi
done
