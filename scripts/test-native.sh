#!/usr/bin/env bash
# test-native.sh [engine|clients] runs one half. the engine half needs no npm packages.
set -euo pipefail
half=${1:-both}
case $half in both|engine|clients) ;; *) echo "There is no half named $half: engine or clients" >&2; exit 2 ;; esac
cd "$(dirname "$0")/.."
port=$(realpath "${RZWASI_DIR:-../rzwasi}")
export RZWEB_NATIVE="${RZWEB_NATIVE:?set RZWEB_NATIVE to the matching native bin/rizin}"
export RZWEB_WASM_DIR="${RZWEB_WASM_DIR:-$port/dist}"
RZWEB_NATIVE=$(realpath "$RZWEB_NATIVE")
RZWEB_WASM_DIR=$(realpath "$RZWEB_WASM_DIR")
reports=$(mktemp -d "${TMPDIR:-/tmp}/rzweb-reports.XXXXXXXX")
reports=$(realpath "$reports")
if [[ $half != clients ]]; then
    bash "$port/test-profile.sh" "$RZWEB_NATIVE" "$RZWEB_WASM_DIR" "$reports"
    export RZWEB_INVENTORY="$reports/inventory.json"
elif [[ -z ${RZWEB_INVENTORY:-} && ! -e $RZWEB_WASM_DIR/inventory.bin ]]; then
    # a made up report, so tests that read one run.
    node scripts/test-report.mjs "$RZWEB_WASM_DIR" "$reports/made-up.json"
    export RZWEB_INVENTORY="$reports/made-up.json"
fi
if [[ $half == engine ]]; then exit; fi
# clients are compared with the native build that has the engine's plugins.
with_plugins=$(dirname "$RZWEB_NATIVE")/../full/bin/rizin
if [[ -x $with_plugins ]]; then RZWEB_NATIVE=$(realpath "$with_plugins"); fi
# tests hold addresses that another compiler would move, so clients open the packed samples.
mkdir "$reports/samples"
tar xJf .github/samples.tar.xz -C "$reports/samples"
export RZWEB_CONTAINERS="$reports/samples/containers"
export RZWEB_FIXTURES="$reports/samples/files"
export RZWEB_TEST_ELF="$RZWEB_FIXTURES/tiny"
# a debug build writes tens of megabytes of messages per suite.
logged() {
    local log="$reports/$1.log"
    shift
    if ! "$@" 2> "$log"; then
        echo "See $log for diagnostics" >&2
        tail -c 2048 "$log" >&2
        return 1
    fi
}

npm --prefix mcp run build
logged web npm test | tee "$reports/web.txt"
NODE_OPTIONS=--test-reporter=tap logged mcp npm --prefix mcp test | tee "$reports/mcp.txt"
if [[ $half == both ]]; then node scripts/inventory.mjs "$RZWEB_INVENTORY" "$reports/mcp.txt" ${RZWEB_PAGE_LOGS:+"$RZWEB_PAGE_LOGS"/*.log}; fi
# with an older engine nothing may be skipped.
if [[ -n ${RZWEB_OLDER_WASM_DIR:-} ]] && grep -aE '[1-9][0-9]* skipped|skipped [1-9]' "$reports"/{web,mcp}.txt; then
    echo "Tests were left out" >&2
    exit 1
fi
