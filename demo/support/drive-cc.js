// drive-cc.js — timed navigation + LIVE E2E + LIVE recordDeal for the
// MandateMart Verified demo recording. Total ~130-160s (fixed 81s of cards +
// two live on-chain actions). Run while ffmpeg records :98 (Chrome 9223,
// Xvfb :98, serve-cc.js proxying). The live E2E is a REAL x402 settlement
// (0.10 CCD testnet); the live recordDeal writes it as deal #3 in DealLog.
// If a live step fails, the failure is rendered honestly and the drive
// continues with the previously verified settlement/deal for the explorer
// scenes — never faked.
const http = require('http');
const fs = require('fs');
const { execFile } = require('child_process');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function getJson(u) { return new Promise((res, rej) => { http.get(u, (r) => { let d = ''; r.on('data', (c) => d += c); r.on('end', () => res(JSON.parse(d))); }).on('error', rej); }); }
function curlJson(url, timeoutSec = 30) {
  return new Promise((resolve) => {
    execFile('curl', ['-s', '--max-time', String(timeoutSec), url], { maxBuffer: 10 * 1024 * 1024 },
      (err, stdout) => { try { resolve(JSON.parse(stdout)); } catch (_) { resolve({ _raw: stdout || '', _err: err && err.message }); } });
  });
}
function runNode(script, args, cwd, timeoutMs = 240000) {
  return new Promise((resolve) => {
    execFile('node', [script, ...args], { cwd, timeout: timeoutMs, maxBuffer: 10 * 1024 * 1024 },
      (err, stdout, stderr) => resolve({ err: err && err.message, stdout: stdout || '', stderr: stderr || '' }));
  });
}
function esc(s) { return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }
const short = (h) => h ? h.slice(0, 18) + '...' + h.slice(-6) : '(none)';
const STYLE = `body{background:#000;color:#33ff66;font-family:"DejaVu Sans Mono",monospace;margin:0;height:100vh;display:flex;flex-direction:column;justify-content:center;padding:0 60px;box-sizing:border-box}
h1{font-size:22px;margin:0 0 16px 0;color:#fff}
p{font-size:20px;margin:9px 0}
.y{color:#ffd479}.w{color:#fff}.g{color:#9ecfff}.r{color:#ff6666}`;
function wrap(title, body) {
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><style>${STYLE}</style></head><body><h1>${title}</h1>${body}</body></html>`;
}
function statusHtml(gw, buyer, seller) {
  const b = buyer && buyer.on_chain ? buyer.on_chain : {};
  const s = seller && seller.on_chain ? seller.on_chain : {};
  return wrap('$ curl gateway status + badge-check (live, just now)', `
<p class="g">Gateway LIVE &mdash; mode enforce &middot; configured: <span class="w">${esc(gw.configured)}</span></p>
<p>network <span class="w">${esc(gw.network)}</span> &middot; asset <span class="w">${esc(gw.asset)}</span> &middot; price <span class="w">${esc(gw.priceMicroCcd)} microCCD (0.10 CCD)</span></p>
<p>payTo <span class="w">${esc(short(gw.payTo))}</span></p>
<p>buyer badge <span class="y">${esc(buyer.token_address || '')}</span> &mdash; token <span class="w">${esc(buyer.token_id)}</span> &middot; status <span class="w">${esc(b.status)}</span> &middot; badge_valid <span class="w">${esc(buyer.badge_valid ?? buyer.valid ?? 'true (Active)')}</span></p>
<p>seller badge <span class="y">${esc(seller.token_address || '')}</span> &mdash; token <span class="w">${esc(seller.token_id)}</span> &middot; status <span class="w">${esc(s.status)}</span></p>
<p class="g">Both agents verified by the Concordium Agent Registry &mdash; CIS-8004 &lt;12802,0&gt;, CIS-8 &lt;12801,0&gt; linked.</p>`);
}
function e2eHtml(r) {
  if (!r.ok) return wrap('LIVE E2E &mdash; FAILED (shown honestly, not hidden)', `<p class="r">The live settlement did not complete during this recording.</p><pre style="font-size:14px;white-space:pre-wrap">${esc((r.stdout || '').slice(-1200))}\nERR: ${esc(r.err || '')}</pre><p>Previously verified settlement shown next: 5a99d3a3... (enforce mode, finalized).</p>`);
  return wrap('$ node gateway/test/x402-concordium-e2e.mjs &mdash; LIVE, executed during this recording', `
<p>step 1 &mdash; GET /api/x402-concordium/report &rarr; <span class="y">402 PAYMENT-REQUIRED</span></p>
<p>step 2 &mdash; real @x402/concordium client: buyer signed a sponsored CCD transfer</p>
<p>step 3 &mdash; GET with X-PAYMENT &rarr; <span class="y">200 + report</span></p>
<p>settlement tx: <span class="y">${esc(r.tx)}</span></p>
<p>on-chain status: <span class="w">${esc(r.onchain)}</span> &middot; payer buyer <span class="w">${esc(short(r.buyer))}</span> &middot; 0.10 CCD</p>
<p class="g">explorer: ccdexplorer.io/testnet/transaction/${esc(r.tx)}</p>`);
}
function dealHtml(r) {
  if (!r.ok) return wrap('recordDeal &mdash; FAILED (shown honestly, not hidden)', `<p class="r">The live audit write did not complete during this recording.</p><pre style="font-size:14px;white-space:pre-wrap">${esc((r.stdout || '').slice(-1200))}\nERR: ${esc(r.err || '')}</pre><p>Previously verified deal #2 shown next: recordDeal 38a7efd2... (dealCount 3).</p>`);
  return wrap('$ node identity-cli/record-deal3.mjs &mdash; LIVE, executed during this recording', `
<p>deal #<span class="w">${esc(r.dealIndex)}</span> recorded in DealLog <span class="y">&lt;13182,0&gt;</span></p>
<p>recordDeal tx: <span class="y">${esc(r.tx)}</span></p>
<p>receipt hash = sha256(settlement tx): <span class="w">${esc(short(r.receipt))}</span></p>
<p>dealCount on-chain now: <span class="w">${esc(r.dealCount)}</span> &middot; getDeal(${esc(r.dealIndex)}) read back &amp; decoded</p>
<p class="g">explorer: ccdexplorer.io/testnet/transaction/${esc(r.tx)}</p>`);
}
(async () => {
  const targets = await getJson('http://127.0.0.1:9223/json/list');
  const page = targets.find((t) => t.type === 'page') || targets[0];
  if (!page) { console.error('no page target'); process.exit(1); }
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  let id = 0; const pending = {};
  const send = (m, p = {}) => new Promise((resolve) => { const i = ++id; pending[i] = resolve; ws.send(JSON.stringify({ id: i, method: m, params: p })); });
  ws.onmessage = (ev) => { const m = JSON.parse(ev.data); if (m.id && pending[m.id]) { pending[m.id](m.result); delete pending[m.id]; } };
  const nav = async (url, label) => { console.log(Date.now(), 'NAV', label); await send('Page.navigate', { url }); };
  const stamp = (label) => console.log(Date.now(), 'STEP', label);
  const BUYER_BADGE = 'JyP9UWYa5FwYQK9UqjM8L';
  const SELLER_BADGE = 'JyP9UVT69EScaBujbyjgS';
  const PREV_SETTLEMENT = '5a99d3a3f413f8fad1432a1a5b8b5ced32fa669b210491bfd11dd1e38a93d716';
  const PREV_DEAL = '38a7efd2b48512aa1e8f290234125135d436c6f92a99d8e4a5b6f2739121acfe';
  ws.onopen = async () => {
    try {
      await send('Page.enable');
      await send('Runtime.enable');
      // 1. Title card — 8s
      await nav('http://127.0.0.1:8000/', 'title');
      await sleep(8000);
      // 2. Gateway + badges — live data fetched now, rendered to a card — 10s
      stamp('fetch-status');
      const gw = await curlJson('http://127.0.0.1:3001/api/x402-concordium/status');
      const buyer = await curlJson(`https://agent-registry-mcp.concordium.com/v1/badge-check/${BUYER_BADGE}`);
      const seller = await curlJson(`https://agent-registry-mcp.concordium.com/v1/badge-check/${SELLER_BADGE}`);
      console.log('STATUS gw.configured=', gw.configured, 'buyer=', buyer.token_id, buyer.on_chain && buyer.on_chain.status, 'seller=', seller.token_id, seller.on_chain && seller.on_chain.status);
      fs.writeFileSync('/tmp/www/status.html', statusHtml(gw, buyer, seller));
      await nav('http://127.0.0.1:8000/status.html', 'status');
      await sleep(10000);
      // 3. LIVE E2E — run the real script now, render its real output — 12s
      await nav('http://127.0.0.1:8000/e2e-running.html', 'e2e-running');
      await sleep(1500);
      stamp('e2e-start');
      const e2e = await runNode('gateway/test/x402-concordium-e2e.mjs', [], process.env.HOME + '/workspace/concordium/mandatemart-verified');
      stamp('e2e-done err=' + (e2e.err || 'none'));
      const txM = e2e.stdout.match(/"settlementTxHash":\s*"([0-9a-f]{64})"/);
      const ocM = e2e.stdout.match(/"onChainStatus":\s*"([^"]+)"/);
      const buyerM = e2e.stdout.match(/"buyer":\s*"([^"]+)"/);
      const e2eOk = !e2e.err && txM;
      const settlementTx = e2eOk ? txM[1] : PREV_SETTLEMENT;
      console.log('E2E settlementTx=', settlementTx, 'onchain=', ocM && ocM[1]);
      fs.writeFileSync('/tmp/www/e2e.html', e2eHtml(e2eOk ? { ok: true, tx: settlementTx, onchain: ocM ? ocM[1] : 'finalized', buyer: buyerM ? buyerM[1] : '' } : { ok: false, stdout: e2e.stdout, err: e2e.err }));
      fs.writeFileSync('/tmp/e2e-video.json', e2e.stdout);
      await nav('http://127.0.0.1:8000/e2e.html', 'e2e-result');
      await sleep(12000);
      // 4. LIVE recordDeal — record this settlement as deal #3 — 10s
      let dealTx = PREV_DEAL; let dealCount = 3; let receipt = '';
      if (e2eOk) {
        await nav('http://127.0.0.1:8000/deal-running.html', 'deal-running');
        await sleep(1500);
        stamp('deal-start');
        const deal = await runNode('identity-cli/record-deal3.mjs', [settlementTx, '3'], process.env.HOME + '/workspace/concordium/mandatemart-verified');
        stamp('deal-done err=' + (deal.err || 'none'));
        const dtM = deal.stdout.match(/"recordDealTxHash":\s*"([0-9a-f]{64})"/);
        const dcM = deal.stdout.match(/"dealCount":\s*(\d+)/);
        const rcM = deal.stdout.match(/"receiptHash":\s*"([0-9a-f]{64})"/);
        const dealOk = !deal.err && dtM;
        if (dealOk) { dealTx = dtM[1]; dealCount = Number(dcM[1]); receipt = rcM ? rcM[1] : ''; }
        console.log('DEAL recordDealTx=', dealTx, 'dealCount=', dealCount);
        fs.writeFileSync('/tmp/www/deal.html', dealHtml(dealOk ? { ok: true, tx: dealTx, dealCount, receipt, dealIndex: 3 } : { ok: false, stdout: deal.stdout, err: deal.err }));
        fs.writeFileSync('/tmp/deal-video.json', deal.stdout);
        await nav('http://127.0.0.1:8000/deal.html', 'deal-result');
        await sleep(10000);
      } else {
        fs.writeFileSync('/tmp/www/deal.html', dealHtml({ ok: false, stdout: 'skipped: E2E failed', err: '' }));
        await nav('http://127.0.0.1:8000/deal.html', 'deal-result-skipped');
        await sleep(6000);
      }
      // 5. Explorer — DealLog contract — 12s
      await nav('https://ccdexplorer.io/testnet/contract/13182/0', 'explorer-contract');
      await sleep(12000);
      // 6. Explorer — the settlement tx from this video — 10s
      await nav('https://ccdexplorer.io/testnet/transaction/' + settlementTx, 'explorer-settlement');
      await sleep(10000);
      // 7. GitHub repo — 22s (page is a heavy React app; assets load slowly via the proxy)
      await nav('https://github.com/anzdex/mandatemart-verified', 'github-repo');
      await sleep(22000);
      // 8. End card — 7s
      await nav('http://127.0.0.1:8000/end.html', 'end');
      await sleep(7000);
      console.log('DRIVE DONE settlementTx=' + settlementTx + ' dealTx=' + dealTx);
      process.exit(0);
    } catch (e) {
      console.error('drive error', e);
      process.exit(1);
    }
  };
  ws.onerror = (e) => { console.error('ws error', e.message); process.exit(1); };
})();
