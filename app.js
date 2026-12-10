/* DualPost Studio renderer */
(() => {
  'use strict';
  const dp = window.dp;
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fmtSize = (b) => (b > 1073741824 ? (b / 1073741824).toFixed(2) + ' GB' : (b / 1048576).toFixed(1) + ' MB');
  const fmtNum = (n) => (n == null ? '–' : n >= 1e6 ? (n / 1e6).toFixed(1) + 'M' : n >= 1e3 ? (n / 1e3).toFixed(1) + 'K' : String(n));
  const fmtDate = (iso) => (iso ? new Date(iso).toLocaleString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' }) : '');
  const fmtDay = (iso) => (iso ? new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' }) : '');

  const S = {
    settings: null, accounts: { youtube: [], facebook: { user: null, pages: [] } }, jobs: [], templates: [], categories: [],
    cfg: { youtubeReady: false, facebookReady: false }, ai: false, playlists: {},
    up: { file: null, frames: [], thumb: null, custom: null, tags: [] }, activeJob: null, weekStart: startOfWeek(new Date()),
  };

  // ---------- i18n (labels only) ----------
  const HI = {
    studio: 'स्टूडियो', 'nav.dashboard': 'डैशबोर्ड', 'nav.upload': 'नया अपलोड', 'nav.queue': 'कतार और शेड्यूल', 'nav.accounts': 'अकाउंट्स',
    'nav.templates': 'टेम्पलेट्स', 'nav.bulk': 'बल्क अपलोड', 'nav.history': 'हिस्ट्री', 'nav.settings': 'सेटिंग्स', recent: 'हाल के अपलोड', platforms: 'प्लेटफ़ॉर्म',
  };
  const EN = {};
  function applyLang() {
    const hi = S.settings && S.settings.language === 'hi';
    document.querySelectorAll('[data-i18n]').forEach((el) => {
      const k = el.dataset.i18n;
      if (!(k in EN)) EN[k] = el.textContent;
      el.textContent = hi && HI[k] ? HI[k] : EN[k];
    });
  }

  // ---------- toasts & modals ----------
  function toast(text, type = '') {
    const t = document.createElement('div');
    t.className = 'x-toast' + (type ? ' x-toast--' + type : '');
    t.textContent = text;
    $('toasts').appendChild(t);
    setTimeout(() => t.remove(), type === 'error' ? 8000 : 4000);
  }
  function modal(html, onMount) {
    const bg = document.createElement('div');
    bg.className = 'x-modal-bg';
    bg.innerHTML = `<div class="x-modal" role="dialog">${html}</div>`;
    document.body.appendChild(bg);
    const close = () => bg.remove();
    bg.addEventListener('click', (e) => { if (e.target === bg) close(); });
    bg.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', close));
    onMount && onMount(bg, close);
    return close;
  }
  function showError(err, platform) {
    const msg = err && err.message ? err.message : String(err);
    if (err && err.action === 'setup') {
      modal(`<h3>Setup required</h3><p class="x-muted">${esc(msg)}</p><p class="x-tiny" style="margin-top:8px">You only need to do this once. See SETUP_GUIDE for the steps.</p>
        <div class="x-actions"><button class="x-btn" data-close>Later</button><button class="x-btn x-btn--grad" id="m-go">Open Settings</button></div>`,
      (el, close) => el.querySelector('#m-go').onclick = () => { close(); go('settings'); setTimeout(() => { const d = document.querySelector('details.x-dev'); if (d) { d.open = true; d.scrollIntoView({ behavior: 'smooth' }); } }, 50); });
      return;
    }
    toast(msg, 'error');
  }

  // ---------- navigation ----------
  function go(screen) {
    document.querySelectorAll('#x-nav button').forEach((b) => b.setAttribute('aria-current', String(b.dataset.screen === screen)));
    document.querySelectorAll('.x-screen').forEach((s) => s.classList.toggle('is-on', s.id === 's-' + screen));
    $('x-main').scrollTop = 0;
    if (screen === 'dashboard') renderDashboard();
    if (screen === 'queue') renderQueue();
    if (screen === 'history') renderHistory();
    if (screen === 'accounts') renderAccounts();
    if (screen === 'templates') renderTemplates();
    if (screen === 'settings') renderSettings();
    if (screen === 'bulk') renderBulk();
    if (screen === 'live') renderLive();
    if (screen === 'copyright') renderCopyright();
    if (screen === 'drafts') renderDrafts();
  }
  $('x-nav').addEventListener('click', (e) => { const b = e.target.closest('button[data-screen]'); if (b) go(b.dataset.screen); });
  document.addEventListener('click', (e) => { const g = e.target.closest('[data-go]'); if (g) go(g.dataset.go); });

  // segmented controls
  function setSeg(container, v) { container.querySelectorAll('.x-seg').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.v === v))); }
  function getSeg(container) { const b = container.querySelector('.x-seg[aria-selected="true"]'); return b ? b.dataset.v : null; }
  document.addEventListener('click', (e) => {
    const b = e.target.closest('.x-seg'); if (!b || !b.dataset.v) return;
    setSeg(b.parentElement, b.dataset.v); b.parentElement.dispatchEvent(new CustomEvent('segchange', { detail: b.dataset.v }));
  });

  // tabs on upload
  $('up-tabs').addEventListener('click', (e) => {
    const b = e.target.closest('[data-tab]'); if (!b) return;
    $('up-tabs').querySelectorAll('[data-tab]').forEach((x) => x.setAttribute('aria-selected', String(x === b)));
    document.querySelectorAll('#s-upload .x-pane').forEach((p) => p.classList.toggle('is-on', p.dataset.pane === b.dataset.tab));
  });

  // ---------- sidebar accounts ----------
  function avatar(url, cls, letters) { return url ? `<img src="${esc(url)}" alt="" class="x-avimg" referrerpolicy="no-referrer" />` : `<span class="x-av ${cls}">${letters}</span>`; }
  function renderSide() {
    const a = S.accounts; const rows = [];
    for (const c of a.youtube) rows.push(`<div class="x-acct">${c.avatar ? `<img src="${esc(c.avatar)}" alt="" referrerpolicy="no-referrer"/>` : '<span class="x-av x-av--yt">YT</span>'}<span><b>${esc(c.title)}</b><span>YouTube channel</span></span></div>`);
    for (const p of a.facebook.pages) rows.push(`<div class="x-acct">${p.avatar ? `<img src="${esc(p.avatar)}" alt="" referrerpolicy="no-referrer"/>` : '<span class="x-av x-av--fb">FB</span>'}<span><b>${esc(p.name)}</b><span>Facebook Page</span></span></div>`);
    const shown = rows.length > 8 ? rows.slice(0, 6).concat(`<button class="x-btn x-btn--sm" data-go="accounts" style="margin:0 6px">+${rows.length - 6} more · ${plural(a.youtube.length, 'channel', 'channels')}, ${plural(a.facebook.pages.length, 'Page', 'Pages')}</button>`) : rows;
    $('side-accts').innerHTML = `<p class="x-side__cap">Connected</p>${shown.join('') || '<button class="x-btn" data-go="accounts" style="margin:0 6px">+ Connect accounts</button>'}`;
    const q = S.jobs.filter((j) => ['queued', 'waiting', 'uploading', 'paused', 'failed'].includes(j.status)).length;
    $('queue-count').hidden = !q; $('queue-count').textContent = q;
  }

  // ---------- CHANNEL PICKER (groups, favourites, search) ----------
  // One compact component for every place channels / Pages are chosen (single upload, bulk rows, bulk "all", Live, group editing).
  // Groups + favourites live in settings: channelGroups = [{ id, name, yt: [ids], fb: [ids] }], favChannels = { yt: [ids], fb: [ids] }.
  const KIND_LABEL = { yt: 'YouTube channel', fb: 'Facebook Page' };
  const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
  function chanList(kinds) {
    const k = kinds || ['yt', 'fb'], out = [];
    if (k.includes('yt')) for (const c of S.accounts.youtube) out.push({ kind: 'yt', id: c.id, name: c.title || c.id, avatar: c.avatar });
    if (k.includes('fb')) for (const p of S.accounts.facebook.pages) out.push({ kind: 'fb', id: p.id, name: p.name || p.id, avatar: p.avatar });
    return out;
  }
  const chanGroups = () => (S.settings && Array.isArray(S.settings.channelGroups) ? S.settings.channelGroups.filter((g) => g && g.id) : []);
  function favSets() { const f = (S.settings && S.settings.favChannels) || {}; return { yt: new Set(f.yt || []), fb: new Set(f.fb || []) }; }
  const isFav = (kind, id) => favSets()[kind].has(id);
  async function toggleFav(kind, id) {
    const f = favSets(); f[kind].has(id) ? f[kind].delete(id) : f[kind].add(id);
    await saveSettings({ favChannels: { yt: [...f.yt], fb: [...f.fb] } }, false);
  }
  async function saveGroups(list) { await saveSettings({ channelGroups: list }, false); }
  // connected members of a group, limited to the allowed kinds
  function groupMembers(g, kinds) {
    const k = kinds || ['yt', 'fb'];
    const yIds = new Set(S.accounts.youtube.map((c) => c.id)), fIds = new Set(S.accounts.facebook.pages.map((p) => p.id));
    return { yt: k.includes('yt') ? (g.yt || []).filter((id) => yIds.has(id)) : [], fb: k.includes('fb') ? (g.fb || []).filter((id) => fIds.has(id)) : [] };
  }
  function pkAvatar(c, cls) {
    return c.avatar ? `<img src="${esc(c.avatar)}" alt="" loading="lazy" referrerpolicy="no-referrer" class="${cls || ''}"/>` : `<span class="x-pk-dot x-pk-dot--${c.kind} ${cls || ''}">${c.kind === 'yt' ? 'YT' : 'FB'}</span>`;
  }
  function pkStack(list) {
    if (!list.length) return '';
    return `<span class="x-pk-stack">${list.slice(0, 4).map((c) => pkAvatar(c)).join('')}${list.length > 4 ? `<span class="x-pk-dot x-pk-dot--more">+${list.length - 4}</span>` : ''}</span>`;
  }
  // summary text for a selection, e.g. "12 channels, 3 Pages selected"
  function pkSummaryText(ytSet, fbSet, kinds) {
    const k = kinds || ['yt', 'fb'];
    const sel = chanList(k).filter((c) => (c.kind === 'yt' ? ytSet : fbSet).has(c.id));
    const y = sel.filter((c) => c.kind === 'yt').length, f = sel.length - y;
    if (!sel.length) return { sel, text: k.length === 1 && k[0] === 'fb' ? 'No Page selected' : k.length === 1 ? 'No channel selected' : 'No channel / Page selected' };
    if (sel.length === 1) return { sel, text: sel[0].name };
    if (sel.length === 2) return { sel, text: sel[0].name + ' + ' + sel[1].name };
    const parts = [];
    if (k.includes('yt') && (y || k.length === 1)) parts.push(plural(y, 'channel', 'channels'));
    if (k.includes('fb') && (f || k.length === 1)) parts.push(plural(f, 'Page', 'Pages'));
    let text = parts.join(', ') + ' selected';
    const g = chanGroups().find((x) => { const m = groupMembers(x, k); const n = m.yt.length + m.fb.length; return n && n === sel.length && m.yt.every((id) => ytSet.has(id)) && m.fb.every((id) => fbSet.has(id)); });
    if (g) text += ` · ${g.name}`;
    return { sel, text };
  }
  // the compact button that opens the picker; attrs carry the data-* the caller listens for
  function pickerBtn(ytSet, fbSet, attrs, opts) {
    const o = opts || {}, kinds = o.kinds || ['yt', 'fb'];
    if (!chanList(kinds).length) return `<span class="x-tiny">${kinds.length === 1 && kinds[0] === 'fb' ? 'No Facebook Page connected.' : kinds.length === 1 ? 'No YouTube channel connected.' : 'No channel / Page connected.'} <button type="button" class="x-btn x-btn--sm" data-go="accounts">Accounts</button></span>`;
    if (o.single) {
      const id = [...(kinds[0] === 'fb' ? fbSet : ytSet)][0];
      const c = chanList(kinds).find((x) => x.id === id);
      return `<button type="button" class="x-pk-btn x-pk-btn--single" ${attrs}>${c ? pkAvatar(c) : ''}<span class="x-pk-sum">${c ? esc(c.name) : 'Choose…'}</span><span class="x-pk-caret">▾</span></button>`;
    }
    const { sel, text } = pkSummaryText(ytSet, fbSet, kinds);
    return `<button type="button" class="x-pk-btn${sel.length ? '' : ' is-empty'}" ${attrs} title="Click to choose channels / Pages">${pkStack(sel)}<span class="x-pk-sum">${esc(text)}</span><span class="x-pk-caret">▾</span></button>`;
  }
  // Opens the picker modal. cfg: { title, single, kinds, yt:Set, fb:Set, onDone(ytSet, fbSet), note }
  function openPicker(cfg) {
    const kinds = cfg.kinds || ['yt', 'fb'];
    const single = !!cfg.single;
    const yt = new Set(cfg.yt || []), fb = new Set(cfg.fb || []);
    const all = chanList(kinds);
    const favs = favSets();
    const favList = all.filter((c) => favs[c.kind].has(c.id));
    const rest = all.filter((c) => !favs[c.kind].has(c.id));
    const sections = [['★ Favourites', favList], ...(kinds.includes('yt') ? [['YouTube channels', rest.filter((c) => c.kind === 'yt')]] : []), ...(kinds.includes('fb') ? [['Facebook Pages', rest.filter((c) => c.kind === 'fb')]] : [])].filter(([, l]) => l.length);
    const setOf = (k) => (k === 'yt' ? yt : fb);
    const row = (c) => {
      const on = setOf(c.kind).has(c.id);
      const star = `<button type="button" class="x-pk-star${favs[c.kind].has(c.id) ? ' is-on' : ''}" data-pkstar="1" title="Favourite (shows first)">${favs[c.kind].has(c.id) ? '★' : '☆'}</button>`;
      const body = `${pkAvatar(c, 'x-pk-av')}<span class="t"><b>${esc(c.name)}</b><span>${KIND_LABEL[c.kind]}</span></span>`;
      return single
        ? `<div class="x-pk-row${on ? ' is-on' : ''}" data-k="${c.kind}" data-id="${esc(c.id)}" data-n="${esc(String(c.name).toLowerCase())}"><button type="button" class="x-pk-main" data-pkpick="1">${body}${on ? '<span class="x-pk-tick">✓</span>' : ''}</button>${star}</div>`
        : `<div class="x-pk-row${on ? ' is-on' : ''}" data-k="${c.kind}" data-id="${esc(c.id)}" data-n="${esc(String(c.name).toLowerCase())}"><label class="x-pk-main"><input type="checkbox" ${on ? 'checked' : ''}/>${body}</label>${star}</div>`;
    };
    const groups = single ? [] : chanGroups().map((g) => ({ g, m: groupMembers(g, kinds) })).filter((x) => x.m.yt.length + x.m.fb.length);
    const kindTabs = kinds.length > 1 ? `<div class="x-tabs x-pk-kinds" data-pkkinds="1"><button type="button" class="x-seg" data-v="all" aria-selected="true">All (${all.length})</button><button type="button" class="x-seg" data-v="yt">YouTube (${all.filter((c) => c.kind === 'yt').length})</button><button type="button" class="x-seg" data-v="fb">Facebook (${all.filter((c) => c.kind === 'fb').length})</button></div>` : '';
    const html = `<div class="x-pk">
      <div class="x-pk-head"><h3>${esc(cfg.title || (single ? 'Choose channel' : 'Choose channels / Pages'))}</h3><span class="x-chip" data-pkcount></span></div>
      ${cfg.note ? `<p class="x-tiny" style="margin-bottom:8px">${esc(cfg.note)}</p>` : ''}
      <input type="search" data-pkq placeholder="Search by name…" autocomplete="off"/>
      ${!single && (groups.length || favList.length) ? `<div class="x-pk-groups"><span class="x-tiny">Groups:</span>${favList.length ? '<button type="button" class="x-chip x-pk-grp" data-pkgrp="__fav">★ Favourites</button>' : ''}${groups.map(({ g, m }) => `<button type="button" class="x-chip x-pk-grp" data-pkgrp="${esc(g.id)}" title="Click to select / unselect the whole group">${esc(g.name)} <span class="x-pk-n">${m.yt.length + m.fb.length}</span></button>`).join('')}</div>` : ''}
      ${!single ? `<div class="x-pk-tools">${kindTabs}<span class="x-pk-sp"></span><button type="button" class="x-btn x-btn--sm" data-pkall="1">Select all</button><button type="button" class="x-btn x-btn--sm" data-pknone="1">None</button></div>` : kindTabs ? `<div class="x-pk-tools">${kindTabs}</div>` : ''}
      <div class="x-pk-list" data-pklist>${sections.map(([cap, l]) => `<div class="x-pk-sec"><p class="x-pk-cap">${cap}</p>${l.map(row).join('')}</div>`).join('') || '<div class="x-empty">No channel / Page connected. <button type="button" class="x-btn x-btn--sm" data-go="accounts" data-close>Accounts</button></div>'}<div class="x-empty" data-pknohit hidden>No match.</div></div>
      <div class="x-actions"><button type="button" class="x-btn" data-close>Cancel</button>${single ? '' : '<button type="button" class="x-btn x-btn--grad" data-pkdone="1">Done</button>'}</div></div>`;
    modal(html, (el, close) => {
      const rows = [...el.querySelectorAll('.x-pk-row')];
      const q = el.querySelector('[data-pkq]');
      let kindF = 'all';
      const visible = () => rows.filter((r) => !r.hidden);
      const updCount = () => {
        const n = all.filter((c) => setOf(c.kind).has(c.id)).length;
        el.querySelector('[data-pkcount]').textContent = single ? `${all.length} available` : pkSummaryText(yt, fb, kinds).text;
        if (single) return;
        el.querySelectorAll('[data-pkgrp]').forEach((b) => {
          const m = b.dataset.pkgrp === '__fav' ? { yt: favList.filter((c) => c.kind === 'yt').map((c) => c.id), fb: favList.filter((c) => c.kind === 'fb').map((c) => c.id) } : (groups.find((x) => x.g.id === b.dataset.pkgrp) || {}).m;
          if (!m) return;
          const tot = m.yt.length + m.fb.length, have = m.yt.filter((id) => yt.has(id)).length + m.fb.filter((id) => fb.has(id)).length;
          b.classList.toggle('is-on', !!tot && have === tot); b.classList.toggle('is-part', have > 0 && have < tot);
        });
        const filtered = !!q.value.trim() || kindF !== 'all';
        el.querySelector('[data-pkall]').textContent = filtered ? `Select ${visible().length} shown` : 'Select all';
        el.querySelector('[data-pknone]').textContent = filtered ? 'Unselect shown' : 'None';
        return n;
      };
      const paint = (r) => { const on = setOf(r.dataset.k).has(r.dataset.id); r.classList.toggle('is-on', on); const cb = r.querySelector('input[type="checkbox"]'); if (cb) cb.checked = on; };
      const filter = () => {
        const s = q.value.trim().toLowerCase();
        for (const r of rows) r.hidden = !((kindF === 'all' || r.dataset.k === kindF) && (!s || r.dataset.n.includes(s)));
        el.querySelectorAll('.x-pk-sec').forEach((sec) => { sec.hidden = !sec.querySelector('.x-pk-row:not([hidden])'); });
        const nh = el.querySelector('[data-pknohit]'); if (nh) nh.hidden = !rows.length || rows.some((r) => !r.hidden);
        updCount();
      };
      const finish = () => { close(); document.removeEventListener('keydown', onKey, true); cfg.onDone && cfg.onDone(yt, fb); };
      const pickRow = (r) => { if (!r) return; yt.clear(); fb.clear(); setOf(r.dataset.k).add(r.dataset.id); finish(); };
      const onKey = (e) => {
        if (!document.body.contains(el)) { document.removeEventListener('keydown', onKey, true); return; }
        if (e.key === 'Escape') { e.preventDefault(); close(); document.removeEventListener('keydown', onKey, true); }
        else if (e.key === 'Enter' && e.target === q) { e.preventDefault(); if (single) pickRow(visible()[0]); else finish(); }
      };
      document.addEventListener('keydown', onKey, true);
      q.addEventListener('input', filter);
      const kt = el.querySelector('[data-pkkinds]'); if (kt) kt.addEventListener('segchange', (e) => { kindF = e.detail; filter(); });
      el.querySelector('.x-pk').addEventListener('change', (e) => {
        const cb = e.target.closest('.x-pk-row input[type="checkbox"]'); if (!cb) return;
        const r = cb.closest('.x-pk-row'); const set = setOf(r.dataset.k);
        cb.checked ? set.add(r.dataset.id) : set.delete(r.dataset.id); paint(r); updCount();
      });
      el.querySelector('.x-pk').addEventListener('click', async (e) => {
        const st = e.target.closest('[data-pkstar]');
        if (st) {
          e.preventDefault(); const r = st.closest('.x-pk-row');
          await toggleFav(r.dataset.k, r.dataset.id);
          const on = isFav(r.dataset.k, r.dataset.id); st.classList.toggle('is-on', on); st.textContent = on ? '★' : '☆';
          return;
        }
        const pk = e.target.closest('[data-pkpick]'); if (pk) { pickRow(pk.closest('.x-pk-row')); return; }
        const g = e.target.closest('[data-pkgrp]');
        if (g) {
          const m = g.dataset.pkgrp === '__fav' ? { yt: favList.filter((c) => c.kind === 'yt').map((c) => c.id), fb: favList.filter((c) => c.kind === 'fb').map((c) => c.id) } : (groups.find((x) => x.g.id === g.dataset.pkgrp) || {}).m;
          if (!m) return;
          const full = m.yt.every((id) => yt.has(id)) && m.fb.every((id) => fb.has(id));
          for (const id of m.yt) full ? yt.delete(id) : yt.add(id);
          for (const id of m.fb) full ? fb.delete(id) : fb.add(id);
          rows.forEach(paint); updCount(); return;
        }
        if (e.target.closest('[data-pkall]')) { for (const r of visible()) setOf(r.dataset.k).add(r.dataset.id); rows.forEach(paint); updCount(); return; }
        if (e.target.closest('[data-pknone]')) { if (!q.value.trim() && kindF === 'all') { yt.clear(); fb.clear(); } else for (const r of visible()) setOf(r.dataset.k).delete(r.dataset.id); rows.forEach(paint); updCount(); return; }
        if (e.target.closest('[data-pkdone]')) finish();
      });
      filter();
      setTimeout(() => q.focus(), 30);
    });
  }

  // ---------- ACCOUNTS: groups & favourites ----------
  function nameModal(title, value, onSave) {
    modal(`<h3>${esc(title)}</h3><div class="x-field" style="margin-top:10px"><input type="text" data-nm maxlength="40" placeholder="e.g. Music, Kids, Couple" value="${esc(value || '')}"/></div><p class="x-err" data-err hidden></p>
      <div class="x-actions"><button type="button" class="x-btn" data-close>Cancel</button><button type="button" class="x-btn x-btn--grad" data-ok>Save</button></div>`, (el, close) => {
      const inp = el.querySelector('[data-nm]');
      const save = async () => {
        const v = inp.value.trim(); const er = el.querySelector('[data-err]');
        if (!v) { er.textContent = 'Enter a name.'; er.hidden = false; return; }
        if (chanGroups().some((g) => g.name.toLowerCase() === v.toLowerCase() && g.name !== value)) { er.textContent = 'A group with this name already exists.'; er.hidden = false; return; }
        close(); await onSave(v);
      };
      el.querySelector('[data-ok]').onclick = save;
      inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); save(); } });
      setTimeout(() => { inp.focus(); inp.select(); }, 30);
    });
  }
  function editGroupMembers(id) {
    const g = chanGroups().find((x) => x.id === id); if (!g) return;
    openPicker({ title: `Group: ${g.name}`, note: 'Choose the channels and Pages in this group.', yt: new Set(g.yt || []), fb: new Set(g.fb || []), onDone: async (yt, fb) => {
      // keep members that are currently disconnected (they come back if reconnected)
      const yIds = new Set(S.accounts.youtube.map((c) => c.id)), fIds = new Set(S.accounts.facebook.pages.map((p) => p.id));
      const keepY = (g.yt || []).filter((x) => !yIds.has(x)), keepF = (g.fb || []).filter((x) => !fIds.has(x));
      const list = chanGroups().map((x) => (x.id === id ? { ...x, yt: [...new Set([...yt, ...keepY])], fb: [...new Set([...fb, ...keepF])] } : x));
      await saveGroups(list); renderAccounts(); toast(`Group "${g.name}" saved ✓`, 'ok');
    } });
  }
  function renderGroups() {
    const box = $('acct-groups'); if (!box) return;
    const gs = chanGroups();
    const rows = gs.map((g) => {
      const m = groupMembers(g); const list = chanList().filter((c) => (c.kind === 'yt' ? m.yt : m.fb).includes(c.id));
      const off = (g.yt || []).length + (g.fb || []).length - list.length;
      return `<div class="x-grp">${pkStack(list) || '<span class="x-pk-dot x-pk-dot--more">0</span>'}<div style="flex:1;min-width:0"><b>${esc(g.name)}</b><p class="x-tiny">${plural(m.yt.length, 'channel', 'channels')}, ${plural(m.fb.length, 'Page', 'Pages')}${off > 0 ? ` · ${off} not connected` : ''}</p></div>
        <button type="button" class="x-btn x-btn--sm" data-grp-edit="${esc(g.id)}">Members</button><button type="button" class="x-btn x-btn--sm" data-grp-ren="${esc(g.id)}">Rename</button><button type="button" class="x-btn x-btn--sm x-btn--danger" data-grp-del="${esc(g.id)}">Delete</button></div>`;
    }).join('');
    box.innerHTML = `<div class="x-head" style="margin-bottom:10px"><div><h3>Channel groups</h3><p class="x-tiny">Group channels and Pages (e.g. Music, Kids, Couple) to select them in one click in New upload, Bulk upload and Live. Tap ☆ on a channel to make it a favourite; favourites are listed first.</p></div>
      <div class="x-right"><button type="button" class="x-btn x-btn--sm x-btn--grad" data-grp-new="1">+ New group</button></div></div>
      ${rows || '<div class="x-empty">No groups yet. Click "+ New group" to create one.</div>'}`;
  }
  $('acct-groups') && $('acct-groups').addEventListener('click', (e) => {
    if (e.target.closest('[data-grp-new]')) {
      return nameModal('New group', '', async (name) => {
        const g = { id: 'g' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), name, yt: [], fb: [] };
        await saveGroups([...chanGroups(), g]); renderAccounts(); editGroupMembers(g.id);
      });
    }
    const ed = e.target.closest('[data-grp-edit]'); if (ed) return editGroupMembers(ed.dataset.grpEdit);
    const rn = e.target.closest('[data-grp-ren]');
    if (rn) { const g = chanGroups().find((x) => x.id === rn.dataset.grpRen); if (!g) return; return nameModal('Rename group', g.name, async (name) => { await saveGroups(chanGroups().map((x) => (x.id === g.id ? { ...x, name } : x))); renderAccounts(); toast('Group renamed ✓', 'ok'); }); }
    const dl = e.target.closest('[data-grp-del]');
    if (dl) { const g = chanGroups().find((x) => x.id === dl.dataset.grpDel); if (!g || !confirm(`Delete group "${g.name}"? (Channels stay connected.)`)) return; saveGroups(chanGroups().filter((x) => x.id !== g.id)).then(() => { renderAccounts(); toast('Group deleted', 'ok'); }); }
  });
  function filterAccounts() {
    const q = $('acct-q'); if (!q) return; const s = q.value.trim().toLowerCase();
    document.querySelectorAll('#acct-grid .x-acctcard').forEach((c) => { c.hidden = !!s && !String(c.dataset.n || '').includes(s); });
  }
  $('acct-q') && $('acct-q').addEventListener('input', filterAccounts);

  // ---------- NEW UPLOAD ----------
  function fillUploadSelects() {
    const yt = S.accounts.youtube, pages = S.accounts.facebook.pages;
    const prevY = $('up-yt-acct').value, prevF = $('up-fb-acct').value;
    $('up-yt-acct').innerHTML = yt.length ? yt.map((c) => `<option value="${esc(c.id)}">${esc(c.title)} (channel)</option>`).join('') : '<option value="">Not connected</option>';
    $('up-fb-acct').innerHTML = pages.length ? pages.map((p) => `<option value="${esc(p.id)}">${esc(p.name)} (Page)</option>`).join('') : '<option value="">Not connected</option>';
    if (prevY && yt.some((c) => c.id === prevY)) $('up-yt-acct').value = prevY;
    if (prevF && pages.some((p) => p.id === prevF)) $('up-fb-acct').value = prevF;
    if (!yt.length) $('up-yt-on').checked = false;
    if (!pages.length) $('up-fb-on').checked = false;
    renderUpPickers();
    $('yt-cat').innerHTML = S.categories.map(([id, n]) => `<option value="${id}">${esc(n)}</option>`).join('');
    $('up-template').innerHTML = '<option value="">Template: none</option>' + S.templates.map((t) => `<option value="${esc(t.id)}">Template: ${esc(t.name)}</option>`).join('');
    loadPlaylists();
    updatePublishLabel();
    if ($('bk-template')) { $('bk-template').innerHTML = $('up-template').innerHTML; $('bk-cat').innerHTML = $('yt-cat').innerHTML; if ($('bk-kind') && getSeg($('bk-kind')) === 'music' && [...$('bk-cat').options].some((o) => o.value === '10')) $('bk-cat').value = '10'; }
  }
  async function loadPlaylists(selected) {
    const ch = $('up-yt-acct').value; const sel = $('yt-pl');
    if (!ch) { sel.innerHTML = '<option value="">None</option>'; return; }
    try {
      if (!S.playlists[ch]) S.playlists[ch] = await dp.call('yt:playlists', ch);
      sel.innerHTML = '<option value="">None</option>' + S.playlists[ch].map((p) => `<option value="${esc(p.id)}">${esc(p.title)}</option>`).join('');
      if (selected) sel.value = selected;
    } catch (e) { sel.innerHTML = '<option value="">None (could not load playlists)</option>'; }
  }
  $('up-yt-acct').addEventListener('change', () => loadPlaylists());
  // Multi-select pickers (search, favourites, groups) in front of the hidden #up-yt-acct / #up-fb-acct selects.
  // The hidden select holds the first chosen channel (used for playlists); S.upSel holds every chosen one.
  S.upSel = { yt: new Set(), fb: new Set() };
  function upChosen(kind) {
    const sel = $(kind === 'yt' ? 'up-yt-acct' : 'up-fb-acct');
    const ok = new Set([...sel.options].map((o) => o.value).filter(Boolean));
    const list = [...S.upSel[kind]].filter((id) => ok.has(id));
    if (sel.value && !list.includes(sel.value)) list.unshift(sel.value);
    return list;
  }
  function renderUpPickers() {
    if ($('up-yt-pick')) $('up-yt-pick').innerHTML = pickerBtn(new Set(upChosen('yt')), new Set(), 'data-uppick="yt"', { kinds: ['yt'] });
    if ($('up-fb-pick')) $('up-fb-pick').innerHTML = pickerBtn(new Set(), new Set(upChosen('fb')), 'data-uppick="fb"', { kinds: ['fb'] });
    if (typeof updatePublishLabel === 'function') updatePublishLabel();
  }
  ['up-yt-pick', 'up-fb-pick'].forEach((pid) => $(pid) && $(pid).addEventListener('click', (e) => {
    const b = e.target.closest('[data-uppick]'); if (!b) return;
    const kind = b.dataset.uppick, sel = $(kind === 'yt' ? 'up-yt-acct' : 'up-fb-acct');
    const cur = new Set(upChosen(kind));
    openPicker({ kinds: [kind], title: kind === 'yt' ? 'YouTube channels' : 'Facebook Pages', note: 'Pick one or many, or tap a group. The same video goes to every one you pick.', yt: kind === 'yt' ? cur : new Set(), fb: kind === 'fb' ? cur : new Set(), onDone: (yt, fb) => {
      const ids = [...(kind === 'yt' ? yt : fb)];
      const on = $(kind === 'yt' ? 'up-yt-on' : 'up-fb-on');
      if (!ids.length) { S.upSel[kind] = new Set(); if (on.checked) { on.checked = false; on.dispatchEvent(new Event('change')); } renderUpPickers(); return; }
      S.upSel[kind] = new Set(ids);
      if (!on.checked) { on.checked = true; on.dispatchEvent(new Event('change')); }
      if (sel.value !== ids[0]) { sel.value = ids[0]; sel.dispatchEvent(new Event('change')); }
      renderUpPickers();
    } });
  }));

  function renderTags() {
    const box = $('f-tags'); const input = $('f-tag-input');
    box.querySelectorAll('.x-chip').forEach((c) => c.remove());
    S.up.tags.forEach((t, i) => {
      const c = document.createElement('span'); c.className = 'x-chip x-chip--x'; c.title = 'Click to remove';
      c.textContent = t + ' ✕'; c.onclick = () => { S.up.tags.splice(i, 1); renderTags(); };
      box.insertBefore(c, input);
    });
  }
  function addTags(str) {
    for (let t of String(str).split(/[,\n]+|\s+(?=#)/)) {
      t = t.trim(); if (!t) continue;
      if (!S.up.tags.includes(t)) S.up.tags.push(t);
    }
    renderTags();
  }
  $('f-tag-input').addEventListener('keydown', (e) => {
    if ((e.key === 'Enter' || e.key === ',') && e.target.value.trim()) { e.preventDefault(); addTags(e.target.value); e.target.value = ''; }
    if (e.key === 'Backspace' && !e.target.value && S.up.tags.length) { S.up.tags.pop(); renderTags(); }
  });
  $('f-tag-input').addEventListener('blur', (e) => { if (e.target.value.trim()) { addTags(e.target.value); e.target.value = ''; } });
  $('f-title').addEventListener('input', () => { $('f-title-count').textContent = `${$('f-title').value.length} / 100 characters`; });

  // file pick / drop
  const drop = $('up-drop');
  drop.addEventListener('click', async () => { try { const p = await dp.call('media:pickVideo'); if (p) loadVideo(p); } catch (e) { showError(e); } });
  drop.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') drop.click(); });
  ['dragenter', 'dragover'].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.add('is-over'); }));
  ['dragleave', 'drop'].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.remove('is-over'); }));
  drop.addEventListener('drop', (e) => { const f = e.dataTransfer.files[0]; if (f) loadVideo(dp.pathForFile(f)); });
  document.addEventListener('dragover', (e) => e.preventDefault());
  document.addEventListener('drop', (e) => e.preventDefault());

  async function loadVideo(path) {
    $('up-file').hidden = false; $('up-file-name').textContent = path.split(/[\\/]/).pop();
    $('up-file-meta').innerHTML = '<span class="x-spin"></span> Reading video…'; $('up-file-badge').innerHTML = ''; $('up-file-thumb').innerHTML = '';
    try {
      const r = await dp.call('media:probe', path);
      const m = r.meta; S.up.file = m; S.up.frames = r.frames; S.up.custom = null; S.up.thumb = r.frames[0] ? r.frames[0].path : null;
      $('up-file-meta').textContent = `${m.width}x${m.height} · ${m.durationText} · ${fmtSize(m.size)}`;
      $('up-file-badge').innerHTML = m.isShort
        ? '<span class="x-chip x-chip--ai">✦ Detected: Vertical, under 60s: YouTube Short + Facebook Reel</span>'
        : `<span class="x-chip">${m.vertical ? 'Vertical video' : 'Horizontal video'} · normal upload</span>`;
      if (r.frames[0]) $('up-file-thumb').innerHTML = `<img src="${r.frames[0].dataUrl}" alt="" />`;
      setSeg($('fb-type'), m.isShort ? 'reel' : 'video');
      if (!$('f-title').value.trim()) { $('f-title').value = m.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').slice(0, 100); $('f-title').dispatchEvent(new Event('input')); }
      renderFrames();
    } catch (e) { $('up-file-meta').textContent = 'Could not read video: ' + e.message; S.up.file = null; }
  }
  $('up-file-remove').addEventListener('click', () => { S.up = { ...S.up, file: null, frames: [], thumb: null, custom: null }; $('up-file').hidden = true; $('up-thumb-card').hidden = true; });

  function renderFrames() {
    $('up-thumb-card').hidden = false;
    const f = S.up.frames.map((fr) => `<button type="button" class="x-frame" data-path="${esc(fr.path)}" aria-pressed="${S.up.thumb === fr.path}"><img src="${fr.dataUrl}" alt=""/><span>${fmtClock(fr.time)}</span></button>`);
    if (S.up.custom) f.push(`<button type="button" class="x-frame" data-path="${esc(S.up.custom.path)}" aria-pressed="${S.up.thumb === S.up.custom.path}"><img src="${S.up.custom.dataUrl}" alt=""/><span>Custom</span></button>`);
    f.push('<button type="button" class="x-frame x-frame--up" id="up-custom"><span>+ Upload custom thumbnail</span></button>');
    $('up-frames').innerHTML = f.join('');
  }
  const fmtClock = (s) => `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
  $('up-frames').addEventListener('click', async (e) => {
    if (e.target.closest('#up-custom')) {
      try { const r = await dp.call('media:pickImage'); if (r) { S.up.custom = r; S.up.thumb = r.path; renderFrames(); } } catch (err) { showError(err); }
      return;
    }
    const b = e.target.closest('.x-frame[data-path]'); if (b) { S.up.thumb = b.dataset.path; renderFrames(); }
  });

  // templates on upload
  $('up-template').addEventListener('change', () => {
    const t = S.templates.find((x) => x.id === $('up-template').value); if (!t) return;
    const d = $('f-desc');
    if (t.footer && !d.value.includes(t.footer.trim())) d.value = (d.value.trim() + '\n' + t.footer).trim();
    if (t.hashtags) addTags(t.hashtags.replace(/\s+/g, ','));
    if (t.privacy) setSeg($('yt-privacy'), t.privacy);
    if (t.fbType) setSeg($('fb-type'), t.fbType);
    if (t.playlistId) $('yt-pl').value = t.playlistId;
    toast(`Template "${t.name}" applied`, 'ok');
  });

  // AI
  $('up-ai').addEventListener('click', async () => {
    if (!S.ai) { showError({ message: 'To use AI, add your OpenAI-compatible API key in Settings.' }); return; }
    const b = $('up-ai'); b.disabled = true; b.innerHTML = '<span class="x-spin"></span> Writing…';
    try {
      const r = await dp.call('ai:generate', { fileName: S.up.file && S.up.file.name, title: $('f-title').value, description: $('f-desc').value, isShort: S.up.file && S.up.file.isShort });
      if (r.title) { $('f-title').value = r.title; $('f-title').dispatchEvent(new Event('input')); }
      if (r.description) $('f-desc').value = r.description;
      if (r.hashtags && r.hashtags.length) addTags(r.hashtags.join(','));
      toast('AI draft ready ✓ (please review and edit)', 'ok');
    } catch (e) { showError(e); } finally { b.disabled = false; b.textContent = '✦ Write with AI'; }
  });

  // schedule
  $('up-when').addEventListener('segchange', (e) => { $('up-sched').hidden = e.detail !== 'later'; if (e.detail === 'later' && !$('f-when').value) suggestTime(); updatePublishLabel(); });
  function toLocalInput(d) { const p = (n) => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`; }
  function suggestTime() {
    const d = new Date(); d.setHours(19, 0, 0, 0);
    if (d.getTime() - Date.now() < 60 * 60 * 1000) d.setDate(d.getDate() + 1);
    $('f-when').value = toLocalInput(d); updateWhenHint();
  }
  function updateWhenHint() {
    const v = $('f-when').value; if (!v) return;
    $('f-when-hint').textContent = `${new Date(v).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })} · YouTube and Facebook will publish at this time, even if your PC is off.`;
  }
  $('f-when').addEventListener('change', updateWhenHint);
  $('up-best').addEventListener('click', () => { suggestTime(); toast('7:00 PM: most of your audience is typically online around this time.'); });
  ['up-yt-on', 'up-fb-on'].forEach((id) => $(id).addEventListener('change', updatePublishLabel));
  function updatePublishLabel() {
    const n = ($('up-yt-on').checked ? 1 : 0) + ($('up-fb-on').checked ? 1 : 0);
    const later = getSeg($('up-when')) === 'later';
    const c = ($('up-yt-on').checked ? upChosen('yt').length : 0) + ($('up-fb-on').checked ? upChosen('fb').length : 0);
    $('up-publish').textContent = n === 0 ? 'Select a platform' : c > 2 ? `${later ? 'Schedule on' : 'Publish to'} ${c} channels / Pages` : `${later ? 'Schedule on' : 'Publish to'} ${n} platform${n > 1 ? 's' : ''}`;
  }

  $('up-publish').addEventListener('click', publish);
  async function publish() {
    const errEl = $('up-error'); errEl.hidden = true;
    const fail = (m) => { errEl.textContent = m; errEl.hidden = false; };
    if (!S.up.file) return fail('Choose a video first.');
    const ytOn = $('up-yt-on').checked, fbOn = $('up-fb-on').checked;
    if (!ytOn && !fbOn) return fail('Turn on at least one platform.');
    if (ytOn && !$('up-yt-acct').value) return fail('YouTube is not connected. Go to Accounts and click Connect YouTube.');
    if (fbOn && !$('up-fb-acct').value) return fail('No Facebook Page connected. Go to Accounts and click Connect Facebook.');
    if (!$('f-title').value.trim()) return fail('Enter a title.');
    let publishAt = null;
    if (getSeg($('up-when')) === 'later') {
      if (!$('f-when').value) return fail('Choose a date and time for the schedule.');
      const d = new Date($('f-when').value);
      if (d.getTime() < Date.now() + 15 * 60 * 1000) return fail('The schedule time must be at least 15 minutes from now.');
      publishAt = d.toISOString();
    }
    const fbType = getSeg($('fb-type')) || 'video';
    if (fbOn && fbType === 'reel' && (S.up.file.duration < 3 || S.up.file.duration > 90)) return fail('A Facebook Reel must be 3 to 90 seconds long. Choose "Video" in the Facebook tab.');
    const hashtags = S.up.tags.filter((t) => t.startsWith('#'));
    let desc = $('f-desc').value.trim();
    const missing = hashtags.filter((h) => !desc.includes(h));
    if (missing.length) desc = (desc + '\n\n' + missing.join(' ')).trim();
    const input = {
      file: S.up.file, title: $('f-title').value.trim(), description: desc, tags: S.up.tags, thumbnail: S.up.thumb, publishAt,
      yt: { enabled: ytOn, channelId: $('up-yt-acct').value, privacy: getSeg($('yt-privacy')) || 'public', categoryId: $('yt-cat').value, playlistId: $('yt-pl').value, madeForKids: getSeg($('yt-kids')) === 'yes', notifySubscribers: $('yt-notify').checked },
      fb: { enabled: fbOn, pageId: $('up-fb-acct').value, type: fbType, caption: $('fb-cap').value.trim() },
    };
    const ytList = ytOn ? upChosen('yt') : [], fbList = fbOn ? upChosen('fb') : [];
    if (ytList.length > 1 || fbList.length > 1) {
      // One job per pair: job i gets YouTube channel i and Facebook Page i. The playlist only belongs to the first channel.
      const n = Math.max(ytList.length, fbList.length);
      const inputs = [];
      for (let i = 0; i < n; i++) {
        const y = ytList[i], f = fbList[i];
        inputs.push({ ...input, yt: { ...input.yt, enabled: !!y, channelId: y || '', playlistId: y && y === input.yt.channelId ? input.yt.playlistId : '' }, fb: { ...input.fb, enabled: !!f, pageId: f || '' } });
      }
      const b = $('up-publish'); b.disabled = true;
      try {
        const r = await dp.call('jobs:createBatch', inputs);
        for (const j of r.jobs.slice().reverse()) if (!S.jobs.find((x) => x.id === j.id)) S.jobs.unshift(j);
        (r.errors || []).forEach((m) => toast(m, 'error'));
        toast(`Added to the queue for ${ytList.length + fbList.length} channels / Pages ✓`, 'ok');
        go('queue');
      } catch (e) { fail(e.message); } finally { b.disabled = false; }
      return;
    }
    try {
      const job = await dp.call('jobs:create', input);
      S.jobs.unshift(job); S.activeJob = job.id;
      showProgress(job);
      $('up-progress').scrollIntoView({ behavior: 'smooth', block: 'center' });
    } catch (e) { fail(e.message); }
  }

  function showProgress(job) {
    $('up-progress').hidden = false;
    const kindYt = job.file.isShort ? 'YouTube Short' : 'YouTube';
    const kindFb = job.fb.type === 'reel' ? 'Facebook Reel' : 'Facebook Video';
    $('prog-yt-label').textContent = kindYt; $('prog-fb-label').textContent = kindFb;
    $('prog-yt-wrap').hidden = !job.yt.enabled; $('prog-fb-wrap').hidden = !job.fb.enabled;
    updateProgress(job);
  }
  function setBar(p, pct, note) { $(`prog-${p}-bar`).style.width = pct + '%'; $(`prog-${p}-pct`).textContent = pct + '%'; if (note !== undefined) $(`prog-${p}-note`).textContent = note; }
  function updateProgress(job) {
    if (job.id !== S.activeJob) return;
    const busy = job.status === 'uploading' || job.status === 'queued';
    $('prog-title').textContent = busy ? (job.status === 'queued' ? 'Queued…' : 'Publishing…') : job.status === 'scheduled' ? 'Scheduled ✓' : job.status === 'done' ? 'Published ✓' : job.status === 'paused' ? 'Paused' : 'Something went wrong';
    $('prog-sub').textContent = busy ? 'Upload in progress. Please keep the app open.' : job.publishAt ? `Both platforms will publish automatically on ${fmtDate(job.publishAt)}.` : '';
    for (const p of ['yt', 'fb']) {
      const st = job[p]; if (!st.enabled) continue;
      const note = st.status === 'failed' ? '✕ ' + st.error : st.warning ? '⚠ ' + st.warning : st.status === 'done' ? '✓ Done' : '';
      setBar(p, st.progress || 0, note);
      $(`prog-${p}-note`).className = st.status === 'failed' ? 'x-err' : st.warning ? 'x-warn' : 'x-tiny';
    }
    const done = !busy;
    $('prog-done').hidden = !done;
    if (done) {
      const chips = [];
      if (job.yt.enabled) chips.push(job.yt.status === 'done' ? `<span class="x-chip x-chip--ok"><i></i>${job.publishAt ? 'Scheduled on' : 'Published on'} YouTube</span>` : '<span class="x-chip x-chip--bad"><i></i>YouTube failed</span>');
      if (job.fb.enabled) chips.push(job.fb.status === 'done' ? `<span class="x-chip x-chip--ok"><i></i>${job.publishAt ? 'Scheduled on' : 'Published on'} Facebook</span>` : '<span class="x-chip x-chip--bad"><i></i>Facebook failed</span>');
      $('prog-chips').innerHTML = chips.join(' ');
      const acts = [];
      if (job.yt.url) acts.push(`<button class="x-btn x-btn--yt" data-open="${esc(job.yt.url)}">View on YouTube</button>`);
      if (job.fb.url) acts.push(`<button class="x-btn x-btn--fb" data-open="${esc(job.fb.url)}">View on Facebook</button>`);
      if (job.yt.url || job.fb.url) acts.push(`<button class="x-btn" data-copy="${esc([job.yt.url, job.fb.url].filter(Boolean).join('\n'))}">Copy links</button>`);
      if (['failed', 'partial'].includes(job.status)) acts.push(`<button class="x-btn x-btn--grad" data-retry="${job.id}">Retry failed</button>`);
      if ([job.yt, job.fb].some((s) => s.errorAction === 'reconnect')) acts.push('<button class="x-btn" data-go="accounts">Reconnect</button>');
      acts.push('<button class="x-btn" id="prog-new">+ New video</button>');
      $('prog-actions').innerHTML = acts.join('');
    }
  }
  document.addEventListener('click', async (e) => {
    const o = e.target.closest('[data-open]'); if (o) { dp.call('shell:open', o.dataset.open).catch(showError); return; }
    const c = e.target.closest('[data-copy]'); if (c) { await dp.call('clipboard:write', c.dataset.copy); toast('Links copied ✓', 'ok'); return; }
    const r = e.target.closest('[data-retry]'); if (r) { try { const j = await dp.call('jobs:retry', r.dataset.retry); onJob(j); } catch (err) { showError(err); } return; }
    if (e.target.closest('#prog-new')) resetUpload();
  });
  function resetUpload() {
    S.up = { file: null, frames: [], thumb: null, custom: null, tags: [] }; S.activeJob = null;
    $('up-file').hidden = true; $('up-thumb-card').hidden = true; $('up-progress').hidden = true;
    $('f-title').value = ''; $('f-desc').value = ''; $('fb-cap').value = ''; renderTags(); $('f-title').dispatchEvent(new Event('input'));
    setSeg($('up-when'), 'now'); $('up-sched').hidden = true; updatePublishLabel();
    $('x-main').scrollTop = 0;
  }

  // ---------- job events ----------
  function onJob(job) {
    const i = S.jobs.findIndex((j) => j.id === job.id);
    if (i >= 0) S.jobs[i] = job; else S.jobs.unshift(job);
    updateProgress(job); renderSide();
    const cur = document.querySelector('.x-screen.is-on');
    if (cur && cur.id === 's-queue') renderQueue();
    if (cur && cur.id === 's-history') renderHistory();
    if (cur && cur.id === 's-dashboard') renderDashboard();
    const up = S.jobs.find((j) => j.status === 'uploading');
    $('foot-left').textContent = up ? `Uploading: ${up.title}` : 'Ready';
  }
  dp.on('job:update', onJob);
  dp.on('job:removed', (id) => { S.jobs = S.jobs.filter((j) => j.id !== id); renderSide(); renderQueue(); renderHistory(); });
  dp.on('job:progress', (p) => {
    const job = S.jobs.find((j) => j.id === p.jobId); if (!job) return;
    job[p.platform].progress = p.pct;
    if (p.jobId === S.activeJob) setBar(p.platform, p.pct, p.note || '');
    const mb = document.querySelector(`[data-minibar="${p.jobId}-${p.platform}"]`); if (mb) mb.style.width = p.pct + '%';
  });
  dp.on('accounts:changed', (a) => { S.accounts = a; S.playlists = {}; renderSide(); fillUploadSelects(); renderAccounts(); renderBulk(); renderLive(); renderCopyright(); });
  dp.on('toast', (t) => toast(t.text, t.type));

  // ---------- status chips ----------
  function platChip(job, p) {
    const st = job[p]; if (!st.enabled) return '';
    const L = p === 'yt' ? 'YT' : 'FB';
    if (st.status === 'done') return job.publishAt && new Date(job.publishAt) > new Date() ? `<span class="x-chip x-chip--${p}"><i></i>${L} Scheduled</span>` : `<span class="x-chip x-chip--ok"><i></i>${L} Published</span>`;
    if (st.status === 'uploading') return `<span class="x-chip x-chip--warn"><i></i>${L} ${st.progress || 0}%</span>`;
    if (st.status === 'failed') return `<span class="x-chip x-chip--bad" title="${esc(st.error)}"><i></i>${L} Failed</span>`;
    return `<span class="x-chip"><i></i>${L} Pending</span>`;
  }
  const STATUS_LABEL = { queued: 'Queued', waiting: 'Waiting for Start', uploading: 'Uploading', paused: 'Paused', failed: 'Failed', partial: 'Partial', done: 'Published', scheduled: 'Scheduled' };
  const STATUS_CLS = { done: 'ok', scheduled: 'fb', failed: 'bad', partial: 'warn', uploading: 'warn', paused: '', queued: '', waiting: 'warn' };
  const statusChip = (j) => `<span class="x-chip ${STATUS_CLS[j.status] ? 'x-chip--' + STATUS_CLS[j.status] : ''}"><i></i>${STATUS_LABEL[j.status] || j.status}</span>`;
  const thumbFor = (j) => (j.thumbnail ? `<span class="x-thumb"><img src="${esc(fileUrl(j.thumbnail))}" alt=""/></span>` : '<span class="x-thumb"></span>');

  function targetNames(j) {
    const n = [];
    if (j.yt && j.yt.enabled) { const c = S.accounts.youtube.find((x) => x.id === j.yt.channelId); n.push('YT: ' + (c ? c.title : 'channel')); }
    if (j.fb && j.fb.enabled) { const p = S.accounts.facebook.pages.find((x) => x.id === j.fb.pageId); n.push('FB: ' + (p ? p.name : 'Page')); }
    return n.length ? ' · ' + esc(n.join(' + ')) : '';
  }

  // ---------- DASHBOARD ----------
  function renderDashboard() {
    const now = new Date(); const month = now.getMonth(), year = now.getFullYear();
    const finished = S.jobs.filter((j) => ['done', 'scheduled', 'partial'].includes(j.status));
    const thisMonth = finished.filter((j) => { const d = new Date(j.createdAt); return d.getMonth() === month && d.getFullYear() === year; }).length;
    const upcoming = S.jobs.filter((j) => j.publishAt && new Date(j.publishAt) > now && j.status !== 'failed').sort((a, b) => new Date(a.publishAt) - new Date(b.publishAt));
    const ytViews = S.jobs.reduce((s, j) => s + ((j.stats && j.stats.ytViews) || 0), 0);
    const fbViews = S.jobs.reduce((s, j) => s + ((j.stats && j.stats.fbViews) || 0), 0);
    const statsAt = S.jobs.map((j) => j.stats && j.stats.at).filter(Boolean).sort().pop();
    const nm = (S.accounts.youtube[0] && S.accounts.youtube[0].title) || (S.accounts.facebook.user && S.accounts.facebook.user.name) || '';
    $('dash-hello').textContent = 'Welcome' + (nm ? ', ' + nm : '');
    $('dash-sub').textContent = now.toLocaleDateString('en-IN', { month: 'long', year: 'numeric' }) + ' at a glance';
    $('dash-stats').innerHTML = `
      <div class="x-card x-stat"><span class="x-lab">Videos uploaded this month</span><span class="x-fig">${thisMonth}</span><span class="x-tag">Total ${finished.length} uploads</span></div>
      <div class="x-card x-stat"><span class="x-lab">Scheduled</span><span class="x-fig">${upcoming.length}</span><span class="x-tag">${upcoming[0] ? 'Next: ' + fmtDate(upcoming[0].publishAt) : 'Nothing scheduled'}</span></div>
      <div class="x-card x-stat"><span class="x-lab"><span class="x-chip x-chip--yt">YT</span> Total views (app uploads)</span><span class="x-fig">${fmtNum(ytViews)}</span><span class="x-tag">${statsAt ? 'Updated ' + fmtDate(statsAt) : 'Click Refresh views'}</span></div>
      <div class="x-card x-stat"><span class="x-lab"><span class="x-chip x-chip--fb">FB</span> Total views (app uploads)</span><span class="x-fig">${fmtNum(fbViews)}</span><span class="x-tag">${statsAt ? 'Updated ' + fmtDate(statsAt) : 'Click Refresh views'}</span></div>`;
    const recent = S.jobs.slice(0, 5);
    $('dash-recent').innerHTML = recent.length ? recent.map((j) => `<div class="x-row">${thumbFor(j)}<div class="x-qrow-meta"><p class="x-rowtitle">${esc(j.title)}</p><p class="x-tiny">${j.file.isShort ? 'Short + Reel' : 'Video'} · ${esc(j.file.durationText || '')}</p></div>${platChip(j, 'yt')}${platChip(j, 'fb')}<span class="x-tiny">${fmtDay(j.createdAt)}</span>${j.yt.videoId || j.fb.videoId ? `<button class="x-btn x-btn--sm" data-edit="${j.id}" title="Edit">✎</button>` : ''}<button class="x-btn x-btn--sm x-btn--danger" data-vdel="${j.id}" title="Delete">🗑</button></div>`).join('')
      : '<div class="x-empty">No uploads yet. <button class="x-btn x-btn--grad" data-go="upload" style="margin-left:8px">+ Upload your first video</button></div>';
  }
  async function refreshStats(btn) {
    btn.disabled = true; const t = btn.textContent; btn.innerHTML = '<span class="x-spin"></span> Loading…';
    try { const r = await dp.call('jobs:refreshStats'); S.jobs = r.jobs; (r.errors || []).forEach((e) => toast(e, 'error')); renderDashboard(); renderHistory(); toast('Views updated ✓', 'ok'); } catch (e) { showError(e); } finally { btn.disabled = false; btn.textContent = t; }
  }
  $('dash-refresh').addEventListener('click', (e) => refreshStats(e.currentTarget));
  $('h-refresh').addEventListener('click', (e) => refreshStats(e.currentTarget));

  // ---------- QUEUE ----------
  function startOfWeek(d) { const x = new Date(d); const day = (x.getDay() + 6) % 7; x.setDate(x.getDate() - day); x.setHours(0, 0, 0, 0); return x; }
  $('q-prev').onclick = () => { S.weekStart.setDate(S.weekStart.getDate() - 7); renderQueue(); };
  $('q-next').onclick = () => { S.weekStart.setDate(S.weekStart.getDate() + 7); renderQueue(); };
  $('q-today').onclick = () => { S.weekStart = startOfWeek(new Date()); renderQueue(); };
  function renderQueue() {
    const ws = new Date(S.weekStart); const we = new Date(ws); we.setDate(we.getDate() + 7);
    const days = [...Array(7)].map((_, i) => { const d = new Date(ws); d.setDate(d.getDate() + i); return d; });
    $('q-week-label').textContent = `Week of ${days[0].toLocaleDateString('en-IN', { month: 'short', day: 'numeric' })} to ${days[6].toLocaleDateString('en-IN', { month: 'short', day: 'numeric', year: 'numeric' })}`;
    const when = (j) => new Date(j.publishAt || j.finishedAt || j.createdAt);
    const inWeek = S.jobs.filter((j) => { const d = when(j); return d >= ws && d < we; });
    const slots = [['Morning', 0, 12], ['Afternoon', 12, 17], ['Evening', 17, 24]];
    let html = '<div></div>' + days.map((d) => `<div class="x-cal__h">${d.toLocaleDateString('en-IN', { weekday: 'short' })}<b>${d.getDate()}</b></div>`).join('');
    for (const [name, a, b] of slots) {
      html += `<div class="x-cal__t">${name}</div>`;
      for (const d of days) {
        const evs = inWeek.filter((j) => { const t = when(j); return t.toDateString() === d.toDateString() && t.getHours() >= a && t.getHours() < b; });
        html += `<div class="x-cal__c">${evs.map((j) => { const cls = j.yt.enabled && j.fb.enabled ? 'both' : j.yt.enabled ? 'yt' : 'fb'; return `<div class="x-ev x-ev--${cls}" title="${esc(j.title)} · ${STATUS_LABEL[j.status]}"><b>${when(j).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' })}</b>${esc(j.title.slice(0, 28))}</div>`; }).join('')}</div>`;
      }
    }
    $('q-cal').innerHTML = html;
    const active = S.jobs.filter((j) => ['uploading', 'queued', 'waiting', 'paused', 'failed', 'partial'].includes(j.status) || (j.status === 'scheduled' && j.publishAt && new Date(j.publishAt) > new Date()));
    $('q-list').innerHTML = active.length ? active.map((j) => {
      const errs = ['yt', 'fb'].filter((p) => j[p].enabled && j[p].error).map((p) => `<p class="x-err">${p === 'yt' ? 'YouTube' : 'Facebook'}: ${esc(j[p].error)}</p>`).join('');
      const bars = j.status === 'uploading' ? ['yt', 'fb'].filter((p) => j[p].enabled).map((p) => `<div class="x-minibar" title="${p}"><i data-minibar="${j.id}-${p}" style="width:${j[p].progress || 0}%;background:var(--x-${p})"></i></div>`).join('') : '';
      const btns = [];
      if (j.status === 'waiting') btns.push(`<button class="x-btn x-btn--grad x-btn--sm" data-qa="resume" data-id="${j.id}">▶ Start</button>`);
      if (['uploading', 'queued', 'waiting'].includes(j.status)) btns.push(`<button class="x-btn x-btn--sm" data-qa="pause" data-id="${j.id}">❚❚ Pause</button>`);
      if (j.status === 'paused') btns.push(`<button class="x-btn x-btn--sm" data-qa="resume" data-id="${j.id}">▶ Resume</button>`);
      if (['failed', 'partial'].includes(j.status)) btns.push(`<button class="x-btn x-btn--grad x-btn--sm" data-qa="retry" data-id="${j.id}">↻ Retry</button>`);
      if (['yt', 'fb'].some((p) => j[p].errorAction === 'reconnect')) btns.push('<button class="x-btn x-btn--sm" data-go="accounts">Reconnect</button>');
      if (j.status !== 'uploading') btns.push(`<button class="x-btn x-btn--sm x-btn--danger" data-qa="remove" data-id="${j.id}" title="Remove from queue">✕</button>`);
      return `<div class="x-row" style="align-items:flex-start">${thumbFor(j)}<div class="x-qrow-meta"><p class="x-rowtitle">${esc(j.title)}</p><p class="x-tiny">${j.publishAt ? 'Publish: ' + fmtDate(j.publishAt) : 'Publish now'} · ${j.source === 'watch' ? 'Watch folder' : j.source === 'bulk' ? 'Bulk' : 'Manual'} · ${esc(j.file.name)}${targetNames(j)}</p>${bars}${errs}</div><div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center">${platChip(j, 'yt')}${platChip(j, 'fb')}${statusChip(j)}${btns.join('')}</div></div>`;
    }).join('') : '<div class="x-empty">The queue is empty. Scheduled and in-progress uploads appear here.</div>';
  }
  $('q-list').addEventListener('click', async (e) => {
    const b = e.target.closest('[data-qa]'); if (!b) return;
    if (b.dataset.qa === 'remove' && !confirm('Remove this job from the queue? (Videos already uploaded will stay on the platform.)')) return;
    try { const r = await dp.call('jobs:' + b.dataset.qa, b.dataset.id); if (r && r.id) onJob(r); } catch (err) { showError(err); }
  });

  // ---------- ACCOUNTS ----------
  const favBtn = (kind, id) => { const on = isFav(kind, id); return `<button type="button" class="x-pk-star${on ? ' is-on' : ''}" data-fav="${kind}" data-id="${esc(id)}" title="${on ? 'Remove from favourites' : 'Add to favourites (shows first when choosing channels)'}">${on ? '★' : '☆'}</button>`; };
  function renderAccounts() {
    const a = S.accounts;
    const ytList = a.youtube.map((c) => `<div class="x-acctcard" data-n="${esc(String(c.title || '').toLowerCase())}">${favBtn('yt', c.id)}${avatar(c.avatar, 'x-av--yt', 'YT')}<div style="flex:1;min-width:0"><b>${esc(c.title)}</b><p class="x-tiny"><span class="x-chip x-chip--ok"><i></i>Connected</span> YouTube channel</p></div><button class="x-btn x-btn--sm" data-acc="yt-connect">Reconnect</button><button class="x-btn x-btn--sm x-btn--danger" data-disc="youtube" data-id="${esc(c.id)}">Disconnect</button></div>`).join('');
    const fbList = a.facebook.pages.map((p) => `<div class="x-acctcard" data-n="${esc(String(p.name || '').toLowerCase())}">${favBtn('fb', p.id)}${avatar(p.avatar, 'x-av--fb', 'FB')}<div style="flex:1;min-width:0"><b>${esc(p.name)}</b><p class="x-tiny"><span class="x-chip x-chip--ok"><i></i>Connected</span> Facebook Page${p.expiresAt ? ' · login valid till ' + fmtDate(p.expiresAt) : ''}</p></div><button class="x-btn x-btn--sm" data-acc="fb-connect">Reconnect</button><button class="x-btn x-btn--sm x-btn--danger" data-disc="facebook" data-id="${esc(p.id)}">Disconnect</button></div>`).join('');
    $('acct-grid').innerHTML = `
      <div class="x-card" style="display:grid;gap:12px"><div style="display:flex;gap:10px;align-items:center"><span class="x-badge-p x-badge-p--yt">YT</span><h3>YouTube</h3></div>
        ${ytList}
        <button class="x-btn x-btn--yt x-big-connect" data-acc="yt-connect">${a.youtube.length ? '+ Add another channel' : 'Connect YouTube'}</button>
        <p class="x-tiny">Google sign-in opens in your browser. Sign in, click "Allow", then return here.</p>
        <p class="x-tiny">Multiple channels on one Gmail account? Click "+ Add another channel", choose the same Gmail account, then select the next channel. Each channel only needs to be added once; the app remembers them all.</p></div>
      <div class="x-card" style="display:grid;gap:12px"><div style="display:flex;gap:10px;align-items:center"><span class="x-badge-p x-badge-p--fb">FB</span><h3>Facebook</h3></div>
        ${fbList}
        <button class="x-btn x-btn--fb x-big-connect" data-acc="fb-connect">${a.facebook.pages.length ? '+ Add / change Pages' : 'Connect Facebook'}</button>
        <p class="x-tiny">Facebook sign-in opens in a small window. Select your Page and click Continue.</p></div>`;
    if ($('acct-q')) $('acct-q').closest('.x-acct-tools').hidden = a.youtube.length + a.facebook.pages.length < 8;
    filterAccounts();
    renderGroups();
  }
  $('acct-grid').addEventListener('click', async (e) => {
    const fv = e.target.closest('[data-fav]');
    if (fv) { await toggleFav(fv.dataset.fav, fv.dataset.id); renderAccounts(); return; }
    const d = e.target.closest('[data-disc]');
    if (d) { if (!confirm('Disconnect this account?')) return; S.accounts = await dp.call('accounts:disconnect', d.dataset.disc, d.dataset.id); renderAccounts(); renderSide(); fillUploadSelects(); return; }
    const c = e.target.closest('[data-acc]'); if (!c) return;
    if (c.dataset.acc === 'yt-connect') connectYouTube(); else connectFacebook();
  });
  async function connectYouTube() {
    if (!S.cfg.youtubeReady) return showError({ action: 'setup', message: 'Connecting YouTube requires a Google Client ID (one-time). Paste it in Settings > Developer setup.' });
    const close = modal('<h3>Sign in from your browser</h3><p class="x-muted">A Google sign-in popup has opened. Choose your YouTube account and click <b>Allow</b>.</p><p class="x-tiny" style="margin-top:10px"><span class="x-spin"></span> Waiting…</p><div class="x-actions"><button class="x-btn" data-close>Cancel</button></div>');
    try { const ch = await dp.call('accounts:connectYouTube'); close(); toast(ch.existed ? `${ch.title} was already connected (login refreshed ✓). To add a new channel, select a different channel in Google.` : `YouTube connected: ${ch.title} ✓ (${S.accounts.youtube.length + 1} channels)`, 'ok'); }
    catch (e) { close(); if (e.code !== 'CANCELED') showError(e); }
  }
  async function connectFacebook() {
    if (!S.cfg.facebookReady) return showError({ action: 'setup', message: 'Connecting Facebook requires a Facebook App ID (one-time). Paste it in Settings > Developer setup.' });
    try {
      const r = await dp.call('accounts:connectFacebook');
      modal(`<h3>Which Pages do you want to post to?</h3><p class="x-muted">Hi ${esc(r.user.name)}, select your Pages:</p>
        ${r.pages.map((p, i) => `<label class="x-check"><input type="checkbox" value="${esc(p.id)}" ${i === 0 ? 'checked' : ''}/>${avatar(p.avatar, 'x-av--fb', 'FB')}<span><b>${esc(p.name)}</b><span class="x-tiny" style="display:block">${esc(p.category || '')}</span></span></label>`).join('')}
        <div class="x-actions"><button class="x-btn" data-close>Cancel</button><button class="x-btn x-btn--fb" id="m-save">Save</button></div>`,
      (el, close) => el.querySelector('#m-save').onclick = async () => {
        const ids = [...el.querySelectorAll('input:checked')].map((i) => i.value);
        if (!ids.length) return toast('Select at least one Page', 'error');
        try { await dp.call('accounts:saveFacebookPages', ids); close(); toast('Facebook Page connected ✓', 'ok'); } catch (err) { showError(err); }
      });
    } catch (e) { if (e.code !== 'CANCELED') showError(e); }
  }

  // ---------- TEMPLATES ----------
  function renderTemplates() {
    $('tpl-grid').innerHTML = S.templates.map((t) => `<div class="x-card" style="display:grid;gap:8px"><h3>${esc(t.name)}</h3>
      <p class="x-tiny">Privacy: ${esc(t.privacy || 'public')} · Facebook: ${t.fbType === 'reel' ? 'Reel' : 'Video'}${t.playlistId ? ' · Playlist set' : ''}</p>
      <p class="x-muted" style="white-space:pre-wrap">${esc((t.footer || '').trim() || 'No footer')}</p>
      <p>${(t.hashtags || '').split(/\s+/).filter(Boolean).map((h) => `<span class="x-chip">${esc(h)}</span>`).join(' ')}</p>
      <div style="display:flex;gap:6px"><button class="x-btn x-btn--sm" data-tedit="${esc(t.id)}">Edit</button><button class="x-btn x-btn--sm" data-tuse="${esc(t.id)}">Use</button><button class="x-btn x-btn--sm x-btn--danger" data-tdel="${esc(t.id)}">Delete</button>${S.settings.defaultTemplateId === t.id ? '<span class="x-chip x-chip--ai">Default</span>' : ''}</div></div>`).join('') || '<div class="x-empty">No templates yet. Click "+ New template".</div>';
  }
  $('tpl-new').onclick = () => editTemplate({ name: '', footer: '', hashtags: '', privacy: S.settings.defaultPrivacy, playlistId: '', fbType: 'video' });
  $('tpl-grid').addEventListener('click', async (e) => {
    const ed = e.target.closest('[data-tedit]'); if (ed) return editTemplate({ ...S.templates.find((t) => t.id === ed.dataset.tedit) });
    const del = e.target.closest('[data-tdel]');
    if (del && confirm('Delete this template?')) { await dp.call('templates:delete', del.dataset.tdel); S.templates = await dp.call('templates:list'); renderTemplates(); fillUploadSelects(); }
    const use = e.target.closest('[data-tuse]'); if (use) { go('upload'); $('up-template').value = use.dataset.tuse; $('up-template').dispatchEvent(new Event('change')); }
  });
  async function editTemplate(t) {
    const ch = S.accounts.youtube[0];
    let pls = [];
    if (ch) { try { pls = S.playlists[ch.id] || (S.playlists[ch.id] = await dp.call('yt:playlists', ch.id)); } catch (_) {} }
    modal(`<h3>${t.id ? 'Edit template' : 'New template'}</h3>
      <div class="x-field"><label>Name</label><input type="text" id="t-name" value="${esc(t.name)}" placeholder="e.g. Daily Vlog"/></div>
      <div class="x-field"><label>Description footer</label><textarea id="t-footer" placeholder="Added to the end of every video description">${esc(t.footer)}</textarea></div>
      <div class="x-field"><label>Hashtags</label><input type="text" id="t-tags" value="${esc(t.hashtags)}" placeholder="#vlog #travel"/></div>
      <div class="x-grid2" style="grid-template-columns:1fr 1fr;gap:10px">
        <div class="x-field"><label>YouTube privacy</label><select id="t-priv">${['public', 'unlisted', 'private'].map((p) => `<option ${t.privacy === p ? 'selected' : ''}>${p}</option>`).join('')}</select></div>
        <div class="x-field"><label>Facebook</label><select id="t-fb"><option value="video" ${t.fbType !== 'reel' ? 'selected' : ''}>Video</option><option value="reel" ${t.fbType === 'reel' ? 'selected' : ''}>Reel</option></select></div>
      </div>
      <div class="x-field"><label>YouTube playlist</label><select id="t-pl"><option value="">None</option>${pls.map((p) => `<option value="${esc(p.id)}" ${t.playlistId === p.id ? 'selected' : ''}>${esc(p.title)}</option>`).join('')}</select>${ch ? '' : '<span class="x-hint">Playlists appear after you connect YouTube.</span>'}</div>
      <div class="x-actions"><button class="x-btn" data-close>Cancel</button><button class="x-btn x-btn--grad" id="t-save">Save</button></div>`,
    (el, close) => el.querySelector('#t-save').onclick = async () => {
      const name = el.querySelector('#t-name').value.trim(); if (!name) return toast('Enter a template name', 'error');
      await dp.call('templates:save', { ...t, name, footer: el.querySelector('#t-footer').value, hashtags: el.querySelector('#t-tags').value.trim(), privacy: el.querySelector('#t-priv').value, fbType: el.querySelector('#t-fb').value, playlistId: el.querySelector('#t-pl').value });
      S.templates = await dp.call('templates:list'); renderTemplates(); fillUploadSelects(); close(); toast('Template saved ✓', 'ok');
    });
  }

  // ---------- THUMBNAIL PICKER (bulk + edit) ----------
  // frames: 3 auto thumbnails extracted from the video; a custom image can also be chosen. done({path,dataUrl} | 'none')
  function pickThumb({ frames, current, allowNone = true }, done) {
    const opts = (frames || []).map((f, i) => `<button type="button" class="x-tp${current === f.path ? ' on' : ''}" data-tpi="${i}"><img src="${f.dataUrl}" alt=""/><span>Auto ${i + 1}</span></button>`).join('');
    modal(`<h3>Choose thumbnail</h3><p class="x-tiny" style="margin-bottom:10px">Pick one of 3 auto thumbnails from the video, or your own image (JPG/PNG, up to 2 MB, 1280x720 recommended).</p>
      <div class="x-tps">${opts || '<span class="x-tiny">No auto thumbnails available (video file not found).</span>'}</div>
      <div class="x-actions" style="flex-wrap:wrap">${allowNone ? '<button class="x-btn" data-tpnone>Let YouTube choose</button>' : ''}<button class="x-btn x-btn--grad" data-tpup>⤒ Upload your own thumbnail</button><button class="x-btn" data-close>Cancel</button></div>`, (bg, close) => {
      bg.querySelectorAll('[data-tpi]').forEach((b) => b.onclick = () => { close(); done(frames[Number(b.dataset.tpi)]); });
      const n = bg.querySelector('[data-tpnone]'); if (n) n.onclick = () => { close(); done('none'); };
      bg.querySelector('[data-tpup]').onclick = async () => { try { const r = await dp.call('media:pickImage'); if (r) { close(); done(r); } } catch (e) { showError(e); } };
    });
  }

  // ---------- EDIT (after upload) ----------
  async function editJob(id) {
    const j = S.jobs.find((x) => x.id === id); if (!j) return;
    const st = { tags: (j.tags || []).join(', '), thumb: null };
    const privOpts = j.publishAt && new Date(j.publishAt) > new Date() ? '' : `<div class="x-field"><label>Privacy (YouTube)</label><select name="priv"><option value="">Keep current</option><option value="public">Public</option><option value="unlisted">Unlisted</option><option value="private">Private</option></select></div>`;
    modal(`<div class="x-cr-mail x-edit"><h3>Edit video</h3><p class="x-tiny" style="margin-bottom:10px">${esc(targetNames(j).replace(/^ · /, '') || j.file.name)} · changes are saved directly to YouTube${j.fb.videoId ? ' and Facebook' : ''}.</p>
      <div class="x-field"><label>Title</label><input type="text" name="title" maxlength="100" value="${esc(j.title)}"/></div>
      <div class="x-field"><label>Description</label><textarea name="desc" style="min-height:160px">${esc(j.description || '')}</textarea></div>
      <div class="x-field"><label>Tags</label><div data-edtags></div></div>
      ${privOpts}
      <div class="x-field"><label>Thumbnail</label><div style="display:flex;gap:10px;align-items:center"><span class="x-thumb" data-edthumbimg style="width:120px;height:68px">${j.thumbnail ? `<img src="${esc(fileUrl(j.thumbnail))}" alt=""/>` : ''}</span><button class="x-btn x-btn--sm" data-edthumb>🖼 Change thumbnail</button></div></div>
      <p class="x-err" data-err hidden></p>
      <div class="x-actions"><button class="x-btn" data-close>Cancel</button><button class="x-btn x-btn--grad" data-save>✓ Save</button></div></div>`, (bg, close) => {
      const tagsBox = bg.querySelector('[data-edtags]');
      const drawTags = () => {
        tagsBox.innerHTML = chipsHtml(st.tags, 'data-edbox="1"');
        const inp = tagsBox.querySelector('[data-taginp]');
        const add = () => { if (inp.value.trim()) { st.tags = tagList([st.tags, inp.value].join(', ')).join(', '); drawTags(); tagsBox.querySelector('[data-taginp]').focus(); } };
        inp.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ',') { e.preventDefault(); add(); } else if (e.key === 'Backspace' && !inp.value) { const l = tagList(st.tags); l.pop(); st.tags = l.join(', '); drawTags(); tagsBox.querySelector('[data-taginp]').focus(); } });
        inp.addEventListener('blur', add);
        tagsBox.querySelectorAll('[data-tagdel]').forEach((c) => c.onclick = () => { const l = tagList(st.tags); l.splice(Number(c.dataset.tagdel), 1); st.tags = l.join(', '); drawTags(); });
      };
      drawTags();
      bg.querySelector('[data-edthumb]').onclick = async () => {
        const b = bg.querySelector('[data-edthumb]'); b.disabled = true; b.innerHTML = '<span class="x-spin"></span>';
        let frames = []; try { frames = await dp.call('media:frames', j.file.path); } catch (_) {}
        b.disabled = false; b.textContent = '🖼 Change thumbnail';
        pickThumb({ frames, current: null, allowNone: false }, (r) => { if (r && r !== 'none') { st.thumb = r; bg.querySelector('[data-edthumbimg]').innerHTML = `<img src="${r.dataUrl}" alt=""/>`; } });
      };
      bg.querySelector('[data-save]').onclick = async () => {
        const b = bg.querySelector('[data-save]'); const er = bg.querySelector('[data-err]'); er.hidden = true;
        const pend = tagsBox.querySelector('[data-taginp]'); if (pend && pend.value.trim()) st.tags = tagList([st.tags, pend.value].join(', ')).join(', ');
        b.disabled = true; b.innerHTML = '<span class="x-spin"></span> Saving…';
        try {
          const pv = bg.querySelector('[name=priv]');
          const r = await dp.call('jobs:edit', j.id, { title: bg.querySelector('[name=title]').value, description: bg.querySelector('[name=desc]').value, tags: tagList(st.tags), privacy: pv ? pv.value : '', thumbnail: st.thumb ? st.thumb.path : null });
          onJob(r.job); close(); (r.warnings || []).forEach((w) => toast(w, 'error')); toast('Video updated ✓', 'ok');
        } catch (e) { er.textContent = e.message; er.hidden = false; b.disabled = false; b.textContent = '✓ Save'; }
      };
    });
  }
  document.addEventListener('click', (e) => { const ed = e.target.closest('[data-edit]'); if (ed) editJob(ed.dataset.edit); const dl = e.target.closest('[data-vdel]'); if (dl) deleteJobUi(dl.dataset.vdel); });
  function deleteJobUi(id) {
    const j = S.jobs.find((x) => x.id === id); if (!j) return;
    const remote = !!(j.yt.videoId || j.fb.videoId);
    modal(`<h3>🗑 Delete video</h3><p style="margin:6px 0 4px"><b>${esc(j.title)}</b></p><p class="x-tiny" style="margin-bottom:12px">${esc(targetNames(j).replace(/^ · /, ''))}</p>
      ${remote ? `<p class="x-warn" style="margin-bottom:12px">"Also delete from ${j.yt.videoId ? 'YouTube' : ''}${j.yt.videoId && j.fb.videoId ? ' + ' : ''}${j.fb.videoId ? 'Facebook' : ''}" permanently deletes the video. This cannot be undone.</p>` : ''}
      <p class="x-err" data-err hidden></p>
      <div class="x-actions" style="flex-wrap:wrap"><button class="x-btn" data-close>Cancel</button><button class="x-btn" data-local>Remove from app only</button>${remote ? `<button class="x-btn x-btn--danger" data-remote>Also delete from ${j.yt.videoId ? 'YouTube' : 'Facebook'}${j.yt.videoId && j.fb.videoId ? ' + FB' : ''}</button>` : ''}</div>`, (bg, close) => {
      const run = async (rem, b) => {
        const er = bg.querySelector('[data-err]'); er.hidden = true; bg.querySelectorAll('button').forEach((x) => x.disabled = true); b.innerHTML = '<span class="x-spin"></span> Deleting…';
        try { const r = await dp.call('jobs:deleteVideo', j.id, { remote: rem }); S.jobs = S.jobs.filter((x) => x.id !== j.id); renderSide(); renderHistory(); renderDashboard(); close(); (r.warnings || []).forEach((w) => toast(w, 'error')); toast(rem ? 'Video deleted from the channel ✓' : 'Removed from the app ✓', 'ok'); }
        catch (e) { er.textContent = e.message; er.hidden = false; bg.querySelectorAll('button').forEach((x) => x.disabled = false); b.textContent = rem ? 'Try again' : 'Remove from app only'; }
      };
      bg.querySelector('[data-local]').onclick = (e) => run(false, e.currentTarget);
      const rb = bg.querySelector('[data-remote]'); if (rb) rb.onclick = (e) => { if (confirm('Are you sure? The video will be permanently deleted from the channel.')) run(true, e.currentTarget); };
    });
  }

  // ---------- HISTORY ----------
  ['h-search', 'h-status', 'h-plat'].forEach((id) => $(id).addEventListener('input', renderHistory));
  function renderHistory() {
    const q = $('h-search').value.toLowerCase(), st = $('h-status').value, pl = $('h-plat').value;
    const rows = S.jobs.filter((j) => ['done', 'scheduled', 'partial', 'failed'].includes(j.status))
      .filter((j) => !q || j.title.toLowerCase().includes(q) || j.file.name.toLowerCase().includes(q))
      .filter((j) => !st || j.status === st)
      .filter((j) => !pl || j[pl].enabled);
    $('h-body').innerHTML = rows.length ? rows.map((j) => `<tr>
      <td><div style="display:flex;gap:10px;align-items:center">${thumbFor(j).replace('x-thumb"', 'x-thumb" style="width:64px;height:38px"')}<div style="min-width:0"><b>${esc(j.title)}</b><div class="x-tiny">${esc(j.file.name)}</div></div></div></td>
      <td>${j.yt.enabled ? '<span class="x-badge-p x-badge-p--yt" style="display:inline-grid">YT</span>' : ''} ${j.fb.enabled ? '<span class="x-badge-p x-badge-p--fb" style="display:inline-grid">FB</span>' : ''}</td>
      <td class="x-tiny">${fmtDate(j.publishAt || j.createdAt)}</td>
      <td class="x-mono">${fmtNum(j.stats && j.stats.ytViews)}</td><td class="x-mono">${fmtNum(j.stats && j.stats.fbViews)}</td>
      <td>${statusChip(j)}</td>
      <td><div style="display:flex;gap:6px">${j.yt.url ? `<button class="x-btn x-btn--yt x-btn--sm" data-open="${esc(j.yt.url)}">YT</button>` : ''}${j.fb.url ? `<button class="x-btn x-btn--fb x-btn--sm" data-open="${esc(j.fb.url)}">FB</button>` : ''}${j.yt.url || j.fb.url ? `<button class="x-btn x-btn--sm" data-copy="${esc([j.yt.url, j.fb.url].filter(Boolean).join('\n'))}">Copy</button>` : ''}${j.yt.videoId || j.fb.videoId ? `<button class="x-btn x-btn--sm" data-edit="${j.id}" title="Edit title, description, tags and thumbnail">✎ Edit</button>` : ''}<button class="x-btn x-btn--sm x-btn--danger" data-vdel="${j.id}" title="Delete">🗑</button>${['failed', 'partial'].includes(j.status) ? `<button class="x-btn x-btn--sm" data-retry="${j.id}">Retry</button>` : ''}</div></td></tr>`).join('')
      : '<tr><td colspan="7"><div class="x-empty">No uploads found.</div></td></tr>';
  }

  // ---------- SETTINGS ----------
  async function saveSettings(patch, msg) {
    try { S.settings = await dp.call('settings:set', patch); if (msg !== false) toast(msg || 'Saved ✓', 'ok'); } catch (e) { showError(e); }
  }
  function renderSettings() {
    const s = S.settings, dev = s.dev || {};
    $('set-card').innerHTML = `
      <div class="x-set"><div class="x-set__t"><b>Default privacy (YouTube)</b><p class="x-tiny">Pre-selected for every new upload.</p></div><div class="x-set__c"><select id="s-priv">${['public', 'unlisted', 'private'].map((p) => `<option ${s.defaultPrivacy === p ? 'selected' : ''}>${p}</option>`).join('')}</select></div></div>
      <div class="x-set"><div class="x-set__t"><b>Auto-retry on failure</b><p class="x-tiny">Number of automatic retries after a network problem.</p></div><div class="x-set__c"><select id="s-retry">${[0, 1, 2, 3, 5].map((n) => `<option value="${n}" ${Number(s.retryCount) === n ? 'selected' : ''}>${n} times</option>`).join('')}</select></div></div>
      <div class="x-set"><div class="x-set__t"><b>Watch folder</b><p class="x-tiny">New videos in this folder are added to the queue automatically (with the default template).</p></div>
        <div class="x-set__c" style="display:grid;gap:8px;min-width:320px"><div style="display:flex;gap:6px"><input type="text" id="s-wf" value="${esc(s.watchFolder)}" readonly placeholder="Choose a folder"/><button class="x-btn" id="s-wf-pick">Browse</button></div>
          <label class="x-switch"><input type="checkbox" id="s-wf-on" ${s.watchEnabled ? 'checked' : ''}/><span class="x-track"></span>Watch folder ON</label>
          <label class="x-switch"><input type="checkbox" id="s-wf-auto" ${s.watchAutoPublish ? 'checked' : ''}/><span class="x-track"></span>Upload immediately without asking</label>
          <select id="s-deftpl"><option value="">Default template: none</option>${S.templates.map((t) => `<option value="${esc(t.id)}" ${s.defaultTemplateId === t.id ? 'selected' : ''}>Default template: ${esc(t.name)}</option>`).join('')}</select></div></div>
      <div class="x-set"><div class="x-set__t"><b>Start with Windows</b><p class="x-tiny">Opens the app minimized when your PC starts.</p></div><div class="x-set__c"><label class="x-switch"><input type="checkbox" id="s-boot" ${s.startWithWindows ? 'checked' : ''}/><span class="x-track"></span>On</label></div></div>
      <div class="x-set"><div class="x-set__t"><b>Language</b><p class="x-tiny">Menu labels and AI-generated text.</p></div><div class="x-set__c"><select id="s-lang"><option value="en" ${s.language !== 'hi' ? 'selected' : ''}>English</option><option value="hi" ${s.language === 'hi' ? 'selected' : ''}>हिंदी</option></select></div></div>
      <div class="x-set"><div class="x-set__t"><b>Write with AI (optional)</b><p class="x-tiny">OpenAI or any OpenAI-compatible API. Your key is stored only on this PC.</p></div>
        <div class="x-set__c" style="display:grid;gap:8px;min-width:320px"><input type="text" id="s-ai-url" value="${esc(s.ai.baseUrl)}" placeholder="https://api.openai.com/v1"/><input type="text" id="s-ai-model" value="${esc(s.ai.model)}" placeholder="gpt-4o-mini"/><input type="text" id="s-ai-key" value="${s.ai.apiKey ? '••••••••' + esc(s.ai.apiKey.slice(-4)) : ''}" placeholder="API key (sk-...)"/><button class="x-btn" id="s-ai-save">Save AI settings</button></div></div>
      <div class="x-set" style="display:block">
        <details class="x-dev"><summary>Developer setup (one-time) · ${S.cfg.youtubeReady ? '<span class="x-chip x-chip--ok"><i></i>Google OK</span>' : '<span class="x-chip x-chip--warn"><i></i>Google missing</span>'} ${S.cfg.facebookReady ? '<span class="x-chip x-chip--ok"><i></i>Facebook OK</span>' : '<span class="x-chip x-chip--warn"><i></i>Facebook missing</span>'}</summary>
          <p class="x-tiny" style="margin:8px 0 12px">Get these values by following the steps in SETUP_GUIDE. ${S.cfg.configFile ? 'config.json found: ' + esc(S.cfg.configFile) + '. ' : ''}Values entered here take priority over config.json.</p>
          <div class="x-grid2" style="grid-template-columns:1fr 1fr;gap:10px">
            <div class="x-field"><label>Google OAuth Client ID</label><input type="text" id="d-gid" value="${esc(dev.googleClientId)}" placeholder="xxxx.apps.googleusercontent.com"/></div>
            <div class="x-field"><label>Google Client Secret</label><input type="text" id="d-gsec" value="${dev.googleClientSecret ? '••••••' : ''}" placeholder="GOCSPX-..."/></div>
            <div class="x-field"><label>Facebook App ID</label><input type="text" id="d-fid" value="${esc(dev.fbAppId)}" placeholder="1234567890"/></div>
            <div class="x-field"><label>Facebook App Secret <span class="x-tiny">(optional, for long-lived login)</span></label><input type="text" id="d-fsec" value="${dev.fbAppSecret ? '••••••' : ''}" placeholder="optional"/></div>
            <div class="x-field"><label>Graph API version</label><input type="text" id="d-fver" value="${esc(dev.fbGraphVersion || S.cfg.fbGraphVersion || '')}" placeholder="v23.0"/></div>
          </div>
          <button class="x-btn x-btn--grad" id="d-save">Save developer setup</button>
        </details></div>
      <div class="x-set" id="s-about"><div class="x-set__t"><b>About</b><p class="x-tiny">App information.</p></div>
        <div class="x-set__c x-about"><span><b>DualPost Studio</b></span><span class="x-tiny">Version ${esc(S.info.version)}</span><span class="x-tiny">Developed by <b>Rohit Sharma</b></span></div></div>
      <p class="x-tiny" style="margin-top:10px">Data folder: ${esc(S.info.userData)} · Token encryption: ${S.info.encryption ? 'Windows secure storage ✓' : 'basic'}</p>`;
    const el = (id) => $(id);
    el('s-priv').onchange = (e) => { saveSettings({ defaultPrivacy: e.target.value }); setSeg($('yt-privacy'), e.target.value); };
    el('s-retry').onchange = (e) => saveSettings({ retryCount: Number(e.target.value) });
    el('s-wf-pick').onclick = async () => { const p = await dp.call('settings:pickFolder'); if (p) { el('s-wf').value = p; saveSettings({ watchFolder: p }); } };
    el('s-wf-on').onchange = (e) => { if (e.target.checked && !el('s-wf').value) { e.target.checked = false; return toast('Choose a folder first', 'error'); } saveSettings({ watchEnabled: e.target.checked }); };
    el('s-wf-auto').onchange = (e) => saveSettings({ watchAutoPublish: e.target.checked });
    el('s-deftpl').onchange = (e) => saveSettings({ defaultTemplateId: e.target.value });
    el('s-boot').onchange = (e) => saveSettings({ startWithWindows: e.target.checked });
    el('s-lang').onchange = async (e) => { await saveSettings({ language: e.target.value }); applyLang(); };
    el('s-ai-save').onclick = async () => {
      const k = el('s-ai-key').value.trim();
      const patch = { ai: { baseUrl: el('s-ai-url').value.trim() || 'https://api.openai.com/v1', model: el('s-ai-model').value.trim() || 'gpt-4o-mini' } };
      if (!k.startsWith('••')) patch.ai.apiKey = k;
      await saveSettings(patch, 'AI settings saved ✓'); S.ai = !!S.settings.ai.apiKey; updateAiBtn(); renderSettings();
    };
    el('d-save').onclick = async () => {
      const dv = { googleClientId: el('d-gid').value.trim(), fbAppId: el('d-fid').value.trim(), fbGraphVersion: el('d-fver').value.trim() };
      const gs = el('d-gsec').value.trim(); if (!gs.startsWith('••')) dv.googleClientSecret = gs;
      const fs = el('d-fsec').value.trim(); if (!fs.startsWith('••')) dv.fbAppSecret = fs;
      if (dv.fbGraphVersion && !/^v\d+\.\d+$/.test(dv.fbGraphVersion)) return toast('Graph version must look like: v23.0', 'error');
      await saveSettings({ dev: dv }, 'Developer setup saved ✓. Now connect your accounts in Accounts.');
      S.cfg = await dp.call('config:status'); renderSettings();
    };
  }
  function updateAiBtn() { $('up-ai').title = S.ai ? 'Generate title, description and hashtags with AI' : 'Add your AI key in Settings'; $('up-ai').style.opacity = S.ai ? '1' : '.55'; }


  // ---------- BULK UPLOAD ----------
  // Each video row has its own channel / Page checkboxes. On "Upload all" we create one queue job per
  // (video x YouTube channel), pairing Facebook Pages onto those jobs, so the existing queue, retry and history work unchanged.
  S.bk = { items: [], defYt: null, defFb: null, defTouched: false, quota: null, probing: false, aiBusy: false };
  let bkSeq = 0;
  const bkReady = () => S.bk.items.filter((i) => i.status === 'ready');
  function bkDefaults() {
    if (!S.bk.defYt || (!S.bk.defTouched && !S.bk.defYt.size && !S.bk.items.length)) S.bk.defYt = new Set(S.accounts.youtube.slice(0, 1).map((c) => c.id));
    if (!S.bk.defFb || (!S.bk.defTouched && !S.bk.defFb.size && !S.bk.items.length)) S.bk.defFb = new Set(S.accounts.facebook.pages.slice(0, 1).map((p) => p.id));
    const yIds = new Set(S.accounts.youtube.map((c) => c.id)), fIds = new Set(S.accounts.facebook.pages.map((p) => p.id));
    for (const set of [S.bk.defYt, ...S.bk.items.map((i) => i.yt)]) for (const id of [...set]) if (!yIds.has(id)) set.delete(id);
    for (const set of [S.bk.defFb, ...S.bk.items.map((i) => i.fb)]) for (const id of [...set]) if (!fIds.has(id)) set.delete(id);
  }
  function pill(kind, id, name, avatarUrl, on, extra) {
    const dot = avatarUrl ? `<img src="${esc(avatarUrl)}" alt="" referrerpolicy="no-referrer"/>` : `<span class="x-bk-dot">${kind === 'yt' ? 'YT' : 'FB'}</span>`;
    return `<label class="x-bk-pill x-bk-pill--${kind}${on ? ' is-on' : ''}" title="${esc(name)}"><input type="checkbox" data-kind="${kind}" data-id="${esc(id)}" ${extra || ''} ${on ? 'checked' : ''}/>${dot}<span class="t">${esc(name)}</span></label>`;
  }
  function chanPills(ytSet, fbSet, extra) {
    const yt = S.accounts.youtube.map((c) => pill('yt', c.id, c.title, c.avatar, ytSet.has(c.id), extra));
    const fb = S.accounts.facebook.pages.map((p) => pill('fb', p.id, p.name, p.avatar, fbSet.has(p.id), extra));
    return yt.concat(fb).join('') || '<span class="x-tiny">No channel / Page connected. <button class="x-btn x-btn--sm" data-go="accounts">Accounts</button></span>';
  }
  // Tags as chips (like YouTube): type + Enter/comma -> chip, ✕ removes.
  const tagList = (v) => [...new Set(String(v || '').split(/\s*,\s*|\n+|\s+(?=#)/).map((t) => t.trim()).filter(Boolean))];
  const chipsHtml = (tags, attr) => `<div class="x-taginput x-bk-tags" ${attr}>${tagList(tags).map((t, i) => `<span class="x-chip x-chip--x" data-tagdel="${i}" title="Remove">${esc(t)} ✕</span>`).join('')}<input type="text" data-taginp="1" placeholder="Type a tag and press Enter"/></div>`;
  const tplOptions = () => '<option value="">📋 Template</option>' + S.templates.map((t) => `<option value="${esc(t.id)}">${esc(t.name)}</option>`).join('');
  function applyTemplate(it, t) {
    const foot = String(t.footer || '').trim();
    if (foot && !String(it.desc || '').includes(foot)) it.desc = [String(it.desc || '').trim(), foot].filter(Boolean).join('\n\n');
    if (t.hashtags) it.tags = tagList([it.tags, t.hashtags].filter(Boolean).join(', ')).join(', ');
    if (t.privacy && ['public', 'unlisted', 'private'].includes(t.privacy)) it.vis = t.privacy;
    if (t.playlistId) it.playlistId = t.playlistId;
    it.tpl = t.name; it.open = true;
  }
  const bkThumbSrc = (it) => it.thumb === 'none' ? '' : it.thumb ? it.thumb.dataUrl : it.frame ? it.frame.dataUrl : '';
  function renderBulk() {
    if (!$('bk-list')) return;
    bkDefaults();
    const gs = chanGroups().filter((g) => { const m = groupMembers(g); return m.yt.length + m.fb.length; });
    $('bk-all').innerHTML = `<b>All videos:</b>${pickerBtn(S.bk.defYt, S.bk.defFb, 'data-bkpick="__all"')}<button type="button" class="x-btn x-btn--sm x-btn--grad" data-bkapply="1" title="Make every video use exactly this selection (new videos use it too)">⇉ Apply to all videos</button><button type="button" class="x-btn x-btn--sm" data-bkspread="1" title="Pick a group or channels: video 1 goes to channel 1, video 2 to channel 2, and so on">⇄ One video per channel</button>${gs.length ? `<span class="x-bk-grps"><span class="x-tiny">Group → all videos:</span>${gs.map((g) => `<button type="button" class="x-chip x-pk-grp" data-bkgrp="${esc(g.id)}" title="Every video uploads to exactly this group">${esc(g.name)}</button>`).join('')}</span>` : ''}`;
    $('bk-count').textContent = S.bk.items.length ? `(${S.bk.items.length})` : '';
    $('bk-list').innerHTML = S.bk.items.length ? S.bk.items.map((it, idx) => {
      const src = bkThumbSrc(it);
      const thumb = it.status === 'ready' ? `<button type="button" class="x-thumb x-bk-thumb" data-bkthumb="${it.id}" title="Change thumbnail">${src ? `<img src="${src}" alt=""/>` : '<span class="x-tiny">Auto</span>'}<span class="x-bk-thumb__t">🖼 Change</span></button>` : `<span class="x-thumb">${it.status === 'loading' ? '<span class="x-spin" style="margin:18px auto;display:block"></span>' : ''}</span>`;
      const meta = it.status === 'loading' ? 'Reading video…' : it.status === 'error' ? `<span class="x-err">${esc(it.error)}</span>` : `${it.meta.width}x${it.meta.height} · ${esc(it.meta.durationText)} · ${fmtSize(it.meta.size)}`;
      const badge = it.meta && it.meta.isShort ? '<span class="x-chip x-chip--ai">Short + Reel</span>' : it.meta ? '<span class="x-chip">Video</span>' : '';
      const none = it.status === 'ready' && !it.yt.size && !it.fb.size;
      return `<div class="x-bk-row${none ? ' is-bad' : ''}" data-row="${it.id}">
        ${thumb}
        <div style="min-width:0"><p class="x-tiny" style="margin-bottom:4px">#${idx + 1} · ${esc(it.name)}</p>
          <input type="text" maxlength="100" data-title="${it.id}" value="${esc(it.title)}" placeholder="Title (or song name - singer)" ${it.status !== 'ready' ? 'disabled' : ''}/>
          <p class="x-tiny" style="margin-top:4px">${meta} ${badge}</p>
          ${it.status === 'ready' ? `<div class="x-bk-sub"><button class="x-btn x-btn--sm" data-bkmeta="${it.id}">${it.open ? '▴' : '▾'} Description &amp; tags${(it.desc || it.tags) ? ' ✓' : ''}</button><button class="x-btn x-btn--sm" data-bkai="${it.id}" ${it.aiBusy ? 'disabled' : ''}>${it.aiBusy ? '<span class="x-spin"></span> Writing…' : '✦ Write with AI'}</button><select class="x-bk-tpl" data-bktpl="${it.id}" title="Apply template">${tplOptions()}</select>${it.tpl ? `<span class="x-chip">📋 ${esc(it.tpl)}</span>` : ''}</div>
          <div class="x-bk-vis"><select data-vis="${it.id}" title="Privacy / schedule for this video">
            ${[['', 'Privacy: use common setting'], ['public', 'Public'], ['unlisted', 'Unlisted'], ['private', 'Private'], ['schedule', 'Schedule (choose time)']].map(([v, l]) => `<option value="${v}" ${(it.vis || '') === v ? 'selected' : ''}>${l}</option>`).join('')}
          </select>${it.vis === 'schedule' ? `<input type="datetime-local" data-when="${it.id}" value="${esc(it.when || '')}"/>` : ''}</div>
          <div class="x-bk-meta" ${it.open ? '' : 'hidden'}>
            <textarea data-desc="${it.id}" placeholder="Description for this video">${esc(it.desc || '')}</textarea>
            ${chipsHtml(it.tags, `data-tagbox="${it.id}"`)}
          </div>` : ''}</div>
        <div><div class="x-bk-chans">${it.status === 'ready' ? pickerBtn(it.yt, it.fb, `data-bkpick="${it.id}"`) : ''}</div>
          ${it.status === 'ready' ? `<div class="x-bk-sub"><button class="x-btn x-btn--sm" data-bkall="${it.id}">All channels</button><button class="x-btn x-btn--sm" data-bknone="${it.id}">None</button><button class="x-btn x-btn--sm" data-bkcopy="${it.id}" title="Use this video's channels for every video">Copy to all</button>${none ? '<span class="x-err" style="margin:0;align-self:center">Select at least one channel</span>' : ''}</div>` : ''}</div>
        <button class="x-btn x-btn--sm x-btn--danger" data-bkdel="${it.id}" title="Remove">✕</button></div>`;
    }).join('') : '<div class="x-empty">Drop videos above. You can choose the channels for each video.</div>';
    bkSummary();
  }
  function bkPlan() {
    const out = [];
    for (const it of bkReady()) {
      const yt = S.accounts.youtube.filter((c) => it.yt.has(c.id)).map((c) => c.id);
      const fb = S.accounts.facebook.pages.filter((p) => it.fb.has(p.id)).map((p) => p.id);
      const n = Math.max(yt.length, fb.length);
      for (let k = 0; k < n; k++) out.push({ it, yt: yt[k] || null, fb: fb[k] || null });
    }
    return out;
  }
  async function bkSummary() {
    const plan = bkPlan(); const vids = bkReady().length;
    const ytN = plan.filter((p) => p.yt).length, fbN = plan.filter((p) => p.fb).length;
    $('bk-summary').textContent = vids ? `${vids} video${vids > 1 ? 's' : ''} → ${ytN} YouTube upload${ytN === 1 ? '' : 's'} + ${fbN} Facebook post${fbN === 1 ? '' : 's'}` : 'No videos';
    $('bk-go').textContent = getSeg($('bk-when')) === 'later' ? 'Schedule all' : 'Upload all';
    try { S.bk.quota = await dp.call('quota:status'); } catch (_) { S.bk.quota = null; }
    const q = S.bk.quota;
    if (q) {
      const room = Math.max(0, q.left - q.pending);
      $('bk-quota').innerHTML = `YouTube daily limit: ${q.used}/${q.limit} used${q.pending ? `, ${q.pending} in queue` : ''} · ${room} remaining (across all channels; resets daily around 1:30 PM IST).` + (ytN > room ? ` <span class="x-warn">This batch has ${ytN} YouTube uploads. ${ytN - room} may have to wait until tomorrow.</span>` : '');
    }
  }
  async function bkAdd(paths) {
    const seen = new Set(S.bk.items.map((i) => i.path));
    let added = 0;
    for (const p of paths) {
      if (!p || seen.has(p)) continue; seen.add(p);
      const name = p.split(/[\\/]/).pop();
      S.bk.items.push({ id: 'v' + (++bkSeq), path: p, name, status: 'loading', title: name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim().slice(0, 100), yt: new Set(S.bk.defYt || []), fb: new Set(S.bk.defFb || []), meta: null, frame: null });
      added++;
    }
    if (!added) return;
    renderBulk();
    if (S.bk.probing) return;
    S.bk.probing = true;
    try {
      for (let it; (it = S.bk.items.find((x) => x.status === 'loading'));) {
        try { const r = await dp.call('media:probe', it.path); it.meta = r.meta; it.frames = r.frames || []; it.frame = r.frames[0] || null; it.status = 'ready'; }
        catch (e) { it.status = 'error'; it.error = 'Could not read video: ' + e.message; }
        if (S.bk.items.includes(it)) renderBulk();
      }
    } finally { S.bk.probing = false; }
  }
  const bkDrop = $('bk-drop');
  bkDrop.addEventListener('click', async () => { try { const ps = await dp.call('media:pickVideos'); if (ps && ps.length) bkAdd(ps); } catch (e) { showError(e); } });
  bkDrop.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') bkDrop.click(); });
  ['dragenter', 'dragover'].forEach((ev) => bkDrop.addEventListener(ev, (e) => { e.preventDefault(); bkDrop.classList.add('is-over'); }));
  ['dragleave', 'drop'].forEach((ev) => bkDrop.addEventListener(ev, (e) => { e.preventDefault(); bkDrop.classList.remove('is-over'); }));
  bkDrop.addEventListener('drop', (e) => { bkAdd([...e.dataTransfer.files].map((f) => dp.pathForFile(f)).filter((p) => p && /\.(mp4|mov|mkv|avi|webm|m4v|wmv|flv|3gp)$/i.test(p))); });

  $('s-bulk').addEventListener('change', (e) => {
    const tp = e.target.closest('[data-bktpl]');
    if (tp) { const it = S.bk.items.find((x) => x.id === tp.dataset.bktpl); const t = S.templates.find((x) => x.id === tp.value); if (it && t) { applyTemplate(it, t); toast(`Template "${t.name}" applied ✓`, 'ok'); } renderBulk(); return; }
    const vs = e.target.closest('[data-vis]');
    if (vs) { const it = S.bk.items.find((x) => x.id === vs.dataset.vis); it.vis = vs.value; if (it.vis === 'schedule' && !it.when) { const d = new Date(); d.setHours(19, 0, 0, 0); if (d.getTime() - Date.now() < 60 * 60 * 1000) d.setDate(d.getDate() + 1); it.when = toLocalInput(d); } renderBulk(); return; }
    const wh = e.target.closest('[data-when]');
    if (wh) { const it = S.bk.items.find((x) => x.id === wh.dataset.when); it.when = wh.value; return; }
    const cb = e.target.closest('input[data-kind]');
    if (cb) {
      const kind = cb.dataset.kind, id = cb.dataset.id;
      if (cb.dataset.all) {
        const def = kind === 'yt' ? S.bk.defYt : S.bk.defFb;
        cb.checked ? def.add(id) : def.delete(id);
        for (const it of S.bk.items) { const set = kind === 'yt' ? it.yt : it.fb; cb.checked ? set.add(id) : set.delete(id); }
      } else {
        const it = S.bk.items.find((x) => x.id === cb.dataset.item); if (!it) return;
        const set = kind === 'yt' ? it.yt : it.fb; cb.checked ? set.add(id) : set.delete(id);
      }
      renderBulk(); return;
    }
  });
  const bkTagAdd = (inp) => {
    const box = inp.closest('[data-tagbox]'); const it = box && S.bk.items.find((x) => x.id === box.dataset.tagbox); if (!it || !inp.value.trim()) return false;
    it.tags = tagList([it.tags, inp.value].filter(Boolean).join(', ')).join(', '); inp.value = ''; renderBulk();
    const n = document.querySelector(`[data-tagbox="${it.id}"] [data-taginp]`); if (n) n.focus(); return true;
  };
  $('s-bulk').addEventListener('keydown', (e) => {
    const inp = e.target.closest('[data-taginp]'); if (!inp) return;
    if ((e.key === 'Enter' || e.key === ',') && inp.value.trim()) { e.preventDefault(); bkTagAdd(inp); }
    else if (e.key === 'Enter') e.preventDefault();
    else if (e.key === 'Backspace' && !inp.value) { const box = inp.closest('[data-tagbox]'); const it = S.bk.items.find((x) => x.id === box.dataset.tagbox); const l = tagList(it.tags); if (l.length) { l.pop(); it.tags = l.join(', '); renderBulk(); const n = document.querySelector(`[data-tagbox="${it.id}"] [data-taginp]`); if (n) n.focus(); } }
  });
  $('s-bulk').addEventListener('focusout', (e) => { const inp = e.target.closest && e.target.closest('[data-taginp]'); if (inp && inp.value.trim()) bkTagAdd(inp); });
  $('s-bulk').addEventListener('input', (e) => {
    const f = e.target; const id = f.dataset.title || f.dataset.desc || f.dataset.tags; if (!id) return;
    const it = S.bk.items.find((x) => x.id === id); if (!it) return;
    if (f.dataset.title) it.title = f.value; else if (f.dataset.desc) it.desc = f.value; else it.tags = f.value;
  });
  const bkKind = () => getSeg($('bk-kind')) || 'music';
  $('bk-kind').addEventListener('segchange', (e) => { try { localStorage.setItem('dp.bkKind', e.detail); } catch (_) {} if (e.detail === 'music' && [...$('bk-cat').options].some((o) => o.value === '10')) $('bk-cat').value = '10'; });
  // Without an AI key: fill a music/normal skeleton from the title so nothing stays empty.
  function bkLocalGen(it) {
    const raw = String(it.title || '').trim();
    const parts = raw.split(/\s+[-|–]\s+|\s*\|\s*/).map((x) => x.trim()).filter(Boolean);
    const song = parts[0] || raw, singer = parts[1] || '';
    const year = new Date().getFullYear();
    if (bkKind() === 'music') {
      const title = (raw.includes('|') ? raw : [song, singer, `New Song ${year}`].filter(Boolean).join(' | ')).slice(0, 100);
      const desc = [`${song} - a beautiful song. Watch, enjoy and share. ❤️`, '', `🎵 Song: ${song}`, singer ? `🎤 Singer: ${singer}` : '', '', '👍 Like | 🔁 Share | 🔔 Subscribe'].filter((l, i, a) => l !== '' || a[i - 1] !== '').join('\n');
      const kw = [song, `${song} song`, `${song} lyrics`, singer, singer && `${singer} new song`, 'new song', `new song ${year}`, 'romantic song', 'love song', 'music video'].filter(Boolean);
      const hs = ['#' + song.replace(/[^\p{L}\p{N}]+/gu, ''), '#newsong', '#music', '#lovesong', it.meta && it.meta.isShort ? '#shorts' : ''].filter((h) => h.length > 1);
      return { title, description: desc, tags: kw, hashtags: hs };
    }
    return { title: raw, description: raw, tags: [song], hashtags: it.meta && it.meta.isShort ? ['#shorts'] : [] };
  }
  async function bkAi(it) {
    it.aiBusy = true; renderBulk();
    try {
      let r;
      const codey = /\d{6,}|[0-9a-f]{8,}/i.test(String(it.title || '').replace(/\s+/g, '')) || !String(it.title || '').trim();
      if (!S.ai && codey) { toast(`#${S.bk.items.indexOf(it) + 1}: Enter the song name (and singer) in the Title box first, then click AI.`, 'error'); return true; }
      if (S.ai) r = await dp.call('ai:generate', { fileName: it.name, title: it.title, description: it.desc || '', isShort: it.meta && it.meta.isShort, kind: bkKind() });
      else r = bkLocalGen(it);
      if (r.title) it.title = r.title;
      if (r.description) it.desc = r.description;
      const all = [...(r.tags || []), ...(r.hashtags || [])];
      if (all.length) it.tags = [...new Set(all)].join(', ');
      it.open = true;
      return true;
    } catch (e) { showError(e); return false; } finally { it.aiBusy = false; if (S.bk.items.includes(it)) renderBulk(); }
  }
  $('bk-aiall').addEventListener('click', async () => {
    if (S.bk.aiBusy) return;
    const list = bkReady(); if (!list.length) return toast('Add videos first.', 'error');
    if (!S.ai) toast('No AI key set, so a simple music format is used. For better results, add a key in Settings > AI.', 'ok');
    S.bk.aiBusy = true; const b = $('bk-aiall'); b.disabled = true;
    let ok = 0;
    try { for (const [i, it] of list.entries()) { b.innerHTML = `<span class="x-spin"></span> ${i + 1}/${list.length}`; if (await bkAi(it)) ok++; else break; } }
    finally { S.bk.aiBusy = false; b.disabled = false; b.textContent = '✦ Write all with AI'; }
    if (ok) toast(`Title, description and tags generated for ${ok} video${ok > 1 ? 's' : ''} ✓ (please review and edit)`, 'ok');
  });
  // add/remove the difference between the old and new "All videos" selection on every row (keeps per-video changes)
  function bkSetDefaults(yt, fb) {
    const addY = [...yt].filter((id) => !S.bk.defYt.has(id)), remY = [...S.bk.defYt].filter((id) => !yt.has(id));
    const addF = [...fb].filter((id) => !S.bk.defFb.has(id)), remF = [...S.bk.defFb].filter((id) => !fb.has(id));
    for (const it of S.bk.items) { addY.forEach((id) => it.yt.add(id)); remY.forEach((id) => it.yt.delete(id)); addF.forEach((id) => it.fb.add(id)); remF.forEach((id) => it.fb.delete(id)); }
    S.bk.defYt = new Set(yt); S.bk.defFb = new Set(fb); S.bk.defTouched = true;
  }
  // replace every row's selection with exactly this one
  function bkApplyAll(yt, fb, label) {
    S.bk.defYt = new Set(yt); S.bk.defFb = new Set(fb); S.bk.defTouched = true;
    for (const it of S.bk.items) { it.yt = new Set(yt); it.fb = new Set(fb); }
    renderBulk();
    const { text } = pkSummaryText(S.bk.defYt, S.bk.defFb);
    toast(S.bk.items.length ? `${label ? label + ': ' : ''}${text.replace(/ selected.*$/, '')} applied to all ${S.bk.items.length} video${S.bk.items.length > 1 ? 's' : ''} ✓` : `${label ? label + ': ' : ''}new videos will use ${text.replace(/ selected.*$/, '')}`, 'ok');
  }
  // Spread: video i -> YouTube channel i and Facebook Page i (wraps around when there are more videos than channels).
  function bkSpread(yt, fb) {
    const ys = [...yt], fs = [...fb], items = S.bk.items;
    if (!items.length) return toast('Add videos first, then choose the channels.', 'error');
    if (!ys.length && !fs.length) return;
    items.forEach((it, i) => { it.yt = new Set(ys.length ? [ys[i % ys.length]] : []); it.fb = new Set(fs.length ? [fs[i % fs.length]] : []); });
    renderBulk();
    const n = Math.max(ys.length, fs.length), used = Math.min(n, items.length);
    toast(`${items.length} video${items.length > 1 ? 's' : ''} → ${used} channel${used > 1 ? 's' : ''}, one video each${items.length > n ? ' (extra videos start again from the 1st channel)' : n > items.length ? ` (${n - items.length} channel${n - items.length > 1 ? 's' : ''} left without a video)` : ''} ✓`, 'ok');
  }
  $('s-bulk').addEventListener('click', (e) => {
    const pk = e.target.closest('[data-bkpick]');
    if (e.target.closest('[data-bkspread]')) {
      return openPicker({ title: 'One video per channel', note: 'Tap a group or tick channels. Video 1 goes to the 1st channel, video 2 to the 2nd, and so on. You can still change any video by hand after.', yt: new Set(), fb: new Set(), onDone: (yt, fb) => bkSpread(yt, fb) });
    }
    if (pk) {
      if (pk.dataset.bkpick === '__all') {
        bkDefaults();
        return openPicker({ title: 'Channels for all videos', note: 'Changes here are added to / removed from every video. Use "Apply to all videos" to make every video exactly the same.', yt: S.bk.defYt, fb: S.bk.defFb, onDone: (yt, fb) => { bkSetDefaults(yt, fb); renderBulk(); } });
      }
      const it = S.bk.items.find((x) => x.id === pk.dataset.bkpick); if (!it) return;
      return openPicker({ title: `#${S.bk.items.indexOf(it) + 1} · ${it.title || it.name}`, yt: it.yt, fb: it.fb, onDone: (yt, fb) => { it.yt = new Set(yt); it.fb = new Set(fb); renderBulk(); } });
    }
    if (e.target.closest('[data-bkapply]')) { bkDefaults(); return bkApplyAll(S.bk.defYt, S.bk.defFb); }
    const bg = e.target.closest('[data-bkgrp]');
    if (bg) { const g = chanGroups().find((x) => x.id === bg.dataset.bkgrp); if (!g) return; const m = groupMembers(g); return bkApplyAll(new Set(m.yt), new Set(m.fb), g.name); }
    const cp = e.target.closest('[data-bkcopy]');
    if (cp) { const it = S.bk.items.find((x) => x.id === cp.dataset.bkcopy); if (!it) return; return bkApplyAll(new Set(it.yt), new Set(it.fb)); }
    const td = e.target.closest('[data-tagdel]');
    if (td) { const box = td.closest('[data-tagbox]'); const it = S.bk.items.find((x) => x.id === box.dataset.tagbox); const l = tagList(it.tags); l.splice(Number(td.dataset.tagdel), 1); it.tags = l.join(', '); renderBulk(); return; }
    const tb = e.target.closest('[data-tagbox]'); if (tb && !e.target.closest('input')) { const n = tb.querySelector('[data-taginp]'); if (n) n.focus(); }
    const th = e.target.closest('[data-bkthumb]'); if (th) { const it = S.bk.items.find((x) => x.id === th.dataset.bkthumb); if (it) pickThumb({ frames: it.frames || (it.frame ? [it.frame] : []), current: it.thumb === 'none' ? 'none' : (it.thumb ? it.thumb.path : it.frame && it.frame.path) }, (r) => { it.thumb = r; renderBulk(); }); return; }
    const m = e.target.closest('[data-bkmeta]'); if (m) { const it = S.bk.items.find((x) => x.id === m.dataset.bkmeta); it.open = !it.open; renderBulk(); return; }
    const ai = e.target.closest('[data-bkai]'); if (ai) { const it = S.bk.items.find((x) => x.id === ai.dataset.bkai); if (!S.ai) toast('No AI key set, so a simple music format was used. For better results, add a key in Settings > AI.', 'ok'); bkAi(it); return; }
    const d = e.target.closest('[data-bkdel]'); if (d) { S.bk.items = S.bk.items.filter((x) => x.id !== d.dataset.bkdel); renderBulk(); return; }
    const a = e.target.closest('[data-bkall]'); if (a) { const it = S.bk.items.find((x) => x.id === a.dataset.bkall); it.yt = new Set(S.accounts.youtube.map((c) => c.id)); it.fb = new Set(S.accounts.facebook.pages.map((p) => p.id)); renderBulk(); return; }
    const n = e.target.closest('[data-bknone]'); if (n) { const it = S.bk.items.find((x) => x.id === n.dataset.bknone); it.yt.clear(); it.fb.clear(); renderBulk(); }
  });
  $('bk-clear').onclick = () => { if (S.bk.items.length && confirm('Remove all videos from the list?')) { S.bk.items = []; renderBulk(); } };
  $('bk-when').addEventListener('segchange', (e) => {
    $('bk-sched').hidden = e.detail !== 'later';
    if (e.detail === 'later' && !$('bk-start').value) { const d = new Date(); d.setHours(19, 0, 0, 0); if (d.getTime() - Date.now() < 60 * 60 * 1000) d.setDate(d.getDate() + 1); $('bk-start').value = toLocalInput(d); }
    bkSummary();
  });
  $('bk-template').addEventListener('change', () => {
    const t = S.templates.find((x) => x.id === $('bk-template').value); if (!t) return;
    const list = bkReady(); list.forEach((it) => applyTemplate(it, t));
    if (t.privacy) setSeg($('bk-privacy'), t.privacy);
    $('bk-template').value = ''; renderBulk();
    toast(list.length ? `Template "${t.name}" applied to ${list.length} video${list.length > 1 ? 's' : ''} ✓ (you can also choose per video)` : 'Add videos first, then choose a template.', list.length ? 'ok' : 'error');
  });

  $('bk-go').addEventListener('click', async () => {
    const errEl = $('bk-error'); errEl.hidden = true;
    const fail = (m) => { errEl.textContent = m; errEl.hidden = false; };
    if (S.bk.items.some((i) => i.status === 'loading')) return fail('Please wait, videos are still being read.');
    const ready = bkReady();
    if (!ready.length) return fail('Add videos first.');
    const noTarget = ready.filter((i) => !i.yt.size && !i.fb.size);
    if (noTarget.length) return fail(`No channel selected for these videos: ${noTarget.map((i) => i.name).join(', ')}`);
    const noTitle = ready.filter((i) => !String(i.title || '').trim());
    if (noTitle.length) return fail(`Enter a title for: ${noTitle.map((i) => i.name).join(', ')}`);
    const badReel = ready.filter((i) => i.fb.size && i.meta.isShort && (i.meta.duration < 3 || i.meta.duration > 90));
    let start = null, gap = 0;
    if (getSeg($('bk-when')) === 'later') {
      if (!$('bk-start').value) return fail('Choose a date and time for the schedule.');
      start = new Date($('bk-start').value); gap = Number($('bk-gap').value) || 0;
      if (start.getTime() < Date.now() + 15 * 60 * 1000) return fail('The schedule time must be at least 15 minutes from now.');
      const last = new Date(start.getTime() + (ready.length - 1) * gap * 60000);
      if (S.accounts.facebook.pages.length && ready.some((i) => i.fb.size) && last.getTime() > Date.now() + 29 * 24 * 3600 * 1000) return fail('Facebook only allows scheduling up to 29 days ahead. Reduce the gap.');
    }
    const badWhen = ready.filter((i) => i.vis === 'schedule' && (!i.when || new Date(i.when).getTime() < Date.now() + 15 * 60 * 1000));
    if (badWhen.length) return fail(`The schedule time must be at least 15 minutes from now: ${badWhen.map((i) => '#' + (S.bk.items.indexOf(i) + 1)).join(', ')}`);
    const plan = bkPlan();
    const ytN = plan.filter((p) => p.yt).length;
    const q = S.bk.quota; const room = q ? Math.max(0, q.left - q.pending) : 100;
    if (ytN > room && !confirm(`YouTube daily limit: only ${room} more uploads are allowed today, but this batch has ${ytN}. The rest will fail with "quota reached"; you can Retry them tomorrow from the Queue. Start anyway?`)) return;
    const splitTags = (v) => String(v || '').split(/\s*,\s*|\s+(?=#)/).map((t) => t.trim()).filter(Boolean);
    const commonTags = [], footer = '';
    const metaFor = (it) => {
      const tags = [...new Set([...splitTags(it.tags), ...commonTags])];
      const hashtags = tags.filter((t) => t.startsWith('#')).map((t) => t.replace(/\s+/g, ''));
      let desc = [String(it.desc || '').trim(), footer].filter(Boolean).join('\n\n');
      const missing = hashtags.filter((h) => !desc.includes(h));
      if (missing.length) desc = (desc + '\n\n' + missing.join(' ')).trim();
      return { desc, tags };
    };
    const privacy = getSeg($('bk-privacy')) || 'public';
    const inputs = plan.map(({ it, yt, fb }) => {
      const idx = ready.indexOf(it);
      const publishAt = it.vis === 'schedule' ? new Date(it.when).toISOString() : (start && !['public', 'unlisted', 'private'].includes(it.vis)) ? new Date(start.getTime() + idx * gap * 60000).toISOString() : null;
      const vPriv = ['public', 'unlisted', 'private'].includes(it.vis) ? it.vis : privacy;
      const reel = it.meta.isShort && it.meta.duration >= 3 && it.meta.duration <= 90;
      return {
        file: it.meta, title: it.title.trim(), description: metaFor(it).desc, tags: metaFor(it).tags, thumbnail: it.thumb === 'none' ? null : it.thumb ? it.thumb.path : it.frame ? it.frame.path : null, publishAt,
        yt: { enabled: !!yt, channelId: yt, privacy: vPriv, categoryId: $('bk-cat').value || '22', playlistId: it.playlistId || '', madeForKids: getSeg($('bk-kids')) === 'yes', notifySubscribers: $('bk-notify').checked },
        fb: { enabled: !!fb, pageId: fb, type: reel ? 'reel' : 'video', caption: '' },
      };
    });
    const b = $('bk-go'); b.disabled = true; b.innerHTML = '<span class="x-spin"></span> Adding to queue…';
    try {
      const r = await dp.call('jobs:createBatch', inputs);
      for (const j of r.jobs.slice().reverse()) if (!S.jobs.find((x) => x.id === j.id)) S.jobs.unshift(j);
      (r.errors || []).forEach((m) => toast(m, 'error'));
      toast(`${r.jobs.length} upload${r.jobs.length === 1 ? '' : 's'} added to the queue ✓${badReel.length ? ' (vertical videos longer than 90s will be posted to Facebook as Video)' : ''}`, 'ok');
      S.bk.items = []; renderBulk(); renderSide(); go('queue');
    } catch (e) { fail(e.message); } finally { b.disabled = false; bkSummary(); }
  });


  // ---------- DRAFTS ----------
  // Saved inside the app only (settings.drafts); nothing is uploaded until Publish.
  // Each draft: { id, createdAt, file(meta), frames:[{path,time}], thumb: path|'none'|null, title, desc, tags, yt:[ids], fb:[ids],
  //   privacy, catId, kids, notify, fbType, caption, when ('' = now, else datetime-local), playlistId }
  S.dr = { sel: new Set(), busy: new Set(), open: new Set() };
  const drList = () => (S.settings && Array.isArray(S.settings.drafts) ? S.settings.drafts : []);
  const fileUrl = (p) => (dp.fileUrl ? dp.fileUrl(p) : p ? 'file:///' + encodeURI(String(p).replace(/\\/g, '/').replace(/^\/+/, '')).replace(/#/g, '%23').replace(/\?/g, '%3F') : '');
  let drSaveTimer = null;
  async function drSave(list, now) {
    S.settings = { ...S.settings, drafts: list };
    renderDraftCount();
    clearTimeout(drSaveTimer);
    const run = async () => { try { const s = await dp.call('settings:set', { drafts: S.settings.drafts }); S.settings = { ...s, drafts: S.settings.drafts }; } catch (e) { showError(e); } };
    if (now) await run(); else drSaveTimer = setTimeout(run, 600);
  }
  function renderDraftCount() { const n = drList().length; const b = $('draft-count'); if (b) { b.hidden = !n; b.textContent = n; } }
  function drNew(o) {
    const d = {
      id: 'd-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), createdAt: new Date().toISOString(),
      file: o.file, frames: (o.frames || []).map((f) => ({ path: f.path, time: f.time })), thumb: o.thumb === undefined ? ((o.frames || [])[0] ? o.frames[0].path : null) : o.thumb,
      title: (o.title || (o.file && o.file.name ? o.file.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ') : '')).slice(0, 100), desc: o.desc || '', tags: o.tags || '',
      yt: o.yt || S.accounts.youtube.slice(0, 1).map((c) => c.id), fb: o.fb || S.accounts.facebook.pages.slice(0, 1).map((p) => p.id),
      privacy: o.privacy || (S.settings && S.settings.defaultPrivacy) || 'public', catId: o.catId || '22', kids: !!o.kids, notify: o.notify !== false,
      fbType: o.fbType || (o.file && o.file.isShort ? 'reel' : 'video'), caption: o.caption || '', when: o.when || '', playlistId: o.playlistId || '',
    };
    return d;
  }
  async function drAdd(drafts, msg) {
    await drSave([...drafts, ...drList()], true);
    toast(msg || `${drafts.length} draft${drafts.length > 1 ? 's' : ''} saved ✓ (open Drafts to publish)`, 'ok');
  }
  // New Upload -> draft
  async function saveUploadDraft() {
    const errEl = $('up-error'); errEl.hidden = true;
    if (!S.up.file) { errEl.textContent = 'Choose a video first.'; errEl.hidden = false; return; }
    const later = getSeg($('up-when')) === 'later';
    const d = drNew({
      file: S.up.file, frames: S.up.frames, thumb: S.up.thumb, title: $('f-title').value.trim(), desc: $('f-desc').value, tags: S.up.tags.join(', '),
      yt: $('up-yt-on').checked ? upChosen('yt') : [], fb: $('up-fb-on').checked ? upChosen('fb') : [],
      privacy: getSeg($('yt-privacy')) || 'public', catId: $('yt-cat').value, kids: getSeg($('yt-kids')) === 'yes', notify: $('yt-notify').checked,
      fbType: getSeg($('fb-type')) || 'video', caption: $('fb-cap').value, when: later ? $('f-when').value : '', playlistId: $('yt-pl').value,
    });
    await drAdd([d], 'Saved to Drafts ✓');
    resetUpload();
  }
  // Bulk -> drafts
  async function saveBulkDrafts() {
    const errEl = $('bk-error'); errEl.hidden = true;
    if (S.bk.items.some((i) => i.status === 'loading')) { errEl.textContent = 'Please wait, videos are still being read.'; errEl.hidden = false; return; }
    const ready = bkReady(); if (!ready.length) { errEl.textContent = 'Add videos first.'; errEl.hidden = false; return; }
    const priv = getSeg($('bk-privacy')) || 'public';
    const list = ready.map((it) => drNew({
      file: it.meta, frames: it.frames || (it.frame ? [it.frame] : []), thumb: it.thumb === 'none' ? 'none' : it.thumb ? it.thumb.path : it.frame ? it.frame.path : null,
      title: it.title, desc: it.desc, tags: it.tags, yt: [...it.yt], fb: [...it.fb],
      privacy: ['public', 'unlisted', 'private'].includes(it.vis) ? it.vis : priv, catId: $('bk-cat').value || '22', kids: getSeg($('bk-kids')) === 'yes', notify: $('bk-notify').checked,
      when: it.vis === 'schedule' ? it.when : '', playlistId: it.playlistId || '',
    }));
    await drAdd(list);
    S.bk.items = []; renderBulk(); go('drafts');
  }

  const drThumb = (d) => (d.thumb && d.thumb !== 'none' ? fileUrl(d.thumb) : '');
  function drTargets(d) {
    const yIds = new Set(S.accounts.youtube.map((c) => c.id)), fIds = new Set(S.accounts.facebook.pages.map((p) => p.id));
    return { yt: (d.yt || []).filter((id) => yIds.has(id)), fb: (d.fb || []).filter((id) => fIds.has(id)) };
  }
  function renderDrafts() {
    if (!$('dr-list')) return;
    const list = drList();
    for (const id of [...S.dr.sel]) if (!list.some((d) => d.id === id)) S.dr.sel.delete(id);
    const nSel = S.dr.sel.size;
    $('dr-bar').innerHTML = list.length ? `<label class="x-dr-selall"><input type="checkbox" data-drselall ${nSel && nSel === list.length ? 'checked' : ''}/> ${nSel ? `${nSel} selected` : 'Select all'}</label>
      <button type="button" class="x-btn x-btn--sm" data-drbulkpick ${nSel ? '' : 'disabled'} title="Set the same channels / Pages on every selected draft">◉ Channels for selected</button>
      <button type="button" class="x-btn x-btn--sm" data-drspread ${nSel ? '' : 'disabled'} title="Draft 1 to channel 1, draft 2 to channel 2, and so on">⇄ One video per channel</button>
      <button type="button" class="x-btn x-btn--sm" data-drbulkdel ${nSel ? '' : 'disabled'}>🗑 Delete selected</button>
      <span class="x-pk-sp"></span>
      <button type="button" class="x-btn x-btn--grad" data-drpubsel ${nSel ? '' : 'disabled'}>▶ Publish selected${nSel ? ` (${nSel})` : ''}</button>` : '';
    const cats = S.categories.map(([id, n]) => [id, n]);
    $('dr-list').innerHTML = list.length ? list.map((d, i) => {
      const t = drTargets(d); const busy = S.dr.busy.has(d.id); const open = S.dr.open.has(d.id);
      const src = drThumb(d);
      const n = Math.max(t.yt.length, t.fb.length);
      const sum = !n ? '<span class="x-err" style="margin:0">Select at least one channel / Page</span>' : `→ ${t.yt.length} YouTube + ${t.fb.length} Facebook`;
      const f = d.file || {};
      return `<div class="x-dr${S.dr.sel.has(d.id) ? ' is-sel' : ''}" data-dr="${d.id}">
        <div class="x-dr-left">
          <label class="x-dr-check"><input type="checkbox" data-drsel="${d.id}" ${S.dr.sel.has(d.id) ? 'checked' : ''}/> #${i + 1}</label>
          <button type="button" class="x-thumb x-dr-thumb" data-drthumb="${d.id}" title="Change thumbnail">${src ? `<img src="${esc(src)}" alt=""/>` : '<span class="x-tiny">Auto</span>'}<span class="x-bk-thumb__t">🖼 Change</span></button>
          <p class="x-tiny">${f.width ? `${f.width}x${f.height} · ` : ''}${esc(f.durationText || '')}${f.size ? ' · ' + fmtSize(f.size) : ''}</p>
          <p class="x-tiny x-mono" style="word-break:break-all">${esc(f.name || '')}</p>${dp.hasFile && f.path && !dp.hasFile(f.path) ? `<button type="button" class="x-btn x-btn--sm dpw-reattach" data-drreattach="${d.id}" title="After a page reload the browser forgets the video file. Pick the same video again.">⚠ Re-attach video</button>` : ''}
          ${f.isShort ? '<span class="x-chip x-chip--ai">Short + Reel</span>' : '<span class="x-chip">Video</span>'}
        </div>
        <div class="x-dr-main">
          <div class="x-field" style="margin:0"><label>Title <span class="x-tiny" data-drtc="${d.id}">${(d.title || '').length}/100</span></label><input type="text" maxlength="100" data-drf="title" data-id="${d.id}" value="${esc(d.title || '')}" placeholder="Title"/></div>
          <div class="x-field" style="margin:0"><label>Description</label><textarea rows="${open ? 7 : 3}" data-drf="desc" data-id="${d.id}" placeholder="Description">${esc(d.desc || '')}</textarea></div>
          <div class="x-field" style="margin:0"><label>Tags</label>${chipsHtml(d.tags, `data-drtagbox="${d.id}"`)}</div>
          <div class="x-dr-tools"><button type="button" class="x-btn x-btn--sm" data-drai="${d.id}" ${busy ? 'disabled' : ''}>${busy ? '<span class="x-spin"></span> Writing…' : '✦ Write with AI'}</button><select class="x-bk-tpl" data-drtpl="${d.id}" title="Apply template">${tplOptions()}</select><button type="button" class="x-btn x-btn--sm" data-dropen="${d.id}">${open ? '▴ Less' : '▾ More settings'}</button></div>
          ${open ? `<div class="x-dr-more">
            <div class="x-field" style="margin:0"><label>YouTube category</label><select data-drf="catId" data-id="${d.id}">${cats.map(([id, nm]) => `<option value="${id}" ${String(d.catId) === String(id) ? 'selected' : ''}>${esc(nm)}</option>`).join('')}</select></div>
            <div class="x-field" style="margin:0"><label>Made for kids</label><select data-drf="kids" data-id="${d.id}"><option value="no" ${d.kids ? '' : 'selected'}>No</option><option value="yes" ${d.kids ? 'selected' : ''}>Yes</option></select></div>
            <label class="x-check" style="margin:0"><input type="checkbox" data-drf="notify" data-id="${d.id}" ${d.notify !== false ? 'checked' : ''}/> Notify subscribers</label>
            <div class="x-field" style="margin:0;grid-column:1/-1"><label>Facebook caption (optional)</label><textarea rows="2" data-drf="caption" data-id="${d.id}" placeholder="Leave empty to use the description">${esc(d.caption || '')}</textarea></div>
          </div>` : ''}
        </div>
        <div class="x-dr-side">
          <label class="x-tiny">YouTube channels</label>${pickerBtn(new Set(t.yt), new Set(), `data-drpick="yt" data-id="${d.id}"`, { kinds: ['yt'] })}
          <label class="x-tiny">Facebook Pages</label>${pickerBtn(new Set(), new Set(t.fb), `data-drpick="fb" data-id="${d.id}"`, { kinds: ['fb'] })}
          <div class="x-dr-2"><div><label class="x-tiny">Privacy</label><select data-drf="privacy" data-id="${d.id}">${['public', 'unlisted', 'private'].map((v) => `<option value="${v}" ${d.privacy === v ? 'selected' : ''}>${v[0].toUpperCase() + v.slice(1)}</option>`).join('')}</select></div>
            <div><label class="x-tiny">Facebook as</label><select data-drf="fbType" data-id="${d.id}"><option value="video" ${d.fbType !== 'reel' ? 'selected' : ''}>Video</option><option value="reel" ${d.fbType === 'reel' ? 'selected' : ''}>Reel</option></select></div></div>
          <label class="x-tiny">When</label><select data-drwhen="${d.id}"><option value="now" ${d.when ? '' : 'selected'}>Publish now</option><option value="later" ${d.when ? 'selected' : ''}>Schedule</option></select>
          ${d.when ? `<input type="datetime-local" data-drf="when" data-id="${d.id}" value="${esc(d.when)}"/>` : ''}
          <p class="x-tiny" style="margin-top:4px">${sum}</p>
          <p class="x-err" data-drerr="${d.id}" hidden></p>
          <div class="x-dr-acts"><button type="button" class="x-btn x-btn--grad" data-drpub="${d.id}">${d.when ? '⏱ Schedule' : '▶ Publish'}</button><button type="button" class="x-btn x-btn--sm x-btn--danger" data-drdel="${d.id}" title="Delete draft">🗑</button></div>
        </div>
      </div>`;
    }).join('') : '<div class="x-empty">No drafts yet. Add videos here, or use "Save as Draft" in New Upload / Bulk Upload. Nothing is uploaded until you press Publish.</div>';
    renderDraftCount();
  }
  async function drAddFiles(paths) {
    paths = (paths || []).filter(Boolean); if (!paths.length) return;
    const b = $('dr-add'); b.disabled = true;
    const out = [];
    try {
      for (const [i, p] of paths.entries()) {
        b.innerHTML = `<span class="x-spin"></span> Reading ${i + 1}/${paths.length}`;
        try { const r = await dp.call('media:probe', p); out.push(drNew({ file: r.meta, frames: r.frames })); }
        catch (e) { toast(p.split(/[\\/]/).pop() + ': ' + e.message, 'error'); }
      }
      if (out.length) { await drAdd(out.reverse()); renderDrafts(); }
    } finally { b.disabled = false; b.textContent = '+ Add videos'; }
  }
  function drUpdate(id, patch, rerender) {
    const list = drList().map((d) => (d.id === id ? { ...d, ...patch } : d));
    drSave(list); if (rerender) renderDrafts();
  }
  const drGet = (id) => drList().find((d) => d.id === id);
  // Build queue jobs for one draft. Returns { inputs } or { error }.
  function drInputs(d) {
    const t = drTargets(d);
    if (!d.file || !d.file.path) return { error: 'Video file missing.' };
    if (dp.hasFile && !dp.hasFile(d.file.path)) return { error: 'The video is not attached in this browser tab. Click "Re-attach video".' };
    if (!t.yt.length && !t.fb.length) return { error: 'Select at least one channel / Page.' };
    if (!String(d.title || '').trim()) return { error: 'Enter a title.' };
    let publishAt = null;
    if (d.when) { const w = new Date(d.when); if (isNaN(w) || w.getTime() < Date.now() + 15 * 60 * 1000) return { error: 'The schedule time must be at least 15 minutes from now.' }; publishAt = w.toISOString(); }
    if (t.fb.length && d.fbType === 'reel' && (d.file.duration < 3 || d.file.duration > 90)) return { error: 'A Facebook Reel must be 3 to 90 seconds. Choose "Video".' };
    const tags = tagList(d.tags);
    const hashtags = tags.filter((x) => x.startsWith('#')).map((x) => x.replace(/\s+/g, ''));
    let desc = String(d.desc || '').trim();
    const missing = hashtags.filter((h) => !desc.includes(h)); if (missing.length) desc = (desc + '\n\n' + missing.join(' ')).trim();
    const n = Math.max(t.yt.length, t.fb.length), inputs = [];
    for (let k = 0; k < n; k++) {
      const y = t.yt[k], f = t.fb[k];
      inputs.push({
        file: d.file, title: d.title.trim(), description: desc, tags, thumbnail: d.thumb && d.thumb !== 'none' ? d.thumb : null, publishAt,
        yt: { enabled: !!y, channelId: y || '', privacy: d.privacy || 'public', categoryId: d.catId || '22', playlistId: k === 0 ? d.playlistId || '' : '', madeForKids: !!d.kids, notifySubscribers: d.notify !== false },
        fb: { enabled: !!f, pageId: f || '', type: d.fbType || 'video', caption: String(d.caption || '').trim() },
      });
    }
    return { inputs };
  }
  async function drPublish(ids) {
    const list = drList(); const ok = [], bad = []; let all = [];
    for (const id of ids) {
      const d = list.find((x) => x.id === id); if (!d) continue;
      const r = drInputs(d);
      if (r.error) { bad.push([d, r.error]); continue; }
      ok.push(d); all = all.concat(r.inputs);
    }
    document.querySelectorAll('[data-drerr]').forEach((e) => { e.hidden = true; });
    if (bad.length) {
      for (const [d, m] of bad) { const e = document.querySelector(`[data-drerr="${d.id}"]`); if (e) { e.textContent = m; e.hidden = false; } }
      toast(`${bad.length} draft${bad.length > 1 ? 's need' : ' needs'} a fix (see the red line on ${bad.length > 1 ? 'them' : 'it'}).`, 'error');
      if (!ok.length) return;
    }
    const ytN = all.filter((x) => x.yt.enabled).length;
    try {
      const q = await dp.call('quota:status'); const room = Math.max(0, q.left - q.pending);
      if (ytN > room && !confirm(`YouTube daily limit: only ${room} more uploads are allowed today, but this has ${ytN}. The rest will fail with "quota reached"; you can Retry them tomorrow from the Queue. Continue?`)) return;
    } catch (_) {}
    try {
      const r = await dp.call('jobs:createBatch', all);
      for (const j of r.jobs.slice().reverse()) if (!S.jobs.find((x) => x.id === j.id)) S.jobs.unshift(j);
      (r.errors || []).forEach((m) => toast(m, 'error'));
      const done = new Set(ok.map((d) => d.id));
      ok.forEach((d) => S.dr.sel.delete(d.id));
      await drSave(drList().filter((d) => !done.has(d.id)), true);
      renderDrafts(); renderSide();
      toast(`${ok.length} draft${ok.length > 1 ? 's' : ''} sent → ${r.jobs.length} upload${r.jobs.length === 1 ? '' : 's'} in the Queue ✓`, 'ok');
    } catch (e) { showError(e); }
  }
  async function drAi(id) {
    const d = drGet(id); if (!d) return;
    S.dr.busy.add(id); renderDrafts();
    try {
      let r;
      if (S.ai) r = await dp.call('ai:generate', { fileName: d.file && d.file.name, title: d.title, description: d.desc || '', isShort: d.file && d.file.isShort, kind: (() => { try { return localStorage.getItem('dp.bkKind') || 'music'; } catch (_) { return 'music'; } })() });
      else r = bkLocalGen({ title: d.title, meta: d.file });
      const patch = {};
      if (r.title) patch.title = r.title.slice(0, 100);
      if (r.description) patch.desc = r.description;
      const all = [...(r.tags || []), ...(r.hashtags || [])]; if (all.length) patch.tags = [...new Set(all)].join(', ');
      S.dr.busy.delete(id); drUpdate(id, patch, true);
      toast(S.ai ? 'AI draft ready ✓ (please review)' : 'No AI key, so a simple format was used. Add a key in Settings > AI for better text.', 'ok');
    } catch (e) { showError(e); } finally { S.dr.busy.delete(id); renderDrafts(); }
  }
  if ($('s-drafts')) {
    $('dr-add').addEventListener('click', async () => { try { const ps = await dp.call('media:pickVideos'); if (ps && ps.length) drAddFiles(ps); } catch (e) { showError(e); } });
    const drDrop = $('s-drafts');
    drDrop.addEventListener('dragover', (e) => e.preventDefault());
    drDrop.addEventListener('drop', (e) => { e.preventDefault(); drAddFiles([...e.dataTransfer.files].map((f) => dp.pathForFile(f)).filter((p) => p && /\.(mp4|mov|mkv|avi|webm|m4v|wmv|flv|3gp)$/i.test(p))); });
    $('s-drafts').addEventListener('input', (e) => {
      const f = e.target.closest('[data-drf]'); if (!f || f.type === 'checkbox' || f.tagName === 'SELECT') return;
      drUpdate(f.dataset.id, { [f.dataset.drf]: f.value });
      if (f.dataset.drf === 'title') { const c = document.querySelector(`[data-drtc="${f.dataset.id}"]`); if (c) c.textContent = `${f.value.length}/100`; }
    });
    $('s-drafts').addEventListener('change', (e) => {
      const s = e.target.closest('[data-drsel]'); if (s) { s.checked ? S.dr.sel.add(s.dataset.drsel) : S.dr.sel.delete(s.dataset.drsel); return renderDrafts(); }
      if (e.target.closest('[data-drselall]')) { const l = drList(); if (e.target.checked) l.forEach((d) => S.dr.sel.add(d.id)); else S.dr.sel.clear(); return renderDrafts(); }
      const w = e.target.closest('[data-drwhen]');
      if (w) { let v = ''; if (w.value === 'later') { const d = new Date(); d.setHours(19, 0, 0, 0); if (d.getTime() - Date.now() < 60 * 60 * 1000) d.setDate(d.getDate() + 1); v = toLocalInput(d); } return drUpdate(w.dataset.drwhen, { when: v }, true); }
      const tp = e.target.closest('[data-drtpl]');
      if (tp) { const d = drGet(tp.dataset.drtpl), t = S.templates.find((x) => x.id === tp.value); if (d && t) { const it = { desc: d.desc, tags: d.tags, vis: d.privacy, playlistId: d.playlistId }; applyTemplate(it, t); drUpdate(d.id, { desc: it.desc, tags: it.tags, privacy: it.vis, playlistId: it.playlistId || '' }, true); toast(`Template "${t.name}" applied ✓`, 'ok'); } return; }
      const f = e.target.closest('[data-drf]'); if (!f) return;
      const k = f.dataset.drf;
      const v = f.type === 'checkbox' ? f.checked : k === 'kids' ? f.value === 'yes' : f.value;
      drUpdate(f.dataset.id, { [k]: v }, ['privacy', 'fbType', 'when'].includes(k));
    });
    const drTagAdd = (inp) => {
      const box = inp.closest('[data-drtagbox]'); const d = box && drGet(box.dataset.drtagbox); if (!d || !inp.value.trim()) return;
      drUpdate(d.id, { tags: tagList([d.tags, inp.value].filter(Boolean).join(', ')).join(', ') }, true);
      const n = document.querySelector(`[data-drtagbox="${d.id}"] [data-taginp]`); if (n) n.focus();
    };
    $('s-drafts').addEventListener('keydown', (e) => {
      const inp = e.target.closest('[data-drtagbox] [data-taginp]'); if (!inp) return;
      if ((e.key === 'Enter' || e.key === ',') && inp.value.trim()) { e.preventDefault(); drTagAdd(inp); }
      else if (e.key === 'Enter') e.preventDefault();
      else if (e.key === 'Backspace' && !inp.value) { const box = inp.closest('[data-drtagbox]'); const d = drGet(box.dataset.drtagbox); const l = tagList(d.tags); if (l.length) { l.pop(); drUpdate(d.id, { tags: l.join(', ') }, true); const n = document.querySelector(`[data-drtagbox="${d.id}"] [data-taginp]`); if (n) n.focus(); } }
    });
    $('s-drafts').addEventListener('focusout', (e) => { const inp = e.target.closest && e.target.closest('[data-drtagbox] [data-taginp]'); if (inp && inp.value.trim()) drTagAdd(inp); });
    $('s-drafts').addEventListener('click', async (e) => {
      const ra = e.target.closest('[data-drreattach]');
      if (ra) {
        const d = drGet(ra.dataset.drreattach); if (!d) return;
        try {
          const p = await dp.call('media:pickVideo'); if (!p) return;
          ra.disabled = true; ra.innerHTML = '<span class="x-spin"></span> Reading…';
          const r = await dp.call('media:probe', p);
          const patch = { file: r.meta };
          const keepThumb = d.thumb && d.thumb !== 'none' && dp.hasFile(d.thumb);
          if (r.frames.length) { patch.frames = r.frames.map((f) => ({ path: f.path, time: f.time })); if (!keepThumb && d.thumb !== 'none') patch.thumb = r.frames[0].path; }
          drUpdate(d.id, patch, true); toast('Video re-attached ✓', 'ok');
        } catch (err) { showError(err); renderDrafts(); }
        return;
      }
      const td = e.target.closest('[data-drtagbox] [data-tagdel]');
      if (td) { const box = td.closest('[data-drtagbox]'); const d = drGet(box.dataset.drtagbox); const l = tagList(d.tags); l.splice(Number(td.dataset.tagdel), 1); return drUpdate(d.id, { tags: l.join(', ') }, true); }
      const pk = e.target.closest('[data-drpick]');
      if (pk) {
        const d = drGet(pk.dataset.id); const kind = pk.dataset.drpick; if (!d) return;
        return openPicker({ kinds: [kind], title: `${kind === 'yt' ? 'YouTube channels' : 'Facebook Pages'} · ${d.title || 'draft'}`, note: 'Pick one or many, or tap a group.', yt: kind === 'yt' ? new Set(d.yt) : new Set(), fb: kind === 'fb' ? new Set(d.fb) : new Set(), onDone: (yt, fb) => drUpdate(d.id, kind === 'yt' ? { yt: [...yt] } : { fb: [...fb] }, true) });
      }
      if (e.target.closest('[data-drbulkpick]')) {
        const ids = [...S.dr.sel]; if (!ids.length) return;
        return openPicker({ title: `Channels for ${ids.length} selected draft${ids.length > 1 ? 's' : ''}`, note: 'Every selected draft will use exactly this selection.', yt: new Set(), fb: new Set(), onDone: (yt, fb) => { drSave(drList().map((d) => (S.dr.sel.has(d.id) ? { ...d, yt: [...yt], fb: [...fb] } : d))); renderDrafts(); toast(`Channels set on ${ids.length} draft${ids.length > 1 ? 's' : ''} ✓`, 'ok'); } });
      }
      if (e.target.closest('[data-drspread]')) {
        const ids = drList().filter((d) => S.dr.sel.has(d.id)).map((d) => d.id); if (!ids.length) return;
        return openPicker({ title: 'One video per channel', note: 'Tap a group or tick channels. Draft 1 goes to the 1st channel, draft 2 to the 2nd, and so on.', yt: new Set(), fb: new Set(), onDone: (yt, fb) => {
          const ys = [...yt], fs = [...fb]; if (!ys.length && !fs.length) return;
          drSave(drList().map((d) => { const i = ids.indexOf(d.id); return i < 0 ? d : { ...d, yt: ys.length ? [ys[i % ys.length]] : [], fb: fs.length ? [fs[i % fs.length]] : [] }; }));
          renderDrafts(); toast(`${ids.length} draft${ids.length > 1 ? 's' : ''} spread one per channel ✓`, 'ok');
        } });
      }
      if (e.target.closest('[data-drbulkdel]')) { const n = S.dr.sel.size; if (n && confirm(`Delete ${n} draft${n > 1 ? 's' : ''}? (The video files on your PC are not touched.)`)) { drSave(drList().filter((d) => !S.dr.sel.has(d.id)), true); S.dr.sel.clear(); renderDrafts(); } return; }
      if (e.target.closest('[data-drpubsel]')) return drPublish(drList().filter((d) => S.dr.sel.has(d.id)).map((d) => d.id));
      const pb = e.target.closest('[data-drpub]'); if (pb) return drPublish([pb.dataset.drpub]);
      const dl = e.target.closest('[data-drdel]'); if (dl) { if (confirm('Delete this draft? (The video file on your PC is not touched.)')) { S.dr.sel.delete(dl.dataset.drdel); drSave(drList().filter((d) => d.id !== dl.dataset.drdel), true); renderDrafts(); } return; }
      const op = e.target.closest('[data-dropen]'); if (op) { const id = op.dataset.dropen; S.dr.open.has(id) ? S.dr.open.delete(id) : S.dr.open.add(id); return renderDrafts(); }
      const ai = e.target.closest('[data-drai]'); if (ai) return drAi(ai.dataset.drai);
      const th = e.target.closest('[data-drthumb]');
      if (th) {
        const d = drGet(th.dataset.drthumb); if (!d) return;
        const frames = (d.frames || []).map((f) => ({ path: f.path, dataUrl: fileUrl(f.path) }));
        return pickThumb({ frames, current: d.thumb }, (r) => drUpdate(d.id, { thumb: r === 'none' ? 'none' : r.path }, true));
      }
    });
  }
  if ($('up-draft')) $('up-draft').addEventListener('click', saveUploadDraft);
  if ($('bk-draft')) $('bk-draft').addEventListener('click', saveBulkDrafts);

  // ---------- LIVE ----------
  S.lv = { file: null, frame: null, yt: new Set(), fb: new Set(), items: [], prog: {} };
  const lvSt = { scheduled: ['Scheduled', 'x-chip--warn'], starting: ['Starting…', 'x-chip--ai'], live: ['LIVE', 'x-chip--bad'], stopping: ['Stopping…', 'x-chip--warn'], ended: ['Ended', 'x-chip--ok'], error: ['Error', 'x-chip--bad'], canceled: ['Canceled', ''] };
  function lvChans() {
    const yIds = new Set(S.accounts.youtube.map((c) => c.id)), fIds = new Set(S.accounts.facebook.pages.map((p) => p.id));
    for (const id of [...S.lv.yt]) if (!yIds.has(id)) S.lv.yt.delete(id);
    for (const id of [...S.lv.fb]) if (!fIds.has(id)) S.lv.fb.delete(id);
    $('lv-chans').innerHTML = pickerBtn(S.lv.yt, S.lv.fb, 'data-lvpick="1"');
  }
  function renderLive() {
    if (!$('lv-list')) return;
    lvChans();
    const n = S.lv.items.filter((l) => ['live', 'starting', 'stopping'].includes(l.status)).length;
    $('live-count').hidden = !n; $('live-count').textContent = n;
    $('lv-list').innerHTML = S.lv.items.length ? S.lv.items.map((l) => {
      const [lab, cls] = lvSt[l.status] || [l.status, ''];
      const sec = S.lv.prog[l.id] != null ? S.lv.prog[l.id] : l.seconds || 0;
      const t = sec ? ` · ran ${fmtDur(sec)}` : '';
      const when = l.status === 'scheduled' ? ` · ${new Date(l.startAt).toLocaleString()}` : '';
      const loop = l.loops === -1 ? 'Continuous' : l.loops > 1 ? `${l.loops} times` : 'Once';
      const tg = l.targets.map((x) => `<span class="x-chip ${x.kind === 'yt' ? 'x-chip--yt' : 'x-chip--fb'}" title="${esc(x.error || '')}">${x.kind === 'yt' ? 'YT' : 'FB'} · ${esc(x.name)}${x.status === 'error' ? ' ⚠' : x.status === 'live' ? ' ●' : ''}</span>${x.watchUrl ? `<button class="x-btn x-btn--sm" data-lvopen="${esc(x.watchUrl)}">Watch</button>` : ''}`).join('');
      const errs = [l.error, ...l.targets.filter((x) => x.error).map((x) => `${x.name}: ${x.error}`)].filter(Boolean);
      const live = ['live', 'starting', 'scheduled', 'stopping'].includes(l.status);
      return `<div class="x-lv-row"><div class="x-lv-main"><p style="font:var(--type-body-strong)">${l.status === 'live' ? '<span class="x-lv-dot"></span>' : ''}${esc(l.title)}</p>
        <p class="x-tiny" style="margin-top:2px"><span class="x-chip ${cls}">${lab}</span> ${esc(l.file.name || '')} · ${loop}${when}${t}</p>
        <div class="x-lv-tg">${tg}</div>${errs.length ? `<p class="x-err" style="margin-top:6px">${errs.map(esc).join('<br>')}</p>` : ''}${l.note ? `<p class="x-tiny" style="margin-top:4px">${esc(l.note)}</p>` : ''}</div>
        ${live ? `<button class="x-btn x-btn--sm x-btn--danger" data-lvstop="${l.id}" ${l.status === 'stopping' ? 'disabled' : ''}>${l.status === 'scheduled' ? 'Cancel' : '■ Stop'}</button>` : `<button class="x-btn x-btn--sm" data-lvdel="${l.id}">Remove</button>`}</div>`;
    }).join('') : '<div class="x-empty">No Lives yet. Choose a video above and start a Live.</div>';
  }
  function fmtDur(s) { s = Math.round(s); const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = s % 60; return (h ? h + ':' : '') + String(m).padStart(2, '0') + ':' + String(x).padStart(2, '0'); }
  $('lv-pick').addEventListener('click', async () => {
    try {
      const p = await dp.call('media:pickVideo'); if (!p) return;
      $('lv-name').textContent = p.split(/[\\/]/).pop(); $('lv-meta').textContent = 'Reading video…';
      const r = await dp.call('media:probe', p); S.lv.file = r.meta; S.lv.frame = r.frames[0] || null;
      $('lv-meta').textContent = `${r.meta.width}x${r.meta.height} · ${r.meta.durationText} · ${fmtSize(r.meta.size)}`;
      $('lv-thumb').innerHTML = S.lv.frame ? `<img src="${S.lv.frame.dataUrl}" alt=""/>` : '';
      if (!$('lv-title').value.trim()) $('lv-title').value = r.meta.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').slice(0, 90);
    } catch (e) { showError(e); }
  });
  $('lv-chans').addEventListener('click', (e) => {
    if (!e.target.closest('[data-lvpick]')) return;
    openPicker({ title: 'Go live on', yt: S.lv.yt, fb: S.lv.fb, onDone: (yt, fb) => {
      S.lv.yt.clear(); S.lv.fb.clear(); yt.forEach((id) => S.lv.yt.add(id)); fb.forEach((id) => S.lv.fb.add(id)); lvChans();
    } });
  });
  $('lv-chans').addEventListener('change', (e) => {
    const cb = e.target.closest('input[data-kind]'); if (!cb) return;
    const set = cb.dataset.kind === 'yt' ? S.lv.yt : S.lv.fb; cb.checked ? set.add(cb.dataset.id) : set.delete(cb.dataset.id); lvChans();
  });
  $('lv-when').addEventListener('segchange', (e) => {
    $('lv-sched').hidden = e.detail !== 'later';
    if (e.detail === 'later' && !$('lv-start').value) { const d = new Date(Date.now() + 30 * 60000); $('lv-start').value = toLocalInput(d); }
    $('lv-go').textContent = e.detail === 'later' ? '🔴 Schedule Live' : '🔴 Start Live';
  });
  $('lv-go').addEventListener('click', async () => {
    const err = $('lv-error'); err.hidden = true; const fail = (m) => { err.textContent = m; err.hidden = false; };
    if (!S.lv.file) return fail('Select a video first.');
    if (!$('lv-title').value.trim()) return fail('Enter a title for the Live.');
    if (!S.lv.yt.size && !S.lv.fb.size) return fail('Select at least one channel or Page.');
    let startAt = null;
    if (getSeg($('lv-when')) === 'later') {
      if (!$('lv-start').value) return fail('Choose a start time for the Live.');
      const d = new Date($('lv-start').value); if (d.getTime() < Date.now() + 60000) return fail('The schedule time must be in the future.');
      startAt = d.toISOString();
    }
    const b = $('lv-go'); b.disabled = true;
    try {
      const l = await dp.call('live:create', { file: S.lv.file, title: $('lv-title').value, description: $('lv-desc').value, privacy: getSeg($('lv-privacy')) || 'public', madeForKids: getSeg($('lv-kids')) === 'yes', loops: Number($('lv-loop').value), startAt, yt: [...S.lv.yt], fb: [...S.lv.fb] });
      if (!S.lv.items.find((x) => x.id === l.id)) S.lv.items.unshift(l);
      toast(startAt ? 'Live scheduled ✓ (keep the app open)' : 'Starting Live… 🔴', 'ok');
      S.lv.file = null; $('lv-name').textContent = 'No video selected'; $('lv-meta').textContent = 'MP4 / MOV / MKV'; $('lv-thumb').innerHTML = ''; $('lv-title').value = ''; $('lv-desc').value = '';
      renderLive();
    } catch (e) { fail(e.message); } finally { b.disabled = false; }
  });
  $('lv-list').addEventListener('click', async (e) => {
    const o = e.target.closest('[data-lvopen]'); if (o) { dp.call('shell:open', o.dataset.lvopen).catch(showError); return; }
    const st = e.target.closest('[data-lvstop]'); if (st) { if (confirm('Stop this Live?')) { try { await dp.call('live:stop', st.dataset.lvstop); } catch (er) { showError(er); } } return; }
    const d = e.target.closest('[data-lvdel]'); if (d) { try { await dp.call('live:remove', d.dataset.lvdel); S.lv.items = S.lv.items.filter((x) => x.id !== d.dataset.lvdel); renderLive(); } catch (er) { showError(er); } }
  });
  dp.on('live:update', (l) => { const i = S.lv.items.findIndex((x) => x.id === l.id); if (i >= 0) S.lv.items[i] = l; else S.lv.items.unshift(l); renderLive(); });
  dp.on('live:progress', (p) => { S.lv.prog[p.id] = p.seconds; renderLive(); });


  // ---------- COPYRIGHT ----------
  const CR = window.CRText;
  S.cr = { claims: [], channels: {}, chan: '', company: '__all', running: false, prog: '' };
  function crChannelList() {
    const out = []; const seen = new Set();
    for (const c of S.accounts.youtube) { out.push({ key: c.id, name: c.title }); seen.add(c.id); }
    for (const c of S.cr.claims) { const k = CR.chanKey(c); if (!seen.has(k)) { seen.add(k); out.push({ key: k, name: c.channelName || (S.cr.channels[c.channelId] || {}).name || 'Channel' }); } }
    return out;
  }
  function crLastUpdated() {
    const ts = Object.entries(S.cr.channels).filter(([k]) => !S.cr.chan || k === S.cr.chan).map(([, v]) => v.lastUpdated).filter(Boolean).sort();
    if (!ts.length) return 'Not refreshed yet';
    const d = new Date(ts[ts.length - 1]); const today = new Date().toDateString() === d.toDateString();
    return 'Updated ' + (today ? 'today ' + d.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' }).toUpperCase() : fmtDate(d.toISOString()));
  }
  function crRows() {
    const inChan = CR.byChannel(S.cr.claims, S.cr.chan);
    return { inChan, rows: CR.rowsFor(inChan, S.cr.company) };
  }
  function renderCopyright() {
    if (!$('cr-body')) return;
    const chans = crChannelList();
    if (S.cr.chan && !chans.some((c) => c.key === S.cr.chan)) S.cr.chan = '';
    $('cr-chan').innerHTML = '<option value="">All channels</option>' + chans.map((c) => `<option value="${esc(c.key)}">${esc(c.name)}</option>`).join('');
    $('cr-chan').value = S.cr.chan;
    const active = S.cr.claims.filter(CR.isActive).length;
    $('cr-count').hidden = !active; $('cr-count').textContent = active;
    // stats
    const shownChans = S.cr.chan ? chans.filter((c) => c.key === S.cr.chan) : chans;
    const sum = CR.summary(CR.byChannel(S.cr.claims, S.cr.chan), shownChans, Date.now());
    const chCard = (c) => `<div class="x-card x-stat"><span class="x-lab"><span class="x-chip x-chip--yt">YT</span> ${esc(c.name)}</span><span class="x-fig">${c.count}</span><span class="x-tag">${c.companies} ${c.companies === 1 ? 'company' : 'companies'}</span></div>`;
    const chHtml = sum.channels.length > 2
      ? `<div class="x-card x-stat x-cr-wide"><span class="x-lab">Channels (${sum.channels.length})</span><div class="x-cr-chl">${sum.channels.map((c) => `<div><span><span class="x-chip x-chip--yt">YT</span> ${esc(c.name)}</span><b>${c.count}</b><span class="x-tiny">${c.companies} cos</span></div>`).join('')}</div></div>`
      : sum.channels.map(chCard).join('');
    $('cr-stats').innerHTML = `<div class="x-card x-stat"><span class="x-lab">Total claims</span><span class="x-fig">${sum.total}</span><span class="x-tag">${esc(crLastUpdated())}</span></div>${chHtml}<div class="x-card x-stat"><span class="x-lab">Released</span><span class="x-fig">${sum.released}</span><span class="x-tag">This month</span></div>`;
    // companies
    const { inChan, rows } = crRows();
    const cos = CR.companies(inChan);
    if (S.cr.company !== '__all' && !cos.some((c) => c.name === S.cr.company)) S.cr.company = '__all';
    const allCount = inChan.filter(CR.isActive).length;
    $('cr-companies').innerHTML = [`<button type="button" class="x-cr-cmp${S.cr.company === '__all' ? ' on' : ''}" data-crco="__all"><b>All companies</b><span class="x-cr-cnt${allCount ? '' : ' zero'}">${allCount}</span></button>`]
      .concat(cos.map((c) => `<button type="button" class="x-cr-cmp${S.cr.company === c.name ? ' on' : ''}" data-crco="${esc(c.name)}" title="${esc(c.name)}"><b>${esc(c.name)}</b><span class="x-cr-cnt${c.count ? '' : ' zero'}">${c.count}</span></button>`)).join('')
      + (cos.length ? '' : '<div class="x-empty">No claims. Click "Refresh claims" above.</div>');
    // table
    const all = crRows().rows; const act = all.filter(CR.isActive); const rel = all.filter((c) => !CR.isActive(c));
    if (!S.cr.view) S.cr.view = 'active';
    const cur = S.cr.view === 'released' ? rel : S.cr.view === 'all' ? all : act;
    $('cr-tabs').innerHTML = [['active', `Claim (${act.length})`], ['released', `Released (${rel.length})`], ['all', `All (${all.length})`]]
      .map(([k, l]) => `<button type="button" class="x-cr-tab${S.cr.view === k ? ' on' : ''}" data-crview="${k}">${l}</button>`).join('');
    $('cr-delrel').hidden = S.cr.view !== 'released' || !rel.length; $('cr-delrel').textContent = `🗑 Delete all ${rel.length} released`;
    $('cr-copyall').hidden = S.cr.view === 'released'; $('cr-email').hidden = S.cr.view === 'released';
    const name = S.cr.company === '__all' ? 'All companies' : S.cr.company;
    $('cr-title').textContent = `${name} · ${act.length} claim${act.length === 1 ? '' : 's'}`;
    $('cr-sub').textContent = S.cr.company === '__all' ? 'Claims from all companies. Choose a company on the left to see only its claims.' : `Showing claims from ${name} only`;
    $('cr-copyall').textContent = `⧉ Copy all ${act.length} links`; $('cr-copyall').disabled = !act.length; $('cr-email').disabled = !act.length;
    $('cr-body').innerHTML = cur.map((c) => {
      const st = CR.statusInfo(c); const link = c.videoId ? CR.linkFor(c.videoId) : (c.link || '');
      return `<tr class="${c.released ? 'x-cr-rel' : ''}"><td>${esc(c.videoTitle || '')}${c.source === 'manual' ? ' <span class="x-chip">Manual</span>' : ''}</td><td>${esc(c.channelName || '')}</td><td>${esc(c.song || '–')}${c.artists ? `<br><span class="x-tiny">${esc(c.artists)}</span>` : ''}</td>
        <td><span class="x-chip${st.cls ? ' x-chip--' + st.cls : ''}" title="${esc(c.statusText || '')}">${esc(st.label)}</span></td>
        <td>${link ? `<span class="x-cr-lnk" data-cropen="${esc(link)}">${esc(c.videoId ? CR.shortLink(c.videoId) : link)}</span>` : '–'}</td>
        <td><div class="x-cr-act">${link ? `<button class="x-btn x-btn--sm" data-crcopy="${esc(link)}">⧉ Copy</button>` : ''}<button class="x-btn x-btn--sm" data-crrel="${esc(c.key)}" title="${c.released ? 'Mark as active again' : 'Mark claim as released'}">${c.released ? '↺' : '✓ Released'}</button>${c.released ? `<button class="x-btn x-btn--sm" data-crdelrel="${esc(c.key)}" title="Delete">🗑</button>` : c.source === 'manual' ? `<button class="x-btn x-btn--sm" data-crdel="${esc(c.key)}" title="Remove">✕</button>` : ''}</div></td></tr>`;
    }).join('') || '<tr><td colspan="6"><div class="x-empty">No claims match this filter.</div></td></tr>';
    const errs = Object.entries(S.cr.channels).filter(([k, v]) => v.error && (!S.cr.chan || k === S.cr.chan)).map(([, v]) => `${v.name}: ${v.error}`);
    $('cr-errors').hidden = !errs.length || S.cr.running; $('cr-errors').innerHTML = errs.map(esc).join('<br>');
    $('cr-foot').textContent = S.cr.view === 'active' && rel.length ? `${rel.length} released claim${rel.length === 1 ? ' is' : 's are'} in the "Released" tab.` : '';
    $('cr-prog').hidden = !S.cr.running; $('cr-prog-text').textContent = S.cr.prog || 'Opening YouTube Studio…';
    $('cr-refresh').disabled = S.cr.running; $('cr-login').disabled = S.cr.running;
    $('cr-refresh').innerHTML = S.cr.running ? '<span class="x-spin"></span> Refreshing…' : '↻ Refresh claims';
  }
  function crSet(v) { if (!v) return; S.cr.claims = v.claims || []; S.cr.emails = v.emails || S.cr.emails || {}; S.cr.channels = v.channels || {}; if ('running' in v) S.cr.running = !!v.running; renderCopyright(); }
  async function crCopy(text) { try { await dp.call('clipboard:write', text); toast('Copied ✓', 'ok'); } catch (e) { showError(e); } }
  $('cr-chan').addEventListener('change', () => { S.cr.chan = $('cr-chan').value; S.cr.company = '__all'; renderCopyright(); });
  $('cr-companies').addEventListener('click', (e) => { const b = e.target.closest('[data-crco]'); if (!b) return; S.cr.company = b.dataset.crco; renderCopyright(); });
  $('cr-copyall').addEventListener('click', () => { const t = CR.linksText(crRows().rows.filter(CR.isActive)); if (t) crCopy(t); });
  $('cr-tabs').addEventListener('click', (e) => { const b = e.target.closest('[data-crview]'); if (!b) return; S.cr.view = b.dataset.crview; renderCopyright(); });
  $('cr-delrel').addEventListener('click', async () => {
    const keys = crRows().rows.filter((c) => !CR.isActive(c)).map((c) => c.key); if (!keys.length) return;
    if (!confirm(`Delete ${keys.length} released claim${keys.length === 1 ? '' : 's'}? (They will be removed from the list.)`)) return;
    try { const n = await dp.call('copyright:removeReleased', keys); crSet(await dp.call('copyright:get')); toast(`${n} released claim${n === 1 ? '' : 's'} deleted ✓`, 'ok'); } catch (er) { showError(er); }
  });
  $('cr-email').addEventListener('click', () => {
    const rows = crRows().rows.filter(CR.isActive); if (!rows.length) return;
    const co = S.cr.company; const full = CR.emailText(co, rows);
    const m = full.match(/^Subject: (.*)\n\n?/); const subject = m ? m[1] : 'Request to Release Copyright Claim'; const body = m ? full.slice(m[0].length) : full;
    const saved = (S.cr.emails || {})[co] || '';
    const el = document.createElement('div');
    const close = modal(`<div class="x-cr-mail"><h3>Send email${co !== '__all' ? ' · ' + esc(co) : ''}</h3>
      <div class="x-field"><label>Company email (To)</label><input type="email" name="to" value="${esc(saved)}" placeholder="e.g. copyright@company.com"/></div>
      ${co !== '__all' ? '<label class="x-tiny" style="display:flex;gap:6px;align-items:center;margin:-4px 0 8px"><input type="checkbox" name="remember" checked/> Remember this company&#39;s email</label>' : ''}
      <div class="x-field"><label>Subject</label><input type="text" name="su" value="${esc(subject)}"/></div>
      <div class="x-field"><label>Message (${rows.length} video${rows.length > 1 ? 's' : ''})</label><textarea name="body">${esc(body)}</textarea></div>
      <p class="x-err" data-err hidden></p>
      <div class="x-actions"><button class="x-btn" data-close>Cancel</button><button class="x-btn" data-copy>⧉ Copy</button><button class="x-btn x-btn--grad" data-gmail>✉ Open in Gmail</button></div></div>`);
    const root = document.querySelector('.x-cr-mail'); const v = (n) => root.querySelector(`[name=${n}]`);
    const remember = async () => { const r = v('remember'); if (r && r.checked && co !== '__all') { try { await dp.call('copyright:setEmail', co, v('to').value.trim()); S.cr.emails = { ...(S.cr.emails || {}), [co]: v('to').value.trim() }; } catch (_) {} } };
    root.querySelector('[data-copy]').onclick = async () => { await remember(); crCopy(`Subject: ${v('su').value}\n\n${v('body').value}`); };
    root.querySelector('[data-gmail]').onclick = async () => {
      const to = v('to').value.trim(); const er = root.querySelector('[data-err]');
      if (to && !/^[^\s@,]+@[^\s@,]+\.[^\s@,]+(\s*,\s*[^\s@,]+@[^\s@,]+\.[^\s@,]+)*$/.test(to)) { er.textContent = 'Enter a valid email address (e.g. name@company.com).'; er.hidden = false; return; }
      await remember();
      try { const r = await dp.call('copyright:gmail', { to, subject: v('su').value, body: v('body').value }); close(); toast(r && r.cut ? 'Gmail opened. The message was long, so the full text is on your clipboard; press Ctrl+V to paste it.' : 'Gmail opened ✓ Review the message and click Send. (It is also on your clipboard.)', 'ok'); }
      catch (e) { showError(e); }
    };
  });
  $('cr-body').addEventListener('click', async (e) => {
    const c = e.target.closest('[data-crcopy]'); if (c) { crCopy(c.dataset.crcopy); return; }
    const o = e.target.closest('[data-cropen]'); if (o) { dp.call('shell:open', o.dataset.cropen).catch(showError); return; }
    const r = e.target.closest('[data-crrel]'); if (r) { try { await dp.call('copyright:toggleReleased', r.dataset.crrel); crSet(await dp.call('copyright:get')); } catch (er) { showError(er); } return; }
    const dr = e.target.closest('[data-crdelrel]'); if (dr) { try { await dp.call('copyright:removeReleased', [dr.dataset.crdelrel]); crSet(await dp.call('copyright:get')); } catch (er) { showError(er); } return; }
    const d = e.target.closest('[data-crdel]'); if (d) { if (!confirm('Remove this manual claim?')) return; try { await dp.call('copyright:remove', d.dataset.crdel); crSet(await dp.call('copyright:get')); } catch (er) { showError(er); } }
  });
  $('cr-refresh').addEventListener('click', async () => {
    if (S.cr.running) return;
    S.cr.running = true; S.cr.prog = 'Opening YouTube Studio…'; renderCopyright();
    const ids = S.cr.chan && !S.cr.chan.startsWith('name:') ? [S.cr.chan] : [];
    try {
      const r = await dp.call('copyright:refresh', ids);
      S.cr.running = false; crSet(r); go('copyright');
      if (r.errors && r.errors.length) toast(`Problem with ${r.errors.length} channel${r.errors.length === 1 ? '' : 's'}; see details above.`, 'error'); else toast(`Claims updated ✓ (${r.claims.filter(CR.isActive).length} active)`, 'ok');
    } catch (e) { S.cr.running = false; renderCopyright(); showError(e); }
  });
  function crChanOptions() { return crChannelList().map((c) => `<option value="${esc(c.key)}">${esc(c.name)}</option>`).join('') + '<option value="__other">Other channel (enter name)</option>'; }
  function crChanPick(el) {
    const v = el.querySelector('[name=ch]').value; const other = el.querySelector('[name=chname]').value.trim();
    if (v === '__other') return { id: '', name: other || 'Channel' };
    const c = crChannelList().find((x) => x.key === v); return { id: v.startsWith('name:') ? '' : v, name: c ? c.name : v };
  }
  const chanFields = () => `<div class="x-field"><label>Channel</label><select name="ch">${crChanOptions()}</select></div><div class="x-field" data-other hidden><label>Channel name</label><input type="text" name="chname"/></div>`;
  function wireOther(el) { const s = el.querySelector('[name=ch]'); if (S.cr.chan) s.value = S.cr.chan; const f = () => { el.querySelector('[data-other]').hidden = s.value !== '__other'; }; s.addEventListener('change', f); f(); }
  $('cr-add').addEventListener('click', () => modal(`<h3>Add claim (Manual)</h3><p class="x-tiny">Use this when a claim is not read from Studio, or you learned about it elsewhere.</p>
    <div class="x-field"><label>Company (claimant)</label><input type="text" name="company" placeholder="e.g. T-Series"/></div>
    <div class="x-field"><label>Video link or title</label><input type="text" name="video" placeholder="https://youtu.be/…"/></div>
    <div class="x-field"><label>Video title (optional)</label><input type="text" name="vtitle"/></div>
    <div class="x-field"><label>Song / claim</label><input type="text" name="song" placeholder="Song name"/></div>
    ${chanFields()}<p class="x-err" data-err hidden></p>
    <div class="x-actions"><button class="x-btn" data-close>Cancel</button><button class="x-btn x-btn--grad" data-save>Add</button></div>`, (el, close) => {
    wireOther(el);
    el.querySelector('[data-save]').onclick = async () => {
      const ch = crChanPick(el); const val = (n) => el.querySelector(`[name=${n}]`).value;
      try { await dp.call('copyright:addManual', { company: val('company'), video: val('video'), videoTitle: val('vtitle'), song: val('song'), channelId: ch.id, channelName: ch.name }); close(); crSet(await dp.call('copyright:get')); toast('Claim added ✓', 'ok'); }
      catch (e) { const er = el.querySelector('[data-err]'); er.textContent = e.message; er.hidden = false; }
    };
  }));
  $('cr-paste').addEventListener('click', () => modal(`<h3>Paste claims</h3><p class="x-tiny">One per line: <b>Company | link | song</b></p>
    <div class="x-field"><textarea class="x-cr-paste" name="txt" placeholder="T-Series | https://youtu.be/aB3kL9xQ2pW | Tum Hi Ho&#10;Zee Music Company | https://youtu.be/Hk2mP8vZ1qA | Raataan Lambiyan"></textarea></div>
    ${chanFields()}<p class="x-err" data-err hidden></p>
    <div class="x-actions"><button class="x-btn" data-close>Cancel</button><button class="x-btn x-btn--grad" data-save>Import</button></div>`, (el, close) => {
    wireOther(el);
    el.querySelector('[data-save]').onclick = async () => {
      try { const r = await dp.call('copyright:importPaste', el.querySelector('[name=txt]').value, crChanPick(el)); close(); crSet(await dp.call('copyright:get')); toast(`${r.added} claim${r.added === 1 ? '' : 's'} added ✓${r.badLines.length ? ` (invalid format on line ${r.badLines.join(', ')})` : ''}`, 'ok'); }
      catch (e) { const er = el.querySelector('[data-err]'); er.textContent = e.message; er.hidden = false; }
    };
  }));
  $('cr-login').addEventListener('click', async () => {
    if (dp.web) { try { await dp.call('copyright:extSetup'); } catch (e) { showError(e); } return; }
    try {
      const r = await dp.call('copyright:extSetup');
      modal(`<h3>Chrome extension setup (one-time)</h3>
        <ol class="x-steps" style="line-height:1.9;padding-left:18px">
          <li><b>chrome://extensions</b> should now be open in Chrome (if not, type it in the address bar).</li>
          <li>Turn on <b>Developer mode</b> (top right).</li>
          <li>Click <b>Load unpacked</b> and select this folder (already opened in Explorer):<br><code style="user-select:all">${esc(r.dir)}</code></li>
          <li>Once "DualPost Studio Helper" appears, you are done. Now click <b>Refresh claims</b>.</li>
        </ol>
        <p class="x-tiny">Claims are read from your normal Chrome, where YouTube is already signed in. No new login is needed. Keep Chrome open.</p>
        <div class="x-actions"><button class="x-btn x-btn--grad" data-close>OK</button></div>`);
    } catch (e) { showError(e); }
  });
  dp.on('copyright:progress', (p) => { if (!p) return; S.cr.running = !!p.running; if (p.text) S.cr.prog = p.text;  renderCopyright(); });
  dp.on('copyright:update', (v) => { const r = S.cr.running; crSet(v); S.cr.running = r; renderCopyright(); });

  // ---------- init ----------
  async function init() {
    try {
      [S.info, S.settings, S.accounts, S.jobs, S.templates, S.categories, S.cfg] = await Promise.all([
        dp.call('app:info'), dp.call('settings:get'), dp.call('accounts:list'), dp.call('jobs:list'), dp.call('templates:list'), dp.call('yt:categories'), dp.call('config:status'),
      ]);
      S.ai = !!(S.settings.ai && S.settings.ai.apiKey);
      $('app-ver').textContent = 'v' + S.info.version;
      setSeg($('yt-privacy'), S.settings.defaultPrivacy || 'public');
      setSeg($('bk-privacy'), S.settings.defaultPrivacy || 'public');
      let kd = 'music'; try { kd = localStorage.getItem('dp.bkKind') || 'music'; } catch (_) {}
      setSeg($('bk-kind'), kd); if (kd === 'music' && [...$('bk-cat').options].some((o) => o.value === '10')) $('bk-cat').value = '10';
      renderSide(); fillUploadSelects(); updateAiBtn(); applyLang(); renderTags(); renderBulk(); renderDraftCount();
      try { S.lv.items = await dp.call('live:list') || []; } catch (_) {}
      if (S.accounts.youtube[0]) S.lv.yt.add(S.accounts.youtube[0].id);
      renderLive();
      try { crSet(await dp.call('copyright:get')); } catch (_) {}
      const up = S.jobs.find((j) => j.status === 'uploading' || j.status === 'queued');
      if (up) { S.activeJob = up.id; showProgress(up); }
      $('foot-right').textContent = (S.cfg.youtubeReady && S.cfg.facebookReady) ? 'Setup complete' : 'Setup: Settings > Developer setup';
    } catch (e) { toast('App start error: ' + e.message, 'error'); }
  }
  init();
})();
