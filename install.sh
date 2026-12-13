#!/usr/bin/env bash
# Installs Rogue Scientist with one command:
#
#   curl -fsSL https://venkat-rj.github.io/RogueScientist/install.sh | bash
#
# It downloads the source to ~/.local/share/roguescientist (or updates it there), installs its packages with Bun
# (installing Bun first when it is missing) and links the command into ~/.local/bin. Run again, it updates.
# ROGUESCIENTIST_DIR and ROGUESCIENTIST_BIN choose other places.
#
# Everything is inside main, called on the last line, so a download cut short runs nothing.
set -euo pipefail

main() {
  local repo="https://github.com/Venkat-RJ/RogueScientist.git"
  local dir="${ROGUESCIENTIST_DIR:-$HOME/.local/share/roguescientist}"
  local bin="${ROGUESCIENTIST_BIN:-$HOME/.local/bin}"
  local link="$bin/roguescientist" bun new_bun=""
  # Bun's own installer puts it under BUN_INSTALL when that is set, else under ~/.bun
  local bun_home="${BUN_INSTALL:-$HOME/.bun}"

  [ "$(uname -s)" = Darwin ] || fail "Rogue Scientist runs on macOS."
  command -v git >/dev/null 2>&1 || fail "git is needed. Install Apple's command line tools with: xcode-select --install"

  if command -v bun >/dev/null 2>&1; then
    bun="$(command -v bun)"
  elif [ -x "$bun_home/bin/bun" ]; then
    bun="$bun_home/bin/bun"
  else
    say "Installing Bun from bun.sh"
    curl -fsSL https://bun.sh/install | bash >/dev/null
    bun="$bun_home/bin/bun"
    [ -x "$bun" ] || fail "Bun did not install. See https://bun.sh"
    new_bun=1
  fi

  if [ -d "$dir/.git" ]; then
    say "Updating Rogue Scientist in $dir"
    git -C "$dir" pull --ff-only --quiet
  else
    [ -e "$dir" ] && fail "$dir exists and is not a copy of Rogue Scientist. Move it, or set ROGUESCIENTIST_DIR to another place."
    say "Downloading Rogue Scientist to $dir"
    mkdir -p "$(dirname "$dir")"
    git clone --quiet --depth 1 "$repo" "$dir"
  fi

  say "Installing its packages"
  (cd "$dir" && "$bun" install --frozen-lockfile --silent)

  # a command of that name that is not this copy's is left alone
  if [ -L "$link" ] && [ "$(readlink "$link")" != "$dir/bin/roguescientist" ]; then
    fail "$link already points to $(readlink "$link"). Remove it to install here."
  elif [ -e "$link" ] && [ ! -L "$link" ]; then
    fail "$link already exists. Remove it to install here."
  fi
  mkdir -p "$bin"
  ln -sfn "$dir/bin/roguescientist" "$link"

  say ""
  say "Rogue Scientist is installed."
  case ":$PATH:" in
    *":$bin:"*) ;;
    *) say "$bin is not on your PATH. Add it with: echo 'export PATH=\"$bin:\$PATH\"' >> ~/.zshrc" ;;
  esac
  [ -n "$new_bun" ] && say "Bun was installed just now: open a new terminal so your shell finds it."
  [ -d /Applications/Ghostty.app ] || say "Rogue Scientist opens in the Ghostty terminal: https://ghostty.org/download"
  say "Start it with: roguescientist"
}

say() { printf '%s\n' "$*"; }
fail() { printf 'Rogue Scientist install: %s\n' "$*" >&2; exit 1; }

main "$@"
