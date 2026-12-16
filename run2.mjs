// Part 2 runner (spike #180 gaps): multi-release v1 escrow, milestone-scoped agent key, 2-of-2 multisig approver,
// and negative tests submitted as real on-chain transactions. Stellar TESTNET only.
// From the repo root, after run.mjs: node run2.mjs   (resumes from state/state.json; reuses C1, C2, verifier and keys from run.mjs)
import fs from 'node:fs';
import crypto from 'node:crypto';
import { S, Keypair, Asset, Address, xdr, loadState, saveState, record, invoke, view, latestLedger,
  sym, u32, str, bool, bytes, addr, vec, voidv, map, i128, externalSigner, signSmartAccountEntry, signSmartAccountEntryMulti, forceSubmit, entryAddress, NET } from './lib.mjs';
const { Operation } = S;

const SA = new URL('./sa/target/wasm32v1-none/release/', import.meta.url).pathname;
const TWM = new URL('./tw-multi/target/wasm32v1-none/release/escrow.wasm', import.meta.url).pathname;
const s = loadState();
if (!s.C1 || !s.verifier) { console.error('run run.mjs first'); process.exit(1); }
const step = async (name, fn) => { if (s.done?.[name]) return; console.log('\n== ' + name); await fn(); s.done = { ...(s.done || {}), [name]: true }; saveState(s); };
const must = (r, what) => { if (!r.ok) { console.error('FAILED', what, JSON.stringify(r)); process.exit(1); } return r; };

for (const k of ['msA', 'msB', 'agentM']) if (!s.keys[k]) s.keys[k] = Keypair.random().secret();
saveState(s);
const K = Object.fromEntries(Object.entries(s.keys).map(([k, v]) => [k, Keypair.fromSecret(v)]));
const relayer = K.relayer;
const G = (k) => K[k].publicKey();
const VU = async () => (await latestLedger()) + 100;
const ownerAuth = (C, key) => async (e) => { const a = entryAddress(e); if (a !== C) throw new Error('unexpected auth entry for ' + a); return signSmartAccountEntry(e, { account: C, ruleId: 0, signerKey: key, verifier: s.verifier, validUntil: await VU() }); };
const c1Owner = ownerAuth(s.C1, K.owner1);
const agentMAuth = async (e) => signSmartAccountEntry(e, { account: s.C1, ruleId: s.v2.agentRuleId, signerKey: K.agentM, verifier: s.verifier, validUntil: await VU() });
const c3Auth = (keys) => async (e) => signSmartAccountEntryMulti(e, { account: s.v2.C3, ruleId: 0, signerKeys: keys, verifier: s.verifier, validUntil: await VU() });
const gAuth = (kp) => async (e) => S.authorizeEntry(e, kp, await VU(), NET);
const bal = async (who) => Number(S.scValToNative(await view(relayer, s.usdcSac, 'balance', [addr(who)]))) / 1e7;
async function balances(tag, extra = {}) {
  const who = { C1: s.C1, C2: s.C2, M1: s.v2.M1, M2: s.v2.M2, platform: G('platform'), twFee: G('twFee'), ...extra };
  const out = {}; for (const [k, a] of Object.entries(who)) if (a) out[k] = await bal(a);
  record({ label: 'v2 balances ' + tag, usdc: out }); return out;
}
s.v2 ??= {};

async function upload(file, label) {
  const wasm = fs.readFileSync(file);
  const h = crypto.createHash('sha256').update(wasm).digest('hex');
  const r = await invoke({ source: relayer, opFactory: (auth) => Operation.uploadContractWasm({ wasm, auth }), label });
  if (!r.ok && !JSON.stringify(r).match(/xist/)) must(r, label);
  return h;
}
async function deploy(wasmHash, constructorArgs, label) {
  const salt = crypto.randomBytes(32);
  const r = must(await invoke({ source: relayer, opFactory: (auth) => Operation.createCustomContract({ address: new Address(relayer.publicKey()), wasmHash: Buffer.from(wasmHash, 'hex'), constructorArgs, salt, auth }), label }), label);
  return r.rv;
}

await step('v2.0 top up C1 with 30 USDC', async () => {
  const rb = await bal(relayer.publicKey()); console.log('relayer USDC', rb, 'C1 USDC', await bal(s.C1));
  must(await invoke({ source: relayer, contract: s.usdcSac, fn: 'transfer', args: [addr(relayer.publicKey()), addr(s.C1), i128(30_0000000)], label: '7.0 USDC SAC transfer relayer -> C1 (top-up)' }), 'topup');
});

await step('v2.1 upload + deploy', async () => {
  s.v2.wasm = {
    escrowMulti: await upload(TWM, '7.1 upload Trustless Work MULTI-release v1 escrow wasm (multi-release-develop @ 2e30adc)'),
    milestonePolicy: await upload(SA + 'twp_milestone_policy.wasm', '7.1 upload fn+milestone policy wasm'),
    thresholdPolicy: await upload(SA + 'twp_threshold_policy.wasm', '7.1 upload OZ simple_threshold policy wrapper wasm'),
  }; saveState(s);
  s.v2.milestonePolicy = await deploy(s.v2.wasm.milestonePolicy, [], '7.1 deploy fn+milestone policy'); saveState(s);
  s.v2.thresholdPolicy = await deploy(s.v2.wasm.thresholdPolicy, [], '7.1 deploy threshold policy (OZ simple_threshold)'); saveState(s);
  s.v2.twMultiFactory = await deploy(s.v2.wasm.escrowMulti, [], '7.1 deploy TW multi-release factory instance'); saveState(s);
  // C3: 2-of-2 multisig smart account. Default rule, signers [msA, msB], threshold policy {threshold: 2}.
  s.v2.C3 = await deploy(s.wasm.account, [
    vec([externalSigner(s.verifier, K.msA.rawPublicKey()), externalSigner(s.verifier, K.msB.rawPublicKey())]),
    xdr.ScVal.scvMap([new xdr.ScMapEntry({ key: addr(s.v2.thresholdPolicy), val: map([['threshold', u32(2)]]) })]),
  ], '7.2 deploy smart account C3 (2-of-2 multisig approver: Default rule, 2 signers, threshold policy = 2)'); saveState(s);
});

function multiProps(id, approver, releaseSigner, amounts) {
  return map([
    ['engagement_id', str(id)], ['title', str('Latch C-address multi-release proof ' + id)], ['description', str('Testnet proof: OZ smart account as multi-release escrow role')],
    ['platform_fee', u32(100)], ['receiver_memo', u32(0)],
    ['roles', map([['approver', addr(approver)], ['service_provider', addr(G('serviceProvider'))], ['platform', addr(G('platform'))],
      ['release_signer', addr(releaseSigner)], ['dispute_resolver', addr(G('disputeResolver'))]])],
    ['milestones', vec(amounts.map((a, i) => map([['description', str('Milestone ' + (i + 1))], ['status', str('pending')], ['evidence', str('')],
      ['amount', i128(a)], ['receiver', addr(s.C2)], ['flags', map([['approved', bool(false)], ['disputed', bool(false)], ['released', bool(false)], ['resolved', bool(false)]])]])))],
    ['trustline', map([['address', addr(s.usdcSac)]])],
  ]);
}
async function newMulti(id, approver, releaseSigner, amounts, label) {
  const r = must(await invoke({ source: relayer, contract: s.v2.twMultiFactory, fn: 'tw_new_multi_release_escrow',
    args: [addr(relayer.publicKey()), bytes(Buffer.from(s.v2.wasm.escrowMulti, 'hex')), bytes(crypto.randomBytes(32)), sym('initialize_escrow'), vec([multiProps(id, approver, releaseSigner, amounts)]), vec([])], label }), label);
  return r.rv[0];
}
await step('v2.2 escrows', async () => {
  s.v2.M1 = await newMulti('latch-proof-M1', s.C1, s.C1, [5_0000000, 5_0000000], '7.3 deploy+initialize multi-release escrow M1 via factory (approver=C1, release_signer=C1, 2 milestones x 5 USDC -> C2)'); saveState(s);
  s.v2.M2 = await newMulti('latch-proof-M2', s.v2.C3, s.C1, [5_0000000], '7.3 deploy+initialize multi-release escrow M2 via factory (approver=C3 2-of-2 multisig, release_signer=C1, 1 milestone x 5 USDC -> C2)'); saveState(s);
});

await step('v2.3 scoped agent rule on C1 for M1', async () => {
  const scope = map([['fns', vec([sym('approve_milestone')])], ['milestones', vec([u32(1)])]]);
  const r = must(await invoke({ source: relayer, contract: s.C1, fn: 'add_context_rule',
    args: [vec([sym('CallContract'), addr(s.v2.M1)]), str('agentM-M1-ms1'), voidv(), vec([externalSigner(s.verifier, K.agentM.rawPublicKey())]),
      xdr.ScVal.scvMap([new xdr.ScMapEntry({ key: addr(s.v2.milestonePolicy), val: scope })])], authFn: c1Owner,
    label: '7.4 C1.add_context_rule CallContract(M1) + agentM key + policy {fns:[approve_milestone], milestones:[1]}' }), 'rule');
  s.v2.agentRuleId = Number(r.rv.id); saveState(s);
});

await step('v2.4 fund', async () => {
  await balances('before fund');
  for (const [e, amt, lbl] of [[s.v2.M1, 10_0000000, '7.5 fund_escrow M1 10 USDC (C1 owner key)'], [s.v2.M2, 5_0000000, '7.5 fund_escrow M2 5 USDC (C1 owner key)']]) {
    const expected = await view(relayer, e, 'get_escrow', []);
    must(await invoke({ source: relayer, contract: e, fn: 'fund_escrow', args: [addr(s.C1), expected, i128(amt)], authFn: c1Owner, label: lbl }), lbl);
  }
  await balances('after fund');
});
const upd = (i) => map([['index', u32(i)], ['status', str('completed')], ['evidence', str('ipfs://evidence-m' + i)]]);
await step('v2.5 mark', async () => {
  must(await invoke({ source: relayer, contract: s.v2.M1, fn: 'change_milestone_status', args: [vec([upd(0), upd(1)]), addr(G('serviceProvider'))], authFn: gAuth(K.serviceProvider), label: '7.6 change_milestone_status M1 milestones 0+1 (service provider G)' }), 'mark M1');
  must(await invoke({ source: relayer, contract: s.v2.M2, fn: 'change_milestone_status', args: [vec([upd(0)]), addr(G('serviceProvider'))], authFn: gAuth(K.serviceProvider), label: '7.6 change_milestone_status M2 milestone 0 (service provider G)' }), 'mark M2');
});

const approveArgs = (i, who) => [u32(i), addr(who)];
const agentApprove1 = { contract: () => s.v2.M1, fn: 'approve_milestone' };
await step('v2.6 forced on-chain negatives (before approvals)', async () => {
  const M1 = s.v2.M1, M2 = s.v2.M2;
  const donorAgentOk = { contract: M1, fn: 'approve_milestone', args: approveArgs(1, s.C1), authFn: agentMAuth };
  await forceSubmit({ source: relayer, contract: M1, fn: 'approve_milestone', args: approveArgs(0, s.C1), authFn: agentMAuth,
    donors: [{ contract: M1, fn: 'approve_milestone', args: approveArgs(0, s.C1), authFn: c1Owner }, donorAgentOk],
    label: '8n1 ON-CHAIN agentM key: approve_milestone(0) on M1 (rule allows milestone 1 only)' });
  await forceSubmit({ source: relayer, contract: s.usdcSac, fn: 'transfer', args: [addr(s.C1), addr(relayer.publicKey()), i128(1_0000000)], authFn: agentMAuth,
    donors: [{ contract: s.usdcSac, fn: 'transfer', args: [addr(s.C1), addr(relayer.publicKey()), i128(1_0000000)], authFn: c1Owner }, donorAgentOk],
    label: '8n2 ON-CHAIN agentM key: USDC transfer C1 -> relayer G' });
  const evilArgs = [vec([sym('Default')]), str('evil'), voidv(), vec([externalSigner(s.verifier, K.agentM.rawPublicKey())]), xdr.ScVal.scvMap([])];
  await forceSubmit({ source: relayer, contract: s.C1, fn: 'add_context_rule', args: evilArgs, authFn: agentMAuth,
    donors: [{ contract: s.C1, fn: 'add_context_rule', args: evilArgs, authFn: c1Owner }, donorAgentOk],
    label: '8n3 ON-CHAIN agentM key: C1.add_context_rule (privilege escalation)' });
  await forceSubmit({ source: relayer, contract: M2, fn: 'approve_milestone', args: approveArgs(0, s.v2.C3), authFn: c3Auth([K.msA]),
    donors: [{ contract: M2, fn: 'approve_milestone', args: approveArgs(0, s.v2.C3), authFn: c3Auth([K.msA, K.msB]) }],
    label: '8n4 ON-CHAIN multisig C3: approve_milestone(0) on M2 with 1 of 2 signers' });
});

await step('v2.7 approvals', async () => {
  must(await invoke({ source: relayer, contract: s.v2.M2, fn: 'approve_milestone', args: approveArgs(0, s.v2.C3), authFn: c3Auth([K.msA, K.msB]), label: '7.7 approve_milestone(0) M2: C3 with 2 of 2 signers (threshold policy)' }), 'ms approve');
  must(await invoke({ source: relayer, contract: s.v2.M1, fn: 'approve_milestone', args: approveArgs(0, s.C1), authFn: c1Owner, label: '7.7 approve_milestone(0) M1: C1 owner key (rule 0)' }), 'approve m0');
  const r = must(await invoke({ source: relayer, contract: s.v2.M1, fn: 'approve_milestone', args: approveArgs(1, s.C1), authFn: agentMAuth, label: '7.7 approve_milestone(1) M1: agentM key under scoped rule ' + s.v2.agentRuleId }), 'agent approve m1');
  s.v2.agentApproveTxData = r.txData; saveState(s);
});

await step('v2.8 forced on-chain negative (after approval)', async () => {
  const relArgs = [addr(s.C1), addr(G('twFee')), u32(1)];
  await forceSubmit({ source: relayer, contract: s.v2.M1, fn: 'release_milestone_funds', args: relArgs, authFn: agentMAuth,
    donors: [{ contract: s.v2.M1, fn: 'release_milestone_funds', args: relArgs, authFn: c1Owner }], donorData: [s.v2.agentApproveTxData],
    label: '8n5 ON-CHAIN agentM key: release_milestone_funds(1) on M1 after approval (function not allowed)' });
});

await step('v2.9 releases', async () => {
  for (const [e, i, lbl] of [[s.v2.M1, 0, '7.8 release_milestone_funds(0) M1: release_signer C1'], [s.v2.M1, 1, '7.8 release_milestone_funds(1) M1: release_signer C1'], [s.v2.M2, 0, '7.8 release_milestone_funds(0) M2: release_signer C1']]) {
    must(await invoke({ source: relayer, contract: e, fn: 'release_milestone_funds', args: [addr(s.C1), addr(G('twFee')), u32(i)], authFn: c1Owner, label: lbl }), lbl);
    await balances('after ' + lbl.split(':')[0]);
  }
});
console.log('\nV2', JSON.stringify({ ...s.v2, agentApproveTxData: undefined }, null, 1));
console.log('DONE');
