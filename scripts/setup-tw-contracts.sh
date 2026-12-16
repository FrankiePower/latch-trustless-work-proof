#!/usr/bin/env bash
# Clone Trustless Work's escrow contracts at the commit this proof was run
# against, then build escrow.wasm. Their source stays in ./tw-contracts and
# is gitignored.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
DEST="${ROOT}/tw-contracts"
PIN="ec4182547a0258d4f81694fa596ab90c11a06bd0"
REPO="https://github.com/Trustless-Work/trustlesswork-smart-contract-stellar.git"

if [[ -d "${DEST}/.git" ]]; then
  actual="$(git -C "${DEST}" rev-parse HEAD)"
  if [[ "${actual}" != "${PIN}" ]]; then
    echo "tw-contracts is at ${actual}, expected ${PIN}." >&2
    echo "Remove ${DEST} and run this script again." >&2
    exit 1
  fi
else
  if [[ -e "${DEST}" ]]; then
    echo "${DEST} exists and is not a git checkout of ${PIN}." >&2
    exit 1
  fi
  git clone "${REPO}" "${DEST}"
  git -C "${DEST}" checkout --detach "${PIN}"
fi

echo "Trustless Work contracts at $(git -C "${DEST}" rev-parse HEAD)"
echo "https://github.com/Trustless-Work/trustlesswork-smart-contract-stellar/commit/${PIN}"

if ! command -v stellar >/dev/null 2>&1; then
  echo "stellar CLI 25.2.0 or newer is required. https://github.com/stellar/stellar-cli/releases" >&2
  exit 1
fi

# stellar-accounts 0.7.3 and current soroban-sdk enable experimental_spec_shaking_v2.
# The SDK build script accepts `stellar contract build`, which sets
# SOROBAN_SDK_BUILD_SYSTEM_SUPPORTS_SPEC_SHAKING_V2 and then filters the spec.
stellar contract build --manifest-path "${DEST}/Cargo.toml" --package escrow --locked

wasm="${DEST}/target/wasm32v1-none/release/escrow.wasm"
if [[ ! -f "${wasm}" ]]; then
  echo "expected ${wasm} after the build" >&2
  exit 1
fi
echo "built ${wasm}"
