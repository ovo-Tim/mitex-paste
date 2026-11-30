#!/usr/bin/env bash
# Rebuilds wasm/mitex_wasm.{js,wasm} from the MiTeX sources.
#
# Requirements: rustup (wasm32-unknown-unknown target), wasm-bindgen-cli
# matching the wasm-bindgen version pinned in MiTeX's Cargo.lock
# (0.2.92 as of revision 23ab8df).
#
# Usage: scripts/build-wasm.sh [path-to-mitex-checkout]
#   When no checkout is given, a fresh shallow clone of mitex-rs/mitex at
#   revision 23ab8df is used.
set -euo pipefail

MITEX_REV=23ab8df
CHECKOUT="${1:-}"

if [ -z "$CHECKOUT" ]; then
  CHECKOUT="$(mktemp -d)/mitex"
  git clone --depth 1 https://github.com/mitex-rs/mitex "$CHECKOUT"
  git -C "$CHECKOUT" fetch --depth 1 origin "$MITEX_REV"
  git -C "$CHECKOUT" checkout "$MITEX_REV"
fi

(
  cd "$CHECKOUT"
  cargo build --lib --release --target wasm32-unknown-unknown \
    --features web -p mitex-wasm
)

cd "$(dirname "$0")/.."
mkdir -p wasm
wasm-bindgen --target web --out-dir wasm \
  "$CHECKOUT/target/wasm32-unknown-unknown/release/mitex_wasm.wasm"
echo "rebuilt wasm/ from MiTeX $(git -C "$CHECKOUT" rev-parse --short HEAD)"
