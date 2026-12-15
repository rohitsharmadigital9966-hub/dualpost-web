// DualPost Slot Runner: local server for Channel Slots. Listens on 127.0.0.1 only. Start: node runner.js
'use strict';
const http = require('http');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const S = require('./slots');
const B = require('./browser');
const VERSION = '0.6.0-beta';
// 0.6.0: Community post, Channel Art (banner) and Copyright claims refresh also run in the slot (switch + channel ID check)
// 0.5.1: 'Studio kholo' opens through the channel's pageid sign-in link (no 'Oops, no permission'); health learns pageid
// 0.5.0: one Gmail login for all channels (shared profile + channel switcher)
// 0.4.0: DualPost Studio PC - the tool itself is served from ./web at http://localhost:PORT/ and opened as a Chrome app window
const BETA_URL = 'https://rohitsharmadigital9966-hub.github.io/dualpost-web/beta/';
const { exec } = require('child_process');
const PORT = Number(process.env.DP_PORT || 47321);
const ORIGINS = ['http://localhost:' + (process.env.DP_PORT || 47321), 'http://127.0.0.1:' + (process.env.DP_PORT || 47321), 'https://rohitsharmadigital9966-hub.github.io', 'http://localhost:8080', 'http://127.0.0.1:8080'];

// pairing token: created once, the user pastes it into the tool (Settings > Channel Slots)
const TOKEN_FILE = path.join(S.BASE, 'token.txt');
let TOKEN; try { TOKEN = fs.readFileSync(TOKEN_FILE, 'utf8').trim(); } catch (_) { TOKEN = crypto.randomBytes(12).toString('hex'); fs.writeFileSync(TOKEN_FILE, TOKEN); }

// 0.2.0 auto pairing: until the tool has used the token once, open the beta tool with the token in the #hash (never sent to any server)
const PAIRED_FILE = path.join(S.BASE, 'paired.txt');
const isPaired = () => fs.existsSync(PAIRED_FILE);
const WEB = path.join(__dirname, 'web');
const HAS_WEB = fs.existsSync(path.join(WEB, 'index.html'));
const APP_URL = 'http://localhost:' + PORT + '/';
function openTool() {
  if (HAS_WEB && !process.env.DP_NO_OPEN) {
    try { const p = require('child_process').spawn(S.chromePath(), ['--app=' + APP_URL, '--window-size=1400,900'], { detached: true, stdio: 'ignore' }); p.on('error', () => {}); p.unref(); } catch (_) { exec(process.platform === 'win32' ? `start "" "${APP_URL}"` : `xdg-open "${APP_URL}"`, () => {}); }
    return;
  }
  const url = BETA_URL + '#dpslot=' + TOKEN;
  if (process.env.DP_NO_OPEN) return;
  // 0.3.0: open in the user's own Google Chrome (normal profile), not the Windows default browser
  try { const p = require('child_process').spawn(S.chromePath(), [url], { detached: true, stdio: 'ignore' }); p.on('error', fallback); p.unref(); return; } catch (_) { fallback(); }
  function fallback() { const cmd = process.platform === 'win32' ? `start "" "${url}"` : process.platform === 'darwin' ? `open "${url}"` : `xdg-open "${url}"`; exec(cmd, () => {}); }
}
// 0.2.0 auto check: user closed the login window -> verify the slot (Studio on this channel?) and mark it ready, no "Ho gaya" needed
const autoChecks = new Map(); // channelId -> { at, running, ok, reason }
function autoCheck(id, single) {
  const prev = autoChecks.get(id); if (prev && prev.running) return;
  autoChecks.set(id, { at: new Date().toISOString(), running: true });
  setTimeout(async () => {
    try {
      const r = await withSlot(id, () => B.health(id));
      if (r.ok) S.put(id, { status: 'ready', readyAt: new Date().toISOString() });
      autoChecks.set(id, { at: new Date().toISOString(), running: false, ok: !!r.ok, reason: r.reason || '' });
      console.log(`[auto check] ${id}: ${r.ok ? 'READY' : 'fail: ' + r.reason}`);
      // 0.5.0: one Gmail login serves every channel -> check the other channels too
      if (S.shared() && !single && r.loginOk) for (const x of S.list()) if (x.channelId !== id && x.status !== 'ready') autoCheck(x.channelId, true);
    } catch (e) { autoChecks.set(id, { at: new Date().toISOString(), running: false, ok: false, reason: String(e.message || e) }); }
  }, 1500);
}
// 0.5.0: shared login: if the Gmail is already logged in (any slot ready), no window, just check this channel. force = open window anyway.
const openLogin = (id, url, force) => {
  if (S.shared() && !force && S.list().some((x) => x.status === 'ready' && x.channelId !== id)) { autoCheck(id); return { checking: true }; }
  return S.openLogin(id, url, autoCheck);
};

// global concurrency (default 1): one slot at a time, plus a lock per slot
let running = 0; const waiters = []; const busy = new Set();
const acquire = () => new Promise((res) => { const go = () => { const n = Math.max(1, Number(S.settings().concurrency) || 1); if (running < n) { running++; res(); } else waiters.push(go); }; go(); });
const release = () => { running--; const w = waiters.shift(); if (w) w(); };
async function withSlot(id, fn) { if (busy.has(id)) throw Object.assign(new Error('Slot abhi busy hai'), { code: 409 }); busy.add(id); await acquire(); try { return await fn(); } finally { release(); busy.delete(id); } }

const view = (s) => s && ({ channelId: s.channelId, title: s.title, email: s.email, status: s.status, createdAt: s.createdAt, readyAt: s.readyAt, lastCheck: s.lastCheck, sizeMB: s.sizeMB, lastRamMB: s.lastRamMB, clonedFrom: s.clonedFrom || '', busy: busy.has(s.channelId), loginOpen: S.loginOpen(s.channelId), autoCheck: autoChecks.get(s.channelId) || null });

async function body(req) { let b = ''; for await (const c of req) { b += c; if (b.length > 40e6) throw new Error('too big'); } return b ? JSON.parse(b) : {}; }

const server = http.createServer(async (req, res) => {
  const origin = req.headers.origin || '';
  const allow = ORIGINS.includes(origin) ? origin : '';
  const send = (code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json', ...(allow ? { 'Access-Control-Allow-Origin': allow, Vary: 'Origin' } : {}) }); res.end(JSON.stringify(obj)); };
  if (req.method === 'OPTIONS') {
    res.writeHead(204, { ...(allow ? { 'Access-Control-Allow-Origin': allow } : {}), 'Access-Control-Allow-Methods': 'GET,POST,DELETE', 'Access-Control-Allow-Headers': 'Content-Type,X-DP-Token', 'Access-Control-Allow-Private-Network': 'true', 'Access-Control-Max-Age': '600', Vary: 'Origin' });
    return res.end();
  }
  if (origin && !allow) return send(403, { error: 'origin not allowed' });
  const u = new URL(req.url, 'http://127.0.0.1');
  // 0.4.0: serve the PC tool (only to localhost Host headers, blocks DNS-rebinding pages)
  if (HAS_WEB && req.method === 'GET' && !/^\/(health|slots|settings)(\/|$)/.test(u.pathname)) {
    const host = String(req.headers.host || '').toLowerCase();
    if (host !== 'localhost:' + PORT && host !== '127.0.0.1:' + PORT) { res.writeHead(403); return res.end('forbidden'); }
    let f = decodeURIComponent(u.pathname); if (f.endsWith('/')) f += 'index.html';
    const full = path.normalize(path.join(WEB, f));
    if (!full.startsWith(WEB + path.sep) && full !== WEB) { res.writeHead(403); return res.end(); }
    fs.readFile(full, (err, data) => {
      if (err) { res.writeHead(404); return res.end('not found'); }
      const ext = path.extname(full).toLowerCase();
      const type = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.zip': 'application/zip' }[ext] || 'application/octet-stream';
      if (ext === '.html') data = Buffer.from(String(data).replace('</head>', `<meta name="dp-slot-token" content="${TOKEN}"><meta name="dp-pc" content="${VERSION}"></head>`));
      res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-cache' }); res.end(data);
    });
    return;
  }
  if (u.pathname === '/health') return send(200, { ok: true, app: 'dualpost-slot-runner', version: VERSION, paired: req.headers['x-dp-token'] === TOKEN });
  if (req.headers['x-dp-token'] !== TOKEN) return send(401, { error: 'Token galat hai. Runner window mein jo token dikh raha hai wo tool mein daalo.' });
  if (!isPaired()) { try { fs.writeFileSync(PAIRED_FILE, new Date().toISOString()); } catch (_) {} }
  try {
    const m = u.pathname.match(/^\/slots(?:\/([^/]+)(?:\/(\w+))?)?$/);
    if (u.pathname === '/shutdown' && req.method === 'POST') { send(200, { ok: true }); setTimeout(() => process.exit(0), 300); return; }
    if (u.pathname === '/open-tool' && req.method === 'POST') { openTool(); return send(200, { ok: true }); }
    if (u.pathname === '/settings') return send(200, req.method === 'POST' ? S.setSettings(await body(req)) : S.settings());
    if (u.pathname === '/resume' && req.method === 'POST') { B.resume(); return send(200, { ok: true }); }
    if (!m) return send(404, { error: 'not found' });
    const [, id, act] = m;
    if (!id && req.method === 'GET') return send(200, { slots: S.list().map(view), paused: B.paused() });
    if (!id && req.method === 'POST') { const b = await body(req); const s = S.create(b); if (b.cloneFrom) S.cloneLogin(b.cloneFrom, s.channelId); openLogin(s.channelId); return send(200, view(S.get(s.channelId))); }
    if (!S.get(id)) return send(404, { error: 'Slot nahi mila' });
    if (!act && req.method === 'DELETE') { S.closeLogin(id); await B.close(id); S.remove(id); return send(200, { ok: true }); }
    if (/^(login|done|check|studio)$/.test(act) && req.method === 'POST') B.resume();
    if (act === 'login' && req.method === 'POST') { const b = await body(req).catch(() => ({})); openLogin(id, null, !!(b && b.force)); return send(200, view(S.get(id))); }
    if (act === 'done' && req.method === 'POST') { const r = await withSlot(id, () => B.health(id)); if (r.ok) S.put(id, { status: 'ready', readyAt: new Date().toISOString() }); return send(200, { ...r, slot: view(S.get(id)) }); }
    if (act === 'check' && req.method === 'POST') return send(200, await withSlot(id, () => B.health(id)));
    if (act === 'ext' && req.method === 'POST') { const b = await body(req); try { return send(200, { ok: true, value: await B.extOp(id, b) }); } catch (e) { return send(200, { ok: false, error: String(e.message || e) }); } }
    if (act === 'studio' && req.method === 'POST') { await B.openStudio(id); return send(200, { ok: true }); }
    if (act === 'run' && req.method === 'POST') { const b = await body(req); const steps = (b.steps || []).filter((x) => x && x.op && (x.videoId || /^studio-(community|banner)$/.test(x.op))); return send(200, { results: await withSlot(id, () => B.runSlot(id, steps, { keepOpen: b.keepOpen !== false && !steps.every((x) => /^studio-(community|banner|rights-read)$/.test(x.op)) })) }); }
    return send(404, { error: 'not found' });
  } catch (e) { return send(e.code === 409 ? 409 : 500, { error: String(e.message || e) }); }
});
try { process.title = 'DualPost Slot Runner ' + VERSION; } catch (_) {}
// 0.3.0: already running (desktop icon clicked twice)? just open the tool and quit
server.on('error', (e) => {
  if (e.code !== 'EADDRINUSE') { console.error(e); process.exit(1); }
  http.get({ host: '127.0.0.1', port: PORT, path: '/health' }, (r) => { let b = ''; r.on('data', (c) => (b += c)); r.on('end', () => { if (/dualpost-slot-runner/.test(b)) { console.log('DualPost Slot Runner pehle se chal raha hai. Tool khol raha hoon.'); openTool(); } else console.log('Port ' + PORT + ' koi aur app use kar raha hai.'); setTimeout(() => process.exit(0), 1500); }); }).on('error', () => process.exit(1));
});
server.listen(PORT, '127.0.0.1', () => {
  console.log(`DualPost Slot Runner ${VERSION} chal raha hai: http://127.0.0.1:${PORT}`);
  console.log(`Tool mein ye token daalo: ${TOKEN}`);
  console.log(`Slots folder: ${S.SLOT_DIR}`);
  console.log('Ye window khuli rakho. Band karne par slots ka kaam ruk jayega.');
  if (HAS_WEB) { console.log('DualPost Studio PC: ' + APP_URL); if (!process.env.DP_BG) openTool(); }
  else if (!isPaired() || process.env.DP_OPEN_TOOL) { console.log('Beta tool apne aap khul raha hai, token wahan khud jud jayega:'); console.log(BETA_URL + '#dpslot=' + TOKEN); openTool(); }
});
