#!/bin/sh
set -eu

REPO=${BFITS_REPO:-chrhicks/bfits}
BUILD_DOCS=https://github.com/chrhicks/bfits#build

usage() {
  cat <<'EOF'
Install a prebuilt bfits binary.

Usage: install.sh [--version vX.Y.Z] [--dir PATH]

Options:
  --version vX.Y.Z  Release to install (default: latest)
  --dir PATH        Folder for the binary (default: $HOME/.local/bin)
  -h, --help        Print this help

Environment:
  BFITS_VERSION      Same as --version
  BFITS_INSTALL_DIR  Same as --dir
  BFITS_REPO         GitHub repository (default: chrhicks/bfits)
  BFITS_BASE_URL     Folder URL that holds the archive and SHA256SUMS.txt
  GITHUB_TOKEN       Token for a private repository
EOF
}

die() {
  printf 'bfits install: %s\n' "$*" >&2
  exit 1
}

need() {
  command -v "$1" >/dev/null 2>&1 || die "$1 is needed but was not found"
}

unsupported() {
  die "no prebuilt binary for $1. Build from source: $BUILD_DOCS"
}

detect_platform() {
  os=$(uname -s)
  arch=$(uname -m)
  case $os/$arch in
    Linux/x86_64 | Linux/amd64) printf 'linux-x86_64\n' ;;
    Linux/aarch64 | Linux/arm64) printf 'linux-arm64\n' ;;
    Darwin/arm64 | Darwin/aarch64) printf 'macos-arm64\n' ;;
    Darwin/x86_64)
      [ "$(sysctl -n sysctl.proc_translated 2>/dev/null || true)" = 1 ] || unsupported "$os $arch"
      printf 'macos-arm64\n'
      ;;
    *) unsupported "$os $arch" ;;
  esac
}

request() {
  curl -q -fsSL --proto-redir '=https' --connect-timeout 15 --retry 3 -A bfits-install "$@"
}

request_api() {
  if [ -n "${GITHUB_TOKEN:-}" ]; then
    printf 'header = "Authorization: Bearer %s"\n' "$GITHUB_TOKEN" | request -K - -H "Accept: $3" -o "$2" "$1"
  else
    request -H "Accept: $3" -o "$2" "$1"
  fi
}

latest_tag() {
  request_api "https://api.github.com/repos/$REPO/releases/latest" "$tmp/latest.json" application/vnd.github+json ||
    die "the latest release of $REPO can't be found. Name one with --version"
  tr ',{}' '[\n*]' <"$tmp/latest.json" |
    sed -n 's/^[[:space:]]*"tag_name"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' | head -n 1
}

normal_tag() {
  tag=v${1#v}
  printf '%s\n' "$tag" | grep -Eqx 'v[0-9]+\.[0-9]+\.[0-9]+' || die "'$1' is not a version such as v1.3.0"
  printf '%s\n' "$tag"
}

asset_url() {
  tr ',{}' '[\n*]' <"$tmp/release.json" | awk -v wanted="$1" '
    /^[[:space:]]*"url"[[:space:]]*:.*\/releases\/assets\/[0-9]+"/ {
      split($0, part, "\"")
      url = part[4]
    }
    /^[[:space:]]*"name"[[:space:]]*:/ {
      split($0, part, "\"")
      if (part[4] == wanted && url != "") { print url; exit }
    }'
}

download() {
  if [ -n "${BFITS_BASE_URL:-}" ]; then
    request -o "$tmp/$1" "${BFITS_BASE_URL%/}/$1"
  elif [ -n "${GITHUB_TOKEN:-}" ]; then
    url=$(asset_url "$1")
    [ -n "$url" ] || return 1
    request_api "$url" "$tmp/$1" application/octet-stream
  else
    request -o "$tmp/$1" "https://github.com/$REPO/releases/download/$TAG/$1"
  fi
}

listed_sum() {
  found=
  while IFS= read -r line || [ -n "$line" ]; do
    line=${line%"$CR"}
    [ -n "$line" ] || continue
    printf '%s\n' "$line" | grep -Eqx '[0-9A-Fa-f]{64} [ *][^ ]+' || die "SHA256SUMS.txt has a malformed line"
    name=${line#* ?}
    [ "$name" = "$1" ] || continue
    sum=$(printf '%s\n' "${line%% *}" | tr 'A-F' 'a-f')
    [ -z "$found" ] || [ "$found" = "$sum" ] || die "SHA256SUMS.txt has conflicting entries for $1"
    found=$sum
  done <"$tmp/SHA256SUMS.txt"
  [ -n "$found" ] || die "SHA256SUMS.txt has no entry for $1"
  printf '%s\n' "$found"
}

actual_sum() {
  if command -v sha256sum >/dev/null 2>&1; then
    sha256sum <"$1" | cut -d ' ' -f 1
  elif command -v shasum >/dev/null 2>&1; then
    shasum -a 256 <"$1" | cut -d ' ' -f 1
  else
    die "sha256sum or shasum is needed to check the download"
  fi
}

cleanup() {
  [ -z "$staged" ] || rm -f "$staged"
  [ -z "$tmp" ] || rm -rf "$tmp"
}

main() {
  version=${BFITS_VERSION:-}
  install_dir=${BFITS_INSTALL_DIR:-}
  while [ $# -gt 0 ]; do
    case $1 in
      --version | --dir)
        [ $# -ge 2 ] && [ -n "$2" ] || die "$1 needs a value"
        if [ "$1" = --version ]; then version=$2; else install_dir=$2; fi
        shift 2
        ;;
      -h | --help)
        usage
        exit 0
        ;;
      *) die "unknown option $1. See --help" ;;
    esac
  done

  if [ -z "$install_dir" ]; then
    [ -n "${HOME:-}" ] || die "HOME is not set. Name a folder with --dir"
    install_dir=$HOME/.local/bin
  fi
  case $install_dir in
    /*) ;;
    *) install_dir=$PWD/$install_dir ;;
  esac
  case $install_dir in
    ?*/) install_dir=${install_dir%/} ;;
  esac

  PLATFORM=$(detect_platform)
  need curl
  need tar
  CR=$(printf '\r')
  tmp=
  staged=
  trap cleanup EXIT
  trap 'exit 129' HUP
  trap 'exit 130' INT
  trap 'exit 143' TERM
  tmp=$(mktemp -d "${TMPDIR:-/tmp}/bfits-install.XXXXXX")

  [ -n "$version" ] || version=$(latest_tag)
  TAG=$(normal_tag "$version")
  archive=bfits-$TAG-$PLATFORM.tar.gz

  if [ -n "${GITHUB_TOKEN:-}" ] && [ -z "${BFITS_BASE_URL:-}" ]; then
    request_api "https://api.github.com/repos/$REPO/releases/tags/$TAG" "$tmp/release.json" application/vnd.github+json ||
      die "release $TAG of $REPO can't be found with this GITHUB_TOKEN"
  fi
  printf 'Downloading bfits %s for %s\n' "$TAG" "$PLATFORM"
  download "$archive" || die "$archive can't be downloaded"
  download SHA256SUMS.txt || die "SHA256SUMS.txt can't be downloaded, so $archive can't be checked"

  expected=$(listed_sum "$archive")
  actual=$(actual_sum "$tmp/$archive")
  [ "$actual" = "$expected" ] || die "checksum mismatch for $archive: expected $expected, got $actual. Nothing was installed"

  mkdir "$tmp/unpacked"
  tar -xzf "$tmp/$archive" -C "$tmp/unpacked" bfits || die "$archive holds no bfits"
  binary=$tmp/unpacked/bfits
  [ -f "$binary" ] && [ ! -L "$binary" ] || die "bfits in $archive is not a regular file"
  chmod 0755 "$binary"
  reported=$("$binary" --version </dev/null) ||
    die "bfits can't run here. Linux x86_64 needs glibc 2.34+ and an x86-64-v3 processor, Linux arm64 needs glibc 2.34+, macOS needs version 15+. Build from source: $BUILD_DOCS"
  [ "$reported" = "${TAG#v}" ] || die "$archive holds bfits $reported, not ${TAG#v}"

  mkdir -p "$install_dir"
  [ ! -d "$install_dir/bfits" ] || die "$install_dir/bfits is a folder"
  staged=$(mktemp "$install_dir/.bfits.tmp.XXXXXX")
  cp "$binary" "$staged"
  chmod 0755 "$staged"
  mv -f "$staged" "$install_dir/bfits"
  staged=

  printf 'Installed bfits %s at %s\n' "$reported" "$install_dir/bfits"
  case :${PATH:-}: in
    *":$install_dir:"*) ;;
    *)
      quoted_dir=$(printf '%s' "$install_dir" | sed "s/'/'\\\\''/g")
      printf "Add it to your PATH:\n  export PATH='%s':\"\$PATH\"\n" "$quoted_dir"
      ;;
  esac
}

main "$@"
