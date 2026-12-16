// Helpers for the Trustless Work smart-account proof (Stellar TESTNET only).
// Auth digest matches OpenZeppelin stellar-accounts 0.7.3.
import fs from 'node:fs';
import crypto from 'node:crypto';
import * as S from '@stellar/stellar-sdk';
const { Keypair, Networks, TransactionBuilder, Operation, Asset, xdr, Address, rpc, hash, nativeToScVal, authorizeEntry } = S;
export { S, xdr, Address, Keypair, Operation, Asset };

export const NET = Networks.TESTNET;
if (NET !== 'Test SDF Network ; September 2015') throw new Error('testnet only');
export const server = new rpc.Server('https://soroban-testnet.stellar.org');
const DIR = new URL('.', import.meta.url).pathname;
export const STATE_FILE = DIR + 'state/state.json';
export const RESULTS_FILE = DIR + 'state/results.json';
export function loadState() { return fs.existsSync(STATE_FILE) ? JSON.parse(fs.readFileSync(STATE_FILE, 'utf8')) : {}; }
export function saveState(s) { fs.mkdirSync(DIR + 'state', { recursive: true }); fs.writeFileSync(STATE_FILE, JSON.stringify(s, null, 2)); }
export function record(entry) {
  fs.mkdirSync(DIR + 'state', { recursive: true });
  const all = fs.existsSync(RESULTS_FILE) ? JSON.parse(fs.readFileSync(RESULTS_FILE, 'utf8')) : [];
  all.push({ at: new Date().toISOString(), ...entry });
  fs.writeFileSync(RESULTS_FILE, JSON.stringify(all, null, 2));
  console.log('RECORD', JSON.stringify(entry));
}

// ---------- ScVal helpers ----------
export const sym = (s) => xdr.ScVal.scvSymbol(s);
export const u32 = (n) => xdr.ScVal.scvU32(n);
export const str = (s) => xdr.ScVal.scvString(s);
export const bool = (b) => xdr.ScVal.scvBool(b);
export const bytes = (b) => xdr.ScVal.scvBytes(Buffer.from(b));
export const addr = (a) => new Address(a).toScVal();
export const vec = (a) => xdr.ScVal.scvVec(a);
export const voidv = () => xdr.ScVal.scvVoid();
// contracttype structs are ScMaps with symbol keys sorted
export const map = (entries) => xdr.ScVal.scvMap([...entries]
  .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
  .map(([k, v]) => new xdr.ScMapEntry({ key: sym(k), val: v })));
export const i128 = (v) => nativeToScVal(BigInt(v), { type: 'i128' });
export const externalSigner = (verifier, pk) => vec([sym('External'), addr(verifier), bytes(pk)]);

// ---------- auth-entry signing for OZ stellar-accounts 0.7.3 ----------
// 0.7.3 do_check_auth: auth_digest = sha256(signature_payload || XDR(ScVal::Vec<u32>(context_rule_ids)))
// The signer signs auth_digest (NOT the raw host payload). AuthPayload = { context_rule_ids: Vec<u32>, signers: Map<Signer, Bytes> }.
// This is exactly what a wallet's signAuthEntry would have to do for a Latch C.
function countContexts(inv) { const subs = typeof inv.subInvocations === 'function' ? inv.subInvocations() : inv.subInvocations; return 1 + (subs || []).reduce((n, s) => n + countContexts(s), 0); }
export function contextsOf(entry) { return countContexts(typeof entry.rootInvocation === 'function' ? entry.rootInvocation() : entry.rootInvocation); }
export async function signSmartAccountEntry(entry, { account, ruleId, signerKey, verifier, validUntil }) {
  const n = contextsOf(entry);
  return authorizeEntry(entry, async (_preimage, payload) => {
    const ids = vec(Array.from({ length: n }, () => u32(ruleId)));
    const digest = crypto.createHash('sha256').update(Buffer.concat([Buffer.from(payload), Buffer.from(ids.toXdr())])).digest();
    const sig = signerKey.sign(digest);
    return { signatureScVal: map([['context_rule_ids', ids], ['signers', xdr.ScVal.scvMap([new xdr.ScMapEntry({ key: externalSigner(verifier, signerKey.rawPublicKey()), val: bytes(sig) })])]]), address: account };
  }, validUntil, NET);
}
export function entryAddress(entry) {
  const cr = entry.credentials;
  const a = cr.address || cr.addressV2 || cr.addressWithDelegates?.addressCredentials;
  return a ? Address.fromScAddress(a.address).toString() : 'SOURCE';
}
export async function latestLedger() { return (await server.getLatestLedger()).sequence; }

// ---------- submission ----------
async function waitTx(h) {
  for (let i = 0; i < 60; i++) {
    const r = await server.getTransaction(h);
    if (r.status !== 'NOT_FOUND') return r;
    await new Promise(r => setTimeout(r, 1500));
  }
  throw new Error('timeout ' + h);
}
// contract errors raised inside nested calls (e.g. the smart account's __check_auth or a policy), from diagnostic events
function innerErrors(sim) {
  const out = [];
  for (const ev of sim.events || []) {
    try {
      const j = JSON.parse(JSON.stringify(ev, (k, v) => typeof v === 'bigint' ? v.toString() : (v instanceof Uint8Array ? undefined : v)));
      const t = j.event?.body?.v0?.topics || [];
      if (t[0]?.symbol === 'error' && t[1]?.error?.contract !== undefined) { const tag = j.event.contract_id + '#' + t[1].error.contract; if (!out.includes(tag)) out.push(tag); }
    } catch {}
  }
  return out;
}
function errCodes(s) { return [...new Set([...String(s).matchAll(/Error\((\w+), #?(\w+)\)/g)].map(m => m[1] + '#' + m[2]))]; }

/** Soroban invoke: source G is tx source & fee payer. authFn(entry) returns a signed entry (or the entry unchanged). */
export async function invoke({ source, contract, fn, args, authFn, extraSigners = [], label, opFactory, expectFail = false }) {
  const mk = (auth) => opFactory ? opFactory(auth) : Operation.invokeContractFunction({ contract, function: fn, args, auth });
  const acct0 = await server.getAccount(source.publicKey());
  const seq0 = acct0.sequenceNumber();
  const fresh = () => new S.Account(source.publicKey(), seq0);
  let tx = new TransactionBuilder(fresh(), { fee: '1000000', networkPassphrase: NET }).addOperation(mk([])).setTimeout(120).build();
  let sim = await server.simulateTransaction(tx);
  const fail = (stage, sim) => { const out = { ok: false, stage, codes: errCodes(sim.error), innerErrors: innerErrors(sim), error: String(sim.error).split('\n').slice(0, 3).join(' | ') }; if (label) record({ label, ...out, expectFail }); return out; };
  if (rpc.Api.isSimulationError(sim)) return fail('simulate(recording)', sim);
  const raw = sim.result?.auth || [];
  const entries = await Promise.all(raw.map(e => authFn ? authFn(e) : e));
  const authWho = raw.map(entryAddress);
  tx = new TransactionBuilder(fresh(), { fee: '1000000', networkPassphrase: NET }).addOperation(mk(entries)).setTimeout(120).build();
  sim = await server.simulateTransaction(tx); // enforce mode: runs __check_auth for real
  if (rpc.Api.isSimulationError(sim)) return fail('simulate(enforce, signed auth)', sim);
  const prepared = rpc.assembleTransaction(tx, sim).build();
  prepared.sign(source, ...extraSigners);
  const sent = await server.sendTransaction(prepared);
  if (sent.status === 'ERROR') { const out = { ok: false, stage: 'send', hash: sent.hash, error: safe(() => JSON.stringify(sent.errorResult).slice(0, 400)) }; if (label) record({ label, ...out }); return out; }
  const r = await waitTx(sent.hash);
  let rv; try { rv = r.returnValue ? S.scValToNative(r.returnValue) : undefined; } catch (e) { rv = '(unparsed)'; }
  const out = { ok: r.status === 'SUCCESS', hash: sent.hash, ledger: r.ledger, authBy: authWho, returnValue: rv === undefined || rv instanceof Uint8Array || (rv && rv.constructor?.name === 'Buffer') ? undefined : JSON.stringify(rv, (k, v) => typeof v === 'bigint' ? v.toString() : v) };
  if (label) record({ label, ...out, link: 'https://stellar.expert/explorer/testnet/tx/' + sent.hash });
  return { ...out, rv, raw: r.returnValue, txData: sim.transactionData.build().toXDR('base64') };
}

/** Read-only simulate; returns ScVal */
export async function view(source, contract, fn, args) {
  const acct = await server.getAccount(source.publicKey());
  const tx = new TransactionBuilder(acct, { fee: '100', networkPassphrase: NET }).addOperation(Operation.invokeContractFunction({ contract, function: fn, args })).setTimeout(60).build();
  const sim = await server.simulateTransaction(tx);
  if (rpc.Api.isSimulationError(sim)) throw new Error(fn + ': ' + sim.error);
  return sim.result.retval;
}

/** Classic tx */
export async function classic({ source, ops, signers = [], label }) {
  const acct = await server.getAccount(source.publicKey());
  const b = new TransactionBuilder(acct, { fee: '10000', networkPassphrase: NET }).setTimeout(120);
  ops.forEach(o => b.addOperation(o));
  const tx = b.build(); tx.sign(source, ...signers);
  const sent = await server.sendTransaction(tx);
  if (sent.status === 'ERROR') { const out = { ok: false, hash: sent.hash, error: safe(() => JSON.stringify(sent.errorResult).slice(0, 400)) }; if (label) record({ label, ...out }); return out; }
  const r = await waitTx(sent.hash);
  const out = { ok: r.status === 'SUCCESS', hash: sent.hash, ledger: r.ledger };
  if (label) record({ label, ...out, link: 'https://stellar.expert/explorer/testnet/tx/' + sent.hash });
  return out;
}
function safe(f) { try { return f(); } catch (e) { return 'ERR ' + e.message; } }
export async function friendbot(pk) { const r = await fetch('https://friendbot.stellar.org/?addr=' + pk); return r.status; }


// ================= v2 additions (multi-release, multisig, forced on-chain negatives) =================
/** Sign an auth entry for an OZ 0.7.3 account with several External(verifier, ed25519) signers.
 *  The signers map keys must be sorted (ScMap ordering); with one verifier that is byte order of the public keys. */
export async function signSmartAccountEntryMulti(entry, { account, ruleId, signerKeys, verifier, validUntil }) {
  const n = contextsOf(entry);
  return authorizeEntry(entry, async (_preimage, payload) => {
    const ids = vec(Array.from({ length: n }, () => u32(ruleId)));
    const digest = crypto.createHash('sha256').update(Buffer.concat([Buffer.from(payload), Buffer.from(ids.toXdr())])).digest();
    const sorted = [...signerKeys].sort((a, b) => Buffer.compare(a.rawPublicKey(), b.rawPublicKey()));
    const sigs = sorted.map(k => new xdr.ScMapEntry({ key: externalSigner(verifier, k.rawPublicKey()), val: bytes(k.sign(digest)) }));
    return { signatureScVal: map([['context_rule_ids', ids], ['signers', xdr.ScVal.scvMap(sigs)]]), address: account };
  }, validUntil, NET);
}

async function simSigned({ source, contract, fn, args, authFn }) {
  const acct = await server.getAccount(source.publicKey());
  const mk = (auth) => Operation.invokeContractFunction({ contract, function: fn, args, auth });
  const fresh = () => new S.Account(source.publicKey(), acct.sequenceNumber());
  let tx = new TransactionBuilder(fresh(), { fee: '1000000', networkPassphrase: NET }).addOperation(mk([])).setTimeout(120).build();
  const rec = await server.simulateTransaction(tx);
  if (rpc.Api.isSimulationError(rec)) return { recErr: rec.error };
  const entries = await Promise.all((rec.result?.auth || []).map(e => authFn ? authFn(e) : e));
  tx = new TransactionBuilder(fresh(), { fee: '1000000', networkPassphrase: NET }).addOperation(mk(entries)).setTimeout(120).build();
  const enf = await server.simulateTransaction(tx);
  return { rec, entries, enf, enfErr: rpc.Api.isSimulationError(enf) ? enf.error : null };
}

/** Submit a transaction that is EXPECTED to fail, without letting a failed simulation stop it.
 *  The footprint is the union of (a) the target's own recording-mode footprint (incl. its auth nonces) and
 *  (b) footprints of "donor" calls that do succeed in enforce mode (they read the same account/policy storage).
 *  The transaction is then sent with no enforce-mode simulation of the target itself. */
export async function forceSubmit({ source, contract, fn, args, authFn, donors = [], donorData = [], label }) {
  const tgt = await simSigned({ source, contract, fn, args, authFn });
  if (tgt.recErr) { const out = { ok: false, stage: 'simulate(recording) of target', error: String(tgt.recErr).split('\n')[0] }; record({ label, ...out, forced: true }); return out; }
  const datas = [tgt.rec.transactionData.build()];
  let fee = Number(tgt.rec.minResourceFee || 0);
  for (const d of donors) {
    const r = await simSigned({ source, ...d });
    if (r.recErr || r.enfErr) throw new Error('donor failed: ' + d.fn + ' ' + String(r.recErr || r.enfErr).split('\n')[0]);
    datas.push(r.enf.transactionData.build()); fee = Math.max(fee, Number(r.enf.minResourceFee));
  }
  for (const b64 of donorData) datas.push(xdr.SorobanTransactionData.fromXDR(b64, 'base64'));
  const ro = new Map(), rw = new Map();
  for (const d of datas) {
    for (const k of d.resources.footprint.readWrite) rw.set(k.toXDR('base64'), k);
    for (const k of d.resources.footprint.readOnly) ro.set(k.toXDR('base64'), k);
  }
  for (const k of rw.keys()) ro.delete(k);
  const instr = Math.min(Math.max(...datas.map(d => Number(d.resources.instructions))) * 2, 100_000_000);
  const readB = Math.min(datas.reduce((n, d) => n + Number(d.resources.diskReadBytes), 0), 200_000);
  const writeB = Math.min(Math.max(...datas.map(d => Number(d.resources.writeBytes))) * 2, 129_000);
  const resourceFee = Math.max(fee * 4, 2_000_000);
  const data = new S.SorobanDataBuilder().setFootprint([...ro.values()], [...rw.values()]).setResources(instr, readB, writeB).setResourceFee(resourceFee).build();
  const acct = await server.getAccount(source.publicKey());
  const tx = new TransactionBuilder(acct, { fee: String(resourceFee + 100000), networkPassphrase: NET })
    .addOperation(Operation.invokeContractFunction({ contract, function: fn, args, auth: tgt.entries }))
    .setSorobanData(data).setTimeout(120).build();
  tx.sign(source);
  const reason = { simReason: tgt.enfErr ? errCodes(tgt.enfErr) : ['(enforce sim passed?!)'], innerErrors: tgt.enf ? innerErrors(tgt.enf) : [] };
  const sent = await server.sendTransaction(tx);
  if (sent.status === 'ERROR') {
    const out = { ok: false, stage: 'send (rejected before ledger)', hash: sent.hash, error: safe(() => JSON.stringify(sent.errorResult, (k, v) => typeof v === 'bigint' ? v.toString() : v).slice(0, 400)), ...reason };
    record({ label, ...out, forced: true }); return out;
  }
  const r = await waitTx(sent.hash);
  let code = '?'; try { const rx = r.resultXdr; code = JSON.stringify(rx, (k, v) => typeof v === 'bigint' ? v.toString() : (v instanceof Uint8Array ? undefined : v)).slice(0, 300); } catch {}
  let diag = []; try { for (const ev of (r.diagnosticEventsXdr || r.events?.diagnosticEventsXdr || [])) { const j = JSON.stringify(ev, (k, v) => typeof v === 'bigint' ? v.toString() : (v instanceof Uint8Array ? undefined : v)); const m = j.match(/"contract":(\d+)/g); if (m) diag.push(...m); } } catch {}
  const out = { ok: r.status === 'SUCCESS', onChainStatus: r.status, hash: sent.hash, ledger: r.ledger, resultCode: code, diagnosticContractErrors: [...new Set(diag)], ...reason };
  record({ label, ...out, forced: true, link: 'https://stellar.expert/explorer/testnet/tx/' + sent.hash });
  return out;
}
