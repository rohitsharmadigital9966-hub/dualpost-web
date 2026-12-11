// DualPost Studio Helper 1.5.0: YouTube Studio steps that have no public API (end screen, cards, community post).
// Loaded by sw.js (importScripts). Everything runs in a minimized tab of the user's own signed-in Chrome; nothing leaves the PC.
// The page sends { op|type: 'studio-endscreen' | 'studio-cards' | 'studio-community', channelId, videoId, config }.
// Reply: { ok: true } | { ok: false, processing: true } | { ok: false, error, step, retry? }.
/* global chrome, waitLoaded, main, sleep, pageCfg */
const SD_OPS = new Set(['studio-endscreen', 'studio-cards', 'studio-rights', 'studio-rights-read', 'studio-monetize', 'studio-community', 'studio-check']);
let sdWin = null; let sdTab = null; let sdIdle = null; let sdChain = Promise.resolve();
async function sdTabId() {
  if (sdTab != null) { try { await chrome.tabs.get(sdTab); return sdTab; } catch (_) { sdTab = null; sdWin = null; } }
  const w = await chrome.windows.create({ url: 'about:blank', state: 'minimized', focused: false });
  sdWin = w.id; sdTab = w.tabs[0].id; return sdTab;
}
function sdClose() { clearTimeout(sdIdle); const w = sdWin; sdWin = null; sdTab = null; if (w != null) chrome.windows.remove(w).catch(() => {}); }
chrome.windows.onRemoved.addListener((id) => { if (id === sdWin) { sdWin = null; sdTab = null; } });
async function sdNav(tabId, url) { const w = waitLoaded(tabId, 45000); await chrome.tabs.update(tabId, { url }); await w; await sleep(2500); return (await chrome.tabs.get(tabId)).url; }
const isLoginUrl = (u) => /^https:\/\/accounts\.google\.com\//.test(u || '');

// one Studio job at a time (they share one tab)
function studioRun(msg) {
  const p = sdChain.then(() => studioRun0(msg));
  sdChain = p.catch(() => {});
  return p;
}
async function studioRun0(msg) {
  const op = msg.op || msg.type;
  if (!SD_OPS.has(op)) throw new Error('unknown op ' + op);
  const channelId = String(msg.channelId || ''); const videoId = String(msg.videoId || ''); const config = msg.config || {};
  if (!/^UC[\w-]{22}$/.test(channelId)) return { ok: false, error: 'Invalid channel ID.', step: 'input' };
  if (op !== 'studio-community' && !/^[\w-]{11}$/.test(videoId)) return { ok: false, error: 'Invalid video ID.', step: 'input' };
  clearTimeout(sdIdle); sdIdle = setTimeout(sdClose, 5 * 60 * 1000);
  const tabId = await sdTabId();
  // 1. open Studio on this channel (tries the signed-in Google accounts in this Chrome: authuser 0..4)
  const ctx = await sdOpenChannel(tabId, channelId);
  if (!ctx.ok) return ctx;
  if (op === 'studio-check') return { ok: true, del: ctx.cfg.del || '', authuser: ctx.au };
  if (op === 'studio-community') return sdCommunity(tabId, channelId, ctx, config);
  // 2. open the video's details page in that channel context
  const url = `https://studio.youtube.com/video/${videoId}/edit` + (ctx.au == null ? '' : `?authuser=${ctx.au}`);
  const href = await sdNav(tabId, url);
  if (isLoginUrl(href)) return { ok: false, error: 'YouTube Studio asked for a sign-in. Sign in to YouTube in this Chrome with the account that owns the channel.', step: 'open video' };
  const kind = { 'studio-endscreen': 'endscreen', 'studio-cards': 'cards', 'studio-rights': 'rights', 'studio-rights-read': 'rights-read', 'studio-monetize': 'monetize' }[op];
  const r = await main(tabId, studioUi, [kind, config, videoId]);
  return r || { ok: false, error: 'No result from the Studio page.', step: 'run', retry: true };
}
async function sdOpenChannel(tabId, channelId) {
  let last = '';
  for (const au of [null, 0, 1, 2, 3, 4]) {
    const href = await sdNav(tabId, `https://studio.youtube.com/channel/${channelId}` + (au == null ? '' : `?authuser=${au}`)).catch(() => '');
    last = href;
    if (isLoginUrl(href)) { if (au == null) return { ok: false, error: 'Chrome is not signed in to YouTube. Sign in to YouTube in this Chrome, then retry.', step: 'sign-in' }; continue; }
    let cfg = null;
    for (let k = 0; k < 15 && !(cfg && cfg.key); k++) { cfg = await main(tabId, pageCfg).catch(() => null); if (!(cfg && cfg.key)) await sleep(800); }
    if (!cfg || !cfg.key) continue;
    if (cfg.ch && cfg.ch !== channelId) continue;
    return { ok: true, au, cfg };
  }
  return { ok: false, error: 'This channel could not be opened in YouTube Studio in this Chrome. Sign in with the Google account that owns or manages it.' + (last ? ` [${String(last).slice(0, 80)}]` : ''), step: 'open channel' };
}

// ---------- community post ----------
async function sdCommunity(tabId, channelId, ctx, config) {
  // switch youtube.com to this channel (brand accounts use their page id), then open the channel's Posts tab
  const au = ctx.au == null ? 0 : ctx.au; const del = (ctx.cfg && ctx.cfg.del) || '';
  const next = `/channel/${channelId}/posts`;
  const sw = `https://www.youtube.com/signin?action_handle_signin=true&authuser=${au}${del ? '&pageid=' + encodeURIComponent(del) : ''}&next=${encodeURIComponent(next)}`;
  let href = await sdNav(tabId, sw).catch(() => '');
  if (!/^https:\/\/www\.youtube\.com\/(channel\/|@)/.test(href)) href = await sdNav(tabId, 'https://www.youtube.com' + next).catch(() => '');
  if (isLoginUrl(href)) return { ok: false, error: 'youtube.com asked for a sign-in in this Chrome.', step: 'sign-in' };
  await sleep(1500);
  const r = await main(tabId, communityUi, [config, channelId]);
  return r || { ok: false, error: 'No result from the YouTube page.', step: 'run', retry: true };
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
  async function clickAt(el) {
    el.scrollIntoView({ block: 'center' }); await sleep(300);
    const r = el.getBoundingClientRect(); const x = r.left + r.width / 2, y = r.top + r.height / 2;
    const t = deepAt(x, y) || el;
    for (const ty of ['pointerover', 'mouseover', 'pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click']) t.dispatchEvent(new MouseEvent(ty, { bubbles: true, composed: true, cancelable: true, clientX: x, clientY: y, view: window }));
  }
  // a template tile = the smallest ancestor of its label that also holds the picture (taller than ~80px)
  async function clickTile(label, alt) {
    let tile = label; for (let i = 0; i < 6 && tile.parentElement; i++) { const h = tile.getBoundingClientRect().height; if (h > 80) break; tile = tile.parentElement || (tile.getRootNode() && tile.getRootNode().host) || tile; }
    const lr = label.getBoundingClientRect(); const tr = tile.getBoundingClientRect();
    if (alt) { // click the picture area just above the label
      const x = lr.left + lr.width / 2, y = Math.max(tr.top + 10, lr.top - 60);
      const t = deepAt(x, y) || tile; for (const ty of ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click']) t.dispatchEvent(new MouseEvent(ty, { bubbles: true, composed: true, cancelable: true, clientX: x, clientY: y, view: window }));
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
    const btn = await waitFor(() => findBtn(/^save$/i, topDialog() || document), 8000);
    if (!btn) return fail(label, 'The Save button was not found (nothing changed?).');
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
  await sleep(1500);

  if (kind === 'endscreen') {
    const open = await waitFor(() => findBtn(/end ?screen/i, document, { allowDisabled: true }) || all().find((el) => /endscreen/i.test(el.id || '') && vis(el)), 12000);
    if (!open) return fail('end screen button', 'The "End screen" option was not found on the details page.');
    if (disabled(open) || procText.test(txt(open.closest('[class*=row], ytcp-form-input-container, div') || open))) return { ok: false, processing: true, error: 'Video still processing.' };
    click(open);
    const editor = await waitFor(() => topDialog() && (findBtn(/import from video/i, topDialog()) || findBtn(/^\s*(\+\s*)?element$/i, topDialog()) || /end screen/i.test(txt(topDialog())) ? topDialog() : null), 20000);
    if (!editor) { const body = document.body.innerText || ''; if (procText.test(body)) return { ok: false, processing: true, error: 'Video still processing.' }; return fail('end screen editor', 'The end screen editor did not open.'); }
    await sleep(1500);
    if (procText.test(txt(editor)) && !findBtn(/import from video/i, editor)) return { ok: false, processing: true, error: 'Video still processing.' };
    if (cfg.mode === 'import') {
      const imp = findBtn(/import from video/i, editor); if (!imp) return fail('import', '"Import from video" was not found in the end screen editor.');
      click(imp);
      const e = await pickInDialog({ id: cfg.videoId, title: cfg.title }, false, 'import: choose video'); if (e) return e;
    } else {
      // templates: best = 1 video (Best for viewer) + subscribe, video = 1 video (specific) + subscribe, playlist = 1 playlist + subscribe
      const tplRe = cfg.template === 'playlist' ? /1 playlist,? ?1 subscribe|playlist.*subscribe/i : /1 video,? ?1 subscribe/i;
      const tpl = await waitFor(() => findBtn(tplRe, editor) || all(editor).find((el) => vis(el) && tplRe.test(txt(el)) && txt(el).length < 60), 8000);
      if (!tpl) return fail('template', `The template "${cfg.template === 'playlist' ? '1 playlist, 1 subscribe' : '1 video, 1 subscribe'}" was not found.`);
      await clickTile(tpl); await sleep(2000);
      if (!findBtn(/^save$/i, document) && !findBtn(/^undo$/i, document)) { await clickTile(tpl, true); await sleep(2000); }
      if (cfg.template === 'best' || cfg.template === 'video') {
        const el = all(editor).find((x) => vis(x) && /^(ytve-endscreen-element|ytve-element)/i.test(x.tagName) && /video/i.test(txt(x))) || findBtn(/^(video|most recent upload|best for viewer)/i, editor)
          || all(editor).filter((x) => vis(x) && /^(video|most recent upload|best for viewer)$/i.test(txt(x))).pop();
        if (el) { await clickAt(el); await sleep(1500); }
        if (cfg.template === 'best') { const r = findBtn(/best for viewer/i, topDialog() || editor); if (r) { click(r); await sleep(800); } }
        else {
          const r = findBtn(/choose specific video/i, topDialog() || editor); if (!r) return fail('template video', '"Choose specific video" was not found.');
          click(r); await sleep(1200);
          const e = await pickInDialog({ id: cfg.videoId, title: cfg.title }, false, 'template: choose video'); if (e) return e;
        }
      } else if (cfg.template === 'playlist' && cfg.playlistId) {
        const el = all(editor).find((x) => vis(x) && /^(ytve-endscreen-element|ytve-element)/i.test(x.tagName) && /playlist/i.test(txt(x)));
        if (el) { click(el); await sleep(1200); }
        const r = findBtn(/choose (a |specific )?playlist|select playlist|change playlist/i, topDialog() || editor);
        if (r) { click(r); await sleep(1200); const e = await pickInDialog({ id: cfg.playlistId, title: cfg.title }, true, 'template: choose playlist'); if (e) return e; }
      }
    }
    const e = await save('end screen save'); if (e) return e;
    return { ok: true };
  }

  if (kind === 'cards') {
    const cards = (cfg.cards || []).slice(0, 5); if (!cards.length) return { ok: true, note: 'No cards.' };
    const open = await waitFor(() => findBtn(/^\s*cards?\b/i, document, { allowDisabled: true }) || all().find((el) => /cards?-button|info-?cards/i.test(el.id || '') && vis(el)), 12000);
    if (!open) return fail('cards button', 'The "Cards" option was not found on the details page.');
    if (disabled(open)) return { ok: false, processing: true, error: 'Video still processing.' };
    click(open);
    const editor = await waitFor(() => { const d = topDialog(); return d && /cards?/i.test(txt(d)) && findBtn(/^\s*(\+\s*)?video\b/i, d) ? d : null; }, 20000);
    if (!editor) { if (procText.test(document.body.innerText || '')) return { ok: false, processing: true, error: 'Video still processing.' }; return fail('cards editor', 'The cards editor did not open.'); }
    for (const [i, c] of cards.entries()) {
      const add = findBtn(c.type === 'playlist' ? /^\s*(\+\s*)?playlist\b/i : /^\s*(\+\s*)?video\b/i, editor);
      if (!add) return fail(`card ${i + 1}`, `The "${c.type}" card button was not found.`);
      click(add); await sleep(1200);
      const e = await pickInDialog({ id: c.id, title: c.title }, c.type === 'playlist', `card ${i + 1}: choose ${c.type}`); if (e) return e;
      // start time: the timestamp box of the card just added (the last visible one)
      const s = secs(c.start);
      const boxes = all(editor).filter((el) => el.tagName === 'INPUT' && vis(el) && (/time|start/i.test((el.getAttribute('aria-label') || '') + ' ' + (el.id || '') + ' ' + (el.className || '')) || /^\d+:\d{2}(:\d{2})?$/.test(el.value || '')));
      const box = boxes[boxes.length - 1];
      if (box) { setVal(box, clock(s)); box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', keyCode: 13, bubbles: true })); box.blur(); await sleep(600); }
    }
    const e = await save('cards save'); if (e) return e;
    return { ok: true };
  }


  // ---------- Monetization On + Ad suitability ("None of the above") ----------
  if (kind === 'monetize') {
    const navM = all().find((el) => el.tagName === 'A' && /\/monetization/i.test(el.getAttribute('href') || '')) || findBtn(/^(monetization|earn)$/i, document, { allowDisabled: true });
    if (!navM) return fail('monetization tab', 'The Monetization tab was not found for this video (channel not in the YouTube Partner Program, or not allowed for this account).');
    if (disabled(navM)) return { ok: false, processing: true, error: 'Monetization is not available yet (video processing).' };
    click(navM); await sleep(3000);
    const body = () => document.body.innerText || '';
    if (/still processing|processing (is )?not (yet )?complete|available after processing/i.test(body()) && !findBtn(/^(on|off)$/i, document)) return { ok: false, processing: true, error: 'Video still processing.' };
    const result = { monetization: '', suitability: '' };
    if (cfg.monetize !== false) {
      // the Monetization On/Off dropdown (shows "Off" while ads are off)
      const trig = await waitFor(() => all().find((el) => vis(el) && /dropdown-trigger|ytcp-dropdown-trigger|ytcp-text-dropdown-trigger|ytcp-icon-dropdown/i.test(el.tagName) && /^(off|on)\b/i.test((el.innerText || '').trim())) || findBtn(/^off$/i, document), 15000);
      if (!trig) return fail('monetization', 'The Monetization On/Off control was not found.');
      if (/^off\b/i.test((trig.innerText || txt(trig)).trim())) {
        click(trig); await sleep(1000);
        const on = await waitFor(() => findBtn(/^on$/i, topDialog() || document) || all().find((el) => vis(el) && /^(tp-yt-paper-radio-button|tp-yt-paper-item)$/i.test(el.tagName) && /^on\b/i.test((el.innerText || '').trim())), 6000);
        if (!on) return fail('monetization', 'The "On" option was not found.');
        click(on); await sleep(800);
        const apply = findBtn(/^(apply|done)$/i, topDialog() || document); if (apply) { click(apply); await sleep(1200); }
      }
      result.monetization = 'On';
    }
    if (cfg.suitability !== false) {
      const tab = findBtn(/ad suitability/i, document);
      if (tab) { click(tab); await sleep(2000); }
      const rated = /(rating submitted|you.ve submitted|thanks for (rating|submitting))/i.test(body());
      if (!rated) {
        const none = await waitFor(() => { const els = all().filter((el) => vis(el) && /none of the above/i.test(txt(el)) && /checkbox|paper-checkbox|ytcp-checkbox/i.test(el.tagName + ' ' + (el.getAttribute('role') || ''))); return els[0] || null; }, 10000)
          || all().filter((el) => vis(el) && /^none of the above$/i.test((el.innerText || '').trim())).pop();
        if (!none) return fail('ad suitability', 'The ad suitability questionnaire ("None of the above") was not found.');
        const box = none.matches('[role=checkbox], ytcp-checkbox-lit, tp-yt-paper-checkbox') ? none : (none.closest('[role=checkbox], ytcp-checkbox-lit, tp-yt-paper-checkbox, label') || none);
        if (box.getAttribute('aria-checked') !== 'true') { click(box); await sleep(600); }
        const sub = await waitFor(() => findBtn(/^submit( rating)?$/i, document), 6000);
        if (sub) { click(sub); await sleep(2500); const conf = findBtn(/^(submit|confirm)$/i, topDialog() || document); if (conf && topDialog()) { click(conf); await sleep(2000); } }
      }
      result.suitability = 'None of the above';
    }
    const sv = findBtn(/^save$/i, document);
    if (sv) { click(sv); await sleep(3500); const conf = topDialog() && findBtn(/^(save|confirm|ok)$/i, topDialog()); if (conf) { click(conf); await sleep(2500); } }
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
    const chipsOf = (re) => { const f = fieldBox(re); if (!f) return []; let c = f; for (let k = 0; k < 4 && c.parentElement; k++) c = c.parentElement; return all(c).filter((x) => vis(x) && /chip/i.test(x.tagName + ' ' + (x.className || ''))).map((x) => (x.innerText || '').replace(/\s*(close|cancel|×|✕)\s*$/i, '').trim()).filter(Boolean); };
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
    const put = (re, v, label, required) => { if (!v) return null; const f = fieldBox(re); if (!f) return required ? fail(label, `The "${label}" field was not found.`) : null; setVal(f, v); return null; };
    let e;
    if ((e = put(/^song/i, cfg.song, 'Song', true))) return e;
    if ((e = put(/^custom id/i, cfg.customId, 'Custom ID', false))) return e;
    const chips = async (re, list, label) => {
      if (!list || !list.length) return null; const f = fieldBox(re); if (!f) return fail(label, `The "${label}" field was not found.`);
      const have = chipsOf(re).map((x) => x.toLowerCase());
      for (const v of list) { if (have.includes(String(v).toLowerCase())) continue; setVal(f, v); await sleep(300); f.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true })); f.dispatchEvent(new KeyboardEvent('keyup', { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true })); await sleep(500); const sug = all().find((x) => vis(x) && /^(tp-yt-paper-item|ytcp-ve)$/i.test(x.tagName) && (x.innerText || '').trim().toLowerCase() === String(v).toLowerCase()); if (sug) { click(sug); await sleep(400); } }
      return null;
    };
    if ((e = await chips(/^artists?/i, cfg.artists, 'Artists'))) return e;
    if ((e = put(/^record label/i, cfg.label, 'Record label', false))) return e;
    if ((e = await chips(/^genres?/i, cfg.genres, 'Genres'))) return e;
    put(/^grid/i, cfg.grid, 'GRID'); put(/^isrc/i, cfg.isrc, 'ISRC'); put(/^upc/i, cfg.upc, 'UPC'); put(/^release date/i, cfg.releaseDate, 'Release date');
    const er = all(sec).find((x) => vis(x) && /error/i.test(x.className || '') && (x.innerText || '').trim().length > 3);
    if (er) return fail('rights fields', 'Studio: ' + (er.innerText || '').trim().slice(0, 200));
    const se = await save('rights save'); if (se) return se;
    return { ok: true };
  }
  return fail('input', 'Unknown Studio step ' + kind);
}

// Community post on www.youtube.com/channel/<id>/posts. Text-only posts try YouTube's own backstage endpoint first
// (the page's createBackstagePostParams + the page's own login); images / polls / fallback use the post box UI.
async function communityUi(cfg, channelId) {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const all = (root) => { const out = []; const walk = (n) => { for (const el of n.querySelectorAll('*')) { out.push(el); if (el.shadowRoot) walk(el.shadowRoot); } }; walk(root || document); return out; };
  const vis = (el) => { if (!el || !el.getBoundingClientRect) return false; const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
  const txt = (el) => ((el.getAttribute && (el.getAttribute('aria-label') || '')) + ' ' + (el.innerText || el.textContent || '')).replace(/\s+/g, ' ').trim();
  const click = (el) => { el.scrollIntoView({ block: 'center' }); el.click(); };
  async function waitFor(fn, ms = 15000) { const end = Date.now() + ms; for (;;) { let v = null; try { v = fn(); } catch (_) {} if (v) return v; if (Date.now() > end) return null; await sleep(400); } }
  const fail = (step, error, extra) => ({ ok: false, step, error, ...(extra || {}) });
  const text = String(cfg.text || ''); const poll = (cfg.poll || []).filter(Boolean); const images = cfg.images || [];
  const url = location.href;
  const yc = window.ytcfg; const g = (k) => { try { return yc.get(k); } catch (_) { return yc && yc.data_ && yc.data_[k]; } };
  // the channel shown must be the one we post for
  const dlgRoot = await waitFor(() => all().find((el) => /^ytd-backstage-post-dialog-renderer$/i.test(el.tagName) && vis(el)) || all().find((el) => el.id === 'placeholder-area' && vis(el)), 15000);
  if (!dlgRoot) {
    const t = document.body.innerText || '';
    return fail('post box', /sign in/i.test(t) ? 'youtube.com is not signed in in this Chrome.' : 'The community post box is missing on this channel: the channel may not be eligible for community posts yet, or this Chrome is using a different channel on youtube.com. [' + url.slice(0, 80) + ']');
  }
  // 1) text-only: YouTube's own endpoint with the page's params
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
        if (r.ok) { const j = await r.json().catch(() => null); if (j && !j.error) return { ok: true, url, note: 'api' }; }
      } catch (_) {}
    }
  }
  // 2) the post box UI
  const ph = all().find((el) => el.id === 'placeholder-area' && vis(el)); if (ph) { click(ph); await sleep(1200); }
  const box = await waitFor(() => all().find((el) => el.isContentEditable && vis(el) && (el.id === 'contenteditable-root' || el.closest('ytd-backstage-post-dialog-renderer, ytd-commentbox'))), 10000);
  if (!box) return fail('post text', 'The post text box did not open.');
  box.focus(); document.execCommand('selectAll', false); document.execCommand('insertText', false, text); box.dispatchEvent(new Event('input', { bubbles: true }));
  await sleep(600);
  const scope = box.closest('ytd-backstage-post-dialog-renderer') || document;
  if (images.length) {
    const ib = all(scope).find((el) => vis(el) && (el.id === 'image-button' || /^(add )?image/i.test(el.getAttribute('aria-label') || '')));
    if (ib) { click(ib); await sleep(1200); }
    const input = await waitFor(() => all(scope).find((el) => el.tagName === 'INPUT' && el.type === 'file') || all().find((el) => el.tagName === 'INPUT' && el.type === 'file' && /image/.test(el.accept || '')), 8000);
    if (!input) return fail('images', 'The image upload field was not found.');
    const dt = new DataTransfer();
    for (const [i, d] of images.slice(0, 5).entries()) { const m = String(d).match(/^data:([^;,]+)?(;base64)?,(.*)$/); if (!m) continue; const bin = m[2] ? atob(m[3]) : decodeURIComponent(m[3]); const u8 = new Uint8Array(bin.length); for (let k = 0; k < bin.length; k++) u8[k] = bin.charCodeAt(k); const b = new Blob([u8], { type: m[1] || 'image/jpeg' }); /* no fetch(data:): youtube.com's CSP may block it */ dt.items.add(new File([b], `image${i + 1}.${(b.type.split('/')[1] || 'jpg').replace('jpeg', 'jpg')}`, { type: b.type || 'image/jpeg' })); }
    input.files = dt.files; input.dispatchEvent(new Event('change', { bubbles: true }));
    await sleep(4000 + images.length * 1500);
  } else if (poll.length) {
    const pb = all(scope).find((el) => vis(el) && (el.id === 'poll-button' || /poll/i.test(el.getAttribute('aria-label') || '')));
    if (!pb) return fail('poll', 'The poll button was not found.');
    click(pb); await sleep(1200);
    for (let i = 0; i < poll.length; i++) {
      let inputs = all(scope).filter((el) => (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || (el.isContentEditable && el !== box)) && vis(el) && /option|choice/i.test((el.getAttribute('aria-label') || '') + ' ' + (el.placeholder || '') + ' ' + (el.closest('[class*=poll], [id*=poll]') ? 'option' : '')));
      if (inputs.length <= i) { const add = all(scope).find((el) => vis(el) && /add option/i.test(txt(el))); if (add) { click(add); await sleep(600); inputs = all(scope).filter((el) => (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA') && vis(el) && /option|choice/i.test((el.getAttribute('aria-label') || '') + ' ' + (el.placeholder || ''))); } }
      const el = inputs[i]; if (!el) return fail('poll', `Poll option ${i + 1} field was not found.`);
      el.focus();
      if (el.isContentEditable) { document.execCommand('selectAll', false); document.execCommand('insertText', false, poll[i]); }
      else { Object.getOwnPropertyDescriptor(el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype, 'value').set.call(el, poll[i]); el.dispatchEvent(new Event('input', { bubbles: true })); }
      await sleep(300);
    }
  }
  const post = await waitFor(() => { const b = all(scope).find((el) => vis(el) && (el.id === 'submit-button' || /^post$/i.test(txt(el))) && !(el.hasAttribute('disabled') || el.getAttribute('aria-disabled') === 'true')); return b ? (b.querySelector('button') || b) : null; }, 15000);
  if (!post) return fail('post', 'The Post button stayed disabled (image still uploading, or the text is empty).');
  click(post); await sleep(4000);
  const err = all().find((el) => vis(el) && /tp-yt-paper-toast|yt-notification-action-renderer/i.test(el.tagName) && /(error|couldn|failed|try again)/i.test(txt(el)));
  if (err) return fail('post', 'YouTube: ' + txt(err).slice(0, 200), { retry: true });
  return { ok: true, url, note: 'ui' };
}
