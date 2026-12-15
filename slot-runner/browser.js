// Drives a slot's own Chrome profile with Playwright (real Chrome, channel 'chrome'). Reuses the Helper's studioUi unchanged.
'use strict';
const { chromium } = require('playwright-core');
const S = require('./slots');
const SEL = require('./shared/studio-selectors.json');
const { studioUi } = require('./shared/studio-steps');
const { swRows } = require('./shared/sw-rows');
const SW_SRC = swRows.toString();
const PF = require('./shared/page-fns'); // 0.6.0: Helper page functions (community, banner, copyright reads)
const fnCall = (page, fn, args) => page.evaluate(`(${PF[fn].toString()})(...${JSON.stringify(args || [])})`);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const fill = (t, o) => t.replace(/\{(\w+)\}/g, (_, k) => encodeURIComponent(o[k]));
const LOGIN_RE = new RegExp(SEL.loginUrlPattern);
const NOPERM_RE = new RegExp(SEL.noPermissionText, 'i');
const UI_SRC = studioUi.toString();

const open = new Map();
// 0.6.0: user closed an automation window on purpose -> STOP: nothing reopens until the user presses "Kaam chalu karo" (or Health check / Studio kholo / Login)
let userStop = 0;
const PAUSE_MSG = 'Aapne Chrome window band ki, isliye kaam rok diya. Channel Slots mein "▶ Kaam chalu karo" dabao.';
const pausedErr = () => Object.assign(new Error(PAUSE_MSG), { paused: true });
// 0.5.0: shared profile = one Chrome at a time -> every slot job waits its turn
let chain = Promise.resolve();
const lock = (fn) => { if (!S.shared()) return fn(); const p = chain.then(fn, fn); chain = p.catch(() => {}); return p; }; // channelId -> { ctx, page, closedByUser }

async function launch(id, opts = {}) {
  const s = S.get(id); if (!s) throw new Error('slot not found');
  if (userStop && !opts.manual) throw pausedErr();
  if (open.has(id)) return open.get(id);
  if (S.shared() || (Number(S.settings().concurrency) || 1) <= 1) for (const o of [...open.keys()]) { clearTimeout(idle.get(o)); await close(o); } // one slot window at a time
  if (S.shared()) for (const x of S.list()) S.closeLogin(x.channelId); else S.closeLogin(id); await sleep(300); // the plain login window holds the profile lock
  const ctx = await chromium.launchPersistentContext(S.dirOf(s), {
    executablePath: S.chromePath(), headless: !!(opts.headless || process.env.DP_HEADLESS), viewport: null,
    ...(process.env.DP_PROXY ? { proxy: (() => { const x = new URL(process.env.DP_PROXY); return { server: x.protocol + '//' + x.host, username: decodeURIComponent(x.username), password: decodeURIComponent(x.password) }; })() } : {}),
    ignoreDefaultArgs: process.env.DP_NOSANDBOX ? ['--enable-automation'] : ['--enable-automation', '--no-sandbox'],
    args: ['--no-first-run', '--no-default-browser-check', '--window-size=1280,860', ...(opts.headless ? [] : ['--window-position=40,40'])],
  });
  const h = { ctx, page: ctx.pages()[0] || await ctx.newPage(), closedByUser: false, closing: false };
  ctx.on('close', () => { if (!h.closing) { h.closedByUser = true; userStop = Date.now(); } open.delete(id); });
  // trusted input relay: studioUi posts {dpTc}/{dpTt}; Playwright's mouse/keyboard go through CDP Input = real (trusted) events
  await ctx.exposeBinding('__dpInput', async ({ page }, d) => {
    if (d.dpTt) { if (d.text) await page.keyboard.insertText(String(d.text)); if (d.enter) await page.keyboard.press('Enter'); }
    else await page.mouse.click(Number(d.x) || 0, Number(d.y) || 0);
    return true;
  });
  await ctx.addInitScript(() => {
    window.addEventListener('message', (e) => { const d = e.data; if (!d || !(d.dpTc || d.dpTt) || e.source !== window) return; window.__dpInput(d).then((ok) => window.postMessage({ dpTcDone: d.id, ok: !!ok }, '*'), () => window.postMessage({ dpTcDone: d.id, ok: false }, '*')); });
  });
  open.set(id, h); return h;
}
async function close(id) { const h = open.get(id); if (!h) return; h.closing = true; open.delete(id); await h.ctx.close().catch(() => {}); }

async function nav(page, url) { await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 45000 }).catch(() => {}); await sleep(1500); return page.url(); }

// 0.5.0: shared login -> pick this brand channel on the same Gmail (youtube.com channel switcher row -> its sign-in link with pageid)
const signinUrl = (au, pageId, next) => `https://www.youtube.com/signin?action_handle_signin=true&authuser=${Number(au) || 0}&pageid=${encodeURIComponent(pageId)}&skip_identity_prompt=true&next=${encodeURIComponent(next)}`;
async function studioChannel(page, id) {
  await nav(page, fill(SEL.studioChannelUrl, { channelId: id }));
  for (let i = 0; i < 16; i++) {
    const c = await page.evaluate(() => (window.ytcfg && window.ytcfg.get ? window.ytcfg.get('CHANNEL_ID') : '') || '').catch(() => '');
    if (c) return c; if (LOGIN_RE.test(page.url())) return 'login'; await sleep(500);
  }
  return '';
}
// 0.5.1: read (do not click) this channel's pageid from the switcher, so "Studio kholo" can open the right channel later
async function learnPageId(id, page) {
  const s = S.get(id) || {};
  await nav(page, 'https://www.youtube.com/channel_switcher?next=' + encodeURIComponent('https://www.youtube.com/account'));
  for (let i = 0; i < 20; i++) {
    const r = await page.evaluate(`(${SW_SRC})(${JSON.stringify({ id, name: s.title || '', handle: '' })}, ${i % 6 === 5})`).catch(() => null);
    if (r && r.best && r.best.pageId) { S.put(id, { pageId: r.best.pageId, au: r.best.au == null ? 0 : r.best.au }); return true; }
    if (r && r.best && r.best.by === 'id' && i > 8) { S.put(id, { pageId: '', au: r.best.au == null ? 0 : r.best.au, mainChannel: true }); return true; }
    await sleep(700);
  }
  return false;
}
async function switchTo(id, page) {
  const s = S.get(id) || {}; const studio = fill(SEL.studioChannelUrl, { channelId: id });
  if (s.pageId) { await nav(page, signinUrl(s.au, s.pageId, studio)); if (await studioChannel(page, id) === id) return { ok: true, via: 'saved' }; }
  await nav(page, 'https://www.youtube.com/channel_switcher?next=' + encodeURIComponent('https://www.youtube.com/account'));
  let r = null;
  for (let i = 0; i < 24; i++) {
    if (LOGIN_RE.test(page.url())) return { ok: false, reason: 'login' };
    r = await page.evaluate(`(${SW_SRC})(${JSON.stringify({ id, name: s.title || '', handle: '' })}, ${i % 6 === 5})`).catch(() => null);
    if (r && r.best && (r.best.pageId || r.best.url || r.best.x != null)) break;
    await sleep(700);
  }
  const b = r && r.best; if (!b) return { ok: false, reason: 'not_on_this_gmail', names: (r && r.names) || [] };
  if (b.pageId) await nav(page, signinUrl(b.au, b.pageId, studio));
  else if (b.url) await nav(page, b.url);
  else { await page.mouse.click(b.x, b.y); await sleep(3000); }
  const got = await studioChannel(page, id);
  if (got === id) { S.put(id, { pageId: b.pageId || '', au: b.au == null ? 0 : b.au }); return { ok: true, via: 'switcher' }; }
  return { ok: false, reason: got === 'login' ? 'login' : 'switch_failed', openChannelId: got };
}

// gate before any step: right channel open, logged in, permission OK
async function verify(id, page) {
  const v0 = await verify1(id, page);
  if (v0.ok || v0.reason === 'login' || !S.shared()) return v0;
  const sw = await switchTo(id, page);
  if (!sw.ok) return { ...v0, reason: sw.reason === 'login' ? 'login' : sw.reason === 'not_on_this_gmail' ? 'not_on_this_gmail' : v0.reason, names: sw.names };
  return verify1(id, page);
}
async function verify1(id, page) {
  const href = await nav(page, fill(SEL.studioChannelUrl, { channelId: id }));
  if (LOGIN_RE.test(href)) return { ok: false, reason: 'login', href };
  let info = null;
  for (let i = 0; i < 20 && !info; i++) {
    info = await page.evaluate(() => { const t = document.body ? document.body.innerText || '' : ''; const c = window.ytcfg && window.ytcfg.get ? window.ytcfg.get('CHANNEL_ID') : null; return (c || t.length > 50) ? { ch: c || '', text: t.slice(0, 4000) } : null; }).catch(() => null);
    if (!info) await sleep(500);
  }
  if (LOGIN_RE.test(page.url())) return { ok: false, reason: 'login', href: page.url() };
  if (!info) return { ok: false, reason: 'no_page', href: page.url() };
  if (NOPERM_RE.test(info.text)) return { ok: false, reason: 'no_permission', href: page.url() };
  if (LOGIN_RE.test(page.url())) return { ok: false, reason: 'login', href: page.url() };
  if (info.ch !== id) return { ok: false, reason: 'channel_mismatch', openChannelId: info.ch, href: page.url() };
  return { ok: true, openChannelId: info.ch };
}
const reasonText = (r) => ({ not_on_this_gmail: 'ye channel is Gmail ki channel list mein nahi mila', login: 'Google login nahi hai', no_permission: 'Studio ne "no permission" dikhaya', channel_mismatch: 'Studio mein doosra channel khula', no_page: 'Studio page load nahi hua' }[r] || r);

async function ui(page, kind, cfg, videoId) {
  return page.evaluate(`(${UI_SRC})(${JSON.stringify(kind)}, ${JSON.stringify(cfg || {})}, ${JSON.stringify(videoId)})`);
}

// ===== 0.6.0: Community post + Channel Art (banner) in the slot (same Helper page code, channel switched + verified first) =====
async function community(id, page, cfg) {
  const s = S.get(id) || {}; cfg = cfg || {};
  const who = { name: cfg.chName || s.title || '', handle: cfg.chHandle || '' };
  const postsUrl = `https://www.youtube.com/channel/${id}/posts`;
  if (LOGIN_RE.test(await nav(page, postsUrl + '?show_create_dialog=1'))) return { ok: false, needs: 'login', error: 'youtube.com ne login maanga' };
  await sleep(1500);
  const run = () => fnCall(page, 'communityUi', [cfg, id, who, { wait: 15000 }]).catch((e) => ({ ok: false, step: 'run', error: String(e.message || e), retry: true }));
  let r = await run(); let via = 'composer URL';
  if (r && !r.ok && r.step === 'post box') { // fallback: top bar "+ Create" > "Create post" (real clicks)
    await nav(page, postsUrl); await sleep(1200);
    let b = null; for (let k = 0; k < 8 && !b; k++) { b = await fnCall(page, 'cmCreate', ['btn']).catch(() => null); if (!b) await sleep(500); }
    if (b) {
      await page.mouse.click(b.x, b.y).catch(() => {});
      let it = null; for (let k = 0; k < 8 && !it; k++) { await sleep(500); it = await fnCall(page, 'cmCreate', ['item']).catch(() => null); }
      if (it) { await page.mouse.click(it.x, it.y).catch(() => {}); await sleep(2500); const r2 = await run(); if (r2) { r = r2; via = '+ Create > Create post'; } }
    }
  }
  if (!r || !r.ok) return r || { ok: false, error: 'YouTube page se result nahi aaya.', step: 'run', retry: true };
  const snippet = String(cfg.text || '').trim(); let back = null;
  for (let k = 0; k < 2 && !(back && back.found); k++) { await sleep(k ? 6000 : 3000); await nav(page, postsUrl); back = await fnCall(page, 'cmReadback', [snippet, id, r.postId || '']).catch(() => null); }
  const seen = !!(back && back.found);
  return { ...r, channel: s.title || id, verified: seen, url: (back && back.url) || r.url, note: `${r.note || ''} · on ${s.title || id} (PC slot; ${via})` + (seen ? ' · post seen on the channel ✓' : ' · posted, but not visible on the Posts tab yet') };
}
async function banner(id, page, cfg) {
  const s = S.get(id) || {}; cfg = cfg || {};
  const img = String(cfg.image || '');
  if (!/^data:image\/(jpeg|png);base64,/.test(img)) return { ok: false, step: 'input', error: 'Banner image missing (JPG/PNG).' };
  const url = `https://studio.youtube.com/channel/${id}/editing/images`;
  const openB = async () => {
    const href = await nav(page, url); if (LOGIN_RE.test(href)) return { login: true };
    let c = null; for (let k = 0; k < 20 && !(c && c.key); k++) { c = await fnCall(page, 'pageCfg').catch(() => null); if (!(c && c.key)) await sleep(400); }
    const bad = await page.evaluate(() => (document.body ? document.body.innerText || '' : '').slice(0, 4000)).then((t) => NOPERM_RE.test(t)).catch(() => false);
    return { c, bad };
  };
  let o = await openB();
  if (o.login) return { ok: false, needs: 'login', error: 'Studio ne login maanga' };
  if (!(o.c && o.c.key && !o.bad && o.c.ch === id)) return { ok: false, step: 'verify channel', error: `Studio "${(o.c && o.c.ch) || '?'}" par hai, "${s.title || id}" par nahi${o.bad ? ' (permission nahi)' : ''}. Banner nahi badla.` };
  const r = await fnCall(page, 'bannerUi', [{ image: img, name: String(cfg.fileName || 'banner.jpg') }, id, { name: s.title || '' }]).catch((e) => ({ ok: false, step: 'run', error: String(e.message || e), retry: true }));
  if (!r || !r.ok) return r || { ok: false, step: 'run', error: 'Studio page se result nahi aaya.', retry: true };
  const o2 = await openB();
  const after = o2.c && o2.c.ch === id ? await fnCall(page, 'bannerState').catch(() => null) : null;
  const verified = !!(after && after.hasBanner && !after.pending);
  return { ok: true, published: true, verified, channel: s.title || id, url, note: `Banner published in Studio on ${s.title || id} (PC slot)` + (verified ? ' · Branding reloaded: banner shown ✓' : '') };
}

// ===== 0.6.0: Copyright (claims refresh) session: the web's Helper ops (nav/href/cfg/call/dom/next) run in the switched slot =====
let sess = null;
function endSess() { if (!sess) return; clearTimeout(sess.timer); const x = sess; sess = null; close(x.id).finally(() => x.release()); }
function touchSess() { clearTimeout(sess.timer); sess.timer = setTimeout(endSess, 120000); }
async function startSess(id) {
  let release; const held = new Promise((r) => (release = r)); let got; const gate = new Promise((r) => (got = r));
  lock(async () => { got(); await held; }); await gate;
  try {
    const h = await launch(id); const v = await verify(id, h.page);
    S.put(id, { lastCheck: { at: new Date().toISOString(), ...v } });
    if (!v.ok) { S.put(id, { status: 'needs_login' }); await close(id); throw new Error(`${(S.get(id) || {}).title || id}: ${reasonText(v.reason)}`); }
    sess = { id, h, release, timer: null }; touchSess();
  } catch (e) { release(); throw e; }
}
async function extOp(id, cmd) {
  if (cmd.op === 'bye') { endSess(); return true; }
  if (sess && sess.h.closedByUser) { endSess(); throw pausedErr(); }
  if (userStop) { endSess(); throw pausedErr(); }
  if (!sess || sess.id !== id) { endSess(); await startSess(id); }
  touchSess(); const page = sess.h.page;
  switch (cmd.op) {
    case 'use': return true;
    case 'nav': { const u = String(cmd.url || ''); if (!/^https:\/\/studio\.youtube\.com\//.test(u)) throw new Error('nav: only studio.youtube.com'); await page.goto(u, { waitUntil: 'load', timeout: 45000 }).catch(() => {}); await sleep(1200); return page.url(); }
    case 'href': return page.url();
    case 'cfg': return fnCall(page, 'pageCfg');
    case 'loginForm': return page.evaluate(() => !!document.querySelector('input[type=email],input[type=password],#identifierId,[data-identifier]'));
    case 'call': return fnCall(page, 'pageCall', [cmd.ep, cmd.body, cmd.key || '']);
    case 'dom': return fnCall(page, 'pageDom');
    case 'next': return page.evaluate(() => { const b = document.querySelector('#navigate-after:not([disabled]), ytcp-icon-button#navigate-after:not([aria-disabled="true"])'); if (!b) return false; b.click(); return true; });
    default: throw new Error('unknown op ' + cmd.op);
  }
}

const KIND = { 'studio-endscreen': 'endscreen', 'studio-cards': 'cards', 'studio-rights': 'rights', 'studio-rights-read': 'rights-read', 'studio-monetize': 'monetize' };

// one step on an already verified slot page (same logic as Helper studioRun1, minus switching)
async function step(id, page, st) {
  if (st.op === 'studio-community') return community(id, page, st.config);
  if (st.op === 'studio-banner') return banner(id, page, st.config);
  const kind = KIND[st.op]; if (!kind) return { ok: false, error: 'Unknown step ' + st.op };
  const url = fill(SEL.videoEditUrl, { videoId: st.videoId });
  if (LOGIN_RE.test(await nav(page, url))) return { ok: false, needs: 'login', error: 'Studio ne login maanga' };
  const r = await ui(page, kind, st.config, st.videoId);
  if (st.op === 'studio-rights' && r && r.ok) {
    await sleep(2000);
    if (LOGIN_RE.test(await nav(page, url))) return { ok: false, error: 'Login hat gaya Rights check karte waqt', retry: true };
    const back = await ui(page, 'rights-read', {}, st.videoId).catch(() => null);
    const got = (back && back.ok && back.rights) || null;
    const want = ((st.config || {}).artists || []).map((x) => String(x).trim().toLowerCase()).filter(Boolean);
    const have = got ? (got.artists || []).map((x) => String(x).trim().toLowerCase()) : [];
    const missing = want.filter((a) => !have.some((h) => h === a || h.startsWith(a) || a.startsWith(h)));
    if (!got || !have.length || missing.length) return { ok: false, error: 'Studio did not keep Rights management after Save' + (missing.length ? ` (Artists missing on reload: ${missing.join(', ')})` : ' (nothing saved on reload)'), step: 'rights verify', retry: true };
    return { ok: true, verified: true, rights: got };
  }
  return r || { ok: false, error: 'No result from the Studio page.', retry: true };
}

// run all given steps of ONE slot: verify once, then each step. Window closed by user = paused.
async function runSlot(id, steps, opts = {}) { return lock(() => runSlot1(id, steps, opts)); }
async function runSlot1(id, steps, opts = {}) {
  const s = S.get(id); if (!s) return steps.map((x) => ({ key: x.key, status: 'failed', error: 'Slot nahi bana' }));
  const out = []; let h;
  try { h = await launch(id, opts); } catch (e) { if (e.paused) return steps.map((x) => ({ key: x.key, status: 'paused', error: PAUSE_MSG })); S.put(id, { status: 'error', lastError: String(e.message || e) }); return steps.map((x) => ({ key: x.key, status: 'failed', error: 'Chrome nahi khula: ' + (e.message || e) })); }
  clearTimeout(idle.get(id));
  try {
    const fresh = h.verifiedAt && Date.now() - h.verifiedAt < 10 * 60 * 1000;
    const v = fresh ? { ok: true } : await verify(id, h.page);
    if (!fresh) S.put(id, { lastCheck: { at: new Date().toISOString(), ...v } });
    h.verifiedAt = v.ok ? (h.verifiedAt && fresh ? h.verifiedAt : Date.now()) : 0;
    if (!v.ok) {
      S.put(id, { status: 'needs_login' });
      const msg = `${s.title || id} (${s.email || 'email?'}): ${reasonText(v.reason)}. "Login window kholo" dabao.`;
      return steps.map((x) => ({ key: x.key, status: 'needs_login', error: msg }));
    }
    S.put(id, { status: 'ready' });
    for (const x of steps) {
      if (h.closedByUser) { out.push({ key: x.key, status: 'paused', error: PAUSE_MSG }); continue; }
      let r; try { r = await step(id, h.page, x); } catch (e) { r = h.closedByUser ? { paused: true } : { ok: false, error: String(e.message || e) }; }
      if (h.closedByUser || r.paused) out.push({ key: x.key, status: 'paused', error: PAUSE_MSG });
      else if (r.needs) { S.put(id, { status: 'needs_login' }); out.push({ key: x.key, status: 'needs_login', error: `${s.title || id} (${s.email || ''}): ${r.error}` }); }
      else out.push({ key: x.key, status: r.ok ? 'done' : 'failed', ...r });
    }
    return out;
  } finally {
    if (!opts.keepOpen || !h.verifiedAt || h.closedByUser) await close(id);
    else idle.set(id, setTimeout(() => close(id), Number(process.env.DP_IDLE_MS || 90000))); // same slot's next video reuses the window
  }
}
const idle = new Map();

async function health(id, opts = {}) { return lock(() => health1(id, opts)); }
async function health1(id, opts = {}) {
  const s = S.get(id); if (!s) throw new Error('slot not found');
  const h = await launch(id, { manual: true, ...opts });
  try {
    const v = await verify(id, h.page);
    if (v.ok && S.shared() && !S.get(id).pageId && !S.get(id).mainChannel) await learnPageId(id, h.page).catch(() => {});
    await sleep(1500);
    const ram = S.ramMB(S.dirOf(s));
    const size = S.dirSizeMB(S.dirOf(s));
    const title = await h.page.title().catch(() => '');
    S.put(id, { status: v.ok ? 'ready' : (s.status === 'new' ? 'new' : 'needs_login'), lastCheck: { at: new Date().toISOString(), ...v }, sizeMB: size, lastRamMB: ram });
    return { channelId: id, loginOk: v.ok || !['login', 'no_page'].includes(v.reason), ok: v.ok, reason: v.ok ? '' : reasonText(v.reason), openChannelId: v.openChannelId || '', pageTitle: title, sizeMB: size, ramMB: ram };
  } finally { await close(id); }
}

// "Studio kholo": the slot's Chrome on that channel, left open for the user (automation flag off, no banner)
// 0.5.1: shared login -> open through this channel's sign-in link (pageid), so Studio opens on THIS channel instead of "Oops, no permission"
async function openStudio(id) { return lock(() => openStudio1(id)); }
async function openStudio1(id) {
  const s = S.get(id); if (!s) throw new Error('slot not found'); await close(id);
  const studio = fill(SEL.studioChannelUrl, { channelId: id });
  if (!S.shared()) return S.openLogin(id, studio);
  for (const x of S.list()) await close(x.channelId);
  if (s.pageId) return S.openLogin(id, signinUrl(s.au, s.pageId, studio));
  if (s.mainChannel) return S.openLogin(id, `https://www.youtube.com/signin?action_handle_signin=true&authuser=${Number(s.au) || 0}&skip_identity_prompt=true&next=${encodeURIComponent(studio)}`);
  return S.openLogin(id, 'https://www.youtube.com/channel_switcher?next=' + encodeURIComponent(studio));
}

module.exports = { paused: () => !!userStop, resume: () => { userStop = 0; }, extOp, endSess, launch, close, verify, runSlot, health, openStudio, isOpen: (id) => open.has(id) };
