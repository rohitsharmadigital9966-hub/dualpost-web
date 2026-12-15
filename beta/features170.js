/* DualPost Studio Web 1.7.0: video links, playlists (+create, link), tag tools, artist / singer tags, reuse details,
   end screen & cards (Helper extension), community posts. Loaded before app.js; app.js calls DP170.attach(api) once. */
(() => {
  'use strict';
  let A = null; // app helpers from app.js
  const dp = () => window.dp;
  const LANGS = [['', 'Not set'], ['en', 'English'], ['hi', 'Hindi'], ['bho', 'Bhojpuri'], ['pa', 'Punjabi'], ['bn', 'Bengali'], ['mr', 'Marathi'], ['gu', 'Gujarati'], ['ta', 'Tamil'], ['te', 'Telugu'], ['kn', 'Kannada'], ['ml', 'Malayalam'], ['or', 'Odia'], ['ur', 'Urdu'], ['ne', 'Nepali']];
  const ES_LABEL = { best: 'Best for viewer + Subscribe', video: 'Specific video + Subscribe', playlist: 'Playlist + Subscribe' };
  const STEP_LABEL = { rights: 'Rights management', monetize: 'Monetization', endscreen: 'End screen', cards: 'Cards', community: 'Community post' };
  const ext = { st: null, at: 0 };
  const newX = () => ({ links: [], linkPos: 'bottom', playlists: [], plTitles: {}, plLink: false, artists: [], lang: '', endscreen: null, cards: [], community: false, communityText: '', rights: null, reuse: null, categoryId: '', kids: null });
  const watchLine = (v) => `▶ Watch: ${v.title} https://youtu.be/${v.id}`;
  const artistLine = (a) => `${a.role || 'Singer'}: ${a.name}${a.handle ? ` (${a.handle})` : ''}${a.handle ? ` https://www.youtube.com/${a.handle}` : a.id ? ` https://www.youtube.com/channel/${a.id}` : ''}`;
  const plUrl = (id) => `https://www.youtube.com/playlist?list=${id}`;
  const fmtSubs = (n) => (n == null ? 'subscribers hidden' : `${A.fmtNum(n)} subscribers`);
  const esc = (s) => A.esc(s);

  // YouTube counts tags with commas between them, and a tag with a space counts 2 extra (quotes)
  function tagChars(tags) { const l = (tags || []).map((t) => String(t).replace(/^#/, '').trim()).filter(Boolean); return l.reduce((n, t, i) => n + t.length + (/\s/.test(t) ? 2 : 0) + (i ? 1 : 0), 0); }
  const countHtml = (tags) => { const n = tagChars(tags); return `<span class="x7-count${n > 500 ? ' is-over' : ''}">${n} / 500 characters${n > 500 ? ' · YouTube keeps only the first tags that fit' : ''}</span>`; };

  // 2.0.3: Tag SEO score (0-100) from tags + title + description, with fix tips
  function seoScore(tags, title, desc) {
    const T = (tags || []).map((t) => String(t).replace(/^#/, '').trim()).filter(Boolean);
    const low = T.map((t) => t.toLowerCase()); const ti = String(title || '').toLowerCase(); const de = String(desc || '').toLowerCase();
    const tips = []; let sc = 0; const n = T.length; const chars = tagChars(T);
    // 1. number of tags (20)
    if (n >= 8 && n <= 20) sc += 20; else if (n >= 5) sc += 14; else if (n >= 2) sc += 7;
    if (n < 8) tips.push(`Add more tags: ${n} now, 8 to 20 works best.`); if (n > 25) tips.push('Too many tags: keep the 15 to 20 strongest.');
    // 2. use of the 500-character space (15)
    if (chars >= 250 && chars <= 500) sc += 15; else if (chars >= 120) sc += 9; else if (chars > 0) sc += 4;
    if (chars < 250) tips.push(`Use more of the 500 characters (${chars} used); add song, singer and genre variations.`);
    if (chars > 500) tips.push('Over 500 characters: YouTube drops the last tags.');
    // 3. first tag = main keyword and it appears in the title (20)
    const words = (x) => x.split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 2);
    if (n && ti) {
      const first = low[0]; const fw = words(first);
      if (ti.includes(first)) sc += 20; else if (fw.length && fw.filter((w) => ti.includes(w)).length / fw.length >= 0.5) sc += 12;
      else tips.push(`Put your main keyword first and use it in the title ("${T[0]}" is not in the title).`);
      const inTitle = low.filter((t) => ti.includes(t)).length; if (inTitle < 2) tips.push('Add 2 or 3 tags that match words in the title.');
    } else if (n) tips.push('Write a title so tags can be matched against it.');
    // 4. tags that also appear in the description (15)
    if (n && de) { const f = low.filter((t) => de.includes(t)).length / n; sc += Math.round(15 * Math.min(1, f / 0.4)); if (f < 0.4) tips.push('Use some of your tags naturally in the description (first 2 lines matter most).'); }
    else if (n) tips.push('Add a description that repeats the main keywords.');
    // 5. long-tail tags (2 to 5 words) (15)
    if (n) { const lt = low.filter((t) => { const k = t.split(/\s+/).length; return k >= 2 && k <= 5; }).length / n; sc += Math.round(15 * Math.min(1, lt / 0.5)); if (lt < 0.5) tips.push('Add long-tail tags of 2 to 5 words, like "bhojpuri song 2026" or "singer name new song".'); }
    // 6. clean tags (15): no duplicates, none too long, no junk symbols
    if (n) {
      let c = 15; const dup = low.length - new Set(low).size; const long = T.filter((t) => t.length > 30).length; const junk = T.filter((t) => /[<>@|{}]/.test(t)).length;
      if (dup) { c -= 6; tips.push(`Remove ${dup} duplicate tag${dup > 1 ? 's' : ''}.`); }
      if (long) { c -= 4; tips.push(`Shorten ${long} tag${long > 1 ? 's' : ''} longer than 30 characters.`); }
      if (junk) { c -= 5; tips.push('Remove symbols like < > @ | from tags.'); }
      sc += Math.max(0, c);
    }
    sc = Math.max(0, Math.min(100, sc));
    return { score: sc, grade: sc >= 75 ? 'good' : sc >= 50 ? 'ok' : 'bad', tips: tips.slice(0, 4) };
  }
  function seoHtml(tags, title, desc) {
    const r = seoScore(tags, title, desc); const col = r.grade === 'good' ? '#34c759' : r.grade === 'ok' ? '#ffcc00' : '#ff8085';
    return `<div class="dpseo"><div class="dpseo-top"><span>Tag SEO score</span><b class="is-${r.grade}">${r.score}/100 · ${r.grade === 'good' ? 'Good' : r.grade === 'ok' ? 'Average' : 'Weak'}</b><div class="dpseo-bar"><i style="width:${r.score}%;background:${col}"></i></div></div>${r.tips.length ? `<ul>${r.tips.map((t) => `<li>${esc(t)}</li>`).join('')}</ul>` : '<p class="x-tiny" style="margin:4px 0 0">Tags look strong.</p>'}</div>`;
  }

  // ---------- small helpers ----------
  function insertLines(desc, lines, pos) {
    let d = String(desc || '');
    const add = lines.filter((l) => l && !d.includes(l));
    if (!add.length) return d;
    const block = add.join('\n');
    if (pos === 'top') return (block + '\n\n' + d.replace(/^\s+/, '')).trim();
    return (d.replace(/\s+$/, '') + (d.trim() ? '\n\n' : '') + block).trim();
  }
  function removeLine(desc, line) { return String(desc || '').split('\n').filter((l) => l.trim() !== line.trim()).join('\n').replace(/\n{3,}/g, '\n\n').trim(); }
  async function extStatus(force) {
    if (!force && ext.st && Date.now() - ext.at < 60000) return ext.st;
    try { ext.st = await dp().call('ext:status'); } catch (_) { ext.st = { ok: false, studio: false, min: '1.7.0' }; }
    ext.at = Date.now(); return ext.st;
  }
  function extWarnHtml(st) {
    if (!st || st.studio) return '';
    return `<p class="x7-extwarn">⚠ ${st.ok ? `Update the Helper extension to ${esc(st.min)} (installed: ${esc(st.version)}).` : `End screens, cards and community posts need the DualPost Studio Helper extension 1.9.3 (latest) in this Chrome.`} <a href="dualpost-helper-extension.zip" download>Download</a> · Copyright > Chrome extension setup shows the steps.</p>`;
  }
  const chName = (id) => { const c = A.S.accounts.youtube.find((x) => x.id === id); return c ? c.title : 'channel'; };
  async function playlistsFor(chId, fresh) {
    if (!chId) return [];
    if (!fresh && A.S.playlists[chId]) return A.S.playlists[chId];
    const l = await dp().call(fresh ? 'yt:playlistsFresh' : 'yt:playlists', chId);
    A.S.playlists[chId] = l; return l;
  }

  // ---------- video picker (channel uploads + History + pasted link) ----------
  function pickVideos(chId, { multi = true, title = 'Choose videos', withTags = false } = {}) {
    return new Promise((resolve) => {
      let chosen = new Map(); let list = []; let tab = chId ? 'channel' : 'history'; let done = false;
      const hist = () => A.S.jobs.filter((j) => j.yt && j.yt.videoId).map((j) => ({ id: j.yt.videoId, title: j.title, thumb: j.thumbnail ? A.fileUrl(j.thumbnail) : `https://i.ytimg.com/vi/${j.yt.videoId}/mqdefault.jpg`, tags: j.tags || [], publishedAt: j.createdAt, channelId: j.yt.channelId, from: 'history' }));
      const finish = (v) => { if (done) return; done = true; resolve(v); };
      const close = A.modal(`<div class="x7-pick"><h3>${esc(title)}</h3>
        <div class="x-tabs x7-tabs" data-tabs>${chId ? `<button type="button" class="x-seg" data-v="channel" aria-selected="${tab === 'channel'}">${esc(chName(chId))} uploads</button>` : ''}<button type="button" class="x-seg" data-v="history" aria-selected="${tab === 'history'}">History</button></div>
        <div class="x7-pickbar"><input type="search" data-q placeholder="Search by title…"/><input type="text" data-url placeholder="…or paste a YouTube link and press Enter"/></div>
        <div class="x7-vlist" data-list><div class="x-empty"><span class="x-spin"></span> Loading…</div></div>
        <p class="x-err" data-err hidden></p>
        <div class="x-actions"><span class="x-tiny" data-n style="margin-right:auto"></span><button class="x-btn" data-close>Cancel</button>${multi ? '<button class="x-btn x-btn--grad" data-ok>Add selected</button>' : ''}</div></div>`, (bg, cl) => {
        const $l = bg.querySelector('[data-list]'); const er = bg.querySelector('[data-err]');
        const draw = () => {
          const q = bg.querySelector('[data-q]').value.trim().toLowerCase();
          const src = tab === 'channel' ? list : hist();
          const rows = src.filter((v) => !q || v.title.toLowerCase().includes(q) || v.id === q);
          $l.innerHTML = rows.length ? rows.slice(0, 200).map((v) => `<button type="button" class="x7-v${chosen.has(v.id) ? ' is-on' : ''}" data-vid="${esc(v.id)}"><span class="x7-vimg" style="display:block;width:100%;aspect-ratio:16/9;border-radius:6px;background:#222 center/cover no-repeat url('${esc(v.thumb || `https://i.ytimg.com/vi/${v.id}/mqdefault.jpg`)}')"></span><span class="t">${esc(v.title)}</span><span class="x-tiny">${esc(A.fmtDate(v.publishedAt))}${v.privacy && v.privacy !== 'public' ? ' · ' + esc(v.privacy) : ''}</span></button>`).join('') : `<div class="x-empty">${tab === 'channel' ? 'No uploads found on this channel.' : 'No uploaded videos in History yet.'}</div>`;
          bg.querySelector('[data-n]').textContent = multi ? `${chosen.size} selected` : '';
        };
        const load = async () => {
          if (tab !== 'channel') return draw();
          $l.innerHTML = '<div class="x-empty"><span class="x-spin"></span> Loading the channel\'s uploads…</div>';
          try { list = await dp().call('yt:recentUploads', chId, { max: 100 }); draw(); } catch (e) { $l.innerHTML = `<div class="x-empty">${esc(e.message)}</div>`; }
        };
        bg.querySelector('[data-tabs]').addEventListener('segchange', (e) => { tab = e.detail; load(); });
        bg.querySelector('[data-q]').addEventListener('input', draw);
        const byId = (id) => [...list, ...hist(), ...chosen.values()].find((v) => v.id === id);
        $l.addEventListener('click', (e) => {
          const b = e.target.closest('[data-vid]'); if (!b) return;
          e.preventDefault(); e.stopPropagation();
          const v = byId(b.dataset.vid); if (!v) return;
          if (!multi) { cl(); finish([v]); return; }
          chosen.has(v.id) ? chosen.delete(v.id) : chosen.set(v.id, v); draw();
        });
        bg.querySelector('[data-url]').addEventListener('keydown', async (e) => {
          if (e.key !== 'Enter') return; e.preventDefault(); er.hidden = true;
          const inp = e.target; const val = inp.value.trim(); if (!val) return;
          inp.disabled = true;
          try { const v = await dp().call('yt:videoInfo', chId, val); inp.value = ''; if (!multi) { cl(); finish([v]); return; } chosen.set(v.id, v); if (!list.some((x) => x.id === v.id)) list.unshift(v); draw(); }
          catch (err) { er.textContent = err.message; er.hidden = false; } finally { inp.disabled = false; }
        });
        const ok = bg.querySelector('[data-ok]'); if (ok) ok.onclick = () => { cl(); finish([...chosen.values()]); };
        bg.addEventListener('click', (e) => { if (e.target === bg || e.target.closest('[data-close]')) finish([]); });
        load();
      });
      void close; void withTags;
    });
  }

  // ---------- artist / singer picker ----------
  function pickArtist(chId) {
    return new Promise((resolve) => {
      let done = false; const finish = (v) => { if (done) return; done = true; resolve(v); };
      A.modal(`<div class="x7-pick"><h3>Tag artist / singer</h3>
        <p class="x-tiny" style="margin-bottom:8px">Type an @handle (exact) or a name (top 5 channels). Name search uses 100 units of the YouTube API quota.</p>
        <div class="x7-pickbar"><input type="search" data-q placeholder="@handle or singer name, then Enter"/><select data-role title="Credit line"><option>Singer</option><option>Artist</option><option>Music</option><option>Lyrics</option><option>Featuring</option></select></div>
        <div class="x7-alist" data-res></div>
        <h4 class="x7-h4">Saved artists</h4><div class="x7-alist" data-saved></div>
        <p class="x-err" data-err hidden></p>
        <div class="x-actions"><button class="x-btn" data-close>Close</button></div></div>`, (bg, cl) => {
        const res = bg.querySelector('[data-res]'); const saved = bg.querySelector('[data-saved]'); const er = bg.querySelector('[data-err]');
        let found = [];
        const card = (a, i, kind) => `<div class="x7-a"><button type="button" class="x7-a__main" data-${kind}="${i}">${a.avatar ? `<img src="${esc(a.avatar)}" alt="" referrerpolicy="no-referrer"/>` : '<span class="x7-a__ph">🎤</span>'}<span><b>${esc(a.name)}</b><span class="x-tiny">${esc(a.handle || '')}${a.handle ? ' · ' : ''}${esc(fmtSubs(a.subs))}</span></span></button>${kind === 'sv' ? `<button type="button" class="x-btn x-btn--sm" data-rm="${i}" title="Remove from saved artists">✕</button>` : ''}</div>`;
        const drawSaved = async () => { let l = []; try { l = await dp().call('artists:list'); } catch (_) {} saved.innerHTML = l.length ? l.map((a, i) => card(a, i, 'sv')).join('') : '<p class="x-tiny">No saved artists yet. Artists you choose are saved here for next time.</p>'; saved._l = l; };
        const choose = async (a) => { const role = bg.querySelector('[data-role]').value; const v = { ...a, role }; try { await dp().call('artists:save', v); } catch (_) {} cl(); finish(v); };
        bg.querySelector('[data-q]').addEventListener('keydown', async (e) => {
          if (e.key !== 'Enter') return; e.preventDefault(); er.hidden = true;
          const q = e.target.value.trim(); if (!q) return;
          res.innerHTML = '<div class="x-empty"><span class="x-spin"></span> Searching…</div>';
          try { found = await dp().call('yt:findArtist', chId, q); res.innerHTML = found.length ? found.map((a, i) => card(a, i, 'fd')).join('') : `<p class="x-tiny">No channel found. <button type="button" class="x-btn x-btn--sm" data-plain>Use "${esc(q)}" as a plain name</button></p>`; }
          catch (err) { res.innerHTML = `<p class="x-tiny"><button type="button" class="x-btn x-btn--sm" data-plain>Use "${esc(q)}" as a plain name</button></p>`; er.textContent = err.message; er.hidden = false; }
        });
        bg.addEventListener('click', async (e) => {
          const f = e.target.closest('[data-fd]'); if (f) return choose(found[Number(f.dataset.fd)]);
          const s = e.target.closest('[data-sv]'); if (s) return choose(saved._l[Number(s.dataset.sv)]);
          const r = e.target.closest('[data-rm]'); if (r) { const a = saved._l[Number(r.dataset.rm)]; await dp().call('artists:remove', a.id || a.handle || a.name.toLowerCase()); drawSaved(); return; }
          if (e.target.closest('[data-plain]')) { const q = bg.querySelector('[data-q]').value.trim(); const h = /^@[\w.-]{3,}$/.test(q) ? q : ''; return choose({ name: h ? q.slice(1) : q, handle: h, id: '', avatar: '', subs: null }); }
          if (e.target === bg || e.target.closest('[data-close]')) finish(null);
        });
        drawSaved();
      });
    });
  }

  // ---------- playlists: multi-select + create ----------
  function createPlaylistModal(chId) {
    return new Promise((resolve) => {
      let done = false; const finish = (v) => { if (done) return; done = true; resolve(v); };
      A.modal(`<h3>Create new playlist</h3><p class="x-tiny" style="margin-bottom:10px">On ${esc(chName(chId))}</p>
        <div class="x-field"><label>Name</label><input type="text" data-t maxlength="150" placeholder="Playlist name"/></div>
        <div class="x-field"><label>Visibility</label><select data-p><option value="public">Public</option><option value="unlisted">Unlisted</option><option value="private">Private</option></select></div>
        <p class="x-err" data-err hidden></p><div class="x-actions"><button class="x-btn" data-close>Cancel</button><button class="x-btn x-btn--grad" data-ok>Create</button></div>`, (bg, cl) => {
        bg.querySelector('[data-t]').focus();
        bg.querySelector('[data-ok]').onclick = async (e) => {
          const b = e.currentTarget; const er = bg.querySelector('[data-err]'); er.hidden = true; b.disabled = true; b.innerHTML = '<span class="x-spin"></span>';
          try { const r = await dp().call('yt:createPlaylist', chId, { title: bg.querySelector('[data-t]').value, privacy: bg.querySelector('[data-p]').value }); if (r.playlists) A.S.playlists[chId] = r.playlists; else (A.S.playlists[chId] = A.S.playlists[chId] || []).unshift(r.created); A.toast(`Playlist "${r.created.title}" created ✓`, 'ok'); cl(); finish(r.created); }
          catch (err) { er.textContent = err.message; er.hidden = false; b.disabled = false; b.textContent = 'Create'; }
        };
        bg.addEventListener('click', (e) => { if (e.target === bg || e.target.closest('[data-close]')) finish(null); });
      });
    });
  }
  function playlistModal(chId, x, { linkOpt = true } = {}) {
    return new Promise((resolve) => {
      let done = false; const finish = (v) => { if (done) return; done = true; resolve(v); };
      const sel = new Set(x.playlists);
      A.modal(`<div class="x7-pick"><h3>Playlists</h3><p class="x-tiny" style="margin-bottom:8px">${esc(chName(chId))} · the video is added to every playlist you tick, right after the upload.</p>
        <div class="x7-pllist" data-list><div class="x-empty"><span class="x-spin"></span></div></div>
        <div class="x7-row" style="margin-top:8px"><button class="x-btn x-btn--sm" data-new>+ Create new playlist</button>${linkOpt ? `<label class="x-switch"><input type="checkbox" data-link ${x.plLink ? 'checked' : ''}/><span class="x-track"></span>Add playlist link to description</label>` : ''}</div>
        <p class="x-err" data-err hidden></p><div class="x-actions"><button class="x-btn" data-close>Cancel</button><button class="x-btn x-btn--grad" data-ok>Done</button></div></div>`, (bg, cl) => {
        const $l = bg.querySelector('[data-list]');
        let pls = [];
        const draw = () => { $l.innerHTML = pls.length ? pls.map((p) => `<label class="x7-pl"><input type="checkbox" data-pl="${esc(p.id)}" ${sel.has(p.id) ? 'checked' : ''}/> ${esc(p.title)}</label>`).join('') : '<div class="x-empty">No playlists on this channel yet.</div>'; };
        const load = async (fresh) => { try { pls = await playlistsFor(chId, fresh); draw(); } catch (e) { $l.innerHTML = `<div class="x-empty">${esc(e.message)}</div>`; } };
        $l.addEventListener('change', (e) => { const c = e.target.closest('[data-pl]'); if (c) c.checked ? sel.add(c.dataset.pl) : sel.delete(c.dataset.pl); });
        bg.querySelector('[data-new]').onclick = async () => { const p = await createPlaylistModal(chId); if (p) { sel.add(p.id); pls = A.S.playlists[chId] || [p]; if (!pls.some((x2) => x2.id === p.id)) pls.unshift(p); draw(); } };
        bg.querySelector('[data-ok]').onclick = () => {
          const titles = {}; for (const p of pls) titles[p.id] = p.title;
          const lk = bg.querySelector('[data-link]');
          cl(); finish({ playlists: [...sel], titles: { ...x.plTitles, ...titles }, plLink: lk ? lk.checked : x.plLink });
        };
        bg.addEventListener('click', (e) => { if (e.target === bg || e.target.closest('[data-close]')) finish(null); });
        load(false);
      });
    });
  }

  // ---------- end screen & cards (1.9.6: Studio-like template tiles + per-element settings) ----------
  const ES_TPL = [
    { k: 'v1s', label: '1 video, 1 subscribe', v: 1, p: 0, s: 1 },
    { k: 'v2', label: '2 videos', v: 2, p: 0, s: 0 },
    { k: 'v2s', label: '2 videos, 1 subscribe', v: 2, p: 0, s: 1 },
    { k: 'v1p1s', label: '1 video, 1 playlist, 1 subscribe', v: 1, p: 1, s: 1 },
    { k: 'p1s', label: '1 playlist, 1 subscribe', v: 0, p: 1, s: 1 },
  ];
  const ES_PICK = { best: 'Best for viewer', recent: 'Most recent upload', specific: 'Choose specific video' };
  // old configs (best / video / playlist) -> new shape
  function esNorm(es) {
    if (!es) return null;
    if (es.mode === 'import') return { mode: 'import', videoId: es.videoId, title: es.title || '' };
    if (es.template === 'best') return { mode: 'template', template: 'v1s', videos: [{ pick: 'best' }] };
    if (es.template === 'video') return { mode: 'template', template: 'v1s', videos: [{ pick: 'specific', id: es.videoId, title: es.title }] };
    if (es.template === 'playlist') return { mode: 'template', template: 'p1s', videos: [], playlistId: es.playlistId, plTitle: es.plTitle || es.title };
    return { ...es, videos: (es.videos || []).map((v) => ({ ...v })) };
  }
  function esLabel(es) {
    const n = esNorm(es); if (!n) return '';
    if (n.mode === 'import') return 'import from ' + (n.title || n.videoId || '').slice(0, 28);
    const t = ES_TPL.find((x) => x.k === n.template); return t ? t.label : n.template;
  }
  const esTileSvg = (t) => {
    if (t.k === 'none') return '<div class="x7-tl__pv x7-tl__pv--txt">None</div>';
    if (t.k === 'import') return '<div class="x7-tl__pv x7-tl__pv--txt">⤓ Import</div>';
    const parts = []; for (let i = 0; i < t.v; i++) parts.push('<i class="r"></i>'); for (let i = 0; i < t.p; i++) parts.push('<i class="r pl"></i>'); if (t.s) parts.push('<i class="c"></i>');
    return `<div class="x7-tl__pv">${parts.join('')}</div>`;
  };
  function studioModal(chId, x) {
    return new Promise((resolve) => {
      let done = false; const finish = (v) => { if (done) return; done = true; resolve(v); };
      let es = esNorm(x.endscreen) || { mode: 'none' };
      if (es.mode === 'template') { const t = ES_TPL.find((y) => y.k === es.template) || ES_TPL[0]; while (es.videos.length < t.v) es.videos.push({ pick: 'best' }); }
      const cards = (x.cards || []).map((c) => ({ ...c }));
      const tiles = [{ k: 'none', label: 'None' }, ...ES_TPL, { k: 'import', label: 'Import from video' }];
      A.modal(`<div class="x7-pick x7-studio"><h3>End screen &amp; cards</h3>
        <p class="x-tiny" style="margin-bottom:10px">Same as Studio's End screen and Cards editors. The Helper extension (1.7.3) applies them in YouTube Studio after the video has processed. Keep this tab open.</p>
        <div data-ext></div>
        <div class="x-field"><label>End screen</label><div class="x7-tiles" data-tiles></div><div class="x7-esset" data-esset></div></div>
        <div class="x-field"><label>Cards <span class="x-tiny">(up to 5, shown at the time you set)</span></label><div data-cards></div>
          <div class="x7-row"><button class="x-btn x-btn--sm" data-addcard="video">+ Video card</button><button class="x-btn x-btn--sm" data-addcard="playlist">+ Playlist card</button></div></div>
        <div class="x-actions"><button class="x-btn" data-close>Cancel</button><button class="x-btn x-btn--grad" data-ok>Save</button></div></div>`, (bg, cl) => {
        extStatus().then((st) => { bg.querySelector('[data-ext]').innerHTML = extWarnHtml(st); });
        const cur = () => (es.mode === 'template' ? es.template : es.mode);
        const drawTiles = () => { bg.querySelector('[data-tiles]').innerHTML = tiles.map((t) => `<button type="button" class="x7-tl${cur() === t.k ? ' is-on' : ''}" data-tl="${t.k}">${esTileSvg(t)}<span>${esc(t.label)}</span></button>`).join(''); };
        const drawSet = () => {
          const box = bg.querySelector('[data-esset]');
          if (es.mode === 'none') { box.innerHTML = ''; return; }
          if (es.mode === 'import') { box.innerHTML = `<div class="x7-row"><span class="x7-sum">${es.videoId ? '🎬 ' + esc(es.title || es.videoId) : 'No video chosen'}</span><button class="x-btn x-btn--sm" data-esimp>Choose video</button></div><p class="x-tiny">Copies that video's end screen. If it has none, "1 video, 1 subscribe" (Best for viewer) is used instead.</p>`; return; }
          const t = ES_TPL.find((y) => y.k === es.template);
          let h = es.videos.map((v, i) => `<div class="x7-row x7-esel"><span class="x-chip">🎬 Video ${t.v > 1 ? i + 1 : ''}</span><select data-vpick="${i}">${Object.entries(ES_PICK).map(([k, l]) => `<option value="${k}"${v.pick === k ? ' selected' : ''}>${l}</option>`).join('')}</select>${v.pick === 'specific' ? `<span class="x7-sum">${v.id ? esc(v.title || v.id) : 'not chosen'}</span><button class="x-btn x-btn--sm" data-vchoose="${i}">Choose</button>` : ''}</div>`).join('');
          if (t.p) h += `<div class="x7-row x7-esel"><span class="x-chip">▶ Playlist</span><span class="x7-sum">${es.playlistId ? esc(es.plTitle || es.playlistId) : 'not chosen'}</span><button class="x-btn x-btn--sm" data-espl>Choose playlist</button></div>`;
          if (t.s) h += '<div class="x7-row x7-esel"><span class="x-chip">● Subscribe</span><span class="x-tiny">Your channel</span></div>';
          box.innerHTML = h;
        };
        const drawCards = () => {
          bg.querySelector('[data-cards]').innerHTML = cards.length ? cards.map((c, i) => `<div class="x7-card"><span class="x-chip">${c.type === 'playlist' ? '▶ Playlist' : '🎬 Video'}</span><span class="x7-sum">${esc(c.title || c.id || 'not chosen')}</span><button class="x-btn x-btn--sm" data-cpick="${i}">Choose</button><label class="x-tiny">Show at <input type="text" data-cstart="${i}" value="${esc(c.start || '0:00')}" placeholder="m:ss" style="width:70px"/></label><button class="x-btn x-btn--sm" data-cdel="${i}" title="Remove card">✕</button></div>`).join('') : '<p class="x-tiny">No cards.</p>';
          bg.querySelectorAll('[data-addcard]').forEach((b) => { b.disabled = cards.length >= 5; });
        };
        const pickPl = async () => {
          const r = await playlistModal(chId, { playlists: [], plTitles: {}, plLink: false }, { linkOpt: false });
          if (!r || !r.playlists.length) return null; const id = r.playlists[0]; return { id, title: r.titles[id] || id };
        };
        const pickVid = async (title) => (await pickVideos(chId, { multi: false, title }))[0];
        bg.addEventListener('change', (e) => { const s2 = e.target.closest('[data-vpick]'); if (s2) { es.videos[Number(s2.dataset.vpick)].pick = s2.value; drawSet(); } });
        bg.addEventListener('click', async (e) => {
          const tl = e.target.closest('[data-tl]');
          if (tl) {
            const k = tl.dataset.tl;
            if (k === 'none') es = { mode: 'none' };
            else if (k === 'import') es = { mode: 'import', videoId: es.mode === 'import' ? es.videoId : '', title: es.mode === 'import' ? es.title : '' };
            else { const t = ES_TPL.find((y) => y.k === k); const old = es.videos || []; es = { mode: 'template', template: k, videos: [...Array(t.v)].map((_, i) => old[i] || { pick: 'best' }), playlistId: es.playlistId || '', plTitle: es.plTitle || '' }; }
            drawTiles(); drawSet();
            if (k === 'import' && !es.videoId) { const v = await pickVid('Import end screen from which video?'); if (v) { es.videoId = v.id; es.title = v.title; drawSet(); } }
            return;
          }
          if (e.target.closest('[data-esimp]')) { const v = await pickVid('Import end screen from which video?'); if (v) { es.videoId = v.id; es.title = v.title; drawSet(); } return; }
          const vc = e.target.closest('[data-vchoose]'); if (vc) { const v = await pickVid('Choose the end screen video'); if (v) { Object.assign(es.videos[Number(vc.dataset.vchoose)], { id: v.id, title: v.title }); drawSet(); } return; }
          if (e.target.closest('[data-espl]')) { const p = await pickPl(); if (p) { es.playlistId = p.id; es.plTitle = p.title; drawSet(); } return; }
          const ac = e.target.closest('[data-addcard]'); if (ac && cards.length < 5) { cards.push({ type: ac.dataset.addcard, id: '', title: '', start: '0:00' }); drawCards(); const i = cards.length - 1; const pick = await pickFor(i); if (!pick) { cards.splice(i, 1); } drawCards(); return; }
          const cp = e.target.closest('[data-cpick]'); if (cp) { await pickFor(Number(cp.dataset.cpick)); drawCards(); return; }
          const cd = e.target.closest('[data-cdel]'); if (cd) { cards.splice(Number(cd.dataset.cdel), 1); drawCards(); return; }
          if (e.target.closest('[data-ok]')) {
            bg.querySelectorAll('[data-cstart]').forEach((inp) => { cards[Number(inp.dataset.cstart)].start = /^\d{1,3}(:\d{1,2}){0,2}$/.test(inp.value.trim()) ? inp.value.trim() : '0:00'; });
            let out = null;
            if (es.mode === 'import') { if (!es.videoId) return A.toast('Choose the video to import the end screen from.', 'error'); out = { mode: 'import', videoId: es.videoId, title: es.title }; }
            else if (es.mode === 'template') {
              const t = ES_TPL.find((y) => y.k === es.template);
              if (es.videos.some((v) => v.pick === 'specific' && !v.id)) return A.toast('Choose the specific video for the end screen.', 'error');
              if (t.p && !es.playlistId) return A.toast('Choose the playlist for the end screen.', 'error');
              out = { mode: 'template', template: es.template, videos: es.videos.slice(0, t.v).map((v) => (v.pick === 'specific' ? { pick: 'specific', id: v.id, title: v.title } : { pick: v.pick })), playlistId: t.p ? es.playlistId : '', plTitle: t.p ? es.plTitle : '' };
            }
            cl(); finish({ endscreen: out, cards: cards.filter((c) => c.id) });
          }
          if (e.target === bg || e.target.closest('[data-close]')) finish(null);
        });
        async function pickFor(i) {
          const c = cards[i];
          if (c.type === 'playlist') { const p = await pickPl(); if (p) Object.assign(c, { id: p.id, title: p.title }); return p; }
          const v = await pickVid('Choose a video for the card'); if (v) Object.assign(c, { id: v.id, title: v.title }); return v;
        }
        drawTiles(); drawSet(); drawCards();
      });
    });
  }


  // ---------- Rights management (Studio "Rights management" step for channels linked to a CMS / Content ID) ----------
  const newRights = () => ({ ownership: 'global', territories: '', assetType: 'music_video', song: '', customIdAuto: true, customId: '', artists: [], label: '', genres: [], isrc: '', upc: '', grid: '', releaseDate: '', toDesc: false });
  function rightsModal(chId, x, titleNow) {
    return new Promise((resolve) => {
      let done = false; const finish = (v) => { if (done) return; done = true; resolve(v); };
      const r = { ...newRights(), ...(x.rights || {}) }; r.artists = [...(r.artists || [])]; r.genres = [...(r.genres || [])];
      A.modal(`<div class="x7-pick x7-rights"><h3>Rights management</h3>
        <p class="x-tiny" style="margin-bottom:10px">For channels linked to a CMS (Content ID). Not in the public YouTube API: the DualPost Studio Helper extension 1.9.3 fills Studio's Rights management for this video after the upload (YouTube signed in in this Chrome; keep this tab open).</p>
        <div data-ext></div>
        <div class="x7-grid">
          <div class="x-field"><label>Ownership</label><select data-own><option value="global">Global (all territories)</option><option value="territories">Specific territories</option></select><input type="text" data-terr placeholder="Territories, e.g. IN, NP" hidden/></div>
          <div class="x-field"><label>Asset type</label><select data-at><option value="music_video">Music Video</option></select></div>
        </div>
        <div class="x-field"><label>Song <span class="x-tiny">(required)</span></label><input type="text" data-song maxlength="200" placeholder="Same as the video title${titleNow ? ': ' + esc(titleNow.slice(0, 60)) : ''}"/></div>
        <div class="x-field"><label>Custom ID</label><label class="x-switch"><input type="checkbox" data-cidauto/><span class="x-track"></span>Use the uploaded video's YouTube ID (e.g. iBEavv3ItP8)</label><input type="text" data-cid maxlength="64" placeholder="Custom ID" hidden/></div>
        <div class="x-field"><label>Artists <span class="x-tiny">(required; Enter after each name)</span></label><div class="x-taginput" data-artbox></div><div class="x7-tags" data-saved style="margin-top:6px"></div></div>
        <label class="x-switch x7-sw-sm"><input type="checkbox" data-todesc/><span class="x-track"></span>Also add the artists to the description ("Singer: …") and tags</label>
        <div class="x7-grid" style="margin-top:8px">
          <div class="x-field"><label>Record label</label><input type="text" data-label maxlength="200"/></div>
          <div class="x-field"><label>Release date</label><input type="date" data-rel/></div>
        </div>
        <div class="x-field"><label>Genres <span class="x-tiny">(Enter after each)</span></label><div class="x-taginput" data-genbox></div></div>
        <div class="x7-grid">
          <div class="x-field"><label>ISRC <span class="x-tiny">(optional)</span></label><input type="text" data-isrc maxlength="15" placeholder="e.g. INH102600001"/></div>
          <div class="x-field"><label>UPC <span class="x-tiny">(optional)</span></label><input type="text" data-upc maxlength="14"/></div>
          <div class="x-field"><label>GRID <span class="x-tiny">(optional)</span></label><input type="text" data-grid maxlength="20"/></div>
        </div>
        <p class="x-err" data-err hidden></p>
        <div class="x-actions">${x.rights ? '<button class="x-btn x-btn--danger" data-off style="margin-right:auto">Remove</button>' : ''}<button class="x-btn" data-close>Cancel</button><button class="x-btn x-btn--grad" data-ok>Save</button></div></div>`, (bg, cl) => {
        const q = (k) => bg.querySelector(k);
        extStatus().then((st) => { q('[data-ext]').innerHTML = extWarnHtml(st); });
        q('[data-own]').value = r.ownership; q('[data-terr]').value = r.territories; q('[data-terr]').hidden = r.ownership !== 'territories';
        q('[data-song]').value = r.song; q('[data-cidauto]').checked = r.customIdAuto !== false; q('[data-cid]').value = r.customId; q('[data-cid]').hidden = r.customIdAuto !== false;
        q('[data-todesc]').checked = !!r.toDesc; q('[data-label]').value = r.label; q('[data-rel]').value = r.releaseDate; q('[data-isrc]').value = r.isrc; q('[data-upc]').value = r.upc; q('[data-grid]').value = r.grid;
        q('[data-own]').onchange = (e) => { q('[data-terr]').hidden = e.target.value !== 'territories'; };
        q('[data-cidauto]').onchange = (e) => { q('[data-cid]').hidden = e.target.checked; };
        const chipBox = (box, list, ph, onAdd) => {
          const draw = () => {
            box.innerHTML = list.map((t, i) => `<span class="x-chip x-chip--x" data-del="${i}">${esc(t)} ✕</span>`).join('') + `<input type="text" placeholder="${ph}"/>`;
            const inp = box.querySelector('input');
            const add = () => { if (!inp.isConnected) return; const v = inp.value.split(',').map((t) => t.trim()).filter(Boolean); if (!v.length) return; inp.value = ''; for (const t of v) if (!list.some((y) => y.toLowerCase() === t.toLowerCase())) { list.push(t); if (onAdd) onAdd(t); } draw(); box.querySelector('input').focus(); };
            inp.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ',') { e.preventDefault(); add(); } else if (e.key === 'Backspace' && !inp.value && list.length) { list.pop(); draw(); box.querySelector('input').focus(); } });
            inp.addEventListener('blur', add);
          };
          box.addEventListener('click', (e) => { const d = e.target.closest('[data-del]'); if (d) { list.splice(Number(d.dataset.del), 1); draw(); } });
          draw(); return draw;
        };
        const saveArtist = (name) => { dp().call('artists:save', { name, role: 'Singer' }).then(drawSaved).catch(() => {}); };
        const drawArt = chipBox(q('[data-artbox]'), r.artists, 'Artist name, then Enter', saveArtist);
        const drawSaved = async () => {
          let l = []; try { l = await dp().call('artists:list'); } catch (_) {}
          q('[data-saved]').innerHTML = l.length ? '<span class="x-tiny">Saved artists:</span>' + l.slice(0, 40).map((a, i) => `<span class="x7-sach${r.artists.some((n) => n.toLowerCase() === a.name.toLowerCase()) ? ' is-on' : ''}"><button type="button" data-sa="${i}" title="Add">+ ${esc(a.name)}</button><button type="button" data-sadel="${i}" title="Remove from saved artists">✕</button></span>`).join('') + '<button type="button" class="x-chip" data-find>🔍 Find on YouTube</button>' : '<span class="x-tiny">Artists you add are saved here for quick select. </span><button type="button" class="x-chip" data-find>🔍 Find on YouTube</button>';
          q('[data-saved]')._l = l;
        };
        q('[data-saved]').addEventListener('click', async (e) => {
          const sd = e.target.closest('[data-sadel]'); if (sd) { const a = q('[data-saved]')._l[Number(sd.dataset.sadel)]; try { await dp().call('artists:remove', a.id || a.handle || a.name.toLowerCase()); } catch (_) {} drawSaved(); return; }
          const b = e.target.closest('[data-sa]'); if (b) { const a = q('[data-saved]')._l[Number(b.dataset.sa)]; if (!r.artists.some((n) => n.toLowerCase() === a.name.toLowerCase())) r.artists.push(a.name); drawArt(); drawSaved(); return; }
          if (e.target.closest('[data-find]')) { const a = await pickArtist(chId); if (a && !r.artists.some((n) => n.toLowerCase() === a.name.toLowerCase())) { r.artists.push(a.name); drawArt(); } drawSaved(); }
        });
        chipBox(q('[data-genbox]'), r.genres, 'e.g. Bhojpuri, Folk');
        drawSaved();
        q('[data-ok]').onclick = () => {
          const pend = q('[data-artbox] input'); if (pend && pend.value.trim()) pend.dispatchEvent(new Event('blur'));
          const out = { ownership: q('[data-own]').value, territories: q('[data-terr]').value.trim(), assetType: q('[data-at]').value, song: q('[data-song]').value.trim(), customIdAuto: q('[data-cidauto]').checked, customId: q('[data-cid]').value.trim(),
            artists: r.artists.slice(), label: q('[data-label]').value.trim(), genres: r.genres.slice(), isrc: q('[data-isrc]').value.trim().toUpperCase(), upc: q('[data-upc]').value.trim(), grid: q('[data-grid]').value.trim(), releaseDate: q('[data-rel]').value, toDesc: q('[data-todesc]').checked };
          const er = q('[data-err]');
          if (!out.artists.length) { er.textContent = 'Add at least one artist (required by Studio).'; er.hidden = false; return; }
          if (!out.customIdAuto && !out.customId) { er.textContent = 'Enter a Custom ID, or use the video ID.'; er.hidden = false; return; }
          if (out.isrc && !/^[A-Z]{2}[A-Z0-9]{3}\d{7}$/.test(out.isrc.replace(/-/g, ''))) { er.textContent = 'ISRC looks wrong (12 characters, e.g. INH102600001).'; er.hidden = false; return; }
          cl(); finish(out);
        };
        const off = q('[data-off]'); if (off) off.onclick = () => { cl(); finish('off'); };
        bg.addEventListener('click', (e) => { if (e.target === bg || e.target.closest('[data-close]')) finish(null); });
      });
    });
  }

  // ---------- shared actions on a "context" (New Upload form, a bulk row, the Edit modal) ----------
  // ctx = { ch(), x, getDesc(), setDesc(v), getTags(), setTags(arr), redraw() }
  const actions = {
    async links(ctx, pasted) {
      const ch = ctx.ch();
      let vids = [];
      if (pasted) { try { vids = [await dp().call('yt:videoInfo', ch, pasted)]; } catch (e) { return A.showError(e); } }
      else vids = await pickVideos(ch, { multi: true, title: 'Add video links' });
      if (!vids.length) return;
      const x = ctx.x; const add = vids.filter((v) => !x.links.some((l) => l.id === v.id)).map((v) => ({ id: v.id, title: v.title }));
      x.links.push(...add);
      ctx.setDesc(insertLines(ctx.getDesc(), add.map(watchLine), x.linkPos || (ctx.posFallback ? ctx.posFallback() : 'bottom')));
      ctx.redraw(); A.toast(`${add.length} video link${add.length === 1 ? '' : 's'} added to the description ✓`, 'ok');
    },
    unlink(ctx, id) { const x = ctx.x; const l = x.links.find((v) => v.id === id); if (!l) return; x.links = x.links.filter((v) => v.id !== id); ctx.setDesc(removeLine(ctx.getDesc(), watchLine(l))); ctx.redraw(); },
    async artist(ctx) {
      const a = await pickArtist(ctx.ch()); if (!a) return;
      const x = ctx.x; if (x.artists.some((y) => (y.id && y.id === a.id) || y.name === a.name)) return A.toast('This artist is already added.', 'error');
      x.artists.push(a);
      ctx.setDesc(insertLines(ctx.getDesc(), [artistLine(a)], 'bottom'));
      const tags = ctx.getTags(); if (!tags.some((t) => t.toLowerCase() === a.name.toLowerCase())) ctx.setTags([...tags, a.name]);
      ctx.redraw(); A.toast(`${a.role || 'Singer'} "${a.name}" added to the description and tags ✓`, 'ok');
    },
    unartist(ctx, i) { const x = ctx.x; const a = x.artists[i]; if (!a) return; x.artists.splice(i, 1); ctx.setDesc(removeLine(ctx.getDesc(), artistLine(a))); ctx.setTags(ctx.getTags().filter((t) => t.toLowerCase() !== a.name.toLowerCase())); ctx.redraw(); },
    async suggest(ctx) {
      const ch = ctx.ch(); if (!ch) return A.toast('Choose a YouTube channel first.', 'error');
      let list = [];
      const close = A.modal('<h3>Suggested tags</h3><div class="x-empty"><span class="x-spin"></span> Reading tags from this channel\'s recent uploads…</div>');
      try { list = await dp().call('yt:suggestTags', ch); } catch (e) { close(); return A.showError(e); }
      close();
      if (!list.length) return A.toast('No tags found on this channel\'s recent uploads.', 'error');
      A.modal(`<div class="x7-pick"><h3>Suggested tags</h3><p class="x-tiny" style="margin-bottom:8px">Most-used tags on ${esc(chName(ch))}'s recent uploads. Click to add.</p>
        <div class="x7-tags" data-t>${list.map((t, i) => `<button type="button" class="x-chip" data-ti="${i}">${esc(t.tag)} <span class="x-tiny">×${t.count}</span></button>`).join('')}</div>
        <div data-c style="margin-top:8px"></div>
        <div class="x-actions"><button class="x-btn" data-top>Add top 15</button><button class="x-btn x-btn--grad" data-close>Done</button></div></div>`, (bg) => {
        const upd = () => { const cur = ctx.getTags().map((t) => t.toLowerCase()); bg.querySelectorAll('[data-ti]').forEach((b) => b.classList.toggle('x-chip--ok', cur.includes(list[Number(b.dataset.ti)].tag.toLowerCase()))); bg.querySelector('[data-c]').innerHTML = countHtml(ctx.getTags()); };
        const add = (tags) => { const cur = ctx.getTags(); const low = cur.map((t) => t.toLowerCase()); ctx.setTags([...cur, ...tags.filter((t) => !low.includes(t.toLowerCase()))]); ctx.redraw(); upd(); };
        bg.querySelector('[data-t]').addEventListener('click', (e) => { const b = e.target.closest('[data-ti]'); if (b) add([list[Number(b.dataset.ti)].tag]); });
        bg.querySelector('[data-top]').onclick = () => add(list.slice(0, 15).map((t) => t.tag));
        upd();
      });
    },
    async copyTags(ctx) {
      const v = (await pickVideos(ctx.ch(), { multi: false, title: 'Copy tags from a video' }))[0]; if (!v) return;
      let tags = v.tags || [];
      if (v.from === 'history' || !tags.length) { try { tags = (await dp().call('yt:videoInfo', ctx.ch(), v.id)).tags || []; } catch (_) {} }
      if (!tags.length) return A.toast('That video has no tags.', 'error');
      const cur = ctx.getTags(); const low = cur.map((t) => t.toLowerCase());
      const add = tags.filter((t) => !low.includes(t.toLowerCase()));
      ctx.setTags([...cur, ...add]); ctx.redraw(); A.toast(`${add.length} tag${add.length === 1 ? '' : 's'} copied ✓`, 'ok');
    },
    async playlists(ctx) {
      const ch = ctx.ch(); if (!ch) return A.toast('Choose a YouTube channel first.', 'error');
      const r = await playlistModal(ch, ctx.x); if (!r) return;
      Object.assign(ctx.x, { playlists: r.playlists, plTitles: r.titles, plLink: r.plLink, plChannel: ch }); ctx.redraw();
    },
    async studio(ctx) {
      const ch = ctx.ch(); if (!ch) return A.toast('Choose a YouTube channel first.', 'error');
      const r = await studioModal(ch, ctx.x); if (!r) return;
      Object.assign(ctx.x, r); ctx.redraw(); extStatus(true).then(() => ctx.redraw());
    },
    async rights(ctx) {
      const r = await rightsModal(ctx.ch(), ctx.x, ctx.title ? ctx.title() : '');
      if (r === null) return;
      if (r === 'off') { ctx.x.rights = null; ctx.redraw(); return; }
      ctx.x.rights = r;
      if (r.toDesc) {
        const add = r.artists.filter((n) => !ctx.x.artists.some((a) => a.name.toLowerCase() === n.toLowerCase())).map((n) => ({ name: n, role: 'Singer', handle: '', id: '' }));
        if (add.length) {
          ctx.x.artists.push(...add);
          ctx.setDesc(insertLines(ctx.getDesc(), add.map(artistLine), 'bottom'));
          const tags = ctx.getTags(); const low = tags.map((t) => t.toLowerCase()); ctx.setTags([...tags, ...add.map((a) => a.name).filter((n) => !low.includes(n.toLowerCase()))]);
        }
      }
      ctx.redraw(); A.toast('Rights management saved ✓ (applied in Studio after the upload)', 'ok');
    },
    async reuse(ctx, apply) {
      const ch = ctx.ch(); if (!ch) return A.toast('Choose a YouTube channel first.', 'error');
      const v = (await pickVideos(ch, { multi: false, title: 'Reuse details from a video' }))[0]; if (!v) return;
      const close = A.modal(`<h3>Reuse details</h3><div class="x-empty"><span class="x-spin"></span> Reading "${esc(v.title)}"…</div>`);
      let d;
      try { d = await dp().call('yt:reuseDetails', ch, v.id); }
      catch (e) { close(); return A.showError(e); }
      close();
      const x = ctx.x;
      x.playlists = (d.playlists || []).map((p) => p.id); x.plTitles = Object.fromEntries((d.playlists || []).map((p) => [p.id, p.title])); x.plChannel = ch;
      x.lang = d.defaultAudioLanguage || d.defaultLanguage || x.lang; x.categoryId = d.categoryId || ''; x.kids = d.madeForKids;
      x.endscreen = { mode: 'import', videoId: d.id, title: d.title };
      x.reuse = { id: d.id, title: d.title };
      apply(d);
      ctx.redraw();
      // rights management of that video: from this app's saved uploads, or read from Studio via the Helper extension
      const gotRights = (rr) => {
        if (!rr || !rr.rights) return false;
        const src = rr.rights;
        // Song follows the new title and Custom ID the new video's ID; ISRC / UPC / GRID / release date identify one recording, so they are not copied
        x.rights = { ...newRights(), ownership: src.ownership || 'global', territories: src.territories || '', assetType: src.assetType || 'music_video', artists: [...(src.artists || [])], label: src.label || '', genres: [...(src.genres || [])], toDesc: false };
        ctx.redraw(); A.toast(`Rights management copied (${x.rights.artists.length} artist${x.rights.artists.length === 1 ? '' : 's'}${x.rights.label ? ', ' + x.rights.label : ''}) ✓`, 'ok');
        return true;
      };
      // 1.9.5: never opens YouTube Studio by itself. Studio is read only if the user clicks the button.
      dp().call('studio:readRights', ch, d.id).then((rr) => {
        if (gotRights(rr) || !rr || !rr.canStudio) return;
        A.modal(`<h3>Rights management copy karein?</h3><p class="x-muted">Is video ke Rights (Artists, label) app mein saved nahi hain. Studio khol ke padh sakte hain (video badla nahi jayega), ya baad mein © Rights button se khud bhar dein.</p>
          <div class="x-actions"><button class="x-btn" data-close>Skip</button><button class="x-btn x-btn--grad" data-ok>Studio se padho</button></div>`, (bg, cl) => {
          bg.querySelector('[data-ok]').onclick = () => { cl(); A.toast('Reading rights from Studio…', 'ok'); dp().call('studio:readRights', ch, d.id, { studio: true }).then((r2) => { if (!gotRights(r2)) A.toast('Rights could not be read: ' + ((r2 && r2.error) || 'not found'), 'error'); }).catch((e) => A.toast(e.message, 'error')); };
        });
      }).catch(() => {});
      A.toast(`Details copied from "${d.title}" ✓ (title, description, tags, category, ${d.playlists.length} playlist${d.playlists.length === 1 ? '' : 's'}, audience, language; end screen will be imported after upload)`, 'ok');
    },
  };

  // ---------- summary chips (used on New Upload + bulk rows) ----------
  function summaryHtml(x, chId) {
    const c = [];
    for (const l of x.links) c.push(`<span class="x-chip x-chip--x" data-x7unlink="${esc(l.id)}" title="Remove this link">🔗 ${esc(l.title.slice(0, 32))} ✕</span>`);
    x.artists.forEach((a, i) => c.push(`<span class="x-chip x-chip--x" data-x7unartist="${i}" title="Remove">🎤 ${esc(a.name)} ✕</span>`));
    if (x.playlists.length) c.push(`<span class="x-chip">▶ ${x.playlists.map((id) => esc((x.plTitles && x.plTitles[id]) || id)).join(', ')}${x.plLink ? ' + link' : ''}${x.plChannel && chId && x.plChannel !== chId ? ' <b class="x-warn">(other channel)</b>' : ''}</span>`);
    if (x.lang) c.push(`<span class="x-chip">🌐 ${esc((LANGS.find((l) => l[0] === x.lang) || [0, x.lang])[1])}</span>`);
    if (setupOn(x)) c.push('<span class="x-chip x-chip--ok" title="After the upload: save Rights management, Monetization On, Ad suitability (Helper extension)">⚙ Studio setup: rights + ads on</span>');
    if (x.rights) c.push(`<span class="x-chip x-chip--ai">© Rights: Music Video · ${esc(x.rights.artists.slice(0, 3).join(', '))}${x.rights.artists.length > 3 ? '…' : ''}${x.rights.customIdAuto !== false ? ' · ID = video ID' : ''}</span>`);
    if (x.endscreen) c.push(`<span class="x-chip x-chip--ai">▦ End screen: ${esc(esLabel(x.endscreen))}</span>`);
    if (x.cards.length) c.push(`<span class="x-chip x-chip--ai">▢ ${x.cards.length} card${x.cards.length > 1 ? 's' : ''}</span>`);
    if (x.community) c.push('<span class="x-chip x-chip--ai">✉ Community post</span>');
    if (x.reuse) c.push(`<span class="x-chip">♻ from ${esc(x.reuse.title.slice(0, 30))}</span>`);
    return c.join('');
  }
  // "Studio setup" defaults (Settings): save Rights management, Monetization On, Ad suitability "None of the above"
  const setupCfg = () => ({ enabled: true, rights: true, monetize: true, suitability: true, artists: [], label: '', genres: [], ...((A.S.settings && A.S.settings.studioSetup) || {}) });
  const setupOn = (x) => (x.setup == null ? setupCfg().enabled !== false : !!x.setup);
  function setupSteps(rights) {
    const sc = setupCfg(); const s = [];
    if (sc.rights || rights) { const { toDesc, ...cfg } = rights || { ...newRights(), artists: sc.artists || [], label: sc.label || '', genres: sc.genres || [] }; void toDesc; s.push({ type: 'rights', config: cfg }); }
    if (sc.monetize || sc.suitability) s.push({ type: 'monetize', config: { monetize: sc.monetize !== false, suitability: sc.suitability !== false } });
    return s;
  }
  const needsExt = (x) => !!(x.rights || x.endscreen || x.cards.length || x.community || setupOn(x));
  function steps(x, { primary = true } = {}) {
    const s = [];
    if (setupOn(x)) s.push(...setupSteps(x.rights));
    else if (x.rights) { const { toDesc, ...cfg } = x.rights; void toDesc; s.push({ type: 'rights', config: cfg }); }
    if (x.endscreen && (primary || x.endscreen.mode !== 'import')) s.push({ type: 'endscreen', config: esNorm(x.endscreen) });
    if (x.cards.length) s.push({ type: 'cards', config: { cards: x.cards } });
    if (x.community) s.push({ type: 'community', config: { text: x.communityText || '' } });
    return s;
  }
  function plLinkLines(x, ids) { return x.plLink ? ids.filter(Boolean).map((id) => `▶ Playlist${x.plTitles && x.plTitles[id] ? ': ' + x.plTitles[id] : ''} ${plUrl(id)}`) : []; }

  // ================= NEW UPLOAD =================
  const up = { x: newX() };
  function upCtx() {
    return {
      ch: () => A.$('up-yt-acct').value, x: up.x, title: () => A.$('f-title').value,
      getDesc: () => A.$('f-desc').value, setDesc: (v) => { A.$('f-desc').value = v; },
      getTags: () => A.S.up.tags.slice(), setTags: (arr) => { A.S.up.tags = [...new Set(arr)]; A.renderTags(); },
      redraw: upDraw,
    };
  }
  function upMount() {
    const tabsCard = A.$('up-tabs').closest('.x-card');
    const card = document.createElement('div'); card.className = 'x-card x7-up'; card.id = 'x7-up';
    card.innerHTML = `<div class="x7-head"><h3>YouTube extras</h3><button class="x-btn x-btn--sm x-btn--grad" type="button" data-x7="reuse" title="Copy title, description, tags, category, playlists, audience, language and end screen from one of your videos">♻ Reuse details</button></div>
      <div id="x7-up-ext"></div>
      <div class="x-field"><label>Add video links</label>
        <div class="x7-row"><button class="x-btn x-btn--sm" type="button" data-x7="links">+ Choose videos</button><input type="text" id="x7-up-url" placeholder="…or paste a YouTube link and press Enter" style="flex:1;min-width:180px"/>
          <div class="x-tabs x7-seg" id="x7-up-pos" title="Where the links go in the description"><button type="button" class="x-seg" data-v="top">Top</button><button type="button" class="x-seg" data-v="bottom" aria-selected="true">Bottom</button></div></div>
        <span class="x-hint">Adds "▶ Watch: title https://youtu.be/…" lines to the description.</span></div>
      <div class="x-field"><label>Rights management <span class="x-tiny">(CMS / Content ID channels)</span></label><div class="x7-row"><button class="x-btn x-btn--sm" type="button" data-x7="rights">© Set rights: Song, Custom ID, Artists…</button><span class="x-hint">Asset type Music Video, Song = title, Custom ID = the new video's ID. Filled in Studio after the upload.</span></div></div>
      <div class="x-field"><label>Singer in description</label><div class="x7-row"><button class="x-btn x-btn--sm" type="button" data-x7="artist">🎤 Add singer / artist</button><span class="x-hint">Search by @handle or name; adds a "Singer: …" line with the channel link and a tag.</span></div></div>
      <div class="x7-grid">
        <div class="x-field"><label>More playlists</label><div class="x7-row"><button class="x-btn x-btn--sm" type="button" data-x7="playlists">▶ Choose playlists</button></div></div>
        <div class="x-field"><label for="x7-up-lang">Video language</label><select id="x7-up-lang">${LANGS.map(([v, l]) => `<option value="${v}">${l}</option>`).join('')}</select></div>
      </div>
      <div class="x-field"><label>End screen &amp; cards</label><div class="x7-row"><button class="x-btn x-btn--sm" type="button" data-x7="studio">▦ Set up end screen &amp; cards</button><span class="x-hint">Applied in YouTube Studio after processing (Helper extension 1.9.3).</span></div></div>
      <label class="x-switch"><input type="checkbox" id="x7-up-setup"/><span class="x-track"></span>Studio setup after upload: save Rights management, Monetization On, Ad suitability</label>
      <p class="x-hint x7-hint">Fixes "Ads off" on API uploads. Runs in YouTube Studio after processing (Helper extension 1.9.3). Default in Settings.</p>
      <label class="x-switch"><input type="checkbox" id="x7-up-comm"/><span class="x-track"></span>Create a community post when published</label>
      <textarea id="x7-up-commtext" placeholder="Post text (the video link is added automatically)" hidden style="margin-top:8px;min-height:70px"></textarea>
      <div class="x7-sumrow" id="x7-up-sum"></div>`;
    tabsCard.insertAdjacentElement('afterend', card);
    // playlist select: "+ Create new playlist" and "Add playlist link to description"
    const plField = A.$('yt-pl').closest('.x-field');
    plField.insertAdjacentHTML('beforeend', '<label class="x-switch x7-sw-sm"><input type="checkbox" id="x7-up-pllink"/><span class="x-track"></span>Add playlist link to description</label>');
    A.$('yt-pl').addEventListener('change', async () => {
      if (A.$('yt-pl').value !== '__new') return;
      const ch = A.$('up-yt-acct').value; A.$('yt-pl').value = '';
      if (!ch) return A.toast('Connect a YouTube channel first.', 'error');
      const p = await createPlaylistModal(ch); if (p) { await A.loadPlaylists(p.id); }
    });
    A.$('x7-up-pllink').addEventListener('change', (e) => { up.x.plLink = e.target.checked; upDraw(); });
    // tag tools under the Common tags field
    const tagHint = A.$('f-tags').parentElement.querySelector('.x-hint');
    tagHint.insertAdjacentHTML('afterend', '<div class="x7-row x7-tagtools"><span id="x7-up-tagcount"></span><button class="x-btn x-btn--sm" type="button" data-x7="suggest">✦ Suggest tags</button><button class="x-btn x-btn--sm" type="button" data-x7="copytags">⧉ Copy tags from a video</button></div>');
    const root = A.$('s-upload');
    root.addEventListener('click', (e) => {
      const b = e.target.closest('[data-x7]');
      if (b) {
        const ctx = upCtx(); const k = b.dataset.x7;
        if (k === 'reuse') return actions.reuse(ctx, upApplyReuse);
        if (k === 'links') return actions.links(ctx);
        if (k === 'artist') return actions.artist(ctx);
        if (k === 'rights') return actions.rights(ctx);
        if (k === 'playlists') return actions.playlists(ctx);
        if (k === 'studio') return actions.studio(ctx);
        if (k === 'suggest') return actions.suggest(ctx);
        if (k === 'copytags') return actions.copyTags(ctx);
      }
      const ul = e.target.closest('#x7-up-sum [data-x7unlink]'); if (ul) return actions.unlink(upCtx(), ul.dataset.x7unlink);
      const ua = e.target.closest('#x7-up-sum [data-x7unartist]'); if (ua) return actions.unartist(upCtx(), Number(ua.dataset.x7unartist));
    });
    A.$('x7-up-url').addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.value.trim()) { e.preventDefault(); const v = e.target.value.trim(); e.target.value = ''; actions.links(upCtx(), v); } });
    A.$('x7-up-pos').addEventListener('segchange', (e) => { up.x.linkPos = e.detail; });
    A.$('x7-up-lang').addEventListener('change', (e) => { up.x.lang = e.target.value; upDraw(); });
    A.$('x7-up-setup').addEventListener('change', (e) => { up.x.setup = e.target.checked; upDraw(); });
    A.$('x7-up-comm').addEventListener('change', (e) => { up.x.community = e.target.checked; A.$('x7-up-commtext').hidden = !e.target.checked; upDraw(); });
    A.$('x7-up-commtext').addEventListener('input', (e) => { up.x.communityText = e.target.value; });
    A.$('up-yt-acct').addEventListener('change', upDraw);
    upDraw();
  }
  function upApplyReuse(d) {
    A.$('f-title').value = (d.title || '').slice(0, 100); A.$('f-title').dispatchEvent(new Event('input'));
    A.$('f-desc').value = d.description || '';
    A.S.up.tags = [...new Set(d.tags || [])]; A.renderTags();
    if (d.categoryId && [...A.$('yt-cat').options].some((o) => o.value === d.categoryId)) A.$('yt-cat').value = d.categoryId;
    A.setSeg(A.$('yt-kids'), d.madeForKids ? 'yes' : 'no');
    const pls = d.playlists || [];
    if (pls[0]) { A.loadPlaylists(pls[0].id); up.x.playlists = pls.slice(1).map((p) => p.id); }
    // links / artists already in the copied description stay as text
    up.x.links = []; up.x.artists = [];
  }
  function upDraw() {
    if (!A || !A.$('x7-up')) return;
    const x = up.x; const ch = A.$('up-yt-acct').value;
    A.$('x7-up-sum').innerHTML = summaryHtml(x, ch);
    A.$('x7-up-lang').value = x.lang || '';
    A.$('x7-up-setup').checked = setupOn(x);
    A.$('x7-up-comm').checked = !!x.community; A.$('x7-up-commtext').hidden = !x.community; A.$('x7-up-commtext').value = x.communityText || '';
    A.$('x7-up-pllink').checked = !!x.plLink;
    A.setSeg(A.$('x7-up-pos'), x.linkPos);
    tagCount();
    if (needsExt(x)) extStatus().then((st) => { if (A.$('x7-up-ext')) A.$('x7-up-ext').innerHTML = extWarnHtml(st); }); else A.$('x7-up-ext').innerHTML = '';
    // the "+ Create new playlist" option in the playlist select
    const sel = A.$('yt-pl'); if (sel && ![...sel.options].some((o) => o.value === '__new')) sel.insertAdjacentHTML('beforeend', '<option value="__new">+ Create new playlist…</option>');
  }
  function tagCount() {
    const el = A && A.$('x7-up-tagcount'); if (el) el.innerHTML = countHtml(A.S.up.tags);
    let box = A && A.$('x7-up-seo'); const tools = el && el.closest('.x7-tagtools');
    if (!box && tools) { tools.insertAdjacentHTML('afterend', '<div id="x7-up-seo"></div>'); box = A.$('x7-up-seo'); }
    if (box) box.innerHTML = seoHtml(A.S.up.tags, (A.$('f-title') || {}).value, (A.$('f-desc') || {}).value);
  }
  let seoT = 0; document.addEventListener('input', (e) => { if (e.target && (e.target.id === 'f-title' || e.target.id === 'f-desc')) { clearTimeout(seoT); seoT = setTimeout(tagCount, 250); } });
  // called by publish(): final description + extra YouTube fields for the job
  function upFinalize(desc, primaryPl) {
    const x = up.x; const ch = A.$('up-yt-acct').value;
    const extra = (x.plChannel && x.plChannel !== ch) ? [] : x.playlists;
    const ids = [...new Set([primaryPl, ...extra].filter((v) => v && v !== '__new'))];
    const d = insertLines(desc, plLinkLines(x, ids), 'bottom');
    return { description: d, yt: { playlistIds: ids, defaultLanguage: x.lang || '', defaultAudioLanguage: x.lang || '' }, studio: (primary) => steps(x, { primary }) };
  }
  function upReset() { up.x = newX(); upDraw(); }

  // ================= BULK ROWS =================
  // a row's own settings; null / empty = use the common default ("Common settings for all videos")
  const bkX = (it) => (it.x = it.x || { ...newX(), community: null, linkPos: null });
  const bkCh = (it) => { const ids = A.S.accounts.youtube.filter((c) => it.yt && it.yt.has(c.id)).map((c) => c.id); return ids[0] || ''; };
  function bkCtx(it) {
    return {
      ch: () => bkCh(it), x: bkX(it), title: () => it.title || '', posFallback: () => bkc.x.linkPos,
      getDesc: () => it.desc || '', setDesc: (v) => { it.desc = v; it.open = true; },
      getTags: () => A.tagList(it.tags), setTags: (arr) => { it.tags = [...new Set(arr)].join(', '); it.open = true; },
      redraw: () => A.renderBulk(),
    };
  }
  function bkRowExtras(it) {
    const x = bkX(it);
    return `<div class="x7-bk"><button class="x-btn x-btn--sm" data-x7bk="reuse" data-it="${it.id}" title="Copy details from one of your videos">♻ Reuse details</button><button class="x-btn x-btn--sm" data-x7bk="links" data-it="${it.id}">🔗 Video links</button><button class="x-btn x-btn--sm" data-x7bk="rights" data-it="${it.id}" title="Rights management: Song, Custom ID, Artists, label…">© Rights</button><button class="x-btn x-btn--sm" data-x7bk="artist" data-it="${it.id}" title="Singer line + tag in the description">🎤 Singer</button><button class="x-btn x-btn--sm" data-x7bk="playlists" data-it="${it.id}">▶ Playlists</button><button class="x-btn x-btn--sm" data-x7bk="studio" data-it="${it.id}">▦ End screen &amp; cards</button><button class="x-btn x-btn--sm" data-x7bk="more" data-it="${it.id}" title="Tags, link position, language, community post">⋯</button></div>
      <div class="x7-sumrow" data-x7sum="${it.id}">${summaryHtml({ ...x, setup: false }, bkCh(it))}${bkRowFlags(it)}</div>
      ${it.open ? `<div class="x7-row x7-tagtools">${countHtml(A.tagList(it.tags))}<button class="x-btn x-btn--sm" data-x7bk="suggest" data-it="${it.id}">✦ Suggest tags</button><button class="x-btn x-btn--sm" data-x7bk="copytags" data-it="${it.id}">⧉ Copy tags</button></div>${seoHtml(A.tagList(it.tags), it.title, it.desc)}` : ''}`;
  }
  function bkRowFlags(it) {
    const x = bkX(it); const e = bkEffective(it); const f = [];
    f.push(setupOn(e) ? `<span class="x-chip x-chip--ok" title="Rights management, Monetization On, Ad suitability after upload">⚙ Studio setup${x.setup == null ? ' (common)' : ''}</span>` : `<span class="x-chip">⚙ Studio setup off${x.setup == null ? ' (common)' : ''}</span>`);
    if (!x.noCommon && (bkc.desc.trim() || bkc.x.rights || bkc.x.endscreen || bkc.x.cards.length || bkc.x.playlists.length || bkc.tags.length || bkc.x.community)) f.push('<span class="x-chip" title="Common links, singers, tags, rights, playlists, end screen and cards are added unless this video sets its own">+ common extras</span>');
    if (x.noCommon) f.push('<span class="x-chip x-chip--warn">common extras ignored</span>');
    return f.join('');
  }
  function bkMore(it) {
    const x = bkX(it);
    A.modal(`<h3>More for #${A.S.bk.items.indexOf(it) + 1}</h3>
      <p class="x-tiny" style="margin-bottom:10px">"Common" uses the setting in "Common settings for all videos".</p>
      <div class="x-field"><label>Video links go to the</label><select data-pos><option value="">Common</option><option value="bottom">Bottom of the description</option><option value="top">Top of the description</option></select></div>
      <div class="x-field"><label>Video language</label><select data-lang>${LANGS.map(([v, l]) => `<option value="${v}">${v ? l : 'Common'}</option>`).join('')}</select></div>
      <div class="x-field"><label>Studio setup after upload (Rights, Monetization On, Ad suitability)</label><select data-setup><option value="">Common</option><option value="on">On</option><option value="off">Off</option></select></div>
      <div class="x-field"><label>Community post when published</label><select data-comm><option value="">Common</option><option value="on">On</option><option value="off">Off</option></select></div>
      <textarea data-ctext placeholder="Post text for this video (empty = common text; the video link is added automatically)" style="min-height:70px;width:100%"></textarea>
      <label class="x-switch x7-sw-sm"><input type="checkbox" data-nocommon/><span class="x-track"></span>Ignore the common links, singers, rights, playlists, end screen and cards for this video</label>
      <div class="x-actions"><button class="x-btn" data-close>Cancel</button><button class="x-btn x-btn--grad" data-ok>Save</button></div>`, (bg, cl) => {
      const tri = (v) => (v == null ? '' : v ? 'on' : 'off'); const unTri = (v) => (v === '' ? null : v === 'on');
      bg.querySelector('[data-pos]').value = x.linkPos || ''; bg.querySelector('[data-lang]').value = x.lang || ''; bg.querySelector('[data-comm]').value = tri(x.community); bg.querySelector('[data-setup]').value = tri(x.setup); bg.querySelector('[data-ctext]').value = x.communityText || ''; bg.querySelector('[data-nocommon]').checked = !!x.noCommon;
      bg.querySelector('[data-ok]').onclick = () => { Object.assign(x, { linkPos: bg.querySelector('[data-pos]').value || null, lang: bg.querySelector('[data-lang]').value, community: unTri(bg.querySelector('[data-comm]').value), setup: unTri(bg.querySelector('[data-setup]').value), communityText: bg.querySelector('[data-ctext]').value, noCommon: bg.querySelector('[data-nocommon]').checked }); cl(); A.renderBulk(); };
    });
  }
  function bkClick(e) {
    const ul = e.target.closest('[data-x7sum] [data-x7unlink]'); if (ul) { const it = A.S.bk.items.find((i) => i.id === ul.closest('[data-x7sum]').dataset.x7sum); if (it) actions.unlink(bkCtx(it), ul.dataset.x7unlink); return; }
    const ua = e.target.closest('[data-x7sum] [data-x7unartist]'); if (ua) { const it = A.S.bk.items.find((i) => i.id === ua.closest('[data-x7sum]').dataset.x7sum); if (it) actions.unartist(bkCtx(it), Number(ua.dataset.x7unartist)); return; }
    const b = e.target.closest('[data-x7bk]'); if (!b) return;
    const it = A.S.bk.items.find((i) => i.id === b.dataset.it); if (!it) return;
    const ctx = bkCtx(it); const k = b.dataset.x7bk;
    if (!['more', 'links', 'artist', 'rights'].includes(k) && !ctx.ch()) return A.toast(`#${A.S.bk.items.indexOf(it) + 1}: choose a YouTube channel for this video first.`, 'error');
    if (k === 'reuse') return actions.reuse(ctx, (d) => { it.title = (d.title || '').slice(0, 100); it.desc = d.description || ''; it.tags = (d.tags || []).join(', '); it.open = true; it.x.links = []; it.x.artists = []; });
    if (k === 'links') return actions.links(ctx);
    if (k === 'artist') return actions.artist(ctx);
    if (k === 'rights') return actions.rights(ctx);
    if (k === 'playlists') return actions.playlists(ctx);
    if (k === 'studio') return actions.studio(ctx);
    if (k === 'suggest') return actions.suggest(ctx);
    if (k === 'copytags') return actions.copyTags(ctx);
    if (k === 'more') return bkMore(it);
  }
  // called for each planned job of a bulk row (ytCh = that job's channel)
  // effective settings of a row = its own values over the common defaults
  function bkEffective(it) {
    const r = bkX(it); const c = bkc.x; const nc = !!r.noCommon;
    return {
      ...newX(),
      linkPos: r.linkPos || c.linkPos,
      playlists: r.playlists.length ? r.playlists : nc ? [] : c.playlists, plTitles: { ...c.plTitles, ...r.plTitles }, plChannel: r.playlists.length ? r.plChannel : c.plChannel, plLink: r.playlists.length ? r.plLink : (r.plLink || c.plLink),
      lang: r.lang || c.lang, rights: r.rights || (nc ? null : c.rights), endscreen: r.endscreen || (nc ? null : c.endscreen), cards: r.cards.length ? r.cards : nc ? [] : c.cards,
      community: r.community == null ? !!c.community : r.community, communityText: r.communityText || c.communityText,
      setup: r.setup == null ? c.setup : r.setup, reuse: r.reuse, categoryId: r.categoryId, kids: r.kids,
    };
  }
  // called for each planned job of a bulk row (ytCh = that job's channel)
  function bkFinalize(it, ytCh, desc) {
    const r = bkX(it); const x = bkEffective(it); const same = !x.plChannel || x.plChannel === ytCh;
    const ids = same ? x.playlists.slice() : [];
    let d = desc;
    if (!r.noCommon && bkc.desc.trim()) {
      const lines = bkc.desc.split('\n').filter((l) => l.trim());
      const watch = lines.filter((l) => l.startsWith('▶ Watch:')); const other = lines.filter((l) => !l.startsWith('▶ Watch:'));
      d = insertLines(d, watch, x.linkPos || 'bottom'); d = insertLines(d, other, 'bottom');
    }
    return {
      description: insertLines(d, plLinkLines(x, ids), 'bottom'),
      yt: { playlistId: ids[0] || it.playlistId || '', playlistIds: ids, defaultLanguage: x.lang || '', defaultAudioLanguage: x.lang || '', ...(x.categoryId ? { categoryId: x.categoryId } : {}), ...(x.kids != null ? { madeForKids: !!x.kids } : {}) },
      studio: ytCh ? steps(x, { primary: !r.reuse || ytCh === bkCh(it) }) : [],
    };
  }
  const bkCommonTags = () => bkc.tags.slice();

  // ================= BULK: common defaults ("Common settings for all videos") =================
  const bkc = { x: { ...newX(), setup: null }, desc: '', tags: [] };
  const bkcCh = () => { const ids = A.S.accounts.youtube.filter((c) => A.S.bk.defYt && A.S.bk.defYt.has(c.id)).map((c) => c.id); return ids[0] || (A.S.accounts.youtube[0] && A.S.accounts.youtube[0].id) || ''; };
  function bkcCtx() {
    return { ch: bkcCh, x: bkc.x, title: () => '', getDesc: () => bkc.desc, setDesc: (v) => { bkc.desc = v; }, getTags: () => bkc.tags.slice(), setTags: (arr) => { bkc.tags = [...new Set(arr)]; }, redraw: bkcDraw };
  }
  function bkcMount() {
    const anchor = A.$('bk-sched'); if (!anchor) return;
    const el = document.createElement('div'); el.className = 'x7-bkc'; el.id = 'x7-bkc';
    el.innerHTML = `<div class="x7-head" style="margin-top:6px"><h3 style="font:var(--type-body-strong)">YouTube extras for all videos <span class="x-tiny">(each video can override in its row)</span></h3><button class="x-btn x-btn--sm x-btn--grad" type="button" data-x7c="reuse" title="Copy tags, category, audience, playlists, language, rights and end screen from one of your videos to all videos">♻ Reuse details</button></div>
      <div class="x7-row"><button class="x-btn x-btn--sm" type="button" data-x7c="links">🔗 Video links</button><div class="x-tabs x7-seg" id="x7-bkc-pos" title="Where video links go"><button type="button" class="x-seg" data-v="top">Top</button><button type="button" class="x-seg" data-v="bottom" aria-selected="true">Bottom</button></div>
        <button class="x-btn x-btn--sm" type="button" data-x7c="rights">© Rights management</button><button class="x-btn x-btn--sm" type="button" data-x7c="artist">🎤 Singer</button><button class="x-btn x-btn--sm" type="button" data-x7c="playlists">▶ Playlists</button><button class="x-btn x-btn--sm" type="button" data-x7c="studio">▦ End screen &amp; cards</button>
        <select id="x7-bkc-lang" title="Video language" style="width:auto;min-height:32px;padding:4px 10px">${LANGS.map(([v, l]) => `<option value="${v}">${v ? 'Language: ' + l : 'Language: not set'}</option>`).join('')}</select></div>
      <div class="x-field" style="margin:10px 0 6px"><label>Tags for every video</label><div class="x-taginput" id="x7-bkc-tags"></div><div class="x7-row x7-tagtools"><span id="x7-bkc-count"></span><button class="x-btn x-btn--sm" type="button" data-x7c="suggest">✦ Suggest tags</button><button class="x-btn x-btn--sm" type="button" data-x7c="copytags">⧉ Copy tags from a video</button></div></div>
      <label class="x-switch"><input type="checkbox" id="x7-bkc-setup"/><span class="x-track"></span>Studio setup after upload: save Rights management, Monetization On, Ad suitability</label>
      <label class="x-switch"><input type="checkbox" id="x7-bkc-comm"/><span class="x-track"></span>Create a community post when each video is published</label>
      <textarea id="x7-bkc-commtext" placeholder="Post text (each video's link is added automatically)" hidden style="margin-top:6px;min-height:60px"></textarea>
      <div class="x7-sumrow" id="x7-bkc-sum"></div>`;
    anchor.insertAdjacentElement('afterend', el);
    el.addEventListener('click', (e) => {
      const ul = e.target.closest('#x7-bkc-sum [data-x7unlink]'); if (ul) return actions.unlink(bkcCtx(), ul.dataset.x7unlink);
      const ua = e.target.closest('#x7-bkc-sum [data-x7unartist]'); if (ua) return actions.unartist(bkcCtx(), Number(ua.dataset.x7unartist));
      const td = e.target.closest('#x7-bkc-tags [data-tagdel]'); if (td) { bkc.tags.splice(Number(td.dataset.tagdel), 1); return bkcDraw(); }
      const b = e.target.closest('[data-x7c]'); if (!b) return; const k = b.dataset.x7c; const ctx = bkcCtx();
      if (!ctx.ch() && k !== 'artist') return A.toast('Connect a YouTube channel first.', 'error');
      if (k === 'reuse') return actions.reuse(ctx, (d) => {
        bkc.tags = [...new Set(d.tags || [])];
        if (d.categoryId && [...A.$('bk-cat').options].some((o) => o.value === d.categoryId)) A.$('bk-cat').value = d.categoryId;
        A.setSeg(A.$('bk-kids'), d.madeForKids ? 'yes' : 'no'); bkc.x.categoryId = ''; bkc.x.kids = null;
        let n = 0; for (const it of A.S.bk.items) if (it.status === 'ready' && !String(it.desc || '').trim()) { it.desc = d.description || ''; n++; }
        if (n) A.toast(`Description copied into ${n} video${n > 1 ? 's' : ''} that had none.`, 'ok');
        A.renderBulk();
      });
      if (k === 'links') return actions.links(ctx);
      if (k === 'artist') return actions.artist(ctx);
      if (k === 'rights') return actions.rights(ctx);
      if (k === 'playlists') return actions.playlists(ctx);
      if (k === 'studio') return actions.studio(ctx);
      if (k === 'suggest') return actions.suggest(ctx);
      if (k === 'copytags') return actions.copyTags(ctx);
    });
    el.addEventListener('keydown', (e) => {
      const inp = e.target.closest('#x7-bkc-tags input'); if (!inp) return;
      if ((e.key === 'Enter' || e.key === ',') && inp.value.trim()) { e.preventDefault(); bkc.tags = [...new Set([...bkc.tags, ...A.tagList(inp.value)])]; bkcDraw(); A.$('x7-bkc-tags').querySelector('input').focus(); }
      else if (e.key === 'Enter') e.preventDefault();
      else if (e.key === 'Backspace' && !inp.value && bkc.tags.length) { bkc.tags.pop(); bkcDraw(); A.$('x7-bkc-tags').querySelector('input').focus(); }
    });
    el.addEventListener('focusout', (e) => { const inp = e.target.closest && e.target.closest('#x7-bkc-tags input'); if (inp && inp.isConnected && inp.value.trim()) { const v = inp.value; inp.value = ''; bkc.tags = [...new Set([...bkc.tags, ...A.tagList(v)])]; setTimeout(bkcDraw, 0); } });
    A.$('x7-bkc-pos').addEventListener('segchange', (e) => { bkc.x.linkPos = e.detail; });
    A.$('x7-bkc-lang').addEventListener('change', (e) => { bkc.x.lang = e.target.value; bkcDraw(); });
    A.$('x7-bkc-setup').addEventListener('change', (e) => { bkc.x.setup = e.target.checked; bkcDraw(); });
    A.$('x7-bkc-comm').addEventListener('change', (e) => { bkc.x.community = e.target.checked; bkcDraw(); });
    A.$('x7-bkc-commtext').addEventListener('input', (e) => { bkc.x.communityText = e.target.value; });
    bkcDraw();
  }
  function bkcDraw() {
    if (!A || !A.$('x7-bkc')) return;
    const x = bkc.x;
    A.$('x7-bkc-tags').innerHTML = bkc.tags.map((t, i) => `<span class="x-chip x-chip--x" data-tagdel="${i}" title="Remove">${esc(t)} ✕</span>`).join('') + '<input type="text" placeholder="Type a tag and press Enter"/>';
    A.$('x7-bkc-count').innerHTML = countHtml(bkc.tags);
    A.$('x7-bkc-lang').value = x.lang || ''; A.$('x7-bkc-setup').checked = setupOn(x); A.$('x7-bkc-comm').checked = !!x.community; A.$('x7-bkc-commtext').hidden = !x.community;
    if (A.$('x7-bkc-commtext').value !== (x.communityText || '')) A.$('x7-bkc-commtext').value = x.communityText || '';
    A.setSeg(A.$('x7-bkc-pos'), x.linkPos || 'bottom');
    const sum = summaryHtml({ ...x, setup: false }, bkcCh());
    A.$('x7-bkc-sum').innerHTML = sum + (bkc.desc.trim() ? '' : '');
  }

  // ================= EDIT MODAL =================
  function editHtml() {
    return `<div class="x-field x7-edit"><label>YouTube extras</label><div class="x7-row"><button class="x-btn x-btn--sm" data-x7ed="links">🔗 Add video links</button><button class="x-btn x-btn--sm" data-x7ed="setup" title="Save Rights management, Monetization On, Ad suitability in Studio">⚙ Studio setup (fix Ads off)</button><button class="x-btn x-btn--sm" data-x7ed="rights">© Rights management</button><button class="x-btn x-btn--sm" data-x7ed="artist">🎤 Singer in description</button><button class="x-btn x-btn--sm" data-x7ed="suggest">✦ Suggest tags</button><button class="x-btn x-btn--sm" data-x7ed="copytags">⧉ Copy tags from a video</button><button class="x-btn x-btn--sm" data-x7ed="playlists">▶ Add to playlists</button><button class="x-btn x-btn--sm" data-x7ed="studio">▦ End screen &amp; cards</button></div>
      <div class="x7-row" style="margin-top:6px"><span data-x7edcount></span><label class="x-tiny">Links at <select data-x7edpos><option value="bottom">bottom</option><option value="top">top</option></select></label></div>
      <div class="x7-sumrow" data-x7edsum></div></div>`;
  }
  // st.tags is a comma string in the Edit modal; drawTags() re-renders its chips
  function editMount(bg, job, st, drawTags) {
    const x = newX(); x.setup = false; st.x7 = x;
    const prevR = (job.studio || []).find((s) => s.type === 'rights'); if (prevR) x.rights = { ...newRights(), ...prevR.config, toDesc: false };
    x.rightsPrev = x.rights ? JSON.stringify(x.rights) : '';
    const ta = bg.querySelector('[name=desc]');
    const ctx = {
      ch: () => job.yt.channelId, x, title: () => (bg.querySelector('[name=title]') || {}).value || job.title,
      getDesc: () => ta.value, setDesc: (v) => { ta.value = v; },
      getTags: () => A.tagList(st.tags), setTags: (arr) => { st.tags = [...new Set(arr)].join(', '); drawTags(); },
      redraw: () => { bg.querySelector('[data-x7edsum]').innerHTML = summaryHtml(x, job.yt.channelId); bg.querySelector('[data-x7edcount]').innerHTML = countHtml(A.tagList(st.tags)); },
    };
    const box = bg.querySelector('[data-x7edit]'); if (!box) return;
    box.innerHTML = job.yt.videoId ? editHtml() : '';
    if (!job.yt.videoId) return;
    box.addEventListener('click', (e) => {
      const ul = e.target.closest('[data-x7unlink]'); if (ul) return actions.unlink(ctx, ul.dataset.x7unlink);
      const ua = e.target.closest('[data-x7unartist]'); if (ua) return actions.unartist(ctx, Number(ua.dataset.x7unartist));
      const b = e.target.closest('[data-x7ed]'); if (!b) return; const k = b.dataset.x7ed;
      if (k === 'links') return actions.links(ctx);
      if (k === 'artist') return actions.artist(ctx);
      if (k === 'rights') return actions.rights(ctx);
      if (k === 'setup') { x.setup = !x.setup; ctx.redraw(); A.toast(x.setup ? 'Studio setup will run when you click Save.' : 'Studio setup removed.', 'ok'); return; }
      if (k === 'suggest') return actions.suggest(ctx);
      if (k === 'copytags') return actions.copyTags(ctx);
      if (k === 'playlists') return actions.playlists(ctx);
      if (k === 'studio') return actions.studio(ctx);
    });
    box.querySelector('[data-x7edpos]').addEventListener('change', (e) => { x.linkPos = e.target.value; });
    const tagsBox = bg.querySelector('[data-edtags]'); if (tagsBox) new MutationObserver(() => ctx.redraw()).observe(tagsBox, { childList: true });
    ctx.redraw();
  }
  function editFinalize(st, desc) {
    const x = st.x7; if (!x) return { description: desc };
    const st2 = steps(x).filter((s) => !(s.type === 'rights' && JSON.stringify({ ...x.rights }) === x.rightsPrev)); // unchanged rights: not re-applied
    return { description: insertLines(desc, plLinkLines(x, x.playlists), 'bottom'), addPlaylists: x.playlists, studio: st2 };
  }

  // ================= HISTORY: studio step status =================
  const SETUP_TYPES = ['rights', 'monetize'];
  function stepChips(j, fixMode) {
    const list = Array.isArray(j.studio) ? j.studio : [];
    const chips = list.map((s) => {
      const cls = s.status === 'done' ? 'ok' : (s.status === 'failed' || s.status === 'needs_login' || s.status === 'needs_channel') ? 'bad' : 'warn';
      const lab = s.status === 'done' ? (s.type === 'monetize' ? 'On' : 'Done') : ({ failed: 'Failed', paused: 'Paused', needs_login: 'Login needed', needs_channel: 'Channel not opened' })[s.status] || 'Pending';
      const when = s.status === 'pending' && s.nextAt ? ` · next try ${A.fmtDate(s.nextAt)}` : '';
      const retry = s.status === 'failed' && !SETUP_TYPES.includes(s.type) ? `<button class="x-btn x-btn--sm" data-x7retry="${esc(j.id)}" data-step="${esc(s.id)}" title="${esc(s.error || '')}">Retry</button>` : '';
      return `<span class="x-chip x-chip--${cls}" title="${esc((s.error || '') + when)}"><i></i>${STEP_LABEL[s.type] || s.type}: ${lab}</span>${retry}${s.status !== 'done' && s.error ? `<span class="x-tiny x7-steperr">${esc((STEP_LABEL[s.type] || s.type) + ': ' + s.error.slice(0, 160))}</span>` : ''}`;
    });
    const setupFailed = list.some((s) => SETUP_TYPES.includes(s.type) && ['failed', 'paused', 'needs_login', 'needs_channel'].includes(s.status));
    // 2.0.13: Login again (opens Studio for this channel on its Google email in a new tab) + Run all pending
    if (list.some((s) => s.status === 'needs_login' || s.status === 'needs_channel') && j.yt && j.yt.channelId) { const ac = ((A.S && A.S.accounts && A.S.accounts.youtube) || []).find((a) => a.id === j.yt.channelId) || {}; chips.push(`<a class="x-btn x-btn--sm" target="_blank" rel="noopener" href="https://studio.youtube.com/channel/${esc(j.yt.channelId)}${ac.email ? '?authuser=' + encodeURIComponent(ac.email) : ''}">🔑 Login again</a>`); }
    if (window.DPSlots && list.some((s) => s.status === 'needs_login')) chips.push('<button class="x-btn x-btn--sm" data-slotpanel="1">🧩 Is slot mein dobara login karo</button>'); // 2.0.14-beta
    if (list.some((s) => ['paused', 'needs_login', 'needs_channel'].includes(s.status))) chips.push('<button class="x-btn x-btn--sm" data-x7runall="1">▶ Run all pending</button>');
    if (setupFailed) chips.push(`<button class="x-btn x-btn--sm x-btn--grad" data-x7retry="${esc(j.id)}" data-step="">↻ Retry Studio setup</button>`);
    if (!fixMode && j.yt && j.yt.videoId && !list.some((s) => SETUP_TYPES.includes(s.type))) chips.push(`<button class="x-btn x-btn--sm" data-x7setup="${esc(j.id)}" title="Save Rights management, Monetization On, Ad suitability in Studio">⚙ Studio setup</button>`);
    return chips.length ? `<div class="x7-steps">${chips.join('')}</div>` : '';
  }
  const studioChips = (j) => stepChips(j, false);
  // 1.7.1: compact per-video Studio status for the Dashboard (Done / Pending / Failed per step)
  function studioMini(j) {
    const list = Array.isArray(j.studio) ? j.studio : []; if (!list.length) return '';
    const done = list.filter((s) => s.status === 'done').length; const bad = list.filter((s) => s.status === 'failed').length;
    const head = bad ? `<span class="x-chip x-chip--bad"><i></i>Studio: ${bad} failed</span>` : done === list.length ? '<span class="x-chip x-chip--ok"><i></i>Studio: all done</span>' : `<span class="x-chip x-chip--warn"><i></i>Studio: ${list.length - done} pending</span>`;
    const parts = list.map((s) => { const ic = s.status === 'done' ? '✓' : s.status === 'failed' || s.status === 'needs_login' || s.status === 'needs_channel' ? '✕' : s.status === 'paused' ? '⏸' : '⏳'; const cls = s.status === 'done' ? 'ok' : s.status === 'failed' ? 'bad' : 'warn'; const tip = s.error || (s.status === 'pending' && s.nextAt ? 'next try ' + A.fmtDate(s.nextAt) : ''); return `<span class="x7-mini x7-mini--${cls}" title="${esc(tip)}">${ic} ${STEP_LABEL[s.type] || s.type}</span>`; }).join('');
    return `<div class="x7-ministeps">${head}${parts}</div>`;
  }
  document.addEventListener('click', async (e) => {
    const ra = e.target.closest('[data-x7runall]');
    if (ra) { try { const o = await dp().call('studio:runAll'); A.toast && A.toast(`Resumed ${o.resumed} Studio step(s)`, 'ok'); } catch (err) { A.toast && A.toast(err.message, 'error'); } return; }
    const r = e.target.closest('[data-x7retry]');
    if (r) {
      const id = r.dataset.x7retry;
      try {
        if (id.startsWith('fx')) { await dp().call('studiofix:retry', id); renderFixes(); }
        else { const j = await dp().call('studio:retry', id, r.dataset.step || ''); A.onJob(j); }
        A.toast('Retrying in a moment…', 'ok');
      } catch (err) { A.showError(err); }
      return;
    }
    const su = e.target.closest('[data-x7setup]');
    if (su) { try { const j = await dp().call('studio:add', su.dataset.x7setup, setupSteps(null)); A.onJob(j); A.toast('Studio setup queued ✓ (runs in a few minutes in your Chrome)', 'ok'); } catch (err) { A.showError(err); } }
  });

  // ================= FIX "ADS OFF" FOR EXISTING VIDEOS (History) =================
  let fixList = [];
  async function renderFixes() {
    const el = A && A.$('x7-fix'); if (!el) return;
    try { fixList = await dp().call('studiofix:list'); } catch (_) {}
    el.hidden = !fixList.length;
    el.innerHTML = `<div class="x-head" style="margin-bottom:8px"><div><h3>Studio setup for existing videos</h3><p class="x-tiny">Rights management, Monetization On and Ad suitability, applied in YouTube Studio by the Helper extension. Keep this tab open.</p></div><div class="x-right"><button class="x-btn x-btn--sm" data-x7fixclear>Clear finished</button></div></div>
      <div class="x-list">${fixList.map((f) => `<div class="x-row"><span class="x-thumb" style="width:64px;height:36px"><img src="https://i.ytimg.com/vi/${esc(f.yt.videoId)}/mqdefault.jpg" alt="" referrerpolicy="no-referrer"/></span><div style="min-width:0;flex:1"><p class="x-rowtitle">${esc(f.title)}</p><p class="x-tiny">${esc(chName(f.yt.channelId))} · ${esc(f.yt.videoId)}</p>${stepChips(f, true)}</div><button class="x-btn x-btn--sm" data-open="https://studio.youtube.com/video/${esc(f.yt.videoId)}/edit">Studio</button><button class="x-btn x-btn--sm x-btn--danger" data-x7fixdel="${esc(f.id)}">✕</button></div>`).join('')}</div>`;
  }
  async function fixModal() {
    const yt = A.S.accounts.youtube; if (!yt.length) return A.toast('Connect a YouTube channel first.', 'error');
    const sc = setupCfg();
    A.modal(`<div class="x7-pick"><h3>Fix "Ads off" for existing videos</h3>
      <p class="x-tiny" style="margin-bottom:10px">For videos already uploaded: saves Rights management (applies your upload policy), turns Monetization On and submits Ad suitability "None of the above" in YouTube Studio, through the Helper extension 1.9.3 in this Chrome.</p>
      <div data-ext></div>
      <div class="x-field"><label>Channel</label><select data-ch>${yt.map((c) => `<option value="${esc(c.id)}">${esc(c.title)}</option>`).join('')}</select></div>
      <div class="x-field"><label>Videos</label><div class="x7-row"><button class="x-btn x-btn--sm" data-pick>+ Choose videos</button><span class="x-tiny" data-n>None chosen</span></div><div class="x7-sumrow" data-sel></div></div>
      <div class="x-field"><label>Do</label>
        <label class="x-switch x7-sw-sm"><input type="checkbox" data-r ${sc.rights ? 'checked' : ''}/><span class="x-track"></span>Rights management: fill Artists and Save (Song = title, Custom ID = video ID)</label>
        <label class="x-switch x7-sw-sm"><input type="checkbox" data-m ${sc.monetize ? 'checked' : ''}/><span class="x-track"></span>Monetization On</label>
        <label class="x-switch x7-sw-sm"><input type="checkbox" data-s ${sc.suitability ? 'checked' : ''}/><span class="x-track"></span>Ad suitability: "None of the above"</label></div>
      <div class="x7-grid"><div class="x-field"><label>Artists <span class="x-tiny">(comma separated; required for Rights)</span></label><input type="text" data-art value="${esc((sc.artists || []).join(', '))}"/></div>
        <div class="x-field"><label>Record label</label><input type="text" data-lab value="${esc(sc.label || '')}"/></div></div>
      <p class="x-err" data-err hidden></p>
      <div class="x-actions"><button class="x-btn" data-close>Cancel</button><button class="x-btn x-btn--grad" data-ok>Run Studio setup</button></div></div>`, (bg, cl) => {
      const q = (k) => bg.querySelector(k); let chosen = [];
      extStatus().then((st) => { q('[data-ext]').innerHTML = extWarnHtml(st); });
      const draw = () => { q('[data-n]').textContent = chosen.length ? `${chosen.length} video${chosen.length > 1 ? 's' : ''}` : 'None chosen'; q('[data-sel]').innerHTML = chosen.slice(0, 30).map((v) => `<span class="x-chip">${esc(v.title.slice(0, 40))}</span>`).join('') + (chosen.length > 30 ? `<span class="x-tiny">+${chosen.length - 30} more</span>` : ''); };
      q('[data-ch]').onchange = () => { chosen = []; draw(); };
      q('[data-pick]').onclick = async () => { const v = await pickVideos(q('[data-ch]').value, { multi: true, title: 'Choose videos to fix' }); const ids = new Set(chosen.map((c) => c.id)); chosen.push(...v.filter((x) => !ids.has(x.id))); draw(); };
      q('[data-ok]').onclick = async (e) => {
        const er = q('[data-err]'); er.hidden = true;
        if (!chosen.length) { er.textContent = 'Choose at least one video.'; er.hidden = false; return; }
        const artists = q('[data-art]').value.split(',').map((t) => t.trim()).filter(Boolean);
        const st = [];
        if (q('[data-r]').checked) { if (!artists.length) { er.textContent = 'Artists are required for Rights management (or untick it).'; er.hidden = false; return; } st.push({ type: 'rights', config: { ...newRights(), artists, label: q('[data-lab]').value.trim(), genres: sc.genres || [] } }); }
        if (q('[data-m]').checked || q('[data-s]').checked) st.push({ type: 'monetize', config: { monetize: q('[data-m]').checked, suitability: q('[data-s]').checked } });
        if (!st.length) { er.textContent = 'Tick at least one action.'; er.hidden = false; return; }
        e.currentTarget.disabled = true;
        try { const r = await dp().call('studiofix:add', { channelId: q('[data-ch]').value, videos: chosen.map((v) => ({ id: v.id, title: v.title })), steps: st }); cl(); A.toast(`Studio setup queued for ${r.added} video${r.added === 1 ? '' : 's'} ✓`, 'ok'); renderFixes(); }
        catch (err) { er.textContent = err.message; er.hidden = false; e.currentTarget.disabled = false; }
      };
    });
  }
  function historyMount() {
    const scr = A.$('s-history'); if (!scr) return;
    const right = scr.querySelector('.x-head .x-right'); if (right) right.insertAdjacentHTML('afterbegin', '<button class="x-btn x-btn--grad" type="button" data-x7fix>⚙ Fix Ads off for existing videos</button>');
    const tbl = scr.querySelector('.x-card.x-scroll'); if (tbl) tbl.insertAdjacentHTML('afterend', '<div class="x-card" id="x7-fix" style="margin-top:14px" hidden></div>');
    scr.addEventListener('click', async (e) => {
      if (e.target.closest('[data-x7fix]')) return fixModal();
      const d = e.target.closest('[data-x7fixdel]'); if (d) { await dp().call('studiofix:remove', d.dataset.x7fixdel); renderFixes(); return; }
      if (e.target.closest('[data-x7fixclear]')) { await dp().call('studiofix:clearDone'); renderFixes(); }
    });
    dp().on('studiofix:update', () => { const cur = document.querySelector('.x-screen.is-on'); if (cur && cur.id === 's-history') renderFixes(); });
  }

  // ================= 1.8.0: Teach Studio once (record your own Save, replayed for every new video) =================
  function learnBox(host) {
    let box = host.querySelector('#x8-learn');
    if (!box) { box = document.createElement('div'); box.id = 'x8-learn'; box.style.cssText = 'margin-top:14px;padding:12px;border:1px solid rgba(139,92,246,.45);border-radius:12px'; host.appendChild(box); }
    const chans = (A.S.accounts && A.S.accounts.youtube) || [];
    box.innerHTML = `<h3 style="margin-bottom:4px">🎓 Teach Studio once (most reliable)</h3>
      <p class="x-tiny" style="margin-bottom:8px">Do Rights management + Monetization yourself <b>one time</b> on one video. The Helper records exactly what YouTube Studio sends when you click Save, and then does the same for every new upload in a few seconds, without clicking through Studio. Teach each channel once.</p>
      <div class="x7-grid"><div class="x-field"><label>Channel</label><select data-l="ch">${chans.map((c) => `<option value="${esc(c.id)}">${esc(c.title)}</option>`).join('')}</select></div>
      <div class="x-field"><label>Video to teach on <span class="x-tiny">(one uploaded through this app, Rights not yet saved)</span></label><select data-l="vid"></select><input type="text" data-l="vid2" placeholder="or paste video ID" style="margin-top:6px"/></div></div>
      <div class="x7-row" style="margin-top:8px;gap:8px;display:flex;flex-wrap:wrap"><button class="x-btn x-btn--grad" type="button" data-l="start">Start teaching</button><button class="x-btn" type="button" data-l="forget">Forget this channel's recipe</button></div>
      <p class="x-tiny" data-l="st" style="margin-top:8px"></p>`;
    const ch = box.querySelector('[data-l="ch"]'); const vid = box.querySelector('[data-l="vid"]'); const st = box.querySelector('[data-l="st"]');
    const fill = async () => {
      try { const v = await dp().call('studio:recentVideos', ch.value); vid.innerHTML = v.map((x) => `<option value="${esc(x.id)}">${esc(x.title)} (${esc(x.id)})</option>`).join('') || '<option value="">No uploads yet: paste a video ID</option>'; } catch (_) {}
      try { const all = await dp().call('studio:learnGet'); const L = all && all[ch.value]; st.innerHTML = L ? `✓ Recipe saved for this channel (${L.steps.length} Studio request${L.steps.length === 1 ? '' : 's'}, taught on ${esc(L.title || L.videoId)}). New uploads use it automatically.` : 'No recipe for this channel yet.'; } catch (e) { st.textContent = 'Helper extension 1.9.3 needed: ' + (e.message || e); }
    };
    ch.addEventListener('change', fill); fill();
    box.querySelector('[data-l="forget"]').onclick = async () => { try { await dp().call('studio:learnClear', ch.value); A.toast('Recipe removed', 'ok'); fill(); } catch (e) { A.showError(e); } };
    box.querySelector('[data-l="start"]').onclick = async () => {
      const videoId = (box.querySelector('[data-l="vid2"]').value.trim().match(/[\w-]{11}/) || [vid.value])[0];
      if (!videoId) return A.toast('Choose or paste a video ID', 'error');
      try { await dp().call('studio:learn', { channelId: ch.value, videoId }); } catch (e) { return A.showError(e); }
      A.modal(`<h3>🎓 Teaching Studio</h3><ol class="x-tiny" style="display:grid;gap:6px;margin:8px 0 10px 18px">
        <li>A YouTube Studio window has opened on that video.</li>
        <li>Open <b>Rights management</b>: fill Artists (press Enter after each name), Label etc., click <b>Save</b>. Wait for "Saved".</li>
        <li>Open <b>Monetization</b>: turn it <b>On</b>, do <b>Ad suitability</b> ("None of the above") and Submit, then <b>Save</b>.</li>
        <li>Change nothing else (not the title or description). Then come back and click <b>Finish</b>.</li></ol>
        <p class="x-tiny" data-m="cap"></p>
        <div class="x-actions"><button class="x-btn" data-close>Cancel</button><button class="x-btn x-btn--grad" data-m="fin">Finish</button></div>`, (m, close) => {
        const cap = m.querySelector('[data-m="cap"]');
        const tick = setInterval(async () => { if (!document.body.contains(m)) return clearInterval(tick); try { const s2 = await dp().call('studio:learnState'); cap.textContent = s2.active ? `Recorded so far: ${s2.captured.length ? s2.captured.join(', ') : 'nothing yet (click Save in Studio)'}` : 'Studio window closed.'; } catch (_) {} }, 2000);
        m.querySelector('[data-m="fin"]').onclick = async () => {
          clearInterval(tick);
          try { const r = await dp().call('studio:learnStop'); close(); if (r && r.saved) A.toast(`Recipe saved ✓ (${r.steps.length} Studio request${r.steps.length === 1 ? '' : 's'}). New uploads on this channel now use it.`, 'ok'); else A.showError({ message: (r && r.error) || 'Nothing recorded.' }); fill(); }
          catch (e) { A.showError(e); }
        };
      });
    };
  }

  // ================= SETTINGS: Studio setup defaults =================
  function renderSettingsExtra() {
    const host = A.$('set-card'); if (!host) return;
    let el = A.$('x7-set');
    if (!el) { el = document.createElement('div'); el.className = 'x-card'; el.id = 'x7-set'; el.style.marginTop = '14px'; host.insertAdjacentElement('afterend', el); }
    const sc = setupCfg();
    el.innerHTML = `<h3 style="margin-bottom:4px">Studio setup after upload</h3>
      <p class="x-tiny" style="margin-bottom:10px">Videos uploaded through the YouTube API start with "Ads off" and unsaved Rights management. With this on, the DualPost Studio Helper extension 1.9.3 opens YouTube Studio in your Chrome after processing and saves Rights management, turns Monetization On and submits Ad suitability ("None of the above"). You can switch it off per video.</p>
      <div data-ext></div>
      <label class="x-switch"><input type="checkbox" data-k="enabled" ${sc.enabled !== false ? 'checked' : ''}/><span class="x-track"></span>Run Studio setup for every new upload (default)</label>
      <label class="x-switch x7-sw-sm"><input type="checkbox" data-k="viaStudio" ${sc.viaStudio === true ? 'checked' : ''}/><span class="x-track"></span><b>Upload through YouTube Studio</b> (experimental, off by default): Rights management, Monetization and Ad suitability are filled in Studio's upload dialog while the file uploads, like doing it by hand. Needs Helper 1.7.0; keep this tab open.</label>
      <label class="x-switch x7-sw-sm"><input type="checkbox" data-k="rights" ${sc.rights ? 'checked' : ''}/><span class="x-track"></span>Rights management: fill Artists and Save (applies the upload policy)</label>
      <label class="x-switch x7-sw-sm"><input type="checkbox" data-k="monetize" ${sc.monetize ? 'checked' : ''}/><span class="x-track"></span>Monetization On</label>
      <label class="x-switch x7-sw-sm"><input type="checkbox" data-k="suitability" ${sc.suitability ? 'checked' : ''}/><span class="x-track"></span>Ad suitability: "None of the above"</label>
      <div class="x7-grid" style="margin-top:10px">
        <div class="x-field"><label>Default artists <span class="x-tiny">(comma separated; used when a video has no © Rights set)</span></label><input type="text" data-t="artists" value="${esc((sc.artists || []).join(', '))}" placeholder="e.g. Khesari Lal Yadav, Shilpi Raj"/></div>
        <div class="x-field"><label>Default record label</label><input type="text" data-t="label" value="${esc(sc.label || '')}"/></div>
        <div class="x-field"><label>Default genres <span class="x-tiny">(comma separated)</span></label><input type="text" data-t="genres" value="${esc((sc.genres || []).join(', '))}" placeholder="e.g. Bhojpuri"/></div>
      </div>`;
    extStatus().then((st) => { const d = el.querySelector('[data-ext]'); if (d) d.innerHTML = extWarnHtml(st); });
    learnBox(el);
    const save = async () => {
      const v = { ...setupCfg() };
      el.querySelectorAll('[data-k]').forEach((c) => { v[c.dataset.k] = c.checked; });
      el.querySelectorAll('[data-t]').forEach((t) => { v[t.dataset.t] = t.dataset.t === 'label' ? t.value.trim() : t.value.split(',').map((x) => x.trim()).filter(Boolean); });
      try { A.S.settings = await dp().call('settings:set', { studioSetup: v }); A.toast('Saved ✓', 'ok'); upDraw(); } catch (err) { A.showError(err); }
    };
    el.querySelectorAll('[data-k]').forEach((c) => c.addEventListener('change', save));
    el.querySelectorAll('[data-t]').forEach((t) => t.addEventListener('change', save));
  }

  // ================= COMMUNITY PAGE =================
  const cm = { sel: new Set(), images: [], videoId: '', videoTitle: '', poll: false, opts: ['', ''], busy: false, log: [], prog: '' };
  function renderCommunity() {
    const root = A.$('s-community'); if (!root || !A) return;
    const yt = A.S.accounts.youtube;
    if (!cm.sel.size && yt[0]) cm.sel.add(yt[0].id);
    root.querySelector('#cm-chans').innerHTML = yt.length ? yt.map((c) => `<label class="x-bk-pill x-bk-pill--yt${cm.sel.has(c.id) ? ' is-on' : ''}" title="${esc(c.title)}"><input type="checkbox" data-cmch="${esc(c.id)}" ${cm.sel.has(c.id) ? 'checked' : ''}/>${c.avatar ? `<img src="${esc(c.avatar)}" alt="" referrerpolicy="no-referrer"/>` : '<span class="x-bk-dot">YT</span>'}<span class="t">${esc(c.title)}</span></label>`).join('') : '<span class="x-tiny">No YouTube channel connected. <button class="x-btn x-btn--sm" data-go="accounts">Accounts</button></span>';
    root.querySelector('#cm-imgs').innerHTML = cm.images.map((d, i) => `<span class="x7-img"><img src="${d}" alt=""/><button type="button" class="x-btn x-btn--sm" data-cmimgdel="${i}">✕</button></span>`).join('') + (cm.images.length < 5 && !cm.poll ? '<button type="button" class="x-btn x-btn--sm" id="cm-addimg">🖼 Add image</button>' : '');
    root.querySelector('#cm-video').innerHTML = cm.videoId ? `<span class="x-chip x-chip--x" id="cm-vdel">🎬 ${esc(cm.videoTitle || cm.videoId)} ✕</span>` : '<button type="button" class="x-btn x-btn--sm" id="cm-vpick">🎬 Link a video</button>';
    root.querySelector('#cm-poll').checked = cm.poll;
    root.querySelector('#cm-pollbox').hidden = !cm.poll;
    root.querySelector('#cm-opts').innerHTML = cm.opts.map((o, i) => `<div class="x7-row"><input type="text" maxlength="65" data-cmopt="${i}" value="${esc(o)}" placeholder="Option ${i + 1}" style="flex:1"/>${cm.opts.length > 2 ? `<button type="button" class="x-btn x-btn--sm" data-cmoptdel="${i}">✕</button>` : ''}</div>`).join('') + (cm.opts.length < 5 ? '<button type="button" class="x-btn x-btn--sm" id="cm-optadd">+ Add option</button>' : '');
    const whenV = (A.$('cm-when') || {}).value;
    const go = root.querySelector('#cm-go'); go.disabled = cm.busy; go.innerHTML = cm.busy ? `<span class="x-spin"></span> ${esc(cm.prog || 'Posting…')}` : `${whenV ? 'Schedule post' : 'Post now'}${cm.sel.size > 1 ? ` on ${cm.sel.size} channels` : ''}`;
    let sb = root.querySelector('#cm-sched'); if (!sb) { sb = document.createElement('div'); sb.id = 'cm-sched'; sb.style.marginTop = '12px'; go.parentElement.insertAdjacentElement('afterend', sb); }
    sb.innerHTML = (cm.sched || []).length ? `<p class="x-tiny" style="margin-bottom:6px">Scheduled posts (posted from this tab at the time):</p>` + cm.sched.map((x) => `<div class="x-row"><span class="x-chip"><i></i>${esc(A.fmtDate(x.when))}</span><div style="min-width:0;flex:1"><p class="x-tiny">${esc((x.o.text || (x.o.videoId ? 'Video link' : '')).slice(0, 120))}${x.o.images.length ? ` · ${x.o.images.length} image(s)` : ''}</p></div><button class="x-btn x-btn--sm x-btn--danger" data-cmunsched="${esc(x.id)}">Cancel</button></div>`).join('') : '';
    { const ls0 = root.querySelector('#cm-log'); let st = root.querySelector('#cm-status'); if (!st && ls0) { st = document.createElement('div'); st.id = 'cm-status'; st.style.cssText = 'margin:8px 0;padding:8px 10px;border-radius:8px;font-size:13px;background:rgba(124,58,237,.12)'; ls0.parentNode.insertBefore(st, ls0); } if (st) { const t = cm.busy ? '⏳ ' + (cm.prog || 'Posting…') : (cm.last || ''); st.textContent = t; st.hidden = !t; } }
    root.querySelector('#cm-log').innerHTML = cm.log.length ? cm.log.map((r) => `<div class="x-row"><span class="x-chip ${r.ok ? 'x-chip--ok' : 'x-chip--bad'}"><i></i>${r.ok ? 'Posted' : 'Failed'}</span><div class="x-qrow-meta" style="min-width:0;flex:1"><p class="x-rowtitle">${esc(r.channelTitle)} <span class="x-tiny">${esc(A.fmtDate(r.at))}</span></p><p class="x-tiny">${esc(r.text.slice(0, 140))}${r.images ? ` · ${r.images} image${r.images > 1 ? 's' : ''}` : ''}${r.poll ? ` · poll (${r.poll})` : ''}</p>${r.error ? `<p class="x-err">${esc(r.error)}</p>` : ''}</div><button class="x-btn x-btn--sm" data-open="${esc(r.url)}">Open</button></div>`).join('') : '<div class="x-empty">No posts yet.</div>';
    extStatus().then((st) => { const el = A.$('cm-ext'); if (el) el.innerHTML = st.studio ? `<p class="x-tiny">✓ Helper extension ${esc(st.version)} connected. Posts are made in your Chrome with your YouTube login.</p>` : extWarnHtml(st); });
  }
  function communityMount() {
    const root = A.$('s-community'); if (!root) return;
    root.addEventListener('change', (e) => {
      const c = e.target.closest('[data-cmch]'); if (c) { c.checked ? cm.sel.add(c.dataset.cmch) : cm.sel.delete(c.dataset.cmch); renderCommunity(); return; }
      if (e.target.id === 'cm-poll') { cm.poll = e.target.checked; if (cm.poll && cm.images.length) { cm.images = []; A.toast('A post can have images or a poll, not both. Images removed.', 'error'); } renderCommunity(); }
    });
    root.addEventListener('input', (e) => { const o = e.target.closest('[data-cmopt]'); if (o) cm.opts[Number(o.dataset.cmopt)] = o.value; });
    root.addEventListener('click', async (e) => {
      if (e.target.closest('#cm-addimg')) {
        const inp = document.createElement('input'); inp.type = 'file'; inp.accept = 'image/jpeg,image/png,image/gif,image/webp'; inp.multiple = true; inp.style.display = 'none'; document.body.appendChild(inp);
        inp.onchange = async () => {
          for (const f of [...inp.files].slice(0, 5 - cm.images.length)) {
            if (f.size > 16 * 1024 * 1024) { A.toast(`${f.name}: image is larger than 16 MB.`, 'error'); continue; }
            cm.images.push(await new Promise((r) => { const fr = new FileReader(); fr.onload = () => r(fr.result); fr.readAsDataURL(f); }));
          }
          inp.remove(); renderCommunity();
        };
        inp.click(); return;
      }
      const di = e.target.closest('[data-cmimgdel]'); if (di) { cm.images.splice(Number(di.dataset.cmimgdel), 1); renderCommunity(); return; }
      if (e.target.closest('#cm-vpick')) { const v = (await pickVideos([...cm.sel][0] || '', { multi: false, title: 'Link a video' }))[0]; if (v) { cm.videoId = v.id; cm.videoTitle = v.title; renderCommunity(); } return; }
      if (e.target.closest('#cm-vdel')) { cm.videoId = ''; cm.videoTitle = ''; renderCommunity(); return; }
      if (e.target.closest('#cm-optadd')) { cm.opts.push(''); renderCommunity(); return; }
      const od = e.target.closest('[data-cmoptdel]'); if (od) { cm.opts.splice(Number(od.dataset.cmoptdel), 1); renderCommunity(); return; }
      const us = e.target.closest('[data-cmunsched]'); if (us) { cm.sched = await dp().call('community:unschedule', us.dataset.cmunsched); renderCommunity(); return; }
      if (e.target.closest('#cm-clear')) { cm.log = await dp().call('community:clearLog'); renderCommunity(); return; }
      if (e.target.closest('#cm-go')) {
        const er = A.$('cm-error'); er.hidden = true;
        cm.busy = true; renderCommunity();
        try {
          const payload = { channelIds: [...cm.sel], text: A.$('cm-text').value, images: cm.images, videoId: cm.videoId, poll: cm.poll ? cm.opts : [] };
          const whenEl = A.$('cm-when');
          if (whenEl && whenEl.value) {
            cm.sched = await dp().call('community:schedule', { ...payload, when: new Date(whenEl.value).toISOString() });
            A.toast('Community post scheduled ✓ (keep DualPost open in this Chrome)', 'ok');
            A.$('cm-text').value = ''; cm.images = []; cm.videoId = ''; cm.videoTitle = ''; cm.opts = ['', '']; cm.poll = false; whenEl.value = '';
            return;
          }
          const r = await dp().call('community:post', payload);
          cm.log = r.log; const ok = r.results.filter((x) => x.ok).length; cm.last = r.results.map((x) => (x.ok ? '✓ Posted: ' : '✗ Failed: ') + x.channelTitle + (x.ok ? '' : ' – ' + x.error)).join(' | ');
          if (ok) { A.toast(`Posted on ${ok} channel${ok > 1 ? 's' : ''} ✓`, 'ok'); if (ok === r.results.length) { A.$('cm-text').value = ''; cm.images = []; cm.videoId = ''; cm.opts = ['', '']; cm.poll = false; } }
          if (ok < r.results.length) A.toast(`${r.results.length - ok} post${r.results.length - ok > 1 ? 's' : ''} failed. See the list below.`, 'error');
        } catch (err) { er.textContent = err.message; er.hidden = false; }
        finally { cm.busy = false; cm.prog = ''; renderCommunity(); }
      }
    });
    root.addEventListener('input', (e) => { if (e.target.id === 'cm-when') { const go = root.querySelector('#cm-go'); if (go && !cm.busy) go.textContent = (e.target.value ? 'Schedule post' : 'Post now') + (cm.sel.size > 1 ? ` on ${cm.sel.size} channels` : ''); } });
    dp().on('community:sched', (l) => { cm.sched = l || []; renderCommunity(); });
    dp().on('community:done', (l) => { cm.log = l || cm.log; renderCommunity(); });
    dp().call('community:scheduled').then((l) => { cm.sched = l || []; }).catch(() => {});
    dp().on('community:progress', (p) => { if (p && p.text) { cm.prog = p.text; renderCommunity(); } });
    dp().call('community:log').then((l) => { cm.log = l || []; }).catch(() => {});
  }

  window.DP170 = {
    attach(api) { A = api; try { bkcMount(); } catch (e) { console.warn('DP170 bulk common', e); } try { historyMount(); } catch (e) { console.warn('DP170 history', e); } try { upMount(); } catch (e) { console.warn('DP170 upload', e); } try { communityMount(); } catch (e) { console.warn('DP170 community', e); } A.$('s-bulk').addEventListener('click', bkClick); },
    upDraw: () => upDraw(), upReset: () => upReset(), upFinalize, tagCount: () => tagCount(),
    bkRowExtras, bkFinalize, bkCommonTags,
    editHtml: () => '<div data-x7edit></div>', editMount, editFinalize,
    studioChips, studioMini, renderCommunity: () => renderCommunity(), renderFixes: () => renderFixes(), renderSettingsExtra: () => renderSettingsExtra(),
    onAccounts: () => { upDraw(); renderCommunity(); },
    _test: { insertLines, removeLine, tagChars, watchLine, artistLine },
  };
})();
