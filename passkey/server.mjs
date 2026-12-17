// Local-only server for docs/passkey-device.html: repeat the passkey approval with a real device (Touch ID, phone, security key).
// Usage, from the repo root after run.mjs, run2.mjs and run3.mjs:   node passkey/server.mjs   then open http://localhost:8787/
// Binds to 127.0.0.1 only. WebAuthn treats http://localhost as a secure context, so no TLS is needed. Testnet only.
import http from 'node:http';
import fs from 'node:fs';
import crypto from 'node:crypto';
import { record } from '../lib.mjs';
import { context, ensureLatchContracts, deployPasskeyAccount, newEscrow, escrowAction } from './core.mjs';

const PAGE = new URL('../docs/passkey-device.html', import.meta.url).pathname;
const jobs = new Map();

function startJob(run) {
  const job = { id: crypto.randomUUID(), pending: null, notify: null };
  const wake = () => { const n = job.notify; job.notify = null; n?.(); };
  const sign = (digest, info) => new Promise((resolve) => { job.pending = { digestHex: digest.toString('hex'), label: info.label, resolve }; wake(); });
  run(sign).then((r) => { job.result = r; wake(); }, (e) => { job.error = String(e.message || e); wake(); });
  jobs.set(job.id, job); return job;
}
async function nextEvent(job) {
  while (!job.pending && job.result === undefined && job.error === undefined) await new Promise((r) => { job.notify = r; });
  if (job.pending) return { job: job.id, digestHex: job.pending.digestHex, label: job.pending.label };
  jobs.delete(job.id);
  if (job.error) throw new Error(job.error);
  return { results: job.result };
}

export async function startServer({ port = 8787, ctx = context() } = {}) {
  await ensureLatchContracts(ctx);
  const api = {
    '/api/account': async (b) => ({ account: await deployPasskeyAccount(ctx, b.keyDataHex, { tag: b.tag || 'device' }) }),
    '/api/escrow': async (b) => ({ escrow: await newEscrow(ctx, b.kind === 'multi' ? 'multi' : 'single', b.account, b.tag || 'device') }),
    '/api/action': async (b) => nextEvent(startJob((sign) => escrowAction(ctx, { action: b.action, kind: b.kind, escrow: b.escrow, P: b.account, keyDataHex: b.keyDataHex, sign, tag: b.tag || 'device',
      onAssertion: (a) => record({ label: 'webauthn assertion (device page)', ...a }) }))),
    '/api/sign': async (b) => { const job = jobs.get(b.job); if (!job?.pending) throw new Error('no pending signature for this job'); const p = job.pending; job.pending = null; p.resolve(b.assertion); return nextEvent(job); },
  };
  const srv = http.createServer(async (req, res) => {
    const send = (code, type, body) => { res.writeHead(code, { 'content-type': type, 'cache-control': 'no-store' }); res.end(body); };
    try {
      if (req.method === 'GET' && (req.url === '/' || req.url === '/passkey-device.html')) return send(200, 'text/html; charset=utf-8', fs.readFileSync(PAGE));
      const h = api[req.url];
      if (req.method !== 'POST' || !h) return send(404, 'application/json', '{"error":"not found"}');
      let raw = ''; for await (const c of req) raw += c;
      send(200, 'application/json', JSON.stringify(await h(JSON.parse(raw || '{}'))));
    } catch (e) { send(500, 'application/json', JSON.stringify({ error: String(e.message || e) })); }
  });
  await new Promise((r) => srv.listen(port, '127.0.0.1', r));
  return { url: 'http://localhost:' + port + '/', close: () => new Promise((r) => srv.close(r)), ctx };
}

if (import.meta.url === 'file://' + process.argv[1]) {
  const { url } = await startServer({ port: Number(process.env.PORT || 8787) });
  console.log('Open ' + url + ' in Chrome or Safari on this machine. Ctrl+C to stop.');
}
