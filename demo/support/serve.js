// serve.js — CDP Fetch interception for the MandateMart demo Chrome (port 9223).
// Serves /tmp/www for http://127.0.0.1:8000/*, proxies the local gateway
// http://127.0.0.1:3000/* through curl (Chrome blocks direct navigation to
// local addresses), and proxies https://testnet-explorer.hskchain.net/*
// through curl (server-side, works through the egress proxy Chrome cannot use).
const http = require('http');
const fs = require('fs');
const { execFile } = require('child_process');
function getJson(url) {
  return new Promise((resolve, reject) => {
    http.get(url, (r) => { let d = ''; r.on('data', (c) => d += c); r.on('end', () => resolve(JSON.parse(d))); }).on('error', reject);
  });
}
const CT = { '.html': 'text/html;charset=utf-8', '.css': 'text/css;charset=utf-8', '.js': 'text/javascript;charset=utf-8', '.mjs': 'text/javascript;charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.woff': 'font/woff', '.ttf': 'font/ttf', '.map': 'application/json' };
function contentType(path) {
  const m = path.match(/\.[a-z0-9]+$/i);
  return (m && CT[m[0].toLowerCase()]) || 'text/html;charset=utf-8';
}
function curlFetch(url, method, postDataB64, contentTypeHdr, maxTime) {
  return new Promise((resolve) => {
    const args = ['-s', '-L', '--max-time', String(maxTime || 60)];
    if (method && method !== 'GET') args.push('-X', method);
    if (contentTypeHdr) args.push('-H', 'Content-Type: ' + contentTypeHdr);
    if (postDataB64) {
      const buf = Buffer.from(postDataB64, 'base64');
      args.push('--data-binary', '@-');
      execFile('curl', args.concat([url]), { encoding: 'buffer', maxBuffer: 60 * 1024 * 1024, input: buf }, (err, stdout) => resolve(err ? null : stdout));
    } else {
      execFile('curl', args.concat([url]), { encoding: 'buffer', maxBuffer: 60 * 1024 * 1024 }, (err, stdout) => resolve(err ? null : stdout));
    }
  });
}
(async () => {
  const targets = await getJson('http://127.0.0.1:9223/json/list');
  const page = targets.find((t) => t.type === 'page');
  if (!page) { console.error('no page target'); process.exit(1); }
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  let id = 0; const pending = {};
  const send = (method, params = {}) => new Promise((resolve) => {
    const mid = ++id; pending[mid] = resolve;
    ws.send(JSON.stringify({ id: mid, method, params }));
  });
  async function handleFetch(p) {
    const req = p.request;
    try {
      const url = new URL(req.url);
      if (url.hostname === '127.0.0.1' && url.port === '8000') {
        const file = url.pathname === '/' ? '/tmp/www/index.html' : '/tmp/www' + decodeURIComponent(url.pathname);
        try {
          const data = fs.readFileSync(file);
          await send('Fetch.fulfillRequest', { requestId: p.requestId, responseCode: 200,
            responseHeaders: [{ name: 'Content-Type', value: contentType(file) }], body: data.toString('base64') });
        } catch (_) {
          await send('Fetch.fulfillRequest', { requestId: p.requestId, responseCode: 404,
            responseHeaders: [{ name: 'Content-Type', value: 'text/plain' }], body: Buffer.from('not found').toString('base64') });
        }
        return;
      }
      if ((url.hostname === '127.0.0.1' && url.port === '3000') || (url.hostname === 'localhost' && url.port === '3000')) {
        const proxied = 'http://127.0.0.1:3000' + url.pathname + url.search;
        const data = await curlFetch(proxied, req.method, req.postData,
          req.headers && (req.headers['Content-Type'] || req.headers['content-type']), 120);
        if (data === null) {
          await send('Fetch.fulfillRequest', { requestId: p.requestId, responseCode: 502,
            responseHeaders: [{ name: 'Content-Type', value: 'text/plain' }], body: Buffer.from('proxy fetch failed').toString('base64') });
        } else {
          await send('Fetch.fulfillRequest', { requestId: p.requestId, responseCode: 200,
            responseHeaders: [{ name: 'Content-Type', value: contentType(url.pathname) }], body: data.toString('base64') });
        }
        return;
      }
      if (url.hostname === 'testnet-explorer.hskchain.net') {
        const data = await curlFetch(req.url, req.method, req.postData,
          req.headers && (req.headers['Content-Type'] || req.headers['content-type']), 60);
        if (data === null) {
          await send('Fetch.fulfillRequest', { requestId: p.requestId, responseCode: 502,
            responseHeaders: [{ name: 'Content-Type', value: 'text/plain' }], body: Buffer.from('proxy fetch failed').toString('base64') });
        } else {
          // Blockscout's frontend rejects API payloads served as text/html.
          const ct = url.pathname.startsWith('/api/') ? 'application/json; charset=utf-8' : contentType(url.pathname);
          await send('Fetch.fulfillRequest', { requestId: p.requestId, responseCode: 200,
            responseHeaders: [{ name: 'Content-Type', value: ct }], body: data.toString('base64') });
        }
        console.log('proxied-explorer', req.method, req.url, '->', data ? data.length : 'FAIL');
        return;
      }
      await send('Fetch.continueRequest', { requestId: p.requestId });
    } catch (e) {
      console.error('fetch handler error', e.message);
      try { await send('Fetch.continueRequest', { requestId: p.requestId }); } catch (_) {}
    }
  }
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && pending[m.id]) { pending[m.id](m.result); delete pending[m.id]; }
    else if (m.method === 'Fetch.requestPaused') { handleFetch(m.params); }
  };
  ws.onopen = async () => {
    await send('Fetch.enable', { patterns: [
      { urlPattern: 'http://127.0.0.1:8000/*', requestStage: 'Request' },
      { urlPattern: 'http://127.0.0.1:3000/*', requestStage: 'Request' },
      { urlPattern: 'http://localhost:3000/*', requestStage: 'Request' },
      { urlPattern: 'https://testnet-explorer.hskchain.net/*', requestStage: 'Request' },
    ] });
    await send('Page.enable');
    await send('Page.navigate', { url: 'http://127.0.0.1:8000/' });
    console.log('serve ON (9223): local cards + gateway proxy + explorer proxy');
  };
  ws.onerror = (e) => { console.error('ws error', e.message); };
})();
