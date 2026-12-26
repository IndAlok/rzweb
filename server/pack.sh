#!/bin/bash
# packs what the server needs into one archive. runs on the computer of the owner, needs an installed mcp/ and no network.
# usage: server/pack.sh <folder of an engine package> [folder for the archive]
set -euo pipefail
root=$(realpath "$(dirname "$0")/..")
engine=$(realpath "${1:?give the folder of an engine package, with rizin.js, rizin.wasm and manifest.json}")
out=$(realpath -m "${2:-$root/server/dist}")
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

(cd "$root/mcp" && rm -rf dist && npm run --silent build)
mkdir -p "$work/mcp" "$work/engine" "$work/docs" "$out"
cp -r "$root/mcp/dist" "$root/mcp/package.json" "$work/mcp/"
# without the packages that only build and test need.
(cd "$root/mcp" && npm ls --omit=dev --all --parseable) | sed -n 's,.*/mcp/node_modules/,node_modules/,p' | sort | while read -r package; do
  mkdir -p "$work/mcp/$(dirname "$package")"
  cp -rL "$root/mcp/$package" "$work/mcp/$(dirname "$package")/"
done
for file in rizin.js rizin.wasm manifest.json LICENSES.txt; do cp "$engine/$file" "$work/engine/"; done
# the signatures. an engine from before has none.
[ ! -d "$engine/data" ] || cp -r "$engine/data" "$work/engine/"
# the comparison with native rizin. an own build may have none.
[ ! -f "$engine/inventory.bin" ] || cp "$engine/inventory.bin" "$work/engine/"
unknown=$(git -C "$root" ls-files --others --exclude=/server/dist/ server)
[ -z "$unknown" ] || printf 'not packed, git does not know these files:\n%s\n' "$unknown" >&2
git -C "$root" ls-files -z server ':!server/test' engine.json LICENSE COPYING COPYING.LESSER docs/server.md | tar -C "$root" -c --null --files-from=- | tar -C "$work" -x
chmod -R u=rwX,go=rX "$work"

version=$(date -u +%Y.%m.%d)-$(cd "$work" && find . -type f -print0 | sort -z | xargs -0 sha256sum | sha256sum | cut -c1-8)
echo "$version" > "$work/VERSION"
name=rzweb-server-$version
tar -C "$work" --sort=name --owner=0 --group=0 --numeric-owner --mtime=@0 --transform "s,^\.,$name," -czf "$out/$name.tar.gz" .
digest=$(sha256sum "$out/$name.tar.gz" | cut -d' ' -f1)
echo "$out/$name.tar.gz"
echo "$digest"
