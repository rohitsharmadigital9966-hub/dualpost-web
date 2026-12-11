// DualPost Studio Web: browser port of the pure parts of the desktop lib/copyright.js (v1.6.3).
// Request bodies, defensive innertube JSON parsing, the orchestration (with an injected `call`), claimKey and
// the claims store. The store keeps its data in localStorage (desktop: copyright.json in the app folder).
// Loaded as window.DPCopyright (and require()-able in Node for unit tests).
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.DPCopyright = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const CRT = () => (typeof window !== 'undefined' && window.CRText) || (typeof require === 'function' ? require('./crtext') : null);

  class CrError extends Error { constructor(msg, code) { super(msg); this.code = code || 'ERROR'; this.userMessage = msg; } }
  const MSG = {
    login: 'Sign in to YouTube in Chrome (the same Chrome where the DualPost Helper extension is installed) with the Google account that owns this channel, then click "Refresh claims".',
    changed: 'YouTube Studio has changed and claims could not be read. For now, use "+ Add claim" (Manual).',
    noAccess: 'No Studio access for this channel. Sign in to YouTube in Chrome with the Google account that owns this channel, then click "Refresh claims".',
    timeout: 'YouTube Studio did not respond in time. Check your connection and refresh again.',
  };
  const UNKNOWN_STUDIO = 'Unknown company (check in Studio)';
  const LEGACY_UNKNOWN_STUDIO = 'Unknown company (Studio me dekho)';

  // ---------- tiny safe getters ----------
  function get(o, p) { let x = o; for (const k of p.split('.')) { if (x == null) return undefined; x = x[k]; } return x; }
  function first(o, paths) { for (const p of paths) { const v = get(o, p); if (v != null && v !== '') return v; } return undefined; }
  function text(v) {
    if (v == null) return '';
    if (typeof v === 'string' || typeof v === 'number') return String(v);
    if (Array.isArray(v)) return v.map(text).filter(Boolean).join(', ');
    if (typeof v === 'object') {
      if (v.simpleText != null) return String(v.simpleText);
      if (Array.isArray(v.runs)) return v.runs.map((r) => r.text || '').join('');
      if (v.content != null) return text(v.content);
      if (v.text != null) return text(v.text);
      if (v.displayName != null) return text(v.displayName);
      if (v.name != null) return text(v.name);
    }
    return '';
  }
  function leaves(o, pre = '', out = [], depth = 0) {
    if (o == null || depth > 7) return out;
    if (typeof o === 'string') { out.push([pre, o]); return out; }
    if (typeof o !== 'object') return out;
    for (const [k, v] of Object.entries(o)) leaves(v, pre ? pre + '.' + k : k, out, depth + 1);
    return out;
  }

  // ---------- request bodies ----------
  function buildContext(cfg, channelId) {
    const base = cfg && cfg.ctx && typeof cfg.ctx === 'object' ? JSON.parse(JSON.stringify(cfg.ctx)) : {};
    base.client = Object.assign({ clientName: 62, clientVersion: (cfg && cfg.cv) || '1.20241201.01.00' }, base.client || {});
    base.client.hl = 'en';
    if (!base.client.gl) base.client.gl = 'IN';
    base.request = Object.assign({ returnLogEntry: true, internalExperimentFlags: [] }, base.request || {});
    const user = Object.assign({}, base.user || {});
    user.delegationContext = { externalChannelId: channelId, roleType: { channelRoleType: 'CREATOR_CHANNEL_ROLE_TYPE_OWNER' } };
    if (cfg && cfg.del) user.onBehalfOfUser = cfg.del; else delete user.onBehalfOfUser;
    base.user = user;
    return base;
  }
  const NOTICE_RE = /copyright|content\s*id|claim|earning\s*limit|monetiz\w*\s*limit|blocked|RESTRICTION_REASON/i;
  const MASK_FULL = { videoId: true, title: true, thumbnailDetails: { all: true }, privacy: true };
  const MASK_MIN = { title: true };
  function listVideosBody(cfg, channelId, pageToken, mask) {
    return {
      channelIds: [channelId],
      context: buildContext(cfg, channelId),
      filter: { and: { operands: [{ channelIdIs: { value: channelId } }, { hasCopyrightClaim: {} }] } },
      mask: mask || MASK_FULL,
      order: 'VIDEO_ORDER_DISPLAY_TIME_DESC',
      pageSize: 50,
      pageToken: pageToken || '',
    };
  }
  function claimsBody(cfg, channelId, videoId) {
    return { context: buildContext(cfg, channelId), videoId, criticalRead: false, includeLicensingOptions: false, includeCommunicationEmail: false };
  }

  // ---------- response parsing ----------
  function parseListVideos(json) {
    if (!json || typeof json !== 'object') throw new CrError(MSG.changed, 'STUDIO_CHANGED');
    const arr = first(json, ['videos', 'items', 'creatorVideos']) || [];
    if (!Array.isArray(arr)) throw new CrError(MSG.changed, 'STUDIO_CHANGED');
    const videos = [];
    for (const v of arr) {
      const id = first(v, ['videoId', 'externalVideoId', 'id', 'video.videoId']);
      if (!id || typeof id !== 'string') continue;
      const title = text(first(v, ['title', 'metadata.title', 'video.title', 'titleText'])) || id;
      const signal = leaves(v).some(([k, val]) => !/title|description|thumbnail|url/i.test(k) && NOTICE_RE.test(val));
      videos.push({ videoId: id, title, signal });
    }
    return { videos, nextPageToken: first(json, ['nextPageToken', 'continuation', 'nextPageInfo.pageToken']) || '' };
  }
  function classify(claim) {
    const all = leaves(claim).filter(([k]) => /status|policy|action|state|type|restriction|label|reason/i.test(k) && !/asset|title|artist|match|owner.*name/i.test(k));
    const s = all.map(([, v]) => v).join(' ').toUpperCase();
    const statusOnly = all.filter(([k]) => /status|state/i.test(k)).map(([, v]) => v).join(' ').toUpperCase();
    if (/RELEASE|INACTIVE|RESOLVED|REMOVED|WITHDRAWN|EXPIRED/.test(statusOnly)) return { status: 'released', statusText: statusOnly.trim() };
    if (/BLOCK/.test(s)) {
      const some = /SOME|COUNTR|TERRITOR|REGION|PARTIAL/.test(s) || !!first(claim, ['blockedTerritories', 'policy.blockedTerritories', 'territories']);
      return { status: some ? 'blocked_some' : 'blocked', statusText: s.trim() };
    }
    if (/MONETI|REVENUE|ADS?_|_ADS|SHARE/.test(s)) return { status: 'monetized', statusText: s.trim() };
    if (/DISPUT|APPEAL|PENDING_REVIEW/.test(statusOnly)) return { status: 'disputed', statusText: s.trim() };
    if (/TRACK/.test(s)) return { status: 'tracked', statusText: s.trim() };
    return { status: 'claimed', statusText: s.trim() };
  }
  function ownerName(o) { return text(first(o, ['displayName', 'name', 'title', 'contentOwnerName', 'ownerName', 'details.displayName'])); }
  function ownerIdOf(o) { return first(o, ['externalContentOwnerId', 'contentOwnerId', 'externalOwnerId', 'ownerId', 'id', 'channelId']); }
  function parseReceivedClaims(json, video, channel) {
    if (!json || typeof json !== 'object') throw new CrError(MSG.changed, 'STUDIO_CHANGED');
    const list = first(json, ['receivedClaims', 'claims', 'contentIdClaims', 'copyrightClaims']);
    if (list == null) return null;
    if (!Array.isArray(list)) throw new CrError(MSG.changed, 'STUDIO_CHANGED');
    const owners = first(json, ['contentOwners', 'owners', 'claimants']) || [];
    const byId = new Map(); (Array.isArray(owners) ? owners : []).forEach((o) => { const id = ownerIdOf(o); if (id) byId.set(String(id), o); });
    return list.map((c, i) => {
      let company = text(first(c, ['contentOwnerName', 'claimantName', 'ownerName', 'claimant.displayName', 'claimant.name', 'contentOwner.displayName', 'contentOwner.name', 'owner.displayName']));
      if (!company) {
        const oid = first(c, ['contentOwnerExternalId', 'externalContentOwnerId', 'contentOwnerId', 'ownerId', 'claimantId', 'contentOwner.id', 'contentOwner.externalContentOwnerId']);
        const o = (oid != null && byId.get(String(oid))) || (Array.isArray(owners) && owners.length === list.length ? owners[i] : null) || (Array.isArray(owners) && owners.length === 1 ? owners[0] : null);
        if (o) company = ownerName(o);
      }
      const song = text(first(c, ['asset.srMetadata.title', 'asset.metadata.title', 'asset.compositionMetadata.title', 'asset.musicVideoMetadata.title', 'asset.webMetadata.title', 'asset.title', 'assetTitle', 'matchedAsset.title', 'metadata.title', 'title']));
      const artists = text(first(c, ['asset.srMetadata.artists', 'asset.metadata.artists', 'asset.compositionMetadata.writers', 'asset.artists', 'artists']));
      const claimId = text(first(c, ['claimId.claimId', 'claimId', 'id', 'claim.id']));
      const cls = classify(c);
      return {
        source: 'studio', channelId: channel.id, channelName: channel.name, videoId: video.videoId, videoTitle: video.title,
        company: company || 'Unknown company', song, artists, claimId, status: cls.status, statusText: cls.statusText.slice(0, 200),
      };
    });
  }
  function parseDomRows(rows, channel) {
    return (rows || []).filter((r) => r && r.videoId && NOTICE_RE.test(r.restriction || '')).map((r) => ({
      source: 'dom', channelId: channel.id, channelName: channel.name, videoId: r.videoId, videoTitle: r.title || r.videoId,
      company: UNKNOWN_STUDIO, song: '', artists: '', claimId: '', status: /block/i.test(r.restriction) ? 'blocked' : 'claimed', statusText: r.restriction,
    }));
  }

  // ---------- orchestration (call injected) ----------
  async function fetchChannelClaims(call, cfg, channel, onStep, opts = {}) {
    const videos = []; let token = ''; let mask = MASK_FULL;
    for (let page = 0; page < 40; page++) {
      let r = await call('creator/list_creator_videos', listVideosBody(cfg, channel.id, token, mask));
      if ((!r || r.status >= 400 || r.status === 0) && page === 0 && mask === MASK_FULL) { mask = MASK_MIN; r = await call('creator/list_creator_videos', listVideosBody(cfg, channel.id, token, mask)); }
      if (!r || r.status === 401 || r.status === 403) throw new CrError(MSG.login, 'STUDIO_LOGIN');
      if (r.status >= 400 || r.status === 0 || !r.json) throw new CrError(MSG.changed, 'STUDIO_CHANGED');
      const p = parseListVideos(r.json);
      for (const v of p.videos) if (!videos.some((x) => x.videoId === v.videoId)) videos.push(v);
      onStep && onStep({ phase: 'videos', found: videos.length });
      if (!p.nextPageToken || p.nextPageToken === token) break;
      token = p.nextPageToken;
    }
    let list = videos;
    const flagged = videos.filter((v) => v.signal);
    if (flagged.length) list = flagged;
    else if (videos.length > 3 && opts.pick) { try { const picked = await opts.pick(videos); if (Array.isArray(picked)) list = picked; } catch (_) {} }
    onStep && onStep({ phase: 'filtered', total: list.length, all: videos.length });
    return fetchClaimsFor(call, cfg, channel, list, onStep);
  }
  async function fetchClaimsFor(call, cfg, channel, videos, onStep) {
    const claims = []; let failed = 0;
    for (let i = 0; i < videos.length; i++) {
      const v = videos[i];
      onStep && onStep({ phase: 'claims', index: i + 1, total: videos.length, title: v.title });
      let r = null;
      try { r = await call('creator/list_creator_received_claims', claimsBody(cfg, channel.id, v.videoId)); } catch (_) { r = null; }
      let parsed = null;
      if (r && r.status < 400 && r.status !== 0 && r.json) { try { parsed = parseReceivedClaims(r.json, v, channel); } catch (_) { parsed = null; } }
      else failed++;
      if (parsed === null) parsed = [{ source: 'studio', channelId: channel.id, channelName: channel.name, videoId: v.videoId, videoTitle: v.title, company: UNKNOWN_STUDIO, song: '', artists: '', claimId: '', status: 'claimed', statusText: '' }];
      claims.push(...parsed);
    }
    if (videos.length && failed === videos.length) throw new CrError(MSG.changed, 'STUDIO_CHANGED');
    return { videos, claims };
  }

  // ---------- store ----------
  function claimKey(c) {
    const ch = c.channelId || 'name:' + (c.channelName || '');
    const vid = c.videoId || (c.videoTitle || '').toLowerCase();
    const id = c.claimId || ((c.company || '') + '|' + (c.song || '')).toLowerCase();
    return `${ch}|${vid}|${id}`;
  }
  function randHex(n) {
    const b = new Uint8Array(n);
    if (typeof crypto !== 'undefined' && crypto.getRandomValues) crypto.getRandomValues(b); else for (let i = 0; i < n; i++) b[i] = Math.floor(Math.random() * 256);
    return [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
  }

  // io: { load() -> object|null, save(obj) }  (web: localStorage 'dpw.copyright')
  const STX = () => (typeof window !== 'undefined' && window.STText) || (typeof require === 'function' ? require('./sttext') : null);
  class CopyrightStore {
    constructor(io) {
      this.io = io || { load: () => null, save: () => {} };
      this.data = { claims: [], channels: {}, studioKeys: ['main'], dismissed: [], emails: {} };
      try { const raw = this.io.load(); if (raw) this.data = { claims: raw.claims || [], channels: raw.channels || {}, studioKeys: raw.studioKeys && raw.studioKeys.length ? raw.studioKeys : ['main'], dismissed: raw.dismissed || [], emails: raw.emails || {} }; } catch (_) {}
      this.migrateUnknownLabel();
    }
    migrateUnknownLabel() {
      const oldLc = LEGACY_UNKNOWN_STUDIO.toLowerCase(); const newLc = UNKNOWN_STUDIO.toLowerCase(); let changed = false;
      for (const c of this.data.claims) if (c.company === LEGACY_UNKNOWN_STUDIO) { c.company = UNKNOWN_STUDIO; c.key = claimKey(c); changed = true; }
      this.data.dismissed = this.data.dismissed.map((k) => { if (typeof k === 'string' && k.includes('|' + oldLc + '|')) { changed = true; return k.replace('|' + oldLc + '|', '|' + newLc + '|'); } return k; });
      if (this.data.emails[LEGACY_UNKNOWN_STUDIO] !== undefined) { this.data.emails[UNKNOWN_STUDIO] = this.data.emails[LEGACY_UNKNOWN_STUDIO]; delete this.data.emails[LEGACY_UNKNOWN_STUDIO]; changed = true; }
      if (changed) { try { this.save(); } catch (_) {} }
    }
    save() { this.io.save(this.data); }
    view() { return { claims: this.data.claims, channels: this.data.channels, emails: this.data.emails }; }

    applyRefresh(channel, claims, now = new Date().toISOString()) {
      const old = this.data.claims;
      const mine = new Map(old.filter((c) => c.source !== 'manual' && c.channelId === channel.id).map((c) => [c.key, c]));
      const seen = new Set(); const dis = new Set(this.data.dismissed);
      for (const n of claims) {
        const key = claimKey(n); if (seen.has(key)) continue; seen.add(key);
        const ex = mine.get(key);
        const releasedNow = n.status === 'released';
        if (!ex && dis.has(key)) { if (releasedNow) continue; dis.delete(key); }
        if (ex) {
          Object.assign(ex, n, { key, lastSeen: now, gone: false });
          if (releasedNow) { ex.released = true; ex.releasedAt = ex.releasedAt || now; }
          else if (!ex.manualRelease) { ex.released = false; ex.releasedAt = null; }
        } else {
          old.push({ ...n, key, firstSeen: now, lastSeen: now, released: releasedNow, releasedAt: releasedNow ? now : null, gone: false });
        }
      }
      for (const [key, c] of mine) if (!seen.has(key) && !c.released) { c.released = true; c.releasedAt = now; c.gone = true; }
      this.data.dismissed = [...dis];
      const pref = (this.data.channels[channel.id] || {}).studioKey;
      this.data.channels[channel.id] = { name: channel.name, lastUpdated: now, error: null, count: seen.size, studioKey: channel.studioKey || pref || 'main' };
      this.save();
      return this.view();
    }
    setChannelError(channel, message) {
      const c = this.data.channels[channel.id] || { name: channel.name };
      c.name = channel.name; c.error = message; c.errorAt = new Date().toISOString();
      this.data.channels[channel.id] = c; this.save();
    }
    addManual(input, now = new Date().toISOString()) {
      const T = CRT();
      const company = String(input.company || '').trim(); const video = String(input.video || '').trim();
      if (!company) throw new CrError('Enter the company name.');
      if (!video) throw new CrError('Enter the video link or title.');
      const videoId = T.videoIdFrom(video);
      const c = {
        source: 'manual', channelId: input.channelId || '', channelName: String(input.channelName || '').trim(), videoId,
        videoTitle: String(input.videoTitle || '').trim() || (videoId ? video === videoId || /^https?:/.test(video) ? 'Video ' + videoId : video : video),
        link: videoId ? T.linkFor(videoId) : (/^https?:/.test(video) ? video : ''), company, song: String(input.song || '').trim(), artists: '', claimId: 'm' + randHex(4),
        status: input.status || 'monetized', statusText: '', firstSeen: now, lastSeen: now, released: false, releasedAt: null,
      };
      c.key = claimKey(c);
      this.data.claims.push(c); this.save(); return c;
    }
    importPaste(textIn, channel) {
      const p = CRT().parsePaste(textIn);
      if (!p.ok.length) throw new CrError('No valid lines found. Format: Company | link | song');
      const added = p.ok.map((r) => this.addManual({ company: r.company, video: r.video, song: r.song, channelId: channel && channel.id, channelName: channel && channel.name }));
      return { added: added.length, badLines: p.bad };
    }
    toggleReleased(key, now = new Date().toISOString()) {
      const c = this.data.claims.find((x) => x.key === key); if (!c) throw new CrError('Claim not found.');
      c.released = !c.released; c.releasedAt = c.released ? now : null; c.manualRelease = c.released; this.save(); return c;
    }
    remove(key) { this.data.claims = this.data.claims.filter((x) => x.key !== key); this.save(); return true; }
    removeReleased(keys) {
      const want = Array.isArray(keys) && keys.length ? new Set(keys) : null;
      const del = this.data.claims.filter((c) => c.released && (!want || want.has(c.key)));
      const dis = new Set(this.data.dismissed);
      for (const c of del) if (c.source !== 'manual') dis.add(c.key);
      const gone = new Set(del.map((c) => c.key));
      this.data.claims = this.data.claims.filter((c) => !gone.has(c.key));
      this.data.dismissed = [...dis].slice(-5000); this.save(); return del.length;
    }
    // v1.6.4: emails sent from the app (Gmail). Logged on each claim of the email; claim shows "Email sent" + date.
    logEmail(keys, entry) {
      const want = new Set(keys || []); const at = (entry && entry.at) || new Date().toISOString(); let n = 0;
      const e = { at, from: String(entry.from || ''), to: String(entry.to || ''), subject: String(entry.subject || ''), id: entry.id || '' };
      for (const c of this.data.claims) if (want.has(c.key)) { c.emails = (c.emails || []).concat([e]).slice(-20); c.emailSentAt = at; n++; }
      this.save(); return n;
    }
    // v1.6.4: ST Digital (cms.stdigital.in) state per claim: c.st = { marked, cms, requested, requestedAt, status, checkedAt, error }
    stSet(key, patch) {
      const c = this.data.claims.find((x) => x.key === key); if (!c) throw new Error('Claim not found.');
      c.st = { ...(c.st || {}), ...(patch || {}) }; this.save(); return c;
    }
    stApply(docs, results, now = new Date().toISOString()) {
      const ST = STX();
      const byKey = new Map((results || []).map((r) => [r.key, r]));
      for (const c of this.data.claims) {
        const r = byKey.get(c.key);
        if (!ST.isST(c) && !r) continue;
        const st = { ...(c.st || {}) };
        const doc = (r && r.doc) || (docs ? ST.matchDoc(docs, ST.urlFor(c)) : null);
        if (r) { st.cms = r.cms || st.cms; if (r.state === 'error') st.error = r.error; else delete st.error; if (r.state === 'created') st.requestedAt = now; if (r.state === 'already') st.already = true; }
        if (doc) { st.requested = true; st.status = doc.status || ''; st.requestedAt = st.requestedAt || doc.createdAt || now; if (!st.cms && doc.cms) st.cms = doc.cms; }
        else if (docs && !r) { st.requested = false; delete st.status; }
        if (docs) st.checkedAt = now;
        c.st = st;
      }
      this.save(); return this.view();
    }
    setEmail(company, email) {
      company = String(company || '').trim(); email = String(email || '').trim();
      if (!company || company === '__all') return;
      if (email) this.data.emails[company] = email; else delete this.data.emails[company];
      this.save();
    }
  }

  return {
    NOTICE_RE, fetchClaimsFor, CrError, MSG, buildContext, listVideosBody, claimsBody, MASK_FULL, MASK_MIN, parseListVideos, parseReceivedClaims, parseDomRows, classify,
    fetchChannelClaims, claimKey, CopyrightStore, text, UNKNOWN_STUDIO,
  };
});
