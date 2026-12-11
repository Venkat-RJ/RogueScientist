#!/bin/sh
# Build a private, local Mac prototype for this machine's architecture.
set -eu

root="$(cd "$(dirname "$0")/.." && pwd -P)"
output="${1:-$root/dist/macos}"
ghostty="${ROGUESCIENTIST_GHOSTTY_APP:-/Applications/Ghostty.app}"
bun="${ROGUESCIENTIST_BUN:-$(command -v bun || true)}"

if [ "$(uname -s)" != Darwin ] || [ ! -x "$ghostty/Contents/MacOS/ghostty" ] ||
   [ ! -x "$bun" ] || [ ! -d "$root/node_modules" ]; then
  echo "The macOS packager needs a local Ghostty.app, Bun, and Rogue Scientist's installed dependencies." >&2
  exit 1
fi

mkdir -p "$output"
output="$(cd "$output" && pwd -P)"
if [ -e "$output/Rogue Scientist.app" ] || [ -e "$output/Rogue Scientist.dmg" ]; then
  echo "Choose an output directory without an existing Rogue Scientist app or disk image." >&2
  exit 1
fi

stage="$(mktemp -d "$output/.roguescientist-build.XXXXXX")"
trap 'rm -rf "$stage"' EXIT
app="$stage/volume/Rogue Scientist.app"
resources="$app/Contents/Resources"
mkdir -p "$app/Contents/MacOS" "$resources/roguescientist" "$resources/runtime" "$resources/notices"
xcrun clang -Os -mmacosx-version-min=13.0 -framework AppKit "$root/tools/macos/launcher.m" -o "$app/Contents/MacOS/Rogue Scientist"
install -m 755 "$root/tools/macos/launch-roguescientist" "$resources/launch-roguescientist"
cp "$root/tools/macos/Info.plist" "$app/Contents/Info.plist"
cp "$root/tools/macos/ghostty.conf" "$resources/ghostty.conf"
ditto "$ghostty" "$resources/Ghostty.app"
cp -L "$bun" "$resources/runtime/bun"
for dir in assets bin src; do
  ditto "$root/$dir" "$resources/roguescientist/$dir"
done
# The package-manager .bin directory contains development shims and symlinks.
mkdir "$resources/roguescientist/node_modules"
for module in "$root"/node_modules/*; do
  ditto "$module" "$resources/roguescientist/node_modules/$(basename "$module")"
done
cp "$root/package.json" "$root/tsconfig.json" "$resources/roguescientist/"
cp "$root/NOTICE.md" "$resources/notices/Rogue Scientist.md"

ghostty_version="$(/usr/libexec/PlistBuddy -c 'Print :CFBundleShortVersionString' "$ghostty/Contents/Info.plist")"
bun_version="$("$bun" --version)"
curl -fsSL "https://raw.githubusercontent.com/ghostty-org/ghostty/v$ghostty_version/LICENSE" -o "$resources/notices/Ghostty.txt"
curl -fsSL "https://raw.githubusercontent.com/oven-sh/bun/bun-v$bun_version/LICENSE.md" -o "$resources/notices/Bun.md"

codesign --force --sign - "$app"
codesign --verify --deep --strict "$app"
ln -s /Applications "$stage/volume/Applications"
hdiutil create -quiet -volname 'Rogue Scientist Prototype' -srcfolder "$stage/volume" -format UDZO "$stage/Rogue Scientist.dmg"
mv "$app" "$output/"
mv "$stage/Rogue Scientist.dmg" "$output/"
printf '%s\n' "$output/Rogue Scientist.app" "$output/Rogue Scientist.dmg"
