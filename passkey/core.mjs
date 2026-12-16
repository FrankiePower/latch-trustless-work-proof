// Latch passkey signing for the Trustless Work proof (Stellar TESTNET only).
// Latch's own contracts: latch-contracts @ LATCH_COMMIT, built from source by scripts/setup-latch-contracts.sh:
//   - latch-smart-account (OZ stellar-accounts 0.7.3 do_check_auth, admin rule 0 cannot be removed or expire)
//   - latch-verifiers/webauthn-verifier (OZ 0.7.3 webauthn::verify: type, challenge, UP, UV, BE/BS, secp256r1)
// The signature encoding mirrors latch-web lib/demo/webauthn-codec.ts (derToCompactLowS, encodeWebAuthnSigData)
// and the challenge mirrors latch-web's passkeyAssertion: challenge = the 32-byte auth digest.
import fs from 'node:fs';
import crypto from 'node:crypto';
import { S, Keypair, Address, xdr, loadState, saveState, record, invoke, view, forceSubmit, latestLedger, contextsOf, entryAddress,
  sym, u32, str, bool, bytes, addr, vec, map, i128, NET } from '../lib.mjs';
const { Operation } = S;

export const LATCH_COMMIT = '7b2e66930917a56c314009b8961a67cfa6b8c2db';
const LATCH_WASM = new URL('../latch-contracts/target/wasm32v1-none/release/', import.meta.url).pathname;

// ---------- WebAuthn encoding (port of latch-web/lib/demo/webauthn-codec.ts) ----------
const P256_N = BigInt('0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551');
const HALF_N = P256_N >> 1n;
const toBig = (b) => BigInt('0x' + (Buffer.from(b).toString('hex') || '0'));
const to32 = (n) => Buffer.from(n.toString(16).padStart(64, '0'), 'hex');
/** WebAuthn returns ASN.1 DER; Soroban secp256r1_verify wants 64-byte r||s with s in the low half of the order. */
export function derToCompactLowS(der) {
  der = Buffer.from(der); let i = 0;
  const expect = (t) => { if (der[i++] !== t) throw new Error('Invalid DER signature'); };
  const len = () => { let l = der[i++]; if (l & 0x80) { const n = l & 0x7f; l = 0; for (let k = 0; k < n; k++) l = (l << 8) | der[i++]; } return l; };
  expect(0x30); len(); expect(0x02); const rl = len(); const r = toBig(der.subarray(i, i + rl)); i += rl;
  expect(0x02); const sl = len(); let s = toBig(der.subarray(i, i + sl));
  const wasHigh = s > HALF_N; if (wasHigh) s = P256_N - s;
  return { compact: Buffer.concat([to32(r), to32(s)]), wasHigh };
}
/** XDR of WebAuthnSigData { authenticator_data, client_data, signature } (ScMap, sorted symbol keys), passed as the signer's Bytes. */
export const webAuthnSigData = ({ authenticatorData, clientData, signature }) =>
  map([['authenticator_data', bytes(authenticatorData)], ['client_data', bytes(clientData)], ['signature', bytes(signature)]]).toXDR();
export const passkeySigner = (verifier, keyDataHex) => vec([sym('External'), addr(verifier), bytes(Buffer.from(keyDataHex, 'hex'))]);

/** Auth digest an OZ 0.7.3 / Latch smart account verifies: sha256(signature_payload || XDR(Vec<u32>(context_rule_ids))). */
export const authDigest = (payload, ids) => crypto.createHash('sha256').update(Buffer.concat([Buffer.from(payload), Buffer.from(ids.toXdr())])).digest();

/**
 * authFn for lib.invoke / forceSubmit: signs the smart account's auth entry with a passkey.
 * sign(digest, info) must run navigator.credentials.get({ challenge: digest }) and return
 * { authenticatorDataHex, clientDataJSONHex, signatureDerHex }.
 * tamper: undefined | 'wrong-challenge' | 'tampered-clientdata' (negative tests only).
 */
export function passkeyAuth({ account, verifier, keyDataHex, sign, ruleId = 0, tamper, label = '', onAssertion }) {
  return async (entry) => {
    const who = entryAddress(entry);
    if (who !== account) throw new Error('unexpected auth entry for ' + who);
    const n = contextsOf(entry);
    const validUntil = (await latestLedger()) + 100;
    return S.authorizeEntry(entry, async (_preimage, payload) => {
      const ids = vec(Array.from({ length: n }, () => u32(ruleId)));
      const digest = authDigest(payload, ids);
      const challenge = tamper === 'wrong-challenge' ? crypto.createHash('sha256').update(Buffer.concat([digest, Buffer.from('tampered')])).digest() : digest;
      const a = await sign(challenge, { label, contexts: n, tamper });
      let clientData = Buffer.from(a.clientDataJSONHex, 'hex');
      if (tamper === 'tampered-clientdata') {
        const j = clientData.toString('utf8'); const t = j.replace(/"origin":"([^"]*)"/, (_m, o) => '"origin":"' + o.replace(/.$/, (c) => c === 'x' ? 'y' : 'x') + '"');
        if (t === j) throw new Error('could not tamper clientDataJSON'); clientData = Buffer.from(t, 'utf8');
      }
      const authenticatorData = Buffer.from(a.authenticatorDataHex, 'hex');
      const { compact, wasHigh } = derToCompactLowS(Buffer.from(a.signatureDerHex, 'hex'));
      onAssertion?.({ label, digestHex: digest.toString('hex'), challengeHex: challenge.toString('hex'), clientDataJSON: clientData.toString('utf8'), flags: authenticatorData[32], signCount: authenticatorData.readUInt32BE(33), highSNormalized: wasHigh, tamper });
      const sigData = webAuthnSigData({ authenticatorData, clientData, signature: compact });
      return { signatureScVal: map([['context_rule_ids', ids], ['signers', xdr.ScVal.scvMap([new xdr.ScMapEntry({ key: passkeySigner(verifier, keyDataHex), val: bytes(sigData) })])]]), address: account };
    }, validUntil, NET);
  };
}

// ---------- testnet context ----------
const must = (r, what) => { if (!r.ok) throw new Error('FAILED ' + what + ' ' + JSON.stringify(r).slice(0, 600)); return r; };
export function context() {
  const s = loadState();
  if (!s.C2 || !s.twDeployer || !s.v2?.twMultiFactory) throw new Error('run run.mjs and run2.mjs first (they deploy the receiver C2 and the Trustless Work factories)');
  s.v3 ??= {};
  const K = Object.fromEntries(Object.entries(s.keys).map(([k, v]) => [k, Keypair.fromSecret(v)]));
  return { s, K, relayer: K.relayer, G: (k) => K[k].publicKey(), save: () => saveState(s) };
}

async function upload(ctx, file, label) {
  const wasm = fs.readFileSync(file);
  const h = crypto.createHash('sha256').update(wasm).digest('hex');
  const r = await invoke({ source: ctx.relayer, opFactory: (auth) => Operation.uploadContractWasm({ wasm, auth }), label });
  if (!r.ok && !JSON.stringify(r).match(/xist/)) must(r, label);
  return h;
}
async function deploy(ctx, wasmHash, constructorArgs, label) {
  const salt = crypto.randomBytes(32); // fixed across the recording and enforcing simulations
  const r = must(await invoke({ source: ctx.relayer, opFactory: (auth) => Operation.createCustomContract({ address: new Address(ctx.relayer.publicKey()),
    wasmHash: Buffer.from(wasmHash, 'hex'), constructorArgs, salt, auth }), label }), label);
  return r.rv;
}

/** Upload Latch's smart-account wasm and deploy a fresh Latch WebAuthn verifier (stateless singleton). Idempotent via state. */
export async function ensureLatchContracts(ctx) {
  const { s } = ctx;
  if (s.v3.latchVerifier && s.v3.wasm?.latchAccount) return;
  s.v3.wasm = {
    latchVerifier: await upload(ctx, LATCH_WASM + 'webauthn_verifier.wasm', '9.0 upload Latch webauthn-verifier wasm (latch-contracts @ ' + LATCH_COMMIT.slice(0, 7) + ')'),
    latchAccount: await upload(ctx, LATCH_WASM + 'smart_account.wasm', '9.0 upload Latch smart-account wasm (latch-contracts @ ' + LATCH_COMMIT.slice(0, 7) + ')'),
  }; ctx.save();
  s.v3.latchVerifier = await deploy(ctx, s.v3.wasm.latchVerifier, [], '9.0 deploy Latch WebAuthn verifier (fresh instance)'); ctx.save();
}

/** Fresh Latch smart account whose admin (Default, id 0) rule has the passkey as its only signer; seeded with USDC. */
export async function deployPasskeyAccount(ctx, keyDataHex, { tag = '', usdc = 10 } = {}) {
  const { s } = ctx;
  const kd = Buffer.from(keyDataHex, 'hex');
  if (kd.length < 66 || kd[0] !== 4) throw new Error('keyDataHex must be 0x04 || X || Y || credentialId');
  const C = await deploy(ctx, s.v3.wasm.latchAccount, [vec([passkeySigner(s.v3.latchVerifier, keyDataHex)]), xdr.ScVal.scvMap([])],
    '9.1 deploy Latch smart account ' + tag + ' (rule 0 signer = External(Latch WebAuthn verifier, passkey P-256 key || credential id))');
  const rule = S.scValToNative(await view(ctx.relayer, C, 'get_context_rule', [u32(0)]));
  record({ label: '9.1 ' + tag + ' rule 0 as stored on-chain', name: rule.name, signers: (rule.signers || []).map((x) => [x[0], x[1], Buffer.from(x[2]).toString('hex').slice(0, 20) + '...']) });
  must(await invoke({ source: ctx.relayer, contract: s.usdcSac, fn: 'transfer', args: [addr(ctx.relayer.publicKey()), addr(C), i128(BigInt(usdc) * 10_000_000n)], label: '9.1 seed ' + tag + ' with ' + usdc + ' USDC (SAC balance, no trustline)' }), 'seed');
  return C;
}

const roles = (ctx, P, receiver) => [['approver', addr(P)], ['service_provider', addr(ctx.G('serviceProvider'))], ['platform', addr(ctx.G('platform'))],
  ['release_signer', addr(P)], ['dispute_resolver', addr(ctx.G('disputeResolver'))], ...(receiver ? [['receiver', addr(receiver)]] : [])];
export const SINGLE_AMOUNT = 3_0000000n, MULTI_AMOUNTS = [1_5000000n, 1_5000000n];

/** Fresh escrow via our Trustless Work factory instances; passkey C is approver AND release signer; receiver is C2. */
export async function newEscrow(ctx, kind, P, tag = '') {
  const { s } = ctx; const id = 'latch-passkey-' + kind + '-' + Date.now();
  if (kind === 'single') {
    const props = map([['engagement_id', str(id)], ['title', str('Latch passkey proof ' + id)], ['description', str('Testnet proof: Latch passkey smart account as escrow role')],
      ['amount', i128(SINGLE_AMOUNT)], ['platform_fee', u32(100)], ['receiver_memo', u32(0)], ['roles', map(roles(ctx, P, s.C2))],
      ['milestones', vec([map([['description', str('Deliver the thing')], ['status', str('pending')], ['evidence', str('')], ['approved', bool(false)]])])],
      ['flags', map([['disputed', bool(false)], ['released', bool(false)], ['resolved', bool(false)]])], ['trustline', map([['address', addr(s.usdcSac)]])]]);
    const label = '9.2 deploy+initialize single-release escrow ' + tag + ' via factory (approver=release_signer=passkey C, receiver=C2)';
    return must(await invoke({ source: ctx.relayer, contract: s.twDeployer, fn: 'tw_new_single_release_escrow',
      args: [addr(ctx.relayer.publicKey()), bytes(Buffer.from(s.wasm.escrow, 'hex')), bytes(crypto.randomBytes(32)), sym('initialize_escrow'), vec([props]), vec([])], label }), label).rv[0];
  }
  const props = map([['engagement_id', str(id)], ['title', str('Latch passkey multi-release proof ' + id)], ['description', str('Testnet proof: Latch passkey smart account as multi-release escrow role')],
    ['platform_fee', u32(100)], ['receiver_memo', u32(0)], ['roles', map(roles(ctx, P))],
    ['milestones', vec(MULTI_AMOUNTS.map((a, i) => map([['description', str('Milestone ' + (i + 1))], ['status', str('pending')], ['evidence', str('')], ['amount', i128(a)], ['receiver', addr(s.C2)],
      ['flags', map([['approved', bool(false)], ['disputed', bool(false)], ['released', bool(false)], ['resolved', bool(false)]])]])))],
    ['trustline', map([['address', addr(s.usdcSac)]])]]);
  const label = '9.2 deploy+initialize multi-release escrow ' + tag + ' via factory (approver=release_signer=passkey C, 2 milestones x 1.5 USDC -> C2)';
  return must(await invoke({ source: ctx.relayer, contract: s.v2.twMultiFactory, fn: 'tw_new_multi_release_escrow',
    args: [addr(ctx.relayer.publicKey()), bytes(Buffer.from(s.v2.wasm.escrowMulti, 'hex')), bytes(crypto.randomBytes(32)), sym('initialize_escrow'), vec([props]), vec([])], label }), label).rv[0];
}

export async function balances(ctx, tag, who) {
  const out = {};
  for (const [k, a] of Object.entries(who)) out[k] = Number(S.scValToNative(await view(ctx.relayer, ctx.s.usdcSac, 'balance', [addr(a)]))) / 1e7;
  record({ label: 'balances ' + tag, usdc: out }); return out;
}

/**
 * One escrow action, passkey-signed. action: 'fund' | 'approve' | 'release'. Returns the list of recorded results.
 * 'approve' first has the service provider (a server-held testnet G) mark the milestone(s) completed, as in the real flow.
 */
export async function escrowAction(ctx, { action, kind, escrow, P, keyDataHex, sign, tag = '', onAssertion }) {
  const { s } = ctx; const out = [];
  const auth = (label) => passkeyAuth({ account: P, verifier: s.v3.latchVerifier, keyDataHex, sign, label, onAssertion });
  const run = async (fn, args, label, authFn) => { const r = must(await invoke({ source: ctx.relayer, contract: escrow, fn, args, authFn, label }), label); out.push({ label, hash: r.hash }); return r; };
  const n = kind === 'single' ? 1 : MULTI_AMOUNTS.length;
  if (action === 'fund') {
    const expected = await view(ctx.relayer, escrow, 'get_escrow', []);
    const amt = kind === 'single' ? SINGLE_AMOUNT : MULTI_AMOUNTS.reduce((a, b) => a + b, 0n);
    const l = '9.3 fund_escrow ' + tag + ': passkey C signs (2 contexts: fund_escrow + USDC transfer, rule ids [0,0])';
    await run('fund_escrow', [addr(P), expected, i128(amt)], l, auth(l));
  } else if (action === 'approve') {
    const sp = async (e) => S.authorizeEntry(e, ctx.K.serviceProvider, (await latestLedger()) + 100, NET);
    if (kind === 'single') await run('change_milestone_status', [u32(0), str('completed'), str('ipfs://evidence-' + Date.now()), addr(ctx.G('serviceProvider'))], '9.4 change_milestone_status ' + tag + ' (service provider G)', sp);
    else await run('change_milestone_status', [vec(Array.from({ length: n }, (_, i) => map([['index', u32(i)], ['status', str('completed')], ['evidence', str('ipfs://evidence-m' + i)]])) ), addr(ctx.G('serviceProvider'))], '9.4 change_milestone_status ' + tag + ' all milestones (service provider G)', sp);
    for (let i = 0; i < n; i++) { const l = '9.5 approve_milestone(' + i + ') ' + tag + ': approver = passkey C'; await run('approve_milestone', [u32(i), addr(P)], l, auth(l)); }
  } else if (action === 'release') {
    if (kind === 'single') { const l = '9.6 release_funds ' + tag + ': release_signer = passkey C'; await run('release_funds', [addr(P), addr(ctx.G('twFee'))], l, auth(l)); }
    else for (let i = 0; i < n; i++) { const l = '9.6 release_milestone_funds(' + i + ') ' + tag + ': release_signer = passkey C'; await run('release_milestone_funds', [addr(P), addr(ctx.G('twFee')), u32(i)], l, auth(l)); }
  } else throw new Error('unknown action ' + action);
  return out;
}

/** Negative test submitted as a REAL on-chain transaction (forced past the failing simulation). */
export async function passkeyNegative(ctx, { escrow, P, keyDataHex, sign, tamper, label }) {
  const { s } = ctx;
  const args = [u32(0), addr(P)];
  return forceSubmit({ source: ctx.relayer, contract: escrow, fn: 'approve_milestone', args,
    authFn: passkeyAuth({ account: P, verifier: s.v3.latchVerifier, keyDataHex, sign, tamper, label }),
    donors: [{ contract: escrow, fn: 'approve_milestone', args, authFn: passkeyAuth({ account: P, verifier: s.v3.latchVerifier, keyDataHex, sign, label: label + ' (donor sim, not submitted)' }) }],
    label });
}
