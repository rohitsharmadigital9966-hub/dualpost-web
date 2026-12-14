// COPY of extension/studio.js studioUi (Helper 1.9.0). Do not edit here; re-extract.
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
module.exports = { studioUi };
