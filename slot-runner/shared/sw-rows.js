// copied from Helper extension studio.js (1.9.2) swRows: finds a channel's row in youtube.com channel switcher. Runs in the page.
'use strict';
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
module.exports = { swRows };
