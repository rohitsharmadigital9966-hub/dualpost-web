/* DualPost Studio Web (TEST) - browser implementation of window.dp (replaces Electron preload + main IPC).
   Everything runs in this tab: Google sign-in (Google Identity Services token client), YouTube Data API v3 calls,
   resumable uploads, settings / drafts / templates / history in localStorage, and thumbnails in IndexedDB.
   No server, no secrets: the Google OAuth Web client ID is public by design. */
(function () {
  'use strict';
  const CFG = window.DP_CONFIG || {};
  const VERSION = '2.0.24-beta';
  const SCOPES = ['https://www.googleapis.com/auth/youtube.upload', 'https://www.googleapis.com/auth/youtube', 'https://www.googleapis.com/auth/youtube.readonly', 'https://www.googleapis.com/auth/yt-analytics.readonly', 'https://www.googleapis.com/auth/yt-analytics-monetary.readonly', 'openid', 'email', 'profile'];
  const API = 'https://www.googleapis.com/youtube/v3';
  const UPLOAD_URL = 'https://www.googleapis.com/upload/youtube/v3/videos';
  const THUMB_URL = 'https://www.googleapis.com/upload/youtube/v3/thumbnails/set';
  const CHUNK = 8 * 1024 * 1024; // multiple of 256 KB
  const MAX_PARALLEL = 2;
  const BLANK = 'data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==';

  const CATEGORIES = [
    ['22', 'People & Blogs'], ['24', 'Entertainment'], ['26', 'Howto & Style'], ['27', 'Education'], ['10', 'Music'],
    ['20', 'Gaming'], ['23', 'Comedy'], ['17', 'Sports'], ['19', 'Travel & Events'], ['28', 'Science & Technology'],
    ['1', 'Film & Animation'], ['2', 'Autos & Vehicles'], ['15', 'Pets & Animals'], ['25', 'News & Politics'], ['29', 'Nonprofits & Activism'],
  ];
  const DEFAULT_SETTINGS = {
    defaultPrivacy: 'public', retryCount: 3, watchFolder: '', watchEnabled: false, watchAutoPublish: false, defaultTemplateId: '',
    startWithWindows: false, language: 'en', shortMaxSeconds: 60, ytDailyLimit: 100,
    channelGroups: [], favChannels: { yt: [], fb: [] }, drafts: [],
    // 1.7.0-web: "Studio setup" after every upload (Helper extension): save Rights management, Monetization On, Ad suitability "None of the above"
    studioSetup: { enabled: true, rights: true, monetize: true, suitability: true, artists: [], label: '', genres: [] },
    ai: { baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o-mini', apiKey: '' },
    dev: { googleClientId: '', googleClientSecret: '', fbAppId: '', fbAppSecret: '', fbGraphVersion: '' },
  };
  const DEFAULT_TEMPLATES = [
    { id: 'tpl-vlog', name: 'Daily Vlog', footer: '\n\nSubscribe and hit the bell icon 🔔', hashtags: '#vlog #dailyvlog', privacy: 'public', playlistId: '', fbType: 'video' },
    { id: 'tpl-shorts', name: 'Shorts / Reels', footer: '', hashtags: '#shorts #reels #trending', privacy: 'public', playlistId: '', fbType: 'reel' },
    { id: 'tpl-tutorial', name: 'Tutorial', footer: '\n\nFollow the channel for more tutorials.', hashtags: '#tutorial #howto', privacy: 'public', playlistId: '', fbType: 'video' },
  ];

  // ---------- small helpers ----------
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  const clone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
  const nowIso = () => new Date().toISOString();
  function AppError(message, code, action, extra) { const e = new Error(message); e.code = code || 'ERROR'; e.action = action || null; if (extra) Object.assign(e, extra); return e; }
  const DESKTOP_ONLY = (what) => AppError(`${what} is available in the DualPost Studio desktop app only.`, 'DESKTOP_ONLY');
  function deepMerge(base, extra) {
    const out = Array.isArray(base) ? [...base] : { ...base };
    for (const [k, v] of Object.entries(extra || {})) {
      if (v && typeof v === 'object' && !Array.isArray(v) && base && typeof base[k] === 'object' && base[k] && !Array.isArray(base[k])) out[k] = deepMerge(base[k], v);
      else out[k] = v;
    }
    return out;
  }
  const sleep = (ms, signal) => new Promise((res, rej) => { const t = setTimeout(res, ms); if (signal) signal.addEventListener('abort', () => { clearTimeout(t); rej(AppError('Upload paused.', 'CANCELED')); }, { once: true }); });
  function fmtDuration(s) { s = Math.round(s || 0); const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60; const mm = String(m).padStart(2, '0'), ss = String(sec).padStart(2, '0'); return h ? `${h}:${mm}:${ss}` : `${mm}:${ss}`; }
  const nameOf = (p) => String(p || '').split(/[\\/]/).pop();

  // ---------- events ----------
  const listeners = {};
  function emit(ev, payload) { (listeners[ev] || []).slice().forEach((cb) => { try { cb(clone(payload)); } catch (e) { console.warn(e); } }); }
  const toast = (text, type) => emit('toast', { text, type: type || '' });

  // ---------- localStorage store ----------
  const IS_BETA = /\/beta\//.test(location.pathname);
  const LS = IS_BETA ? 'dpwb.' : 'dpw.';
  const ls = {
    get(k, d) { try { const v = localStorage.getItem(LS + k); return v == null ? d : JSON.parse(v); } catch (_) { return d; } },
    set(k, v) { try { localStorage.setItem(LS + k, JSON.stringify(v)); } catch (e) { toast('Browser storage is full. Delete some drafts or history.', 'error'); } },
  };
  const store = {
    settings: deepMerge(DEFAULT_SETTINGS, ls.get('settings', {})),
    templates: ls.get('templates', null) || clone(DEFAULT_TEMPLATES),
    jobs: ls.get('jobs', []),
    accounts: ls.get('accounts', []), // [{id,title,avatar,email,token,expiresAt,connectedAt}]
    quotaLog: ls.get('quotaLog', {}), // { 'YYYY-MM-DD (PT)': count }
  };
  let jobsTimer = null;
  const saveJobs = (soon) => { if (soon) { if (!jobsTimer) jobsTimer = setTimeout(() => { jobsTimer = null; ls.set('jobs', store.jobs); }, 1200); } else ls.set('jobs', store.jobs); };
  const saveAccounts = () => ls.set('accounts', store.accounts);

  // ---------- in-memory files + IndexedDB for small images ----------
  const files = new Map(); // pseudo path -> Blob/File
  const urls = new Map();
  function register(blob, name, kind) { const p = `web/${kind}-${uid()}/${String(name || 'file').replace(/[\\/]/g, '_')}`; files.set(p, blob); return p; }
  function urlFor(p) { if (!p) return ''; if (urls.has(p)) return urls.get(p); const b = files.get(p); if (!b) return ''; const u = URL.createObjectURL(b); urls.set(p, u); return u; }
  let dbP = null;
  function db() {
    if (dbP) return dbP;
    dbP = new Promise((res) => {
      try { const r = indexedDB.open(IS_BETA ? 'dualpost-web-beta' : 'dualpost-web', 1); r.onupgradeneeded = () => r.result.createObjectStore('images'); r.onsuccess = () => res(r.result); r.onerror = () => res(null); } catch (_) { res(null); }
    });
    return dbP;
  }
  async function idbPut(key, blob) { const d = await db(); if (!d) return; try { d.transaction('images', 'readwrite').objectStore('images').put(blob, key); } catch (_) {} }
  async function loadImages() {
    const d = await db(); if (!d) return;
    await new Promise((res) => {
      try {
        const req = d.transaction('images', 'readonly').objectStore('images').openCursor();
        req.onsuccess = () => { const c = req.result; if (!c) return res(); files.set(c.key, c.value); c.continue(); };
        req.onerror = () => res();
      } catch (_) { res(); }
    });
  }
  function registerImage(blob, name) { const p = register(blob, name, 'img'); idbPut(p, blob); return p; }

  function pickFiles(accept, multiple) {
    return new Promise((resolve) => {
      const i = document.createElement('input');
      i.type = 'file'; i.accept = accept; i.multiple = !!multiple; i.className = 'dpw-file-input'; i.style.display = 'none';
      document.body.appendChild(i);
      let done = false; const fin = (v) => { if (done) return; done = true; i.remove(); resolve(v); };
      i.addEventListener('change', () => fin([...(i.files || [])]));
      i.addEventListener('cancel', () => fin([]));
      i.click();
    });
  }
  const VIDEO_ACCEPT = 'video/*,.mp4,.mov,.mkv,.avi,.webm,.m4v,.wmv,.flv,.3gp';

  function waitEvent(el, ev, ms) {
    return new Promise((res, rej) => {
      const t = setTimeout(() => { cleanup(); rej(new Error('timeout')); }, ms);
      const ok = () => { cleanup(); res(); }; const bad = () => { cleanup(); rej(new Error('decode error')); };
      function cleanup() { clearTimeout(t); el.removeEventListener(ev, ok); el.removeEventListener('error', bad); }
      el.addEventListener(ev, ok); el.addEventListener('error', bad);
    });
  }
  async function probe(path) {
    const f = files.get(path);
    if (!f) throw AppError('This video is not attached in this browser tab (the page was reloaded). Please add the video again.', 'NO_FILE');
    const meta = { path, name: nameOf(path), size: f.size, duration: 0, width: 0, height: 0, vertical: false, isShort: false, codec: '', hasAudio: true, fps: 0 };
    const frames = [];
    const url = URL.createObjectURL(f);
    const v = document.createElement('video'); v.muted = true; v.preload = 'auto'; v.playsInline = true; v.crossOrigin = 'anonymous';
    try {
      v.src = url;
      await waitEvent(v, 'loadedmetadata', 12000);
      meta.duration = isFinite(v.duration) ? v.duration : 0; meta.width = v.videoWidth; meta.height = v.videoHeight;
      if (v.videoWidth) {
        const d = meta.duration > 0 ? meta.duration : 1;
        const pts = [0.1, 0.5, 0.85].map((p) => Math.max(0, Math.min(d - 0.05, d * p)));
        for (let k = 0; k < pts.length; k++) {
          try {
            v.currentTime = pts[k]; await waitEvent(v, 'seeked', 6000);
            const w = Math.min(1280, v.videoWidth), h = Math.round(v.videoHeight * (w / v.videoWidth));
            const c = document.createElement('canvas'); c.width = w; c.height = h;
            c.getContext('2d').drawImage(v, 0, 0, w, h);
            const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.85));
            if (!blob) continue;
            const p = registerImage(blob, `frame-${k + 1}.jpg`);
            frames.push({ path: p, time: pts[k], dataUrl: urlFor(p) });
          } catch (_) { /* skip this frame */ }
        }
      }
    } catch (_) {
      meta.unreadable = true; // browser cannot decode this codec: upload still works, just no preview frames
    } finally { try { v.removeAttribute('src'); v.load(); } catch (_) {} URL.revokeObjectURL(url); }
    meta.vertical = meta.height > meta.width;
    meta.isShort = meta.vertical && meta.duration > 0 && meta.duration <= (Number(store.settings.shortMaxSeconds) || 60);
    meta.durationText = fmtDuration(meta.duration);
    return { meta, frames };
  }

  // ---------- Google sign-in (GIS token client) ----------
  const clientId = () => String((store.settings.dev && store.settings.dev.googleClientId) || '').trim() || (CFG.googleClientId && CFG.googleClientId !== 'PLACEHOLDER' ? CFG.googleClientId : '');
  let gisP = null;
  function loadGis() {
    if (window.google && google.accounts && google.accounts.oauth2) return Promise.resolve();
    if (gisP) return gisP;
    gisP = new Promise((res, rej) => {
      let s = document.querySelector('script[src*="accounts.google.com/gsi/client"]');
      if (!s) { s = document.createElement('script'); s.src = 'https://accounts.google.com/gsi/client'; s.async = true; document.head.appendChild(s); }
      const t0 = Date.now();
      (function poll() {
        if (window.google && google.accounts && google.accounts.oauth2) return res();
        if (Date.now() - t0 > 15000) { gisP = null; return rej(AppError('Could not load Google sign-in. Check your internet connection (or an ad blocker) and try again.', 'NETWORK')); }
        setTimeout(poll, 100);
      })();
    });
    return gisP;
  }
  function requestToken({ prompt, hint, scopes, need }) {
    return new Promise((resolve, reject) => {
      const cid = clientId();
      if (!cid) return reject(AppError('Google Client ID is not set. Paste it in Settings > Developer setup.', 'NO_CONFIG', 'setup'));
      let tc;
      try {
        tc = google.accounts.oauth2.initTokenClient({
          client_id: cid, scope: (scopes || SCOPES).join(' '), include_granted_scopes: !scopes, hint: hint || undefined,
          callback: (r) => {
            if (!r || r.error) return reject(AppError(r && r.error === 'access_denied' ? 'Permission was denied. Click Connect again and choose Allow.' : 'Google sign-in failed: ' + ((r && (r.error_description || r.error)) || 'unknown'), 'AUTH_FAILED'));
            const ok = google.accounts.oauth2.hasGrantedAllScopes ? google.accounts.oauth2.hasGrantedAllScopes(r, ...(need || [SCOPES[0], SCOPES[1]])) : true;
            if (!ok) return reject(AppError(scopes ? 'Please allow "Send email on your behalf" and try again.' : 'Please allow all the YouTube permissions (tick every box) and try again.', 'SCOPES'));
            resolve(r);
          },
          error_callback: (e) => {
            const t = e && e.type;
            if (t === 'popup_failed_to_open') reject(AppError('The Google sign-in popup was blocked. Allow popups for this site, or click Reconnect.', 'POPUP_BLOCKED', 'reconnect'));
            else if (t === 'popup_closed') reject(AppError('The Google sign-in window was closed.', 'CANCELED'));
            else reject(AppError('Google sign-in failed: ' + (t || (e && e.message) || 'unknown'), 'AUTH_FAILED'));
          },
        });
      } catch (e) { return reject(AppError('Google sign-in could not start: ' + e.message, 'AUTH_FAILED')); }
      tc.requestAccessToken({ prompt: prompt == null ? '' : prompt, hint: hint || undefined });
    });
  }
  // ---------- Permanent login (1.9.5): auth code + refresh token via the user's own token server (Google Apps Script) ----------
  // 1.9.7: if the login server can't be reached from this browser, fall back to the normal Google login for this session
  let tsDown = false; try { sessionStorage.removeItem('dp.tsDown'); } catch (_) {} // 2.0.3: retry the login server (now also through the Helper) on every load
  const tokenServer = () => tsDown ? '' : String((store.settings.dev && store.settings.dev.tokenServer) || CFG.tokenServer || '').trim();
  function requestCode({ hint, pick }) {
    return new Promise((resolve, reject) => {
      const cid = clientId();
      if (!cid) return reject(AppError('Google Client ID is not set. Paste it in Settings > Developer setup.', 'NO_CONFIG', 'setup'));
      let cc;
      try {
        cc = google.accounts.oauth2.initCodeClient({
          client_id: cid, scope: SCOPES.join(' '), ux_mode: 'popup', select_account: !!pick, login_hint: hint || undefined,
          callback: (r) => {
            if (!r || r.error || !r.code) return reject(AppError(r && r.error === 'access_denied' ? 'Permission was denied. Click Connect again and choose Allow.' : 'Google sign-in failed: ' + ((r && (r.error_description || r.error)) || 'no code'), 'AUTH_FAILED'));
            const ok = google.accounts.oauth2.hasGrantedAllScopes ? google.accounts.oauth2.hasGrantedAllScopes({ scope: r.scope || '' }, SCOPES[0], SCOPES[1]) : true;
            if (!ok) return reject(AppError('Please allow all the YouTube permissions (tick every box) and try again.', 'SCOPES'));
            resolve(r.code);
          },
          error_callback: (e) => {
            const t = e && e.type;
            if (t === 'popup_failed_to_open') reject(AppError('The Google sign-in popup was blocked. Allow popups for this site and try again.', 'POPUP_BLOCKED', 'reconnect'));
            else if (t === 'popup_closed') reject(AppError('The Google sign-in window was closed.', 'CANCELED'));
            else reject(AppError('Google sign-in failed: ' + (t || (e && e.message) || 'unknown'), 'AUTH_FAILED'));
          },
        });
      } catch (e) { return reject(AppError('Google sign-in could not start: ' + e.message, 'AUTH_FAILED')); }
      cc.requestCode();
    });
  }
  async function tsCall(body) {
    const url = tokenServer();
    let r, j = null;
    // text/plain body = simple request (no CORS preflight); Apps Script answers via a redirect that allows any origin.
    // 1.9.6c: try the saved URL, then the built-in one; no cookies (a signed-in Google session must not change the answer)
    const urls = [...new Set([url, String(CFG.tokenServer || '').trim()].filter(Boolean))]; let lastErr = null;
    for (const u of urls) {
      try { r = await fetch(u, { method: 'POST', body: JSON.stringify(body), redirect: 'follow', credentials: 'omit', cache: 'no-store' }); lastErr = null; break; }
      catch (e) { lastErr = e; }
    }
    // 2.0.3: page request blocked -> send it through the Helper extension (its requests are not blocked)
    let viaExt = null; let extWhy = EXT_ID ? '' : 'Helper not set up';
    if (lastErr && EXT_ID) {
      for (const u of urls) { try { viaExt = await extSend({ op: 'ts', url: u, body: JSON.stringify(body) }, 30000); if (viaExt) { lastErr = null; break; } } catch (e) { extWhy = String((e && e.message) || e).slice(0, 140); } }
    }
    if (viaExt) { try { j = JSON.parse(viaExt.text); } catch (_) {} r = { status: viaExt.status, json: async () => j }; }
    if (lastErr) { tsDown = true; try { sessionStorage.setItem('dp.tsDown', '1'); } catch (_) {} throw AppError('Permanent login server is blocked in this browser, so DualPost switched to normal Google login. Click Connect / Reconnect once more.' + ' [page: ' + String((lastErr && lastErr.message) || 'network') + '; Helper relay: ' + (/unknown op/i.test(extWhy) ? 'Helper is old, install Helper 1.8.3 and reload it' : (extWhy || 'failed')) + ']', 'TS_DOWN', 'reconnect'); }
    if (lastErr) throw AppError('Could not reach the login server (' + (lastErr && lastErr.message || 'network') + '). URL used: ' + urls.join(' , ') + '. If an ad-blocker or privacy extension is on, allow script.google.com and script.googleusercontent.com.', 'NETWORK', 'retry', { retryable: true });
    try { j = await r.json(); } catch (_) {}
    if (!j) throw AppError('The login server gave an invalid answer (HTTP ' + r.status + '). Check the Token server URL and that the script is deployed for "Anyone".', 'TS_BAD');
    if (j.error) {
      const dead = j.error === 'invalid_grant';
      throw AppError(dead ? 'Google login for this channel was revoked or expired. Click Reconnect once.' : 'Login server: ' + (j.error_description || j.error), dead ? 'AUTH' : 'TS_ERR', 'reconnect');
    }
    return j;
  }
  async function connectWithCode(pick, hint) {
    const code = await requestCode({ pick, hint });
    const j = await tsCall({ code });
    return { access_token: j.access_token, expires_in: j.expires_in, refresh_token: j.refresh_token || '' };
  }
  async function refreshSilent(a) {
    const j = await tsCall({ refresh_token: a.rt });
    const acc = store.accounts.find((x) => x.id === a.id) || a;
    acc.token = j.access_token; acc.expiresAt = Date.now() + (Number(j.expires_in) || 3600) * 1000;
    if (j.refresh_token) acc.rt = j.refresh_token;
    saveAccounts(); clearReconnect(a.id);
    return acc.token;
  }

  async function fetchMyChannel(token) {
    const r = await fetch(`${API}/channels?part=snippet&mine=true`, { headers: { Authorization: 'Bearer ' + token } });
    if (!r.ok) throw await apiError(r);
    const j = await r.json(); const c = j.items && j.items[0];
    if (!c) throw AppError('No YouTube channel found on this Google account. Create a channel on youtube.com first.', 'NO_CHANNEL');
    const th = c.snippet.thumbnails || {};
    return { id: c.id, title: c.snippet.title, avatar: (th.default || th.medium || {}).url || '' };
  }
  async function connectYouTube() {
    await loadGis();
    const r = tokenServer() ? await connectWithCode(true) : await requestToken({ prompt: 'select_account' });
    const token = r.access_token; const expiresAt = Date.now() + (Number(r.expires_in) || 3600) * 1000;
    const ch = await fetchMyChannel(token);
    let email = '';
    try { const u = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', { headers: { Authorization: 'Bearer ' + token } }); if (u.ok) email = (await u.json()).email || ''; } catch (_) {}
    const existed = store.accounts.some((a) => a.id === ch.id);
    const prev = store.accounts.find((a) => a.id === ch.id) || {};
    store.accounts = store.accounts.filter((a) => a.id !== ch.id);
    const rt = r.refresh_token || (prev.id === ch.id ? prev.rt : '') || '';
    store.accounts.push({ ...ch, email, token, expiresAt, rt, connectedAt: prev.connectedAt || nowIso() });
    if (tokenServer() && !rt) toast(`${ch.title}: Google did not give a permanent login. Open myaccount.google.com/permissions, remove DualPost access, then Connect again.`, 'error');
    saveAccounts(); clearReconnect(ch.id);
    emit('accounts:changed', accountsList());
    try { if (window.DPSlots && window.DPSlots.autoCreate) window.DPSlots.autoCreate({ id: ch.id, title: ch.title, email }); } catch (_) {}
    return { ...ch, existed };
  }
  function accountsList() {
    return { youtube: store.accounts.map((a) => ({ id: a.id, title: a.title, avatar: a.avatar, connectedAt: a.connectedAt, email: a.email || "" })), facebook: { user: null, pages: [] } };
  }
  function findAcc(chId) {
    const a = store.accounts.find((x) => x.id === chId) || (!chId && store.accounts[0]);
    if (!a && chId && store.accounts.length) throw AppError('The YouTube channel this video belongs to is no longer connected. Connect it in Accounts (or use "Remove from app only").', 'NOT_CONNECTED', 'reconnect');
    if (!a) throw AppError('No YouTube account connected. Go to Accounts and click Connect YouTube.', 'NOT_CONNECTED', 'reconnect');
    return a;
  }
  const refreshing = new Map();
  async function getToken(chId) {
    const a = findAcc(chId);
    if (a.token && a.expiresAt - Date.now() > 90 * 1000) return a.token;
    if (refreshing.has(a.id)) return refreshing.get(a.id);
    const p = (async () => {
      if (a.rt && tokenServer()) {
        try { return await refreshSilent(a); }
        catch (e) { if (e.code === 'TS_DOWN') return await askReconnect(a, e); if (e.code === 'NETWORK') throw e; if (e.code === 'AUTH') { const acc = store.accounts.find((x) => x.id === a.id); if (acc) { acc.rt = ''; saveAccounts(); } } return await askReconnect(a, e); }
      }
      await loadGis();
      if (tokenServer()) return await askReconnect(a, AppError('Permanent login not set for this channel yet.', 'AUTH'));
      try { return await refreshWith(a, ''); }
      catch (e) { if (e.code === 'NO_CONFIG') throw e; return await askReconnect(a, e); }
    })().finally(() => refreshing.delete(a.id));
    refreshing.set(a.id, p);
    return p;
  }
  async function refreshWith(a, prompt) {
    const r = tokenServer() ? await connectWithCode(prompt === 'select_account', a.email) : await requestToken({ prompt, hint: a.email });
    const token = r.access_token;
    const ch = await fetchMyChannel(token);
    if (ch.id !== a.id) throw AppError(`You signed in to "${ch.title}", but this needs "${a.title}". Click Reconnect and choose ${a.title}.`, 'WRONG_CHANNEL', 'reconnect');
    const acc = store.accounts.find((x) => x.id === a.id);
    if (acc) { if (r.refresh_token) acc.rt = r.refresh_token; acc.token = token; acc.expiresAt = Date.now() + (Number(r.expires_in) || 3600) * 1000; acc.title = ch.title; acc.avatar = ch.avatar || acc.avatar; saveAccounts(); }
    clearReconnect(a.id);
    return token;
  }
  function expireToken(chId) { const a = store.accounts.find((x) => x.id === chId); if (a) { a.expiresAt = 0; saveAccounts(); } }

  // Reconnect bar: a click (user gesture) is needed to open the Google popup when the silent refresh was blocked.
  const waiters = new Map(); // chId -> {resolve,reject,timer,el,needPick}
  function reconnectBar() {
    let bar = document.getElementById('dpw-reconnect');
    if (!bar) { bar = document.createElement('div'); bar.id = 'dpw-reconnect'; bar.className = 'dpw-reconnect'; document.body.appendChild(bar); }
    return bar;
  }
  function askReconnect(a, cause) {
    return new Promise((resolve, reject) => {
      const old = waiters.get(a.id); if (old) { old.reject(cause); clearReconnect(a.id); }
      const bar = reconnectBar();
      const el = document.createElement('div'); el.className = 'dpw-rc-item';
      el.innerHTML = '<span></span><button type="button" class="x-btn x-btn--sm x-btn--grad">Reconnect</button><button type="button" class="x-btn x-btn--sm" aria-label="Dismiss">✕</button>';
      el.querySelector('span').textContent = `Google sign-in needed for "${a.title}" to continue.`;
      const w = { resolve, reject, el, needPick: cause && cause.code === 'WRONG_CHANNEL' };
      w.timer = setTimeout(() => { clearReconnect(a.id); reject(AppError(`Your YouTube login for "${a.title}" has expired. Go to Accounts and click Reconnect, then Retry.`, 'AUTH', 'reconnect')); }, 10 * 60 * 1000);
      el.querySelector('.x-btn--grad').onclick = async () => {
        try { const t = await refreshWith(a, w.needPick ? 'select_account' : ''); resolve(t); }
        catch (e) { if (e.code === 'WRONG_CHANNEL') { w.needPick = true; toast(e.message, 'error'); } else if (e.code !== 'CANCELED') toast(e.message, 'error'); }
      };
      el.querySelectorAll('.x-btn')[1].onclick = () => { clearReconnect(a.id); reject(AppError(`Your YouTube login for "${a.title}" has expired. Go to Accounts and click Reconnect, then Retry.`, 'AUTH', 'reconnect')); };
      bar.appendChild(el); waiters.set(a.id, w);
      toast(`Click "Reconnect" for ${a.title} to continue (the Google popup needs a click).`, 'error');
    });
  }
  function clearReconnect(chId) { const w = waiters.get(chId); if (!w) return; clearTimeout(w.timer); w.el.remove(); waiters.delete(chId); }

  // ---------- YouTube API ----------
  async function apiError(r, platform) { const e = await apiError0(r, platform); if (r.__reason) e.reason = r.__reason; return e; }
  async function apiError0(r, platform) {
    let data = null; try { data = await r.json(); } catch (_) {}
    const g = data && data.error; const reason = g && g.errors && g.errors[0] && g.errors[0].reason; r.__reason = reason || '';
    if (reason === 'accountDelegationForbidden') return AppError('This Google login is not allowed to change this channel\'s banner (accountDelegationForbidden). Reconnect with the channel owner / manager account.', 'DELEGATION', 'reconnect', { status: r.status });
    const raw = (g && g.message) || (data && data.error_description) || `HTTP ${r.status}`;
    if (r.status === 401) return AppError('Your YouTube login has expired. Go to Accounts and click Reconnect.', 'AUTH', 'reconnect', { status: 401 });
    if (reason === 'quotaExceeded' || reason === 'uploadLimitExceeded') return AppError('YouTube daily upload limit/quota reached. Please try again tomorrow.', 'QUOTA', null, { status: r.status });
    if (reason === 'forbidden' && /thumbnail/i.test(raw)) return AppError('Custom thumbnails require a verified YouTube channel (youtube.com/verify).', 'THUMB');
    if (r.status === 403) return AppError(`YouTube denied permission: ${raw}`, 'FORBIDDEN', null, { status: 403 });
    return AppError(`YouTube: ${raw}`.slice(0, 400), 'HTTP_' + r.status, (r.status === 429 || r.status >= 500) ? 'retry' : null, { status: r.status, retryable: r.status === 429 || r.status >= 500 });
  }
  async function yfetch(chId, method, url, body, headers) {
    for (let attempt = 0; attempt < 2; attempt++) {
      const token = await getToken(chId);
      const h = { Authorization: 'Bearer ' + token, ...(headers || {}) };
      let b = body;
      if (body && !(body instanceof Blob)) { b = JSON.stringify(body); h['Content-Type'] = 'application/json; charset=UTF-8'; }
      let r;
      try { r = await fetch(url, { method, headers: h, body: b }); }
      catch (e) { throw AppError('Internet connection problem. Check your connection and click Retry.', 'NETWORK', 'retry', { retryable: true }); }
      if (r.status === 401 && attempt === 0) { expireToken(chId); continue; }
      if (!r.ok) throw await apiError(r);
      if (r.status === 204) return null;
      const txt = await r.text(); return txt ? JSON.parse(txt) : null;
    }
    throw AppError('Your YouTube login has expired. Go to Accounts and click Reconnect.', 'AUTH', 'reconnect');
  }
  async function listPlaylists(chId) {
    const out = []; let pageToken = '';
    do {
      const j = await yfetch(chId, 'GET', `${API}/playlists?part=snippet&mine=true&maxResults=50${pageToken ? '&pageToken=' + encodeURIComponent(pageToken) : ''}`);
      for (const p of j.items || []) out.push({ id: p.id, title: p.snippet.title });
      pageToken = j.nextPageToken;
    } while (pageToken && out.length < 500);
    return out;
  }
  let catCache = null;
  async function categories() {
    if (catCache) return catCache;
    const a = store.accounts.find((x) => x.token && x.expiresAt - Date.now() > 90 * 1000); // never pop up sign-in just for categories
    if (a) {
      try {
        const r = await fetch(`${API}/videoCategories?part=snippet&regionCode=IN&hl=en`, { headers: { Authorization: 'Bearer ' + a.token } });
        if (r.ok) {
          const j = await r.json();
          const list = (j.items || []).filter((c) => c.snippet && c.snippet.assignable).map((c) => [String(c.id), c.snippet.title]);
          if (list.length) { const order = CATEGORIES.map((c) => c[0]); list.sort((x, y) => ((order.indexOf(x[0]) + 1 || 99) - (order.indexOf(y[0]) + 1 || 99))); catCache = list; return list; }
        }
      } catch (_) {}
    }
    return CATEGORIES;
  }
  function buildVideoResource(o) {
    const status = { privacyStatus: o.privacy || 'private', selfDeclaredMadeForKids: !!o.madeForKids, embeddable: true };
    if (o.publishAt) { status.privacyStatus = 'private'; status.publishAt = new Date(o.publishAt).toISOString(); }
    const tags = (o.tags || []).map((t) => String(t).replace(/^#/, '').trim()).filter(Boolean);
    const clean = (s) => String(s || '').replace(/[<>]/g, '');
    const res = { snippet: { title: clean(o.title).slice(0, 100) || 'Untitled', description: clean(o.description).slice(0, 5000), categoryId: String(o.categoryId || '22') }, status };
    // YouTube's 500-character tag limit: commas between tags count, and a tag with a space counts 2 extra (quotes)
    let total = 0; const kept = [];
    for (const t of tags) { const cost = t.length + (/\s/.test(t) ? 2 : 0) + (kept.length ? 1 : 0); if (total + cost > 500) break; total += cost; kept.push(t); }
    if (kept.length) res.snippet.tags = kept;
    if (o.defaultLanguage) res.snippet.defaultLanguage = o.defaultLanguage;
    if (o.defaultAudioLanguage) res.snippet.defaultAudioLanguage = o.defaultAudioLanguage;
    return res;
  }
  function xhrPut(url, token, blob, headers, onProgress, signal) {
    return new Promise((resolve, reject) => {
      const x = new XMLHttpRequest();
      x.open('PUT', url, true);
      x.setRequestHeader('Authorization', 'Bearer ' + token);
      for (const [k, v] of Object.entries(headers || {})) x.setRequestHeader(k, v);
      if (onProgress && x.upload) x.upload.onprogress = (e) => onProgress(e.loaded);
      x.onload = () => resolve({ status: x.status, range: x.getResponseHeader('Range'), text: x.responseText });
      x.onerror = () => reject(AppError('Internet connection problem during upload.', 'NETWORK', 'retry', { retryable: true }));
      x.ontimeout = x.onerror;
      x.onabort = () => reject(AppError('Upload paused.', 'CANCELED'));
      if (signal) { if (signal.aborted) return x.abort(); signal.addEventListener('abort', () => x.abort(), { once: true }); }
      x.send(blob || null);
    });
  }
  const rangeEnd = (range, fallback) => (range ? Number(String(range).split('-')[1]) + 1 : fallback);
  async function startSession(chId, file, resource, notify) {
    for (let attempt = 0; attempt < 2; attempt++) {
      const token = await getToken(chId);
      let r;
      try {
        r = await fetch(`${UPLOAD_URL}?uploadType=resumable&part=snippet,status&notifySubscribers=${notify !== false}`, {
          method: 'POST', body: JSON.stringify(resource),
          headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json; charset=UTF-8', 'X-Upload-Content-Length': String(file.size), 'X-Upload-Content-Type': file.type || 'video/*' },
        });
      } catch (e) { throw AppError('Internet connection problem. Check your connection and click Retry.', 'NETWORK', 'retry', { retryable: true }); }
      if (r.status === 401 && attempt === 0) { expireToken(chId); continue; }
      if (!r.ok) throw await apiError(r);
      const loc = r.headers.get('Location') || r.headers.get('location');
      if (!loc) throw AppError('YouTube did not return an upload session URL.', 'NO_SESSION', 'retry', { retryable: true });
      return loc;
    }
    throw AppError('Your YouTube login has expired. Go to Accounts and click Reconnect.', 'AUTH', 'reconnect');
  }
  async function querySession(chId, session, size, signal) {
    const token = await getToken(chId);
    const r = await xhrPut(session, token, null, { 'Content-Range': `bytes */${size}` }, null, signal);
    if (r.status === 308) return { done: false, offset: rangeEnd(r.range, 0) };
    if (r.status >= 200 && r.status < 300) return { done: true, video: JSON.parse(r.text || '{}') };
    if (r.status === 404 || r.status === 410) throw AppError('Upload session expired. Click Retry to start again.', 'HTTP_404', 'retry');
    throw AppError('YouTube upload status check failed (HTTP ' + r.status + ').', 'HTTP_' + r.status, 'retry', { retryable: r.status >= 500 });
  }
  // ctx: { chId, file, resource, notify, session, retries, signal, onSession, onProgress(sent,total), onRetry(n) }
  async function uploadVideo(ctx) {
    const { file, signal, chId } = ctx; const size = file.size;
    let session = ctx.session, offset = 0;
    if (session) { try { const q = await querySession(chId, session, size, signal); if (q.done) return q.video; offset = q.offset; } catch (e) { if (e.code === 'CANCELED') throw e; session = null; offset = 0; } }
    if (!session) { session = await withRetry(() => startSession(chId, file, ctx.resource, ctx.notify), ctx); ctx.onSession && ctx.onSession(session); }
    while (offset < size) {
      const res = await withRetry(async (attempt) => {
        if (attempt > 0) { const q = await querySession(chId, session, size, signal); if (q.done) return { video: q.video }; offset = q.offset; }
        const end = Math.min(offset + CHUNK, size); const base = offset;
        const token = await getToken(chId);
        const r = await xhrPut(session, token, file.slice(offset, end), { 'Content-Range': `bytes ${offset}-${end - 1}/${size}` }, (n) => ctx.onProgress && ctx.onProgress(Math.min(base + n, size), size), signal);
        if (r.status === 308) return { offset: rangeEnd(r.range, offset) };
        if (r.status >= 200 && r.status < 300) return { video: JSON.parse(r.text || '{}') };
        if (r.status === 401) { expireToken(chId); throw AppError('Login expired during upload.', 'AUTH_RETRY', null, { retryable: true }); }
        let msg = 'HTTP ' + r.status; try { const j = JSON.parse(r.text); msg = (j.error && j.error.message) || msg; const reason = j.error && j.error.errors && j.error.errors[0] && j.error.errors[0].reason; if (reason === 'quotaExceeded' || reason === 'uploadLimitExceeded') throw AppError('YouTube daily upload limit/quota reached. Please try again tomorrow.', 'QUOTA'); } catch (e) { if (e.code === 'QUOTA') throw e; }
        throw AppError('YouTube: ' + msg, 'HTTP_' + r.status, 'retry', { retryable: r.status === 429 || r.status >= 500 });
      }, ctx);
      if (res.video) { ctx.onProgress && ctx.onProgress(size, size); return res.video; }
      offset = res.offset;
    }
    const q = await querySession(chId, session, size, signal);
    return q.video;
  }
  async function withRetry(fn, { retries = 3, signal, onRetry } = {}) {
    let attempt = 0;
    for (;;) {
      try { return await fn(attempt); } catch (err) {
        if (attempt >= retries || !err.retryable || (signal && signal.aborted)) throw err;
        attempt += 1; onRetry && onRetry(attempt, err);
        await sleep(Math.min(2000 * 2 ** (attempt - 1), 30000), signal);
      }
    }
  }
  async function setThumbnail(chId, videoId, imgPath) {
    const blob = files.get(imgPath);
    if (!blob) throw AppError('Thumbnail image is no longer available in this tab.', 'NO_FILE');
    if (blob.size > 2 * 1024 * 1024) throw AppError('Thumbnail must be smaller than 2 MB (YouTube limit).', 'THUMB');
    const type = blob.type || (/\.png$/i.test(imgPath) ? 'image/png' : 'image/jpeg');
    await yfetch(chId, 'POST', `${THUMB_URL}?videoId=${encodeURIComponent(videoId)}&uploadType=media`, blob, { 'Content-Type': type });
  }
  const addToPlaylist = (chId, playlistId, videoId) => yfetch(chId, 'POST', `${API}/playlistItems?part=snippet`, { snippet: { playlistId, resourceId: { kind: 'youtube#video', videoId } } });
  async function updateVideo(chId, videoId, o) {
    const r = await yfetch(chId, 'GET', `${API}/videos?part=snippet,status&id=${encodeURIComponent(videoId)}`);
    const v = (r.items || [])[0];
    if (!v) throw AppError('This video was not found on YouTube (it may have been deleted from the channel).', 'NOT_FOUND');
    const res = buildVideoResource({ title: o.title, description: o.description, tags: o.tags, categoryId: v.snippet.categoryId, privacy: o.privacy || v.status.privacyStatus, madeForKids: v.status.selfDeclaredMadeForKids });
    const snippet = { ...res.snippet }; if (!snippet.tags) snippet.tags = [];
    if (v.snippet.defaultLanguage) snippet.defaultLanguage = v.snippet.defaultLanguage;
    const status = { privacyStatus: v.status.privacyStatus, selfDeclaredMadeForKids: v.status.selfDeclaredMadeForKids, embeddable: v.status.embeddable !== false };
    if (v.status.publishAt && v.status.privacyStatus === 'private') status.publishAt = v.status.publishAt;
    if (o.privacy && !status.publishAt) status.privacyStatus = o.privacy;
    await yfetch(chId, 'PUT', `${API}/videos?part=snippet,status`, { id: videoId, snippet, status });
    return { privacy: status.privacyStatus };
  }
  async function deleteVideo(chId, videoId) {
    try { await yfetch(chId, 'DELETE', `${API}/videos?id=${encodeURIComponent(videoId)}`); } catch (e) { if (e.status === 404 || e.code === 'HTTP_404') return; throw e; }
  }
  async function getStats(chId, ids) {
    const out = {};
    for (let i = 0; i < ids.length; i += 50) {
      const r = await yfetch(chId, 'GET', `${API}/videos?part=statistics,status&id=${ids.slice(i, i + 50).map(encodeURIComponent).join(',')}`);
      for (const v of r.items || []) out[v.id] = { views: Number(v.statistics && v.statistics.viewCount) || 0, likes: Number(v.statistics && v.statistics.likeCount) || 0, privacy: v.status && v.status.privacyStatus };
    }
    return out;
  }

  // ---------- 2.0.3: channel analytics (YouTube Analytics API: views, watch time, subscribers, estimated revenue) ----------
  const YA = 'https://youtubeanalytics.googleapis.com/v2/reports';
  const ymd = (d) => d.toISOString().slice(0, 10);
  async function yaGet(chId, q) {
    const token = await getToken(chId);
    let r; try { r = await fetch(`${YA}?${new URLSearchParams(q)}`, { headers: { Authorization: 'Bearer ' + token } }); }
    catch (_) { throw AppError('Internet connection problem.', 'NETWORK'); }
    if (r.ok) return r.json();
    let j = null; try { j = await r.json(); } catch (_) {}
    const g = (j && j.error) || {}; const msg = String(g.message || `HTTP ${r.status}`); const reason = (g.errors && g.errors[0] && g.errors[0].reason) || g.status || '';
    if (r.status === 401) { expireToken(chId); throw AppError('Login expired. Click Reconnect for this channel.', 'AUTH'); }
    if (/insufficient|scope/i.test(msg + reason)) throw AppError('Reconnect this channel once (Accounts > Reconnect) and allow "View YouTube Analytics" to see analytics.', 'NEED_SCOPE');
    if (/has not been used|is disabled|accessNotConfigured|SERVICE_DISABLED/i.test(msg + reason)) throw AppError('YouTube Analytics API is not turned on in the Google Cloud project yet.', 'API_OFF');
    throw AppError(msg.slice(0, 200), 'YA_' + r.status, null, { status: r.status });
  }
  const sumRow = (j) => { const h = (j.columnHeaders || []).map((x) => x.name); const row = (j.rows && j.rows[0]) || []; const o = {}; h.forEach((n, i) => { o[n] = Number(row[i]) || 0; }); return o; };
  async function channelAnalytics(chId, days) {
    const end = new Date(Date.now() - 864e5); const start = new Date(end.getTime() - (days - 1) * 864e5);
    const pEnd = new Date(start.getTime() - 864e5); const pStart = new Date(pEnd.getTime() - (days - 1) * 864e5);
    const base = { ids: 'channel==MINE', metrics: 'views,estimatedMinutesWatched,subscribersGained,subscribersLost' };
    const cur = sumRow(await yaGet(chId, { ...base, startDate: ymd(start), endDate: ymd(end) }));
    let prev = null; try { prev = sumRow(await yaGet(chId, { ...base, startDate: ymd(pStart), endDate: ymd(pEnd) })); } catch (_) {}
    let revenue = null, revNote = '';
    try { revenue = sumRow(await yaGet(chId, { ids: 'channel==MINE', metrics: 'estimatedRevenue', currency: 'INR', startDate: ymd(start), endDate: ymd(end) })).estimatedRevenue; }
    catch (e) { revNote = e.code === 'NEED_SCOPE' ? 'Reconnect to allow revenue' : (e.status === 403 ? 'Not available (not monetized here, or revenue goes to the CMS)' : e.message); }
    let top = [];
    try {
      const t = await yaGet(chId, { ids: 'channel==MINE', metrics: 'views', dimensions: 'video', sort: '-views', maxResults: '5', startDate: ymd(start), endDate: ymd(end) });
      const ids = (t.rows || []).map((r) => r[0]); const meta = {};
      if (ids.length) { const v = await yfetch(chId, 'GET', `${API}/videos?part=snippet&id=${ids.join(',')}`); for (const x of v.items || []) meta[x.id] = x.snippet.title; }
      top = (t.rows || []).map((r) => ({ id: r[0], title: meta[r[0]] || r[0], views: Number(r[1]) || 0 }));
    } catch (_) {}
    return { days, from: ymd(start), to: ymd(end), views: cur.views, watchHours: Math.round(cur.estimatedMinutesWatched / 60), subs: cur.subscribersGained - cur.subscribersLost, prevViews: prev ? prev.views : null, revenue, revNote, top };
  }
  async function analyticsAll(days) {
    days = [7, 28, 90].includes(Number(days)) ? Number(days) : 28;
    const out = { at: nowIso(), days, channels: [] };
    for (const a of store.accounts) {
      try { out.channels.push({ id: a.id, title: a.title, avatar: a.avatar, ok: true, ...(await channelAnalytics(a.id, days)) }); }
      catch (e) { out.channels.push({ id: a.id, title: a.title, avatar: a.avatar, ok: false, error: e.message, code: e.code }); }
    }
    ls.set('analytics', out); return out;
  }

  // ---------- uploader (runs in this tab) ----------
  const controllers = new Map(); const running = new Set();
  // A reload loses the in-memory video files: unfinished jobs become failed with a clear message.
  for (const j of store.jobs) {
    if (['uploading', 'queued', 'paused', 'waiting'].includes(j.status)) {
      for (const p of ['yt', 'fb']) if (j[p] && j[p].enabled && j[p].status !== 'done') Object.assign(j[p], { status: 'failed', session: null, error: 'Stopped because the page was closed or reloaded. Add the video again to upload it.' });
      j.status = (j.yt.status === 'done' || j.fb.status === 'done') ? 'partial' : 'failed';
    }
  }
  saveJobs();
  const getJob = (id) => store.jobs.find((j) => j.id === id);
  function newPlat(enabled, extra) { return { enabled: !!enabled, status: enabled ? 'pending' : 'skipped', progress: 0, videoId: null, url: null, error: null, errorAction: null, session: null, ...extra }; }
  function setPlat(job, p, patch, silent) { Object.assign(job[p], patch); job.updatedAt = nowIso(); if (silent) saveJobs(true); else { saveJobs(); emit('job:update', job); } }
  function createJob(input) {
    const now = nowIso();
    const yt = input.yt || {}, fb = input.fb || {};
    if (!input.file || !input.file.path) throw AppError('Choose a video first.', 'NO_FILE');
    const job = {
      id: uid(), createdAt: now, updatedAt: now, source: input.source || 'manual', batchId: input.batchId || null, status: input.status || 'queued',
      file: input.file, title: input.title || input.file.name, description: input.description || '', tags: input.tags || [],
      thumbnail: input.thumbnail || null, publishAt: input.publishAt || null,
      yt: newPlat(yt.enabled, { channelId: yt.channelId, privacy: yt.privacy || 'public', categoryId: yt.categoryId || '22', playlistId: yt.playlistId || '', playlistIds: [...new Set([yt.playlistId, ...(yt.playlistIds || [])].filter(Boolean))], madeForKids: !!yt.madeForKids, notifySubscribers: yt.notifySubscribers !== false, defaultLanguage: yt.defaultLanguage || '', defaultAudioLanguage: yt.defaultAudioLanguage || '' }),
      studio: yt.enabled ? (input.studio || []).filter((x) => x && STUDIO_LABEL[x.type]).map(newStep) : [],
      fb: newPlat(fb.enabled, { pageId: fb.pageId, type: fb.type || 'video', caption: fb.caption || '' }),
      stats: null,
    };
    if (!job.yt.enabled && !job.fb.enabled) throw AppError('Turn on at least one platform.');
    if (!files.has(job.file.path)) throw AppError(`"${job.file.name}" is not attached in this browser tab (the page was reloaded). Add the video again.`, 'NO_FILE');
    if (job.yt.enabled) findAcc(job.yt.channelId);
    store.jobs.unshift(job); saveJobs();
    // announce after the caller has received the job (avoids a duplicate row in the renderer)
    setTimeout(() => { emit('job:update', job); tick(); }, 0);
    return job;
  }
  function createBatch(inputs) {
    const batchId = 'b-' + uid(); const created = [], errors = [];
    for (const input of inputs || []) { try { created.push(createJob({ ...input, batchId, source: input.source || 'bulk' })); } catch (e) { errors.push(((input.file && input.file.name) || '') + ': ' + (e.message || e)); } }
    return { batchId, jobs: created, errors };
  }
  function tick() {
    while (running.size < MAX_PARALLEL) {
      const next = [...store.jobs].reverse().find((j) => j.status === 'queued' && !running.has(j.id));
      if (!next) break;
      running.add(next.id);
      run(next).catch((e) => console.warn(e)).finally(() => { running.delete(next.id); updateKeepOpen(); setTimeout(tick, 0); });
    }
    updateKeepOpen();
  }
  async function run(job) {
    job.status = 'uploading'; job.error = null; saveJobs(); emit('job:update', job); updateKeepOpen();
    const retries = Math.max(0, Math.min(10, Number(store.settings.retryCount) || 0));
    const tasks = [];
    if (job.yt.enabled && job.yt.status !== 'done') tasks.push(runYouTube(job, retries));
    if (job.fb.enabled && job.fb.status !== 'done') setPlat(job, 'fb', { status: 'failed', error: 'Facebook is coming soon in the web test version (use the desktop app).' });
    await Promise.all(tasks);
    controllers.delete(job.id);
    if (job.status === 'paused') { saveJobs(); emit('job:update', job); return; }
    const states = ['yt', 'fb'].filter((p) => job[p].enabled).map((p) => job[p].status);
    if (states.every((s) => s === 'done')) job.status = job.publishAt ? 'scheduled' : 'done';
    else if (states.some((s) => s === 'done')) job.status = 'partial';
    else job.status = 'failed';
    job.finishedAt = nowIso();
    saveJobs(); emit('job:update', job);
  }
  async function runYouTube(job, retries) {
    const ctl = new AbortController(); controllers.set(job.id, ctl);
    setPlat(job, 'yt', { status: 'uploading', error: null, errorAction: null, warning: null });
    try {
      const file = files.get(job.file.path);
      if (!file) throw AppError('The video file is not attached in this tab anymore (the page was reloaded). Add the video again.', 'NO_FILE');
      const resource = buildVideoResource({ title: job.title, description: job.description, tags: job.tags, categoryId: job.yt.categoryId, privacy: job.yt.privacy, madeForKids: job.yt.madeForKids, publishAt: job.publishAt, defaultLanguage: job.yt.defaultLanguage, defaultAudioLanguage: job.yt.defaultAudioLanguage });
      // 1.9.0: upload through the YouTube Studio upload dialog (Rights management + Monetization + Ad suitability are filled
      // during the upload, like doing it by hand). Falls back to the API upload when the Helper extension is not there.
      let video = null; let viaStudio = null;
      const ss = store.settings.studioSetup || {};
      if (ss.viaStudio === true && ss.enabled !== false && job.setup !== false) {
        let v = ''; try { v = ((await extSend({ op: 'hello' }, 4000)) || {}).version || ''; } catch (_) {}
        if (v && !verLt(v, '1.7.0')) viaStudio = await studioUpload(job, file, ctl.signal);
      }
      if (viaStudio) video = { id: viaStudio.videoId, status: { privacyStatus: 'private' } };
      else video = await uploadVideo({
        chId: job.yt.channelId, file, resource, notify: job.yt.notifySubscribers, session: job.yt.session, retries, signal: ctl.signal,
        onSession: (s) => setPlat(job, 'yt', { session: s }, true),
        onProgress: (sent, total) => { const pct = Math.floor((sent / total) * 100); if (pct !== job.yt.progress) { job.yt.progress = pct; emit('job:progress', { jobId: job.id, platform: 'yt', pct, sent, total }); saveJobs(true); } },
        onRetry: (n) => emit('job:progress', { jobId: job.id, platform: 'yt', pct: job.yt.progress, note: `Network issue, retry ${n}/${retries}…` }),
      });
      const id = video.id;
      if (!id) throw AppError('YouTube did not return a video id.', 'NO_ID', 'retry');
      if (viaStudio) {
        // details Studio's dialog did not set: tags, category, languages, final visibility / schedule
        try {
          const res = buildVideoResource({ title: job.title, description: job.description, tags: job.tags, categoryId: job.yt.categoryId, privacy: job.yt.privacy, madeForKids: job.yt.madeForKids, publishAt: job.publishAt, defaultLanguage: job.yt.defaultLanguage, defaultAudioLanguage: job.yt.defaultAudioLanguage });
          await yfetch(job.yt.channelId, 'PUT', `${API}/videos?part=snippet,status`, { id, snippet: res.snippet, status: res.status });
        } catch (e) { job.yt.warnStudio = 'Visibility / tags: ' + e.message; }
        for (const st of job.studio || []) {
          if (st.type === 'rights' && viaStudio.rights) Object.assign(st, { status: 'done', error: null, doneAt: nowIso(), note: 'Filled in the Studio upload dialog' });
          if (st.type === 'monetize' && (viaStudio.monetization || viaStudio.suitability)) Object.assign(st, { status: 'done', error: null, doneAt: nowIso(), note: 'Set in the Studio upload dialog', result: { monetization: viaStudio.monetization, suitability: viaStudio.suitability } });
        }
      } else bumpQuota();
      setPlat(job, 'yt', { videoId: id, url: `https://www.youtube.com/watch?v=${id}`, progress: 100, session: null, uploadedAt: nowIso(), uploadedPrivacy: video.status && video.status.privacyStatus });
      const warnings = [];
      if (job.thumbnail && files.has(job.thumbnail)) { try { await setThumbnail(job.yt.channelId, id, job.thumbnail); } catch (e) { warnings.push('Thumbnail: ' + e.message); } }
      const pls = [...new Set([job.yt.playlistId, ...(job.yt.playlistIds || [])].filter(Boolean))];
      job.yt.playlistsAdded = job.yt.playlistsAdded || [];
      for (const pl of pls) { if (job.yt.playlistsAdded.includes(pl)) continue; try { await addToPlaylist(job.yt.channelId, pl, id); job.yt.playlistsAdded.push(pl); } catch (e) { warnings.push('Playlist: ' + e.message); } }
      if (job.yt.warnStudio) { warnings.push(job.yt.warnStudio); delete job.yt.warnStudio; }
      setPlat(job, 'yt', { status: 'done', warning: warnings.join(' | ') || null });
      studioArm(job);
    } catch (e) {
      if (job.status === 'paused') { setPlat(job, 'yt', { status: 'pending' }); return; }
      if (e.code === 'AUTH' || e.code === 'HTTP_404') setPlat(job, 'yt', { session: null }, true);
      setPlat(job, 'yt', { status: 'failed', error: e.message, errorAction: e.action || null });
    }
  }
  async function studioUpload(job, file, signal) {
    const rt = extApi(); if (!rt || !rt.connect || !EXT_ID) return null;
    const rs = (job.studio || []).find((x) => x.type === 'rights'); const ms = (job.studio || []).find((x) => x.type === 'monetize');
    let rights = null;
    if (rs) { const rc = rightsConfig(job, rs.config); if (!rc.artists.length) rights = null; else { rights = { ...rc }; if (!(rs.config && rs.config.customIdAuto === false)) delete rights.customId; } }
    const cfg = { title: job.title, description: job.description, madeForKids: !!job.yt.madeForKids, rights, monetize: !!(ms && ms.config && ms.config.monetize !== false), suitability: !!(ms && ms.config && ms.config.suitability !== false) };
    const CH = 6 * 1024 * 1024; const size = file.size;
    const b64 = (buf) => { const u = new Uint8Array(buf); let out = ''; for (let i = 0; i < u.length; i += 0x8000) out += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000)); return btoa(out); };
    const prog = (pct, note) => { job.yt.progress = pct; emit('job:progress', { jobId: job.id, platform: 'yt', pct, note }); };
    return new Promise((resolve, reject) => {
      let port; try { port = rt.connect(EXT_ID, { name: 'dp-studio-upload' }); } catch (e) { return resolve(null); }
      let off = 0; let i = 0; let finished = false;
      const end = (f, v) => { if (finished) return; finished = true; try { port.disconnect(); } catch (_) {} f(v); };
      if (signal) signal.addEventListener('abort', () => end(reject, AppError('Upload paused.', 'CANCELED')), { once: true });
      const sendNext = async () => {
        if (off >= size) { port.postMessage({ end: true }); prog(50, 'Studio is uploading the file and filling Rights / Monetization…'); return; }
        const buf = await file.slice(off, Math.min(off + CH, size)).arrayBuffer();
        off += buf.byteLength; port.postMessage({ chunk: b64(buf), i: i++ });
        prog(Math.floor((off / size) * 45), 'Handing the file to YouTube Studio…');
      };
      port.onDisconnect.addListener(() => { let le = null; try { le = rt.lastError; } catch (_) {} end(reject, AppError('The Helper extension stopped during the Studio upload' + (le && le.message ? ': ' + le.message : '') + '. Click Retry.', 'EXT_ERROR', 'retry')); });
      port.onMessage.addListener((m) => {
        if (!m) return;
        if (m.error) return end(reject, AppError('Studio upload: ' + m.error, 'EXT_ERROR', 'retry'));
        if (m.ready || m.ack != null) { sendNext().catch((e) => end(reject, AppError('Could not read the video file: ' + e.message, 'NO_FILE'))); return; }
        if (m.progress != null) prog(50 + Math.floor((Number(m.progress) || 0) / 2), m.text ? 'Studio: ' + m.text : undefined);
        if (m.stage) prog(job.yt.progress || 50, m.stage);
        if (m.done) {
          const r = m.result || {};
          if (r.videoId) return end(resolve, { videoId: r.videoId, rights: r.ok && r.rights, monetization: r.ok && r.monetization, suitability: r.ok && r.suitability, error: r.ok ? null : r.error });
          return end(reject, AppError('Studio upload: ' + (r.error || 'no video ID') + (r.step ? ` [step: ${r.step}]` : ''), 'EXT_ERROR', 'retry'));
        }
      });
      port.postMessage({ start: { channelId: job.yt.channelId, name: file.name || 'video.mp4', type: file.type || 'video/mp4', size, cfg } });
    });
  }
  function pause(id) {
    const job = getJob(id); if (!job) return null;
    if (['queued', 'waiting', 'uploading'].includes(job.status)) { job.status = 'paused'; const c = controllers.get(id); if (c) c.abort(); saveJobs(); emit('job:update', job); }
    updateKeepOpen(); return job;
  }
  function resume(id) { const job = getJob(id); if (job && ['paused', 'waiting'].includes(job.status)) { job.status = 'queued'; saveJobs(); emit('job:update', job); tick(); } return job; }
  function retry(id) {
    const job = getJob(id); if (!job || job.status === 'uploading') return job;
    if (!files.has(job.file.path)) throw AppError(`"${job.file.name}" is not attached in this tab anymore. Upload it again from New Upload or Drafts.`, 'NO_FILE');
    for (const p of ['yt', 'fb']) if (job[p].enabled && job[p].status === 'failed') Object.assign(job[p], { status: 'pending', error: null, errorAction: null });
    job.status = 'queued'; saveJobs(); emit('job:update', job); tick(); return job;
  }
  function remove(id) { pause(id); store.jobs = store.jobs.filter((j) => j.id !== id); saveJobs(); emit('job:removed', id); }
  const ptDay = (d) => new Date(d).toLocaleDateString('en-CA', { timeZone: 'America/Los_Angeles' });
  function bumpQuota() { const k = ptDay(Date.now()); const q = {}; q[k] = (store.quotaLog[k] || 0) + 1; store.quotaLog = q; ls.set('quotaLog', store.quotaLog); }
  function quotaStatus() {
    const used = store.quotaLog[ptDay(Date.now())] || 0;
    const pending = store.jobs.filter((j) => j.yt && j.yt.enabled && ['pending', 'uploading'].includes(j.yt.status) && ['queued', 'waiting', 'uploading', 'paused'].includes(j.status)).length;
    const limit = Number(store.settings.ytDailyLimit) || 100;
    return { used, pending, limit, left: Math.max(0, limit - used) };
  }
  async function refreshStats() {
    const jobs = store.jobs.filter((j) => j.yt.videoId);
    const byCh = {}; for (const j of jobs) (byCh[j.yt.channelId || ''] = byCh[j.yt.channelId || ''] || []).push(j);
    const errors = []; const deleted = [];
    const connected = new Set(store.accounts.map((a) => a.id));
    for (const [ch, list] of Object.entries(byCh)) {
      if (!connected.size || (ch && !connected.has(ch))) continue;
      try {
        const st = await getStats(ch || undefined, list.map((j) => j.yt.videoId));
        for (const j of list) {
          if (st[j.yt.videoId]) { j.stats = { ...(j.stats || {}), ytViews: st[j.yt.videoId].views, ytLikes: st[j.yt.videoId].likes, at: nowIso() }; continue; }
          const age = Date.now() - new Date(j.yt.uploadedAt || j.finishedAt || j.createdAt).getTime();
          if (age > 10 * 60 * 1000) deleted.push(j);
        }
      } catch (e) { errors.push(e.message); }
    }
    saveJobs();
    for (const j of deleted) remove(j.id);
    return { jobs: store.jobs, errors: [...new Set(errors)], deleted: deleted.length };
  }
  async function editJob(id, o) {
    const j = getJob(id); if (!j) throw AppError('Upload not found.');
    const title = String(o.title || '').trim(); if (!title) throw AppError('Title cannot be empty.');
    const tags = (o.tags || []).map((t) => String(t).trim()).filter(Boolean); const msgs = [];
    if (j.yt.videoId) {
      const r = await updateVideo(j.yt.channelId || undefined, j.yt.videoId, { title, description: o.description, tags, privacy: o.privacy || null });
      j.yt.privacy = r.privacy;
      if (o.thumbnail) { try { await setThumbnail(j.yt.channelId || undefined, j.yt.videoId, o.thumbnail); j.thumbnail = o.thumbnail; } catch (e) { msgs.push('Thumbnail: ' + e.message); } }
      j.yt.playlistsAdded = j.yt.playlistsAdded || [];
      for (const pl of [...new Set(o.addPlaylists || [])]) { if (j.yt.playlistsAdded.includes(pl)) continue; try { await addToPlaylist(j.yt.channelId || undefined, pl, j.yt.videoId); j.yt.playlistsAdded.push(pl); } catch (e) { msgs.push('Playlist: ' + e.message); } }
      if (o.studio && o.studio.length) { try { studioAdd(j.id, o.studio); } catch (e) { msgs.push('Studio: ' + e.message); } }
    }
    Object.assign(j, { title, description: o.description, tags, updatedAt: nowIso() }); saveJobs(); emit('job:update', j);
    return { job: j, warnings: msgs };
  }
  async function deleteJobVideo(id, o = {}) {
    const j = getJob(id); if (!j) return { removed: true };
    if (o.remote && j.yt.videoId) await deleteVideo(j.yt.channelId || undefined, j.yt.videoId);
    remove(j.id); return { removed: true, warnings: [] };
  }

  // keep-tab-open warning + leave prompt while uploads run
  const busy = () => store.jobs.some((j) => j.status === 'uploading' || j.status === 'queued');
  function updateKeepOpen() {
    const el = document.getElementById('dpw-keepopen'); if (!el) return;
    const n = store.jobs.filter((j) => j.status === 'uploading' || j.status === 'queued').length;
    el.hidden = !n; if (n) el.textContent = `⚠ Keep this tab open while uploading (${n} upload${n === 1 ? '' : 's'} in progress). Closing or reloading the tab stops them.`;
  }
  window.addEventListener('beforeunload', (e) => { if (busy()) { e.preventDefault(); e.returnValue = 'Uploads are still running. Leave anyway?'; return e.returnValue; } });

  // ---------- AI (OpenAI-compatible, user's own key, called from the browser) ----------
  function buildPrompt({ fileName, title, description, isShort, language, kind }) {
    if (kind === 'music') {
      return ['You write YouTube and Facebook metadata for a MUSIC VIDEO (song). Write in clear, natural English unless told otherwise.',
        `Video file name: ${fileName || 'unknown'} (may be a random code, ignore it if so)`,
        `Format: ${isShort ? 'vertical short (YouTube Short / Facebook Reel), add #shorts' : 'normal horizontal music video'}`,
        title ? `Creator's info about the song (song name, singer, mood etc.): ${title}` : 'No song info given: write a generic romantic/music title, do NOT invent a real song or singer name.',
        description ? `Creator's notes / credits: ${description}` : '', language === 'hi' ? 'Write in Hindi (Devanagari) where natural.' : '',
        'Rules: Never invent singer, composer, lyricist or label names that are not given. Keep credits only for names given; skip the rest.',
        'Title style: "Song Name | Singer/Mood | New Song 2026" style, under 95 chars, catchy, no fake claims.',
        'Description: 1-2 lines about the song and its feel, then a credits block (only given names, one per line like "Song: ...", "Singer: ..."), then 1 line asking to like, share and subscribe.',
        'Return ONLY JSON: {"title": string; "description": string; "tags": array of 12-20 search keywords without # (song name, singer, "new song 2026", "romantic song", "love song" style; total under 450 characters); "hashtags": array of 4-8 hashtags starting with #}.',
      ].filter(Boolean).join('\n');
    }
    return ['You write YouTube and Facebook video metadata for a creator. Write in clear, natural English unless told otherwise.',
      `Video file name: ${fileName || 'unknown'}`, `Format: ${isShort ? 'vertical short video (YouTube Short / Facebook Reel)' : 'normal horizontal video'}`,
      title ? `Creator's draft title: ${title}` : '', description ? `Creator's draft description/notes: ${description}` : '', language === 'hi' ? 'Write in Hindi (Devanagari) where natural.' : '',
      'Return ONLY JSON: {"title": string under 90 chars, catchy, no clickbait lies; "description": 2-4 short lines plus a call to subscribe/follow; "hashtags": array of 6-10 hashtags starting with #}.',
    ].filter(Boolean).join('\n');
  }
  function parseAiJson(text) {
    const m = String(text || '').match(/\{[\s\S]*\}/);
    if (!m) throw AppError('Could not understand the AI response. Please try again.', 'AI_PARSE');
    const j = JSON.parse(m[0]);
    const tags = (Array.isArray(j.hashtags) ? j.hashtags : String(j.hashtags || '').split(/[\s,]+/)).map((t) => String(t).trim()).filter(Boolean).map((t) => (t.startsWith('#') ? t : '#' + t)).map((t) => t.replace(/\s+/g, ''));
    const kw = (Array.isArray(j.tags) ? j.tags : String(j.tags || '').split(',')).map((t) => String(t).replace(/^#/, '').trim()).filter(Boolean);
    return { title: String(j.title || '').slice(0, 100), description: String(j.description || ''), hashtags: [...new Set(tags)].slice(0, 15), tags: [...new Set(kw)].slice(0, 25) };
  }
  async function aiGenerate(input) {
    const ai = store.settings.ai || {};
    if (!ai.apiKey) throw AppError('No AI key set. Add your OpenAI-compatible API key in Settings > AI.', 'NO_AI_KEY', 'settings');
    const base = (ai.baseUrl || 'https://api.openai.com/v1').replace(/\/+$/, '');
    let r;
    try {
      r = await fetch(`${base}/chat/completions`, { method: 'POST', headers: { Authorization: `Bearer ${ai.apiKey}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ model: ai.model || 'gpt-4o-mini', messages: [{ role: 'user', content: buildPrompt({ ...input, language: store.settings.language }) }], temperature: 0.8 }) });
    } catch (e) { throw AppError('Could not reach the AI service from the browser (network or CORS). Check the base URL in Settings > AI.', 'AI_NET'); }
    if (!r.ok) { let m = 'HTTP ' + r.status; try { const j = await r.json(); m = (j.error && (j.error.message || j.error)) || m; } catch (_) {} throw AppError('AI: ' + m, 'AI_HTTP'); }
    const j = await r.json();
    return parseAiJson(j && j.choices && j.choices[0] && j.choices[0].message && j.choices[0].message.content);
  }

  // ---------- Copyright claims (YouTube Studio via the "DualPost Studio Helper" Chrome extension, v1.3.0+) ----------
  // The page talks to the extension directly (chrome.runtime.sendMessage + externally_connectable); no local server.
  // The extension runs the same commands as for the desktop bridge (nav / href / cfg / call / dom / next) in a minimized
  // Studio tab of the user's normal, signed-in Chrome. Claims are kept in localStorage ('dpw.copyright').
  const C = window.DPCopyright;
  const EXT_ID = CFG.extensionId || '';
  const EXT_MIN = '1.3.0';
  const STUDIO = 'https://studio.youtube.com';
  const MSG_NO_EXT = 'The DualPost Studio Helper Chrome extension is not connected. Install it from the setup card on the Copyright screen (one-time), then click "Refresh claims".';
  const MSG_NOT_IN_CHROME = 'This channel could not be opened in your Chrome. Sign in to YouTube in Chrome with the Google account that owns this channel, then refresh.';
  const crStore = new C.CopyrightStore({ load: () => ls.get('copyright', null), save: (d) => ls.set('copyright', d) });
  let crRunning = false; let extState = { ok: false, checked: false, version: '', error: '' };
  const verLt = (a, b) => { const p = (s) => String(s || '0').split('.').map(Number); const x = p(a), y = p(b); for (let i = 0; i < 3; i++) { if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) < (y[i] || 0); } return false; };
  function extApi() { try { return window.chrome && window.chrome.runtime && typeof window.chrome.runtime.sendMessage === 'function' ? window.chrome.runtime : null; } catch (_) { return null; } }
  function extSend(msg, ms = 40000) {
    const rt = extApi();
    if (!rt || !EXT_ID) return Promise.reject(AppError(MSG_NO_EXT, 'NO_EXTENSION'));
    return new Promise((resolve, reject) => {
      let done = false; const fin = (f, v) => { if (done) return; done = true; clearTimeout(t); f(v); };
      const t = setTimeout(() => fin(reject, msg.op === 'hello' ? AppError(MSG_NO_EXT, 'NO_EXTENSION') : new C.CrError(C.MSG.timeout, 'TIMEOUT')), ms);
      try {
        rt.sendMessage(EXT_ID, msg, (resp) => {
          let le = null; try { le = rt.lastError; } catch (_) {}
          if (le || resp === undefined) return fin(reject, AppError(MSG_NO_EXT, 'NO_EXTENSION'));
          if (resp && resp.ok) fin(resolve, resp.value); else fin(reject, AppError(String((resp && resp.error) || 'Extension error'), 'EXT_ERROR'));
        });
      } catch (e) { fin(reject, AppError(MSG_NO_EXT, 'NO_EXTENSION')); }
    });
  }
  async function extCheck() {
    try {
      const v = await extSend({ op: 'hello' }, 4000);
      extState = { ok: true, checked: true, version: (v && v.version) || '', error: '' };
      if (verLt(extState.version, EXT_MIN)) extState = { ok: false, checked: true, version: extState.version, error: `Old extension version ${extState.version}. Please install version ${EXT_MIN} (download below) and remove the old one.` };
    } catch (e) { extState = { ok: false, checked: true, version: '', error: e.message }; }
    renderExtCard(); return extState;
  }
  // 2.0.22-beta: during a claims refresh, a channel with a Ready PC slot runs these ops in its slot (runner switches + checks channel ID)
  let crSlot = null;
  const slotSet = new Set();
  const slotOk = (id) => slotSet.has(id);
  // 2.0.23-beta: decide per channel BEFORE the work: slot (auto health check) or block. Helper only when slots are OFF / no runner on the online page.
  async function slotPrep(ids, names) {
    const blocks = [];
    for (const id of ids) {
      slotSet.delete(id);
      let r = { ok: false }; try { r = window.DPSlots && window.DPSlots.ensure ? await window.DPSlots.ensure(id) : r; } catch (_) {}
      if (r.ok) slotSet.add(id); else if (r.block) blocks.push(((names && names[id]) ? names[id] + ': ' : '') + r.block);
    }
    if (blocks.length) throw AppError(blocks.join(' | '), 'SLOT_BLOCK');
  }
  const extCmd = (op, args = {}, ms = 40000) => (crSlot ? window.DPSlots.ext(crSlot, { op, ...args }, ms) : extSend({ op, ...args }, ms));

  async function readChannel(channel, onStep) {
    const isLogin = (u) => /^https:\/\/accounts\.google\.com\//.test(u || '') && !/passive=|CheckCookie|SetSID|CheckConnection/i.test(u || '');
    let lastUrl = ''; let sawLogin = false;
    for (const au of [null, 0, 1, 2, 3, 4]) {
      const url = `${STUDIO}/channel/${channel.id}/videos` + (au === null ? '' : `?authuser=${au}`);
      try { await extCmd('nav', { url }, 60000); } catch (_) {}
      let cfg = null; let loginSince = 0; const end = Date.now() + 40000;
      while (Date.now() < end) {
        const u = await extCmd('href', {}, 10000).catch(() => ''); lastUrl = u;
        if (/^https:\/\/studio\.youtube\.com\//.test(u)) { cfg = await extCmd('cfg', {}, 10000).catch(() => null); if (cfg && cfg.key) break; loginSince = 0; }
        else if (isLogin(u)) {
          if (!loginSince) loginSince = Date.now();
          if (Date.now() - loginSince > 5000 && await extCmd('loginForm', {}, 8000).catch(() => false)) { sawLogin = true; break; }
        }
        else if (!u || /^(chrome-error|about:)/.test(u)) { if (Date.now() > end - 30000) break; }
        await sleep(800);
      }
      // Google sign-in page for the default account = Chrome is not signed in to Google at all: stop (no other authuser can work).
      if (sawLogin && au === null) throw new C.CrError(C.MSG.login, 'STUDIO_LOGIN');
      if (!cfg || !cfg.key) continue;
      if (cfg.ch && cfg.ch !== channel.id) continue;
      const call = (ep, body) => extCmd('call', { ep, body, key: cfg.key }, 40000).then((r) => r || { status: 0 }).catch((e) => ({ status: 0, error: String(e && e.message) }));
      try {
        const res = await C.fetchChannelClaims(call, cfg, channel, onStep, { pick: (vids) => pickByNotices(channel, au, vids, onStep) });
        return { key: 'chrome', claims: res.claims, via: 'api' };
      } catch (e) {
        if (e.code === 'STUDIO_LOGIN') throw new C.CrError(MSG_NOT_IN_CHROME, 'STUDIO_LOGIN');
        onStep && onStep({ phase: 'dom' });
        const claims = await domFallback(channel, au).catch(() => []);
        if (claims.length) return { key: 'chrome', claims, via: 'dom' };
        throw new C.CrError(C.MSG.changed, 'STUDIO_CHANGED');
      }
    }
    throw new C.CrError(MSG_NOT_IN_CHROME + (lastUrl ? ` [${String(lastUrl).slice(0, 80)}]` : ''), sawLogin ? 'STUDIO_LOGIN' : 'NO_ACCESS');
  }
  async function pickByNotices(channel, au, videos, onStep) {
    onStep && onStep({ phase: 'notices' });
    const rows = await scanRows(channel, au, 40);
    if (!rows.length) return null;
    const cells = rows.filter((r) => r.hasCell); const src = cells.length ? cells : rows;
    const ids = new Set(src.filter((r) => C.NOTICE_RE.test(r.restriction || '')).map((r) => r.videoId));
    if (!cells.length && !ids.size) return null;
    return videos.filter((v) => ids.has(v.videoId));
  }
  async function scanRows(channel, au, maxPages) {
    await extCmd('nav', { url: `${STUDIO}/channel/${channel.id}/videos/upload` + (au === null ? '' : `?authuser=${au}`) }, 60000);
    let rows = []; for (let k = 0; k < 12 && !rows.length; k++) { await sleep(1000); rows = await extCmd('dom', {}, 10000).catch(() => []) || []; }
    const all = [...rows];
    for (let page = 1; page < maxPages && rows.length; page++) {
      const moved = await extCmd('next', {}, 10000).catch(() => false);
      if (!moved) break; await sleep(2500);
      rows = await extCmd('dom', {}, 10000).catch(() => []) || []; all.push(...rows);
    }
    const seen = new Set(); return all.filter((r) => r && r.videoId && !seen.has(r.videoId) && seen.add(r.videoId));
  }
  async function domFallback(channel, au) {
    await extCmd('nav', { url: `${STUDIO}/channel/${channel.id}/videos/upload` + (au === null ? '' : `?authuser=${au}`) }, 60000);
    await sleep(4000);
    const all = [];
    for (let page = 0; page < 10; page++) {
      const rows = await extCmd('dom', {}, 10000).catch(() => []);
      all.push(...(rows || []));
      const moved = await extCmd('next', {}, 10000).catch(() => false);
      if (!moved) break; await sleep(2500);
    }
    return C.parseDomRows(all, channel);
  }
  async function refreshClaims(ids) {
    if (crRunning) throw AppError('A claims refresh is already running.', 'BUSY');
    const all = accountsList().youtube;
    const targets = ids && ids.length ? all.filter((c) => ids.includes(c.id)) : all;
    if (!targets.length) throw AppError('No YouTube channel connected. Go to Accounts and click Connect YouTube.', 'NOT_CONNECTED');
    await slotPrep(targets.map((c) => c.id));
    const allSlots = targets.every((c) => slotOk(c.id));
    const st = allSlots ? { ok: true } : await extCheck();
    if (!st.ok) { showExtCard(true); throw AppError(st.error || MSG_NO_EXT, 'NO_EXTENSION'); }
    crRunning = true; const errors = []; const n = targets.length;
    const prog = (p) => emit('copyright:progress', p);
    try {
      for (let i = 0; i < n; i++) {
        const ch = { id: targets[i].id, name: targets[i].title };
        const base = `Checking ${ch.name}… ${i + 1}/${n}`;
        prog({ running: true, i: i + 1, n, channel: ch.name, text: base });
        try {
          crSlot = slotOk(ch.id) ? ch.id : null;
          if (crSlot) { prog({ running: true, i: i + 1, n, channel: ch.name, text: base + ' · PC slot: channel switch + check' }); await window.DPSlots.ext(crSlot, { op: 'use' }); }
          const r = await readChannel(ch, (s) => {
            const extra = s.phase === 'videos' ? ` · ${s.found} videos found` : s.phase === 'claims' ? ` · video ${s.index}/${s.total}` : s.phase === 'dom' ? ' · Reading from the Studio page' : s.phase === 'notices' ? ' · Finding videos with notices' : s.phase === 'filtered' ? ` · ${s.total}/${s.all} videos have notices` : '';
            prog({ running: true, i: i + 1, n, channel: ch.name, text: base + extra });
          });
          crStore.applyRefresh({ ...ch, studioKey: r.key }, r.claims);
          if (r.via === 'dom') errors.push(`${ch.name}: company names were not available (read from the Studio page). Check the company in Studio and add it manually.`);
        } catch (e) {
          const m = (e && (e.userMessage || e.message)) || 'Unknown error';
          crStore.setChannelError(ch, m); errors.push(`${ch.name}: ${m}`);
          if (e && (e.code === 'SLOT_PAUSED' || /window band ki/.test(m))) break;
          if (e && e.code === 'NO_EXTENSION') { extState = { ...extState, ok: false, error: m }; renderExtCard(); break; }
        }
        if (crSlot) { await window.DPSlots.ext(crSlot, { op: 'bye' }, 15000).catch(() => {}); crSlot = null; }
        emit('copyright:update', crStore.view());
      }
    } finally {
      if (crSlot) { const x = crSlot; crSlot = null; window.DPSlots.ext(x, { op: 'bye' }, 15000).catch(() => {}); }
      extSend({ op: 'bye' }, 5000).catch(() => {});
      crRunning = false; prog({ running: false });
    }
    return { ...crStore.view(), errors };
  }
  function openGmail({ to, subject, body }) {
    const enc = encodeURIComponent; let b = String(body || '');
    const mk = (bb) => `https://mail.google.com/mail/?view=cm&fs=1&to=${enc(to || '')}&su=${enc(subject || '')}&body=${enc(bb)}`;
    let url = mk(b); let cut = false;
    while (url.length > 7500 && b.length > 200) { b = b.slice(0, Math.floor(b.length * 0.8)); cut = true; url = mk(b + '\n\n[...the full message is on your clipboard; paste it here]'); }
    H['clipboard:write'](String(body || '')).catch(() => {});
    const w = window.open(url, '_blank');
    if (!w) throw AppError('The browser blocked the Gmail tab (pop-up blocker). Allow pop-ups for this site and click again. The message is on your clipboard.', 'POPUP_BLOCKED');
    try { w.opener = null; } catch (_) {}
    return { cut };
  }
  // ---------- ST Digital (cms.stdigital.in) via the Helper extension 1.4.0 (user's own Chrome login, no password stored) ----------
  const STW = () => window.STText;
  const ST_EXT_MIN = '1.4.0';
  async function stCall() {
    const st = await extCheck();
    if (!st.ok) { showExtCard(true); throw AppError(st.error || MSG_NO_EXT, 'NO_EXTENSION'); }
    if (verLt(st.version, ST_EXT_MIN)) { showExtCard(true); throw AppError(`ST Digital needs the DualPost Studio Helper extension ${ST_EXT_MIN} (installed: ${st.version}). Download it from the setup card, remove the old one and Load unpacked again.`, 'EXT_OLD'); }
    return (method, path, body) => extSend({ op: 'st', method, path, body }, 60000).catch((e) => ({ status: 0, error: String((e && e.message) || e) }));
  }
  async function stRun(fn) {
    if (crRunning) throw AppError('A claims refresh is running. Please wait for it to finish.', 'BUSY');
    crRunning = true;
    try { emit('st:progress', { running: true, text: 'Connecting to your Chrome (DualPost Helper extension)…' }); return await fn(await stCall()); }
    finally { crRunning = false; emit('st:progress', { running: false }); }
  }
  const CRH = {
    'st:list': () => stRun(async (call) => { const docs = await STW().listAll(call); emit('copyright:update', crStore.stApply(docs, [])); return { docs }; }),
    'st:send': (items) => stRun(async (call) => { const r = await STW().sendMany(call, items || [], (p) => emit('st:progress', { running: true, ...p })); emit('copyright:update', crStore.stApply(r.docs, r.results)); return r; }),
    'st:open': () => { window.open(STW().CMS_URL, '_blank', 'noopener'); return true; },
    'copyright:stSet': (key, patch) => { const c = crStore.stSet(key, patch); emit('copyright:update', crStore.view()); return c; },
    'copyright:get': () => ({ ...crStore.view(), running: crRunning, ext: { ...extState } }),
    'copyright:refresh': (ids) => refreshClaims(ids),
    'copyright:addManual': (input) => { const c = crStore.addManual(input || {}); emit('copyright:update', crStore.view()); return c; },
    'copyright:importPaste': (textIn, channel) => { const r = crStore.importPaste(textIn, channel); emit('copyright:update', crStore.view()); return r; },
    'copyright:toggleReleased': (key) => { const c = crStore.toggleReleased(key); emit('copyright:update', crStore.view()); return c; },
    'copyright:removeReleased': (keys) => { const n = crStore.removeReleased(keys); emit('copyright:update', crStore.view()); return n; },
    'copyright:setEmail': (company, email) => { crStore.setEmail(company, email); return true; },
    'copyright:gmail': (o) => openGmail(o || {}),
    'copyright:remove': (key) => { crStore.remove(key); emit('copyright:update', crStore.view()); return true; },
    'copyright:extSetup': () => { showExtCard(true); return extCheck(); },
    'copyright:extStatus': () => extCheck(),
  };

  // Setup card / "Extension connected ✓" on the Copyright screen (Hinglish + English).
  let extCardForced = false;
  function showExtCard(force) { extCardForced = !!force || extCardForced; renderExtCard(); const el = document.getElementById('dpw-ext'); if (el && force) el.scrollIntoView({ block: 'nearest' }); }
  function renderExtCard() {
    const scr = document.getElementById('s-copyright'); if (!scr) return;
    let el = document.getElementById('dpw-ext');
    if (!el) {
      el = document.createElement('div'); el.id = 'dpw-ext'; el.className = 'x-card dpw-ext';
      const tools = scr.querySelector('.x-cr-tools'); if (tools) tools.insertAdjacentElement('afterend', el); else scr.prepend(el);
      el.addEventListener('click', (e) => {
        if (e.target.closest('[data-extcheck]')) { el.querySelector('[data-extcheck]').disabled = true; extCheck().then((s) => emit('toast', { text: s.ok ? 'Extension connected ✓' : 'Extension not found yet. Follow the steps, then click "Check again".', type: s.ok ? 'ok' : 'error' })); }
        if (e.target.closest('[data-exthide]')) { extCardForced = false; el.dataset.collapsed = '1'; renderExtCard(); }
        if (e.target.closest('[data-extshow]')) { el.dataset.collapsed = ''; extCardForced = true; renderExtCard(); }
      });
    }
    if (!extState.checked) { el.className = 'x-card dpw-ext'; el.innerHTML = '<span class="x-spin"></span> Checking for the DualPost Helper extension…'; return; }
    if (extState.ok && !extCardForced) {
      el.className = 'x-card dpw-ext dpw-ext--ok';
      el.innerHTML = `<b>Extension connected ✓</b> <span class="x-tiny">DualPost Studio Helper v${esc(extState.version)} · "Refresh claims" reads Studio in your Chrome (YouTube must be signed in there).</span> <button type="button" class="x-btn x-btn--sm" data-extshow>Setup steps</button>${verLt(extState.version, STUDIO_EXT_MIN) ? `<p class="x-warn">Update the Helper extension to ${STUDIO_EXT_MIN} for end screens, cards and community posts (download the ZIP below, remove the old one, Load unpacked again).</p>` : ''}`;
      return;
    }
    if (el.dataset.collapsed === '1' && !extState.ok) {
      el.className = 'x-card dpw-ext dpw-ext--warn';
      el.innerHTML = `<b>Chrome extension not connected.</b> <span class="x-tiny">Manual add / Paste still work.</span> <button type="button" class="x-btn x-btn--sm" data-extshow>Show setup</button> <button type="button" class="x-btn x-btn--sm" data-extcheck>Check again</button>`;
      return;
    }
    const chrome = !!extApi() || /Chrome\//.test(navigator.userAgent);
    el.className = 'x-card dpw-ext' + (extState.ok ? ' dpw-ext--ok' : ' dpw-ext--warn');
    el.innerHTML = `<div class="dpw-ext-h"><b>${extState.ok ? 'Extension connected ✓' : 'Chrome extension setup (one-time) · Ek baar ka setup'}</b>${extState.ok ? '' : ' <button type="button" class="x-btn x-btn--sm" data-exthide>Hide</button>'}</div>
      <p class="x-tiny">Claims "Refresh" ke liye <b>DualPost Studio Helper</b> extension chahiye. Ye aapke normal Chrome me, jahan YouTube already signed in hai, YouTube Studio se claims padhta hai. Koi password ya cookie bahar nahi jaata.<br>To read claims, install the <b>DualPost Studio Helper</b> extension in the Chrome where YouTube is signed in. Nothing leaves your computer.${chrome ? '' : '<br><b>Use Google Chrome (or Edge/Brave) on a computer; this does not work on phones or Firefox/Safari.</b>'}</p>
      <ol class="dpw-ext-steps">
        <li><a class="x-btn x-btn--sm x-btn--grad" href="dualpost-helper-extension.zip" download>⬇ Download extension (ZIP)</a> · ZIP download karo.</li>
        <li>ZIP ko <b>Extract / Unzip</b> karo (right-click → Extract All). A folder <code>dualpost-helper-extension</code> banega. · Extract the ZIP.</li>
        <li>Chrome me naya tab kholo aur type karo: <code style="user-select:all">chrome://extensions</code> · Open chrome://extensions.</li>
        <li>Upar right me <b>Developer mode</b> ON karo. · Turn on Developer mode (top right).</li>
        <li><b>Load unpacked</b> dabao aur extracted <code>dualpost-helper-extension</code> folder select karo (jisme <code>manifest.json</code> hai). · Click Load unpacked and select that folder.</li>
        <li>Is page ko <b>refresh</b> karo (F5), phir "Check again" dabao. · Refresh this page, then click Check again.</li>
      </ol>
      ${extState.error && !extState.ok && /Old extension/.test(extState.error) ? `<p class="x-err">${esc(extState.error)}</p>` : ''}
      <div class="x-actions" style="justify-content:flex-start"><button type="button" class="x-btn x-btn--sm" data-extcheck>↻ Check again</button>${extState.ok ? ' <button type="button" class="x-btn x-btn--sm" data-exthide>Hide steps</button>' : ''}</div>
      <p class="x-tiny">Manual "+ Add claim" aur "Paste" bina extension ke bhi kaam karte hain. · Manual add and Paste work without the extension.</p>`;
  }
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  // ---------- Channel Art (v1.6.5-web): channelBanners.insert, then verify / channels.update with the full brandingSettings ----------
  const BANNER_URL = 'https://www.googleapis.com/upload/youtube/v3/channelBanners/insert';
  async function applyBanner(o) {
    const chId = o.channelId; const bytes = o.bytes;
    if (!bytes || !bytes.length) throw AppError('No image selected.', 'NO_IMAGE');
    if (bytes.length > 6 * 1024 * 1024) throw AppError('The image is larger than 6 MB. Use "Fit to 2560x1440" to make it smaller.', 'TOO_BIG');
    const mime = o.mime === 'image/png' ? 'image/png' : 'image/jpeg';
    const blob = new Blob([bytes], { type: mime }); const notes = [];
    const ins = (withId) => yfetch(chId, 'POST', `${BANNER_URL}?${withId ? 'channelId=' + encodeURIComponent(chId) + '&' : ''}uploadType=media`, blob, { 'Content-Type': mime });
    let r;
    try { r = await ins(true); } catch (e) {
      if (!(e.reason === 'accountDelegationForbidden' || (e.status === 400 && /channelId/i.test(e.message)))) throw e;
      const me = await yfetch(chId, 'GET', `${API}/channels?part=id&mine=true`);
      if (!(me && me.items && me.items[0] && me.items[0].id === chId)) throw e;
      notes.push('channelId parameter refused; retried for the token\'s own channel');
      r = await ins(false);
    }
    const url = r && r.url; if (!url) throw AppError('YouTube did not return a banner URL.', 'NO_URL');
    // web tokens always carry the youtube scope (required at sign-in), so the verify / update step can run
    let g;
    try { g = await yfetch(chId, 'GET', `${API}/channels?part=brandingSettings&id=${encodeURIComponent(chId)}`); }
    catch (e) { if (e.status === 403) return { url, set: 'insert', verified: false, notes: notes.concat('could not read brandingSettings; insert sets the banner') }; throw e; }
    const item = g && g.items && g.items[0];
    if (!item) return { url, set: 'insert', verified: false, notes: notes.concat('channel not returned by channels.list') };
    const bs = item.brandingSettings || {};
    if (bs.image && bs.image.bannerExternalUrl === url) return { url, set: 'insert', verified: true, notes };
    try { await yfetch(chId, 'PUT', `${API}/channels?part=brandingSettings`, { id: chId, brandingSettings: { ...bs, image: { ...(bs.image || {}), bannerExternalUrl: url } } }); }
    catch (e) { if (e.status === 403 && /insufficient|forbidden/i.test((e.reason || '') + e.message)) return { url, set: 'insert', verified: false, notes: notes.concat('channels.update not permitted; insert sets the banner') }; throw e; }
    return { url, set: 'update', verified: true, notes };
  }

  // ---------- Gmail sender accounts (v1.6.5-web): separate GIS token (gmail.send + openid email), never mixed with YouTube ----------
  const MT = () => window.MailText;
  let gmail = ls.get('gmail', { accounts: [], from: '' }); // accounts: [{email, token, expiresAt, connectedAt}]
  const saveGmail = () => ls.set('gmail', gmail);
  function gmailList() { if (!gmail.accounts.some((a) => a.email === gmail.from)) gmail.from = gmail.accounts[0] ? gmail.accounts[0].email : ''; return { accounts: gmail.accounts.map((a) => ({ email: a.email, connectedAt: a.connectedAt })), from: gmail.from }; }
  async function gmailToken(hint, prompt) {
    await loadGis();
    const r = await requestToken({ prompt: prompt == null ? 'select_account' : prompt, hint, scopes: MT().SCOPES, need: [MT().SCOPES[0]] });
    let email = '';
    try { const u = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', { headers: { Authorization: 'Bearer ' + r.access_token } }); if (u.ok) email = (await u.json()).email || ''; } catch (_) {}
    if (!email) throw AppError('Could not read the Gmail address of this account. Try Connect Gmail again.', 'NO_EMAIL');
    return { email, token: r.access_token, expiresAt: Date.now() + (Number(r.expires_in) || 3600) * 1000 };
  }
  async function gmailConnect() {
    const t = await gmailToken('', 'select_account');
    const prev = gmail.accounts.find((a) => a.email === t.email) || {};
    gmail.accounts = gmail.accounts.filter((a) => a.email !== t.email).concat([{ ...t, connectedAt: prev.connectedAt || nowIso() }]);
    if (!gmail.from) gmail.from = t.email; saveGmail();
    return { email: t.email, ...gmailList() };
  }
  async function gmailSend(o) {
    const from = o.from || gmailList().from;
    const acc = gmail.accounts.find((a) => a.email === from);
    if (!acc) throw AppError('Connect a Gmail account first (Copyright > Email account > Connect Gmail).', 'NO_GMAIL', 'connect-gmail');
    const to = MT().parseAddressList(o.to); if (!to) throw AppError('Enter a valid email address (e.g. name@company.com).', 'BAD_TO');
    if (!String(o.subject || '').trim()) throw AppError('Enter a subject.', 'NO_SUBJECT');
    const raw = MT().rawFor({ from, to, subject: o.subject, body: o.body });
    for (let attempt = 0; attempt < 2; attempt++) {
      if (!acc.token || acc.expiresAt - Date.now() < 60 * 1000) {
        let t; try { t = await gmailToken(acc.email, ''); } catch (e) { if (e.code === 'POPUP_BLOCKED') throw AppError('Gmail sign-in needs a click: press Send again (or ↻ next to the email account).', 'AUTH', 'reconnect-gmail'); throw e; }
        if (t.email !== acc.email) throw AppError(`You signed in as ${t.email}, but this needs ${acc.email}.`, 'WRONG_ACCOUNT', 'reconnect-gmail');
        Object.assign(acc, t); saveGmail();
      }
      let r;
      try { r = await fetch(MT().SEND_URL, { method: 'POST', headers: { Authorization: 'Bearer ' + acc.token, 'Content-Type': 'application/json; charset=UTF-8' }, body: JSON.stringify({ raw }) }); }
      catch (e) { throw AppError('Internet connection problem. Check your connection and try again.', 'NETWORK', 'retry'); }
      if (r.status === 401 && attempt === 0) { acc.expiresAt = 0; continue; }
      let data = null; try { data = await r.json(); } catch (_) {}
      if (!r.ok) { const f = MT().gmailError(r.status, data); throw AppError(f.message, f.code, f.action); }
      const res = { id: data && data.id, threadId: data && data.threadId, at: nowIso(), from, to: to.join(', '), subject: String(o.subject).trim() };
      if (Array.isArray(o.keys) && o.keys.length) { crStore.logEmail(o.keys, res); emit('copyright:update', crStore.view()); }
      return res;
    }
    throw AppError('Gmail login has expired. Click ↻ next to the email account.', 'AUTH', 'reconnect-gmail');
  }

  // ---------- 1.7.0-web: channel uploads, reuse details, artists, playlists, tag suggestions ----------
  const ytIdOf = (s) => { const v = String(s || '').trim(); if (/^[A-Za-z0-9_-]{11}$/.test(v)) return v; const m = v.match(/(?:youtu\.be\/|[?&]v=|\/shorts\/|\/live\/|\/embed\/|studio\.youtube\.com\/video\/)([A-Za-z0-9_-]{11})/); return m ? m[1] : ''; };
  const plIdOf = (s) => { const v = String(s || '').trim(); const m = v.match(/[?&]list=([A-Za-z0-9_-]{10,})/); if (m) return m[1]; return /^(PL|UU|OL|FL|LL)[A-Za-z0-9_-]{10,}$/.test(v) ? v : ''; };
  const thumbOf = (th) => { th = th || {}; return (th.medium || th.high || th.default || {}).url || ''; };
  function videoOut(v) {
    const sn = v.snippet || {}; const st = v.status || {};
    return { id: v.id, title: sn.title || '', description: sn.description || '', tags: sn.tags || [], categoryId: sn.categoryId || '', thumb: thumbOf(sn.thumbnails), publishedAt: sn.publishedAt || '',
      defaultLanguage: sn.defaultLanguage || '', defaultAudioLanguage: sn.defaultAudioLanguage || '', madeForKids: !!st.selfDeclaredMadeForKids, privacy: st.privacyStatus || '', channelId: sn.channelId || '', channelTitle: sn.channelTitle || '' };
  }
  const uploadsCache = new Map(); // chId -> { at, list }
  async function videosById(chId, ids) {
    const out = [];
    for (let i = 0; i < ids.length; i += 50) {
      const r = await yfetch(chId, 'GET', `${API}/videos?part=snippet,status&id=${ids.slice(i, i + 50).map(encodeURIComponent).join(',')}`);
      for (const v of r.items || []) out.push(videoOut(v));
    }
    return out;
  }
  async function recentUploads(chId, o = {}) {
    const max = Math.max(10, Math.min(200, Number(o.max) || 100));
    const c = uploadsCache.get(chId);
    if (c && !o.fresh && Date.now() - c.at < 5 * 60 * 1000 && c.list.length >= Math.min(max, c.total)) return c.list.slice(0, max);
    const ch = await yfetch(chId, 'GET', `${API}/channels?part=contentDetails&id=${encodeURIComponent(chId)}`);
    const up = ch.items && ch.items[0] && ch.items[0].contentDetails && ch.items[0].contentDetails.relatedPlaylists && ch.items[0].contentDetails.relatedPlaylists.uploads;
    if (!up) return [];
    const ids = []; let pageToken = ''; let total = 0;
    do {
      const j = await yfetch(chId, 'GET', `${API}/playlistItems?part=contentDetails&maxResults=50&playlistId=${encodeURIComponent(up)}${pageToken ? '&pageToken=' + encodeURIComponent(pageToken) : ''}`);
      total = (j.pageInfo && j.pageInfo.totalResults) || 0;
      for (const it of j.items || []) if (it.contentDetails && it.contentDetails.videoId) ids.push(it.contentDetails.videoId);
      pageToken = j.nextPageToken;
    } while (pageToken && ids.length < max);
    const list = await videosById(chId, ids.slice(0, max));
    const order = new Map(ids.map((id, i) => [id, i])); list.sort((a, b) => order.get(a.id) - order.get(b.id));
    uploadsCache.set(chId, { at: Date.now(), list, total: Math.min(total || list.length, max) });
    return list;
  }
  // any connected channel's token can read public data (video / channel lookups)
  const anyCh = (chId) => (chId && store.accounts.some((a) => a.id === chId) ? chId : (store.accounts[0] && store.accounts[0].id));
  async function videoInfo(chId, input) {
    const id = ytIdOf(input); if (!id) throw AppError('Not a YouTube video link or ID.', 'BAD_LINK');
    const l = await videosById(anyCh(chId), [id]);
    if (!l[0]) throw AppError('Video not found (private videos of other channels cannot be read).', 'NOT_FOUND');
    return l[0];
  }
  // full details for "Reuse details": the video + the playlists of this channel that contain it
  async function reuseDetails(chId, videoId) {
    const v = (await videosById(chId, [videoId]))[0];
    if (!v) throw AppError('Video not found on this channel.', 'NOT_FOUND');
    const playlists = [];
    try {
      const pls = await listPlaylists(chId);
      for (const p of pls.slice(0, 30)) {
        try { const j = await yfetch(chId, 'GET', `${API}/playlistItems?part=id&maxResults=1&playlistId=${encodeURIComponent(p.id)}&videoId=${encodeURIComponent(videoId)}`); if (j.items && j.items.length) playlists.push(p); } catch (_) {}
      }
    } catch (_) {}
    return { ...v, playlists };
  }
  async function createPlaylist(chId, o) {
    const title = String((o && o.title) || '').trim().slice(0, 150); if (!title) throw AppError('Enter a playlist name.', 'NO_TITLE');
    const privacy = ['public', 'unlisted', 'private'].includes(o.privacy) ? o.privacy : 'public';
    const r = await yfetch(chId, 'POST', `${API}/playlists?part=snippet,status`, { snippet: { title, description: String(o.description || '').slice(0, 5000) }, status: { privacyStatus: privacy } });
    return { id: r.id, title: (r.snippet && r.snippet.title) || title };
  }
  async function playlistInfo(chId, input) {
    const id = plIdOf(input); if (!id) throw AppError('Not a YouTube playlist link or ID.', 'BAD_LINK');
    const r = await yfetch(anyCh(chId), 'GET', `${API}/playlists?part=snippet&id=${encodeURIComponent(id)}`);
    const p = r.items && r.items[0]; if (!p) throw AppError('Playlist not found (private playlists of other channels cannot be read).', 'NOT_FOUND');
    return { id: p.id, title: p.snippet.title, thumb: thumbOf(p.snippet.thumbnails) };
  }
  async function suggestTags(chId) {
    const list = await recentUploads(chId, { max: 50 });
    const count = new Map(); const label = new Map();
    for (const v of list) for (const t of v.tags || []) { const k = t.toLowerCase().trim(); if (!k) continue; count.set(k, (count.get(k) || 0) + 1); if (!label.has(k)) label.set(k, t.trim()); }
    return [...count.entries()].sort((a, b) => b[1] - a[1]).slice(0, 40).map(([k, n]) => ({ tag: label.get(k), count: n }));
  }
  function channelOut(c) {
    const sn = c.snippet || {}; const handle = String(sn.customUrl || '').replace(/^@?/, '@');
    return { id: c.id, name: sn.title || '', handle: sn.customUrl ? handle : '', avatar: thumbOf(sn.thumbnails), subs: c.statistics && !c.statistics.hiddenSubscriberCount ? Number(c.statistics.subscriberCount) || 0 : null };
  }
  async function findArtist(chId, q) {
    q = String(q || '').trim(); if (!q) return [];
    const ch = anyCh(chId); if (!ch) throw AppError('Connect a YouTube channel first (Accounts).', 'NOT_CONNECTED');
    const hm = q.match(/(?:youtube\.com\/)?(@[\w.\-·]{3,})/) || (/^@/.test(q) ? [q, q] : null);
    if (hm) {
      const r = await yfetch(ch, 'GET', `${API}/channels?part=snippet,statistics&forHandle=${encodeURIComponent(hm[1])}`);
      return (r.items || []).map(channelOut);
    }
    const cm = q.match(/(UC[\w-]{22})/);
    if (cm) { const r = await yfetch(ch, 'GET', `${API}/channels?part=snippet,statistics&id=${cm[1]}`); return (r.items || []).map(channelOut); }
    const s = await yfetch(ch, 'GET', `${API}/search?part=snippet&type=channel&maxResults=5&q=${encodeURIComponent(q)}`);
    const ids = (s.items || []).map((i) => i.id && i.id.channelId).filter(Boolean);
    if (!ids.length) return [];
    const r = await yfetch(ch, 'GET', `${API}/channels?part=snippet,statistics&id=${ids.join(',')}`);
    const by = new Map((r.items || []).map((c) => [c.id, channelOut(c)]));
    return ids.map((id) => by.get(id)).filter(Boolean);
  }
  const artists = { list: ls.get('artists', []) };
  function artistSave(a) {
    if (!a || !a.name) throw AppError('Artist name is empty.');
    const key = (x) => x.id || x.handle || x.name.toLowerCase();
    artists.list = [{ id: a.id || '', name: String(a.name).slice(0, 100), handle: a.handle || '', avatar: a.avatar || '', subs: a.subs == null ? null : a.subs, role: a.role || 'Singer', at: nowIso() }, ...artists.list.filter((x) => key(x) !== key(a))].slice(0, 200);
    ls.set('artists', artists.list); return artists.list;
  }
  function artistRemove(k) { artists.list = artists.list.filter((x) => (x.id || x.handle || x.name.toLowerCase()) !== k); ls.set('artists', artists.list); return artists.list; }

  // ---------- 1.7.0-web: YouTube Studio steps (end screen, cards, community post) through the Helper extension 1.5.0 ----------
  // There is no public API for these. Each step is stored on the job (job.studio[]) and runs after the upload, in the user's own
  // signed-in Chrome, via the extension. "Still processing" -> retried every 5 minutes (up to 3 hours). Keep this tab open.
  const STUDIO_EXT_MIN = '1.8.2';
  const STUDIO_LABEL = { rights: 'Rights management', monetize: 'Monetization', endscreen: 'End screen', cards: 'Cards', community: 'Community post' };
  // existing videos ("Fix Ads off"): job-like entries { id, title, yt: { channelId, videoId }, studio: [] } run by the same queue
  const fixes = { list: ls.get('studioFix', []) };
  const saveFixes = () => ls.set('studioFix', fixes.list);
  const MSG_EXT_OLD = `Update the DualPost Studio Helper extension to ${STUDIO_EXT_MIN} (Copyright > Chrome extension setup: download the ZIP, remove the old one, Load unpacked again).`;
  let studioBusy = false; let studioTimer = null;
  function newStep(s) { return { id: 's' + uid(), type: s.type, config: s.config || {}, status: 'pending', error: null, attempts: 0, nextAt: null, doneAt: null }; }
  function studioArm(job) {
    if (!job.studio || !job.studio.length || !job.yt.videoId) return;
    const base = Date.now();
    for (const s of job.studio) {
      if (s.status !== 'pending' || s.nextAt) continue;
      if (s.type === 'community') s.nextAt = new Date(job.publishAt && new Date(job.publishAt).getTime() > base ? new Date(job.publishAt).getTime() + 2 * 60 * 1000 : base + 60 * 1000).toISOString();
      else s.nextAt = new Date(base + 20 * 1000).toISOString(); // 1.7.3: first try 20 s after upload (Rights management is open before processing ends)
    }
    saveJobs(); studioKick(5000);
  }
  function studioKick(ms) { clearTimeout(studioTimer); studioTimer = setTimeout(() => studioTick().catch((e) => console.warn(e)), ms == null ? 30000 : ms); }
  function studioSaved(job) { if (job.fix) { saveFixes(); emit('studiofix:update', fixes.list); } else { saveJobs(); emit('job:update', job); } }
  const findStudioOwner = (id) => getJob(id) || fixes.list.find((f) => f.id === id);
  function studioPending() {
    const now = Date.now(); const out = [];
    for (const j of [...store.jobs, ...fixes.list]) if (j.yt && j.yt.videoId && Array.isArray(j.studio)) for (const s of j.studio) {
      if (s.status !== 'pending' || (s.nextAt && new Date(s.nextAt).getTime() > now)) continue;
      // 1.7.2: Monetization only after Rights management is really saved (Studio keeps Ads off while Rights is unsaved)
      const rights = s.type === 'monetize' && j.studio.find((x) => x.type === 'rights');
      if (rights && ['pending', 'paused', 'needs_login', 'needs_channel'].includes(rights.status)) continue;
      if (rights && rights.status === 'failed') { Object.assign(s, { status: 'failed', error: 'Waiting on Rights management, which failed. Fix Rights, then Retry Studio setup.' }); continue; }
      out.push([j, s]);
    }
    return out;
  }
  let studioStopped = false; let studioLastCh = '';
  async function studioTick() {
    if (studioBusy) return studioKick();
    const todo = studioPending();
    const any = [...store.jobs, ...fixes.list].some((j) => Array.isArray(j.studio) && j.studio.some((s) => s.status === 'pending'));
    if (!todo.length) { if (any) studioKick(); return; }
    // 2.0.13: one channel at a time: all pending steps of a channel together (stable order), then the next channel
    const chOrder = []; for (const [j] of todo) if (!chOrder.includes(j.yt.channelId)) chOrder.push(j.yt.channelId);
    todo.sort((a, b) => chOrder.indexOf(a[0].yt.channelId) - chOrder.indexOf(b[0].yt.channelId));
    studioBusy = true; studioStopped = false;
    try {
      let st = null;
      try { const v = await extSend({ op: 'hello' }, 4000); st = { ok: true, version: (v && v.version) || '' }; } catch (e) { st = { ok: false, error: e.message }; }
      for (const [job, s] of todo) {
        if (!st.ok || verLt(st.version, STUDIO_EXT_MIN)) {
          s.error = st.ok ? MSG_EXT_OLD : 'Waiting for the DualPost Studio Helper extension 1.9.3 in this Chrome (Copyright > Chrome extension setup).';
          s.nextAt = new Date(Date.now() + 5 * 60 * 1000).toISOString(); s.attempts += 1;
          if (s.attempts > 288) { s.status = 'failed'; }
          continue;
        }
        if (studioStopped) break;
        if (s.status !== 'pending') continue; // set needs_login / needs_channel by an earlier step of this channel
        if (studioLastCh && studioLastCh !== job.yt.channelId) { await new Promise((z) => setTimeout(z, 20000 + Math.floor(Math.random() * 40000))); if (studioStopped) break; }
        studioLastCh = job.yt.channelId;
        await studioRunStep(job, s);
        studioSaved(job);
      }
    } finally { studioBusy = false; saveJobs(); saveFixes(); for (const [job] of todo) studioSaved(job); studioKick(); }
  }
  function stepMessage(job, s) {
    const op = 'studio-' + s.type;
    let config = s.config;
    if (s.type === 'community') config = { ...s.config, text: communityText(job, s.config) };
    if (s.type === 'rights') config = { ...rightsConfig(job, s.config), title: job.title };
    if (s.type === 'monetize') config = { ...(s.config || {}), title: job.title };
    const acc = store.accounts.find((a) => a.id === job.yt.channelId); // 1.8.0: the Helper matches the channel row by ID, then @handle, then this name
    if (acc && config && typeof config === 'object') config = { ...config, chName: acc.title || '', chHandle: acc.handle || '', email: acc.email || '' };
    return { op, type: op, channelId: job.yt.channelId, videoId: job.yt.videoId, config };
  }
  // Rights management (Content ID / CMS channels): Song defaults to the title, Custom ID defaults to the uploaded video's ID
  function rightsConfig(job, c) {
    c = c || {};
    return { ownership: c.ownership === 'territories' ? 'territories' : 'global', territories: c.territories || '', assetType: c.assetType || 'music_video',
      song: String(c.song || '').trim() || job.title, customId: c.customIdAuto === false ? String(c.customId || '').trim() : job.yt.videoId,
      artists: (c.artists || []).filter(Boolean), label: c.label || '', genres: (c.genres || []).filter(Boolean), isrc: c.isrc || '', upc: c.upc || '', grid: c.grid || '', releaseDate: c.releaseDate || '' };
  }
  async function readRights(chId, videoId, opt) {
    // 1) saved in this app: the rights step of an earlier upload of that video
    const j = store.jobs.find((x) => x.yt && x.yt.videoId === videoId && Array.isArray(x.studio) && x.studio.some((s) => s.type === 'rights'));
    if (j) { const s = j.studio.find((x) => x.type === 'rights'); return { source: 'app', rights: { ...s.config } }; }
    // 1b) 1.9.5: same channel's latest rights (artists / label are usually the same) - never opens Studio
    const jc = [...store.jobs].reverse().find((x) => x.yt && x.yt.channelId === chId && Array.isArray(x.studio) && x.studio.some((s) => s.type === 'rights'));
    if (jc && !(opt && opt.studio)) { const s = jc.studio.find((x) => x.type === 'rights'); return { source: 'channel', rights: { ...s.config } }; }
    // 2) read from YouTube Studio through the Helper extension: ONLY when the user asked for it (1.9.5; before, Reuse details opened Studio by itself)
    if (!(opt && opt.studio)) return { source: 'none', rights: null, canStudio: true };
    // 2) read from YouTube Studio through the Helper extension
    const rr = { op: 'studio-rights-read', type: 'studio-rights-read', channelId: chId, videoId, config: {} };
    try { await slotPrep([chId]); } catch (e) { return { source: 'none', rights: null, error: e.message }; }
    if (!slotOk(chId)) { const st = await extStatus(); if (!st.studio) return { source: 'none', rights: null, error: st.ok ? MSG_EXT_OLD : 'Helper extension not connected.' }; }
    let r; try { r = slotOk(chId) ? await window.DPSlots.runStep(rr) : await extSend(rr, 180000); } catch (e) { r = { ok: false, error: e.message }; }
    if (r && r.ok && r.rights) return { source: 'studio', rights: { ...r.rights, customIdAuto: !r.rights.customId || r.rights.customId === videoId } };
    return { source: 'none', rights: null, error: (r && r.error) || 'Not found' };
  }
  function communityText(job, c) {
    const link = `https://youtu.be/${job.yt.videoId}`;
    const t = String((c && c.text) || '').trim() || `New video: ${job.title}`;
    return t.includes(link) ? t : `${t}\n${link}`;
  }
  async function studioRunStep(job, s) {
    s.attempts += 1; s.lastTry = nowIso();
    if (s.type === 'rights' && !rightsConfig(job, s.config).artists.length) { Object.assign(s, { status: 'failed', error: 'Artists are required by Rights management. Add them in Settings > Studio setup (default artists) or with © Rights on the video, then Retry Studio setup.' }); return; }
    let r;
    // 2.0.14-beta: Channel Slots: a channel with a READY slot runs in its own Chrome profile through the local Slot Runner (no switching)
    try { await slotPrep([job.yt.channelId]); } catch (e) { Object.assign(s, { status: 'paused', error: e.message.slice(0, 400) }); return; }
    const viaSlot = slotOk(job.yt.channelId);
    try { r = viaSlot ? await window.DPSlots.runStep(stepMessage(job, s)) : await extSend(stepMessage(job, s), 240000); }
    catch (e) { r = { ok: false, error: e.message }; }
    // 2.0.9: the user closed the Helper window = stop this step and every other waiting Studio step (no new window opens); Retry restarts
    if (r && r.stopped) { // 2.0.13: Helper window closed = paused (not failed); Run all pending / Retry resumes
      for (const j of [...store.jobs, ...fixes.list]) for (const x of j.studio || []) if (x === s || x.status === 'pending') Object.assign(x, { status: 'paused', error: String(r.error || 'Paused').slice(0, 400) });
      studioStopped = true; studioLastCh = ''; return;
    }
    if (r && (r.needs === 'login' || r.needs === 'channel')) { // 2.0.13: account / channel problem: every waiting step of this channel gets the same status
      const acc = store.accounts.find((a) => a.id === job.yt.channelId) || {};
      const st = r.needs === 'login' ? 'needs_login' : 'needs_channel';
      const e = `${acc.title || job.yt.channelId}${acc.email ? ' (' + acc.email + ')' : ''}: ${String(r.error || '').slice(0, 350)}`;
      for (const j of [...store.jobs, ...fixes.list]) if (j.yt && j.yt.channelId === job.yt.channelId) for (const x of j.studio || []) if (x === s || x.status === 'pending') Object.assign(x, { status: st, error: e });
      return;
    }
    if (r && r.ok) {
      Object.assign(s, { status: 'done', error: null, doneAt: nowIso(), note: r.note || null, result: r.result || null });
      // 1.9.8: Rights saved with policy "Monetize" (green Policy preview) = monetization is on; mark the Monetization step done
      if (s.type === 'rights' && r.monetized) { const m = (job.studio || []).find((x) => x.type === 'monetize' && x.status !== 'done'); if (m) Object.assign(m, { status: 'done', error: null, doneAt: nowIso(), note: 'Confirmed in Rights management (Policy preview: Monetize)', result: { monetization: 'On (upload policy)' } }); }
      return;
    }
    // 1.9.4: Studio sometimes keeps a greyed Save visible after a good Save ("still shows unsaved changes" / "Save button not found").
    // Read Rights management back; when Song + Artists are there, it is saved.
    if (s.type === 'rights' && r && /unsaved changes|save button was not found|did not keep rights/i.test(String(r.error || ''))) {
      try {
        const rbm = { op: 'studio-rights-read', type: 'studio-rights-read', channelId: job.yt.channelId, videoId: job.yt.videoId, config: {} }; const rb = slotOk(job.yt.channelId) ? await window.DPSlots.runStep(rbm) : await extSend(rbm, 180000);
        if (rb && rb.ok && rb.rights && (rb.rights.artists || []).length && String(rb.rights.song || '').trim()) { Object.assign(s, { status: 'done', error: null, doneAt: nowIso(), note: 'Verified in Studio: ' + rb.rights.artists.join(', ') }); return; }
      } catch (_) {}
    }
    if (r && r.processing && s.attempts < 180) { Object.assign(s, { error: 'YouTube is still processing the video. Retrying in 1 minute.', nextAt: new Date(Date.now() + 60 * 1000).toISOString() }); return; }
    const msg = (r && (r.error || (r.processing && 'Video was still processing after 3 hours.'))) || 'Unknown error';
    if (r && r.retry && s.attempts < 4) { Object.assign(s, { error: msg + ' (will retry)', nextAt: new Date(Date.now() + 5 * 60 * 1000).toISOString() }); return; }
    Object.assign(s, { status: 'failed', error: String(msg).slice(0, 400) + (r && r.step ? ` [step: ${r.step}]` : '') });
  }
  function studioAdd(jobId, steps) {
    const j = getJob(jobId); if (!j) throw AppError('Upload not found.');
    if (!j.yt.videoId) throw AppError('This video has no YouTube ID yet.');
    j.studio = (j.studio || []).filter((s) => !(s.status !== 'done' && (steps || []).some((n) => n.type === s.type && n.type !== 'community')));
    for (const n of steps || []) if (STUDIO_LABEL[n.type]) j.studio.push(newStep(n));
    studioArm(j); emit('job:update', j); return j;
  }
  const STUDIO_RESUME = ['failed', 'paused', 'needs_login', 'needs_channel'];
  // 2.0.13: "Run all pending": every paused / needs_login / needs_channel step of every video back to pending (done steps are kept, so it resumes where it stopped)
  function studioRunAll() {
    let n = 0;
    for (const j of [...store.jobs, ...fixes.list]) { let ch = false; for (const s of j.studio || []) if (['paused', 'needs_login', 'needs_channel'].includes(s.status)) { Object.assign(s, { status: 'pending', error: null, attempts: 0, nextAt: new Date().toISOString() }); n += 1; ch = true; } if (ch) studioSaved(j); }
    studioLastCh = ''; studioKick(500); return { resumed: n };
  }
  function studioRetry(jobId, stepId) {
    const j = findStudioOwner(jobId); if (!j) throw AppError('Upload not found.');
    for (const s of j.studio || []) if ((!stepId || s.id === stepId) && STUDIO_RESUME.includes(s.status)) Object.assign(s, { status: 'pending', error: null, attempts: 0, nextAt: new Date().toISOString() });
    studioSaved(j); studioKick(500); return j;
  }
  // "Fix Ads off for existing videos": one entry per video, Studio setup steps run by the same queue (no wait: already processed)
  function fixAdd(o) {
    const ch = o.channelId; if (!store.accounts.some((a) => a.id === ch)) throw AppError('Choose a connected YouTube channel.', 'NOT_CONNECTED');
    const added = [];
    for (const v of o.videos || []) {
      if (!/^[\w-]{11}$/.test(v.id || '')) continue;
      const steps = (o.steps || []).filter((x) => STUDIO_LABEL[x.type]).map(newStep);
      steps.forEach((s, i) => { s.nextAt = new Date(Date.now() + 2000 + i * 1000).toISOString(); });
      const old = fixes.list.find((f) => f.yt.videoId === v.id);
      if (old) { old.studio = steps; old.updatedAt = nowIso(); added.push(old); continue; }
      const e = { id: 'fx' + uid(), fix: true, createdAt: nowIso(), title: String(v.title || v.id), yt: { channelId: ch, videoId: v.id }, studio: steps };
      fixes.list.unshift(e); added.push(e);
    }
    fixes.list = fixes.list.slice(0, 500); saveFixes(); emit('studiofix:update', fixes.list); studioKick(1500);
    return { added: added.length, list: fixes.list };
  }
  function studioRemove(jobId, stepId) { const j = getJob(jobId); if (!j) return null; j.studio = (j.studio || []).filter((s) => s.id !== stepId); saveJobs(); emit('job:update', j); return j; }
  async function extStatus() {
    try { const v = await extSend({ op: 'hello' }, 4000); const version = (v && v.version) || ''; return { ok: true, version, studio: !verLt(version, STUDIO_EXT_MIN), min: STUDIO_EXT_MIN }; }
    catch (e) { return { ok: false, version: '', studio: false, min: STUDIO_EXT_MIN, error: e.message }; }
  }
  // Community page: post now on one or more channels
  const community = { log: ls.get('community', []) };
  async function communityPost(o) {
    const ids = (o.channelIds || []).filter((id) => store.accounts.some((a) => a.id === id));
    if (!ids.length) throw AppError('Choose at least one YouTube channel.', 'NO_CHANNEL');
    const text = String(o.text || '').trim();
    const poll = (o.poll || []).map((x) => String(x || '').trim()).filter(Boolean);
    if (o.poll && o.poll.length && (poll.length < 2 || poll.length > 5)) throw AppError('A poll needs 2 to 5 options.', 'BAD_POLL');
    if (!text && !(o.images || []).length && !poll.length && !o.videoId) throw AppError('Write something or link a video to post.', 'EMPTY');
    if ((o.images || []).length && poll.length) throw AppError('A post can have images or a poll, not both.', 'BAD_POST');
    emit('community:progress', { running: true, text: 'Channel slot check ho raha…' });
    try { await slotPrep(ids); } catch (e) { emit('community:progress', { running: false }); throw e; }
    if (!ids.every(slotOk)) { // 2.0.22-beta: channels with a Ready PC slot do not need the Helper
      const st = await extStatus();
      if (!st.ok) throw AppError('The DualPost Studio Helper extension is not connected. Install it (Copyright > Chrome extension setup), then try again.', 'NO_EXTENSION');
      if (!st.studio) throw AppError(MSG_EXT_OLD, 'EXT_OLD');
    }
    let full = text; if (o.videoId && !full.includes(o.videoId)) full = (full + '\n' + `https://youtu.be/${o.videoId}`).trim();
    const results = [];
    for (const id of ids) {
      const acc = store.accounts.find((a) => a.id === id);
      emit('community:progress', { running: true, text: slotOk(id) ? `${acc.title}: channel switch + post + check (PC slot)…` : `Posting on ${acc.title}…` });
      let r;
      try {
        const cm = { op: 'studio-community', type: 'studio-community', channelId: id, config: { text: full, images: o.images || [], poll, chName: acc.title || '', chHandle: acc.handle || '' } };
        r = slotOk(id) ? await window.DPSlots.runStep(cm) : await extSend(cm, 240000);
      }
      catch (e) { r = { ok: false, error: e.message }; }
      const row = { id: uid(), at: nowIso(), channelId: id, channelTitle: acc.title, text: full.slice(0, 300), images: (o.images || []).length, poll: poll.length, ok: !!(r && r.ok), error: r && !r.ok ? String(r.error || 'Failed') + (r.step ? ` [step: ${r.step}]` : '') : null, url: (r && r.url) || `https://www.youtube.com/channel/${id}/posts` };
      results.push(row);
    }
    emit('community:progress', { running: false });
    community.log = [...results, ...community.log].slice(0, 100); ls.set('community', community.log);
    return { results, log: community.log };
  }

  // 2.0.2: Channel Art through YouTube Studio (Helper 1.8.2): verified channel switch, Customization > Branding > Banner image,
  // Upload/Change, crop Done, Publish, read back. The API path (banner:apply) stays as the fallback option.
  async function bannerStudio(o) {
    const id = String((o && o.channelId) || ''); const acc = store.accounts.find((a) => a.id === id);
    if (!acc) throw AppError('Choose a YouTube channel.', 'NO_CHANNEL');
    await slotPrep([id]);
    if (!slotOk(id)) {
      const st = await extStatus();
      if (!st.ok) throw AppError('The DualPost Studio Helper extension is not connected. Install it (Copyright > Chrome extension setup), then try again, or choose "YouTube API".', 'NO_EXTENSION');
      if (!st.studio) throw AppError(MSG_EXT_OLD, 'EXT_OLD');
    }
    const b64 = String(o.dataUrl || '').replace(/^data:[^,]*;base64,/, '');
    if (!b64) throw AppError('Choose an image first.', 'NO_IMAGE');
    const image = `data:${o.mime === 'image/png' ? 'image/png' : 'image/jpeg'};base64,${b64}`;
    let r;
    try {
      const bm = { op: 'studio-banner', type: 'studio-banner', channelId: id, config: { image, fileName: o.name || 'banner.jpg', chName: acc.title || '', chHandle: acc.handle || '' } };
      r = slotOk(id) ? await window.DPSlots.runStep(bm) : await extSend(bm, 300000);
    }
    catch (e) { throw AppError(e.message, e.code || 'EXT_ERROR'); }
    if (!r || !r.ok) throw AppError(String((r && r.error) || 'Studio banner failed') + (r && r.step ? ` [step: ${r.step}]` : ''), r && /switch channel|verify channel/.test(r.step || '') ? 'WRONG_CHANNEL' : 'STUDIO_BANNER');
    return { set: 'studio', verified: !!r.verified, notes: r.note ? [r.note] : [], url: r.url || '' };
  }

  // 1.9.4: scheduled community posts (posted from this tab at the time; keep DualPost open)
  let cmSched = ls.get('cmSched', []);
  const cmSave = () => ls.set('cmSched', cmSched);
  function cmSchedule(o) {
    const when = new Date(o.when).getTime();
    if (!when || when < Date.now() + 30 * 1000) throw AppError('Choose a time in the future for the scheduled post.', 'BAD_TIME');
    const ids = (o.channelIds || []).filter((id) => store.accounts.some((a) => a.id === id));
    if (!ids.length) throw AppError('Choose at least one YouTube channel.', 'NO_CHANNEL');
    if (!String(o.text || '').trim() && !(o.images || []).length && !o.videoId && !(o.poll || []).filter(Boolean).length) throw AppError('Write something or link a video to post.', 'EMPTY');
    const item = { id: uid(), when: new Date(when).toISOString(), o: { channelIds: ids, text: o.text || '', images: o.images || [], videoId: o.videoId || '', poll: o.poll || [] }, created: nowIso() };
    cmSched = [...cmSched, item].sort((a, b) => new Date(a.when) - new Date(b.when));
    try { localStorage.setItem(LS + 'cmSched', JSON.stringify(cmSched)); } catch (e) { cmSched = cmSched.filter((x) => x.id !== item.id); throw AppError('Images are too large to keep for a scheduled post. Use fewer or smaller images.', 'STORAGE'); }
    emit('community:sched', cmSched); return cmSched;
  }
  let cmBusy = false;
  async function cmTick() {
    if (cmBusy) return; const due = cmSched.find((x) => new Date(x.when).getTime() <= Date.now()); if (!due) return;
    cmBusy = true;
    try { await communityPost(due.o); } catch (e) { community.log = [{ id: uid(), at: nowIso(), channelId: '', channelTitle: 'Scheduled post', text: String(due.o.text || '').slice(0, 300), images: 0, poll: 0, ok: false, error: e.message, url: 'https://studio.youtube.com' }, ...community.log].slice(0, 100); ls.set('community', community.log); }
    finally { cmSched = cmSched.filter((x) => x.id !== due.id); cmSave(); cmBusy = false; emit('community:sched', cmSched); emit('community:done', community.log); }
  }
  setInterval(() => cmTick().catch(() => {}), 30000); setTimeout(() => cmTick().catch(() => {}), 8000);
  // ---------- IPC table ----------
  const H = {
    'app:info': () => ({ version: VERSION, platform: 'web', userData: 'This browser (local storage on this device)', encryption: false }),
    'settings:get': () => store.settings,
    'settings:set': (patch) => { store.settings = deepMerge(store.settings, patch || {}); ls.set('settings', store.settings); return store.settings; },
    'settings:pickFolder': () => { throw DESKTOP_ONLY('Watch folder'); },
    'config:status': () => ({ youtubeReady: !!clientId(), facebookReady: true, configFile: null, fbGraphVersion: 'v23.0', longLivedFb: false }),
    'accounts:list': () => accountsList(),
    'accounts:connectYouTube': () => connectYouTube(),
    'accounts:connectFacebook': () => { throw AppError('Facebook: coming soon in the web test version. Use the desktop app for Facebook Pages.', 'SOON'); },
    'accounts:saveFacebookPages': () => accountsList().facebook,
    'accounts:disconnect': (platform, id) => {
      if (platform === 'youtube') {
        const a = store.accounts.find((x) => x.id === id);
        if (a && a.token && window.google && google.accounts && google.accounts.oauth2 && !store.accounts.some((x) => x.id !== id && x.email && x.email === a.email)) { try { google.accounts.oauth2.revoke(a.token, () => {}); } catch (_) {} }
        store.accounts = store.accounts.filter((x) => x.id !== id); saveAccounts(); clearReconnect(id);
      }
      const l = accountsList(); emit('accounts:changed', l); return l;
    },
    'yt:playlists': (chId) => {
      // Never open a Google popup just to fill the playlist list (e.g. on page load); uploads refresh the login when needed.
      const a = findAcc(chId);
      if (!a.token || a.expiresAt - Date.now() < 90 * 1000) throw AppError('YouTube sign-in expired; playlists load after you reconnect or upload.', 'AUTH_SOFT');
      return listPlaylists(chId);
    },
    'yt:categories': () => categories(),
    // 1.7.0-web
    'yt:recentUploads': (chId, o) => recentUploads(chId, o || {}),
    'yt:videoInfo': (chId, input) => videoInfo(chId, input),
    'yt:reuseDetails': (chId, videoId) => reuseDetails(chId, videoId),
    'yt:createPlaylist': async (chId, o) => { const p = await createPlaylist(chId, o || {}); try { const l = await listPlaylists(chId); return { created: p, playlists: l }; } catch (_) { return { created: p, playlists: null }; } },
    'yt:playlistsFresh': (chId) => listPlaylists(chId),
    'yt:playlistInfo': (chId, input) => playlistInfo(chId, input),
    'yt:suggestTags': (chId) => suggestTags(chId),
    'yt:findArtist': (chId, q) => findArtist(chId, q),
    'artists:list': () => artists.list,
    'artists:save': (a) => artistSave(a),
    'artists:remove': (k) => artistRemove(k),
    'studio:add': (jobId, steps) => studioAdd(jobId, steps),
    'studio:retry': (jobId, stepId) => studioRetry(jobId, stepId),
    'studio:runAll': () => studioRunAll(),
    'studio:remove': (jobId, stepId) => studioRemove(jobId, stepId),
    'ext:status': () => extStatus(),
    'studio:learn': (o) => extSend({ op: 'studio-learn', type: 'studio-learn', channelId: o.channelId, videoId: o.videoId, title: o.title || ((store.jobs.find((x) => x.yt && x.yt.videoId === o.videoId) || {}).title) || '' }, 30000),
    'studio:learnStop': () => extSend({ op: 'studio-learn-stop', type: 'studio-learn-stop' }, 30000),
    'studio:learnState': () => extSend({ op: 'studio-learn-state', type: 'studio-learn-state' }, 8000),
    'studio:learnGet': () => extSend({ op: 'studio-learn-get', type: 'studio-learn-get' }, 8000),
    'studio:learnClear': (ch) => extSend({ op: 'studio-learn-clear', type: 'studio-learn-clear', channelId: ch }, 8000),
    'studio:recentVideos': (ch) => store.jobs.filter((j) => j.yt && j.yt.videoId && (!ch || j.yt.channelId === ch)).slice(0, 30).map((j) => ({ id: j.yt.videoId, title: j.title })),
    'studio:readRights': (chId, videoId, opt) => readRights(chId, videoId, opt),
    'studiofix:list': () => fixes.list,
    'studiofix:add': (o) => fixAdd(o || {}),
    'studiofix:retry': (id) => studioRetry(id),
    'studiofix:remove': (id) => { fixes.list = fixes.list.filter((f) => f.id !== id); saveFixes(); return fixes.list; },
    'studiofix:clearDone': () => { fixes.list = fixes.list.filter((f) => (f.studio || []).some((s) => s.status !== 'done')); saveFixes(); return fixes.list; },
    'community:post': (o) => communityPost(o || {}),
    'community:log': () => community.log,
    'community:schedule': (o) => cmSchedule(o || {}),
    'community:scheduled': () => cmSched,
    'community:unschedule': (id) => { cmSched = cmSched.filter((x) => x.id !== id); cmSave(); return cmSched; },
    'community:clearLog': () => { community.log = []; ls.set('community', []); return []; },
    'media:pickVideo': async () => { const f = await pickFiles(VIDEO_ACCEPT, false); return f[0] ? register(f[0], f[0].name, 'v') : null; },
    'media:pickVideos': async () => (await pickFiles(VIDEO_ACCEPT, true)).map((f) => register(f, f.name, 'v')),
    'media:probe': (p) => probe(p),
    'media:frames': async (p) => (p && files.has(p) ? (await probe(p)).frames : []),
    'media:pickImage': async () => {
      const f = (await pickFiles('image/jpeg,image/png', false))[0]; if (!f) return null;
      if (f.size > 2 * 1024 * 1024) throw AppError('Thumbnail must be smaller than 2 MB (YouTube limit).', 'THUMB');
      const p = registerImage(f, f.name); return { path: p, dataUrl: urlFor(p) };
    },
    'jobs:list': () => store.jobs,
    'jobs:create': (input) => createJob(input),
    'jobs:createBatch': (inputs) => createBatch(inputs || []),
    'jobs:pause': (id) => pause(id), 'jobs:resume': (id) => resume(id), 'jobs:retry': (id) => retry(id), 'jobs:remove': (id) => remove(id),
    'jobs:refreshStats': () => refreshStats(),
    'analytics:get': () => ls.get('analytics', null), 'analytics:refresh': (days) => analyticsAll(days),
    'jobs:edit': (id, o) => editJob(id, o || {}),
    'jobs:deleteVideo': (id, o) => deleteJobVideo(id, o || {}),
    'quota:status': () => quotaStatus(),
    'templates:list': () => store.templates,
    'templates:save': (t) => { t = { ...t }; if (!t.id) t.id = 'tpl-' + Date.now().toString(36); const i = store.templates.findIndex((x) => x.id === t.id); if (i >= 0) store.templates[i] = t; else store.templates.push(t); ls.set('templates', store.templates); return t; },
    'templates:delete': (id) => { store.templates = store.templates.filter((t) => t.id !== id); ls.set('templates', store.templates); return true; },
    'ai:status': () => ({ enabled: !!(store.settings.ai && store.settings.ai.apiKey) }),
    'ai:generate': (input) => aiGenerate(input || {}),
    'live:list': () => [], 'live:create': () => { throw DESKTOP_ONLY('Live'); }, 'live:stop': () => null, 'live:remove': () => null,
    ...CRH,
    'remote:state': () => null,
    'banner:apply': (o) => applyBanner(o || {}),
    'banner:studio': (o) => bannerStudio(o || {}),
    'gmail:list': () => gmailList(),
    'gmail:connect': () => gmailConnect(),
    'gmail:disconnect': (email) => {
      const a = gmail.accounts.find((x) => x.email === email);
      if (a && a.token && window.google && google.accounts && google.accounts.oauth2) { try { google.accounts.oauth2.revoke(a.token, () => {}); } catch (_) {} }
      gmail.accounts = gmail.accounts.filter((x) => x.email !== email); if (gmail.from === email) gmail.from = ''; saveGmail(); return gmailList();
    },
    'gmail:setFrom': (email) => { if (!gmail.accounts.some((a) => a.email === email)) throw AppError('This email account is not connected.', 'NOT_CONNECTED'); gmail.from = email; saveGmail(); return gmailList(); },
    'gmail:send': (o) => gmailSend(o || {}),
    'shell:open': (url) => { if (!/^https:\/\//.test(url)) throw AppError('Invalid link'); window.open(url, '_blank', 'noopener'); return true; },
    'shell:showFile': () => null,
    'clipboard:write': async (text) => {
      try { await navigator.clipboard.writeText(String(text || '')); } catch (_) { const t = document.createElement('textarea'); t.value = String(text || ''); document.body.appendChild(t); t.select(); try { document.execCommand('copy'); } catch (__) {} t.remove(); }
      return true;
    },
  };
  const ready = loadImages().catch(() => {});

  const RAW_ARGS = new Set(['banner:apply']); // binary image bytes: never JSON-clone
  window.dp = {
    web: true,
    call: async (channel, ...args) => {
      await ready;
      let fn = H[channel];
      if (!fn) throw AppError('Not available in the web test version: ' + channel, 'UNSUPPORTED');
      try { return clone(await fn(...(RAW_ARGS.has(channel) ? args : clone(args)))); }
      catch (e) { const err = e instanceof Error ? e : new Error(String(e)); if (!err.code) err.code = 'ERROR'; throw err; }
    },
    on: (event, cb) => { (listeners[event] = listeners[event] || []).push(cb); return () => { listeners[event] = (listeners[event] || []).filter((x) => x !== cb); }; },
    pathForFile: (file) => (file ? register(file, file.name, 'v') : ''),
    fileUrl: (p) => urlFor(p) || BLANK,
    hasFile: (p) => !!p && files.has(p),
  };

  // web chrome: banner, keep-open warning, mobile menu, desktop-only nav items
  document.addEventListener('DOMContentLoaded', () => {
    document.title = 'DualPost Studio Web (Test)';
    for (const s of ['live']) {
      const b = document.querySelector(`#x-nav button[data-screen="${s}"]`);
      if (b) { b.disabled = true; b.classList.add('dpw-desk'); b.title = 'Desktop app only'; b.insertAdjacentHTML('beforeend', '<span class="dpw-deskonly">Desktop app only</span>'); }
    }
    const menu = document.getElementById('dpw-menu');
    const app = document.querySelector('.x-app');
    if (menu && app) {
      menu.addEventListener('click', () => app.classList.toggle('dpw-side-open'));
      document.getElementById('x-nav').addEventListener('click', (e) => { if (e.target.closest('button[data-screen]')) app.classList.remove('dpw-side-open'); });
    }
    updateKeepOpen();
    loadGis().catch(() => {});
    // Copyright: show the extension state card; check the extension whenever the Copyright screen opens.
    renderExtCard(); extCheck().catch(() => {});
    studioKick(4000); // 1.7.0-web: pending end screen / cards / community steps
    const crNav = document.querySelector('#x-nav button[data-screen="copyright"]');
    if (crNav) crNav.addEventListener('click', () => { extCheck().catch(() => {}); });
  });
})();
