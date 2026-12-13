// DualPost Studio Helper 1.5.2 — runs commands on YouTube Studio (and, since 1.4.0, ST Digital cms.stdigital.in) in your normal Chrome, for:
//  1. the DualPost desktop app (local bridge on 127.0.0.1, long-poll; unchanged since 1.2.0), and
//  2. the DualPost web page (chrome.runtime.onMessageExternal; only the origins in manifest "externally_connectable").
// No password or cookie ever leaves your PC: Studio data goes only to the DualPost app / the DualPost tab in this Chrome.
// 1.5.0: studio.js adds end screens, cards and community posts for the web page (ops studio-endscreen / studio-cards / studio-community).
importScripts('studio.js');
let running = false;

function check(tabId, u) {
  const m = String(u || '').match(/#dualpost=(\d{2,5})\.([A-Za-z0-9]+)/);
  if (m && !running) start(Number(m[1]), m[2], tabId);
}
chrome.tabs.onUpdated.addListener((tabId, info, tab) => check(tabId, info.url || tab.url || tab.pendingUrl));
chrome.tabs.onCreated.addListener((tab) => check(tab.id, tab.pendingUrl || tab.url));
// If Chrome just started, the first tab event can be missed — also scan already-open tabs.
function scan() { chrome.tabs.query({}).then((tabs) => { for (const t of tabs) check(t.id, t.url || t.pendingUrl); }).catch(() => {}); }
chrome.runtime.onStartup.addListener(scan);
chrome.runtime.onInstalled.addListener(scan);
scan();

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function start(port, token, triggerTab) {
  running = true; let win = null; let tabId = null;
  const base = `http://127.0.0.1:${port}/dp`;
  try {
    win = await chrome.windows.create({ url: 'about:blank', state: 'minimized', focused: false });
    tabId = win.tabs[0].id;
    chrome.tabs.remove(triggerTab).catch(() => {});
    let fails = 0;
    while (true) {
      await chrome.runtime.getPlatformInfo(); // keeps the service worker alive
      let cmd;
      try { const r = await fetch(`${base}/next?t=${token}`); if (r.status === 403) break; cmd = await r.json(); fails = 0; }
      catch (_) { if (++fails > 5) break; await sleep(1500); continue; }
      if (!cmd || cmd.op === 'idle') continue;
      if (cmd.op === 'bye') { stClose(); break; }
      let out;
      try { out = { id: cmd.id, ok: true, value: await run(tabId, cmd) }; }
      catch (e) { out = { id: cmd.id, ok: false, error: String((e && e.message) || e) }; }
      await fetch(`${base}/result?t=${token}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(out) }).catch(() => {});
    }
  } finally {
    running = false;
    if (win) chrome.windows.remove(win.id).catch(() => {});
  }
}

// ---------- web page (externally_connectable) ----------
// The DualPost web page sends the same commands as the desktop bridge; they run in one minimized worker tab.
const WEB_OPS = new Set(['hello', 'ping', 'ver', 'nav', 'href', 'cfg', 'loginForm', 'call', 'dom', 'next', 'bye', 'st']);
const WEB_NAV = /^https:\/\/studio\.youtube\.com\//;
let webWin = null; let webTab = null; let webIdle = null;
async function webTabId() {
  if (webTab != null) { try { await chrome.tabs.get(webTab); return webTab; } catch (_) { webTab = null; webWin = null; } }
  const w = await chrome.windows.create({ url: 'about:blank', state: 'minimized', focused: false });
  webWin = w.id; webTab = w.tabs[0].id; return webTab;
}
function webClose() { clearTimeout(webIdle); const w = webWin; webWin = null; webTab = null; if (w != null) chrome.windows.remove(w).catch(() => {}); }
async function webRun(msg) {
  if (msg && typeof msg.op !== 'string' && typeof msg.type === 'string') msg = { ...msg, op: msg.type };
  if (msg && LEARN_OPS.has(msg.op)) return learnRun(msg);
  if (msg && SD_OPS.has(msg.op)) return studioRun(msg);
  if (!msg || typeof msg.op !== 'string' || !WEB_OPS.has(msg.op)) throw new Error('unknown op ' + (msg && msg.op));
  if (msg.op === 'hello') return { version: chrome.runtime.getManifest().version, id: chrome.runtime.id, desktopBridge: running };
  // 1.8.3: login-server relay. The page's own request to script.google.com is blocked in some Chrome setups; the extension's isn't.
  if (msg.op === 'ts') {
    const u = String(msg.url || '');
    if (!/^https:\/\/script\.google\.com\/macros\/s\/[\w-]+\/exec$/.test(u)) throw new Error('ts: only an Apps Script /exec URL is allowed');
    const r = await fetch(u, { method: 'POST', body: String(msg.body || ''), redirect: 'follow', credentials: 'omit', cache: 'no-store' });
    return { status: r.status, text: await r.text() };
  }
  if (msg.op === 'bye') { webClose(); return true; }
  if (msg.op === 'ping' || msg.op === 'ver') return run(null, msg);
  if (msg.op === 'st') return stRun(msg);
  if (msg.op === 'nav' && !WEB_NAV.test(String(msg.url || ''))) throw new Error('nav: only studio.youtube.com is allowed');
  clearTimeout(webIdle); webIdle = setTimeout(webClose, 10 * 60 * 1000);
  return run(await webTabId(), msg);
}
chrome.runtime.onMessageExternal.addListener((msg, sender, sendResponse) => {
  webRun(msg).then((value) => sendResponse({ ok: true, value }), (e) => sendResponse({ ok: false, error: String((e && e.message) || e) }));
  return true; // async response
});
chrome.windows.onRemoved.addListener((id) => { if (id === webWin) { webWin = null; webTab = null; } });

function waitLoaded(tabId, ms) {
  return new Promise((resolve) => {
    let done = false; const fin = () => { if (done) return; done = true; chrome.tabs.onUpdated.removeListener(l); clearTimeout(t); resolve(); };
    const l = (id, info) => { if (id === tabId && info.status === 'complete') fin(); };
    chrome.tabs.onUpdated.addListener(l); const t = setTimeout(fin, ms);
  });
}

async function main(tabId, func, args) {
  const r = await chrome.scripting.executeScript({ target: { tabId }, world: 'MAIN', func, args: args || [] });
  return r && r[0] ? r[0].result : undefined;
}

async function run(tabId, cmd) {
  switch (cmd.op) {
    case 'ping': return 'pong';
    case 'ver': return chrome.runtime.getManifest().version;
    case 'reload': setTimeout(() => chrome.runtime.reload(), 300); return true;
    case 'nav': { const w = waitLoaded(tabId, 45000); await chrome.tabs.update(tabId, { url: cmd.url }); await w; await sleep(1200); return (await chrome.tabs.get(tabId)).url; }
    case 'href': return (await chrome.tabs.get(tabId)).url;
    case 'cfg': return main(tabId, pageCfg);
    case 'loginForm': return main(tabId, () => !!document.querySelector('input[type=email],input[type=password],#identifierId,[data-identifier]'));
    case 'call': return main(tabId, pageCall, [cmd.ep, cmd.body, cmd.key || '']);
    case 'dom': return main(tabId, pageDom);
    case 'st': return stRun(cmd);
    case 'next': return main(tabId, () => { const b = document.querySelector('#navigate-after:not([disabled]), ytcp-icon-button#navigate-after:not([aria-disabled="true"])'); if (!b) return false; b.click(); return true; });
    default: throw new Error('unknown op ' + cmd.op);
  }
}

// ---------- ST Digital (v1.4.0) ----------
// fetch() runs inside a cms.stdigital.in tab, so the user's own ST login (cookies) is used; no password is stored anywhere.
// Only two API paths are allowed: list (GET) and create claim-release request (POST).
const ST_ORIGIN = 'https://cms.stdigital.in';
const ST_API = 'https://api.stdigital.in/';
const ST_GET = /^youtube-claim\/index\?[A-Za-z0-9%=&_.-]*$/;
const ST_POST = /^youtube-claim\/create\/$/;
let stWin = null; let stTab = null; let stIdle = null;
async function stTabId() {
  if (stTab != null) { try { await chrome.tabs.get(stTab); return stTab; } catch (_) { stTab = null; stWin = null; } }
  const w = await chrome.windows.create({ url: 'about:blank', state: 'minimized', focused: false });
  stWin = w.id; stTab = w.tabs[0].id; return stTab;
}
function stClose() { clearTimeout(stIdle); const w = stWin; stWin = null; stTab = null; if (w != null) chrome.windows.remove(w).catch(() => {}); }
chrome.windows.onRemoved.addListener((id) => { if (id === stWin) { stWin = null; stTab = null; } });
async function stRun(cmd) {
  const method = cmd.method === 'POST' ? 'POST' : 'GET'; const path = String(cmd.path || '');
  if (!(method === 'GET' ? ST_GET : ST_POST).test(path)) throw new Error('st: path not allowed');
  clearTimeout(stIdle); stIdle = setTimeout(stClose, 5 * 60 * 1000);
  const tabId = await stTabId();
  let t = await chrome.tabs.get(tabId);
  if (!String(t.url || '').startsWith(ST_ORIGIN + '/')) {
    const w = waitLoaded(tabId, 45000); await chrome.tabs.update(tabId, { url: ST_ORIGIN + '/' }); await w; await sleep(1500);
    t = await chrome.tabs.get(tabId);
  }
  const href = String(t.url || '');
  if (!href.startsWith(ST_ORIGIN + '/')) return { status: 0, href, error: 'cms.stdigital.in did not open' };
  const r = await main(tabId, stFetch, [ST_API + path, method, method === 'POST' ? JSON.stringify(cmd.body || {}) : null]);
  return { ...(r || { status: 0 }), href: (await chrome.tabs.get(tabId)).url };
}
// runs inside cms.stdigital.in (same as the panel's own axios withCredentials calls)
async function stFetch(url, method, body) {
  const go = async (bearer) => {
    const h = { Accept: 'application/json' }; if (body) h['Content-Type'] = 'application/json'; if (bearer) h.Authorization = 'Bearer ' + bearer;
    const ctl = new AbortController(); const tm = setTimeout(() => ctl.abort(), 25000);
    try { const r = await fetch(url, { method, credentials: 'include', headers: h, body: body || undefined, signal: ctl.signal }); let json = null; try { json = await r.json(); } catch (_) {} return { status: r.status, json }; }
    catch (e) { return { status: 0, error: String((e && e.message) || e) }; } finally { clearTimeout(tm); }
  };
  let r = await go('');
  if (r.status === 401) { // the panel may keep a token in localStorage instead of a cookie: retry once with it
    let tok = '';
    try { for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); const v = localStorage.getItem(k) || ''; if (/token/i.test(k) && /^[\w-]+\.[\w-]+\.[\w-]+$/.test(v.replace(/^"|"$/g, ''))) { tok = v.replace(/^"|"$/g, ''); break; } } } catch (_) {}
    if (tok) r = await go(tok);
  }
  return r;
}

// ----- these functions run inside the Studio page -----
function pageCfg() {
  const yc = window.ytcfg; const d = (yc && yc.data_) || {};
  const g = (k) => { try { if (yc && typeof yc.get === 'function') { const v = yc.get(k); if (v !== undefined && v !== null) return v; } } catch (_) {} return d[k]; };
  let key = g('INNERTUBE_API_KEY');
  if (!key) { const h = document.documentElement ? document.documentElement.innerHTML : ''; const mm = h.match(/"INNERTUBE_API_KEY"\s*:\s*"([^"]+)"/); if (mm) key = mm[1]; }
  if (!key) return null;
  const ctx = g('INNERTUBE_CONTEXT') || null;
  const m = location.pathname.match(/\/channel\/(UC[\w-]{22})/);
  return JSON.parse(JSON.stringify({ key, ctx, del: g('DELEGATED_SESSION_ID') || '', cv: g('INNERTUBE_CONTEXT_CLIENT_VERSION') || g('INNERTUBE_CLIENT_VERSION') || '',
    ch: g('CHANNEL_ID') || (ctx && ctx.user && ctx.user.delegationContext && ctx.user.delegationContext.externalChannelId) || '', urlCh: m ? m[1] : '', loggedIn: g('LOGGED_IN') !== false }));
}

async function pageCall(ep, body, key0) {
  const yc = window.ytcfg; const d = (yc && yc.data_) || {};
  const g = (k) => { try { if (yc && typeof yc.get === 'function') { const v = yc.get(k); if (v !== undefined && v !== null) return v; } } catch (_) {} return d[k]; };
  const key = g('INNERTUBE_API_KEY') || key0;
  const ck = (n) => { const m = document.cookie.match(new RegExp('(?:^|; )' + n + '=([^;]*)')); return m ? decodeURIComponent(m[1]) : ''; };
  const sha1 = async (s) => [...new Uint8Array(await crypto.subtle.digest('SHA-1', new TextEncoder().encode(s)))].map((b) => b.toString(16).padStart(2, '0')).join('');
  const ts = Math.floor(Date.now() / 1000); const origin = location.origin; const auth = [];
  const sap = ck('SAPISID') || ck('__Secure-3PAPISID'); const p1 = ck('__Secure-1PAPISID'); const p3 = ck('__Secure-3PAPISID');
  if (sap) auth.push('SAPISIDHASH ' + ts + '_' + await sha1(ts + ' ' + sap + ' ' + origin));
  if (p1) auth.push('SAPISID1PHASH ' + ts + '_' + await sha1(ts + ' ' + p1 + ' ' + origin));
  if (p3) auth.push('SAPISID3PHASH ' + ts + '_' + await sha1(ts + ' ' + p3 + ' ' + origin));
  const h = { 'Content-Type': 'application/json', 'X-Origin': origin, 'X-Youtube-Client-Name': '62' };
  if (auth.length) h['Authorization'] = auth.join(' ');
  const si = g('SESSION_INDEX'); if (si != null) h['X-Goog-AuthUser'] = String(si);
  const del = g('DELEGATED_SESSION_ID'); if (del) h['X-Goog-PageId'] = del;
  const vd = g('VISITOR_DATA'); if (vd) h['X-Goog-Visitor-Id'] = vd;
  const ctx = g('INNERTUBE_CONTEXT'); const cv = (ctx && ctx.client && ctx.client.clientVersion) || g('INNERTUBE_CONTEXT_CLIENT_VERSION'); if (cv) h['X-Youtube-Client-Version'] = cv;
  const ctl = new AbortController(); const tm = setTimeout(() => ctl.abort(), 25000);
  try {
    const r = await fetch('/youtubei/v1/' + ep + '?alt=json' + (key ? '&key=' + encodeURIComponent(key) : ''), { method: 'POST', credentials: 'include', headers: h, body: JSON.stringify(body), signal: ctl.signal });
    let json = null; try { json = await r.json(); } catch (_) {}
    return { status: r.status, json };
  } catch (e) { return { status: 0, error: String((e && e.message) || e) }; } finally { clearTimeout(tm); }
}

function pageDom() {
  const out = [];
  document.querySelectorAll('ytcp-video-row, ytcp-video-list-cell-video, #row-container').forEach((row) => {
    const a = row.querySelector('a[href*="/video/"]'); const m = a && a.getAttribute('href').match(/\/video\/([A-Za-z0-9_-]{11})/); if (!m) return;
    const t = row.querySelector('#video-title, .video-title-wrapper, [id*="title"]');
    const r = row.querySelector('.tablecell-restrictions, #restrictions, .restrictions-list, [class*="restriction"]');
    out.push({ videoId: m[1], title: t ? t.textContent.trim() : '', hasCell: !!r, restriction: (r ? r.textContent : row.textContent).replace(/\s+/g, ' ').trim().slice(0, 160) });
  });
  const seen = new Set(); return out.filter((x) => !seen.has(x.videoId) && seen.add(x.videoId));
}
