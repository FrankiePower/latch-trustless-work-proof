#!/usr/bin/env bash
# Clone Trustless Work's MULTI-release v1 escrow contracts (branch multi-release-develop) at the commit
# this proof was run against, then build escrow.wasm. Their source stays in ./tw-multi and is gitignored.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
DEST="${ROOT}/tw-multi"
PIN="2e30adc7fd29045c0c73631c13dedabb106685e5"
REPO="https://github.com/Trustless-Work/trustlesswork-smart-contract-stellar.git"
if [[ -d "${DEST}/.git" ]]; then
  actual="$(git -C "${DEST}" rev-parse HEAD)"
  if [[ "${actual}" != "${PIN}" ]]; then echo "tw-multi is at ${actual}, expected ${PIN}. Remove ${DEST} and rerun." >&2; exit 1; fi
else
  if [[ -e "${DEST}" ]]; then echo "${DEST} exists and is not a git checkout of ${PIN}." >&2; exit 1; fi
  git clone "${REPO}" "${DEST}"
  git -C "${DEST}" checkout --detach "${PIN}"
fi
echo "Trustless Work multi-release contracts at $(git -C "${DEST}" rev-parse HEAD)"
command -v stellar >/dev/null 2>&1 || { echo "stellar CLI 25.2.0 or newer is required." >&2; exit 1; }
stellar contract build --manifest-path "${DEST}/Cargo.toml" --package escrow --locked
