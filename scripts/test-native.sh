#!/usr/bin/env bash
# Exercise both clients and all three comparisons with one runtime and fixture set.
set -euo pipefail
cd "$(dirname "$0")/.."
port=$(realpath "${RZWASI_DIR:-../rzwasi}")
export RZWEB_NATIVE="${RZWEB_NATIVE:?set RZWEB_NATIVE to the matching native bin/rizin}"
export RZWEB_WASM_DIR="${RZWEB_WASM_DIR:-$port/dist}"
RZWEB_NATIVE=$(realpath "$RZWEB_NATIVE")
RZWEB_WASM_DIR=$(realpath "$RZWEB_WASM_DIR")
reports=$(mktemp -d "${TMPDIR:-/tmp}/rzweb-reports.XXXXXXXX")
reports=$(realpath "$reports")
bash "$port/test-profile.sh" "$RZWEB_NATIVE" "$RZWEB_WASM_DIR" "$reports"
export RZWEB_INVENTORY="$reports/inventory.json"
# the clients open the packed samples: their tests hold addresses, and another compiler moves them.
mkdir "$reports/samples"
tar xJf .github/samples.tar.xz -C "$reports/samples"
export RZWEB_CONTAINERS="$reports/samples/containers"
export RZWEB_FIXTURES="$reports/samples/files"
export RZWEB_TEST_ELF="$RZWEB_FIXTURES/tiny"
# The debug build can emit tens of megabytes of diagnostics per suite.
logged() {
    local log="$reports/$1.log"
    shift
    if ! "$@" 2> "$log"; then
        echo "See $log for diagnostics" >&2
        tail -c 2048 "$log" >&2
        return 1
    fi
}

# the page's tests of the server start it.
npm --prefix mcp run build
# the list of the findings is not in a public copy.
without=()
if [[ ! -d docs/port ]]; then without=(-- --exclude src/lib/__tests__/findings.test.ts); fi
logged web npm test "${without[@]}" | tee "$reports/web.txt"
NODE_OPTIONS=--test-reporter=tap logged mcp npm --prefix mcp test | tee "$reports/mcp.txt"
# logs of run-suites.py with the same engine, when there are any, say which views were tested.
node scripts/inventory.mjs "$RZWEB_INVENTORY" "$reports/mcp.txt" ${RZWEB_PAGE_LOGS:+"$RZWEB_PAGE_LOGS"/*.log}
# with an older engine there is everything that a test can ask for.
if [[ -n ${RZWEB_OLDER_WASM_DIR:-} ]] && grep -aE '[1-9][0-9]* skipped|skipped [1-9]' "$reports"/{web,mcp}.txt; then
    echo "Tests were left out" >&2
    exit 1
fi
