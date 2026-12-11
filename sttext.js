// ST Digital (cms.stdigital.in) claim-release helpers, shared by the renderer (window.STText), the desktop main process
// and the web version. Pure logic + orchestration with an injected call(method, path, body) -> { status, json, href }
// that the DualPost Helper extension runs as fetch(credentials:'include') inside a cms.stdigital.in tab of the user's Chrome.
// API (axios baseURL https://api.stdigital.in/, cookie auth):
//   GET  youtube-claim/index?pagination[current]=1&pagination[pageSize]=25 -> { data: { docs: [{url,type,cms,status,createdAt}], totalDocs } }
//   POST youtube-claim/create/  { type:'YOUTUBE', cms:'RDC Media Private Limited'|'Digital Media Marketing', url, is_send:0 }  (one URL per request)
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.STText = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const CMS = ['RDC Media Private Limited', 'Digital Media Marketing'];
  const ST_RE = /rdc\s*media|digital\s*media\s*marketing/i;
  const CMS_URL = 'https://cms.stdigital.in/';
  const LOGIN_MSG = 'Chrome me cms.stdigital.in pe login karo, phir dobara try karein. · Log in to cms.stdigital.in in Chrome, then try again.';
  const PAGE_SIZE = 25;

  // Is this claim an ST Digital claim? Manual mark (c.st.marked true/false) wins over the claimant-name match.
  function isST(c) {
    const m = c && c.st && c.st.marked;
    if (m === true) return true;
    if (m === false) return false;
    return ST_RE.test(String((c && c.company) || ''));
  }
  function cmsFor(c) {
    if (c && c.st && CMS.includes(c.st.cms)) return c.st.cms;
    return /digital\s*media\s*marketing/i.test(String((c && c.company) || '')) ? CMS[1] : CMS[0];
  }
  function videoIdOf(u) {
    const s = String(u || '').trim();
    if (/^[A-Za-z0-9_-]{11}$/.test(s)) return s;
    const m = s.match(/(?:youtu\.be\/|[?&]v=|\/shorts\/|\/embed\/|\/live\/|\/video\/)([A-Za-z0-9_-]{11})/);
    return m ? m[1] : '';
  }
  const urlFor = (c) => (c.videoId ? 'https://www.youtube.com/watch?v=' + c.videoId : (c.link || ''));
  // qs.stringify({ pagination: { current, pageSize } }) with qs's default bracket encoding
  const listPath = (page, size) => `youtube-claim/index?${encodeURIComponent('pagination[current]')}=${page}&${encodeURIComponent('pagination[pageSize]')}=${size || PAGE_SIZE}`;
  const CREATE_PATH = 'youtube-claim/create/';

  function docsOf(json) {
    const d = json && (json.data && (json.data.docs ? json.data : json.data.data) || json);
    const docs = (d && Array.isArray(d.docs) ? d.docs : []).map((x) => ({ url: String(x.url || ''), type: x.type || '', cms: x.cms || '', status: x.status == null ? '' : String(x.status), createdAt: x.createdAt || '' }));
    const total = Number(d && (d.totalDocs != null ? d.totalDocs : d.total)) || docs.length;
    return { docs, total };
  }
  // Find the ST row for a claim URL (same video id, or the same URL).
  function matchDoc(docs, url) {
    const id = videoIdOf(url);
    return (docs || []).find((d) => (id && videoIdOf(d.url) === id) || (d.url && d.url === url)) || null;
  }
  // ST's status values are shown as ST returns them (their meaning is not documented to us); empty = just requested.
  const statusLabel = (s) => (s === '' || s == null ? 'Requested' : String(s).charAt(0).toUpperCase() + String(s).slice(1));
  function stError(code, message, extra) { const e = new Error(message); e.code = code; e.action = code === 'ST_LOGIN' ? 'st-login' : null; if (extra) Object.assign(e, extra); return e; }
  function checkResp(r, what) {
    if (!r || !r.status) throw stError('ST_NETWORK', 'Could not reach api.stdigital.in from Chrome' + (r && r.error ? ` (${r.error})` : '') + '. Check the internet connection and try again.');
    const href = String(r.href || '');
    if (r.status === 401 || r.status === 403 || r.status === 419 || /\/(login|signin|sign-in|auth)\b/i.test(href.replace(/^https?:\/\/[^/]+/, ''))) throw stError('ST_LOGIN', LOGIN_MSG);
    if (r.status < 200 || r.status >= 300) throw stError('ST_HTTP', `ST Digital ${what} failed (HTTP ${r.status})${r.json && r.json.message ? ': ' + r.json.message : ''}`);
    if (r.json && (r.json.success === false || r.json.status === false)) {
      if (/unauth|login|token/i.test(String(r.json.message || ''))) throw stError('ST_LOGIN', LOGIN_MSG);
      throw stError('ST_REJECTED', `ST Digital ${what}: ${r.json.message || 'request was not accepted'}`);
    }
    return r.json;
  }
  // All existing requests (paged). call(method, path, body)
  async function listAll(call, maxPages = 40) {
    const out = []; let total = Infinity;
    for (let p = 1; p <= maxPages && out.length < total; p++) {
      const j = checkResp(await call('GET', listPath(p, PAGE_SIZE)), 'list');
      const { docs, total: t } = docsOf(j);
      total = t; out.push(...docs);
      if (!docs.length || docs.length < PAGE_SIZE) break;
    }
    return out;
  }
  // items: [{ key, url, cms }] -> { results: [{ key, url, cms, state: 'created'|'already'|'error', doc, error, code }], docs }
  // Lists first and never creates a request for a URL that is already in ST's list (no duplicates).
  async function sendMany(call, items, onStep) {
    const step = onStep || (() => {});
    step({ text: 'Reading your ST Digital requests…' });
    let docs = await listAll(call);
    const results = []; let created = 0;
    for (let i = 0; i < items.length; i++) {
      const it = items[i]; const url = String(it.url || '');
      const cms = CMS.includes(it.cms) ? it.cms : CMS[0];
      const ex = matchDoc(docs, url);
      if (ex) { results.push({ key: it.key, url, cms, state: 'already', doc: ex }); continue; }
      if (!videoIdOf(url)) { results.push({ key: it.key, url, cms, state: 'error', code: 'ST_URL', error: 'No YouTube video link for this claim.' }); continue; }
      step({ text: `Sending ${i + 1}/${items.length} to ST Digital…`, i: i + 1, n: items.length });
      try {
        checkResp(await call('POST', CREATE_PATH, { type: 'YOUTUBE', cms, url, is_send: 0 }), 'request');
        created++; const doc = { url, type: 'YOUTUBE', cms, status: '', createdAt: new Date().toISOString() };
        docs = docs.concat([doc]); results.push({ key: it.key, url, cms, state: 'created', doc });
      } catch (e) {
        if (e.code === 'ST_LOGIN') throw e; // stop: nothing else can work
        results.push({ key: it.key, url, cms, state: 'error', code: e.code, error: e.message });
      }
    }
    if (created) { try { docs = await listAll(call); for (const r of results) if (r.state === 'created') r.doc = matchDoc(docs, r.url) || r.doc; } catch (_) {} }
    return { results, docs };
  }
  return { CMS, ST_RE, CMS_URL, LOGIN_MSG, PAGE_SIZE, CREATE_PATH, isST, cmsFor, videoIdOf, urlFor, listPath, docsOf, matchDoc, statusLabel, checkResp, listAll, sendMany, stError };
});
