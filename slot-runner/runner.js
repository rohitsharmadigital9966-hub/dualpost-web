// DualPost Slot Runner: local server for Channel Slots. Listens on 127.0.0.1 only. Start: node runner.js
'use strict';
const http = require('http');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const S = require('./slots');
const B = require('./browser');
const VERSION = '0.1.0-beta';
const PORT = Number(process.env.DP_PORT || 47321);
const ORIGINS = ['https://rohitsharmadigital9966-hub.github.io', 'http://localhost:8080', 'http://127.0.0.1:8080'];

// pairing token: created once, the user pastes it into the tool (Settings > Channel Slots)
const TOKEN_FILE = path.join(S.BASE, 'token.txt');
let TOKEN; try { TOKEN = fs.readFileSync(TOKEN_FILE, 'utf8').trim(); } catch (_) { TOKEN = crypto.randomBytes(12).toString('hex'); fs.writeFileSync(TOKEN_FILE, TOKEN); }

// global concurrency (default 1): one slot at a time, plus a lock per slot
let running = 0; const waiters = []; const busy = new Set();
const acquire = () => new Promise((res) => { const go = () => { const n = Math.max(1, Number(S.settings().concurrency) || 1); if (running < n) { running++; res(); } else waiters.push(go); }; go(); });
const release = () => { running--; const w = waiters.shift(); if (w) w(); };
async function withSlot(id, fn) { if (busy.has(id)) throw Object.assign(new Error('Slot abhi busy hai'), { code: 409 }); busy.add(id); await acquire(); try { return await fn(); } finally { release(); busy.delete(id); } }

const view = (s) => s && ({ channelId: s.channelId, title: s.title, email: s.email, status: s.status, createdAt: s.createdAt, readyAt: s.readyAt, lastCheck: s.lastCheck, sizeMB: s.sizeMB, lastRamMB: s.lastRamMB, clonedFrom: s.clonedFrom || '', busy: busy.has(s.channelId), loginOpen: S.loginOpen(s.channelId) });

async function body(req) { let b = ''; for await (const c of req) { b += c; if (b.length > 2e6) throw new Error('too big'); } return b ? JSON.parse(b) : {}; }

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
  if (u.pathname === '/health') return send(200, { ok: true, app: 'dualpost-slot-runner', version: VERSION, paired: req.headers['x-dp-token'] === TOKEN });
  if (req.headers['x-dp-token'] !== TOKEN) return send(401, { error: 'Token galat hai. Runner window mein jo token dikh raha hai wo tool mein daalo.' });
  try {
    const m = u.pathname.match(/^\/slots(?:\/([^/]+)(?:\/(\w+))?)?$/);
    if (u.pathname === '/settings') return send(200, req.method === 'POST' ? S.setSettings(await body(req)) : S.settings());
    if (!m) return send(404, { error: 'not found' });
    const [, id, act] = m;
    if (!id && req.method === 'GET') return send(200, { slots: S.list().map(view) });
    if (!id && req.method === 'POST') { const b = await body(req); const s = S.create(b); if (b.cloneFrom) S.cloneLogin(b.cloneFrom, s.channelId); S.openLogin(s.channelId); return send(200, view(S.get(s.channelId))); }
    if (!S.get(id)) return send(404, { error: 'Slot nahi mila' });
    if (!act && req.method === 'DELETE') { S.closeLogin(id); await B.close(id); S.remove(id); return send(200, { ok: true }); }
    if (act === 'login' && req.method === 'POST') { S.openLogin(id); return send(200, view(S.get(id))); }
    if (act === 'done' && req.method === 'POST') { const r = await withSlot(id, () => B.health(id)); if (r.ok) S.put(id, { status: 'ready', readyAt: new Date().toISOString() }); return send(200, { ...r, slot: view(S.get(id)) }); }
    if (act === 'check' && req.method === 'POST') return send(200, await withSlot(id, () => B.health(id)));
    if (act === 'studio' && req.method === 'POST') { await B.openStudio(id); return send(200, { ok: true }); }
    if (act === 'run' && req.method === 'POST') { const b = await body(req); const steps = (b.steps || []).filter((x) => x && x.op && x.videoId); return send(200, { results: await withSlot(id, () => B.runSlot(id, steps, { keepOpen: b.keepOpen !== false })) }); }
    return send(404, { error: 'not found' });
  } catch (e) { return send(e.code === 409 ? 409 : 500, { error: String(e.message || e) }); }
});
server.listen(PORT, '127.0.0.1', () => {
  console.log(`DualPost Slot Runner ${VERSION} chal raha hai: http://127.0.0.1:${PORT}`);
  console.log(`Tool mein ye token daalo: ${TOKEN}`);
  console.log(`Slots folder: ${S.SLOT_DIR}`);
  console.log('Ye window khuli rakho. Band karne par slots ka kaam ruk jayega.');
});
