# Trustless Work escrow driven by a smart account (C…): Stellar testnet proof

Recorded on Stellar testnet on 16 Dec 2026. Testnet only.

A Soroban smart account (a `C…` contract address) built on OpenZeppelin `stellar-accounts` **0.7.3** is the funder, approver, release signer, and receiver of a Trustless Work single-release escrow. The account calls Trustless Work's contract directly. Their hosted API, which rejects `C` addresses, is not used.

The account library and version are the ones Latch uses. Latch's deployed contracts, policies, and relayer are not.

## What this proves

On testnet, Trustless Work's single-release escrow, built from their source at the commit below, accepted a `C…` address in the roles this run exercised.

- **C1 is the funder, approver, and release signer.** C1 funded the escrow (`fund_escrow`, including the nested USDC transfer), approved the milestone, and released the funds. Each of those was authorized only by C1's `__check_auth`, using a Soroban authorization entry signed with a test Ed25519 key.
- **C2 is the receiver.** C2 received Circle testnet USDC. A contract address holds a SAC balance directly, so C2 has no classic trustline.
- **No contract function exercised in this run rejected a C address.** Role checks on the paths below are an `Address` comparison followed by `require_auth()`.
- **Escrow-scoped agent key.** A second key on C1 can call only `approve_milestone` on escrow B. That call succeeded. A token transfer, other escrow functions, another escrow, and an attempt to add a context rule were rejected. See the negative results below.

## What this does not prove

- **No real passkey or extension signing.** The signer is an Ed25519 test key behind OpenZeppelin's external verifier, standing in for a WebAuthn verifier. No browser extension or wallet UI is involved.
- **The Trustless Work API.** The hosted API rejects `C` addresses with HTTP 400. This proof does not call it.
- **Disputes.** `dispute_escrow`, `resolve_dispute`, and `withdraw_remaining_funds` appear only in the negative test, which fails in C1's auth before the escrow logic runs.
- **Multi-release.** The public repo at this commit contains the single-release contract only.
- **Latch's production contracts and relayer.** This run deploys the contracts in `sa/` and uses a testnet G account as the transaction source. It does not use Latch's deployed wasm, policies, or relayer.

The negative tests are simulations, not failed on-chain transactions. Simulation runs the same host and contract code as the ledger. A submitted transaction would fail the same way and still pay a fee. There are no failure transaction hashes.

## Architecture

The transaction source and the fee payer are a classic account, **G**. A contract address cannot be the source of a Stellar transaction. In this script that account is the relayer key.

When an invocation needs authorization from C1 or C2, Soroban attaches an authorization entry addressed to that contract. Submitting the transaction runs the contract's `__check_auth`, which calls OpenZeppelin `do_check_auth`. The script signs the entry before submit:

1. The host payload is `sha256(HashIdPreimage::SorobanAuthorization{networkId, nonce, signatureExpirationLedger, rootInvocation})`.
2. The signer chooses one context-rule id per context in the entry's invocation tree.
3. The 0.7.3 auth digest is `sha256(payload ‖ XDR(ScVal::Vec<u32>(context_rule_ids)))`. The key signs that digest.
4. The entry's signature is the whole `AuthPayload` ScVal, `{ context_rule_ids, signers }`, not a bare 64-byte signature.

`fund_escrow` has two contexts (the escrow call and the nested USDC `transfer`), so the owner key signs with rule ids `[0, 0]`. `approve_milestone` and `release_funds` have one context each.

C1 starts with rule 0, a `Default` rule whose only signer is `External(ed25519 verifier, owner key)`. The scoped agent key is a second rule, `CallContract(escrow B)`, added later.

## Setup used

| Item | Value |
|---|---|
| Network | Stellar testnet (`Test SDF Network ; September 2015`), RPC `https://soroban-testnet.stellar.org` |
| Trustless Work escrow source | [github.com/Trustless-Work/trustlesswork-smart-contract-stellar](https://github.com/Trustless-Work/trustlesswork-smart-contract-stellar) @ [`ec4182547a0258d4f81694fa596ab90c11a06bd0`](https://github.com/Trustless-Work/trustlesswork-smart-contract-stellar/commit/ec4182547a0258d4f81694fa596ab90c11a06bd0) (18 Nov 2026, soroban-sdk 29.0.1). Cloned into `tw-contracts/` by `scripts/setup-tw-contracts.sh`. Not committed. |
| Smart account | `sa/account`. OpenZeppelin `stellar-accounts` =0.7.3 from crates.io, soroban-sdk 26.1.0. |
| Function policy | `sa/fn-policy`. A small custom OpenZeppelin `Policy` that allows only the listed function names. 0.7.3 does not ship one. |
| Token | Circle testnet USDC (`USDC:GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5`), bought with 200 testnet XLM on the testnet SDEX. SAC [`CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA`](https://stellar.expert/explorer/testnet/contract/CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA) |
| Fee payer / tx source | relayer G `GADZD2MKXIGEI7LHJ4AICUCUETXRY5OSHEWT74BEBTMKTMC6JVX6VVCW` |

### Contract IDs

| Contract | ID |
|---|---|
| C1: smart account (funder, approver, release signer) | [`CBE5WUKZHNOEWEF7K2HOFSIFO5N554UHBR5SHQSB3MZXJZ2YXBTK5MZU`](https://stellar.expert/explorer/testnet/contract/CBE5WUKZHNOEWEF7K2HOFSIFO5N554UHBR5SHQSB3MZXJZ2YXBTK5MZU) |
| C2: smart account (receiver) | [`CAR722OHEQHGCCIZ4UCEOMJXTTE3XSBF2UXX6QE7RCHG6BVQV5ADFFRL`](https://stellar.expert/explorer/testnet/contract/CAR722OHEQHGCCIZ4UCEOMJXTTE3XSBF2UXX6QE7RCHG6BVQV5ADFFRL) |
| Ed25519 verifier | [`CDTICQN7TYMURX56FCXHZKGNFGXSUIS7TLZEMOML7QPOAC2EIULOZOP2`](https://stellar.expert/explorer/testnet/contract/CDTICQN7TYMURX56FCXHZKGNFGXSUIS7TLZEMOML7QPOAC2EIULOZOP2) |
| fn-allowlist policy | [`CBZ3ZXBYSLBZ3BH2D7LQIBCW6QP64UVQNRJ2ZTAD6DUFWRL34HX3E4LL`](https://stellar.expert/explorer/testnet/contract/CBZ3ZXBYSLBZ3BH2D7LQIBCW6QP64UVQNRJ2ZTAD6DUFWRL34HX3E4LL) |
| Trustless Work escrow factory instance | [`CBU2DJYULJSPNF267366LIAMA37SK2Z54S4AG5MI2MLB7L6KNZQC7ATF`](https://stellar.expert/explorer/testnet/contract/CBU2DJYULJSPNF267366LIAMA37SK2Z54S4AG5MI2MLB7L6KNZQC7ATF) |
| Escrow A (steps 4–5) | [`CB3T73W7WA56QVSYX25XEX2A4CYUHMNEESFOMIYXKG4IYZM7LDT35LAI`](https://stellar.expert/explorer/testnet/contract/CB3T73W7WA56QVSYX25XEX2A4CYUHMNEESFOMIYXKG4IYZM7LDT35LAI) |
| Escrow B (scoped-key target) | [`CDBJOUWOTDRIKEXUPYM2NYA67ZYPHNAT5DN7LO6UGWRE7IRCTAOGVRCD`](https://stellar.expert/explorer/testnet/contract/CDBJOUWOTDRIKEXUPYM2NYA67ZYPHNAT5DN7LO6UGWRE7IRCTAOGVRCD) |
| Escrow C (the other escrow) | [`CDIPDE7KCIVLSRMUTQUVPIG5BQFCH77LJILQGQGZPNHENDHHW7SHY36C`](https://stellar.expert/explorer/testnet/contract/CDIPDE7KCIVLSRMUTQUVPIG5BQFCH77LJILQGQGZPNHENDHHW7SHY36C) |

Wasm hashes from the recorded run (a rebuild will not reproduce these hashes): escrow `acea4c8669aa94656b85511210a7132ff570c0006c51a108663dbdd09c711f17`, account `ee4a20ebc1f8e3a3156271dcd035d7ba402fd95b7789072cd3ec09be6c1017c0`, verifier `b122bfe47d3cbad2c0c86247006aeb4b64fff5f9d5f82d890b25fcc1e6b3167f`, policy `3417a8d08831a972063c8a3d38b03d0df9f88c7efc816324ce2a116fa31afa4c`.

Other G accounts in that run: service provider `GDYDWAB6LDJTCWDDEZAOLIUW7FX5HA4IYLANFRM2RU5IT52HWG5GVM3V`, platform `GATA4TPHHD3LV7V2XY5PS25AU3NCYQAIFHQQTCX3U4IVCFS3CDFXPWMD`, dispute resolver `GDWKBFVWU2ZBIC6YZ25JW2CPCBCRUKZXOEQV6DUUWDOXLGXDIXEONMTA`, Trustless Work fee address `GBP2KFX32KEQADV5W2VTAH5PM347WEZKNGQ2UVY47E7DL4ZLWVUD2JYH`.

Escrow terms: 10 USDC, one milestone, platform fee 100 bps, and Trustless Work's 30 bps fee.

Escrows were created with the factory function `tw_new_single_release_escrow`, which deploys and initializes in one transaction.

## Transactions

| Step | stellar.expert | Hash |
|---|---|---|
| 0. trustlines + 200 XLM to USDC path payment | [a064b7ebb4…](https://stellar.expert/explorer/testnet/tx/a064b7ebb4549bb76b98c3a50c5a045818de425a7fcc30ea0c17ca44a328d9fd) | `a064b7ebb4549bb76b98c3a50c5a045818de425a7fcc30ea0c17ca44a328d9fd` |
| 1. upload ed25519 verifier wasm | [9d8c784ab8…](https://stellar.expert/explorer/testnet/tx/9d8c784ab8030d75d3fcdb63627e39fce5fc0352cd2503d2f35cbb8b4ef2cff7) | `9d8c784ab8030d75d3fcdb63627e39fce5fc0352cd2503d2f35cbb8b4ef2cff7` |
| 1. upload fn-allowlist policy wasm | [74599e7478…](https://stellar.expert/explorer/testnet/tx/74599e74788411b2859e7075647c7cc0de8699126ac75ff5bd6ff206d4be1750) | `74599e74788411b2859e7075647c7cc0de8699126ac75ff5bd6ff206d4be1750` |
| 1. upload smart-account wasm | [b18f74db12…](https://stellar.expert/explorer/testnet/tx/b18f74db12eb9bf0c63f82be6f05849b96e8dc6c3b8066b201d90cd695daaea6) | `b18f74db12eb9bf0c63f82be6f05849b96e8dc6c3b8066b201d90cd695daaea6` |
| 1. upload Trustless Work escrow wasm | [086b044d85…](https://stellar.expert/explorer/testnet/tx/086b044d85b39402024425c0ed37b179a7186c43daf3efe1565fdc62f1654cd3) | `086b044d85b39402024425c0ed37b179a7186c43daf3efe1565fdc62f1654cd3` |
| 1. deploy ed25519 verifier | [6ee4575474…](https://stellar.expert/explorer/testnet/tx/6ee45754740407ad8d5d5eae667eb54e8c06696601b86be644fa7934118427d7) | `6ee45754740407ad8d5d5eae667eb54e8c06696601b86be644fa7934118427d7` |
| 1. deploy fn-allowlist policy | [76c8ff2d1f…](https://stellar.expert/explorer/testnet/tx/76c8ff2d1f991e0ccc16460eb70add2cc3431958395bd851ebbff20f3abc91d2) | `76c8ff2d1f991e0ccc16460eb70add2cc3431958395bd851ebbff20f3abc91d2` |
| 2. deploy smart account C1 | [fd25c3d0d4…](https://stellar.expert/explorer/testnet/tx/fd25c3d0d4307c288ba76ab17a064754461b5d1a91e29826fcb0e88df5e690db) | `fd25c3d0d4307c288ba76ab17a064754461b5d1a91e29826fcb0e88df5e690db` |
| 2. deploy smart account C2 | [3c8ffc7d4f…](https://stellar.expert/explorer/testnet/tx/3c8ffc7d4f7aed475fb1fc7f21421cb4f024eaf1feee9bf8e1635edbf657b0a6) | `3c8ffc7d4f7aed475fb1fc7f21421cb4f024eaf1feee9bf8e1635edbf657b0a6` |
| 1. deploy Trustless Work escrow factory instance | [5e4ff17f50…](https://stellar.expert/explorer/testnet/tx/5e4ff17f5039cb3065d280f05cb962495defecd56aba68f639a3f240e6bfc1d6) | `5e4ff17f5039cb3065d280f05cb962495defecd56aba68f639a3f240e6bfc1d6` |
| 3. USDC SAC transfer relayer to C1 | [073c9c8a67…](https://stellar.expert/explorer/testnet/tx/073c9c8a671efc6af69ab97e50c1d614919732e97a2e4027296d74c8eaf5913d) | `073c9c8a671efc6af69ab97e50c1d614919732e97a2e4027296d74c8eaf5913d` |
| 4. deploy and initialize escrow A (approver=C1, release_signer=C1, receiver=C2) | [6810ba09b0…](https://stellar.expert/explorer/testnet/tx/6810ba09b03dce8689ad0020d7ec123782429f9f653739e68e88e248e20032b2) | `6810ba09b03dce8689ad0020d7ec123782429f9f653739e68e88e248e20032b2` |
| 5a. `fund_escrow` A, signer C1 (`__check_auth` covers `fund_escrow` and the USDC transfer) | [a3428e440e…](https://stellar.expert/explorer/testnet/tx/a3428e440e92f999c65e4411bd6bf2e39a494a68af3448c96a3306f8b7bfb715) | `a3428e440e92f999c65e4411bd6bf2e39a494a68af3448c96a3306f8b7bfb715` |
| 5b. `change_milestone_status` A, service provider G | [eb5c64bda4…](https://stellar.expert/explorer/testnet/tx/eb5c64bda42984a9523af5ab380dc09c009283d7b92d3f4ba2bcb8258c81b12d) | `eb5c64bda42984a9523af5ab380dc09c009283d7b92d3f4ba2bcb8258c81b12d` |
| 5c. `approve_milestone` A, approver C1 via `__check_auth` (owner key, rule 0) | [6690829e12…](https://stellar.expert/explorer/testnet/tx/6690829e1271c6994868e22e201740ab750b67ad74aae2479a24433c7cdc4a1c) | `6690829e1271c6994868e22e201740ab750b67ad74aae2479a24433c7cdc4a1c` |
| 5d. `release_funds` A, release signer C1 via `__check_auth` | [b7fb624a57…](https://stellar.expert/explorer/testnet/tx/b7fb624a577c901c1d78755ae02620bf3bceab886c23e7f723e191f864c6bb28) | `b7fb624a577c901c1d78755ae02620bf3bceab886c23e7f723e191f864c6bb28` |
| 6. deploy and initialize escrow B | [a68da96305…](https://stellar.expert/explorer/testnet/tx/a68da96305352dd5b59faf3dd61f3c7e5525a549ffc31bdad8a837dcae34b40e) | `a68da96305352dd5b59faf3dd61f3c7e5525a549ffc31bdad8a837dcae34b40e` |
| 6. deploy and initialize escrow C | [88a5811521…](https://stellar.expert/explorer/testnet/tx/88a58115212c34e1809e20d9deae5e8c9c845d86543773d8fdb14c5305f48114) | `88a58115212c34e1809e20d9deae5e8c9c845d86543773d8fdb14c5305f48114` |
| 6a. C1 `add_context_rule`: `CallContract(escrow B)`, agent key, `approve_milestone`-only policy | [60578b13cc…](https://stellar.expert/explorer/testnet/tx/60578b13cc4e563cd1615c8b7d5a52856e2190f36bb5f05400d49d6b9d99e2ca) | `60578b13cc4e563cd1615c8b7d5a52856e2190f36bb5f05400d49d6b9d99e2ca` |
| 6b. `fund_escrow` B (owner key) | [c4866764a7…](https://stellar.expert/explorer/testnet/tx/c4866764a7c94a87db949e90f24f00d19803bc256f79cc7f1ed39f63d316de61) | `c4866764a7c94a87db949e90f24f00d19803bc256f79cc7f1ed39f63d316de61` |
| 6b. `fund_escrow` C (owner key) | [33bbac89ca…](https://stellar.expert/explorer/testnet/tx/33bbac89cafc61b89eef14827bd8ed419eaa327dcd3f4977c7bf673586d39913) | `33bbac89cafc61b89eef14827bd8ed419eaa327dcd3f4977c7bf673586d39913` |
| 6c. `change_milestone_status` B | [4a57fd295b…](https://stellar.expert/explorer/testnet/tx/4a57fd295b4e90abea870b58d6e73dd4b9549747258cf7262af83901620d1dff) | `4a57fd295b4e90abea870b58d6e73dd4b9549747258cf7262af83901620d1dff` |
| 6c. `change_milestone_status` C | [7d5610110d…](https://stellar.expert/explorer/testnet/tx/7d5610110dc82ce7ea557c9682190fe651f0780f1f86c59b63526e12f1b66e5d) | `7d5610110dc82ce7ea557c9682190fe651f0780f1f86c59b63526e12f1b66e5d` |
| 6d. `approve_milestone` B, agent key under the scoped rule | [aa8c9d38d8…](https://stellar.expert/explorer/testnet/tx/aa8c9d38d888263a57808755915e568d6d8423b7192b10c39fdc879333d24263) | `aa8c9d38d888263a57808755915e568d6d8423b7192b10c39fdc879333d24263` |
| 6e. `release_funds` B, owner key (rule 0) | [cc2f49f869…](https://stellar.expert/explorer/testnet/tx/cc2f49f869b87ad15883dc4bfa718694f8405cc0f28371cb80cf7b04faf58ff5) | `cc2f49f869b87ad15883dc4bfa718694f8405cc0f28371cb80cf7b04faf58ff5` |

## USDC balances (SAC `balance`)

| When | C1 | C2 (receiver) | escrow | platform | Trustless Work fee address |
|---|---|---|---|---|---|
| A before fund | 50 | 0 | 0 | 0 | 0 |
| A after fund | 40 | 0 | 10 | 0 | 0 |
| A after release | 40 | 9.87 | 0 | 0.1 | 0.03 |
| after B release | 20 | 19.74 | 0 | 0.2 | 0.06 |

On release, escrow A split 10 USDC into 9.87 to receiver C2, 0.10 platform fee, and 0.03 Trustless Work fee.

## Scoped agent key

Rule 1 on C1 is `CallContract(escrow B)`. Its only signer is the agent's Ed25519 key, and its policy is the fn-allowlist set to `[approve_milestone]`. It was added with `C1.add_context_rule`, authorized by the owner key under rule 0 ([60578b13cc…](https://stellar.expert/explorer/testnet/tx/60578b13cc4e563cd1615c8b7d5a52856e2190f36bb5f05400d49d6b9d99e2ca)).

The agent key approved escrow B's milestone ([aa8c9d38d8…](https://stellar.expert/explorer/testnet/tx/aa8c9d38d888263a57808755915e568d6d8423b7192b10c39fdc879333d24263)).

Every negative attempt below was signed by the agent key and simulated in enforce mode: signed auth entries were attached, so the host ran C1's `__check_auth`. Each one was rejected. Callers see `Error(Auth, InvalidAction)`. The contract error code is in the diagnostic events.

| Attempt | Top-level error | Inner contract error |
|---|---|---|
| 6n1. agent key, rule 1: USDC transfer C1 to the relayer G | `Auth#InvalidAction` | C1 #3002 |
| 6n2. agent key, rule 0 (`Default`): USDC transfer C1 to G | `Auth#InvalidAction` | C1 #3002 |
| 6n4. agent key, rule 1: `dispute_escrow` on escrow B (other function, same escrow) | `Auth#InvalidAction` | fn-policy #4101, C1 #4101 |
| 6n5. agent key, rule 1: `approve_milestone` on escrow C (other escrow) | `Auth#InvalidAction` | C1 #3002 |
| 6n6. agent key, rule 1: `C1.add_context_rule` | `Auth#InvalidAction` | C1 #3002 |
| 6n3. agent key, rule 1: `release_funds` on escrow B after approval (other function, same escrow) | `Auth#InvalidAction` | fn-policy #4101, C1 #4101 |

- **3002** means the context rule does not match the context. In OpenZeppelin 0.7.3 this is `SmartAccountError::UnvalidatedContext`: the rule does not cover that contract, or, for rule 0, the rule's own signer did not sign.
- **4101** means the function policy rejected the call. In `sa/fn-policy` this is `FnPolicyError::FunctionNotAllowed`.

6n3 ran after escrow B's milestone was approved. The rejection is from C1's function policy.

## How to run

Requirements: Rust 1.84 or newer with the `wasm32v1-none` target (checked here with rustc 1.100.1), stellar-cli 25.2.0 or newer (checked here with 30.1.0), Node.js 22, and a network path to GitHub, crates.io, and the npm registry. The full testnet flow also needs friendbot and testnet RPC, and it spends testnet XLM.

`stellar-accounts` 0.7.3 turns on soroban-sdk's `experimental_spec_shaking_v2` feature. That SDK's build script exits unless it is built with `stellar contract build` (the CLI sets `SOROBAN_SDK_BUILD_SYSTEM_SUPPORTS_SPEC_SHAKING_V2` and then filters unused spec entries). A plain `cargo build --target wasm32v1-none --release` stops at that check.

```bash
./scripts/setup-tw-contracts.sh
# equivalent, without the script:
#   git clone https://github.com/Trustless-Work/trustlesswork-smart-contract-stellar.git tw-contracts
#   git -C tw-contracts checkout --detach ec4182547a0258d4f81694fa596ab90c11a06bd0
#   stellar contract build --manifest-path tw-contracts/Cargo.toml --package escrow --locked

stellar contract build --manifest-path sa/Cargo.toml --locked

npm install    # @stellar/stellar-sdk 17.5.0
FRESH=1 node run.mjs
```

`scripts/setup-tw-contracts.sh` does the clone, the detached checkout of `ec4182547a0258d4f81694fa596ab90c11a06bd0`, and the escrow build. It refuses to build a checkout that is already present at a different commit.

`run.mjs` reads `sa/target/wasm32v1-none/release/*.wasm` and `tw-contracts/target/wasm32v1-none/release/escrow.wasm`.

Without `FRESH=1`, the script resumes from `state/state.json`. Results are appended to `state/results.json`. `state/state.json` holds the testnet secret keys for that run. They are generated at runtime, gitignored, and should not be reused or committed.

## `signAuthEntry` (SEP-43)

For each authorization entry addressed to C1, `signSmartAccountEntry` in `lib.mjs` does what a wallet `signAuthEntry` has to do for this account:

1. Take the host signature payload.
2. Pick a context rule id for every context in the entry. `fund_escrow` needs two ids. `approve_milestone` and `release_funds` need one.
3. Compute the 0.7.3 digest, `sha256(payload ‖ XDR(ScVal::Vec<u32>(context_rule_ids)))`, and sign it.
4. Return the structured `AuthPayload`, `{ context_rule_ids, signers: Map<Signer, sig> }`, as the entry signature.

A SEP-43-style `signAuthEntry` needs the wallet to choose a context rule per call and return that structured signature. A bare 64-byte signature does not satisfy `__check_auth` on this account. The fee-paying source stays a G account (the relayer, or the dApp).

OpenZeppelin 0.8.0 hashes a different preimage (an `AuthDigestPreimage` map that includes the account). A signer built for 0.8.0 does not verify against these 0.7.3 accounts.

## Notes

**A `CallContract` rule is not a function allowlist.** In 0.7.3, `CallContract(escrow B)` covers every function on that contract. Limiting the agent key to `approve_milestone` takes a policy. `sa/fn-policy` is that policy.

**When a rule has a policy, 0.7.3 skips its all-signers check.** OpenZeppelin leaves "every signer on the rule must sign" to the policy. `sa/fn-policy` checks that the authenticated signer list is non-empty and the same length as the rule's signer list (`FnPolicyError::MissingSigners`, 4103). A policy that does not enforce signers itself does not get that check from the account.

**Funding does not fit the escrow-only rule.** `fund_escrow` creates a second context on the USDC SAC. A `CallContract(escrow)` rule does not cover it, so the agent key cannot fund. Funding in this run uses the default rule.

**Tooling.** `@stellar/stellar-sdk` 17 exposes XDR fields directly (`entry.credentials`, not `entry.credentials()`). The salt passed to `createCustomContract` has to be the same value at simulation and at submit, or the result is `Error(Auth, InvalidAction)`. Contract-account failures surface as `Error(Auth, InvalidAction)` unless the diagnostic events are read.

## Files

- `run.mjs` runs steps 0–6.
- `lib.mjs` is RPC, submission, and 0.7.3 auth-entry signing.
- `sa/account`, `sa/verifier`, `sa/fn-policy` are the smart account, the Ed25519 verifier, and the function policy. They depend on `stellar-accounts` =0.7.3 from crates.io (`sa/Cargo.lock`).
- `scripts/setup-tw-contracts.sh` clones and builds the Trustless Work contracts at `ec41825`.
- `state/` is created at runtime and gitignored.
