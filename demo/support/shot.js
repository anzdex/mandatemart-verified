// shot.js <url> <outfile> [waitMs] — navigate via CDP, wait, screenshot.
const http = require('http');
const fs = require('fs');
const [url, out, waitMs = 4000] = process.argv.slice(2);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function getJson(u) { return new Promise((res, rej) => { http.get(u, (r) => { let d = ''; r.on('data', (c) => d += c); r.on('end', () => res(JSON.parse(d))); }).on('error', rej); }); }
(async () => {
  const targets = await getJson('http://127.0.0.1:9223/json/list');
  const page = targets.find((t) => t.type === 'page');
  if (!page) { console.error('no page target'); process.exit(1); }
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  let id = 0; const pending = {};
  const send = (m, p = {}) => new Promise((resolve) => { const i = ++id; pending[i] = resolve; ws.send(JSON.stringify({ id: i, method: m, params: p })); });
  ws.onmessage = (ev) => { const m = JSON.parse(ev.data); if (m.id && pending[m.id]) { pending[m.id](m.result); delete pending[m.id]; } };
  ws.onopen = async () => {
    await send('Page.enable');
    await send('Page.navigate', { url });
    await sleep(Number(waitMs));
    const shot = await send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(out, Buffer.from(shot.data, 'base64'));
    console.log('saved', out);
    process.exit(0);
  };
  ws.onerror = (e) => { console.error('ws error', e.message); process.exit(1); };
})();
