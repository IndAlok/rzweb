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
export RZWEB_CONTAINERS="$reports/containers"
export RZWEB_FIXTURES="$reports/fixtures"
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

logged web npm test
logged mcp npm --prefix mcp test
