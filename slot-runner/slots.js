// DualPost Channel Slots: one real-Chrome profile folder per channel. No password or cookie is ever read or stored by this code.
'use strict';
const fs = require('fs');
const path = require('path');
const os = require('os');
const { spawn, execFileSync } = require('child_process');

const BASE = process.env.DP_SLOTS_DIR || path.join(process.env.APPDATA || path.join(os.homedir(), '.config'), 'DualPost');
const SLOT_DIR = path.join(BASE, 'slots');
const DB = path.join(BASE, 'slots.json');
fs.mkdirSync(SLOT_DIR, { recursive: true });

const ID_RE = /^UC[A-Za-z0-9_-]{22}$/;
// 0.5.0: ONE shared Chrome profile for all channels (one Gmail holds many brand channels -> one login). Per-channel folders only if settings.shareLogin === false.
const SHARED_DIR = path.join(SLOT_DIR, 'google-main');
const STATUSES = ['new', 'login_pending', 'ready', 'needs_login', 'error'];

function load() { try { return JSON.parse(fs.readFileSync(DB, 'utf8')); } catch (_) { return { slots: {}, settings: { concurrency: 1, delayMin: 20, delayMax: 60 } }; } }
function save(d) { fs.writeFileSync(DB + '.tmp', JSON.stringify(d, null, 2)); fs.renameSync(DB + '.tmp', DB); }
function list() { return Object.values(load().slots); }
function get(id) { return load().slots[id] || null; }
function put(id, patch) { const d = load(); d.slots[id] = { ...(d.slots[id] || {}), ...patch, channelId: id }; save(d); return d.slots[id]; }
function remove(id) { const d = load(); const s = d.slots[id]; delete d.slots[id]; save(d); if (s && s.dir && s.dir.startsWith(SLOT_DIR) && s.dir !== SHARED_DIR) fs.rmSync(s.dir, { recursive: true, force: true }); }
function settings() { return load().settings; }
const shared = () => settings().shareLogin !== false;
const dirOf = (s) => (shared() ? SHARED_DIR : s.dir);
function setSettings(p) { const d = load(); d.settings = { ...d.settings, ...p }; save(d); return d.settings; }

function create({ channelId, title, email }) {
  if (!ID_RE.test(channelId || '')) throw new Error('channelId must look like UC + 22 characters');
  const old = get(channelId);
  const dir = path.join(SLOT_DIR, 'slot-' + channelId);
  fs.mkdirSync(shared() ? SHARED_DIR : dir, { recursive: true });
  return put(channelId, { title: title || (old && old.title) || '', email: email || (old && old.email) || '', dir, status: old && old.status === 'ready' ? 'ready' : 'new', createdAt: (old && old.createdAt) || new Date().toISOString() });
}

// copy the Google login of one ready slot into a new slot (same PC + same Windows user). The user still picks the channel once.
const SKIP = new Set(['SingletonLock', 'SingletonCookie', 'SingletonSocket', 'Cache', 'Code Cache', 'GPUCache', 'GrShaderCache', 'ShaderCache', 'Service Worker', 'Crashpad', 'DawnCache', 'DawnGraphiteCache', 'component_crx_cache']);
function copyDir(src, dst) {
  fs.mkdirSync(dst, { recursive: true });
  for (const n of fs.readdirSync(src)) {
    if (SKIP.has(n)) continue;
    const a = path.join(src, n), b = path.join(dst, n);
    let st; try { st = fs.lstatSync(a); } catch (_) { continue; }
    if (st.isSymbolicLink()) continue;
    if (st.isDirectory()) copyDir(a, b); else try { fs.copyFileSync(a, b); } catch (_) {}
  }
}
function cloneLogin(fromId, toId) {
  const a = get(fromId), b = get(toId);
  if (!a || !b) throw new Error('slot not found');
  fs.rmSync(b.dir, { recursive: true, force: true });
  copyDir(a.dir, b.dir);
  return put(toId, { status: 'login_pending', clonedFrom: fromId });
}

function chromePath() {
  if (process.env.DP_CHROME) return process.env.DP_CHROME;
  const c = process.platform === 'win32'
    ? [process.env['PROGRAMFILES'], process.env['PROGRAMFILES(X86)'], process.env.LOCALAPPDATA].filter(Boolean).map((p) => path.join(p, 'Google', 'Chrome', 'Application', 'chrome.exe'))
    : process.platform === 'darwin' ? ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'] : ['/usr/bin/google-chrome', '/usr/bin/google-chrome-stable'];
  const f = c.find((p) => fs.existsSync(p));
  if (!f) throw new Error('Google Chrome not found. Install Chrome or set DP_CHROME.');
  return f;
}

// setup/login window: plain Chrome, NO debugging and NO automation flags, so Google login works normally and no banner shows
const loginProcs = new Map();
// 0.2.0: onExit(id) runs when the USER closes the window (not when closeLogin kills it) -> runner auto-checks the slot
function openLogin(id, url, onExit) {
  const s = get(id); if (!s) throw new Error('slot not found');
  closeLogin(id); if (shared()) for (const k of [...loginProcs.keys()]) closeLogin(k);
  const p = spawn(chromePath(), ['--user-data-dir=' + dirOf(s), '--no-first-run', '--no-default-browser-check', url || ('https://studio.youtube.com/channel/' + id)], { detached: false, stdio: 'ignore' });
  loginProcs.set(id, p); p.on('exit', () => { const mine = loginProcs.get(id) === p; if (mine) loginProcs.delete(id); if (mine && !p.__killed && typeof onExit === 'function') { try { onExit(id); } catch (_) {} } });
  put(id, { status: s.status === 'ready' ? 'ready' : 'login_pending' });
  return { pid: p.pid };
}
function closeLogin(id) { const p = loginProcs.get(id); if (p) { p.__killed = true; try { p.kill(); } catch (_) {} loginProcs.delete(id); } }
const loginOpen = (id) => loginProcs.has(id);

function dirSizeMB(dir) {
  let n = 0; const walk = (d) => { let e; try { e = fs.readdirSync(d, { withFileTypes: true }); } catch (_) { return; } for (const x of e) { const p = path.join(d, x.name); if (x.isDirectory()) walk(p); else if (x.isFile()) { try { n += fs.statSync(p).size; } catch (_) {} } } };
  walk(dir); return Math.round(n / 1048576 * 10) / 10;
}
// RAM of every Chrome process started with this slot's folder (main + renderers + GPU), in MB
function ramMB(dir) {
  try {
    if (process.platform === 'win32') {
      const ps = `Get-CimInstance Win32_Process -Filter "Name='chrome.exe'" | Where-Object { $_.CommandLine -like '*${dir.replace(/'/g, "''")}*' } | Measure-Object -Property WorkingSetSize -Sum | ForEach-Object { $_.Sum }`;
      const out = execFileSync('powershell', ['-NoProfile', '-Command', ps], { encoding: 'utf8' }).trim();
      return Math.round((Number(out) || 0) / 1048576);
    }
    // Linux/mac: main process has the folder; children share its process group
    const rows = execFileSync('ps', ['-eo', 'pid=,ppid=,rss=,args='], { encoding: 'utf8' }).split('\n').map((l) => l.trim().match(/^(\d+)\s+(\d+)\s+(\d+)\s+(.*)$/)).filter(Boolean).map((m) => ({ pid: +m[1], ppid: +m[2], rss: +m[3], args: m[4] }));
    const mine = new Set(rows.filter((r) => r.args.includes(dir)).map((r) => r.pid));
    let grew = true; while (grew) { grew = false; for (const r of rows) if (!mine.has(r.pid) && mine.has(r.ppid)) { mine.add(r.pid); grew = true; } }
    return Math.round(rows.filter((r) => mine.has(r.pid)).reduce((a, r) => a + r.rss, 0) / 1024);
  } catch (_) { return null; }
}

module.exports = { SHARED_DIR, shared, dirOf, BASE, SLOT_DIR, ID_RE, STATUSES, list, get, put, remove, create, cloneLogin, chromePath, openLogin, closeLogin, loginOpen, dirSizeMB, ramMB, settings, setSettings };
