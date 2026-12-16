#!/usr/bin/env bash
# Clone Latch's contracts (3K1-Labs/latch-contracts, MIT) at the commit this proof ran against and build the two
# contracts run3.mjs deploys: latch-smart-account and latch-verifiers/webauthn-verifier. The clone is gitignored.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
DEST="$ROOT/latch-contracts"
PIN="7b2e66930917a56c314009b8961a67cfa6b8c2db"
if [[ ! -d "$DEST/.git" ]]; then
  git clone https://github.com/3K1-Labs/latch-contracts.git "$DEST"
fi
git -C "$DEST" fetch --depth 1 origin "$PIN" 2>/dev/null || true
git -C "$DEST" checkout --detach "$PIN"
for p in webauthn-verifier smart-account; do
  stellar contract build --manifest-path "$DEST/Cargo.toml" --package "$p" --optimize
done
sha256sum "$DEST"/target/wasm32v1-none/release/smart_account.wasm "$DEST"/target/wasm32v1-none/release/webauthn_verifier.wasm
