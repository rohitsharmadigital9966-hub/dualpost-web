// DualPost Studio Helper 1.8.2 (switches youtube.com to exactly the selected channel the way the user does it by hand: Settings > Account > "Add or manage your channel(s)" > channel row, verified by "Your channel"): YouTube Studio steps that have no public API (end screen, cards, community post).
// Loaded by sw.js (importScripts). Everything runs in a minimized tab of the user's own signed-in Chrome; nothing leaves the PC.
// The page sends { op|type: 'studio-endscreen' | 'studio-cards' | 'studio-community' | 'studio-banner', channelId, videoId, config }.
// Reply: { ok: true } | { ok: false, processing: true } | { ok: false, error, step, retry? }.
/* global chrome, waitLoaded, main, sleep, pageCfg */
const SD_OPS = new Set(['studio-endscreen', 'studio-cards', 'studio-rights', 'studio-rights-read', 'studio-monetize', 'studio-community', 'studio-check', 'studio-banner']);
let sdWin = null; let sdTab = null; let sdIdle = null; let sdChain = Promise.resolve();
async function sdTabId() {
  if (sdTab != null) { try { await chrome.tabs.get(sdTab); return sdTab; } catch (_) { sdTab = null; sdWin = null; } }
  // 1.5.5: background window. Never takes focus; parked almost fully off the right edge of the user's screen, so their work is not
  // disturbed. It is not minimized (Chrome stops rendering minimized windows), and focus is emulated through the debugger instead.
  let left = 20, top = 20;
  try { const lf = await chrome.windows.getLastFocused(); if (lf && lf.width) { left = (lf.left || 0) + lf.width - 60; top = (lf.top || 0) + 40; } } catch (_) {}
  let w;
  try { w = await chrome.windows.create({ url: 'about:blank', type: 'normal', state: 'normal', focused: false, width: 1280, height: 860, left, top }); }
  catch (_) { w = await chrome.windows.create({ url: 'about:blank', type: 'normal', state: 'normal', focused: false, width: 1280, height: 860 }); }
  sdWin = w.id; sdTab = w.tabs[0].id;
  try { await chrome.storage.session.set({ sdWin }); } catch (_) {}
  return sdTab;
}
// 1.5.2: the Studio window stays visible (not minimized) while a job runs. Chrome pauses rendering and animations in minimized
// windows, which is why end screen tiles and the Monetization dropdown did not react and every step was slow.
function sdClose() { clearTimeout(sdIdle); sdDetach(); const w = sdWin; sdWin = null; sdTab = null; sdCtx = null; if (w != null) chrome.windows.remove(w).catch(() => {}); try { chrome.storage.session.remove('sdWin'); } catch (_) {} }
// 1.5.3: the Studio window used to stay open forever: the 5-minute idle timer died when Chrome put the service worker to sleep.
// Now it closes ~10 s after the last queued step, and a window left over from a sleeping worker is closed when the worker wakes.
let sdQueued = 0;
(async () => { try { const { sdWin: old } = await chrome.storage.session.get('sdWin'); if (old != null && old !== sdWin) { await chrome.windows.remove(old).catch(() => {}); chrome.storage.session.remove('sdWin'); } } catch (_) {} })();
// 1.8.0: remembered identity per channel { au, pageId }, saved only after a VERIFIED switch. Bare numbers from 1.7.x were unverified
// authuser guesses (the cause of "Oops, you don't have permission" on brand channels), so they are ignored.
async function sdAuGet(ch) { try { const { sdAu } = await chrome.storage.local.get('sdAu'); const v = sdAu && Object.prototype.hasOwnProperty.call(sdAu, ch) ? sdAu[ch] : undefined; if (!v || typeof v !== 'object') return undefined; return { au: v.au === null || v.au === undefined ? 0 : (/@/.test(String(v.au)) ? String(v.au) : Number(v.au)), pageId: String(v.pageId || '') }; } catch (_) { return undefined; } }
async function sdAuSet(ch, v) { try { const { sdAu } = await chrome.storage.local.get('sdAu'); await chrome.storage.local.set({ sdAu: { ...(sdAu || {}), [ch]: { au: v && v.au !== null && v.au !== undefined ? (/@/.test(String(v.au)) ? String(v.au) : Number(v.au)) : 0, pageId: String((v && v.pageId) || ''), at: Date.now() } } }); } catch (_) {} }
let sdCtx = null; // last opened channel { channelId, au, cfg, at } so back-to-back steps skip re-opening it
let sdPrevWin = null;
async function sdFocus() { if (sdWin != null) { const w = await chrome.windows.get(sdWin).catch(() => null); if (w && w.state === 'minimized') await chrome.windows.update(sdWin, { state: 'normal', focused: false }).catch(() => {}); } if (sdTab != null) await sdEmuFocus(sdTab).catch(() => {}); }
async function sdBlur() { sdDetach(); }
// 1.5.5: Studio thinks its tab is focused (menus, chip fields) although the window stays in the background
async function sdEmuFocus(tabId) { const t = { tabId }; if (!sdDbg.has(tabId)) { await chrome.debugger.attach(t, '1.3'); sdDbg.add(tabId); } await chrome.debugger.sendCommand(t, 'Emulation.setFocusEmulationEnabled', { enabled: true }).catch(() => {}); }
// trusted clicks (chrome.debugger): Studio ignores some synthetic clicks; the page asks via a tiny relay in the isolated world
const sdDbg = new Set();
function sdDetach() { for (const id of sdDbg) chrome.debugger.detach({ tabId: id }).catch(() => {}); sdDbg.clear(); }
if (chrome.debugger) chrome.debugger.onDetach.addListener((src) => { if (src && src.tabId != null) sdDbg.delete(src.tabId); });
async function sdTrustedClick(tabId, x, y) {
  const t = { tabId };
  if (!sdDbg.has(tabId)) { await chrome.debugger.attach(t, '1.3'); sdDbg.add(tabId); await chrome.debugger.sendCommand(t, 'Emulation.setFocusEmulationEnabled', { enabled: true }).catch(() => {}); }
  const m = (type, extra) => chrome.debugger.sendCommand(t, 'Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1, ...(extra || {}) });
  await m('mouseMoved', { button: 'none', clickCount: 0 }); await m('mousePressed'); await m('mouseReleased');
}
// 1.5.3: trusted typing (Studio's chip fields such as Artists / Genres ignore synthetic key events, so no chip was created)
async function sdTrustedType(tabId, text, enter) {
  const t = { tabId };
  if (!sdDbg.has(tabId)) { await chrome.debugger.attach(t, '1.3'); sdDbg.add(tabId); await chrome.debugger.sendCommand(t, 'Emulation.setFocusEmulationEnabled', { enabled: true }).catch(() => {}); }
  if (text) await chrome.debugger.sendCommand(t, 'Input.insertText', { text: String(text) });
  if (enter) {
    const k = { key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 };
    // 1.7.2: a real keyboard Enter = keyDown carrying text "\r" (keydown + keypress), then keyUp
    await chrome.debugger.sendCommand(t, 'Input.dispatchKeyEvent', { type: 'keyDown', text: '\r', unmodifiedText: '\r', ...k });
    await chrome.debugger.sendCommand(t, 'Input.dispatchKeyEvent', { type: 'keyUp', ...k });
  }
}
chrome.runtime.onMessage.addListener((m, sender, reply) => {
  if (!m || !(m.dpTc || m.dpTt) || !sender.tab || sender.tab.id !== sdTab) return;
  const job = m.dpTt ? sdTrustedType(sender.tab.id, m.text || '', !!m.enter) : sdTrustedClick(sender.tab.id, Number(m.x) || 0, Number(m.y) || 0);
  job.then(() => reply({ ok: true }), (e) => reply({ ok: false, error: String((e && e.message) || e) }));
  return true;
});
function sdRelay() {
  if (window.__dpRelay) return; window.__dpRelay = 1;
  window.addEventListener('message', (e) => {
    const d = e.data; if (!d || !(d.dpTc || d.dpTt) || e.source !== window) return;
    chrome.runtime.sendMessage(d.dpTt ? { dpTt: 1, text: d.text, enter: d.enter } : { dpTc: 1, x: d.x, y: d.y }, (r) => { void chrome.runtime.lastError; window.postMessage({ dpTcDone: d.id, ok: !!(r && r.ok) }, '*'); });
  });
}
async function sdRun(tabId, func, args) {
  await chrome.scripting.executeScript({ target: { tabId }, world: 'ISOLATED', func: sdRelay }).catch(() => {});
  return main(tabId, func, args);
}
// 1.8.6: the user closed the Helper window = STOP. The running step and every queued step end with { stopped:true } and no new window
// is opened for them (sdClose() clears sdWin first, so its own close never counts as a stop).
let sdUserStop = 0;
// 1.8.8: account switching OFF (user 2026-12-14 21:35: 'pahle jaisa kar do'). Switch code kept; set true to turn it back on.
var SD_SWITCH = false;
// 1.8.9: authuser may be the Google account email (stable, unlike the login-order number)
const sdAuP = (au) => (au === null || au === undefined || au === '' ? '' : encodeURIComponent(String(au)));
const SD_STOP_MSG = 'Helper window band hua, isliye Studio steps paused hain (failed nahi). "Run all pending" ya Retry dabao, wahin se chalenge. / Helper window was closed: Studio steps are paused, not failed. Run all pending to resume.';
chrome.windows.onRemoved.addListener((id) => { if (id === sdWin) { sdWin = null; sdTab = null; sdCtx = null; sdUserStop = Date.now(); sdDetach(); } });
async function sdNav(tabId, url) { const w = waitLoaded(tabId, 45000); await chrome.tabs.update(tabId, { url }); await w; await sleep(600); return (await chrome.tabs.get(tabId)).url; }
const isLoginUrl = (u) => /^https:\/\/accounts\.google\.com\//.test(u || '');

// one Studio job at a time (they share one tab)
function studioRun(msg) {
  sdQueued += 1; clearTimeout(sdIdle);
  const q = Date.now();
  const p = sdChain.then(async () => {
    if (sdUserStop >= q) return { ok: false, stopped: true, error: SD_STOP_MSG, step: 'stopped' };
    try { const r = await studioRun0(msg); if (sdUserStop >= q && !(r && r.ok)) return { ok: false, stopped: true, error: SD_STOP_MSG, step: 'stopped' }; return r; }
    catch (e) { if (sdUserStop >= q) return { ok: false, stopped: true, error: SD_STOP_MSG, step: 'stopped' }; throw e; }
  });
  sdChain = p.catch(() => {}).then(() => { sdQueued -= 1; if (sdQueued <= 0) { sdQueued = 0; clearTimeout(sdIdle); sdIdle = setTimeout(sdClose, 10000); } });
  return p;
}
async function studioRun0(msg) {
  const op = msg.op || msg.type;
  if (!SD_OPS.has(op)) throw new Error('unknown op ' + op);
  const channelId = String(msg.channelId || ''); const videoId = String(msg.videoId || ''); const config = msg.config || {};
  if (!/^UC[\w-]{22}$/.test(channelId)) return { ok: false, error: 'Invalid channel ID.', step: 'input' };
  if (op !== 'studio-community' && op !== 'studio-banner' && !/^[\w-]{11}$/.test(videoId)) return { ok: false, error: 'Invalid video ID.', step: 'input' };
  clearTimeout(sdIdle);
  const tabId = await sdTabId();
  await sdFocus();
  try { return await studioRun1(op, channelId, videoId, config, tabId); } finally { if (sdQueued <= 1) sdBlur(); }
}
async function studioRun1(op, channelId, videoId, config, tabId) {
  // 1.8.0: community posts never go through Studio: switch youtube.com to the channel (verified), then post
  if (op === 'studio-community') { sdCtx = null; return sdCommunity(tabId, channelId, config); }
  // 1.8.2: channel banner through Studio > Customization > Branding (same verified switch first)
  if (op === 'studio-banner') { sdCtx = null; return sdBanner(tabId, channelId, config); }
  // 1. open Studio on this channel (1.8.0: switches youtube.com to exactly this channel first when Studio is on another one)
  let ctx = sdCtx && sdCtx.channelId === channelId && Date.now() - sdCtx.at < 10 * 60 * 1000 && op !== 'studio-check' ? sdCtx : null;
  if (!ctx) { ctx = await sdOpenChannel(tabId, channelId, config); if (!ctx.ok) { sdCtx = null; return ctx; } sdCtx = { ...ctx, channelId, at: Date.now() }; }
  if (op === 'studio-check') return { ok: true, del: ctx.cfg.del || '', authuser: ctx.au };
  const url = `https://studio.youtube.com/video/${videoId}/edit` + (ctx.au == null ? '' : `?authuser=${sdAuP(ctx.au)}`);
  // 1.6.0: "Teach once" recipe. Replays the exact Studio requests the user's own Save made (Rights + Monetization) for this video,
  // the same way Studio itself sends them. Falls back to clicking through the UI when there is no recipe or the replay is refused.
  let recipeErr = '';
  if (op === 'studio-rights' || op === 'studio-monetize') {
    const L = await learnGet(channelId);
    if (L && L.reqs && L.reqs.length) {
      if (await replayedHas(videoId)) {
        if (op === 'studio-monetize') return { ok: true, note: 'Set with the learned Studio recipe' };
      } else {
        const rr = await sdReplay(tabId, ctx, L, videoId, config);
        if (rr.ok) {
          await replayedAdd(videoId);
          if (op === 'studio-monetize') return { ok: true, note: 'Set with the learned Studio recipe' };
          await sleep(2500);
          const h3 = await sdNav(tabId, url);
          if (!isLoginUrl(h3)) {
            const back = await sdRun(tabId, studioUi, ['rights-read', {}, videoId]).catch(() => null);
            const got = (back && back.ok && back.rights) || null;
            if (got && (got.artists || []).length) return { ok: true, verified: true, rights: got, note: 'Saved with the learned Studio recipe' };
          }
          recipeErr = 'Learned recipe sent, but Rights management did not read back yet';
        } else recipeErr = rr.error || 'Learned recipe was refused';
      }
    }
  }
  // 2. open the video's details page in that channel context
  const href = await sdNav(tabId, url);
  if (isLoginUrl(href)) return { ok: false, error: 'YouTube Studio asked for a sign-in. Sign in to YouTube in this Chrome with the account that owns the channel.', step: 'open video' };
  const kind = { 'studio-endscreen': 'endscreen', 'studio-cards': 'cards', 'studio-rights': 'rights', 'studio-rights-read': 'rights-read', 'studio-monetize': 'monetize' }[op];
  const r = await sdRun(tabId, studioUi, [kind, config, videoId]);
  if (op === 'studio-rights' && r && r.ok) {
    // 1.5.3: never report "Done" on trust. Reload the video and read Rights management back; Studio silently refuses a Save
    // when a required field (Artists) is empty, and the old version still answered ok.
    await sleep(2000);
    const h2 = await sdNav(tabId, url);
    if (isLoginUrl(h2)) return { ok: false, error: 'YouTube Studio asked for a sign-in while checking the saved Rights management.', step: 'rights verify', retry: true };
    const back = await sdRun(tabId, studioUi, ['rights-read', {}, videoId]).catch(() => null);
    const got = (back && back.ok && back.rights) || null;
    const want = (config.artists || []).map((x) => String(x).trim().toLowerCase()).filter(Boolean);
    const have = got ? (got.artists || []).map((x) => String(x).trim().toLowerCase()) : [];
    const missing = want.filter((a) => !have.some((h) => h === a || h.startsWith(a) || a.startsWith(h)));
    if (!got || !have.length || missing.length) return { ok: false, error: 'Studio did not keep Rights management after Save' + (missing.length ? ` (Artists missing on reload: ${missing.join(', ')})` : ' (nothing saved on reload)') + '.' + (recipeErr ? ' ' + recipeErr + '.' : ''), step: 'rights verify', retry: true };
    return { ok: true, verified: true, rights: got };
  }
  if (r && !r.ok && recipeErr) r.error = String(r.error || '') + ' (' + recipeErr + ')';
  return r || { ok: false, error: 'No result from the Studio page.', step: 'run', retry: true };
}
// ===================== 1.8.0: switch youtube.com to EXACTLY the selected channel, verify it, never act on the wrong one =====================
// One Google login usually holds many brand channels: same authuser, different pageid. 1.7.x guessed authuser 0..4 straight in Studio,
// which ends on "Oops, you don't have permission" for brand channels. 1.8.0 reads the "All channels" list and the account switcher data,
// switches with that row (real click, or its sign-in link: authuser + pageid), then reads back the ACTIVE channel (account menu +
// account_advanced + 1.8.1: the settings page "Your channel") and only continues when it is the target. Anything else stops with a clear message.
// 1.8.1: the list is reached via youtube.com/channel_switcher?next=<url> (youtube.com/account opened directly is the settings page).
// 1.8.2: PRIMARY is the user's manual flow (sdSettingsSwitch): /account > "Add or manage your channel(s)" (same tab) > row > "Your channel";
// channel_switcher is only the fallback when that link is missing.
const sdSigninUrl = (au, pageId, next) => `https://www.youtube.com/signin?action_handle_signin=true&authuser=${au == null || isNaN(au) ? 0 : Number(au)}${pageId ? '&pageid=' + encodeURIComponent(pageId) : ''}&skip_identity_prompt=true&next=${encodeURIComponent(next || '/account')}`;
async function sdChName(channelId) {
  try { const t = await (await fetch('https://www.youtube.com/channel/' + channelId, { credentials: 'omit' })).text();
    const n = (t.match(/<meta property="og:title" content="([^"]*)"/) || [])[1] || '';
    const hd = (t.match(/"canonicalBaseUrl":"\/(@[^"]+)"/) || t.match(/"vanityChannelUrl":"https?:\/\/www\.youtube\.com\/(@[^"]+)"/) || [])[1] || '';
    const name = n.replace(/&amp;/g, '&').replace(/&#39;/g, "'").replace(/&quot;/g, '"').trim();
    let handle = ''; try { handle = decodeURIComponent(hd).toLowerCase(); } catch (_) { handle = hd.toLowerCase(); }
    return { name, handle };
  } catch (_) { return { name: '', handle: '' }; }
}
async function sdTarget(channelId, hint) {
  const t = await sdChName(channelId);
  const h = hint || {};
  const hh = String(h.chHandle || '').trim().toLowerCase();
  return { id: channelId, name: t.name || String(h.chName || '').trim(), handle: t.handle || (hh ? (hh[0] === '@' ? hh : '@' + hh) : '') };
}
// is what youtube.com reports as the ACTIVE channel the target? Any signal pointing at another channel = no. No signal at all = no.
// 1.8.2: opts.needPage = the Settings > Account "Your channel" signal (name, or its avatar link's channel ID / @handle) MUST match.
function sdMatch(w, t, opts) {
  if (!w) return { ok: false, why: 'active channel could not be read' };
  const pos = []; const neg = []; let pagePos = 0;
  const one = (ids) => (Array.isArray(ids) && ids.length === 1 ? ids[0] : '');
  const a = one(w.advIds); if (a) (a === t.id ? pos : neg).push('account_advanced=' + a);
  const m = one(w.menuIds); if (m) (m === t.id ? pos : neg).push('account menu=' + m);
  // (ytcfg CHANNEL_ID is not used: on a channel page it can be the channel being VIEWED, not the active one)
  if (w.menuHandle && t.handle) (String(w.menuHandle).toLowerCase() === t.handle ? pos : neg).push('handle=' + w.menuHandle);
  // 1.8.1: youtube.com/account (settings) says "Your channel: <name>"; a third signal (only when the target's name is known)
  const nrm = (x) => String(x || '').replace(/\s+/g, ' ').trim().toLowerCase();
  if (w.pageName && t.name) { const ok = nrm(w.pageName) === nrm(t.name); (ok ? pos : neg).push('settings page=' + w.pageName); if (ok) pagePos += 1; }
  // 1.8.2: the avatar/name link next to "Your channel" (channel ID or @handle) when the page has one
  if (w.pageChId) { const ok = w.pageChId === t.id; (ok ? pos : neg).push('settings link=' + w.pageChId); if (ok) pagePos += 1; }
  if (w.pageHandle && t.handle) { const ok = String(w.pageHandle).toLowerCase() === t.handle; (ok ? pos : neg).push('settings handle=' + w.pageHandle); if (ok) pagePos += 1; }
  const active = w.pageName || w.menuName || w.menuHandle || a || m || '';
  if (neg.length) return { ok: false, why: 'active is another channel (' + neg.join(', ') + ')', active };
  if (opts && opts.needPage && !pagePos) return { ok: false, why: 'Settings > Account "Your channel" could not be read', active };
  if (!pos.length) return { ok: false, why: 'active channel could not be read', active };
  return { ok: true, why: pos.join(', '), active };
}
// MAIN world, any www.youtube.com page: which channel is active right now (account menu + account_advanced + ytcfg)
async function ytWho() {
  const yc = window.ytcfg;
  const g = (k) => { try { const v = yc && yc.get && yc.get(k); if (v !== undefined && v !== null) return v; } catch (_) {} return yc && yc.data_ ? yc.data_[k] : undefined; };
  const out = { si: null, del: '', cfgCh: '', menuIds: [], menuHandle: '', menuName: '', pageName: '', pageChId: '', pageHandle: '', advIds: [], loggedIn: g('LOGGED_IN') !== false, err: [] };
  // 1.8.1: the youtube.com/account SETTINGS page shows "Your channel: <name>" (label and name may be separate text nodes)
  // 1.8.2: plus the avatar/name link after the label (before "Add or manage your channel(s)"): /channel/UC.. or /@handle
  try {
    if (document.body && /^\/account\/?$/.test(location.pathname)) {
      const tw = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT); const parts = []; let n;
      while ((n = tw.nextNode()) && parts.length < 4000) { const v = String(n.nodeValue || '').replace(/\s+/g, ' ').trim(); if (v) parts.push({ v, n }); }
      for (let i = 0; i < parts.length; i++) {
        const mm = parts[i].v.match(/^your channel\b\s*:?\s*(.*)$/i); if (!mm) continue;
        const nm = (mm[1] || (parts[i + 1] && parts[i + 1].v) || '').trim(); if (nm && !/^(channel status|add or manage|view advanced)/i.test(nm)) out.pageName = nm;
        const label = parts[i].n; const stop = parts.find((x, j) => j > i && /^add or manage/i.test(x.v));
        for (const a of document.querySelectorAll('a')) {
          const pos = label.compareDocumentPosition(a); if (!(pos & 4) && !(pos & 8)) continue; // after the label
          if (stop && !(a.compareDocumentPosition(stop.n) & 4)) break; // ... and before "Add or manage"
          const h = a.getAttribute('href') || ''; const mi = h.match(/\/channel\/(UC[\w-]{22})/); const mh = h.match(/^(?:https?:\/\/www\.youtube\.com)?\/(@[^/?#]+)/);
          if (mi || mh) { if (mi) out.pageChId = mi[1]; if (mh) { try { out.pageHandle = decodeURIComponent(mh[1]).toLowerCase(); } catch (_) { out.pageHandle = mh[1].toLowerCase(); } } break; }
        }
        break;
      }
    }
  } catch (_) {}
  const si = g('SESSION_INDEX'); out.si = si === undefined || si === null || si === '' ? null : Number(si);
  out.del = String(g('DELEGATED_SESSION_ID') || ''); out.cfgCh = String(g('CHANNEL_ID') || '');
  const ck = (n) => { const mm = document.cookie.match(new RegExp('(?:^|; )' + n + '=([^;]*)')); return mm ? decodeURIComponent(mm[1]) : ''; };
  const h = { 'Content-Type': 'application/json', 'X-Origin': location.origin, 'X-Youtube-Client-Name': '1' };
  try {
    const sap = ck('SAPISID') || ck('__Secure-3PAPISID');
    if (sap && crypto && crypto.subtle) { const ts = Math.floor(Date.now() / 1000); const d = await crypto.subtle.digest('SHA-1', new TextEncoder().encode(ts + ' ' + sap + ' ' + location.origin)); h.Authorization = 'SAPISIDHASH ' + ts + '_' + [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join(''); }
  } catch (_) {}
  if (out.si !== null) h['X-Goog-AuthUser'] = String(out.si);
  if (out.del) h['X-Goog-PageId'] = out.del;
  const ctx = g('INNERTUBE_CONTEXT'); if (ctx && ctx.client) h['X-Youtube-Client-Version'] = ctx.client.clientVersion;
  const key = g('INNERTUBE_API_KEY');
  const tx = (x) => (!x ? '' : typeof x === 'string' ? x : (x.simpleText || (x.runs || []).map((r) => r.text).join('') || ''));
  try {
    const r = await fetch('/youtubei/v1/account/account_menu?prettyPrint=false' + (key ? '&key=' + encodeURIComponent(key) : ''), { method: 'POST', credentials: 'include', headers: h, body: JSON.stringify({ context: ctx || { client: { clientName: 'WEB', clientVersion: '2.20250101.00.00' } } }) });
    if (r.ok) {
      const j = await r.json(); const seen = new Set(); const st = [j]; const ids = [];
      while (st.length) {
        const o = st.pop(); if (!o || typeof o !== 'object' || seen.has(o)) continue; seen.add(o);
        if (o.activeAccountHeaderRenderer) { const a = o.activeAccountHeaderRenderer; out.menuName = tx(a.accountName).trim(); out.menuHandle = tx(a.channelHandle).trim().toLowerCase(); }
        if (o.browseEndpoint && /^UC[\w-]{22}$/.test(o.browseEndpoint.browseId || '')) ids.push(o.browseEndpoint.browseId);
        for (const k in o) if (o[k] && typeof o[k] === 'object') st.push(o[k]);
      }
      out.menuIds = [...new Set(ids)];
    } else out.err.push('account_menu ' + r.status);
  } catch (e) { out.err.push('account_menu ' + ((e && e.message) || e)); }
  try {
    const r = await fetch('/account_advanced', { credentials: 'include' });
    if (r.ok) {
      const t = await r.text();
      const mm = t.match(/ytInitialData\s*=\s*(\{[\s\S]*?\});\s*<\/script>/);
      out.advIds = [...new Set((mm ? mm[1] : '').match(/UC[\w-]{22}/g) || [])];
    } else out.err.push('account_advanced ' + r.status);
  } catch (e) { out.err.push('account_advanced ' + ((e && e.message) || e)); }
  return out;
}
// MAIN world, youtube.com/account or /channel_switcher: the target channel's row in "All channels" (+ the account switcher data).
// Match order: channel ID, then @handle, then exact name (a name shared by two rows is refused). Returns its sign-in link and where to click.
async function swRows(t, withApi) {
  const items = [];
  const tx = (x) => (!x ? '' : typeof x === 'string' ? x : (x.simpleText || (x.runs || []).map((r) => r.text).join('') || x.content || ''));
  const qp = (u, k) => { try { return new URL(u, location.origin).searchParams.get(k); } catch (_) { return null; } };
  const linesOf = (el) => {
    const s = (el.innerText !== undefined && el.innerText !== null && el.innerText !== '') ? el.innerText : null;
    if (s) return s.split('\n').map((x) => x.trim()).filter(Boolean);
    const out = []; const w = (n) => { for (const c of n.childNodes) { if (c.nodeType === 3) { const v = c.nodeValue.trim(); if (v) out.push(v); } else if (c.nodeType === 1) w(c); } }; w(el); return out;
  };
  // 1.8.1: row links carry next=<target url>, which contains the TARGET's channel ID on every row; never read IDs from next/continue
  const noNext = (x) => String(x || '').replace(/((?:[?&]|\\u0026)(?:next|continue|followup|return_to)=)[^&"\\\s]*/gi, '$1');
  const fromObj = (o, src, el, auDef) => {
    let js = ''; try { js = JSON.stringify(o); } catch (_) { return; }
    const it = { src, el: el || null, ids: noNext(js).match(/UC[\w-]{22}/g) || [], name: tx(o.accountName || o.title || o.channelTitle).trim(), handle: '', au: null, pageId: '', url: '', selected: !!o.isSelected };
    const hd = tx(o.channelHandle).trim() || tx(o.accountByline).trim(); if (/^@\S+$/.test(hd)) it.handle = hd.toLowerCase();
    const ep = o.serviceEndpoint || o.navigationEndpoint || {};
    const sel = ep.selectActiveIdentityEndpoint;
    if (sel) for (const tk of sel.supportedTokens || []) {
      if (tk.pageIdToken) it.pageId = String(tk.pageIdToken.pageId || '');
      if (tk.offlineCacheKeyToken && tk.offlineCacheKeyToken.clientCacheKey) it.ids.push('UC' + tk.offlineCacheKeyToken.clientCacheKey);
      if (tk.accountSigninToken && tk.accountSigninToken.signinUrl) it.url = tk.accountSigninToken.signinUrl;
    }
    if (!it.url) { const u = (ep.urlEndpoint && ep.urlEndpoint.url) || (ep.commandMetadata && ep.commandMetadata.webCommandMetadata && ep.commandMetadata.webCommandMetadata.url) || ''; if (/signin|pageid=/.test(u)) it.url = u; }
    if (it.url) { const a = qp(it.url, 'authuser'); if (a !== null && a !== '') it.au = Number(a); const p = qp(it.url, 'pageid'); if (p && !it.pageId) it.pageId = p; }
    if (it.au === null) { const m = js.match(/authuser(?:=|\\u003d)(\d+)/); if (m) it.au = Number(m[1]); else if (auDef != null) it.au = auDef; }
    it.ids = [...new Set(it.ids)];
    items.push(it);
  };
  const walk = (root, src, el, auDef) => {
    const seen = new Set(); const st = [root];
    while (st.length) {
      const o = st.pop(); if (!o || typeof o !== 'object' || seen.has(o)) continue; seen.add(o);
      if (o.accountName || (o.serviceEndpoint && o.serviceEndpoint.selectActiveIdentityEndpoint)) { fromObj(o, src, el, auDef); continue; }
      for (const k in o) if (o[k] && typeof o[k] === 'object') st.push(o[k]);
    }
  };
  try { if (window.ytInitialData) walk(window.ytInitialData, 'page'); } catch (_) {}
  const all = []; const deep = (root) => { for (const el of root.querySelectorAll('*')) { all.push(el); if (el.shadowRoot) deep(el.shadowRoot); } }; deep(document);
  for (const el of all) {
    const tag = el.tagName.toLowerCase();
    if (/account-item|channel-switcher|account-section|compact-link/.test(tag)) {
      const d = el.data || (el.__data && el.__data.data) || (el.polymerController && el.polymerController.data) || null;
      // 1.8.5: only a single channel ROW element may be clicked; a container (channel-switcher / account-section) holds all rows,
      // and its center is some other channel (that was the "wrong channel selected" bug)
      let rowEl = null; if (/account-item/.test(tag)) { rowEl = el; for (let q = el.parentElement; q; q = q.parentElement) if (/account-item/.test(q.tagName.toLowerCase())) { rowEl = null; break; } }
      if (d && typeof d === 'object') walk(d, 'dom', rowEl);
    }
    if (tag === 'a' && el.getAttribute('href')) {
      const href = el.getAttribute('href');
      if (!/pageid=|\/signin\?|channel_switcher|authuser=|\/channel\/UC[\w-]{22}/.test(href)) continue;
      const ln = linesOf(el); if (!ln.length) continue;
      const full = new URL(href, location.origin).href;
      const it = { src: 'link', el, ids: (noNext(href) + ' ' + (el.getAttribute('data-channel-id') || '')).match(/UC[\w-]{22}/g) || [], name: ln[0], handle: (ln.find((x) => /^@\S+$/.test(x)) || '').toLowerCase(), au: null, pageId: qp(full, 'pageid') || '', url: full, selected: /✓|\u2713/.test(ln.join(' ')) };
      const a = qp(full, 'authuser'); if (a !== null && a !== '') it.au = Number(a);
      items.push(it);
    }
  }
  if (withApi) {
    for (let au = 0; au < 6; au++) {
      try {
        const r = await fetch('/getAccountSwitcherEndpoint', { credentials: 'include', headers: { 'X-Goog-AuthUser': String(au) } }); if (!r.ok) continue;
        const j = JSON.parse((await r.text()).replace(/^\)\]\}'\s*/, '')); walk(j, 'api' + au, null, au);
      } catch (_) {}
    }
  }
  const nm = String(t.name || '').trim().toLowerCase(); const hd = String(t.handle || '').trim().toLowerCase();
  for (const it of items) {
    it.score = it.ids.includes(t.id) ? 3 : (hd && it.handle === hd) ? 2 : (nm && it.name.trim().toLowerCase() === nm) ? 1 : 0;
    // an item that names another channel ID is never this channel, even if the name is the same
    if (it.score < 3 && it.ids.length && it.ids.every((x) => x !== t.id) && it.ids.some((x) => /^UC/.test(x))) it.score = 0;
  }
  const hits = items.filter((x) => x.score > 0).sort((a, b) => b.score - a.score);
  const names = [...new Set(items.map((x) => x.name).filter(Boolean))].slice(0, 30);
  if (!hits.length) return { rows: items.length, names, best: null };
  const top = hits[0].score;
  if (top === 1) { const keys = new Set(hits.filter((x) => x.score === 1).map((x) => x.pageId || x.url || x.name + '|' + x.au)); if (keys.size > 1) return { rows: items.length, names, best: null, ambiguous: true }; }
  const best = hits[0];
  // merge what the other hits for the same channel know (the DOM row has the element, the switcher data has authuser / pageid)
  const same = hits.filter((x) => x.score === top);
  const pick = (k) => { for (const x of same) if (x[k] !== null && x[k] !== undefined && x[k] !== '') return x[k]; return k === 'au' ? null : ''; };
  const res = { by: top === 3 ? 'id' : top === 2 ? 'handle' : 'name', au: pick('au'), pageId: pick('pageId'), url: pick('url'), name: best.name, handle: best.handle, x: null, y: null };
  // find the visible row by its text (fresh DOM walk; rows can be re-rendered while the list loads)
  const byText = () => {
    const fresh = []; const dp = (root) => { for (const e of root.querySelectorAll('*')) { fresh.push(e); if (e.shadowRoot) dp(e.shadowRoot); } }; dp(document);
    let bestA = null;
    for (const e of fresh) {
      const ln = linesOf(e).map((x) => x.toLowerCase()); if (!ln.length || ln.length > 6) continue;
      if (!((hd && ln.includes(hd)) || (nm && ln[0] === nm))) continue;
      const r = e.getBoundingClientRect(); if (!r.width || !r.height) continue;
      if (!bestA || r.width * r.height < bestA.a) bestA = { e, a: r.width * r.height };
    }
    return bestA ? bestA.e : null;
  };
  const prep = (e) => { const a = e.closest ? (e.closest('a') || e.querySelector('a')) : null; if (a && a.getAttribute('target')) a.removeAttribute('target'); return a; };
  // 1.8.5: the row is found by its OWN text first (its @handle line, else its exact name line); the data element only as a fallback
  const okRow = (e) => { if (!e) return false; const ln = linesOf(e).map((x) => x.toLowerCase()); return ln.length > 0 && ln.length <= 6 && ((hd && ln.includes(hd)) || (!hd && nm && ln[0] === nm) || (nm && ln[0] === nm && (!hd || !ln.some((x) => /^@\S+$/.test(x))))); };
  let el = byText();
  if (!el) { const d = (same.find((x) => x.el) || {}).el || null; if (okRow(d)) el = d; }
  if (el) {
    const a = prep(el); // the ↗ row must open in this tab, not a new one
    if (!res.url && a && a.getAttribute('href')) res.url = new URL(a.getAttribute('href'), location.origin).href;
    try { el.scrollIntoView({ block: 'center' }); } catch (_) {}
    await new Promise((z) => setTimeout(z, 300));
    let r = el.isConnected === false ? { width: 0, height: 0 } : el.getBoundingClientRect();
    if (!r.width || !r.height) { const e2 = byText(); if (e2) { el = e2; prep(el); r = el.getBoundingClientRect(); } }
    if (r.width && r.height) {
      // 1.8.5: click a point inside the row's name text (left part), and only if what is under that point really is this row
      const x0 = Math.round(r.left + Math.min(r.width / 2, 120)); const y0 = Math.round(r.top + r.height / 2);
      let hit = document.elementFromPoint(x0, y0); for (let k = 0; hit && hit.shadowRoot && k < 8; k++) { const h2 = hit.shadowRoot.elementFromPoint(x0, y0); if (!h2 || h2 === hit) break; hit = h2; }
      let under = false; for (let q = hit; q; q = q.parentElement || (q.getRootNode && q.getRootNode().host) || null) { if (q === el) { under = true; break; } }
      if (under || okRow(el)) { let rowTxt = ''; for (let q = hit; q && !rowTxt; q = q.parentElement || (q.getRootNode && q.getRootNode().host) || null) { const ln = linesOf(q).map((x) => x.toLowerCase()); if (ln.length >= 2 && ln.length <= 6) rowTxt = ln.join(' | '); }
        const good = under && (!rowTxt || (hd ? rowTxt.includes(hd) : rowTxt.split(' | ')[0] === nm));
        if (good) { res.x = x0; res.y = y0; } else res.under = rowTxt || 'nothing';
      }
    }
  }
  return { rows: items.length, names, best: res };
}
// ---------- 1.8.1: reach the "All channels" grid ----------
// Real Chrome: youtube.com/account opened directly is the SETTINGS page ("Your channel: <name>"), NOT the channel list. The list only
// appears via youtube.com/channel_switcher?next=<url>: a dark blank page for 1-2 s, then the address bar flips to youtube.com/account (SPA)
// and the grid renders. So the URL is never "ready" by itself: the page content (rows) decides.
const SW_URL = (next) => 'https://www.youtube.com/channel_switcher?next=' + encodeURIComponent(next || 'https://www.youtube.com/account');
// MAIN world: state of the page. rows = channel rows of the grid; settings = the account settings page
function swGrid() {
  const all = []; const deep = (root) => { for (const el of root.querySelectorAll('*')) { all.push(el); if (el.shadowRoot) deep(el.shadowRoot); } }; if (document.body) deep(document);
  const txt = document.body ? (document.body.innerText || document.body.textContent || '') : '';
  let rows = 0;
  for (const el of all) { if (!/account-item/.test(el.tagName.toLowerCase())) continue; let inner = false; for (let q = el.parentElement; q; q = q.parentElement) if (/account-item/.test(q.tagName.toLowerCase())) { inner = true; break; } if (!inner) rows += 1; }
  if (!rows) for (const el of all) { if (el.tagName === 'A' && /\/signin\?[^#]*(pageid=|authuser=)|[?&]pageid=/.test(el.getAttribute('href') || '')) rows += 1; }
  const search = all.some((e) => e.tagName === 'INPUT' && /search your channels/i.test((e.getAttribute('placeholder') || '') + ' ' + (e.getAttribute('aria-label') || '')));
  return { rows, search, allCh: /all channels/i.test(txt), settings: !rows && /choose how you appear|your channel\b/i.test(txt), href: location.href };
}
// MAIN world: scroll so a long list loads its next rows
function swScroll() {
  const all = []; const deep = (root) => { for (const el of root.querySelectorAll('*')) { all.push(el); if (el.shadowRoot) deep(el.shadowRoot); } }; if (document.body) deep(document);
  const rows = all.filter((e) => /account-item/.test(e.tagName.toLowerCase()) || (e.tagName === 'A' && /\/signin\?|pageid=/.test(e.getAttribute('href') || '')));
  try { if (rows.length) rows[rows.length - 1].scrollIntoView({ block: 'end' }); } catch (_) {}
  try { window.scrollTo(0, Math.max(document.documentElement.scrollHeight || 0, document.body ? document.body.scrollHeight : 0, 100000)); } catch (_) {}
  for (const el of all) { try { if (el.scrollHeight > el.clientHeight + 20 && /auto|scroll/.test(getComputedStyle(el).overflowY)) el.scrollTop = el.scrollHeight; } catch (_) {} }
  return rows.length;
}
// MAIN world: type into "Search your channels" (if the grid has it)
function swSearch(q) {
  const all = []; const deep = (root) => { for (const el of root.querySelectorAll('*')) { all.push(el); if (el.shadowRoot) deep(el.shadowRoot); } }; if (document.body) deep(document);
  const inp = all.find((e) => e.tagName === 'INPUT' && /search your channels/i.test((e.getAttribute('placeholder') || '') + ' ' + (e.getAttribute('aria-label') || '')));
  if (!inp) return false;
  try { inp.focus(); } catch (_) {}
  const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; set.call(inp, String(q || ''));
  for (const t of ['input', 'change']) inp.dispatchEvent(new Event(t, { bubbles: true, composed: true }));
  inp.dispatchEvent(new KeyboardEvent('keyup', { bubbles: true, composed: true, key: 'a' }));
  // 1.8.5: Enter, like the user does after typing the name
  for (const t of ['keydown', 'keypress', 'keyup']) inp.dispatchEvent(new KeyboardEvent(t, { bubbles: true, composed: true, key: 'Enter', code: 'Enter', keyCode: 13, which: 13 }));
  return true;
}
// 1.8.5: MAIN world: what is in "Search your channels" now
function swSearchVal() {
  const all = []; const deep = (root) => { for (const el of root.querySelectorAll('*')) { all.push(el); if (el.shadowRoot) deep(el.shadowRoot); } }; if (document.body) deep(document);
  const inp = all.find((e) => e.tagName === 'INPUT' && /search your channels/i.test((e.getAttribute('placeholder') || '') + ' ' + (e.getAttribute('aria-label') || '')));
  return inp ? String(inp.value || '') : '';
}
// MAIN world, settings page: the "Add or manage your channel(s)" link (opens the list in THIS tab). 1.8.2: shadow DOM aware, text first.
async function swManage() {
  const all = []; const deep = (root) => { for (const el of root.querySelectorAll('*')) { all.push(el); if (el.shadowRoot) deep(el.shadowRoot); } }; if (document.body) deep(document);
  const links = all.filter((x) => x.tagName === 'A');
  const a = links.find((x) => /add or manage your channel/i.test(x.textContent || '')) || links.find((x) => /channel_switcher/.test(x.getAttribute('href') || ''));
  if (!a) return null;
  a.removeAttribute('target'); // must stay in this tab
  try { a.scrollIntoView({ block: 'center' }); } catch (_) {}
  await new Promise((z) => setTimeout(z, 200));
  const r = a.getBoundingClientRect();
  return { href: a.getAttribute('href') ? new URL(a.getAttribute('href'), location.origin).href : '', x: r.width ? Math.round(r.left + Math.min(40, r.width / 2)) : null, y: r.height ? Math.round(r.top + r.height / 2) : null };
}
// 1.8.4: MAIN world: where the "Search your channels" box is (for a real click + real typing)
async function swSearchBox() {
  const all = []; const deep = (root) => { for (const el of root.querySelectorAll('*')) { all.push(el); if (el.shadowRoot) deep(el.shadowRoot); } }; if (document.body) deep(document);
  let inp = all.find((e) => e.tagName === 'INPUT' && /search your channels/i.test((e.getAttribute('placeholder') || '') + ' ' + (e.getAttribute('aria-label') || '')));
  if (!inp) { const lab = all.find((e) => !e.children.length && /^search your channels$/i.test((e.textContent || '').trim())); if (lab) { const host = lab.closest('form,div,yt-searchbox,ytd-searchbox') || lab; inp = host.querySelector ? host.querySelector('input') : null; if (!inp) { const r = lab.getBoundingClientRect(); if (r.width) return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2), label: true }; } } }
  if (!inp) return null;
  try { inp.scrollIntoView({ block: 'center' }); } catch (_) {}
  await new Promise((z) => setTimeout(z, 200));
  try { inp.focus(); const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; set.call(inp, ''); inp.dispatchEvent(new Event('input', { bubbles: true, composed: true })); } catch (_) {}
  const r = inp.getBoundingClientRect();
  return r.width ? { x: Math.round(r.left + Math.min(60, r.width / 2)), y: Math.round(r.top + r.height / 2) } : { x: null, y: null };
}
// 1.8.4: type the channel's name (then @handle) into "Search your channels" like a person, and find the row in the filtered list
async function sdSearchFind(tabId, t) {
  let r = null;
  for (const q of [t.name, t.handle && t.handle.replace(/^@/, ''), t.handle].filter(Boolean)) {
    const b = await main(tabId, swSearchBox).catch(() => null); if (!b) return r;
    if (b.x !== null) await sdTrustedClick(tabId, b.x, b.y).catch(() => {});
    await sleep(300);
    // 1.8.5: like the user: type the name, press Enter -> only that channel stays in the list
    await sdTrustedType(tabId, q, true).catch(() => {});
    await sleep(400);
    const typed = await main(tabId, swSearchVal).catch(() => '');
    if (b.x === null || String(typed || '').trim().toLowerCase() !== String(q).trim().toLowerCase()) await main(tabId, swSearch, [q]).catch(() => false);
    for (let k = 0; k < 12; k++) { await sleep(700); const r2 = await main(tabId, swRows, [t, false]).catch(() => null); if (r2 && (r2.best || r2.ambiguous)) return r2; if (r2) r = r2; }
  }
  return r;
}
// 1.8.4: while switching, the Helper window is moved fully on screen (without taking focus): a window parked off-screen can leave the
// "All channels" grid spinning forever. It is parked again when the switch ends.
async function sdShow(on) {
  if (sdWin == null) return;
  try {
    if (on) { const lf = await chrome.windows.getLastFocused().catch(() => null); const L = lf && lf.width ? (lf.left || 0) + 40 : 40; const T = lf && lf.width ? (lf.top || 0) + 40 : 40; await chrome.windows.update(sdWin, { left: L, top: T, state: 'normal', drawAttention: false }); }
    else { const lf = await chrome.windows.getLastFocused({ windowTypes: ['normal'] }).catch(() => null); if (lf && lf.id !== sdWin && lf.width) await chrome.windows.update(sdWin, { left: (lf.left || 0) + lf.width - 60, top: (lf.top || 0) + 40 }); }
  } catch (_) {}
}
// wait (~15 s) until the grid has rows; the URL alone never counts
async function sdGridWait(tabId, tries = 30) {
  let g = null;
  for (let k = 0; k < tries; k++) { g = await main(tabId, swGrid).catch(() => null); if (g && (g.rows > 0 || (g.search && k >= 6))) return g; await sleep(500); }
  return g;
}
// find the target row in the (long, lazily loaded) grid: scroll until the row count stops growing, then "Search your channels"
async function sdListFind(tabId, t, withApi) {
  let r = null; let prev = -1; let same = 0;
  for (let k = 0; k < 25; k++) {
    r = await main(tabId, swRows, [t, false]).catch(() => null);
    if (r && r.ambiguous) return r;
    if (r && r.best && r.best.by !== 'name') return r; // ID / @handle: unique, done
    const g = await main(tabId, swGrid).catch(() => null); const n = g ? g.rows : 0;
    if (n === prev) { same += 1; if (same >= 2) break; } else same = 0; // a name match is only trusted once the whole list is loaded
    prev = n;
    await main(tabId, swScroll).catch(() => 0); await sleep(700);
  }
  if (r && (r.best || r.ambiguous)) return r;
  for (const q of [t.handle, t.name].filter(Boolean)) {
    const ok = await main(tabId, swSearch, [q]).catch(() => false); if (!ok) break;
    for (let k = 0; k < 6; k++) { await sleep(600); const r2 = await main(tabId, swRows, [t, false]).catch(() => null); if (r2 && (r2.best || r2.ambiguous)) return r2; if (r2) r = r2; }
  }
  if (withApi) { const r3 = await main(tabId, swRows, [t, true]).catch(() => null); if (r3 && (r3.best || r3.ambiguous)) return r3; }
  return r;
}
// open the grid in THIS tab: channel_switcher?next=... (primary), else the settings page's "Add or manage your channel(s)" link
async function sdOpenList(tabId, t, next, withApi) {
  const href = await sdNav(tabId, SW_URL(next)).catch(() => '');
  if (isLoginUrl(href)) return { login: true };
  let g = await sdGridWait(tabId);
  if (!g || !g.rows) {
    await sdNav(tabId, 'https://www.youtube.com/account').catch(() => '');
    const p = await main(tabId, swManage).catch(() => null);
    if (p && p.x !== null) { await sdTrustedClick(tabId, p.x, p.y).catch(() => {}); g = await sdGridWait(tabId, 20); }
    if ((!g || !g.rows) && p && /^https:\/\/www\.youtube\.com\//.test(p.href)) { await sdNav(tabId, p.href).catch(() => ''); g = await sdGridWait(tabId, 20); }
  }
  if (!g || !g.rows) return { noGrid: true, r: null };
  return { r: await sdListFind(tabId, t, withApi) };
}
// real click on the row, then wait until the tab left the grid (navigated to next / reloaded)
async function sdRowClick(tabId, b) {
  await sdTrustedClick(tabId, b.x, b.y).catch(() => {});
  for (let k = 0; k < 20; k++) {
    await sleep(700);
    const u = await chrome.tabs.get(tabId).then((x) => x.url || '', () => '');
    if (u && !/^https:\/\/www\.youtube\.com\/(channel_switcher|account)\b/.test(u)) break;
    const g = await main(tabId, swGrid).catch(() => null);
    if (g && !g.rows) break;
  }
  await sleep(1500);
}
// ---------- 1.8.2: the user's own manual flow (primary) ----------
// 1. youtube.com/account (Settings > Account: "Your channel: <name>")  2. real click on "Add or manage your channel(s)": same tab, URL stays
// /account, spinner, then the "All channels" grid  3. real click on the target row's center (@handle, then exact name; a channel ID only
// when the row's own data carries it)  4. back on Settings > Account: "Your channel" must now be the target (else retry once, then abort).
// The 1.8.1 channel_switcher route is used only when the "Add or manage your channel(s)" link is missing.
// wait until the tab shows the Settings > Account view again (no grid rows, "Your channel" text)
async function sdSettingsWait(tabId, tries = 24) {
  let g = null;
  for (let k = 0; k < tries; k++) { g = await main(tabId, swGrid).catch(() => null); if (g && !g.rows && g.settings) return g; await sleep(500); }
  return g;
}
// tabs opened while the Helper clicks (a link/row that still opens a new tab): closed, the Helper never leaves extra tabs behind
function sdTabWatch(tabId) {
  const created = []; const onC = (tb) => { if (tb && tb.id != null && tb.id !== tabId) created.push(tb); };
  try { chrome.tabs.onCreated.addListener(onC); } catch (_) {}
  const before = chrome.tabs.query({}).then((ts) => new Set(ts.map((x) => x.id)), () => new Set());
  const yt = (u) => /^https:\/\/(www\.youtube\.com\/(channel_switcher|account|signin)|accounts\.google\.com\/)/.test(u || '');
  const sweep = async () => {
    const b = await before; const ts = await chrome.tabs.query({}).catch(() => []); const ids = new Set();
    for (const x of created) if (x.openerTabId === tabId || yt(x.pendingUrl || x.url)) ids.add(x.id);
    for (const x of ts) if (x.id !== tabId && !b.has(x.id) && (x.openerTabId === tabId || yt(x.url || x.pendingUrl))) ids.add(x.id);
    let n = 0; for (const id of ids) { if (await chrome.tabs.remove(id).then(() => true, () => false)) n += 1; sdDbg.delete(id); }
    created.length = 0; return n;
  };
  return { sweep, async stop() { const n = await sweep(); try { chrome.tabs.onCreated.removeListener(onC); } catch (_) {} return n; } };
}
// one pass of steps 1-3 in the Helper tab. { login } | { noLink } | { noGrid } | { r, notListed|ambiguous|notVisible } | { clicked, r }
async function sdSettingsSwitch(tabId, t) {
  // 1. Settings > Account
  const cur = await chrome.tabs.get(tabId).then((x) => x.url || '', () => '');
  let g = await main(tabId, swGrid).catch(() => null);
  if (!/^https:\/\/www\.youtube\.com\/account\/?([?#]|$)/.test(cur) || !g || g.rows || !g.settings) {
    const href = await sdNav(tabId, 'https://www.youtube.com/account').catch(() => '');
    if (isLoginUrl(href)) return { login: true };
    g = await sdSettingsWait(tabId, 10);
  }
  // 2. "Add or manage your channel(s)"
  let p = null; for (let k = 0; k < 6 && !p; k++) { p = await main(tabId, swManage).catch(() => null); if (!p) await sleep(500); }
  if (!p) return { noLink: true };
  const watch = sdTabWatch(tabId);
  await sdShow(true);
  try {
    let gg = null;
    if (p.x !== null) { await sdTrustedClick(tabId, p.x, p.y).catch(() => {}); gg = await sdGridWait(tabId, 60); }
    if (!gg || !gg.rows) {
      await watch.sweep(); // a new tab, if the link still opened one, is closed; the link's own address is opened in THIS tab instead
      if (/^https:\/\/www\.youtube\.com\//.test(p.href || '')) { const h = await sdNav(tabId, p.href).catch(() => ''); if (isLoginUrl(h)) return { login: true }; gg = await sdGridWait(tabId, 60); }
    }
    if (!gg || !(gg.rows || gg.search)) return { noGrid: true };
    // 3. the target row: 1.8.4 first "Search your channels" with the channel name (exact, like the user does), then the full list
    let r = await sdSearchFind(tabId, t);
    if (!r || !(r.best || r.ambiguous) || (r.best && r.best.x === null)) { const r2 = await sdListFind(tabId, t, false); if (r2 && (r2.best || r2.ambiguous)) r = r2; else if (!r) r = r2; }
    if (!r || !r.best) return { r, ambiguous: !!(r && r.ambiguous), notListed: !(r && r.ambiguous) };
    if (r.best.x === null) return { r, notVisible: true };
    await sdRowClick(tabId, r.best);
    await sdSettingsWait(tabId, 24); // 4. back on Settings > Account (same tab)
    return { clicked: true, r };
  } finally { await watch.stop(); await sdShow(false); }
}
// switch youtube.com in the Helper's tab to channelId and verify it. { ok, au, pageId, name, handle, via } | { ok:false, error, step }
async function sdSwitchTo(tabId, channelId, hint, next) {
  const t = await sdTarget(channelId, hint);
  if (!SD_SWITCH) { const k = await sdAuGet(channelId); return { ok: true, au: k ? k.au : 0, pageId: k ? k.pageId : '', name: t.name, handle: t.handle, via: 'no switch' }; }
  const label = t.name ? `"${t.name}"${t.handle ? ' ' + t.handle : ''} (${channelId})` : channelId;
  const tried = []; let lastActive = ''; let notListed = 0; let ambiguous = false; let noGrid = 0;
  const read = async () => { let w = null; for (let k = 0; k < 3 && !w; k++) { w = await main(tabId, ytWho).catch(() => null); if (!w) await sleep(800); } return w; };
  // verify on the settings page (youtube.com/account): account menu + account_advanced + "Your channel: <name>"
  // 1.8.3: verify on the Google account the switch landed on (authuser), so a channel on a second Gmail can be verified too
  const verify = async (strict, si) => {
    const href = await sdNav(tabId, 'https://www.youtube.com/account' + (si !== null && si !== undefined && si !== '' ? `?authuser=${si}` : '')).catch(() => '');
    if (isLoginUrl(href)) return { login: true };
    await sdSettingsWait(tabId, 6);
    const w = await read();
    const m = sdMatch(w, t, { needPage: !!strict }); if (m.active) lastActive = m.active;
    return { w, m, lenient: strict ? sdMatch(w, t) : m };
  };
  // 1.8.2 step 4: read "Your channel" on the page the row click landed on (re-open /account only when it is not readable there)
  const verifyHere = async () => {
    let w = await read();
    if (!w || !(w.pageName || w.pageChId || w.pageHandle)) { const v = await verify(true); return v; }
    const m = sdMatch(w, t, { needPage: true }); if (m.active) lastActive = m.active;
    return { w, m };
  };
  const done = async (v, via) => {
    const au = v.w.si === null || v.w.si === undefined ? 0 : v.w.si;
    await sdAuSet(channelId, { au, pageId: v.w.del || '' });
    return { ok: true, au, pageId: v.w.del || '', name: t.name, handle: t.handle, via, check: v.m.why };
  };
  const signin = { ok: false, step: 'sign-in', error: 'Is Chrome me YouTube signed in nahi hai. / youtube.com is not signed in in this Chrome. Sign in to YouTube here, then retry.' };
  let v = await verify(true);
  if (v.login) return signin;
  if (v.m.ok) return done(v, 'already active');
  // ===== primary: Settings > Account > "Add or manage your channel(s)" > row > "Your channel" =====
  let usedPrimary = false;
  for (let att = 1; att <= 2; att++) {
    const s = await sdSettingsSwitch(tabId, t);
    if (s.login) return { ...signin, error: 'YouTube ne sign-in maanga. / youtube.com asked for a sign-in while switching channel.' };
    if (s.noLink) { if (att === 1) tried.push('settings: "Add or manage your channel(s)" link not found'); break; }
    usedPrimary = true;
    if (s.noGrid) { noGrid += 1; tried.push(`settings #${att}: All channels list did not load`); continue; }
    if (s.ambiguous) { ambiguous = true; tried.push(`settings #${att}: two rows have this name`); break; }
    if (s.notListed) { notListed += 1; tried.push(`settings #${att}: channel not in the list` + (s.r && s.r.names && s.r.names.length ? ' [' + s.r.names.slice(0, 12).join(', ') + ']' : '')); continue; }
    if (s.notVisible) { tried.push(`settings #${att}: row not visible` + (s.r && s.r.best && s.r.best.under ? ` (under the click point: ${s.r.best.under})` : '')); continue; }
    v = await verifyHere();
    if (v.login) return signin;
    if (v.m.ok) return done(v, 'settings page → All channels → row click');
    // 1.8.3: check again after a fresh reload, on the account the click landed on (the page can show the old channel until reloaded)
    { const si = v.w && v.w.si; await sleep(1500); const v2 = await verify(true, si); if (v2.login) return signin; if (v2.m.ok) return done(v2, 'row click (verified after reload)'); if (si) { const v3 = await verify(false, si); if (v3.m && v3.m.ok) return done(v3, 'row click (verified on authuser ' + si + ')'); } }
    tried.push(`settings #${att}: ${v.m.why}`);
  }
  if (!ambiguous) { // 1.8.3: the other ways are tried whenever the settings-page click did not verify (not only when its link is missing)
    // ===== fallback (1.8.1): the link is missing -> channel_switcher?next=..., remembered sign-in, row sign-in link =====
    if (v.lenient && v.lenient.ok) return done({ w: v.w, m: v.lenient }, 'already active');
    const known = await sdAuGet(channelId);
    const plan = (known ? ['known'] : []).concat(['click', 'link']);
    for (const how of plan) {
      const watch = sdTabWatch(tabId);
      try {
        if (how === 'known') {
          await sdNav(tabId, sdSigninUrl(known.au, known.pageId)).catch(() => '');
        } else {
          const o = await sdOpenList(tabId, t, next, how === 'link');
          if (o.login) return { ok: false, step: 'sign-in', error: 'YouTube ne sign-in maanga. / youtube.com asked for a sign-in while opening the channel list.' };
          const r = o.r;
          if (o.noGrid) { noGrid += 1; tried.push(how + ': All channels list did not load'); continue; }
          if (r && r.ambiguous) ambiguous = true;
          if (!r || !r.best) { notListed += 1; tried.push(how + ': ' + (r && r.ambiguous ? 'two rows have this name' : 'channel not in the list' + (r && r.names && r.names.length ? ' [' + r.names.slice(0, 12).join(', ') + ']' : ''))); continue; }
          const b = r.best;
          if (how === 'click') {
            if (b.x === null) { tried.push('click: row not visible'); continue; }
            await sdRowClick(tabId, b);
          } else {
            const url = (b.pageId || b.au !== null) ? sdSigninUrl(b.au, b.pageId) : (/^https:\/\/(www\.youtube\.com|accounts\.google\.com)\//.test(b.url || '') ? b.url : '');
            if (!url) { tried.push('link: row has no sign-in link'); continue; }
            await sdNav(tabId, url).catch(() => '');
          }
        }
      } finally { await watch.stop(); }
      { let si = null; try { const tb = await chrome.tabs.get(tabId); const m = String(tb.url || '').match(/[?&]authuser=(\d+)/); if (m) si = m[1]; } catch (_) {} if (si === null && how === 'known') si = known.au; v = await verify(false, si); }
      if (v.login) return { ok: false, step: 'sign-in', error: 'YouTube ne sign-in maanga. / youtube.com asked for a sign-in while switching channel.' };
      if (v.m.ok) return done(v, 'fallback ' + how);
      tried.push(how + ': ' + v.m.why);
    }
  }
  const tgt = t.name || t.handle || channelId;
  const why = ambiguous ? `Is naam ke do channel list me hain, isliye switch nahi kiya. / Two channels in the All channels list have this name, so DualPost did not guess.`
    : noGrid >= 2 ? `"Add or manage your channel(s)" ke baad "All channels" list nahi khuli. / The All channels list did not load after "Add or manage your channel(s)" in this Chrome.`
    : notListed && notListed + noGrid >= 2 ? `Ye channel is Chrome ki "All channels" list me nahi mila. / This channel is not in All channels in this Chrome; sign in with the Google account that owns or manages it.`
    : `YouTube abhi "${lastActive || '?'}" par hai, "${tgt}" par switch nahi hua. / YouTube in this Chrome is still on "${lastActive || '?'}", not "${tgt}".`;
  return { ok: false, step: 'switch channel', active: lastActive, error: `${label}: ${why} Kuch bhi post/save nahi kiya gaya. / Nothing was posted or changed. (${tried.join('; ')})` };
}
// open Studio on channelId, strictly verified (Studio's own active channel must be the target)
async function sdStudioCheck(tabId, channelId, au) {
  const href = await sdNav(tabId, `https://studio.youtube.com/channel/${channelId}` + (au ? `?authuser=${au}` : '')).catch(() => '');
  if (isLoginUrl(href)) return { login: true, href };
  let cfg = null; for (let k = 0; k < 20 && !(cfg && cfg.key); k++) { cfg = await main(tabId, pageCfg).catch(() => null); if (!(cfg && cfg.key)) await sleep(400); }
  const bad = await main(tabId, noPerm).catch(() => false);
  if (!cfg || !cfg.key) return { ok: false, href, bad };
  const ok = !bad && (cfg.ch === channelId || (!cfg.ch && cfg.urlCh === channelId));
  return { ok, cfg, href, bad, active: cfg.ch || '' };
}
// 1.8.6: after a VERIFIED youtube.com switch, open Studio the ways a person would, until Studio itself is on the target channel:
// /channel/<id>?authuser=N, Studio home ?authuser=N (redirects to the account's ACTIVE channel = the one just selected), then both
// without authuser. (Studio refused /channel/<id>?authuser=4 for a brand channel although youtube.com had switched.)
async function sdStudioAfterSwitch(tabId, channelId, au) {
  const tries = []; const urls = [];
  if (au !== null && au !== undefined && au !== '') { urls.push(['id', `https://studio.youtube.com/channel/${channelId}?authuser=${au}`]); urls.push(['home', `https://studio.youtube.com/?authuser=${au}`]); }
  urls.push(['home', 'https://studio.youtube.com/']); urls.push(['id', `https://studio.youtube.com/channel/${channelId}`]);
  let last = null;
  for (const [kind, u] of urls) {
    const href = await sdNav(tabId, u).catch(() => '');
    if (isLoginUrl(href)) return { login: true, href };
    if (kind === 'home') { for (let k = 0; k < 20; k++) { const cu = await chrome.tabs.get(tabId).then((x) => x.url || '', () => ''); if (/\/channel\/UC[\w-]{22}/.test(cu)) break; await sleep(500); } }
    let cfg = null; for (let k = 0; k < 20 && !(cfg && cfg.key); k++) { cfg = await main(tabId, pageCfg).catch(() => null); if (!(cfg && cfg.key)) await sleep(400); }
    const bad = await main(tabId, noPerm).catch(() => false);
    const active = (cfg && (cfg.ch || cfg.urlCh)) || '';
    last = { ok: false, href, bad, active, cfg };
    if (cfg && cfg.key && !bad && active === channelId) {
      // Studio home landed on the target: go to its /channel/<id> page so later steps start from the usual place
      if (kind === 'home' && !/\/channel\//.test(href || '')) await sdNav(tabId, `https://studio.youtube.com/channel/${channelId}`).catch(() => '');
      return { ok: true, cfg, href, via: kind + ' ' + u.replace(/^https:\/\/studio\.youtube\.com/, '') };
    }
    tries.push(u.replace(/^https:\/\/studio\.youtube\.com/, '') + ' -> ' + (bad ? 'no permission' : active ? 'Studio on ' + active : 'not loaded'));
  }
  return { ...(last || { ok: false }), tries };
}
async function sdOpenChannel(tabId, channelId, hint) {
  if (!SD_SWITCH) { // 1.9.0: email -> saved au -> null,0-4; verify Studio's channel == channelId; mismatch -> pageid switch on that account
    const k = await sdAuGet(channelId); const em = String((hint && hint.email) || '').trim().toLowerCase();
    const who = `"${(hint && hint.chName) || channelId}"${em ? ' (' + em + ')' : ''}`;
    const order = []; for (const x of [em || undefined, k ? k.au : undefined, null, 0, 1, 2, 3, 4]) if (x !== undefined && !order.some((y) => y === x)) order.push(x);
    const studio = `https://studio.youtube.com/channel/${channelId}`;
    const look = async (url) => {
      const href = await sdNav(tabId, url).catch(() => '');
      if (isLoginUrl(href)) return { login: true, href };
      let cfg = null; for (let j = 0; j < 20 && !(cfg && cfg.key); j++) { cfg = await main(tabId, pageCfg).catch(() => null); if (!(cfg && cfg.key)) await sleep(400); }
      const bad = await main(tabId, noPerm).catch(() => false);
      return { cfg, bad, href };
    };
    let acct = null; let last = '';
    for (const au of order) {
      const o = await look(studio + (au == null ? '' : `?authuser=${sdAuP(au)}`)); last = o.href || last;
      if (o.login || !o.cfg || !o.cfg.key) continue;
      if (!o.bad && (!o.cfg.ch || o.cfg.ch === channelId)) { await sdAuSet(channelId, { au, pageId: o.cfg.del || (k && k.pageId) || '' }); return { ok: true, au, cfg: o.cfg }; }
      if (acct === null) acct = au; // this Google account opens Studio, but on another channel / no permission
    }
    if (acct !== null && k && k.pageId) { // switch that account to this brand channel by its page id, then Studio again
      await sdNav(tabId, `https://www.youtube.com/signin?action_handle_signin=true&authuser=${sdAuP(acct) || 0}&pageid=${encodeURIComponent(k.pageId)}&skip_identity_prompt=true&next=${encodeURIComponent(studio)}`).catch(() => '');
      await sleep(1500);
      const o = await look(studio + (acct == null ? '' : `?authuser=${sdAuP(acct)}`));
      if (o.cfg && o.cfg.key && !o.bad && (!o.cfg.ch || o.cfg.ch === channelId)) { await sdAuSet(channelId, { au: acct, pageId: o.cfg.del || k.pageId }); return { ok: true, au: acct, cfg: o.cfg }; }
    }
    // 1.9.1: brand channel with no saved pageid (fresh install / beta) -> read it from YouTube's account switcher data (no clicks), then signin switch
    let found = null;
    try {
      const t = await sdTarget(channelId, hint);
      const hrefA = await sdNav(tabId, 'https://www.youtube.com/account' + (acct == null ? '' : `?authuser=${sdAuP(acct)}`)).catch(() => '');
      if (!isLoginUrl(hrefA)) {
        const r = await main(tabId, swRows, [t, true]).catch(() => null);
        if (r && r.best && r.best.by !== 'name' && (r.best.pageId || r.best.au !== null)) found = r.best;
      }
    } catch (_) {}
    if (found && !(k && k.pageId && found.pageId === k.pageId && found.au === acct)) {
      const fau = found.au !== null && found.au !== undefined ? found.au : (acct == null ? 0 : sdAuP(acct));
      await sdNav(tabId, `https://www.youtube.com/signin?action_handle_signin=true&authuser=${encodeURIComponent(String(fau))}${found.pageId ? '&pageid=' + encodeURIComponent(found.pageId) : ''}&skip_identity_prompt=true&next=${encodeURIComponent(studio)}`).catch(() => '');
      await sleep(1500);
      const o = await look(studio + `?authuser=${encodeURIComponent(String(fau))}`);
      if (o.cfg && o.cfg.key && !o.bad && (!o.cfg.ch || o.cfg.ch === channelId)) { await sdAuSet(channelId, { au: fau, pageId: o.cfg.del || found.pageId || '' }); return { ok: true, au: fau, cfg: o.cfg }; }
      const o2 = await look(studio); // signin switched the session; Studio without authuser
      if (o2.cfg && o2.cfg.key && !o2.bad && (!o2.cfg.ch || o2.cfg.ch === channelId)) { await sdAuSet(channelId, { au: fau, pageId: o2.cfg.del || found.pageId || '' }); return { ok: true, au: fau, cfg: o2.cfg }; }
      if (acct === null) acct = fau;
    }
    // 1.9.2: last try = Studio's own "Switch account" button -> this channel's row (what the user does by hand); verified by channel ID after
    try { const r = await sdSwitchInStudio(tabId, channelId, hint, true); if (r && r.ok) return r; } catch (_) {}
    if (acct !== null) return { ok: false, needs: 'channel', step: 'open channel', error: `Google account sahi hai, par Studio ${who} channel par nahi khula${found ? ' (switcher se pageid mila, switch fail)' : ' (switcher list mein ye channel nahi mila)'}, Studio Switch account se bhi nahi mila. / The account opens Studio but not on ${who}.` };
    return { ok: false, needs: 'login', step: 'sign-in', error: `Is Chrome mein ${who} ka Google account login nahi hai ya permission nahi hai. "Login again" dabao. / ${who}: not signed in or no permission in this Chrome.` + (last ? ` [${String(last).slice(0, 80)}]` : '') };
  }
  // 1. Studio may already be on this channel (one try, on the remembered verified account if there is one; no authuser guessing)
  let s = await sdStudioCheck(tabId, channelId, known ? known.au : null);
  if (s.login) return { ok: false, error: 'Is Chrome me YouTube signed in nahi hai. / Chrome is not signed in to YouTube. Sign in to YouTube in this Chrome, then retry.', step: 'sign-in' };
  if (s.ok) return { ok: true, au: known ? known.au : null, cfg: s.cfg };
  // 2. switch youtube.com to exactly this channel (verified), then Studio on that account
  const sw = await sdSwitchTo(tabId, channelId, hint, `https://studio.youtube.com/channel/${channelId}`);
  if (sw.ok) {
    s = await sdStudioAfterSwitch(tabId, channelId, sw.au);
    if (s.login) return { ok: false, error: 'YouTube Studio ne sign-in maanga. / YouTube Studio asked for a sign-in.', step: 'sign-in' };
    if (s.ok) { let au = sw.au; try { const v = await main(tabId, () => { try { const x = window.ytcfg && window.ytcfg.get && window.ytcfg.get('SESSION_INDEX'); return x === undefined || x === null || x === '' ? null : Number(x); } catch (_) { return null; } }); if (v !== null && v !== undefined) au = v; } catch (_) {} await sdAuSet(channelId, { au, pageId: s.cfg.del || sw.pageId || '' }); return { ok: true, au, cfg: { ...s.cfg, del: s.cfg.del || sw.pageId || '' } }; }
  }
  // 3. Studio still says "you don't have permission": its own Switch account button, then this channel (like the user does)
  try { const r = await sdSwitchInStudio(tabId, channelId, hint); if (r && r.ok) return r; } catch (_) {}
  if (!sw.ok) return sw;
  return { ok: false, step: 'open channel', error: `youtube.com is channel par switch ho gaya, par YouTube Studio ne ise nahi khola. / youtube.com switched to this channel, but YouTube Studio still refused it${s.active ? ' (Studio is on ' + s.active + ')' : ''}${s.bad ? ': "you don\'t have permission"' : ''}. Tried: ${(s.tries || []).join('; ') || '-'}.` };
}
// MAIN world, any YouTube page: where to click. mode 'btn' = the "Switch account" button, 'ch' = this channel's row
async function stPoint(mode, name, handle) {
  const all = []; const deep = (root) => { for (const el of root.querySelectorAll('*')) { all.push(el); if (el.shadowRoot) deep(el.shadowRoot); } }; deep(document);
  let best = null; const nm = String(name || '').toLowerCase(); const hd = String(handle || '').toLowerCase();
  for (const el of all) {
    const r = el.getBoundingClientRect(); if (!r.width || !r.height || r.bottom < 0 || r.top > innerHeight + 2000) continue;
    const tx = (el.innerText || el.textContent || '').trim(); if (!tx || tx.length > 300) continue;
    const lines = el.innerText ? tx.split('\n').map((x) => x.trim().toLowerCase()).filter(Boolean) : [...el.querySelectorAll('*')].filter((c) => !c.children.length).map((c) => c.textContent.trim().toLowerCase()).filter(Boolean).concat(el.children.length ? [] : [tx.toLowerCase()]);
    const hit = mode === 'btn' ? (lines.length === 1 && lines[0] === 'switch account') : ((hd && lines.includes(hd)) || (nm && lines[0] === nm) || (nm && lines.includes(nm) && lines.length <= 4));
    if (!hit) continue;
    if (!best || r.width * r.height < best.a) best = { el, a: r.width * r.height };
  }
  if (!best) return null;
  try { best.el.scrollIntoView({ block: 'center' }); } catch (_) {}
  await new Promise((z) => setTimeout(z, 300));
  const r = best.el.getBoundingClientRect();
  return { x: Math.round(r.left + Math.min(40, r.width / 2)), y: Math.round(r.top + r.height / 2) };
}
const noPerm = () => /don.t have permission to view this page/i.test(document.body ? (document.body.innerText || document.body.textContent || '') : '');
// 1.8.1: in real Chrome Studio's "Switch account" opens a NEW TAB (youtube.com/channel_switcher?next=<studio url> -> grid at /account).
// The Helper catches that tab (openerTabId / new channel_switcher|account tab), clicks the channel row there, closes it, and re-checks
// Studio in its own tab. If Studio shows the list in place instead (older UI), the row is clicked in the same tab.
async function sdSwitchInStudio(tabId, channelId, hint, force) {
  if (!SD_SWITCH && !force) return null;
  const href = await sdNav(tabId, `https://studio.youtube.com/channel/${channelId}`).catch(() => '');
  if (isLoginUrl(href)) return null;
  await sleep(1500);
  if (!(await main(tabId, noPerm).catch(() => false))) return null;
  const t = await sdTarget(channelId, hint);
  if (!t.name && !t.handle) return null;
  let b = null; for (let k = 0; k < 10 && !b; k++) { b = await main(tabId, stPoint, ['btn', '', '']).catch(() => null); if (!b) await sleep(500); }
  if (!b) return null;
  const before = new Set((await chrome.tabs.query({}).catch(() => [])).map((x) => x.id));
  const created = []; const onC = (tb) => { if (tb && tb.id != null) created.push(tb.id); };
  try { chrome.tabs.onCreated.addListener(onC); } catch (_) {}
  let nt = null; let c = null;
  try {
    await sdTrustedClick(tabId, b.x, b.y);
    for (let k = 0; k < 16 && !nt && !c; k++) {
      await sleep(700);
      const ts = await chrome.tabs.query({}).catch(() => []);
      nt = ts.find((x) => x.id !== tabId && !before.has(x.id) && (x.openerTabId === tabId || created.includes(x.id) || /^https:\/\/www\.youtube\.com\/(channel_switcher|account)/.test(x.url || x.pendingUrl || ''))) || null;
      if (!nt && k >= 2) c = await main(tabId, stPoint, ['ch', t.name, t.handle]).catch(() => null); // list shown in place
    }
  } finally { try { chrome.tabs.onCreated.removeListener(onC); } catch (_) {} }
  if (nt) {
    try {
      const g = await sdGridWait(nt.id);
      if (!g || !g.rows) return null;
      const r = await sdListFind(nt.id, t, false);
      if (!r || !r.best || r.best.x === null) return null;
      await sdRowClick(nt.id, r.best);
    } finally { await chrome.tabs.remove(nt.id).catch(() => {}); sdDbg.delete(nt.id); }
  } else if (c) {
    await sdTrustedClick(tabId, c.x, c.y);
    await sleep(5000);
  } else return null;
  let s = await sdStudioCheck(tabId, channelId, null);
  if (!s.ok) return null; // verified: Studio's active channel id == target
  const au = await main(tabId, () => { try { const v = window.ytcfg && window.ytcfg.get && window.ytcfg.get('SESSION_INDEX'); return v === undefined || v === null || v === '' ? null : Number(v); } catch (_) { return null; } }).catch(() => null);
  await sdAuSet(channelId, { au: au === null ? 0 : au, pageId: s.cfg.del || '' });
  return { ok: true, au, cfg: s.cfg };
}

// ---------- community post ----------
// 1.8.2: switch youtube.com exactly like the user does (sdSwitchTo), then open the composer at
// youtube.com/channel/<id>/posts?show_create_dialog=1 (the URL "+ Create > Create post" opens; that menu is the fallback), check the
// composer header is the target channel, type, attach, Post, then read the post back on the channel's Posts tab.
var SD_CM_WAIT = 15000; // how long communityUi waits for the composer (tests shorten it)
// MAIN world, any youtube.com page: where to click. mode 'btn' = top bar "+ Create", 'item' = menu item "Create post"
async function cmCreate(mode) {
  const all = []; const deep = (root) => { for (const el of root.querySelectorAll('*')) { all.push(el); if (el.shadowRoot) deep(el.shadowRoot); } }; if (document.body) deep(document);
  let best = null;
  for (const el of all) {
    const r = el.getBoundingClientRect(); if (!r.width || !r.height) continue;
    const lab = String(el.getAttribute('aria-label') || '').replace(/\s+/g, ' ').trim().toLowerCase();
    const tx = String(el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim().toLowerCase();
    const hit = mode === 'btn' ? (lab === 'create' || tx === 'create' || tx === '+ create') : (tx === 'create post' || lab === 'create post');
    if (!hit) continue;
    if (!best || r.width * r.height < best.a) best = { el, a: r.width * r.height };
  }
  if (!best) return null;
  try { best.el.scrollIntoView({ block: 'center' }); } catch (_) {}
  await new Promise((z) => setTimeout(z, 200));
  const r = best.el.getBoundingClientRect();
  return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
}
async function sdCommunity(tabId, channelId, config) {
  const sw = await sdSwitchTo(tabId, channelId, config, `https://www.youtube.com/channel/${channelId}/posts`);
  if (!sw.ok) return sw;
  if (!SD_SWITCH) { await sdNav(tabId, `https://www.youtube.com/signin?action_handle_signin=true&authuser=${sdAuP(sw.au || 0)}${sw.pageId ? '&pageid=' + encodeURIComponent(sw.pageId) : ''}&next=${encodeURIComponent('/channel/' + channelId + '/posts')}`).catch(() => ''); await sleep(1200); }
  const postsUrl = `https://www.youtube.com/channel/${channelId}/posts` + (sw.au ? `?authuser=${sdAuP(sw.au)}` : '');
  const createUrl = `https://www.youtube.com/channel/${channelId}/posts?show_create_dialog=1` + (sw.au ? `&authuser=${sdAuP(sw.au)}` : '');
  const href = await sdNav(tabId, createUrl).catch(() => '');
  if (isLoginUrl(href)) return { ok: false, error: 'youtube.com asked for a sign-in in this Chrome.', step: 'sign-in' };
  await sleep(1500);
  // last gate before posting: still the same channel?
  const t = { id: channelId, name: sw.name, handle: sw.handle };
  const w = await main(tabId, ytWho).catch(() => null); let m = sdMatch(w, t);
  if (!m.ok && !/another channel/.test(m.why)) {
    // nothing readable on the Posts page (account menu blocked): re-read on the settings page, then back to the composer.
    // The composer header name check in communityUi stays the final gate.
    await sdNav(tabId, 'https://www.youtube.com/account').catch(() => '');
    await sdSettingsWait(tabId, 6);
    const w2 = await main(tabId, ytWho).catch(() => null); m = sdMatch(w2, t);
    if (m.ok) { await sdNav(tabId, createUrl).catch(() => ''); await sleep(1500); }
  }
  if (!m.ok) return { ok: false, step: 'verify channel', error: `Post se pehle check fail: YouTube ab "${m.active || '?'}" par hai, "${sw.name || channelId}" par nahi. Post nahi kiya. / Last check before posting failed (${m.why}); nothing was posted.` };
  const who = { name: sw.name, handle: sw.handle };
  let r = await sdRun(tabId, communityUi, [config, channelId, who, { wait: SD_CM_WAIT }]);
  let via = 'composer URL';
  if (r && !r.ok && r.step === 'post box') {
    // fallback: top bar "+ Create" > "Create post" (real clicks), in this tab
    const watch = sdTabWatch(tabId);
    try {
      await sdNav(tabId, postsUrl).catch(() => ''); await sleep(1200);
      let b = null; for (let k = 0; k < 8 && !b; k++) { b = await main(tabId, cmCreate, ['btn']).catch(() => null); if (!b) await sleep(500); }
      if (b) {
        await sdTrustedClick(tabId, b.x, b.y).catch(() => {});
        let it = null; for (let k = 0; k < 8 && !it; k++) { await sleep(500); it = await main(tabId, cmCreate, ['item']).catch(() => null); }
        if (it) {
          await sdTrustedClick(tabId, it.x, it.y).catch(() => {}); await sleep(2500);
          await watch.sweep();
          const r2 = await sdRun(tabId, communityUi, [config, channelId, who, { wait: SD_CM_WAIT }]);
          if (r2) { r = r2; via = '+ Create > Create post'; }
        }
      }
    } finally { await watch.stop(); }
  }
  if (!r || !r.ok) return r || { ok: false, error: 'No result from the YouTube page.', step: 'run', retry: true };
  // read back: the new post must be on this channel's Posts tab (PUBLISHED)
  const snippet = String(config.text || '').trim();
  let back = null;
  for (let k = 0; k < 2 && !(back && back.found); k++) {
    await sleep(k ? 6000 : 3000);
    await sdNav(tabId, postsUrl).catch(() => '');
    back = await main(tabId, cmReadback, [snippet, channelId, r.postId || '']).catch(() => null);
  }
  const seen = !!(back && back.found);
  return { ...r, channel: sw.name, verified: seen, url: (back && back.url) || r.url, note: `${r.note || ''} · on ${sw.name || channelId} (${sw.via}; ${via})` + (seen ? ' · post seen on the channel ✓' : ' · posted, but not visible on the Posts tab yet') };
}
// MAIN world, the channel's Posts tab: is the post there (by its id or its text), and is it by this channel?
function cmReadback(text, channelId, postId) {
  const norm = (s) => String(s || '').replace(/\s+/g, ' ').trim().toLowerCase();
  const want = norm(text).slice(0, 60);
  const tx = (x) => (!x ? '' : x.simpleText || (x.runs || []).map((r) => r.text).join(''));
  const seen = new Set(); const st = [window.ytInitialData]; let n = 0;
  while (st.length) {
    const o = st.pop(); if (!o || typeof o !== 'object' || seen.has(o)) continue; seen.add(o);
    const p = o.backstagePostRenderer || o.sharedPostRenderer;
    if (p) {
      n += 1;
      const by = p.authorEndpoint && p.authorEndpoint.browseEndpoint && p.authorEndpoint.browseEndpoint.browseId;
      const okBy = !by || by === channelId;
      if (okBy && ((postId && p.postId === postId) || (want && norm(tx(p.contentText)).startsWith(want)))) return { found: true, postId: p.postId || '', url: p.postId ? 'https://www.youtube.com/post/' + p.postId : location.href, posts: n };
    }
    for (const k in o) if (o[k] && typeof o[k] === 'object') st.push(o[k]);
  }
  // 1.8.2: rendered posts (the list under PUBLISHED), when ytInitialData is stale after an SPA navigation
  if (want) {
    try {
      const all = []; const deep = (root) => { for (const el of root.querySelectorAll('*')) { all.push(el); if (el.shadowRoot) deep(el.shadowRoot); } }; deep(document);
      for (const el of all) {
        if (!/backstage-post-renderer|post-renderer/i.test(el.tagName) || /dialog/i.test(el.tagName)) continue;
        const c = norm(el.innerText || el.textContent);
        if (c.includes(want)) { const a = [...el.querySelectorAll('a')].find((x) => /\/post\/[\w-]+/.test(x.getAttribute('href') || '')); return { found: true, postId: a ? (a.getAttribute('href').match(/\/post\/([\w-]+)/) || [])[1] : '', url: a ? new URL(a.getAttribute('href'), location.origin).href : location.href, posts: n, dom: true }; }
      }
    } catch (_) {}
  }
  return { found: false, posts: n };
}

// ===================== 1.8.2: channel banner in YouTube Studio (Customization > Branding) =====================
// 1. the SAME verified youtube.com switch as community posts (Settings > Account > "Add or manage your channel(s)" > row > "Your channel")
// 2. studio.youtube.com/channel/<id>/editing/images; Studio's own active channel ID (and its name, when shown) must be the target
// 3. "Banner image" > Upload/Change: the file chooser is intercepted, the image (bytes from the web app, as a data: URL) goes into
//    Studio's own file input  4. crop dialog > Done  5. Publish, then confirm ("published" message / Publish no longer pending).
// Any mismatch stops that channel with nothing changed.
async function sdBanner(tabId, channelId, config) {
  const img = String((config && config.image) || '');
  if (!/^data:image\/(jpeg|png);base64,/.test(img)) return { ok: false, step: 'input', error: 'Banner image missing (JPG/PNG).' };
  const sw = await sdSwitchTo(tabId, channelId, config, `https://studio.youtube.com/channel/${channelId}/editing/images`);
  if (!sw.ok) return { ...sw, error: String(sw.error || '').replace('Kuch bhi post/save nahi kiya gaya. / Nothing was posted or changed.', 'Banner nahi badla. / Banner not changed.') };
  const url = `https://studio.youtube.com/channel/${channelId}/editing/images` + (sw.au ? `?authuser=${sdAuP(sw.au)}` : '');
  const open = async () => {
    const href = await sdNav(tabId, url).catch(() => '');
    if (isLoginUrl(href)) return { login: true };
    let cfg = null; for (let k = 0; k < 20 && !(cfg && cfg.key); k++) { cfg = await main(tabId, pageCfg).catch(() => null); if (!(cfg && cfg.key)) await sleep(400); }
    const bad = await main(tabId, noPerm).catch(() => false);
    const nm = await main(tabId, stName).catch(() => '');
    return { cfg, bad, nm };
  };
  const want = String(sw.name || '').replace(/\s+/g, ' ').trim().toLowerCase();
  const okStudio = (o) => o.cfg && o.cfg.key && !o.bad && o.cfg.ch === channelId && (!want || !o.nm || String(o.nm).replace(/\s+/g, ' ').trim().toLowerCase() === want);
  let o = await open();
  if (o.login) return { ok: false, step: 'sign-in', error: 'YouTube Studio ne sign-in maanga. / YouTube Studio asked for a sign-in in this Chrome.' };
  if (!okStudio(o) && o.bad) { // Studio still refuses: its own "Switch account" > channel (verified by Studio's channel ID), then the page again
    try { const r = await sdSwitchInStudio(tabId, channelId, config); if (r && r.ok) o = await open(); } catch (_) {}
  }
  if (!okStudio(o)) {
    const act = (o.cfg && o.cfg.ch) || ''; const an = o.nm || '';
    return { ok: false, step: 'verify channel', error: `Studio "${an || act || '?'}" par hai, "${sw.name || channelId}" par nahi${o.bad ? ' (permission nahi)' : ''}. Banner nahi badla. / YouTube Studio is on "${an || act || '?'}"${o.bad ? ' (no permission)' : ''}, not "${sw.name || channelId}"; the banner was not changed.` };
  }
  const r = await sdRun(tabId, bannerUi, [{ image: img, name: String(config.fileName || 'banner.jpg') }, channelId, { name: sw.name }]);
  if (!r || !r.ok) return r || { ok: false, step: 'run', error: 'No result from the Studio page.', retry: true };
  // read back: reload Branding; it must be the same channel and have nothing left to publish
  const o2 = await open();
  const after = okStudio(o2) ? await main(tabId, bannerState).catch(() => null) : null;
  const verified = !!(after && after.hasBanner && !after.pending);
  return { ok: true, published: true, verified, channel: sw.name, url: `https://studio.youtube.com/channel/${channelId}/editing/images`, note: `Banner published in Studio on ${sw.name || channelId} (${sw.via})` + (verified ? ' · Branding reloaded: banner shown, nothing pending ✓' : ' · published; Branding read-back not confirmed yet') };
}
// MAIN world, Studio: the channel name Studio shows in its left drawer (empty when not shown)
function stName() {
  const all = []; const deep = (root) => { for (const el of root.querySelectorAll('*')) { all.push(el); if (el.shadowRoot) deep(el.shadowRoot); } }; if (document.body) deep(document);
  const el = all.find((e) => /^(entity-name|channel-name)$/.test(e.id || '') && (e.textContent || '').trim()) || all.find((e) => /entity-name/.test(String(e.className || '')) && (e.textContent || '').trim());
  return el ? (el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim() : '';
}
// MAIN world, Studio Branding: is a banner shown, and is anything still waiting for Publish?
function bannerState() {
  const all = []; const deep = (root) => { for (const el of root.querySelectorAll('*')) { all.push(el); if (el.shadowRoot) deep(el.shadowRoot); } }; if (document.body) deep(document);
  const txt = (e) => ((e.getAttribute && (e.getAttribute('aria-label') || '')) + ' ' + (e.innerText || e.textContent || '')).replace(/\s+/g, ' ').trim();
  const sec = all.filter((e) => /^banner image/i.test((e.innerText || e.textContent || '').trim()) && (e.innerText || e.textContent || '').length < 2000 && e.querySelector && e.querySelector('button, ytcp-button, [role=button], img')).pop() || null;
  const pub = all.find((e) => (e.id === 'publish-button' || /^publish$/i.test(txt(e))) && /button/i.test(e.tagName + ' ' + (e.getAttribute('role') || '')));
  const pending = !!(pub && !(pub.hasAttribute('disabled') || pub.getAttribute('aria-disabled') === 'true'));
  const hasBanner = !!(sec && [...sec.querySelectorAll('img')].some((i) => /^https?:|^data:|^blob:/.test(i.getAttribute('src') || '')));
  return { hasBanner, pending };
}
// MAIN world, Studio Branding: Banner image > Upload/Change, image into Studio's file input, crop dialog > Done, Publish, confirm
async function bannerUi(o, channelId, who) {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const all = (root) => { const out = []; const walk = (n) => { for (const el of n.querySelectorAll('*')) { out.push(el); if (el.shadowRoot) walk(el.shadowRoot); } }; walk(root || document); return out; };
  const vis = (el) => { if (!el || !el.getBoundingClientRect) return false; const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
  const txt = (el) => ((el.getAttribute && (el.getAttribute('aria-label') || '')) + ' ' + (el.innerText || el.textContent || '')).replace(/\s+/g, ' ').trim();
  const off = (el) => el.hasAttribute('disabled') || el.getAttribute('aria-disabled') === 'true';
  async function waitFor(fn, ms) { const end = Date.now() + ms; for (;;) { let v = null; try { v = fn(); } catch (_) {} if (v) return v; if (Date.now() > end) return null; await sleep(300); } }
  const fail = (step, error, extra) => ({ ok: false, step, error, ...(extra || {}) });
  const trusted = (el) => new Promise((res) => { const r = el.getBoundingClientRect(); const id = Math.random().toString(36).slice(2); const h = (e) => { if (e.data && e.data.dpTcDone === id) { window.removeEventListener('message', h); res(true); } }; window.addEventListener('message', h); window.postMessage({ dpTc: 1, id, x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }, '*'); setTimeout(() => res(false), 4000); });
  // last check in the page itself
  const yc = window.ytcfg; let ch = ''; try { ch = (yc && yc.get && yc.get('CHANNEL_ID')) || (yc && yc.data_ && yc.data_.CHANNEL_ID) || ''; } catch (_) {}
  if (ch && ch !== channelId) return fail('verify channel', `Studio doosre channel (${ch}) par hai. Banner nahi badla. / Studio is on another channel (${ch}); the banner was not changed.`);
  // the "Banner image" section and its Upload / Change button
  const btnIn = (sec) => all(sec).find((e) => vis(e) && /^(upload|change)$/i.test(txt(e)) && !off(e));
  const sec = await waitFor(() => { const c = all().filter((e) => vis(e) && /^banner image/i.test((e.innerText || e.textContent || '').trim())); for (let i = c.length - 1; i >= 0; i--) if (btnIn(c[i])) return c[i]; return null; }, 20000);
  if (!sec) return fail('banner', 'Studio Branding: the "Banner image" Upload/Change button was not found.');
  const btn = btnIn(sec);
  // intercept the file chooser: Studio's input.click()/showPicker() is captured instead of opening a native dialog
  let picked = null; const P = HTMLInputElement.prototype; const oc = P.click; const osp = P.showPicker;
  P.click = function () { if (this.type === 'file') { picked = this; return; } return oc.apply(this, arguments); };
  if (osp) P.showPicker = function () { if (this.type === 'file') { picked = this; return; } return osp.apply(this, arguments); };
  try {
    (btn.querySelector('button') || btn).click();
    if (!(await waitFor(() => picked, 2500))) { await trusted(btn); await waitFor(() => picked, 3000); }
  } finally { P.click = oc; if (osp) P.showPicker = osp; }
  const input = picked || all(sec).find((e) => e.tagName === 'INPUT' && e.type === 'file') || all().find((e) => e.tagName === 'INPUT' && e.type === 'file' && /image/.test(e.accept || ''));
  if (!input) return fail('banner', 'Studio Branding: the banner file field was not found after Upload/Change.');
  const m = String(o.image).match(/^data:([^;,]+);base64,(.*)$/); const bin = atob(m[2]); const u8 = new Uint8Array(bin.length); for (let k = 0; k < bin.length; k++) u8[k] = bin.charCodeAt(k);
  const dt = new DataTransfer(); dt.items.add(new File([u8], o.name || ('banner.' + (m[1] === 'image/png' ? 'png' : 'jpg')), { type: m[1] }));
  input.files = dt.files; input.dispatchEvent(new Event('input', { bubbles: true })); input.dispatchEvent(new Event('change', { bubbles: true }));
  // crop dialog > Done
  const done = await waitFor(() => all().find((e) => vis(e) && (e.id === 'done-button' || /^done$/i.test(txt(e))) && !off(e)), 30000);
  if (!done) {
    const err = all().find((e) => vis(e) && /(too small|at least|too large|can.t upload|couldn.t|error)/i.test(txt(e)) && txt(e).length < 300);
    return fail('banner crop', 'Studio did not show the banner crop dialog' + (err ? ': ' + txt(err).slice(0, 160) : '.'));
  }
  (done.querySelector('button') || done).click();
  await waitFor(() => !done.isConnected || !vis(done), 10000);
  // Publish
  const pub = await waitFor(() => all().find((e) => vis(e) && (e.id === 'publish-button' || /^publish$/i.test(txt(e))) && !off(e)), 20000);
  if (!pub) return fail('publish', 'The Publish button did not become active after the banner crop.');
  (pub.querySelector('button') || pub).click();
  const res = await waitFor(() => {
    const t = all().find((e) => vis(e) && /tp-yt-paper-toast|snackbar|toast|notification/i.test(e.tagName + ' ' + (e.id || '') + ' ' + String(e.className || '')) && txt(e));
    if (t && /(error|couldn|failed|try again)/i.test(txt(t))) return { err: txt(t).slice(0, 200) };
    if (t && /publish/i.test(txt(t))) return { ok: txt(t).slice(0, 120) };
    if (!pub.isConnected || off(pub) || !vis(pub)) return { ok: 'Publish done' };
    return null;
  }, 30000);
  if (!res) return fail('publish', 'Studio did not confirm the Publish.', { retry: true });
  if (res.err) return fail('publish', 'YouTube Studio: ' + res.err, { retry: true });
  return { ok: true, note: res.ok };
}

// ===================== 1.7.0: upload through the YouTube Studio upload dialog =====================
// The DualPost page streams the file over a port (base64 chunks); the Studio tab rebuilds it and drops it into Studio's own
// file picker, then the dialog is filled step by step (Rights management, Monetization, Ad suitability) while the file uploads.
function sdRecv() {
  if (window.__dpRecv) return; window.__dpRecv = { parts: [] };
  chrome.runtime.onMessage.addListener((m, s, r) => {
    if (!m) return;
    if (m.dpChunk) { const b = atob(m.b64); const u = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) u[i] = b.charCodeAt(i); window.__dpRecv.parts.push(u); r({ ok: true }); return; }
    if (m.dpFile) {
      const f = new File(window.__dpRecv.parts, m.name || 'video.mp4', { type: m.type || 'video/mp4' }); window.__dpRecv.parts = [];
      const deep = (root) => { for (const el of root.querySelectorAll('*')) { if (el.tagName === 'INPUT' && el.type === 'file') return el; if (el.shadowRoot) { const x = deep(el.shadowRoot); if (x) return x; } } return null; };
      const inp = deep(document);
      if (!inp) { r({ ok: false, error: 'Studio file picker not found' }); return; }
      const dt = new DataTransfer(); dt.items.add(f); inp.files = dt.files;
      inp.dispatchEvent(new Event('change', { bubbles: true }));
      r({ ok: true, size: f.size }); return;
    }
    if (m.dpReset) { window.__dpRecv.parts = []; r({ ok: true }); }
  });
}
function sdUpProgress() {
  const d = [...document.querySelectorAll('ytcp-uploads-dialog')].pop(); const t = ((d && d.innerText) || '').replace(/\s+/g, ' ');
  const m = t.match(/upload(?:ing)?\s*(\d{1,3})\s*%/i); return { pct: m ? Number(m[1]) : (/upload(ed)? complete|processing|checks complete/i.test(t) ? 100 : null), text: (t.match(/(upload[^.]{0,60}|processing[^.]{0,40})/i) || [''])[0] };
}
chrome.runtime.onConnectExternal.addListener((port) => {
  if (port.name !== 'dp-studio-upload') return;
  let meta = null; let tabId = null; let gone = false; let release = null; let poll = null; let busy = false;
  port.onDisconnect.addListener(() => { gone = true; clearInterval(poll); if (release && !busy) { release(); release = null; } });
  const post = (m) => { if (!gone) try { port.postMessage(m); } catch (_) {} };
  const fail = (e) => { post({ error: String((e && e.message) || e) }); clearInterval(poll); if (release) { release(); release = null; } };
  port.onMessage.addListener(async (m) => {
    try {
      if (m.start) {
        meta = m.start;
        if (!/^UC[\w-]{22}$/.test(String(meta.channelId || ''))) return fail('Invalid channel ID.');
        // take the Studio tab for the whole upload (other Studio steps wait)
        sdQueued += 1; clearTimeout(sdIdle);
        let rel; const hold = new Promise((r) => { rel = r; });
        release = () => { rel(); };
        const prev = sdChain; sdChain = prev.then(() => hold).catch(() => {}).then(() => { sdQueued -= 1; if (sdQueued <= 0) { sdQueued = 0; clearTimeout(sdIdle); sdIdle = setTimeout(sdClose, 10000); } });
        await prev.catch(() => {});
        if (gone) return;
        tabId = await sdTabId(); await sdFocus();
        let ctx = await sdOpenChannel(tabId, meta.channelId);
        if (!ctx.ok) return fail(ctx.error);
        sdCtx = { ...ctx, channelId: meta.channelId, at: Date.now() };
        const href = await sdNav(tabId, `https://studio.youtube.com/channel/${meta.channelId}/videos/upload?d=ud` + (ctx.au == null ? '' : `&authuser=${sdAuP(ctx.au)}`));
        if (isLoginUrl(href)) return fail('YouTube Studio asked for a sign-in in this Chrome.');
        await sleep(2500);
        await chrome.scripting.executeScript({ target: { tabId }, world: 'ISOLATED', func: sdRecv });
        await chrome.tabs.sendMessage(tabId, { dpReset: 1 });
        post({ ready: true });
      } else if (m.chunk != null) {
        const r = await chrome.tabs.sendMessage(tabId, { dpChunk: 1, b64: m.chunk });
        if (!r || !r.ok) return fail('The Studio tab did not accept the file data.');
        post({ ack: m.i });
      } else if (m.end) {
        const r = await chrome.tabs.sendMessage(tabId, { dpFile: 1, name: meta.name, type: meta.type });
        if (!r || !r.ok) return fail((r && r.error) || 'Could not hand the file to Studio.');
        post({ stage: 'Studio: file received, filling the upload dialog…' });
        poll = setInterval(async () => { const p = await main(tabId, sdUpProgress).catch(() => null); if (p) post({ progress: p.pct, text: p.text }); }, 3000);
        await sdFocus(); busy = true;
        const res = await sdRun(tabId, studioUi, ['wizard', meta.cfg || {}, '']);
        busy = false;
        clearInterval(poll); sdDetach();
        post({ done: true, result: res || { ok: false, error: 'No result from the Studio page.' } });
        if (release) { release(); release = null; }
      }
    } catch (e) { fail(e); }
  });
});

// ===================== 1.6.0: Teach once (record the user's own Save, replay it for every new video) =====================
const LEARN_OPS = new Set(['studio-learn', 'studio-learn-stop', 'studio-learn-get', 'studio-learn-clear', 'studio-learn-state']);
const LEARN_SKIP = /log_event|^att\/|\/get_|^get_|\/list_|^list_|browse|guide|notification|search|^next|player|stats|feedback|ping|upload\/|creator_get|query|check_|account_/i;
let lrn = null; // { win, tab, channelId, videoId, title, reqs: [] }
async function learnGet(ch) { try { const { sdLearn } = await chrome.storage.local.get('sdLearn'); return (sdLearn || {})[ch] || null; } catch (_) { return null; } }
async function learnPut(ch, v) { const { sdLearn } = await chrome.storage.local.get('sdLearn'); const all = { ...(sdLearn || {}) }; if (v) all[ch] = v; else delete all[ch]; await chrome.storage.local.set({ sdLearn: all }); }
async function replayedHas(vid) { try { const { sdRp } = await chrome.storage.local.get('sdRp'); return !!(sdRp && sdRp[vid]); } catch (_) { return false; } }
async function replayedAdd(vid) { try { const { sdRp } = await chrome.storage.local.get('sdRp'); const o = { ...(sdRp || {}), [vid]: Date.now() }; const k = Object.keys(o); if (k.length > 800) k.sort((a, b) => o[a] - o[b]).slice(0, k.length - 800).forEach((x) => delete o[x]); await chrome.storage.local.set({ sdRp: o }); } catch (_) {} }
const learnSummary = (L) => L ? { videoId: L.videoId, title: L.title || '', at: L.at, steps: (L.reqs || []).map((r) => r.path) } : null;
async function learnRun(msg) {
  const op = msg.op;
  if (op === 'studio-learn-get') { const { sdLearn } = await chrome.storage.local.get('sdLearn'); const out = {}; for (const [k, v] of Object.entries(sdLearn || {})) out[k] = learnSummary(v); return out; }
  if (op === 'studio-learn-clear') { await learnPut(String(msg.channelId || ''), null); return true; }
  if (op === 'studio-learn-state') return lrn ? { active: true, channelId: lrn.channelId, captured: lrn.reqs.filter((r) => r.post && r.post.includes(lrn.videoId) && !LEARN_SKIP.test(r.path)).map((r) => r.path) } : { active: false };
  if (op === 'studio-learn-stop') return learnFinish();
  const channelId = String(msg.channelId || ''); const videoId = String(msg.videoId || '');
  if (!/^UC[\w-]{22}$/.test(channelId)) throw new Error('Choose a channel.');
  if (!/^[\w-]{11}$/.test(videoId)) throw new Error('Enter a valid video ID (11 characters) of a video on this channel.');
  if (lrn) await learnFinish(true).catch(() => {});
  const au = (await sdAuGet(channelId) || {}).au;
  const w = await chrome.windows.create({ url: 'about:blank', type: 'normal', state: 'normal', focused: true, width: 1300, height: 900 });
  const tab = w.tabs[0].id;
  lrn = { win: w.id, tab, channelId, videoId, title: String(msg.title || ''), reqs: [] };
  await chrome.debugger.attach({ tabId: tab }, '1.3');
  await chrome.debugger.sendCommand({ tabId: tab }, 'Network.enable', { maxPostDataSize: 1048576 });
  await chrome.tabs.update(tab, { url: `https://studio.youtube.com/video/${videoId}/edit` + (au == null ? '' : `?authuser=${sdAuP(au)}`) });
  return { started: true };
}
if (chrome.debugger) chrome.debugger.onEvent.addListener((src, method, p) => {
  if (!lrn || !src || src.tabId !== lrn.tab) return;
  if (method === 'Network.requestWillBeSent') {
    const rq = p.request || {}; if (rq.method !== 'POST' || !/\/youtubei\/v1\//.test(rq.url || '')) return;
    const path = rq.url.split('/youtubei/v1/')[1].split('?')[0];
    const rec = { id: p.requestId, path, post: rq.postData || null, at: Date.now() }; lrn.reqs.push(rec);
    if (!rec.post && rq.hasPostData) chrome.debugger.sendCommand({ tabId: lrn.tab }, 'Network.getRequestPostData', { requestId: p.requestId }).then((d) => { rec.post = d && d.postData; }).catch(() => {});
  } else if (method === 'Network.responseReceived') {
    const x = lrn.reqs.find((r) => r.id === p.requestId); if (x) x.status = p.response && p.response.status;
  }
});
if (chrome.debugger) chrome.debugger.onDetach.addListener((src) => { if (lrn && src && src.tabId === lrn.tab) learnFinish(true).catch(() => {}); });
chrome.windows.onRemoved.addListener((id) => { if (lrn && id === lrn.win) learnFinish(true).catch(() => {}); });
async function learnFinish(silent) {
  const L = lrn; if (!L) return { saved: false, steps: [], error: 'Learning was not running.' };
  lrn = null;
  if (!L.title) { try { L.title = await main(L.tab, () => { const t = document.querySelector('#title-textarea #textbox, ytcp-social-suggestions-textbox#title-textarea #textbox'); return t ? t.textContent.trim() : ''; }) || ''; } catch (_) {} }
  chrome.debugger.detach({ tabId: L.tab }).catch(() => {});
  const keep = [];
  for (const r of L.reqs) {
    if (!r.post || !r.post.includes(L.videoId) || LEARN_SKIP.test(r.path)) continue;
    if (r.status && r.status !== 200) continue;
    let body; try { body = JSON.parse(r.post); } catch (_) { continue; }
    keep.push({ path: r.path, body });
  }
  if (!silent) chrome.windows.remove(L.win).catch(() => {});
  if (!keep.length) return { saved: false, steps: [], error: 'No Save was recorded. In the Studio window change Rights management (and Monetization), click Save / Submit, wait for "Saved", then click Finish.' };
  const v = { videoId: L.videoId, title: L.title, at: Date.now(), reqs: keep };
  await learnPut(L.channelId, v);
  return { saved: true, steps: keep.map((k) => k.path), title: L.title };
}
async function sdReplay(tabId, ctx, L, videoId, config) {
  const esc = (t) => JSON.stringify(String(t)).slice(1, -1);
  const rep = (str, a, b) => (a && b && a !== b ? str.split(a).join(b) : str);
  const title = String((config && (config.title || config.song)) || '');
  for (const t of L.reqs) {
    let str = JSON.stringify(t.body);
    str = rep(str, L.videoId, videoId);
    if (L.title && title) str = rep(str, esc(L.title), esc(title));
    let body; try { body = JSON.parse(str); } catch (_) { return { ok: false, error: 'recipe parse' }; }
    if (ctx && ctx.cfg && ctx.cfg.ctx) body.context = { ...(body.context || {}), ...ctx.cfg.ctx };
    const r = await main(tabId, pageCall, [t.path, body, ctx && ctx.cfg && ctx.cfg.key]).catch((e) => ({ status: 0, error: String(e && e.message || e) }));
    const j = r && r.json; const err = j && (j.error || (j.errors && j.errors[0]));
    if (!r || r.status !== 200 || err) {
      const m = (err && (err.message || JSON.stringify(err).slice(0, 160))) || r && r.error || ('HTTP ' + (r && r.status));
      return { ok: false, error: `Studio refused ${t.path}: ${m}` };
    }
  }
  return { ok: true };
}

// ===================== the functions below run INSIDE the page (self-contained) =====================

// End screen / cards on studio.youtube.com/video/<id>/edit. UI automation by visible text, aria-labels and video thumbnails,
// so small Studio layout changes do not break it. Returns { ok } / { processing } / { error, step }.
async function studioUi(kind, cfg, videoId) {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const all = (root) => { const out = []; const walk = (n) => { for (const el of n.querySelectorAll('*')) { out.push(el); if (el.shadowRoot) walk(el.shadowRoot); } }; walk(root || document); return out; };
  const vis = (el) => { if (!el || !el.getBoundingClientRect) return false; const r = el.getBoundingClientRect(); const cs = getComputedStyle(el); return r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && cs.display !== 'none'; };
  const txt = (el) => ((el.getAttribute && (el.getAttribute('aria-label') || '')) + ' ' + (el.innerText || el.textContent || '')).replace(/\s+/g, ' ').trim();
  const CLICKABLE = 'button, [role=button], ytcp-button, ytcp-icon-button, tp-yt-paper-item, [role=menuitem], [role=option], [role=radio], tp-yt-paper-radio-button, ytcp-ve, a';
  const disabled = (el) => el.hasAttribute('disabled') || el.getAttribute('aria-disabled') === 'true';
  function findBtn(re, scope, opts = {}) {
    const cands = all(scope).filter((el) => el.matches && el.matches(CLICKABLE) && vis(el) && re.test(txt(el)) && (opts.allowDisabled || !disabled(el)));
    cands.sort((a, b) => txt(a).length - txt(b).length); // the tightest match
    return cands[0] || null;
  }
  async function waitFor(fn, ms = 15000, step = 400) { const end = Date.now() + ms; for (;;) { let v = null; try { v = fn(); } catch (_) {} if (v) return v; if (Date.now() > end) return null; await sleep(step); } }
  const click = (el) => { el.scrollIntoView({ block: 'center' }); for (const t of ['pointerdown', 'mousedown', 'pointerup', 'mouseup']) el.dispatchEvent(new MouseEvent(t, { bubbles: true, composed: true })); el.click(); };
  function setVal(el, v) {
    el.focus();
    if (el.isContentEditable) { document.execCommand('selectAll', false); document.execCommand('insertText', false, v); return; }
    const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, v);
    el.dispatchEvent(new Event('input', { bubbles: true, composed: true })); el.dispatchEvent(new Event('change', { bubbles: true, composed: true }));
  }
  const fail = (step, error, extra) => ({ ok: false, step, error, ...(extra || {}) });
  // deep elementFromPoint (through shadow roots) + click at an element's centre: Studio's template tiles react to the thumbnail, not the label
  const deepAt = (x, y) => { let el = document.elementFromPoint(x, y); while (el && el.shadowRoot) { const inner = el.shadowRoot.elementFromPoint(x, y); if (!inner || inner === el) break; el = inner; } return el; };
  // a real (trusted) mouse click at a point, through the extension; false when the relay is not there
  const trustedAt = (x, y) => new Promise((res) => {
    const id = 'tc' + Math.random().toString(36).slice(2); let done = false;
    const on = (e) => { if (e.source === window && e.data && e.data.dpTcDone === id) { done = true; window.removeEventListener('message', on); res(!!e.data.ok); } };
    window.addEventListener('message', on); window.postMessage({ dpTc: 1, id, x: Math.round(x), y: Math.round(y) }, '*');
    setTimeout(() => { if (!done) { window.removeEventListener('message', on); res(false); } }, 5000);
  });
  const trustedType = (text, enter) => new Promise((res) => {
    const id = 'tt' + Math.random().toString(36).slice(2); let done = false;
    const on = (e) => { if (e.source === window && e.data && e.data.dpTcDone === id) { done = true; window.removeEventListener('message', on); res(!!e.data.ok); } };
    window.addEventListener('message', on); window.postMessage({ dpTt: 1, id, text: String(text || ''), enter: !!enter }, '*');
    setTimeout(() => { if (!done) { window.removeEventListener('message', on); res(false); } }, 5000);
  });
  async function clickAt(el, px, py) {
    el.scrollIntoView({ block: 'center' }); await sleep(300);
    const r = el.getBoundingClientRect(); const x = px != null ? px : r.left + r.width / 2, y = py != null ? py : r.top + r.height / 2;
    if (await trustedAt(x, y)) return;
    const t = deepAt(x, y) || el;
    for (const ty of ['pointerover', 'mouseover', 'pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click']) t.dispatchEvent(new MouseEvent(ty, { bubbles: true, composed: true, cancelable: true, clientX: x, clientY: y, view: window }));
  }
  // a template tile = the smallest ancestor of its label that also holds the picture (taller than ~80px)
  async function clickTile(label, alt) {
    let tile = label; for (let i = 0; i < 6 && tile.parentElement; i++) { const h = tile.getBoundingClientRect().height; if (h > 80) break; tile = tile.parentElement || (tile.getRootNode() && tile.getRootNode().host) || tile; }
    const lr = label.getBoundingClientRect(); const tr = tile.getBoundingClientRect();
    if (alt) { // click the picture area just above the label
      tile.scrollIntoView({ block: 'center' }); await sleep(300);
      const l2 = label.getBoundingClientRect(); const t2 = tile.getBoundingClientRect();
      await clickAt(tile, l2.left + l2.width / 2, Math.max(t2.top + 10, l2.top - 60));
      return;
    }
    const c = tile.matches && tile.matches(CLICKABLE) ? tile : (all(tile).find((x) => x.matches && x.matches(CLICKABLE + ', [tabindex]') && vis(x)) || tile);
    await clickAt(c);
  }
  const topDialog = () => { const ds = all().filter((el) => el.matches && el.matches('tp-yt-paper-dialog, ytcp-dialog, [role=dialog], ytve-modal-host, ytcp-uploads-dialog') && vis(el)); return ds[ds.length - 1] || null; };
  const procText = /(still )?process|available (after|once)|not available yet|wait until/i;
  // pick a video (by its thumbnail URL i.ytimg.com/vi/<id>/) or a playlist (by title) in Studio's "select" dialogs
  async function pickInDialog(target, isPlaylist, label) {
    const dlg = await waitFor(() => topDialog(), 10000); if (!dlg) return fail(label, 'The selection dialog did not open.');
    const search = await waitFor(() => all(dlg).find((el) => (el.tagName === 'INPUT' && /text|search/.test(el.type || 'text')) && vis(el)), 6000);
    if (search) { setVal(search, isPlaylist ? (target.title || target.id) : target.id); search.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', keyCode: 13, bubbles: true })); await sleep(2500); }
    const card = await waitFor(() => {
      if (!isPlaylist) { const img = all(dlg).find((el) => el.tagName === 'IMG' && String(el.src || '').includes('/vi/' + target.id + '/')); if (img) return img.closest(CLICKABLE + ', ytcp-entity-card, ytve-entity-card, li, [class*=card]') || img; }
      const t = String(target.title || '').trim().toLowerCase(); if (!t) return null;
      const el = all(dlg).filter((x) => vis(x) && (x.innerText || '').trim().toLowerCase() === t).pop();
      return el ? (el.closest(CLICKABLE + ', ytcp-entity-card, ytve-entity-card, li, [class*=card]') || el) : null;
    }, 15000);
    if (!card) return fail(label, `Could not find ${isPlaylist ? 'playlist' : 'video'} "${target.title || target.id}" in Studio's list.`);
    click(card); await sleep(1200);
    const ok = findBtn(/^(select|done|import|ok|choose)$/i, topDialog() || dlg); if (ok) { click(ok); await sleep(1500); }
    return null;
  }
  async function save(label) {
    // 1.7.4: Save may carry aria-label "Save" (txt = "Save Save") and may sit outside topDialog(): look everywhere, prefer the last (top-most) one
    const isSave = (el) => el.matches && el.matches(CLICKABLE) && vis(el) && (/^save$/i.test((el.innerText || el.textContent || '').trim()) || /^save$/i.test((el.getAttribute('aria-label') || '').trim()));
    const pickSave = (en) => { const L = all(document).filter((el) => isSave(el) && (!en || !disabled(el))); const d = topDialog(); const inD = d ? L.filter((el) => d.contains(el) || (el.getRootNode && d.contains(el.getRootNode().host || null))) : []; const C = inD.length ? inD : L; return C[C.length - 1] || null; };
    const btn = await waitFor(() => pickSave(true), 8000);
    if (!btn) { const g = pickSave(false); return fail(label, (g ? 'Save stayed greyed: Studio saw no change.' : 'The Save button was not found.') + seen()); }
    click(btn); await sleep(3000);
    const err = all().find((el) => vis(el) && /^ytcp-toast|tp-yt-paper-toast/i.test(el.tagName) && /(error|couldn|can't|failed)/i.test(txt(el)));
    if (err) return fail(label, 'Studio: ' + txt(err).slice(0, 200), { retry: true });
    return null;
  }
  function secs(v) { const p = String(v || '0').split(':').map((x) => Number(x) || 0); return p.reduce((a, b) => a * 60 + b, 0); }
  const clock = (s) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;

  // wait for the details page
  const page = await waitFor(() => all().find((el) => /^(ytcp-video-metadata-editor|ytcp-video-details-section|ytcp-video-metadata-editor-sidepanel)$/i.test(el.tagName)) || (document.body && /details/i.test(document.title) && document.body), 30000);
  if (!page) {
    const t = (document.body && document.body.innerText) || '';
    if (/don.t have permission|no access|not found/i.test(t)) return fail('open video', 'This video does not belong to the channel open in Studio.');
    return fail('open video', 'The video details page did not load.', { retry: true });
  }
  await sleep(700);

  // what is on screen, for error messages (so a failure tells us what Studio showed)
  const seen = (scope) => { const sc0 = scope || topDialog() || document; const pool = all(sc0).some((el) => el.matches && el.matches(CLICKABLE) && vis(el)) ? sc0 : document; const t = [...new Set(all(pool).filter((el) => el.matches && el.matches(CLICKABLE) && vis(el)).map((el) => txt(el).slice(0, 40)).filter((x) => x && x.length > 1))].slice(0, 14); return t.length ? ' [Studio showed: ' + t.join(' | ') + ']' : ''; };
  // 1.7.3: open a row of the details page ("End screen" / "Cards"): the pencil / row button, not the left menu
  async function openRow(re) {
    const cand = await waitFor(() => {
      const btn = all().filter((el) => el.matches && el.matches(CLICKABLE) && vis(el) && re.test(txt(el)) && txt(el).length < 90 && !/^a$/i.test(el.tagName)).sort((a, b) => txt(a).length - txt(b).length)[0];
      if (btn) return btn;
      const lab = all().filter((el) => vis(el) && el.children.length === 0 && re.test((el.textContent || '').trim()) && (el.textContent || '').trim().length < 30)[0];
      if (!lab) return null;
      let row = lab; for (let i = 0; i < 5 && row.parentElement; i++) { row = row.parentElement; const b = all(row).find((x) => x.matches && x.matches('ytcp-icon-button, button, [role=button], ytcp-button') && vis(x)); if (b) return b; }
      return lab;
    }, 12000);
    return cand;
  }
  const esNorm = (c) => {
    if (!c) return {};
    if (c.mode === 'import') return c;
    if (c.template === 'best') return { mode: 'template', template: 'v1s', videos: [{ pick: 'best' }] };
    if (c.template === 'video') return { mode: 'template', template: 'v1s', videos: [{ pick: 'specific', id: c.videoId, title: c.title }] };
    if (c.template === 'playlist') return { mode: 'template', template: 'p1s', videos: [], playlistId: c.playlistId, plTitle: c.plTitle || c.title };
    return { ...c, videos: c.videos || [] };
  };
  const ES_NAME = (p) => ({ best: 'Best for viewer', recent: 'Most recent upload', specific: 'Choose specific video' })[p] || p;
  const TPL = { v1s: /^1 video,? 1 subscribe$/i, v2: /^2 videos$/i, v2s: /^2 videos,? 1 subscribe$/i, v1p1s: /^1 video,? 1 playlist,? 1 subscribe$/i, p1s: /^1 playlist,? 1 subscribe$/i };
  const TPL_NAME = { v1s: '1 video, 1 subscribe', v2: '2 videos', v2s: '2 videos, 1 subscribe', v1p1s: '1 video, 1 playlist, 1 subscribe', p1s: '1 playlist, 1 subscribe' };

  if (kind === 'endscreen') {
    const C = esNorm(cfg);
    const open = await openRow(/^(edit )?end ?screens?\b/i) || await waitFor(() => findBtn(/end ?screen/i, document, { allowDisabled: true }) || all().find((el) => /endscreen/i.test(el.id || '') && vis(el)), 4000);
    if (!open) return fail('end screen button', 'The "End screen" option was not found on the details page.' + seen(document));
    if (disabled(open) || procText.test(txt(open.closest('[class*=row], ytcp-form-input-container, div') || open))) return { ok: false, processing: true, error: 'Video still processing.' };
    await clickAt(open);
    const editor = await waitFor(() => topDialog() && (findBtn(/import from video/i, topDialog()) || findBtn(/^\s*(\+\s*)?element$/i, topDialog()) || /end screen/i.test(txt(topDialog())) ? topDialog() : null), 20000);
    if (!editor) { const body = document.body.innerText || ''; if (procText.test(body)) return { ok: false, processing: true, error: 'Video still processing.' }; return fail('end screen editor', 'The end screen editor did not open.' + seen(document)); }
    await sleep(1500);
    if (procText.test(txt(editor)) && !findBtn(/import from video/i, editor)) return { ok: false, processing: true, error: 'Video still processing.' };
    let useTpl = C.mode !== 'import'; let T = C; let note = ''; let esErr = ''; let esNote = '';
    if (C.mode === 'import') {
      const imp = findBtn(/import from video/i, editor); if (!imp) return fail('import', '"Import from video" was not found in the end screen editor.' + seen(editor));
      click(imp);
      const e = await pickInDialog({ id: C.videoId, title: C.title }, false, 'import: choose video'); if (e) return e;
      await sleep(1500);
      const noEs = all().find((el) => vis(el) && /does not have end ?screens|no end ?screens to import/i.test((el.innerText || el.textContent || '')) && (el.innerText || '').length < 200);
      if (noEs) {
        const d = topDialog(); const x = d && (findBtn(/^(close|cancel)$/i, d) || all(d).find((b) => b.matches && b.matches('ytcp-icon-button, [aria-label*=lose i]') && vis(b)));
        if (x) { click(x); await sleep(1200); }
        useTpl = true; T = { mode: 'template', template: 'v1s', videos: [{ pick: 'best' }] }; note = 'That video has no end screen, so "1 video, 1 subscribe" (Best for viewer) was used.';
      }
    }
    if (useTpl) {
      const k = TPL[T.template] ? T.template : 'v1s'; const re = TPL[k];
      const ed = topDialog() || editor;
      const ESD = () => { const ds = all().filter((el) => el.matches && el.matches('tp-yt-paper-dialog, ytcp-dialog, [role=dialog], ytve-modal-host') && vis(el)).reverse(); return ds.find((d) => /end ?screen/i.test((d.innerText || '').slice(0, 400)) && findBtn(/undo|element/i, d, { allowDisabled: true })) || topDialog() || ed; };
      const tpl = await waitFor(() => all(ed).filter((el) => vis(el) && re.test((el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim()))[0], 8000);
      if (!tpl) return fail('template', `The template "${TPL_NAME[k]}" was not found.` + seen(ed));
      await clickTile(tpl); await sleep(2000);
      if (!findBtn(/^(save|save save)$/i, document) && !findBtn(/^(undo|undo undo)$/i, document)) { await clickTile(tpl, true); await sleep(2000); }
      if (!findBtn(/^(save|save save)$/i, document) && !findBtn(/^(undo|undo undo)$/i, document)) return fail('template', `Clicked "${TPL_NAME[k]}" but Studio did not add it.` + seen(ed));
      // video elements: Best for viewer / Most recent upload / Choose specific video
      const vids = T.videos || [];
      const velems = () => all(ESD()).filter((x) => vis(x) && /^(ytve-endscreen-element|ytve-element|ytve-endscreen-editor-element)/i.test(x.tagName) && /video|recent|best for viewer/i.test(txt(x)) && !/playlist|subscribe/i.test(txt(x)));
      for (let i = 0; i < vids.length; i++) {
        const v = vids[i]; const els = velems();
        // 1.7.4: the timeline rows under Undo ("Video: ..." bars, one per element) are the reliable handles
        const bars = () => { const d = ESD(); const u = findBtn(/^(undo|undo undo)$/i, d, { allowDisabled: true }); const top = u ? u.getBoundingClientRect().bottom : 0;
          const L = all(d).filter((x) => vis(x) && /^video:/i.test((x.innerText || '').trim()) && (x.innerText || '').length < 220 && x.getBoundingClientRect().top > top && ![...(x.children || [])].some((c) => /^video:/i.test((c.innerText || '').trim())));
          const out = []; for (const x of L.sort((a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top)) { const t = x.getBoundingClientRect().top; if (!out.some((o) => Math.abs(o.getBoundingClientRect().top - t) < 8)) out.push(x); } return out; };
        const bl = bars();
        const el = bl[i] || els[i] || (i === 0 ? findBtn(/^(video|most recent upload|best for viewer)/i, ESD()) : null);
        if (!el) { if (v.pick === 'best' || v.pick === 'recent') continue; esErr = esErr || `end screen video ${i + 1}: could not open the video element.`; continue; }
        await clickAt(el); await sleep(1500);
        let pick = v.pick || 'best';
        const labOf = (pk) => ({ best: /best for viewer/i, recent: /most recent upload/i, specific: /choose specific video|^video:/i })[pk];
        const findOpt = (pk) => { const lab = labOf(pk); const d = ESD(); const u = findBtn(/^(undo|undo undo)$/i, d, { allowDisabled: true }); const lim = u ? u.getBoundingClientRect().top : 1e9;
          return all(d).find((x) => vis(x) && x.matches && x.matches('tp-yt-paper-radio-button, [role=radio], ytcp-ve, label') && lab.test(txt(x)) && txt(x).length < 200 && x.getBoundingClientRect().top < lim) || findBtn(lab, d); };
        let r = findOpt(pick);
        if (pick === 'recent' && (!r || disabled(r) || /disabled/i.test(r.className || '') || r.getAttribute('aria-disabled') === 'true')) { pick = 'best'; r = findOpt('best'); esNote += ` Video ${i + 1}: "Most recent upload" is greyed in Studio, used Best for viewer.`; }
        if (!r) { if (pick === 'specific') esErr = esErr || `end screen video ${i + 1}: "${ES_NAME(pick)}" was not found.` + seen(); continue; }
        await clickAt(r); await sleep(1000);
        if (pick === 'specific') {
          // a radio "Video: <title>" already holding a video opens the picker through its pencil
          const dNow = topDialog(); if (!dNow || dNow === ed || dNow === editor) { const pen = r.parentElement && all(r.parentElement).find((x) => vis(x) && x.matches && x.matches('ytcp-icon-button, tp-yt-iron-icon, [aria-label*=edit i]')); if (pen) { await clickAt(pen); await sleep(1200); } }
          const e = await pickInDialog({ id: v.id, title: v.title }, false, `end screen video ${i + 1}: choose video`); if (e) { esErr = esErr || (e.error || `end screen video ${i + 1}: choose video failed`); const d = topDialog(); const c = d && findBtn(/^(close|cancel)$/i, d); if (c && !findBtn(/^(undo|undo undo)$/i, d, { allowDisabled: true })) { click(c); await sleep(1000); } }
        }
        await sleep(800);
      }
      if ((k === 'v1p1s' || k === 'p1s') && T.playlistId) {
        const el = all(ESD()).find((x) => vis(x) && /^(ytve-endscreen-element|ytve-element|ytve-endscreen-editor-element)/i.test(x.tagName) && /playlist/i.test(txt(x)));
        if (el) { await clickAt(el); await sleep(1200); }
        const r = findBtn(/choose (a |specific )?playlist|select playlist|change playlist/i, ESD());
        if (r) { click(r); await sleep(1200); const e = await pickInDialog({ id: T.playlistId, title: T.plTitle || T.title }, true, 'end screen: choose playlist'); if (e) return e; }
        else return fail('end screen playlist', '"Choose playlist" was not found.' + seen());
      }
    }
    const e = await save('end screen save'); if (e) return e;
    if (esErr) return { ok: false, error: 'End screen saved, but ' + esErr };
    return { ok: true, note: (note + esNote).trim() };
  }

  if (kind === 'cards') {
    const cards = (cfg.cards || []).slice(0, 5); if (!cards.length) return { ok: true, note: 'No cards.' };
    const before = topDialog();
    const open = await openRow(/^(edit )?cards?\b/i) || await waitFor(() => all().find((el) => /cards?-button|info-?cards/i.test(el.id || '') && vis(el)), 4000);
    if (!open) return fail('cards button', 'The "Cards" option was not found on the details page.' + seen(document));
    if (disabled(open)) return { ok: false, processing: true, error: 'Video still processing.' };
    await clickAt(open);
    const ADD = { video: /^\s*(\+\s*)?video\b/i, playlist: /^\s*(\+\s*)?playlist\b/i };
    const editor = await waitFor(() => { const d = topDialog(); return d && d !== before && /cards?/i.test(txt(d)) && (findBtn(ADD.video, d) || all(d).some((x) => vis(x) && /^video$/i.test((x.textContent || '').trim()))) ? d : null; }, 25000);
    if (!editor) { if (procText.test(document.body.innerText || '')) return { ok: false, processing: true, error: 'Video still processing.' }; return fail('cards editor', 'The cards editor did not open.' + seen(document)); }
    await sleep(1200);
    for (const [i, c] of cards.entries()) {
      const re = ADD[c.type === 'playlist' ? 'playlist' : 'video'];
      const ed = topDialog() || editor;
      const add = findBtn(re, ed) || all(ed).filter((x) => vis(x) && re.test((x.textContent || '').trim()) && (x.textContent || '').trim().length < 40)[0];
      if (!add) return fail(`card ${i + 1}`, `The "${c.type}" card button was not found.` + seen(ed));
      await clickAt(add); await sleep(1500);
      const e = await pickInDialog({ id: c.id, title: c.title }, c.type === 'playlist', `card ${i + 1}: choose ${c.type}`); if (e) return e;
      await sleep(1000);
      const s = secs(c.start);
      const ed2 = topDialog() || editor;
      const boxes = all(ed2).filter((el) => el.tagName === 'INPUT' && vis(el) && (/time|start/i.test((el.getAttribute('aria-label') || '') + ' ' + (el.id || '') + ' ' + (el.className || '')) || /^\d+:\d{2}(:\d{2})?(\.\d+)?$/.test(el.value || '')));
      const box = boxes[boxes.length - 1];
      if (box) { await clickAt(box); box.focus(); box.select && box.select(); if (!(await trustedType(clock(s), true))) { setVal(box, clock(s)); box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', keyCode: 13, bubbles: true })); } box.blur(); await sleep(700); }
    }
    const e = await save('cards save'); if (e) return e;
    return { ok: true };
  }


  // ---------- Monetization On + Ad suitability ("None of the above") ----------
  // 1.7.0: the Studio upload dialog, step by step, the way it is done by hand: Details -> Rights management -> Monetization ->
  // Ad suitability -> Video elements -> Checks -> Visibility (Private; the app sets the final visibility / schedule afterwards).
  async function wizard() {
    const out = { videoId: '', rights: '', monetization: '', suitability: '' };
    const dlg = () => all().find((el) => el.tagName === 'YTCP-UPLOADS-DIALOG' && vis(el)) || topDialog();
    const box = (sel) => { const d = dlg(); return d && (d.querySelector(sel) || all(d).find((x) => x.matches && x.matches(sel))); };
    const vidId = () => { const d = dlg(); if (!d) return ''; const a = all(d).find((x) => x.tagName === 'A' && /youtu\.be\/|watch\?v=|\/shorts\/|\/video\//.test(x.href || '')); const m = a && String(a.href).match(/(?:youtu\.be\/|v=|shorts\/|video\/)([\w-]{11})/); return m ? m[1] : ''; };
    const t0 = await waitFor(() => box('#title-textarea #textbox') || box('#textbox'), 90000, 500);
    if (!t0) return fail('upload dialog', 'The Studio upload dialog did not open after choosing the file.');
    const typeBox = async (el, v) => { if (!el || v == null) return; await clickAt(el); el.focus(); document.execCommand('selectAll', false); document.execCommand('delete', false); await sleep(150); if (!(await trustedType(v, false))) { document.execCommand('insertText', false, v); } await sleep(300); };
    if (cfg.title) await typeBox(box('#title-textarea #textbox') || t0, String(cfg.title).slice(0, 100));
    if (cfg.description) await typeBox(box('#description-textarea #textbox'), String(cfg.description).slice(0, 5000));
    const kids = box(`tp-yt-paper-radio-button[name="${cfg.madeForKids ? 'VIDEO_MADE_FOR_KIDS_MFK' : 'VIDEO_MADE_FOR_KIDS_NOT_MFK'}"]`);
    if (kids && kids.getAttribute('aria-checked') !== 'true') { await clickAt(kids); await sleep(500); }
    const next = () => box('#next-button');
    const done = new Set();
    const text = () => ((dlg() || document.body).innerText || '');
    for (let guard = 0; guard < 14; guard++) {
      out.videoId = out.videoId || vidId();
      await sleep(1500);
      const T = text();
      const priv = box('tp-yt-paper-radio-button[name="PRIVATE"]');
      if (priv && vis(priv)) {
        if (priv.getAttribute('aria-checked') !== 'true') { await clickAt(priv); await sleep(600); }
        out.videoId = out.videoId || vidId();
        // wait for the file to finish uploading in this tab before Save (closing the tab earlier would stop the upload)
        const upDone = await waitFor(() => { const f = (dlg() && (dlg().querySelector('ytcp-video-upload-progress, .progress-label') || {}).innerText) || text(); return /upload(ed)? complete|processing|checks complete|finished|\b100%/i.test(f) && !/uploading \d+%/i.test(f) ? true : null; }, 3 * 60 * 60 * 1000, 2000);
        if (!upDone) return { ...fail('upload', 'The upload did not finish in Studio.'), ...out };
        const sv = box('#done-button');
        if (!sv) return { ...fail('save', 'The Save button of the upload dialog was not found.'), ...out };
        await clickAt(sv); await sleep(4000);
        out.videoId = out.videoId || vidId();
        const cl = all().find((x) => vis(x) && /^(close)$/i.test(txt(x)) && x.matches && x.matches(CLICKABLE)); if (cl) { click(cl); await sleep(800); }
        return { ok: true, ...out };
      }
      if (!done.has('suit') && /none of the above/i.test(T) && /ad suitability|rate your video|recreational drugs/i.test(T)) {
        done.add('suit');
        if (cfg.suitability !== false) { const r = await studioUi('monetize', { __inWizard: true, monetize: false, suitability: true }); if (r && !r.ok) return { ...r, ...out }; out.suitability = 'None of the above'; }
      } else if (!done.has('rights') && /asset type/i.test(T) && /artists/i.test(T)) {
        done.add('rights');
        if (cfg.rights) { const r = await studioUi('rights', { ...cfg.rights, __noSave: true }); if (r && !r.ok) return { ...r, ...out }; out.rights = 'filled'; }
      } else if (!done.has('mon') && /monetization/i.test(T) && (/upload policy/i.test(T) || /\b(on|off)\b/i.test(T)) && !/asset type/i.test(T) && !/none of the above/i.test(T)) {
        done.add('mon');
        if (cfg.monetize !== false) { const r = await studioUi('monetize', { __inWizard: true, monetize: true, suitability: false }); if (r && !r.ok) return { ...r, ...out }; out.monetization = (r && r.result && r.result.monetization) || 'On'; }
      }
      const n = await waitFor(() => { const b = next(); return b && vis(b) && !disabled(b) ? b : null; }, 60000, 500);
      if (!n) { const err = all(dlg() || document).find((x) => vis(x) && /error|required/i.test(String(x.className || '') + ' ' + (x.innerText || '').slice(0, 60)) && (x.innerText || '').trim().length > 3 && (x.innerText || '').length < 200); return { ...fail('next', 'Studio did not allow Next' + (err ? ': ' + err.innerText.trim().slice(0, 160) : ' (a required field is empty).')), ...out }; }
      await clickAt(n); await sleep(1800);
    }
    return { ...fail('upload dialog', 'Too many steps in the upload dialog.'), ...out };
  }
  if (kind === 'wizard') return wizard();
  if (kind === 'monetize') {
    const navM = cfg.__inWizard ? document.body : all().find((el) => el.tagName === 'A' && /\/monetization/i.test(el.getAttribute('href') || '')) || findBtn(/^(monetization|earn)$/i, document, { allowDisabled: true });
    if (!navM) return fail('monetization tab', 'The Monetization tab was not found for this video (channel not in the YouTube Partner Program, or not allowed for this account).');
    if (!cfg.__inWizard) { if (disabled(navM)) return { ok: false, processing: true, error: 'Monetization is not available yet (video processing).' };
    await clickAt(navM); await sleep(2500); }
    const body = () => document.body.innerText || '';
    if (/still processing|processing (is )?not (yet )?complete|available after processing/i.test(body()) && !findBtn(/^(on|off)$/i, document)) return { ok: false, processing: true, error: 'Video still processing.' };
    const result = { monetization: '', suitability: '' };
    // 1.5.4: on CMS channels the Earn page says "Monetization is set via upload policy": the On/Off box cannot be changed,
    // the saved Rights management policy decides it. "No policy saved" means Rights management was not saved yet.
    await waitFor(() => /ways to earn|upload policy|monetiz/i.test(body()), 10000);
    if (/set via upload policy/i.test(body())) {
      if (/no policy saved/i.test(body()) && !cfg.__inWizard) return fail('monetization', 'Monetization follows the upload policy, and Studio says "No policy saved": Rights management is not saved for this video yet.', { retry: true });
      result.monetization = 'On (upload policy)';
      cfg = { ...cfg, monetize: false };
    }
    if (cfg.monetize !== false) {
      // the Monetization On/Off dropdown (shows "Off" while ads are off). 1.5.2: several layouts + trusted clicks + a page snippet on failure
      const near = () => { const t = body(); const i = t.search(/monetization/i); return (i < 0 ? t.slice(0, 220) : t.slice(Math.max(0, i - 20), i + 220)).replace(/\s+/g, ' ').trim(); };
      const leafs = (re, root) => all(root).filter((el) => vis(el) && !el.children.length && re.test((el.textContent || '').trim()));
      const findTrig = () => {
        const t1 = all().find((el) => vis(el) && /dropdown-trigger|ytcp-dropdown-trigger|ytcp-text-dropdown-trigger|ytcp-icon-dropdown|ytcp-select/i.test(el.tagName) && /^(on|off)\b/i.test((el.innerText || '').trim()));
        if (t1) return t1;
        const t2 = all().find((el) => vis(el) && (el.getAttribute('role') === 'combobox' || el.getAttribute('aria-haspopup')) && /\b(on|off)\b/i.test(txt(el)) && txt(el).length < 40);
        if (t2) return t2;
        const lf = leafs(/^(on|off)$/i).find((el) => /monetiz/i.test(txt(el.closest('ytcp-video-monetization, ytcp-video-monetization-edit-dialog, ytcp-form-input-container, section') || el.parentElement || el)));
        return lf ? (lf.closest(CLICKABLE + ', [role=combobox], [aria-haspopup], ytcp-dropdown-trigger') || lf) : null;
      };
      const trig = await waitFor(findTrig, 20000);
      if (!trig) {
        if (/set via upload policy/i.test(body())) result.monetization = 'On (upload policy)';
        else if (/monetiz(ation|ing)\W{0,3}(is )?on\b|ads are (turned )?on|monetization status\W+on/i.test(body())) result.monetization = 'On (already)';
        else return fail('monetization', 'The Monetization On/Off control was not found. Studio shows: "' + near().slice(0, 200) + '"', { retry: true });
      } else if (/^off\b/i.test((trig.innerText || txt(trig)).trim()) || (!/^on\b/i.test((trig.innerText || '').trim()) && /\boff\b/i.test(txt(trig)))) {
        await clickAt(trig); await sleep(1200);
        const on = await waitFor(() => all().find((el) => vis(el) && /^(tp-yt-paper-radio-button|tp-yt-paper-item|ytcp-ve|ytcp-text-menu-item)$/i.test(el.tagName) && /^on\b/i.test((el.innerText || '').trim()))
          || all().find((el) => vis(el) && (el.getAttribute('role') === 'radio' || el.getAttribute('role') === 'option' || el.getAttribute('role') === 'menuitem') && /^on\b/i.test((el.innerText || txt(el)).trim()))
          || findBtn(/^on$/i, topDialog() || document), 8000);
        if (!on) return fail('monetization', 'The "On" option did not appear after opening the Monetization dropdown.', { retry: true });
        await clickAt(on); await sleep(900);
        const apply = findBtn(/^(apply|done)$/i, topDialog() || document); if (apply) { await clickAt(apply); await sleep(1200); }
      }
      if (!result.monetization) result.monetization = 'On';
    }
    if (cfg.suitability !== false) {
      const tab = cfg.__inWizard ? null : findBtn(/ad suitability/i, document);
      if (tab) { click(tab); await sleep(2000); }
      const rated = /(rating submitted|you.ve submitted|thanks for (rating|submitting))/i.test(body());
      if (!rated) {
        const none = await waitFor(() => { const els = all().filter((el) => vis(el) && /none of the above/i.test(txt(el)) && /checkbox|paper-checkbox|ytcp-checkbox/i.test(el.tagName + ' ' + (el.getAttribute('role') || ''))); return els[0] || null; }, 10000)
          || all().filter((el) => vis(el) && /^none of the above$/i.test((el.innerText || '').trim())).pop();
        if (!none && /upload policy/.test(result.monetization)) { result.suitability = 'not shown'; }
        else if (!none) return fail('ad suitability', 'The ad suitability questionnaire ("None of the above") was not found.');
        else {
        const box = none.matches('[role=checkbox], ytcp-checkbox-lit, tp-yt-paper-checkbox') ? none : (none.closest('[role=checkbox], ytcp-checkbox-lit, tp-yt-paper-checkbox, label') || none);
        if (box.getAttribute('aria-checked') !== 'true') { await clickAt(box); await sleep(600); }
        const sub = await waitFor(() => findBtn(/^submit( rating)?$/i, document), 6000);
        if (sub) { click(sub); await sleep(2500); const conf = findBtn(/^(submit|confirm)$/i, topDialog() || document); if (conf && topDialog()) { click(conf); await sleep(2000); } }
      }
        }
      if (!result.suitability) result.suitability = 'None of the above';
    }
    if (cfg.__inWizard) return { ok: true, result };
    const sv = findBtn(/^save$/i, document);
    if (sv) { await clickAt(sv); await sleep(3500); const conf = topDialog() && findBtn(/^(save|confirm|ok)$/i, topDialog()); if (conf) { click(conf); await sleep(2500); } }
    const err = all().find((el) => vis(el) && /^ytcp-toast|tp-yt-paper-toast/i.test(el.tagName) && /(error|couldn|can't|failed)/i.test(txt(el)));
    if (err) return fail('monetization save', 'Studio: ' + txt(err).slice(0, 200), { retry: true });
    return { ok: true, result };
  }
  // ---------- Rights management (channels linked to a CMS / Content ID) ----------
  if (kind === 'rights' || kind === 'rights-read') {
    const scopeOf = () => all().find((el) => vis(el) && /^(ytcp-rights-management|ytcp-video-rights|ytcp-asset-metadata-editor|ytcp-rights-management-section)/i.test(el.tagName)) || null;
    let sec = scopeOf();
    if (!sec) {
      const navA = all().find((el) => el.tagName === 'A' && /\/rights|rights_management|\/ownership/i.test(el.getAttribute('href') || ''));
      if (navA) { click(navA); await sleep(2500); }
      const nav = scopeOf() ? null : await waitFor(() => findBtn(/rights management|ownership/i, document, { allowDisabled: true }), 6000);
      if (!nav) { const more = findBtn(/^show more$/i, document); if (more) { click(more); await sleep(1500); } }
      const nav2 = nav || await waitFor(() => findBtn(/rights management|ownership/i, document, { allowDisabled: true }), 5000);
      if (!nav2 && scopeOf()) { sec = scopeOf(); } else if (!nav2 && /rights management settings|upload policy|asset type/i.test(document.body.innerText || '')) { sec = document; } else if (!nav2) return fail('rights section', 'Rights management is not shown for this video in Studio (the channel is not linked to a CMS / Content ID, or Studio only offers it in the upload dialog).');
      if (nav2) {
        if (disabled(nav2)) return { ok: false, processing: true, error: 'Rights management is not available yet (video processing).' };
        click(nav2); await sleep(2500);
        sec = scopeOf() || topDialog() || document;
      }
    }
    // a form field by its visible label: input / textarea / contenteditable / dropdown trigger
    const fieldBox = (re) => {
      const labs = all(sec).filter((el) => vis(el) && el.children.length <= 2 && re.test((el.textContent || '').replace(/\s+/g, ' ').trim()) && (el.textContent || '').trim().length < 40);
      for (const l of labs) {
        let c = l; for (let k = 0; k < 5 && c; k++) { c = c.parentElement; if (!c) break; const f = all(c).find((x) => vis(x) && ((x.tagName === 'INPUT' && !/checkbox|radio|hidden|file/.test(x.type)) || x.tagName === 'TEXTAREA' || x.isContentEditable || /dropdown-trigger|ytcp-dropdown-trigger|ytcp-text-dropdown-trigger/i.test(x.tagName))); if (f) return f; }
      }
      return null;
    };
    const valOf = (el) => !el ? '' : (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA') ? el.value : (el.innerText || '').trim();
    // 1.5.4: only real chips (short text, no nested chips), so a container is never taken for a saved artist
    const chipsOf = (re) => { const f = fieldBox(re); if (!f) return []; let c = f; for (let k = 0; k < 4 && c.parentElement; k++) c = c.parentElement; return all(c).filter((x) => vis(x) && /chip/i.test(x.tagName + ' ' + (typeof x.className === 'string' ? x.className : '')) && !all(x).some((y) => /chip/i.test(y.tagName + ' ' + (typeof y.className === 'string' ? y.className : '')))).map((x) => (x.innerText || '').replace(/\s*(close|cancel|remove|×|✕)\s*$/i, '').trim()).filter((t) => t && t.length < 80); };
    if (kind === 'rights-read') {
      const rights = {
        ownership: findBtn(/specific territories/i, sec) && /checked|true/.test(String((findBtn(/specific territories/i, sec) || {}).getAttribute && findBtn(/specific territories/i, sec).getAttribute('aria-checked'))) ? 'territories' : 'global',
        assetType: /music video/i.test(valOf(fieldBox(/^asset type/i))) || !fieldBox(/^asset type/i) ? 'music_video' : valOf(fieldBox(/^asset type/i)),
        song: valOf(fieldBox(/^song/i)), customId: valOf(fieldBox(/^custom id/i)), artists: [...new Set(chipsOf(/^artists?/i))], label: valOf(fieldBox(/^record label/i)),
        genres: [...new Set(chipsOf(/^genres?/i))], isrc: valOf(fieldBox(/^isrc/i)), upc: valOf(fieldBox(/^upc/i)), grid: valOf(fieldBox(/^grid/i)), releaseDate: valOf(fieldBox(/^release date/i)),
      };
      if (!rights.song && !rights.customId && !rights.artists.length) return fail('rights read', 'No rights management data found for that video.');
      return { ok: true, rights };
    }
    // ownership
    const own = findBtn(cfg.ownership === 'territories' ? /specific territories/i : /^(global|worldwide|everywhere)/i, sec);
    if (own) { click(own); await sleep(500); }
    if (cfg.ownership === 'territories' && cfg.territories) { const t = fieldBox(/territor/i); if (t && t.tagName === 'INPUT') { setVal(t, cfg.territories); t.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', keyCode: 13, bubbles: true })); } }
    // asset type
    const at = fieldBox(/^asset type/i);
    if (at && !/music video/i.test(valOf(at))) {
      click(at); await sleep(800);
      const opt = await waitFor(() => findBtn(/^music video$/i, document), 4000);
      if (!opt) return fail('asset type', 'The "Music Video" asset type was not found.'); click(opt); await sleep(1200);
    }
    // 1.5.3: type into the field with real key input so Studio's form model sees the value (setVal alone only changed the DOM)
    const typeInto = async (f, v) => {
      if (f.tagName === 'INPUT' || f.tagName === 'TEXTAREA') setVal(f, ''); else if (f.isContentEditable) { f.focus(); document.execCommand('selectAll', false); document.execCommand('delete', false); }
      await clickAt(f); f.focus(); await sleep(200);
      if (!(await trustedType(v, false))) setVal(f, v);
      await sleep(300);
      if (valOf(f).trim() !== String(v).trim()) setVal(f, v);
      f.dispatchEvent(new Event('change', { bubbles: true, composed: true })); f.blur && f.blur(); await sleep(200);
    };
    const put = async (re, v, label, required) => { if (!v) return null; const f = fieldBox(re); if (!f) return required ? fail(label, `The "${label}" field was not found.`) : null; await typeInto(f, v); return null; };
    let e;
    if ((e = await put(/^song/i, cfg.song, 'Song', true))) return e;
    if ((e = await put(/^custom id/i, cfg.customId, 'Custom ID', false))) return e;
    const chips = async (re, list, label) => {
      if (!list || !list.length) return null; const f = fieldBox(re); if (!f) return fail(label, `The "${label}" field was not found.`);
      const have = chipsOf(re).map((x) => x.toLowerCase());
      for (const v of list) {
        const lv = String(v).trim().toLowerCase(); if (!lv || have.includes(lv)) continue;
        const box = fieldBox(re) || f;
        box.focus(); await clickAt(box); box.focus(); await sleep(250);
        const real = await trustedType(v, false);
        if (!real) setVal(box, v);
        await sleep(1200); // Studio shows suggestions while typing
        const sug = all().find((x) => vis(x) && /^(tp-yt-paper-item|ytcp-ve|ytcp-text-menu-item|li)$/i.test(x.tagName) && (x.getAttribute('role') === 'option' || /paper-item|menu-item/i.test(x.tagName)) && (x.innerText || '').trim().toLowerCase().split('\n')[0].trim() === lv);
        if (sug) { await clickAt(sug); await sleep(600); }
        else if (real) { await trustedType('', true); await sleep(700); }
        else { box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true, composed: true })); await sleep(700); }
        const hasChip = () => chipsOf(re).map((x) => x.toLowerCase()).some((h) => h === lv || h.startsWith(lv));
        // 1.7.1: after Enter Studio opens an "Edit artist" box (Name (required) + ISNI + Save). The chip only appears after that Save.
        const artistPop = () => {
          const head = all().find((x) => vis(x) && /^(edit|add|new) artist$/i.test((x.innerText || x.textContent || '').trim()) && (x.innerText || '').length < 30);
          if (!head) return null; let c = head;
          for (let k = 0; k < 9 && c; k++) { c = c.parentElement || (c.getRootNode && c.getRootNode().host) || null; if (!c) break; const b = all(c).filter((x) => x.matches && x.matches(CLICKABLE) && vis(x) && /^save$/i.test(txt(x))); if (b.length) return { box: c, save: b[b.length - 1] }; }
          return null;
        };
        const confirmPop = async () => {
          const p = await waitFor(artistPop, 3500, 250); if (!p) return false;
          const nm = all(p.box).find((x) => vis(x) && x.tagName === 'INPUT' && !/checkbox|radio|hidden|file/.test(x.type));
          if (nm && !String(nm.value || '').trim()) { await clickAt(nm); nm.focus(); if (!(await trustedType(v, false))) setVal(nm, v); await sleep(300); }
          await clickAt(p.save); await sleep(1200);
          if (artistPop()) { click(p.save); await sleep(1200); }
          await waitFor(hasChip, 3000, 250);
          return true;
        };
        if (!(await confirmPop()) && !hasChip()) {
          // 1.7.2: Enter on the element that really has focus (deep through shadow roots), keydown + keypress + keyup
          let ae = document.activeElement; while (ae && ae.shadowRoot && ae.shadowRoot.activeElement) ae = ae.shadowRoot.activeElement;
          const tgt = ae && ae !== document.body ? ae : box;
          for (const ty of ['keydown', 'keypress', 'keyup']) tgt.dispatchEvent(new KeyboardEvent(ty, { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, charCode: ty === 'keypress' ? 13 : 0, bubbles: true, composed: true, cancelable: true }));
          await sleep(800); await confirmPop();
        }
        // Studio: "Press enter after each name". If the name is still sitting in the box, press Enter again (focus may have moved)
        for (let k = 0; k < 2 && !hasChip(); k++) {
          const b2 = fieldBox(re) || box;
          if (String(valOf(b2) || '').trim()) { b2.focus(); await clickAt(b2); await sleep(200); if (!(await trustedType('', true))) b2.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true, composed: true })); }
          else { b2.focus(); await clickAt(b2); await sleep(200); if (!(await trustedType(v, true))) break; }
          await confirmPop();
          await waitFor(hasChip, 2500, 250);
        }
        if (!hasChip()) return fail(label, `"${v}" could not be added to ${label} in Studio (no chip appeared). Add it once by hand in Studio to check the name, then Retry.`);
      }
      return null;
    };
    if ((e = await chips(/^artists?/i, cfg.artists, 'Artists'))) return e;
    if ((e = await put(/^record label/i, cfg.label, 'Record label', false))) return e;
    if ((e = await chips(/^genres?/i, cfg.genres, 'Genres'))) return e;
    await put(/^grid/i, cfg.grid, 'GRID'); await put(/^isrc/i, cfg.isrc, 'ISRC'); await put(/^upc/i, cfg.upc, 'UPC'); await put(/^release date/i, cfg.releaseDate, 'Release date');
    const inlineErr = () => all(sec === document ? document : sec).find((x) => vis(x) && ((/error/i.test(String(x.className || '')) && (x.innerText || '').trim().length > 3) || (x.getAttribute && x.getAttribute('aria-invalid') === 'true') || /^(required|this field is required|.*is required\.?)$/i.test((x.innerText || '').trim())));
    let er = inlineErr();
    if (er) return fail('rights fields', 'Studio: ' + ((er.innerText || er.getAttribute('aria-label') || 'a field is invalid').trim().slice(0, 200)));
    if (cfg.artists && cfg.artists.length && !chipsOf(/^artists?/i).length) return fail('Artists', 'Artists are still empty in Studio, so Save would be refused.');
    if (cfg.__noSave) return { ok: true, artists: chipsOf(/^artists?/i) }; // 1.7.0: inside the upload dialog (Next saves it)
    const se = await save('rights save'); if (se) return se;
    await sleep(1500);
    // Studio may ask to confirm the upload policy / ownership change
    const cd = topDialog(); const cb = cd && findBtn(/^(save|confirm|ok|yes|continue)$/i, cd);
    if (cb) { await clickAt(cb); await sleep(2500); }
    er = inlineErr();
    if (er) return fail('rights save', 'Studio refused the Save: ' + ((er.innerText || 'a required field is empty').trim().slice(0, 200)));
    const still = findBtn(/^save$/i, document);
    if (still) return fail('rights save', 'Studio still shows unsaved changes after Save (a required field is empty or invalid).', { retry: true });
    // 1.7.5: the green "Policy preview: Monetize if Worldwide" box means monetization is on (CMS upload policy)
    await sleep(800);
    const bt = (document.body.innerText || '').replace(/\s+/g, ' ');
    const monetized = /policy preview[\s\S]{0,120}monetize/i.test(bt) || /upload policy\s*monetize/i.test(bt);
    return { ok: true, monetized, result: monetized ? { monetization: 'On (Rights policy: Monetize)' } : null };
  }
  return fail('input', 'Unknown Studio step ' + kind);
}

// Community post on www.youtube.com/channel/<id>/posts. Text-only posts try YouTube's own backstage endpoint first
// (the page's createBackstagePostParams + the page's own login); images / polls / fallback use the post box UI.
async function communityUi(cfg, channelId, who, opt) {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const all = (root) => { const out = []; const walk = (n) => { for (const el of n.querySelectorAll('*')) { out.push(el); if (el.shadowRoot) walk(el.shadowRoot); } }; walk(root || document); return out; };
  const vis = (el) => { if (!el || !el.getBoundingClientRect) return false; const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
  const txt = (el) => ((el.getAttribute && (el.getAttribute('aria-label') || '')) + ' ' + (el.innerText || el.textContent || '')).replace(/\s+/g, ' ').trim();
  const norm = (s) => String(s || '').replace(/\s+/g, ' ').trim().toLowerCase();
  const click = (el) => { el.scrollIntoView({ block: 'center' }); el.click(); };
  async function waitFor(fn, ms = 15000) { const end = Date.now() + ms; for (;;) { let v = null; try { v = fn(); } catch (_) {} if (v) return v; if (Date.now() > end) return null; await sleep(400); } }
  const fail = (step, error, extra) => ({ ok: false, step, error, ...(extra || {}) });
  const text = String(cfg.text || ''); const poll = (cfg.poll || []).filter(Boolean); const images = cfg.images || [];
  const url = location.href;
  const yc = window.ytcfg; const g = (k) => { try { return yc.get(k); } catch (_) { return yc && yc.data_ && yc.data_[k]; } };
  // 1.8.2: the composer. "Create post" (posts?show_create_dialog=1) opens a dialog: channel name header, "Visibility: Public",
  // Image / Image poll / Text poll / Quiz / Video, Cancel, Post. Older pages: the inline box (#placeholder-area).
  const isDlgTag = (el) => /backstage-post-dialog|post-dialog|create-post|post-creat/i.test(el.tagName);
  const findRoot = () => {
    const els = all();
    return els.find((el) => isDlgTag(el) && vis(el))
      || els.find((el) => (el.getAttribute('role') === 'dialog' || /paper-dialog|^dialog$/i.test(el.tagName)) && vis(el) && /visibility/i.test(txt(el)) && all(el).some((b) => /^post$/i.test(txt(b))))
      || els.find((el) => el.id === 'placeholder-area' && vis(el));
  };
  const root = await waitFor(findRoot, (opt && opt.wait) || 15000);
  if (!root) {
    const t = document.body.innerText || document.body.textContent || '';
    return fail('post box', /sign in/i.test(t) && !/signed in/i.test(t) ? 'youtube.com is not signed in in this Chrome.' : 'The community post box did not open on this channel: the channel may not be eligible for community posts yet, or this Chrome is using a different channel on youtube.com. [' + url.slice(0, 80) + ']');
  }
  const inline = root.id === 'placeholder-area';
  const comp = inline ? ((root.closest && root.closest('ytd-backstage-post-dialog-renderer')) || all().find((el) => /^ytd-backstage-post-dialog-renderer$/i.test(el.tagName)) || root.parentElement || root) : root;
  // the page must be the selected channel's own page, and the composer header must show the selected channel (checked BEFORE typing)
  try {
    const md = window.ytInitialData && window.ytInitialData.metadata && window.ytInitialData.metadata.channelMetadataRenderer;
    if (md && md.externalId && md.externalId !== channelId) return fail('verify channel', `Ye page doosre channel ka hai (${md.title || md.externalId}). Post nahi kiya. / This Posts page belongs to another channel; nothing was posted.`);
  } catch (_) {}
  const want = norm(who && who.name); const wantH = norm(who && who.handle);
  if (want || wantH) {
    const hdr = all(comp).find((el) => /^(author-text|channel-name|author-name|channel-title|header-channel-name)$/.test(el.id || '') && norm(el.innerText || el.textContent));
    const linesOf = (el) => String(el.innerText || el.textContent || '').split('\n').map(norm).filter(Boolean);
    if (hdr) {
      const ln = linesOf(hdr); const full = norm(hdr.innerText || hdr.textContent);
      if (!((want && (full === want || ln.includes(want))) || (wantH && (full === wantH || ln.includes(wantH))))) return fail('verify channel', `Post box "${full}" ke naam se khula, "${who.name}" ke naam se nahi. Post nahi kiya. / The post box is for "${full}", not "${who.name}"; nothing was posted.`);
    } else {
      // no header element: the composer must show the target's name (or @handle) as its own text
      const tn = []; for (const el of [comp, ...all(comp)]) for (const c of el.childNodes || []) if (c.nodeType === 3) { const v = norm(c.nodeValue); if (v) tn.push(v); }
      if (!((want && tn.includes(want)) || (wantH && tn.includes(wantH)))) return fail('verify channel', `Post box par "${who.name}" ka naam nahi dikha. Post nahi kiya. / The post box does not show "${who.name}" as its channel; nothing was posted.`);
    }
  }
  // 1) the composer UI: type, attach, Post (what the user does)
  if (inline) { click(root); await sleep(1200); }
  const scope = inline ? (all().find((el) => /^ytd-backstage-post-dialog-renderer$/i.test(el.tagName) && vis(el)) || comp) : root;
  const isBox = (el) => vis(el) && (el.isContentEditable || el.getAttribute('contenteditable') === 'true' || el.tagName === 'TEXTAREA') && !/option|choice|search/i.test((el.getAttribute('aria-label') || '') + ' ' + (el.getAttribute('placeholder') || ''));
  const box = await waitFor(() => all(scope).find(isBox) || (inline ? all().find((el) => isBox(el) && el.closest && el.closest('ytd-backstage-post-dialog-renderer, ytd-commentbox')) : null), 10000);
  if (!box) {
    // 2) text-only, no text box: YouTube's own endpoint with the page's params (1.5.x behaviour)
    if (!images.length && !poll.length) {
      let params = '';
      try {
        const seen = new Set(); const stack = [window.ytInitialData];
        while (stack.length && !params) { const o = stack.pop(); if (!o || typeof o !== 'object' || seen.has(o)) continue; seen.add(o); if (typeof o.createBackstagePostParams === 'string') { params = o.createBackstagePostParams; break; } for (const k in o) if (o[k] && typeof o[k] === 'object') stack.push(o[k]); }
      } catch (_) {}
      if (params) {
        try {
          const ck = (n) => { const m = document.cookie.match(new RegExp('(?:^|; )' + n + '=([^;]*)')); return m ? decodeURIComponent(m[1]) : ''; };
          const sha1 = async (s) => [...new Uint8Array(await crypto.subtle.digest('SHA-1', new TextEncoder().encode(s)))].map((b) => b.toString(16).padStart(2, '0')).join('');
          const ts = Math.floor(Date.now() / 1000); const sap = ck('SAPISID') || ck('__Secure-3PAPISID');
          const h = { 'Content-Type': 'application/json', 'X-Origin': location.origin, 'X-Youtube-Client-Name': '1' };
          if (sap) h.Authorization = 'SAPISIDHASH ' + ts + '_' + await sha1(ts + ' ' + sap + ' ' + location.origin);
          const si = g('SESSION_INDEX'); if (si != null) h['X-Goog-AuthUser'] = String(si);
          const del = g('DELEGATED_SESSION_ID'); if (del) h['X-Goog-PageId'] = del;
          const ctx = g('INNERTUBE_CONTEXT'); if (ctx && ctx.client) h['X-Youtube-Client-Version'] = ctx.client.clientVersion;
          const r = await fetch('/youtubei/v1/backstage/create_post?prettyPrint=false', { method: 'POST', credentials: 'include', headers: h, body: JSON.stringify({ context: ctx, createBackstagePostParams: params, commentText: text }) });
          if (r.ok) { const j = await r.json().catch(() => null); if (j && !j.error) { const pid = (JSON.stringify(j).match(/"postId":"([\w-]+)"/) || [])[1] || ''; return { ok: true, url, note: 'api', postId: pid }; } }
        } catch (_) {}
      }
    }
    return fail('post text', 'The post text box did not open.');
  }
  box.focus();
  if (box.tagName === 'TEXTAREA') { Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(box, text); }
  else {
    try { document.execCommand('selectAll', false); document.execCommand('insertText', false, text); } catch (_) {}
    if (norm(box.innerText || box.textContent) !== norm(text)) box.textContent = text;
  }
  box.dispatchEvent(new Event('input', { bubbles: true }));
  await sleep(600);
  if (images.length) {
    const ib = all(scope).find((el) => vis(el) && (el.id === 'image-button' || /^(add )?image$/i.test(el.getAttribute('aria-label') || '') || /^image$/i.test(txt(el))));
    if (ib) { click(ib.querySelector && ib.querySelector('button') || ib); await sleep(1200); }
    const input = await waitFor(() => all(scope).find((el) => el.tagName === 'INPUT' && el.type === 'file') || all().find((el) => el.tagName === 'INPUT' && el.type === 'file' && /image/.test(el.accept || '')), 8000);
    if (!input) return fail('images', 'The image upload field was not found.');
    const dt = new DataTransfer();
    for (const [i, d] of images.slice(0, 5).entries()) { const m = String(d).match(/^data:([^;,]+)?(;base64)?,(.*)$/); if (!m) continue; const bin = m[2] ? atob(m[3]) : decodeURIComponent(m[3]); const u8 = new Uint8Array(bin.length); for (let k = 0; k < bin.length; k++) u8[k] = bin.charCodeAt(k); const b = new Blob([u8], { type: m[1] || 'image/jpeg' }); /* no fetch(data:): youtube.com's CSP may block it */ dt.items.add(new File([b], `image${i + 1}.${(b.type.split('/')[1] || 'jpg').replace('jpeg', 'jpg')}`, { type: b.type || 'image/jpeg' })); }
    input.files = dt.files; input.dispatchEvent(new Event('change', { bubbles: true }));
    await sleep(4000 + images.length * 1500);
  } else if (poll.length) {
    const pb = all(scope).find((el) => vis(el) && /^text poll$/i.test(txt(el))) || all(scope).find((el) => vis(el) && (el.id === 'poll-button' || (/poll/i.test(el.getAttribute('aria-label') || '') && !/image/i.test(el.getAttribute('aria-label') || ''))));
    if (!pb) return fail('poll', 'The poll button was not found.');
    click(pb.querySelector && pb.querySelector('button') || pb); await sleep(1200);
    for (let i = 0; i < poll.length; i++) {
      let inputs = all(scope).filter((el) => (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || (el.isContentEditable && el !== box)) && el !== box && vis(el) && /option|choice/i.test((el.getAttribute('aria-label') || '') + ' ' + (el.placeholder || '') + ' ' + (el.closest('[class*=poll], [id*=poll]') ? 'option' : '')));
      if (inputs.length <= i) { const add = all(scope).find((el) => vis(el) && /add option/i.test(txt(el))); if (add) { click(add); await sleep(600); inputs = all(scope).filter((el) => (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA') && el !== box && vis(el) && /option|choice/i.test((el.getAttribute('aria-label') || '') + ' ' + (el.placeholder || ''))); } }
      const el = inputs[i]; if (!el) return fail('poll', `Poll option ${i + 1} field was not found.`);
      el.focus();
      if (el.isContentEditable) { document.execCommand('selectAll', false); document.execCommand('insertText', false, poll[i]); }
      else { Object.getOwnPropertyDescriptor(el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype, 'value').set.call(el, poll[i]); el.dispatchEvent(new Event('input', { bubbles: true })); }
      await sleep(300);
    }
  }
  const post = await waitFor(() => { const b = all(scope).find((el) => vis(el) && (el.id === 'submit-button' || /^post$/i.test(txt(el))) && !(el.hasAttribute('disabled') || el.getAttribute('aria-disabled') === 'true')); return b ? (b.querySelector('button') || b) : null; }, 15000);
  if (!post) return fail('post', 'The Post button stayed disabled (image still uploading, or the text is empty).');
  click(post);
  await waitFor(() => !scope.isConnected || !vis(scope), 8000);
  await sleep(1500);
  const err = all().find((el) => vis(el) && /tp-yt-paper-toast|yt-notification-action-renderer/i.test(el.tagName) && /(error|couldn|failed|try again)/i.test(txt(el)));
  if (err) return fail('post', 'YouTube: ' + txt(err).slice(0, 200), { retry: true });
  return { ok: true, url, note: 'ui' };
}
