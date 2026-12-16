# Trustless Work escrow driven by a smart account (C…): Stellar testnet proof

Recorded on Stellar testnet on 16 Dec 2026. Testnet only.

A Soroban smart account (a `C…` contract address) built on OpenZeppelin `stellar-accounts` **0.7.3** is the funder, approver, release signer and receiver of Trustless Work **single-release** and **multi-release v1** escrows. Part 2 adds a milestone-scoped agent key, a 2-of-2 multisig approver, and negative tests that fail on-chain. The account calls Trustless Work's contract directly. Their hosted API, which rejects `C` addresses, is not used.

The account library and version are the ones Latch uses. Latch's deployed contracts, policies, and relayer are not.

## What this proves

On testnet, Trustless Work's escrow contracts, built from their source at the commits below, accepted `C…` smart-account addresses in every role this run exercised. Both contract families were used: **single-release** and **multi-release v1**.

- **Single-release (part 1).** C1 is the funder, approver and release signer. C1 funded the escrow (`fund_escrow`, including the nested USDC transfer), approved the milestone and released the funds. Each action was authorized only by C1's `__check_auth`, using a Soroban authorization entry signed with a test Ed25519 key.
- **Multi-release v1 (part 2).** Escrow M1 has two milestones of 5 USDC each. C1 is the approver and release signer, and C2 receives each milestone. The run covers fund, mark (both milestones), `approve_milestone` and `release_milestone_funds` for **both** milestones, all on-chain.
- **C2 is the receiver.** C2 received Circle testnet USDC. A contract address holds a SAC balance directly, so C2 has no classic trustline.
- **Escrow-scoped agent key (single-release).** A second key on C1 can call only `approve_milestone` on escrow B.
- **Escrow- and milestone-scoped agent key (multi-release).** A key on C1 can call only `approve_milestone`, only on M1, and only for **milestone index 1**. It approved milestone 1. It was rejected on-chain for milestone 0, a token transfer, adding a context rule, and `release_milestone_funds`.
- **2-of-2 multisig approver.** C3 is a smart account whose rule has two signers and OpenZeppelin's `simple_threshold` policy set to 2. As approver of escrow M2, C3 was **rejected on-chain with one signature** and **succeeded with two**.
- **Negative tests are now real on-chain failures.** Five unauthorized calls were submitted without letting a failed simulation stop them. Each was included in a ledger with status `FAILED` (`invoke_host_function: trapped`) and has a transaction hash. The policy or account error code appears in that transaction's diagnostic events. The part 1 negatives are still simulations, as before.
- **No contract function exercised in this run rejected a C address.** On these paths, role checks are an `Address` comparison followed by `require_auth()`.

## What this does not prove

- **No real passkey or extension signing.** Every signer is an Ed25519 test key behind OpenZeppelin's external verifier, standing in for a WebAuthn verifier. No browser extension, wallet UI or SEP-43 `signAuthEntry` implementation is involved.
- **The Trustless Work API and Backoffice.** Neither was called. As far as their docs and published findings show, the hosted API rejects `C` addresses, so this proof calls the contracts directly. The escrows were created by **our own instances** of their factory functions, not by the Backoffice. See "API / Backoffice" below.
- **Trustless Work's own deployed factory.** The testnet factory IDs recorded in their repo (`CAIPWHTQ…` for multi-release v1, `CBMEZ3FE…` for the others) return "Contract not found" on testnet RPC today. Every contract here was deployed by this script from their source.
- **Multi-release v2** (`multi-release-main-v2`, with arrays of approvers and release signers) was not run. Multi-release v1 worked, so we did not fall back to v2.
- **Disputes.** `dispute_milestone`, `resolve_milestone_dispute`, `resolve_dispute` and `withdraw_remaining_funds` were not run with a C in the dispute-resolver role.
- **Viewer rendering in a browser.** The Viewer link format and data path were checked against the Viewer's source code and testnet RPC (see "Viewer"), but no browser loaded the pages.
- **Latch's production contracts and relayer.** This run deploys the contracts in `sa/` and uses a testnet G account as the transaction source and fee payer. It does not use Latch's deployed wasm, policies or relayer.
- **Timelocks.** OpenZeppelin `stellar-accounts` 0.7.3 has no timelock policy, and none was built (see "Multisig and timelock").
- **Part 1 negatives** (6n1–6n6) are simulations. Only the part 2 negatives (8n1–8n5) are on-chain failures.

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

## Part 2: multi-release, milestone-scoped key, multisig, on-chain negatives (`run2.mjs`)

Run on 16 Dec 2026 (WAT) against the same C1, C2, verifier and relayer as part 1.

### Setup

| Item | Value |
|---|---|
| Multi-release source | [trustlesswork-smart-contract-stellar](https://github.com/Trustless-Work/trustlesswork-smart-contract-stellar) branch `multi-release-develop` @ [`2e30adc7fd29045c0c73631c13dedabb106685e5`](https://github.com/Trustless-Work/trustlesswork-smart-contract-stellar/commit/2e30adc7fd29045c0c73631c13dedabb106685e5) (18 Nov 2026). Cloned into `tw-multi/` by `scripts/setup-tw-multi.sh`. Not committed. |
| Multi-release functions used | `tw_new_multi_release_escrow` (factory), `initialize_escrow`, `fund_escrow`, `change_milestone_status(Vec<MilestoneUpdate>, service_provider)`, `approve_milestone(milestone_index, approver)`, `release_milestone_funds(release_signer, trustless_work_address, milestone_index)` |
| Milestone policy | `sa/milestone-policy`: allows listed function names and, if `milestones` is non-empty, requires argument 0 to be a listed `u32` milestone index. It re-checks that every rule signer signed. |
| Threshold policy | `sa/threshold-policy`: a thin contract wrapper around OpenZeppelin 0.7.3 `policies::simple_threshold`, using the library code unchanged. |

### Contract IDs (part 2)

| Contract | ID |
|---|---|
| Multi-release factory instance | [`CAMV7ZQWB5SFGV2UVAB7I2KDBIYBC2YHKSA3R7RMW7NAR3TNKXQEVNCZ`](https://stellar.expert/explorer/testnet/contract/CAMV7ZQWB5SFGV2UVAB7I2KDBIYBC2YHKSA3R7RMW7NAR3TNKXQEVNCZ) |
| Escrow M1 (2 milestones, approver C1, release signer C1) | [`CAGY4JDPZ4TDS5MMAFNH4TXPP5FNGAN2LII3O7J3J4RZ4UUIGHYJGX2N`](https://stellar.expert/explorer/testnet/contract/CAGY4JDPZ4TDS5MMAFNH4TXPP5FNGAN2LII3O7J3J4RZ4UUIGHYJGX2N) |
| Escrow M2 (1 milestone, approver C3 multisig, release signer C1) | [`CD6ES6VPRKHQL2LY4LADN6CZN5AQDXGCJZFLIKU5LIGP5DKSCO6CDVGH`](https://stellar.expert/explorer/testnet/contract/CD6ES6VPRKHQL2LY4LADN6CZN5AQDXGCJZFLIKU5LIGP5DKSCO6CDVGH) |
| C3: 2-of-2 multisig smart account | [`CB7IQPHFEOM2WDFCKYWLU3XOEPNKSCGBYWYVYLCIVTCMBFXLQME6MNU7`](https://stellar.expert/explorer/testnet/contract/CB7IQPHFEOM2WDFCKYWLU3XOEPNKSCGBYWYVYLCIVTCMBFXLQME6MNU7) |
| Milestone policy | [`CBHIEWFECW32OTGPWAE6OQGP25BEB2CTG6GQX2RHYOMMS4OJUBDGQOEL`](https://stellar.expert/explorer/testnet/contract/CBHIEWFECW32OTGPWAE6OQGP25BEB2CTG6GQX2RHYOMMS4OJUBDGQOEL) |
| Threshold policy (OZ simple_threshold) | [`CBVPYOKGXQIOXOL2DWZ3LRXD52XXA2E6YYPKNLYJZC4UNGDNLYHH6EXT`](https://stellar.expert/explorer/testnet/contract/CBVPYOKGXQIOXOL2DWZ3LRXD52XXA2E6YYPKNLYJZC4UNGDNLYHH6EXT) |

Wasm hashes: multi-release escrow `d1e2447ded9d236bb06c3c04e4be0603abe703ceb49bfdfa8452916ed060b607`, milestone policy `80244f3a188fadab7319ac6c3a0e8ae30f7f98dc3312f29ffcb0881658f9dee6`, threshold policy `83067e38bf365f1254bca2e75e8b046efb3cd6470f6bd176adb948d1e7aa17f0`. C3 uses the same account wasm as C1 and C2.

Agent rule on C1: rule **2**, `CallContract(M1)`, signer = agentM Ed25519 key, policy = milestone policy with `{ fns: [approve_milestone], milestones: [1] }`. (Rule 1 is the part 1 escrow-B rule.)

C3 rule 0: `Default`, signers = [msA, msB], policy = threshold policy with `{ threshold: 2 }`.

### Transactions (part 2)

| Step | stellar.expert | Hash |
|---|---|---|
| 7.0 USDC SAC transfer relayer -> C1 (top-up) | [5b69e4e213…](https://stellar.expert/explorer/testnet/tx/5b69e4e2134251a1ffc6857c774bed3690bbeaaa2f483cfc6b37e05d476c6586) | `5b69e4e2134251a1ffc6857c774bed3690bbeaaa2f483cfc6b37e05d476c6586` |
| 7.1 upload Trustless Work MULTI-release v1 escrow wasm (multi-release-develop @ 2e30adc) | [81d4ead6f2…](https://stellar.expert/explorer/testnet/tx/81d4ead6f27c6ea0384ce2e927a5f32f2107393044e685eb06626a15f6207fa2) | `81d4ead6f27c6ea0384ce2e927a5f32f2107393044e685eb06626a15f6207fa2` |
| 7.1 upload fn+milestone policy wasm | [b2c54be734…](https://stellar.expert/explorer/testnet/tx/b2c54be73443a3d60a8b4a1635f026007b0a46376f8f4f1211ca9165ae136b35) | `b2c54be73443a3d60a8b4a1635f026007b0a46376f8f4f1211ca9165ae136b35` |
| 7.1 upload OZ simple_threshold policy wrapper wasm | [34e4ff8275…](https://stellar.expert/explorer/testnet/tx/34e4ff8275b2addfae48c94138d47c704276d9bad7e5ddad4c6ac1d3028fbefd) | `34e4ff8275b2addfae48c94138d47c704276d9bad7e5ddad4c6ac1d3028fbefd` |
| 7.1 deploy fn+milestone policy | [61370de042…](https://stellar.expert/explorer/testnet/tx/61370de04271791e4bb3c65d52793489c1f7f55ddf939e69cee1dca434563452) | `61370de04271791e4bb3c65d52793489c1f7f55ddf939e69cee1dca434563452` |
| 7.1 deploy threshold policy (OZ simple_threshold) | [99bdf09656…](https://stellar.expert/explorer/testnet/tx/99bdf0965665cc4e5e23bac44db5559cad67bc7ffee0a3d25f16b7b2e6eac17d) | `99bdf0965665cc4e5e23bac44db5559cad67bc7ffee0a3d25f16b7b2e6eac17d` |
| 7.1 deploy TW multi-release factory instance | [fe5390f749…](https://stellar.expert/explorer/testnet/tx/fe5390f74953346b8496580efec2a042d55a1b7909a63b37af7266865166b565) | `fe5390f74953346b8496580efec2a042d55a1b7909a63b37af7266865166b565` |
| 7.2 deploy smart account C3 (2-of-2 multisig approver: Default rule, 2 signers, threshold policy = 2) | [2190186cb5…](https://stellar.expert/explorer/testnet/tx/2190186cb5675ab88d62096ce98f885a7a416112aa8004c3be0e3dea292f935e) | `2190186cb5675ab88d62096ce98f885a7a416112aa8004c3be0e3dea292f935e` |
| 7.3 deploy+initialize multi-release escrow M1 via factory (approver=C1, release_signer=C1, 2 milestones x 5 USDC -> C2) | [a21e589c85…](https://stellar.expert/explorer/testnet/tx/a21e589c8529013510af47bdcf2835665edc24ad6a33c3e05a47ad603ab5ed33) | `a21e589c8529013510af47bdcf2835665edc24ad6a33c3e05a47ad603ab5ed33` |
| 7.3 deploy+initialize multi-release escrow M2 via factory (approver=C3 2-of-2 multisig, release_signer=C1, 1 milestone x 5 USDC -> C2) | [e633565b8f…](https://stellar.expert/explorer/testnet/tx/e633565b8f6c2e2b8c5401ef01783734606fc27efc7f0a06c46c06644406bc10) | `e633565b8f6c2e2b8c5401ef01783734606fc27efc7f0a06c46c06644406bc10` |
| 7.4 C1.add_context_rule CallContract(M1) + agentM key + policy {fns:[approve_milestone], milestones:[1]} | [554bd2af32…](https://stellar.expert/explorer/testnet/tx/554bd2af32da1446a0f1017fa9325909e33885d742e7355e2632ed04674eae3e) | `554bd2af32da1446a0f1017fa9325909e33885d742e7355e2632ed04674eae3e` |
| 7.5 fund_escrow M1 10 USDC (C1 owner key) | [6812f0dd54…](https://stellar.expert/explorer/testnet/tx/6812f0dd548ecab0015c0b7e6b4f531cade8776b96313a0c68570c6337800958) | `6812f0dd548ecab0015c0b7e6b4f531cade8776b96313a0c68570c6337800958` |
| 7.5 fund_escrow M2 5 USDC (C1 owner key) | [ad91a5ca4d…](https://stellar.expert/explorer/testnet/tx/ad91a5ca4d7e4850e06a3f84026ae7fcb3ad2a9d747de03e72afb83665b1df94) | `ad91a5ca4d7e4850e06a3f84026ae7fcb3ad2a9d747de03e72afb83665b1df94` |
| 7.6 change_milestone_status M1 milestones 0+1 (service provider G) | [b5d1ce2f72…](https://stellar.expert/explorer/testnet/tx/b5d1ce2f721a55ecc89cd0dd7ca3d444d2d93e1ad1695bc743ab052e4caa9a2b) | `b5d1ce2f721a55ecc89cd0dd7ca3d444d2d93e1ad1695bc743ab052e4caa9a2b` |
| 7.6 change_milestone_status M2 milestone 0 (service provider G) | [6733e8f38e…](https://stellar.expert/explorer/testnet/tx/6733e8f38e2c45bf9f21fca39b8330492ac15266b7f2f9b0c9404a8e152a3c71) | `6733e8f38e2c45bf9f21fca39b8330492ac15266b7f2f9b0c9404a8e152a3c71` |
| 7.7 approve_milestone(0) M2: C3 with 2 of 2 signers (threshold policy) | [7eef580256…](https://stellar.expert/explorer/testnet/tx/7eef58025638899cceb58b33652b92d17ec8917a962aeeeb77fe46c6a32f8e7d) | `7eef58025638899cceb58b33652b92d17ec8917a962aeeeb77fe46c6a32f8e7d` |
| 7.7 approve_milestone(0) M1: C1 owner key (rule 0) | [b208f3c6c6…](https://stellar.expert/explorer/testnet/tx/b208f3c6c684be7523def97888f5904ff06d3ce37c68e1c0865369e7ec40eb98) | `b208f3c6c684be7523def97888f5904ff06d3ce37c68e1c0865369e7ec40eb98` |
| 7.7 approve_milestone(1) M1: agentM key under scoped rule 2 | [7a82c1629c…](https://stellar.expert/explorer/testnet/tx/7a82c1629c0841f9ad7c3f273ea01df2120d7f46a51194a17ba6e3a5b2c12305) | `7a82c1629c0841f9ad7c3f273ea01df2120d7f46a51194a17ba6e3a5b2c12305` |
| 7.8 release_milestone_funds(0) M1: release_signer C1 | [7f940d930a…](https://stellar.expert/explorer/testnet/tx/7f940d930af12caa62fdc292fe28b3f7de882c1c03334e85f6ac4d0b0507e67e) | `7f940d930af12caa62fdc292fe28b3f7de882c1c03334e85f6ac4d0b0507e67e` |
| 7.8 release_milestone_funds(1) M1: release_signer C1 | [05b2caca2a…](https://stellar.expert/explorer/testnet/tx/05b2caca2af5fc5b1d2ae66499abfb6cb552fa3845ca240e1e47c41393f30572) | `05b2caca2af5fc5b1d2ae66499abfb6cb552fa3845ca240e1e47c41393f30572` |
| 7.8 release_milestone_funds(0) M2: release_signer C1 | [9796891e9f…](https://stellar.expert/explorer/testnet/tx/9796891e9f57c4c22c5fa89973db9aaebc5fe52d0dc947591a995198cae55856) | `9796891e9f57c4c22c5fa89973db9aaebc5fe52d0dc947591a995198cae55856` |

### USDC balances (part 2)

| When | C1 | C2 (receiver) | M1 | M2 | platform | TW fee address |
|---|---|---|---|---|---|---|
| before fund | 50 | 19.74 | 0 | 0 | 0.2 | 0.06 |
| after fund | 35 | 19.74 | 10 | 5 | 0.2 | 0.06 |
| after release_milestone_funds(0) M1 | 35 | 24.675 | 5 | 5 | 0.25 | 0.075 |
| after release_milestone_funds(1) M1 | 35 | 29.61 | 0 | 5 | 0.3 | 0.09 |
| after release_milestone_funds(0) M2 | 35 | 34.545 | 0 | 0 | 0.35 | 0.105 |

Each 5 USDC milestone split into 4.935 to C2, 0.05 platform fee and 0.015 Trustless Work fee (100 bps platform, 30 bps protocol).

### On-chain negative tests

These transactions were **submitted to the network and included in a ledger with status `FAILED`**. The target call was never simulated in enforce mode before submit. The footprint is the union of the target's recording-mode footprint (including its auth nonces) and the footprints of authorized "donor" calls that read the same account and policy storage (`forceSubmit` in `lib.mjs`). Every one failed for the intended reason: the contract error in the column below appears in the failed transaction's diagnostic events.

| Attempt | On-chain result | Tx | Contract error in diagnostic events | Same error in enforce-mode simulation |
|---|---|---|---|---|
| 8n1 agentM key: approve_milestone(0) on M1 (rule allows milestone 1 only) | FAILED (ledger 6287183) | [15c9dbb95d…](https://stellar.expert/explorer/testnet/tx/15c9dbb95d29d66b9b18e9fb98da0a1d6c1a3f724bb4af27c2dcc76d7b95d73d) | 4204 | 4204, 4204 |
| 8n2 agentM key: USDC transfer C1 -> relayer G | FAILED (ledger 6287184) | [0d8c57856d…](https://stellar.expert/explorer/testnet/tx/0d8c57856daa0067bff37a4e1c8b1ca2f6c9df87596d54c50c51b6e4be2a3914) | 3002 | 3002 |
| 8n3 agentM key: C1.add_context_rule (privilege escalation) | FAILED (ledger 6287185) | [8f1e9195e7…](https://stellar.expert/explorer/testnet/tx/8f1e9195e79e32420fc22d7907f3a389c9e49fd19a9c1f964a23cbdc3f975d39) | 3002 | 3002 |
| 8n4 multisig C3: approve_milestone(0) on M2 with 1 of 2 signers | FAILED (ledger 6287186) | [fcfb658dce…](https://stellar.expert/explorer/testnet/tx/fcfb658dced40e93b9a4b7d5cb648c31a0d5d03f0b793947f4f0e99b1d21e556) | 3202 | 3202, 3202 |
| 8n5 agentM key: release_milestone_funds(1) on M1 after approval (function not allowed) | FAILED (ledger 6287190) | [85e72999f5…](https://stellar.expert/explorer/testnet/tx/85e72999f589e9334930bef3ec62dec45f70a8dcc9cad69bc4835765b5627f5b) | 4201 | 4201, 4201 |

- **4204** = `MilestonePolicyError::MilestoneNotAllowed`
- **4201** = `MilestonePolicyError::FunctionNotAllowed`
- **3002** = OpenZeppelin `SmartAccountError::UnvalidatedContext` (no rule on C1 covers that context for this signer)
- **3202** = OpenZeppelin `SimpleThresholdError::NotAllowed` (fewer authenticated signers than the threshold)

8n5 ran **after** M1's milestone 1 was approved, so Trustless Work's own checks would have allowed the release. Only C1's policy stopped it.

### Multisig and timelock

- **Multisig.** OpenZeppelin `stellar-accounts` 0.7.3 ships `policies::simple_threshold`, `policies::weighted_threshold` and `policies::spending_limit`. `sa/threshold-policy` exposes `simple_threshold` as a contract without changing its logic. With threshold 2 on a 2-signer rule, one signature failed on-chain (8n4, error 3202) and two succeeded (approve_milestone on M2).
- **Timelock.** 0.7.3 has **no timelock policy**. The closest built-in is a context rule's `valid_until` ledger, which is an *expiry*, not a delay. A "not before ledger N" or "approval takes effect after a delay" rule would need a custom policy (not built here). A real delay also needs a two-step flow (propose, then execute), because a policy only sees one authorization at a time.
- **Milestone binding.** Cheap and done, but positional. The policy reads argument 0 as the milestone index, which matches multi-release v1 `approve_milestone(milestone_index, approver)`. Multi-release v2 uses `approve_milestones(Vec<u32>, …)`, which would need a small change to check every index in the vector.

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

# part 2 (multi-release, milestone-scoped key, multisig, on-chain negatives); reuses part 1 state
./scripts/setup-tw-multi.sh
stellar contract build --manifest-path sa/Cargo.toml --locked
node run2.mjs
```

`scripts/setup-tw-contracts.sh` does the clone, the detached checkout of `ec4182547a0258d4f81694fa596ab90c11a06bd0`, and the escrow build. It refuses to build a checkout that is already present at a different commit.

`run.mjs` reads `sa/target/wasm32v1-none/release/*.wasm` and `tw-contracts/target/wasm32v1-none/release/escrow.wasm`. `run2.mjs` also reads `tw-multi/target/wasm32v1-none/release/escrow.wasm` and the two new policy wasms.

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

- `run.mjs` runs part 1 (steps 0–6, single-release).
- `run2.mjs` runs part 2 (multi-release v1, milestone-scoped agent key, 2-of-2 multisig, on-chain negatives).
- `lib.mjs` has RPC, submission, 0.7.3 auth-entry signing (single and multi-signer), and `forceSubmit` for on-chain negatives.
- `sa/account`, `sa/verifier`, `sa/fn-policy` are the smart account, the Ed25519 verifier and the function policy.
- `sa/milestone-policy` is the function + milestone-index policy. `sa/threshold-policy` wraps OpenZeppelin `simple_threshold`.
- `scripts/setup-tw-contracts.sh` clones and builds the single-release contracts at `ec41825`. `scripts/setup-tw-multi.sh` clones and builds multi-release v1 at `2e30adc`.
- `state/` is created at runtime and gitignored. It holds testnet keys and results.

## Viewer

The [Escrow Viewer](https://viewer.trustlesswork.com/) source is [Trustless-Work/trustlesswork-viewer](https://github.com/Trustless-Work/trustlesswork-viewer). Its route is `src/app/[network]/[version]/[id]/page.tsx`, and `escrowPath()` in `src/lib/resolve-escrow.ts` builds:

```
https://viewer.trustlesswork.com/<testnet|mainnet>/<v1|v2>/<escrow contract id>
```

The Viewer does **not** use a Trustless Work indexer or factory allowlist. It reads the escrow straight from Soroban RPC (`getLedgerEntries`): first the contract instance storage, then the persistent `DataKey::Escrow` entry. It accepts any `C…` contract whose stored map has a role with an address plus milestones, a title or an amount. It labels v1 or v2 from the role shape (singular `approver` means v1). So escrows created by our own factory instances qualify, and so do C addresses in roles.

We checked this the way the Viewer does: a `getLedgerEntries` call for the persistent `Escrow` key on each escrow returned roles and milestones, and each Viewer URL returned HTTP 200. The page renders client-side, so **no browser has confirmed the rendered page.**

| Escrow | Viewer | stellar.expert |
|---|---|---|
| A (single-release) | [viewer](https://viewer.trustlesswork.com/testnet/v1/CB3T73W7WA56QVSYX25XEX2A4CYUHMNEESFOMIYXKG4IYZM7LDT35LAI) | [contract](https://stellar.expert/explorer/testnet/contract/CB3T73W7WA56QVSYX25XEX2A4CYUHMNEESFOMIYXKG4IYZM7LDT35LAI) |
| B (single-release, scoped key) | [viewer](https://viewer.trustlesswork.com/testnet/v1/CDBJOUWOTDRIKEXUPYM2NYA67ZYPHNAT5DN7LO6UGWRE7IRCTAOGVRCD) | [contract](https://stellar.expert/explorer/testnet/contract/CDBJOUWOTDRIKEXUPYM2NYA67ZYPHNAT5DN7LO6UGWRE7IRCTAOGVRCD) |
| C (single-release, other escrow) | [viewer](https://viewer.trustlesswork.com/testnet/v1/CDIPDE7KCIVLSRMUTQUVPIG5BQFCH77LJILQGQGZPNHENDHHW7SHY36C) | [contract](https://stellar.expert/explorer/testnet/contract/CDIPDE7KCIVLSRMUTQUVPIG5BQFCH77LJILQGQGZPNHENDHHW7SHY36C) |
| M1 (multi-release, scoped key) | [viewer](https://viewer.trustlesswork.com/testnet/v1/CAGY4JDPZ4TDS5MMAFNH4TXPP5FNGAN2LII3O7J3J4RZ4UUIGHYJGX2N) | [contract](https://stellar.expert/explorer/testnet/contract/CAGY4JDPZ4TDS5MMAFNH4TXPP5FNGAN2LII3O7J3J4RZ4UUIGHYJGX2N) |
| M2 (multi-release, multisig approver) | [viewer](https://viewer.trustlesswork.com/testnet/v1/CD6ES6VPRKHQL2LY4LADN6CZN5AQDXGCJZFLIKU5LIGP5DKSCO6CDVGH) | [contract](https://stellar.expert/explorer/testnet/contract/CD6ES6VPRKHQL2LY4LADN6CZN5AQDXGCJZFLIKU5LIGP5DKSCO6CDVGH) |

**TTL caveat.** On 16 Dec 2026 the escrow data entries were live until about ledger 6,407,000–6,408,000, roughly 7 days after the run, so around 23 Dec 2026. After that the entries are archived and the Viewer will not find them, unless someone calls `extend_contract_ttl` or restores them. The transaction hashes on stellar.expert stay valid.

## API / Backoffice

Spike #180 asks to create the escrow in the Backoffice and run an action "through the **API** or **Backoffice**". We did neither, and did not call the API. This is why:

- Trustless Work's docs: *"The API never signs anything. Every endpoint that changes on-chain state returns an unsigned transaction. Your wallet signs it. You submit it."* ([v2 API introduction](https://docs.trustlesswork.com/trustless-work/v2-en/api-rest/introduction.md)). The v1 docs say *"Most write endpoints return unsigned XDR. You must sign client-side with the correct role wallet."*
- Every role example in the API schema is a `G…` address. The participant filter is documented as *"Wallet (`G…`) that is an on-chain participant"*, and the wallet link, login and recovery endpoints all take a *"Stellar address (G...)"* ([v2 OpenAPI](https://beta.api.trustlesswork.com/docs/all)).
- Trustless Work's own Crossmint integration spike reported that passing a `C…` address to the API returns **HTTP 400 "invalid version byte. expected 48, got 16"** ([findings](https://github.com/Shadow-MMN/clonable-backoffice/blob/c188dee30417201ae410a3ad0c44678ec2d18ce0/docs/CROSSMINT_FINDINGS.md)). Version byte 48 is a `G` (ed25519 account) strkey and 16 is a `C` (contract) strkey. The server's address parsing accepts only accounts.
- The Backoffice is built on the same API, and you log in with a wallet that signs a challenge. It inherits the same G-only assumption.

**Conclusion: today a `C` address can't be a role holder or signer through the Trustless Work API or Backoffice.** This is an API limitation. The contracts accept `C` addresses, and the spike's non-goals rule out API changes.

Accepting a C string isn't enough on its own. A `C` can never be a transaction source. The API's "sign the envelope with the role wallet" model has to become: **a G (relayer or platform) is the source and fee payer, and the C role holder signs a Soroban authorization entry** (SEP-43 `signAuthEntry`, or the contract-account draft in stellar-protocol PR #2081).

**Direct-call equivalent used here:**

| Spike / API step | API endpoint (v1) | What this proof does instead |
|---|---|---|
| Create multi-release escrow | `POST /deployer/multi-release` | `factory.tw_new_multi_release_escrow(signer=relayer G, wasm_hash, salt, "initialize_escrow", [escrow], [])` |
| Fund | `POST /escrow/multi-release/fund-escrow` | `escrow.fund_escrow(C1, expected_escrow, amount)`, signed as a C1 auth entry (2 contexts: escrow + USDC transfer) |
| Mark milestone | `POST /escrow/multi-release/change-milestone-status` | `escrow.change_milestone_status([{index, status, evidence}], service_provider G)` |
| Approve | `POST /escrow/multi-release/approve-milestone` | `escrow.approve_milestone(index, C1 or C3)`, signed as a smart-account auth entry |
| Release | `POST /escrow/multi-release/release-milestone-funds` | `escrow.release_milestone_funds(C1, trustless_work_address, index)` |
| Submit | `POST /helper/send-transaction` | `sendTransaction` to Soroban RPC, with the relayer G as source and fee payer |

## Proposal: `role.kind = smart`

A small, backwards-compatible extension to how Trustless Work describes a role. Today a role is a bare address string. The proposal allows an object form. Plain strings keep meaning `kind: "key"`.

```json
{
  "approver": {
    "address": "CBE5WUKZHNOEWEF7K2HOFSIFO5N554UHBR5SHQSB3MZXJZ2YXBTK5MZU",
    "kind": "smart",
    "account": { "standard": "oz-stellar-accounts", "version": "0.7.3" },
    "signing": "soroban-auth-entry",
    "policyHints": [
      { "rule": 2, "contract": "<escrow C…>", "functions": ["approve_milestone"], "milestones": [1], "signers": 1 },
      { "rule": 0, "type": "default", "threshold": 2, "signers": 2 }
    ]
  },
  "releaseSigner": "GA5Z…"
}
```

- `kind`: `"key"` (G, signs the envelope) or `"smart"` (C, signs an auth entry). The API validates G vs C strkeys based on this.
- `signing: "soroban-auth-entry"`: the build endpoints return `{ unsignedXdr, authEntries: [{ address, entryXdr }] }` with a G source (platform or relayer). The wallet returns signed entries, and the API (or the client) re-simulates and submits.
- `policyHints` are **informational only**. On-chain enforcement lives in the account. The hints let a Backoffice or Viewer show "this approver is a 2-of-2 multisig" or "agent key limited to milestone 1", and let a wallet choose the right `context_rule_id`.
- The Viewer and indexer can detect `kind` by checking whether the role address is a `C` with a contract instance, with no schema change on-chain.

## Interop with the AI Agent Signer (#151) and Server-Side Signer (#179)

- **#151 AI Agent Signer** gives an agent its own G keypair that signs API-built XDR. With smart accounts, the agent key is instead a **scoped signer on the role's C**: rule 2 above lets the agent approve only milestone 1 of M1. A leaked agent key can't move funds, approve other milestones or escrows, release, or add rules (8n1, 8n2, 8n3, 8n5). The agent logic doesn't change. The rule layer moves from off-chain code to an on-chain policy.
- **#179 Server-Side Signer** has a backend sign `change_milestone_status` for the service provider. Its bonus asks to evaluate an OpenZeppelin contract account that allowlists that one function. `sa/milestone-policy` (or `sa/fn-policy`) with `fns: [change_milestone_status]` on a `CallContract(escrow)` rule does exactly that. The server key lives on the service provider's C, scoped to one escrow, and can be revoked by removing the rule.
- **Combined:** one C per human or organization holds its owner key (a passkey in Latch) on rule 0. Server and agent keys sit on narrower rules, and a `simple_threshold` rule can require human co-signing for releases.
- **Blocker for both:** they assume the Trustless Work API builds the transaction. Until the API supports `C` roles and auth-entry signing (previous section), these signers have to call the contracts directly, as this repo does.

## Architecture diagram

```mermaid
flowchart LR
  subgraph Wallet["Smart account (C…), OZ stellar-accounts 0.7.3"]
    R0["rule 0 Default<br/>owner key (passkey in Latch)"]
    R2["rule 2 CallContract(M1)<br/>agent key + milestone policy"]
    MS["C3 rule 0<br/>2 signers + simple_threshold(2)"]
  end
  Relayer["Relayer G<br/>tx source + fee payer"]
  API["Trustless Work API / Backoffice<br/>(rejects C: 400 invalid version byte)"]
  Esc["Trustless Work escrow contract<br/>(single- or multi-release, built from source)"]
  Net["Stellar testnet<br/>Soroban RPC"]
  Viewer["Escrow Viewer<br/>reads Escrow storage via RPC"]

  R0 -- "signs auth entry" --> Relayer
  R2 -- "signs auth entry" --> Relayer
  MS -- "2 signatures" --> Relayer
  Relayer -- "invokeHostFunction + signed auth entries" --> Net
  Net -- "require_auth -> __check_auth" --> Wallet
  Net --> Esc
  API -. "spike's intended path (not usable for C today)" .-> Esc
  Viewer -- "getLedgerEntries" --> Net
```

## Spike #180 checklist

Spike: [Trustless-Work/trustlesswork-spikes#180](https://github.com/Trustless-Work/trustlesswork-spikes/issues/180).

| Spike item | Status | Evidence |
|---|---|---|
| Deploy an OZ smart account on testnet | Done | C1, C2, C3 (contract tables) |
| Policy: allow only `approve_milestone` | Done | fn-policy (escrow B, part 1) and milestone policy (M1, rule 2, part 2) |
| Multisig / owner threshold | Done | C3 + OZ `simple_threshold` = 2: 1 signer fails on-chain (8n4), 2 succeed (7.7 M2) |
| **Multi-release** escrow with the C contract ID in a role | Done (direct) | M1 approver + release signer = C1; M2 approver = C3 |
| Created **in the Backoffice** | Not possible today | Backoffice and API reject C. Escrows were created through our instance of TW's factory function (see "API / Backoffice") |
| Action through the **API or Backoffice** | Not possible today; direct-call equivalent shown | "API / Backoffice" table |
| Smart account authorizes per its policy | Done | All approvals and releases via `__check_auth`. Rule 2 limited to milestone 1 |
| Document results, challenges, recommendations | Done | This README |
| Output: tx hash of a successful action | Done | Transaction tables |
| Output: notes on whether the policy was respected | Done | Negative tables, error codes |
| Output: compatibility/integration gaps | Done | "API / Backoffice", "What this does not prove" |
| README: deploy and configure steps | Done | "How to run" |
| README: policy rules | Done | "Scoped agent key", part 2 setup |
| README: escrow config and test scenario | Done | Escrow terms, part 2 setup |
| README: tx results with **Viewer link** | Done, with caveat | "Viewer" table (format from source, RPC data checked, not rendered in a browser) |
| README: observations on integration behavior | Done | Notes |
| Optional diagram | Done | Mermaid diagram (shows the API path as unusable for C) |
| Acceptance: deployed on testnet | Done | |
| Acceptance: contract ID assigned as a valid escrow role | Done on-chain | Escrow storage shows C roles. Not via the API |
| Acceptance: at least one action executed and verified on-chain | Done | approve, release, fund, multi-release ×2 |
| Acceptance: no secrets committed | Done | `state/` is gitignored and keys are generated at runtime |
| Security: testnet only, demo keys | Done | |
| Security: least privilege documented (contracts and methods) | Done | Rules 1 and 2, policies |
| Security: unauthorized calls fail | Done | 6n1–6n6 (simulated) and 8n1–8n5 (**on-chain FAILED**) |
| Security: improvements over key-based signing | Done | "Security improvements" below |
| Bonus: multisig | Done | C3 |
| Bonus: timelocked approvals | Investigated, not built | 0.7.3 has no timelock policy. `valid_until` is expiry only |
| Bonus: `role.kind = smart` schema | Proposed | Section above |
| Bonus: Viewer / Indexer visibility | Viewer assessed | The Viewer reads RPC directly, so C roles and our escrows qualify. The indexer was not assessed (needs an API key) |
| Bonus: interop with Server-Side / AI Agent signers | Written up | Section above. Not implemented against their API |

### Security improvements over key-based signing

- **Least privilege per key:** a key can be limited to one contract, one function and one milestone index (rule 2). A G key can sign anything its holder chooses.
- **Revocable and rotatable without changing the escrow role:** remove or replace a rule or signer on the C. The escrow keeps pointing at the same C.
- **Multi-party control on a single role address:** the escrow sees one approver (C3), while the account requires 2 of 2.
- **Same failure surface:** an unauthorized call fails inside the account's `__check_auth` before the escrow changes any state, and the failed transaction is on the ledger with the error code.
