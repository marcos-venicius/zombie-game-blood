#!/bin/sh
# Compiles the game rules (sim/*.blood) to src/zombie.wasm.
set -eu
cd "$(dirname "$0")/.."
PATH="$HOME/.blood/bin:$PATH"
command -v blood >/dev/null || { echo "Blood is not installed: https://github.com/anomalyco/blood#get-started" >&2; exit 1; }

# Blood links WebAssembly with wasm-ld. When the system has none, the copy that comes with Rust works too.
if [ -z "${BLOOD_WASM_LD:-}" ] && ! command -v wasm-ld >/dev/null; then
  for ld in "$HOME"/.rustup/toolchains/*/lib/rustlib/*/bin/gcc-ld/wasm-ld; do
    [ -x "$ld" ] && BLOOD_WASM_LD=$ld
  done
  [ -n "${BLOOD_WASM_LD:-}" ] || { echo "wasm-ld not found: install the lld package, or set BLOOD_WASM_LD" >&2; exit 1; }
  export BLOOD_WASM_LD
fi
blood build zombie.root --target wasm32-unknown-unknown --emit cdylib -o src/zombie.wasm
