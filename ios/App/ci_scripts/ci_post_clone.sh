#!/bin/sh
set -eu

repo_root="${CI_PRIMARY_REPOSITORY_PATH:-$(cd "$(dirname "$0")/../../.." && pwd)}"
cd "$repo_root"

node_major="$(cat .nvmrc)"
if ! command -v node >/dev/null 2>&1 ||
   [ "$(node -p 'process.versions.node.split(".")[0]')" != "$node_major" ]; then
  # Use the standalone distribution so Homebrew library updates cannot break Node.
  node_version=22.24.0
  if [ "${node_version%%.*}" != "$node_major" ]; then
    echo "Update the Xcode Cloud Node version and checksums to match .nvmrc" >&2
    exit 1
  fi
  case "$(uname -m)" in
    arm64) arch=arm64; sha256=3c50870c74752340f1413be9b5005f1b1d71dbbe8e1a890a9425568614a75b5b ;;
    x86_64) arch=x64; sha256=c31d8e8e0312aa534472f9bbc08745cc00df11ec32038a29a52c34a486478741 ;;
    *) echo "Unsupported macOS architecture" >&2; exit 1 ;;
  esac
  node_dir="$(mktemp -d)"
  archive="node-v$node_version-darwin-$arch.tar.gz"
  curl -fsS --retry 3 "https://nodejs.org/dist/v$node_version/$archive" -o "$node_dir/$archive"
  (cd "$node_dir" && printf '%s  %s\n' "$sha256" "$archive" | shasum -a 256 -c -)
  tar -xzf "$node_dir/$archive" -C "$node_dir" --strip-components=1
  export PATH="$node_dir/bin:$PATH"
fi

node --version
npm ci --include=dev --no-audit --no-fund
npm run ios:build
