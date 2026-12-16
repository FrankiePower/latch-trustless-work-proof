// Part 3 runner: real WebAuthn passkeys (secp256r1) signing Trustless Work escrows through Latch's own contracts.
// Headless Chrome + a CDP virtual authenticator (ctap2, internal, resident keys, user verification) runs genuine
// navigator.credentials.create()/get() ceremonies on docs/passkey-device.html served at http://localhost:8787.
// From the repo root, after run.mjs, run2.mjs and scripts/setup-latch-contracts.sh:   node run3.mjs   (resumes from state/state.json)
// Stellar TESTNET only. The virtual authenticator's private key is saved in state/ (gitignored) so a resumed run can reuse it.
import puppeteer from 'puppeteer-core';
import { S as SDK, record, saveState, invoke, latestLedger, NET, u32, str, addr } from './lib.mjs';
import { startServer } from './passkey/server.mjs';
import { deployPasskeyAccount, newEscrow, escrowAction, passkeyNegative, passkeyAuth, balances, LATCH_COMMIT } from './passkey/core.mjs';

const CHROME = process.env.CHROME || '/usr/bin/google-chrome';
const { url, close, ctx } = await startServer({ port: 8787 });
const { s } = ctx; const v3 = s.v3;
const step = async (name, fn) => { if (v3.done?.[name]) return; console.log('\n== ' + name); await fn(); v3.done = { ...(v3.done || {}), [name]: true }; saveState(s); };
const b64u = (x) => x.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ['--no-sandbox'] });
try {
  const page = await browser.newPage();
  const cdp = await page.createCDPSession();
  await cdp.send('WebAuthn.enable', { enableUI: false });
  const { authenticatorId } = await cdp.send('WebAuthn.addVirtualAuthenticator', { options: {
    protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true } });
  await page.goto(url, { waitUntil: 'load' });
  record({ label: '9.0 browser', userAgent: await page.evaluate(() => navigator.userAgent), authenticator: 'CDP WebAuthn virtual authenticator: ctap2 / internal / resident key / user verification', origin: url });
  await step('9.0 Latch contracts', async () => { record({ label: '9.0 Latch contracts', commit: LATCH_COMMIT, verifier: v3.latchVerifier, wasm: v3.wasm }); });

  if (v3.passkeyCredential) await cdp.send('WebAuthn.addCredential', { authenticatorId, credential: v3.passkeyCredential }); // resume
  await step('9.1 register passkey (navigator.credentials.create)', async () => {
    const cred = await page.evaluate(() => window.latchRegister('latch-virtual-passkey'));
    const { credentials } = await cdp.send('WebAuthn.getCredentials', { authenticatorId });
    v3.passkey = cred; v3.passkeyCredential = credentials.find((c) => b64u(c.credentialId) === cred.credentialId) || credentials[0];
    record({ label: '9.1 passkey registered (WebAuthn ES256 / secp256r1)', credentialId: cred.credentialId, publicKeyHex: cred.publicKeyHex, isResidentCredential: v3.passkeyCredential?.isResidentCredential, rpId: v3.passkeyCredential?.rpId });
  });
  const credId = v3.passkey.credentialId, keyDataHex = v3.passkey.keyDataHex;
  const sign = async (digest, info) => {
    const a = await page.evaluate((d, c) => window.latchSign(d, c), digest.toString('hex'), credId);
    console.log('   passkey assertion:', info.label, info.tamper ? '(tampered: ' + info.tamper + ')' : '');
    return a;
  };
  const assertions = [];
  const onAssertion = (a) => { assertions.push(a); if (assertions.length === 1 || a.tamper) record({ label: 'webauthn assertion sample: ' + a.label, ...a }); };

  await step('9.1 deploy passkey smart account P', async () => { v3.P = await deployPasskeyAccount(ctx, keyDataHex, { tag: 'P' }); });
  const P = v3.P;
  const who = (escrow) => ({ P, escrow, C2: s.C2, platform: ctx.G('platform'), twFee: ctx.G('twFee') });

  // ---------- single-release ----------
  await step('9.2 single-release escrow S', async () => { v3.S = await newEscrow(ctx, 'single', P, 'S'); });
  await step('9.3 fund S', async () => { await balances(ctx, 'S before fund', who(v3.S)); await escrowAction(ctx, { action: 'fund', kind: 'single', escrow: v3.S, P, keyDataHex, sign, tag: 'S', onAssertion }); await balances(ctx, 'S after fund', who(v3.S)); });
  await step('9.4 mark S done', async () => {
    const sp = async (e) => SDK.authorizeEntry(e, ctx.K.serviceProvider, (await latestLedger()) + 100, NET);
    const r = await invoke({ source: ctx.relayer, contract: v3.S, fn: 'change_milestone_status', args: [u32(0), str('completed'), str('ipfs://evidence-' + Date.now()), addr(ctx.G('serviceProvider'))], authFn: sp, label: '9.4 change_milestone_status S (service provider G)' });
    if (!r.ok) throw new Error('mark S failed');
  });
  await step('9.n negatives on S (real failed transactions)', async () => {
    v3.neg1 = await passkeyNegative(ctx, { escrow: v3.S, P, keyDataHex, sign, tamper: 'wrong-challenge',
      label: '9n1 ON-CHAIN passkey signs the WRONG challenge (sha256(digest||"tampered")): approve_milestone(0) on S' });
    v3.neg2 = await passkeyNegative(ctx, { escrow: v3.S, P, keyDataHex, sign, tamper: 'tampered-clientdata',
      label: '9n2 ON-CHAIN valid passkey assertion, clientDataJSON origin altered after signing: approve_milestone(0) on S' });
    for (const n of [v3.neg1, v3.neg2]) if (n.ok) throw new Error('NEGATIVE UNEXPECTEDLY SUCCEEDED');
  });
  await step('9.5 approve + release S', async () => {
    const l = '9.5 approve_milestone(0) S: approver = passkey C';
    const r = await invoke({ source: ctx.relayer, contract: v3.S, fn: 'approve_milestone', args: [u32(0), addr(P)], authFn: passkeyAuth({ account: P, verifier: v3.latchVerifier, keyDataHex, sign, label: l, onAssertion }), label: l });
    if (!r.ok) throw new Error('approve S failed ' + JSON.stringify(r));
    await escrowAction(ctx, { action: 'release', kind: 'single', escrow: v3.S, P, keyDataHex, sign, tag: 'S', onAssertion });
    await balances(ctx, 'S after release', who(v3.S));
  });

  // ---------- multi-release ----------
  await step('9.2 multi-release escrow MR', async () => { v3.MR = await newEscrow(ctx, 'multi', P, 'MR'); });
  await step('9.3 fund MR', async () => { await escrowAction(ctx, { action: 'fund', kind: 'multi', escrow: v3.MR, P, keyDataHex, sign, tag: 'MR', onAssertion }); await balances(ctx, 'MR after fund', who(v3.MR)); });
  await step('9.5 mark + approve MR', async () => { await escrowAction(ctx, { action: 'approve', kind: 'multi', escrow: v3.MR, P, keyDataHex, sign, tag: 'MR', onAssertion }); });
  await step('9.6 release MR', async () => { await escrowAction(ctx, { action: 'release', kind: 'multi', escrow: v3.MR, P, keyDataHex, sign, tag: 'MR', onAssertion }); await balances(ctx, 'MR after release', who(v3.MR)); });

  record({ label: '9.x assertion summary (this process)', count: assertions.length, highSNormalized: assertions.filter((a) => a.highSNormalized).length, flagsSeen: [...new Set(assertions.map((a) => a.flags))] });
  console.log('\nV3', JSON.stringify({ ...v3, passkeyCredential: undefined, done: undefined }, null, 1));
  console.log('DONE');
} finally {
  await browser.close(); await close();
}
