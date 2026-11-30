// drive.js — timed navigation + LIVE buy for the MandateMart demo recording.
// Total ~105s. Run while ffmpeg records :98 (Chrome 9223, Xvfb :98).
// The live buy is a REAL curl POST to the gateway during the recording;
// its real response is rendered to /tmp/www/live.html and shown on screen.
const http = require('http');
const fs = require('fs');
const { execFile } = require('child_process');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function getJson(u) { return new Promise((res, rej) => { http.get(u, (r) => { let d = ''; r.on('data', (c) => d += c); r.on('end', () => res(JSON.parse(d))); }).on('error', rej); }); }
const BUY_ADDR = '0xcFe4f9aAE2B99E6F7e3299e0702c82781046510c';
const EXPLORER = 'https://testnet-explorer.hskchain.net/tx/';
function runBuy() {
  return new Promise((resolve) => {
    execFile('curl', ['-s', '-m', '60', '-X', 'POST', 'http://127.0.0.1:3000/api/buy',
      '-H', 'Content-Type: application/json', '-d', JSON.stringify({ address: BUY_ADDR })],
      { maxBuffer: 10 * 1024 * 1024 }, (err, stdout) => resolve({ err: err && err.message, stdout }));
  });
}
function esc(s) { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }
function liveHtml(d) {
  const short = (h) => h ? h.slice(0, 18) + '...' + h.slice(-6) : '(none)';
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><style>
body{background:#000;color:#33ff66;font-family:"DejaVu Sans Mono",monospace;margin:0;height:100vh;display:flex;flex-direction:column;justify-content:center;padding:0 60px;box-sizing:border-box}
h1{font-size:22px;margin:0 0 16px 0;color:#fff}
p{font-size:20px;margin:9px 0}
.y{color:#ffd479}.w{color:#fff}.g{color:#9ecfff}
</style></head><body>
<h1>$ curl -s -X POST http://127.0.0.1:3000/api/buy -d '{"address":"${BUY_ADDR.slice(0, 10)}..."}'</h1>
<p class="g">LIVE BUY on HSK testnet (chain 133) &mdash; executed during this recording</p>
<p>receipt_id: <span class="y">${esc(d.receipt_id)}</span> &nbsp; cart_mandate_id: <span class="w">${esc(short(d.cart_mandate_id))}</span></p>
<p>cart mandate: <span class="w">${esc(short(d.cart_mandate_hash))}</span> (EIP-712, seller-signed)</p>
<p>payment mandate: <span class="w">${esc(short(d.payment_mandate_hash))}</span> (EIP-3009, buyer-signed)</p>
<p>payment_tx: <span class="y">${esc(d.payment_tx_hash || '')}</span></p>
<p>receipt_tx: <span class="y">${esc(d.receipt_tx_hash || '')}</span></p>
<p>report: balance <span class="w">${esc(d.report ? d.report.balanceHsk : '')} HSK</span>, tx count <span class="w">${esc(d.report ? d.report.transactionCount : '')}</span> &middot; 0.10 mUSDC paid</p>
<p>policy: spent today <span class="w">${esc(d.policy ? d.policy.spentToday : '')} / ${esc(d.policy ? d.policy.maxPerDay : '')}</span> (base units, 6 decimals)</p>
<p class="g">explorer: testnet-explorer.hskchain.net/tx/${esc(d.payment_tx_hash || '')}</p>
</body></html>`;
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
  const evalJs = async (expr) => { const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true }); return r && r.result ? r.result.value : undefined; };
  const stamp = (label) => console.log(Date.now(), 'STEP', label);
  ws.onopen = async () => {
    try {
      await send('Page.enable');
      await send('Runtime.enable');
      // 1. Title card — 8s
      await nav('http://127.0.0.1:8000/', 'title');
      await sleep(8000);
      // 2. Repo tour — top 7s, scroll to code 7s
      await nav('http://127.0.0.1:8000/repo.html', 'repo-top');
      await sleep(7000);
      await evalJs('window.scrollTo({top: document.body.scrollHeight, behavior: "smooth"})');
      await sleep(7000);
      // 3. Live gateway UI — status + HSP badge 6s, then ledger 5s
      await nav('http://127.0.0.1:3000/', 'ui-status');
      await sleep(6000);
      await evalJs('document.getElementById("ledger").scrollIntoView({behavior:"smooth", block:"start"})');
      await sleep(5000);
      // 4. LIVE BUY — show running card, run real curl, render real output
      await nav('http://127.0.0.1:8000/live-running.html', 'buy-running');
      await sleep(2000);
      stamp('buy-start');
      const { err, stdout } = await runBuy();
      stamp('buy-done err=' + (err || 'none'));
      let d = {};
      try { d = JSON.parse(stdout); } catch (e) { d = { raw: stdout, parseError: String(e) }; }
      fs.writeFileSync('/tmp/www/live.html', d.receipt_id ? liveHtml(d) : `<!DOCTYPE html><html><head><meta charset="utf-8"><style>body{background:#000;color:#ff6666;font-family:monospace;padding:60px;font-size:20px}</style></head><body><h1>BUY FAILED — raw output shown, not hidden</h1><pre>${esc(stdout || '')}\nERR: ${esc(err || '')}</pre></body></html>`);
      fs.writeFileSync('/tmp/buy2.json', stdout || '');
      console.log('BUY receipt_id=', d.receipt_id, 'payment_tx=', d.payment_tx_hash, 'receipt_tx=', d.receipt_tx_hash);
      await nav('http://127.0.0.1:8000/live.html', 'buy-result');
      await sleep(12000);
      // 5. UI ledger — refresh, show receipt #3
      await nav('http://127.0.0.1:3000/', 'ui-ledger');
      await sleep(5000);
      await evalJs('document.getElementById("refresh-ledger").click()');
      await sleep(2000);
      await evalJs('document.getElementById("ledger").scrollIntoView({behavior:"smooth", block:"start"})');
      await sleep(7000);
      // 6. Explorer — payment tx on Blockscout (needs ~30s to hydrate via proxy)
      if (d.payment_tx_hash) {
        await nav(EXPLORER + d.payment_tx_hash, 'explorer-tx');
        await sleep(30000);
      } else {
        stamp('skip-explorer-no-tx');
        await sleep(4000);
      }
      // 7. End card — 8s
      await nav('http://127.0.0.1:8000/end.html', 'end');
      await sleep(8000);
      console.log('DRIVE DONE');
      process.exit(0);
    } catch (e) {
      console.error('drive error', e);
      process.exit(1);
    }
  };
  ws.onerror = (e) => { console.error('ws error', e.message); process.exit(1); };
})();
