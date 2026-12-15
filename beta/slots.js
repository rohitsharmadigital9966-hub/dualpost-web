// 2.0.20-beta: one Gmail login for all channels (runner 0.5.0 shared profile + channel switcher); per-slot login = force window.
// 2.0.19-beta: PC app mode (served by DualPost Studio PC on localhost: same-origin runner, token from <meta>).
// 2.0.18-beta: Chrome Local Network Access fix (targetAddressSpace + permission check + 'Runner se jodo' click), one-click Setup download, Ready count, 'Sab channels login karo'.
// 2.0.17-beta: auto pairing (#dpslot=), auto slot on Connect, 'sab ke slot' queue, auto check when the login window closes.
// 2.0.14-beta: Channel Slots (beta only). One Chrome profile per channel, driven by the local DualPost Slot Runner.
// Studio steps of a channel with a READY slot go to the runner; every other channel keeps the old Helper path.
(function () {
  'use strict';
  const PFX = /\/beta\//.test(location.pathname) ? 'dpwb.' : 'dpw.';
  const K = { url: PFX + 'slots.url', token: PFX + 'slots.token', on: PFX + 'slots.on' };
  const PC_TOKEN = (document.querySelector('meta[name="dp-slot-token"]') || {}).content || '';
  const PC = !!PC_TOKEN;
  const cfg = () => PC ? { url: location.origin, token: PC_TOKEN, on: localStorage.getItem(K.on) !== '0' } : ({ url: localStorage.getItem(K.url) || 'http://127.0.0.1:47321', token: localStorage.getItem(K.token) || '', on: localStorage.getItem(K.on) !== '0' });
  let slots = {}; let paused = false; let runnerUp = false; let lastErr = '';
  const QK = PFX + 'slots.queue';
  const qGet = () => { try { return JSON.parse(localStorage.getItem(QK) || 'null'); } catch (_) { return null; } };
  const qSet = (q) => { if (q) localStorage.setItem(QK, JSON.stringify(q)); else localStorage.removeItem(QK); };
  // auto pairing: Slot Runner opens this page with #dpslot=<token>
  try { const m = location.hash.match(/dpslot=([a-f0-9]{16,64})/i); if (m) { localStorage.setItem(K.token, m[1]); localStorage.setItem(K.on, '1'); history.replaceState(null, '', location.pathname + location.search); window.__dpSlotPaired = true; } } catch (_) {}

  async function api(path, method, body, ms) {
    const c = cfg(); const ac = new AbortController(); const t = setTimeout(() => ac.abort(), ms || 15000);
    try {
      const loop = c.url !== location.origin && /^https?:\/\/(127\.0\.0\.1|localhost)(:|\/|$)/.test(c.url);
      const r = await fetch(c.url + path, { ...(loop ? { targetAddressSpace: 'loopback' } : {}), method: method || 'GET', headers: { 'Content-Type': 'application/json', 'X-DP-Token': c.token }, body: body ? JSON.stringify(body) : undefined, signal: ac.signal });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || ('Runner error ' + r.status));
      return j;
    } finally { clearTimeout(t); }
  }
  async function refresh() {
    try { const h = await api('/health', 'GET', null, 3000); runnerUp = !!h.ok; if (!h.paired) { lastErr = 'Token match nahi hua'; slots = {}; return; } const j = await api('/slots'); paused = !!j.paused; slots = {}; for (const s of j.slots || []) slots[s.channelId] = s; lastErr = ''; }
    catch (e) {
      runnerUp = false; slots = {};
      if (!/abort|fetch|network/i.test(String(e.message))) { lastErr = e.message; return; }
      const p = await lnaState();
      lastErr = p === 'denied' ? 'Chrome ne runner se baat block ki hai. Address bar mein URL ke left icon > Site settings > "Local network access" (ya "Loopback network") > Allow, phir page reload karo.'
        : p === 'prompt' ? 'Neeche "Runner se jodo" dabao. Chrome permission maange to Allow karo.'
        : 'DualPost Slot Runner band hai. Desktop par "DualPost Slot Runner" icon chalao. App nahi hai to neeche se Setup download karo.';
      lnaPrompt = p === 'prompt';
    }
  }
  let lnaPrompt = false;
  async function lnaState() {
    for (const name of ['loopback-network', 'local-network-access', 'local-network']) {
      try { const r = await navigator.permissions.query({ name }); return r.state; } catch (_) {}
    }
    return '';
  }

  // used by dp-web.js studioRunStep
  // 2.0.23-beta: before Copyright / Community / Channel Art / Rights: refresh slot list, auto Health check a slot that is not Ready.
  // Returns { ok } = run in the slot; { ok:false, block } = slots are ON but this channel can't run -> do NOT fall back to the Helper (it opens the wrong Gmail/channel)
  async function ensure(id) {
    if (!cfg().on) return { ok: false };
    await refresh();
    if (!runnerUp) return PC ? { ok: false, block: 'DualPost PC app band hai. Desktop icon se dobara chalao.' } : { ok: false };
    if (paused) return { ok: false, block: 'Aapne Chrome window band ki thi, isliye kaam ruka hai. Channel Slots mein "▶ Kaam chalu karo" dabao.' };
    const s = slots[id];
    if (!s) return { ok: false, block: 'Is channel ka slot nahi bana. Channel Slots kholo aur "Slot banao" / login karo.' };
    if (s.status === 'ready') return { ok: true };
    try { await api('/slots/' + id + '/check', 'POST', {}, 180000); } catch (_) {}
    await refresh();
    return slots[id] && slots[id].status === 'ready' ? { ok: true } : { ok: false, block: (s.title || 'Channel') + ': slot Ready nahi hai (' + ((slots[id] && slots[id].status) || 'error') + '). Channel Slots mein Health check / login karo.' };
  }
  const ready = (channelId) => cfg().on && runnerUp && slots[channelId] && slots[channelId].status === 'ready';
  // 2.0.22: Copyright claims refresh ops (nav/href/cfg/call/dom/next) inside the channel's slot, after the runner switched + verified it
  async function ext(id, cmd, ms) {
    if (paused && cmd.op !== 'bye') { await refresh(); if (paused) throw Object.assign(new Error('Aapne Chrome window band ki, isliye kaam rok diya. Channel Slots mein "▶ Kaam chalu karo" dabao.'), { code: 'SLOT_PAUSED' }); }
    const j = await api('/slots/' + id + '/ext', 'POST', cmd, Math.max(ms || 40000, cmd.op === 'use' ? 180000 : 0));
    if (!j.ok) throw Object.assign(new Error(j.error || 'Slot error'), { code: 'SLOT', userMessage: j.error });
    return j.value;
  }
  async function runStep(msg) {
    let j;
    try { j = await api('/slots/' + msg.channelId + '/run', 'POST', { steps: [{ key: msg.op + ':' + msg.videoId, op: msg.op, videoId: msg.videoId, config: msg.config }] }, 300000); }
    catch (e) { return { ok: false, error: 'Slot Runner: ' + e.message, retry: true }; }
    const r = (j.results || [])[0] || { status: 'failed', error: 'Runner ne result nahi diya' };
    refresh();
    if (r.status === 'done') return { ...r, ok: true };
    if (r.status === 'paused') { paused = true; return { stopped: true, error: r.error }; }
    if (r.status === 'needs_login') { if (slots[msg.channelId]) slots[msg.channelId].status = 'needs_login'; return { needs: 'login', error: r.error }; }
    return { ok: false, error: r.error, step: r.step, retry: r.retry, processing: r.processing };
  }

  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const LABEL = { new: 'Naya', login_pending: 'Login chal raha', checking: 'Check ho raha', ready: 'Ready', needs_login: 'Login needed', error: 'Error' };
  const COLOR = { checking: '#2563eb', ready: '#16a34a', needs_login: '#dc2626', error: '#dc2626', login_pending: '#d97706', new: '#6b7280' };

  async function render(box) {
    await refresh();
    const c = cfg();
    let acc = []; try { acc = ((await window.dp.call('accounts:list')).youtube) || []; } catch (_) {}
    const byMail = {}; for (const a of acc) (byMail[a.email || 'Email nahi pata'] = byMail[a.email || 'Email nahi pata'] || []).push(a);
    const readyIds = Object.values(slots).filter((s) => s.status === 'ready').map((s) => s.channelId);
    let h = `<div style="display:flex;justify-content:space-between;align-items:center"><b style="font-size:16px">🧩 Channel Slots (beta)</b><button data-x="close">✕</button></div>
      <p style="margin:6px 0;font-size:13px;opacity:.8">Ek Gmail login, saare channels. Har kaam aur "Studio kholo" se pehle tool sahi channel khud chunta hai aur channel ID se check karta hai. Password tool kabhi save nahi karta.</p>
      <div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center;margin:8px 0">
        <input data-f="token" type="${PC ? 'hidden' : 'password'}" placeholder="Runner token" value="${esc(c.token)}" style="flex:1;min-width:160px">
        <button data-x="save">Save</button>
        <label style="font-size:13px"><input type="checkbox" data-f="on" ${c.on ? 'checked' : ''}> Slots ON</label>
      </div>
      <div style="font-size:13px;margin-bottom:8px">Runner: ${runnerUp && !lastErr ? '<b style="color:#16a34a">Chal raha hai</b>' : `<b style="color:#dc2626">${esc(lastErr || 'Band')}</b>`}</div>
      ${runnerUp && !lastErr ? '' : PC ? '<div style="font-size:13px">DualPost PC app band ho gaya. Desktop par "DualPost Studio" icon dobara chalao.</div>' : `<div style="display:flex;gap:6px;flex-wrap:wrap;margin:6px 0"><button data-x="connect">🔌 Runner se jodo</button><a href="dualpost-slot-runner-setup-0.3.0-beta.zip" download style="padding:6px 10px;border-radius:8px;background:#7c3aed;color:#fff;text-decoration:none;font-size:13px">⬇ PC app Setup download (Windows)</a></div><div style="font-size:12px;opacity:.75">Setup: ZIP kholo → DualPost-Setup.exe double-click. Windows "protected your PC" dikhaye to "More info" → "Run anyway".</div>`}
      ${paused ? '<div style="background:#fef3c7;color:#92400e;border-radius:8px;padding:8px 10px;margin:6px 0;font-size:13px">⏸ Aapne Chrome window band ki, isliye saara kaam rok diya hai. Koi window apne aap nahi khulegi. <button data-x="resume">▶ Kaam chalu karo</button></div>' : ''}
      ${acc.length ? `<div style="font-size:14px;margin:6px 0"><b>Ready: ${acc.filter((a) => slots[a.id] && slots[a.id].status === 'ready').length} / ${acc.length} channels</b></div>` : ''}
      <div style="font-size:13px;margin:6px 0;padding:8px;border-radius:8px;background:rgba(124,58,237,.12)">Sirf <b>ek baar</b>: Chrome window khulegi → us Gmail se login karo jis par saare channels hain → <b>window band kar do</b>. Tool har channel khud dhoondh kar switch karega aur sab Ready ho jayenge. Doosri Gmail ke channels bhi hain to usi window mein "Add account" se wo Gmail bhi jod do.</div>
      ${(() => { const q = qGet(); const left = acc.filter((a) => !slots[a.id] || slots[a.id].status !== 'ready').length; return q ? `<div style="margin:6px 0"><b>Sab ke slot: ${esc(q.cur ? (acc.find((a) => a.id === q.cur) || {}).title || q.cur : '')} chal raha hai</b> (${left} baaki) <button data-x="qstop">Ruko</button></div>` : (runnerUp && !lastErr && left ? `<div style="margin:6px 0"><button data-x="qstart">🔑 Gmail login karo, ek baar (${left} channel baaki)</button></div>` : ''); })()}`;
    for (const [mail, list] of Object.entries(byMail)) {
      h += `<div style="margin-top:10px;font-weight:600">${esc(mail)}</div>`;
      for (const a of list) {
        const s = slots[a.id];
        const st = s ? (s.autoCheck && s.autoCheck.running ? 'checking' : s.status) : '';
        const ac = s && s.autoCheck && !s.autoCheck.running && !s.autoCheck.ok && s.status !== 'ready' ? s.autoCheck.reason : '';
        const chk = s && s.lastCheck ? (s.lastCheck.ok ? 'OK' : (s.lastCheck.reason || '')) : '';
        h += `<div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap;padding:6px 0;border-bottom:1px solid rgba(127,127,127,.2)">
          <span style="flex:1;min-width:140px">${esc(a.title || a.id)}${s ? ` <span style="color:${COLOR[st]};font-size:12px">● ${LABEL[st] || st}</span>` : ''}${s && s.sizeMB != null ? `<span style="font-size:11px;opacity:.7"> · ${s.sizeMB} MB${s.lastRamMB ? ' · RAM ' + s.lastRamMB + ' MB' : ''}${chk ? ' · ' + esc(chk) : ''}</span>` : ''}${ac ? `<br><span style="font-size:12px;color:#dc2626">Auto check: ${esc(ac)}. "Login window kholo" dabao.</span>` : ''}</span>
          ${!s ? `<button data-x="create" data-id="${a.id}" data-t="${esc(a.title)}" data-m="${esc(a.email)}">Slot banao</button>` + (readyIds.length ? `<button data-x="clone" data-id="${a.id}" data-t="${esc(a.title)}" data-m="${esc(a.email)}" title="Ready slot ka Google login copy karo, phir sirf channel chuno">Login copy karke banao</button>` : '') : ''}
          ${s && st !== 'ready' ? `<button data-x="done" data-id="${a.id}">Ho gaya</button><button data-x="login" data-id="${a.id}">🔑 Login window kholo</button>` : ''}
          ${s && st === 'ready' ? `<button data-x="studio" data-id="${a.id}">Studio kholo</button>` : ''}
          ${s ? `<button data-x="check" data-id="${a.id}">Health check</button><button data-x="del" data-id="${a.id}" title="Slot aur uska Chrome profile hatao">🗑</button>` : ''}
        </div>`;
      }
    }
    if (!acc.length) h += '<p>Pehle Accounts mein channel connect karo.</p>';
    h += `<div data-f="msg" style="margin-top:10px;font-size:13px;white-space:pre-wrap"></div>`;
    box.innerHTML = h;
  }

  async function onClick(e, box, wrap) {
    const b = e.target.closest('button[data-x]'); if (!b) return;
    const x = b.dataset.x, id = b.dataset.id; const msg = (t) => { lastNote = t; const m = box.querySelector('[data-f=msg]'); if (m) m.textContent = t; };
    if (x === 'close') { wrap.remove(); return; }
    if (x === 'qstart') { qSet({ cur: '' }); await qTick(); return render(box); }
    if (x === 'qstop') { qSet(null); return render(box); }
    if (x === 'resume') { await api('/resume', 'POST'); await render(box); msg('▶ Kaam fir se chalu. Rukey hue kaam ke liye "Run all pending" / Retry dabao.'); return; }
    if (x === 'connect') { b.disabled = true; await refresh(); return render(box); }
    if (x === 'save') { localStorage.setItem(K.token, box.querySelector('[data-f=token]').value.trim()); localStorage.setItem(K.on, box.querySelector('[data-f=on]').checked ? '1' : '0'); return render(box); }
    b.disabled = true;
    try {
      if (x === 'create' || x === 'clone') {
        const body = { channelId: id, title: b.dataset.t, email: b.dataset.m };
        if (x === 'clone') body.cloneFrom = Object.values(slots).find((s) => s.status === 'ready').channelId;
        await api('/slots', 'POST', body, 30000);
        await render(box); msg('Chrome window khuli hai. Usme ' + (x === 'clone' ? '' : 'Google login karo, phir ') + 'Studio mein "' + b.dataset.t + '" channel kholo, phir window band kar do. Check apne aap hoga.'); return;
      }
      if (x === 'login') { await api('/slots/' + id + '/login', 'POST', { force: true }); msg('Chrome window khuli hai. Gmail login karo (pehle se ho to kuch mat karo), phir window band kar do. Channel tool khud chunega.'); return; }
      if (x === 'studio') { await api('/slots/' + id + '/studio', 'POST'); msg('Studio is channel ke slot mein khul gaya.'); return; }
      if (x === 'del') { if (!confirm('Is channel ka slot aur Chrome profile hata dein?')) return; await api('/slots/' + id, 'DELETE'); return render(box); }
      if (x === 'done' || x === 'check') {
        msg('Check ho raha hai, Studio khul raha hai...');
        const r = await api('/slots/' + id + '/' + x, 'POST', null, 120000);
        await render(box);
        msg((r.ok ? '✅ Sahi channel khula, slot Ready.' : '❌ ' + (r.reason || 'Verify fail')) + `\nLogin: ${r.loginOk ? 'chal raha hai' : 'nahi'}\nKhula channel: ${r.openChannelId || '-'}\nProfile size: ${r.sizeMB} MB · RAM: ${r.ramMB == null ? '?' : r.ramMB + ' MB'}`);
        return;
      }
    } catch (err) { msg('❌ ' + err.message); }
    finally { b.disabled = false; }
  }

  // one slot at a time: create, wait until the user closes the login window and the auto check marks it ready, then the next
  let qBusy = false;
  async function qTick() {
    const q = qGet(); if (!q || qBusy || !cfg().token) return; qBusy = true;
    try {
      await refresh(); if (!runnerUp) return;
      if (q.cur) {
        const s = slots[q.cur];
        if (s && s.status !== 'ready' && (s.loginOpen || (s.autoCheck && s.autoCheck.running) || s.busy)) return; // still logging in / checking
        if (!s || s.status !== 'ready') { qSet(null); note(`"${q.title || q.cur}" ka slot Ready nahi hua (${(s && s.autoCheck && s.autoCheck.reason) || 'login nahi hua'}). Sab ke slot ruk gaye.`); return; }
      }
      let acc = []; try { acc = ((await window.dp.call('accounts:list')).youtube) || []; } catch (_) {}
      const next = acc.find((a) => !slots[a.id] || (slots[a.id].status !== 'ready' && a.id !== q.cur));
      if (!next) { qSet(null); note('✅ Sab channels ke slot Ready.'); return; }
      await api('/slots', 'POST', { channelId: next.id, title: next.title, email: next.email }, 30000);
      qSet({ cur: next.id, title: next.title }); note(`"${next.title}" ki Chrome window khuli: ${next.email || 'uske Gmail'} se login karo, Studio mein channel kholo, window band karo.`);
    } catch (e) { note('❌ ' + e.message); }
    finally { qBusy = false; const box = document.querySelector('#dp-slots > div'); if (box && !box.contains(document.activeElement)) render(box).catch(() => {}); }
  }
  function note(t) { const m = document.querySelector('#dp-slots [data-f=msg]'); if (m) m.textContent = t; else try { if (window.toast) window.toast(t); } catch (_) {} lastNote = t; }
  let lastNote = '';
  // called by dp-web.js right after Connect YouTube: make this channel's slot straight away (Slots ON + runner paired)
  async function autoCreate(a) {
    try {
      if (!a || !a.id || !cfg().on || !cfg().token) return;
      await refresh(); if (!runnerUp || lastErr || slots[a.id]) return;
      await api('/slots', 'POST', { channelId: a.id, title: a.title, email: a.email }, 30000);
      openPanel(); setTimeout(() => note(`"${a.title}" ka slot ban gaya. Khuli Chrome window mein ${a.email || 'usi Gmail'} se login karo, Studio mein channel kholo, phir window band kar do.`), 800);
    } catch (_) {}
  }

  function openPanel() {
    document.getElementById('dp-slots')?.remove();
    const wrap = document.createElement('div'); wrap.id = 'dp-slots';
    wrap.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,.45);z-index:99999;display:flex;align-items:flex-start;justify-content:center;padding:40px 12px;overflow:auto';
    const box = document.createElement('div');
    box.style.cssText = 'background:var(--bg,#fff);color:var(--fg,#111);max-width:720px;width:100%;border-radius:12px;padding:16px;box-shadow:0 10px 40px rgba(0,0,0,.3)';
    wrap.appendChild(box); document.body.appendChild(wrap);
    wrap.addEventListener('click', (e) => { if (e.target === wrap) wrap.remove(); else onClick(e, box, wrap); });
    box.innerHTML = 'Loading...'; render(box).then(() => { if (lastNote) note(lastNote); });
  }

  document.addEventListener('DOMContentLoaded', () => {
    const btn = document.createElement('button');
    btn.textContent = '🧩 Channel Slots'; btn.id = 'dp-slots-btn';
    btn.style.cssText = 'position:fixed;left:12px;bottom:12px;z-index:9999;padding:8px 12px;border-radius:999px;border:0;background:#7c3aed;color:#fff;cursor:pointer;box-shadow:0 2px 10px rgba(0,0,0,.25)';
    btn.addEventListener('click', openPanel); document.body.appendChild(btn);
    refresh().then(() => { if (window.__dpSlotPaired) { openPanel(); setTimeout(() => note(runnerUp && !lastErr ? '✅ Runner jud gaya. Ab channel ke aage "Slot banao" ya "Sab channels ke slot banao" dabao.' : 'Token save ho gaya, par runner se baat nahi hui: ' + lastErr), 900); } });
  });
  document.addEventListener('click', (e) => { if (e.target.closest && e.target.closest('[data-slotpanel]')) openPanel(); });
  setInterval(() => { if (cfg().token && !qGet()) refresh(); }, 60000);
  setInterval(() => { if (qGet()) qTick(); else { const box = document.querySelector('#dp-slots > div'); if (box && !box.contains(document.activeElement) && Object.values(slots).some((s) => s.loginOpen || (s.autoCheck && s.autoCheck.running))) render(box).then(() => { if (lastNote) note(lastNote); }).catch(() => {}); } }, 5000);
  window.DPSlots = { ensure, isPaused: () => paused, ready, runStep, ext, refresh, open: openPanel, autoCreate };
})();
