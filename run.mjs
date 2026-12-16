// One-shot runner: Trustless Work single-release escrow driven by an OZ 0.7.3 smart account (C...) on Stellar TESTNET.
// From the repo root: node run.mjs resumes state/state.json. FRESH=1 starts over with new keys and contracts.
// state/ holds testnet secret keys generated at runtime. It is gitignored.
import fs from 'node:fs';
import crypto from 'node:crypto';
import { S, Keypair, Operation, Asset, Address, xdr, loadState, saveState, record, invoke, view, classic, friendbot, latestLedger,
  sym, u32, str, bool, bytes, addr, vec, voidv, map, i128, externalSigner, signSmartAccountEntry, entryAddress, NET, STATE_FILE, RESULTS_FILE } from './lib.mjs';

if (process.env.FRESH) { for (const f of [STATE_FILE, RESULTS_FILE]) if (fs.existsSync(f)) fs.renameSync(f, f + '.' + Date.now() + '.bak'); }
const SA = new URL('./sa/target/wasm32v1-none/release/', import.meta.url).pathname;
const TW = new URL('./tw-contracts/target/wasm32v1-none/release/escrow.wasm', import.meta.url).pathname;
const s = loadState();
const step = async (name, fn) => { if (s.done?.[name]) return; console.log('\n== ' + name); await fn(); s.done = { ...(s.done || {}), [name]: true }; saveState(s); };
const must = (r, what) => { if (!r.ok) { console.error('FAILED', what, JSON.stringify(r)); process.exit(1); } return r; };

// ---------- keys (testnet only) ----------
s.keys ??= Object.fromEntries(['relayer', 'owner1', 'owner2', 'serviceProvider', 'platform', 'disputeResolver', 'twFee', 'agent'].map(k => [k, Keypair.random().secret()]));
saveState(s);
const K = Object.fromEntries(Object.entries(s.keys).map(([k, v]) => [k, Keypair.fromSecret(v)]));
const relayer = K.relayer;
const USDC = new Asset('USDC', 'GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5'); // Circle testnet USDC
s.usdcSac = USDC.contractId(NET);

await step('fund G accounts (friendbot)', async () => {
  for (const k of ['relayer', 'serviceProvider', 'platform', 'disputeResolver', 'twFee']) console.log(k, K[k].publicKey(), await friendbot(K[k].publicKey()));
});
await step('USDC trustlines + buy Circle testnet USDC on the SDEX', async () => {
  const ops = ['relayer', 'platform', 'twFee'].map(k => Operation.changeTrust({ asset: USDC, source: K[k].publicKey() }));
  ops.push(Operation.pathPaymentStrictSend({ sendAsset: Asset.native(), sendAmount: '200', destination: relayer.publicKey(), destAsset: USDC, destMin: '50', path: [] }));
  must(await classic({ source: relayer, ops, signers: [K.platform, K.twFee], label: '0.trustlines + 200 XLM -> USDC path payment' }), 'usdc');
});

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
await step('deploy contracts', async () => {
  s.wasm = {
    verifier: await upload(SA + 'twp_ed25519_verifier.wasm', '1.upload ed25519 verifier wasm'),
    fnPolicy: await upload(SA + 'twp_fn_policy.wasm', '1.upload fn-allowlist policy wasm'),
    account: await upload(SA + 'twp_account.wasm', '1.upload OZ 0.7.3 smart-account wasm'),
    escrow: await upload(TW, '1.upload Trustless Work escrow wasm (built from source)'),
  }; saveState(s);
  s.verifier = await deploy(s.wasm.verifier, [], '1.deploy ed25519 verifier'); saveState(s);
  s.fnPolicy = await deploy(s.wasm.fnPolicy, [], '1.deploy fn-allowlist policy'); saveState(s);
  // Rule 0 = Default, one External(ed25519 verifier, test key) signer = stand-in for Latch's passkey verifier.
  s.C1 = await deploy(s.wasm.account, [vec([externalSigner(s.verifier, K.owner1.rawPublicKey())]), xdr.ScVal.scvMap([])], '2.deploy smart account C1 (client: funder/approver/release signer)'); saveState(s);
  s.C2 = await deploy(s.wasm.account, [vec([externalSigner(s.verifier, K.owner2.rawPublicKey())]), xdr.ScVal.scvMap([])], '2.deploy smart account C2 (receiver)'); saveState(s);
  s.twDeployer = await deploy(s.wasm.escrow, [], '1.deploy TW escrow "deployer" instance (factory pattern)'); saveState(s);
});

// ---------- helpers ----------
const G = (k) => K[k].publicKey();
const ownerAuth = (C, ownerKey) => async (e) => { const a = entryAddress(e); if (a !== C) throw new Error('unexpected auth entry for ' + a); return signSmartAccountEntry(e, { account: C, ruleId: 0, signerKey: ownerKey, verifier: s.verifier, validUntil: (await latestLedger()) + 100 }); };
const c1Owner = ownerAuth(s.C1, K.owner1);
const agentAuth = (ruleId) => async (e) => signSmartAccountEntry(e, { account: s.C1, ruleId, signerKey: K.agent, verifier: s.verifier, validUntil: (await latestLedger()) + 100 });
const gAuth = (kp) => async (e) => S.authorizeEntry(e, kp, (await latestLedger()) + 100, NET);
async function bal(who) { const v = await view(relayer, s.usdcSac, 'balance', [addr(who)]); return Number(S.scValToNative(v)) / 1e7; }
async function balances(tag, escrow) {
  const who = { C1: s.C1, C2: s.C2, escrow, platform: G('platform'), twFee: G('twFee') };
  const out = {}; for (const [k, a] of Object.entries(who)) if (a) out[k] = await bal(a);
  record({ label: 'balances ' + tag, usdc: out }); return out;
}
function escrowProps(id) {
  return map([
    ['engagement_id', str(id)], ['title', str('Latch C-address proof ' + id)], ['description', str('Testnet proof: OZ smart account as escrow role')],
    ['amount', i128(10_0000000)], ['platform_fee', u32(100)], ['receiver_memo', u32(0)],
    ['roles', map([['approver', addr(s.C1)], ['service_provider', addr(G('serviceProvider'))], ['platform', addr(G('platform'))],
      ['release_signer', addr(s.C1)], ['dispute_resolver', addr(G('disputeResolver'))], ['receiver', addr(s.C2)]])],
    ['milestones', vec([map([['description', str('Deliver the thing')], ['status', str('pending')], ['evidence', str('')], ['approved', bool(false)]])])],
    ['flags', map([['disputed', bool(false)], ['released', bool(false)], ['resolved', bool(false)]])],
    ['trustline', map([['address', addr(s.usdcSac)]])],
  ]);
}
async function newEscrow(id, label) {
  // Factory path: tw_new_single_release_escrow deploys and initializes the escrow in one call.
  const r = must(await invoke({ source: relayer, contract: s.twDeployer, fn: 'tw_new_single_release_escrow',
    args: [addr(relayer.publicKey()), bytes(Buffer.from(s.wasm.escrow, 'hex')), bytes(crypto.randomBytes(32)), sym('initialize_escrow'), vec([escrowProps(id)]), vec([])], label }), label);
  return r.rv[0];
}
const fund = async (escrow, label) => { const expected = await view(relayer, escrow, 'get_escrow', []);
  return must(await invoke({ source: relayer, contract: escrow, fn: 'fund_escrow', args: [addr(s.C1), expected, i128(10_0000000)], authFn: c1Owner, label }), label); };
const markDone = async (escrow, label) => must(await invoke({ source: relayer, contract: escrow, fn: 'change_milestone_status',
  args: [u32(0), str('completed'), str('ipfs://evidence-' + Date.now()), addr(G('serviceProvider'))], authFn: gAuth(K.serviceProvider), label }), label);

await step('3.move 50 USDC from relayer G to C1 (SAC balance, no trustline)', async () => {
  must(await invoke({ source: relayer, contract: s.usdcSac, fn: 'transfer', args: [addr(relayer.publicKey()), addr(s.C1), i128(50_0000000)], label: '3.USDC SAC transfer relayer -> C1' }), 'seed');
});

// ================= Part A: steps 1-5 =================
await step('4.escrow A', async () => { s.escrowA = await newEscrow('latch-proof-A', '4.deploy+initialize escrow A via TW factory fn (approver=C1, release_signer=C1, receiver=C2)'); });
await step('5.escrow A lifecycle', async () => {
  s.balA0 = await balances('A before fund', s.escrowA);
  await fund(s.escrowA, '5a.fund_escrow A: signer=C1 (C1 __check_auth covers fund_escrow + USDC transfer)');
  s.balA1 = await balances('A after fund', s.escrowA);
  await markDone(s.escrowA, '5b.change_milestone_status A: service provider G');
  must(await invoke({ source: relayer, contract: s.escrowA, fn: 'approve_milestone', args: [u32(0), addr(s.C1)], authFn: c1Owner, label: '5c.approve_milestone A: approver=C1 via __check_auth (owner key, rule 0)' }), 'approve');
  must(await invoke({ source: relayer, contract: s.escrowA, fn: 'release_funds', args: [addr(s.C1), addr(G('twFee'))], authFn: c1Owner, label: '5d.release_funds A: release_signer=C1 via __check_auth' }), 'release');
  s.balA2 = await balances('A after release', s.escrowA);
  const esc = S.scValToNative(await view(relayer, s.escrowA, 'get_escrow', []));
  record({ label: 'escrow A final flags', flags: esc.flags, milestone0: { status: esc.milestones[0].status, approved: esc.milestones[0].approved } });
});

// ================= Part B: escrow-scoped agent key =================
await step('6.escrows B and C', async () => {
  s.escrowB = await newEscrow('latch-proof-B', '6.deploy+initialize escrow B (scoped-key target)');
  s.escrowC = await newEscrow('latch-proof-C', '6.deploy+initialize escrow C (other escrow, same roles)');
});
await step('6.add scoped context rule on C1', async () => {
  // rule: CallContract(escrow B), signer = agent ed25519 key, policy = fn allowlist [approve_milestone]. Authorized by the owner key (rule 0).
  const policies = xdr.ScVal.scvMap([new xdr.ScMapEntry({ key: addr(s.fnPolicy), val: vec([sym('approve_milestone')]) })]);
  const r = must(await invoke({ source: relayer, contract: s.C1, fn: 'add_context_rule',
    args: [vec([sym('CallContract'), addr(s.escrowB)]), str('tw-approver-B'), voidv(), vec([externalSigner(s.verifier, K.agent.rawPublicKey())]), policies],
    authFn: c1Owner, label: '6a.C1.add_context_rule CallContract(escrow B) + agent key + approve_milestone-only policy' }), 'rule');
  s.agentRuleId = Number(r.rv.id); saveState(s);
  record({ label: 'agent rule id', id: s.agentRuleId });
});
await step('6.fund B, mark B and C done', async () => {
  await fund(s.escrowB, '6b.fund_escrow B (owner key)');
  await fund(s.escrowC, '6b.fund_escrow C (owner key)');
  await markDone(s.escrowB, '6c.change_milestone_status B');
  await markDone(s.escrowC, '6c.change_milestone_status C');
});
await step('6.negatives (agent key)', async () => {
  const R = s.agentRuleId;
  const neg = async (label, args) => { const r = await invoke({ source: relayer, ...args, label, expectFail: true }); if (r.ok) { console.error('NEGATIVE UNEXPECTEDLY SUCCEEDED', label); process.exit(1); } return r; };
  await neg('6n1.agent key, rule ' + R + ': USDC transfer C1 -> a G (the relayer)', { contract: s.usdcSac, fn: 'transfer', args: [addr(s.C1), addr(relayer.publicKey()), i128(1_0000000)], authFn: agentAuth(R) });
  await neg('6n2.agent key, rule 0 (Default): USDC transfer C1 -> G', { contract: s.usdcSac, fn: 'transfer', args: [addr(s.C1), addr(relayer.publicKey()), i128(1_0000000)], authFn: agentAuth(0) });
  await neg('6n4.agent key, rule ' + R + ': dispute_escrow on escrow B (other fn, same escrow)', { contract: s.escrowB, fn: 'dispute_escrow', args: [addr(s.C1)], authFn: agentAuth(R) });
  await neg('6n5.agent key, rule ' + R + ': approve_milestone on escrow C (other escrow)', { contract: s.escrowC, fn: 'approve_milestone', args: [u32(0), addr(s.C1)], authFn: agentAuth(R) });
  await neg('6n6.agent key, rule ' + R + ': C1.add_context_rule (privilege escalation)', { contract: s.C1, fn: 'add_context_rule',
    args: [vec([sym('Default')]), str('evil'), voidv(), vec([externalSigner(s.verifier, K.agent.rawPublicKey())]), xdr.ScVal.scvMap([])], authFn: agentAuth(R) });
});
await step('6.positive (agent key) + finish B', async () => {
  must(await invoke({ source: relayer, contract: s.escrowB, fn: 'approve_milestone', args: [u32(0), addr(s.C1)], authFn: agentAuth(s.agentRuleId), label: '6d.approve_milestone B: agent key under scoped rule (SUCCESS expected)' }), 'agent approve');
  // Escrow B's milestone is already approved. The agent key is still limited to approve_milestone, so this call is rejected by C1.
  const r = await invoke({ source: relayer, contract: s.escrowB, fn: 'release_funds', args: [addr(s.C1), addr(G('twFee'))], authFn: agentAuth(s.agentRuleId), label: '6n3.agent key, rule ' + s.agentRuleId + ': release_funds on escrow B after approval (other fn, same escrow)', expectFail: true });
  if (r.ok) { console.error('NEGATIVE UNEXPECTEDLY SUCCEEDED'); process.exit(1); }
  must(await invoke({ source: relayer, contract: s.escrowB, fn: 'release_funds', args: [addr(s.C1), addr(G('twFee'))], authFn: c1Owner, label: '6e.release_funds B: owner key (rule 0)' }), 'release B');
  await balances('after B release', s.escrowB);
});
console.log('\nSTATE', JSON.stringify({ C1: s.C1, C2: s.C2, verifier: s.verifier, fnPolicy: s.fnPolicy, twDeployer: s.twDeployer, escrowA: s.escrowA, escrowB: s.escrowB, escrowC: s.escrowC, usdcSac: s.usdcSac, agentRuleId: s.agentRuleId, wasm: s.wasm }, null, 1));
console.log('DONE');
