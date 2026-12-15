// Drives a slot's own Chrome profile with Playwright (real Chrome, channel 'chrome'). Reuses the Helper's studioUi unchanged.
'use strict';
const { chromium } = require('playwright-core');
const S = require('./slots');
const SEL = require('./shared/studio-selectors.json');
const { studioUi } = require('./shared/studio-steps');
const { swRows } = require('./shared/sw-rows');
const SW_SRC = swRows.toString();

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const fill = (t, o) => t.replace(/\{(\w+)\}/g, (_, k) => encodeURIComponent(o[k]));
const LOGIN_RE = new RegExp(SEL.loginUrlPattern);
const NOPERM_RE = new RegExp(SEL.noPermissionText, 'i');
const UI_SRC = studioUi.toString();

const open = new Map();
// 0.5.0: shared profile = one Chrome at a time -> every slot job waits its turn
let chain = Promise.resolve();
const lock = (fn) => { if (!S.shared()) return fn(); const p = chain.then(fn, fn); chain = p.catch(() => {}); return p; }; // channelId -> { ctx, page, closedByUser }

async function launch(id, opts = {}) {
  const s = S.get(id); if (!s) throw new Error('slot not found');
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
  ctx.on('close', () => { if (!h.closing) h.closedByUser = true; open.delete(id); });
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

const KIND = { 'studio-endscreen': 'endscreen', 'studio-cards': 'cards', 'studio-rights': 'rights', 'studio-rights-read': 'rights-read', 'studio-monetize': 'monetize' };

// one step on an already verified slot page (same logic as Helper studioRun1, minus switching)
async function step(id, page, st) {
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
  try { h = await launch(id, opts); } catch (e) { S.put(id, { status: 'error', lastError: String(e.message || e) }); return steps.map((x) => ({ key: x.key, status: 'failed', error: 'Chrome nahi khula: ' + (e.message || e) })); }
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
      if (h.closedByUser) { out.push({ key: x.key, status: 'paused', error: 'Slot window band ki gayi' }); continue; }
      let r; try { r = await step(id, h.page, x); } catch (e) { r = h.closedByUser ? { paused: true } : { ok: false, error: String(e.message || e) }; }
      if (h.closedByUser || r.paused) out.push({ key: x.key, status: 'paused', error: 'Slot window band ki gayi' });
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
  const h = await launch(id, opts);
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

module.exports = { launch, close, verify, runSlot, health, openStudio, isOpen: (id) => open.has(id) };
