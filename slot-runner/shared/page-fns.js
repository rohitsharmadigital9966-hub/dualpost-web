// COPY of Helper extension/studio.js + sw.js page functions (community post, banner, copyright reads). Do not edit here; re-extract.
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
function bannerState() {
  const all = []; const deep = (root) => { for (const el of root.querySelectorAll('*')) { all.push(el); if (el.shadowRoot) deep(el.shadowRoot); } }; if (document.body) deep(document);
  const txt = (e) => ((e.getAttribute && (e.getAttribute('aria-label') || '')) + ' ' + (e.innerText || e.textContent || '')).replace(/\s+/g, ' ').trim();
  const sec = all.filter((e) => /^banner image/i.test((e.innerText || e.textContent || '').trim()) && (e.innerText || e.textContent || '').length < 2000 && e.querySelector && e.querySelector('button, ytcp-button, [role=button], img')).pop() || null;
  const pub = all.find((e) => (e.id === 'publish-button' || /^publish$/i.test(txt(e))) && /button/i.test(e.tagName + ' ' + (e.getAttribute('role') || '')));
  const pending = !!(pub && !(pub.hasAttribute('disabled') || pub.getAttribute('aria-disabled') === 'true'));
  const hasBanner = !!(sec && [...sec.querySelectorAll('img')].some((i) => /^https?:|^data:|^blob:/.test(i.getAttribute('src') || '')));
  return { hasBanner, pending };
}
function stName() {
  const all = []; const deep = (root) => { for (const el of root.querySelectorAll('*')) { all.push(el); if (el.shadowRoot) deep(el.shadowRoot); } }; if (document.body) deep(document);
  const el = all.find((e) => /^(entity-name|channel-name)$/.test(e.id || '') && (e.textContent || '').trim()) || all.find((e) => /entity-name/.test(String(e.className || '')) && (e.textContent || '').trim());
  return el ? (el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim() : '';
}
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
module.exports = { communityUi, cmCreate, cmReadback, bannerUi, bannerState, stName, pageCfg, pageCall, pageDom };
