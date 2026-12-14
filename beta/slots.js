// 2.0.14-beta: Channel Slots (beta only). One Chrome profile per channel, driven by the local DualPost Slot Runner.
// Studio steps of a channel with a READY slot go to the runner; every other channel keeps the old Helper path.
(function () {
  'use strict';
  const PFX = /\/beta\//.test(location.pathname) ? 'dpwb.' : 'dpw.';
  const K = { url: PFX + 'slots.url', token: PFX + 'slots.token', on: PFX + 'slots.on' };
  const cfg = () => ({ url: localStorage.getItem(K.url) || 'http://127.0.0.1:47321', token: localStorage.getItem(K.token) || '', on: localStorage.getItem(K.on) !== '0' });
  let slots = {}; let runnerUp = false; let lastErr = '';

  async function api(path, method, body, ms) {
    const c = cfg(); const ac = new AbortController(); const t = setTimeout(() => ac.abort(), ms || 15000);
    try {
      const r = await fetch(c.url + path, { method: method || 'GET', headers: { 'Content-Type': 'application/json', 'X-DP-Token': c.token }, body: body ? JSON.stringify(body) : undefined, signal: ac.signal });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || ('Runner error ' + r.status));
      return j;
    } finally { clearTimeout(t); }
  }
  async function refresh() {
    try { const h = await api('/health', 'GET', null, 3000); runnerUp = !!h.ok; if (!h.paired) { lastErr = 'Token match nahi hua'; slots = {}; return; } const j = await api('/slots'); slots = {}; for (const s of j.slots || []) slots[s.channelId] = s; lastErr = ''; }
    catch (e) { runnerUp = false; slots = {}; lastErr = /abort|fetch/i.test(String(e.message)) ? 'Runner nahi chal raha (PC par "node runner.js" chalao)' : e.message; }
  }

  // used by dp-web.js studioRunStep
  const ready = (channelId) => cfg().on && runnerUp && slots[channelId] && slots[channelId].status === 'ready';
  async function runStep(msg) {
    let j;
    try { j = await api('/slots/' + msg.channelId + '/run', 'POST', { steps: [{ key: msg.op + ':' + msg.videoId, op: msg.op, videoId: msg.videoId, config: msg.config }] }, 300000); }
    catch (e) { return { ok: false, error: 'Slot Runner: ' + e.message, retry: true }; }
    const r = (j.results || [])[0] || { status: 'failed', error: 'Runner ne result nahi diya' };
    refresh();
    if (r.status === 'done') return { ...r, ok: true };
    if (r.status === 'paused') return { stopped: true, error: r.error };
    if (r.status === 'needs_login') { if (slots[msg.channelId]) slots[msg.channelId].status = 'needs_login'; return { needs: 'login', error: r.error }; }
    return { ok: false, error: r.error, step: r.step, retry: r.retry, processing: r.processing };
  }

  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const LABEL = { new: 'Naya', login_pending: 'Login baaki', ready: 'Ready', needs_login: 'Login needed', error: 'Error' };
  const COLOR = { ready: '#16a34a', needs_login: '#dc2626', error: '#dc2626', login_pending: '#d97706', new: '#6b7280' };

  async function render(box) {
    await refresh();
    const c = cfg();
    let acc = []; try { acc = ((await window.dp.call('accounts:list')).youtube) || []; } catch (_) {}
    const byMail = {}; for (const a of acc) (byMail[a.email || 'Email nahi pata'] = byMail[a.email || 'Email nahi pata'] || []).push(a);
    const readyIds = Object.values(slots).filter((s) => s.status === 'ready').map((s) => s.channelId);
    let h = `<div style="display:flex;justify-content:space-between;align-items:center"><b style="font-size:16px">🧩 Channel Slots (beta)</b><button data-x="close">✕</button></div>
      <p style="margin:6px 0;font-size:13px;opacity:.8">Har channel ka apna Chrome profile. Studio steps us channel ke slot mein chalenge, switch nahi hoga. Password tool kabhi save nahi karta.</p>
      <div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center;margin:8px 0">
        <input data-f="token" type="password" placeholder="Runner token" value="${esc(c.token)}" style="flex:1;min-width:160px">
        <button data-x="save">Save</button>
        <label style="font-size:13px"><input type="checkbox" data-f="on" ${c.on ? 'checked' : ''}> Slots ON</label>
      </div>
      <div style="font-size:13px;margin-bottom:8px">Runner: ${runnerUp && !lastErr ? '<b style="color:#16a34a">Chal raha hai</b>' : `<b style="color:#dc2626">${esc(lastErr || 'Band')}</b>`}</div>`;
    for (const [mail, list] of Object.entries(byMail)) {
      h += `<div style="margin-top:10px;font-weight:600">${esc(mail)}</div>`;
      for (const a of list) {
        const s = slots[a.id];
        const st = s ? s.status : '';
        const chk = s && s.lastCheck ? (s.lastCheck.ok ? 'OK' : (s.lastCheck.reason || '')) : '';
        h += `<div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap;padding:6px 0;border-bottom:1px solid rgba(127,127,127,.2)">
          <span style="flex:1;min-width:140px">${esc(a.title || a.id)}${s ? ` <span style="color:${COLOR[st]};font-size:12px">● ${LABEL[st] || st}</span>` : ''}${s && s.sizeMB != null ? `<span style="font-size:11px;opacity:.7"> · ${s.sizeMB} MB${s.lastRamMB ? ' · RAM ' + s.lastRamMB + ' MB' : ''}${chk ? ' · ' + esc(chk) : ''}</span>` : ''}</span>
          ${!s ? `<button data-x="create" data-id="${a.id}" data-t="${esc(a.title)}" data-m="${esc(a.email)}">Slot banao</button>` + (readyIds.length ? `<button data-x="clone" data-id="${a.id}" data-t="${esc(a.title)}" data-m="${esc(a.email)}" title="Ready slot ka Google login copy karo, phir sirf channel chuno">Login copy karke banao</button>` : '') : ''}
          ${s && st !== 'ready' ? `<button data-x="done" data-id="${a.id}">Ho gaya</button><button data-x="login" data-id="${a.id}">🔑 Is slot mein dobara login karo</button>` : ''}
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
    const x = b.dataset.x, id = b.dataset.id; const msg = (t) => { const m = box.querySelector('[data-f=msg]'); if (m) m.textContent = t; };
    if (x === 'close') { wrap.remove(); return; }
    if (x === 'save') { localStorage.setItem(K.token, box.querySelector('[data-f=token]').value.trim()); localStorage.setItem(K.on, box.querySelector('[data-f=on]').checked ? '1' : '0'); return render(box); }
    b.disabled = true;
    try {
      if (x === 'create' || x === 'clone') {
        const body = { channelId: id, title: b.dataset.t, email: b.dataset.m };
        if (x === 'clone') body.cloneFrom = Object.values(slots).find((s) => s.status === 'ready').channelId;
        await api('/slots', 'POST', body, 30000);
        await render(box); msg('Chrome window khuli hai. Usme ' + (x === 'clone' ? '' : 'Google login karo, phir ') + 'Studio mein "' + b.dataset.t + '" channel kholo. Uske baad yahan "Ho gaya" dabao.'); return;
      }
      if (x === 'login') { await api('/slots/' + id + '/login', 'POST'); msg('Chrome window khuli hai. Login karke wahi channel kholo, phir "Ho gaya".'); return; }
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

  function openPanel() {
    document.getElementById('dp-slots')?.remove();
    const wrap = document.createElement('div'); wrap.id = 'dp-slots';
    wrap.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,.45);z-index:99999;display:flex;align-items:flex-start;justify-content:center;padding:40px 12px;overflow:auto';
    const box = document.createElement('div');
    box.style.cssText = 'background:var(--bg,#fff);color:var(--fg,#111);max-width:720px;width:100%;border-radius:12px;padding:16px;box-shadow:0 10px 40px rgba(0,0,0,.3)';
    wrap.appendChild(box); document.body.appendChild(wrap);
    wrap.addEventListener('click', (e) => { if (e.target === wrap) wrap.remove(); else onClick(e, box, wrap); });
    box.innerHTML = 'Loading...'; render(box);
  }

  document.addEventListener('DOMContentLoaded', () => {
    const btn = document.createElement('button');
    btn.textContent = '🧩 Channel Slots'; btn.id = 'dp-slots-btn';
    btn.style.cssText = 'position:fixed;left:12px;bottom:12px;z-index:9999;padding:8px 12px;border-radius:999px;border:0;background:#7c3aed;color:#fff;cursor:pointer;box-shadow:0 2px 10px rgba(0,0,0,.25)';
    btn.addEventListener('click', openPanel); document.body.appendChild(btn);
    refresh();
  });
  document.addEventListener('click', (e) => { if (e.target.closest && e.target.closest('[data-slotpanel]')) openPanel(); });
  setInterval(() => { if (cfg().token) refresh(); }, 60000);
  window.DPSlots = { ready, runStep, refresh, open: openPanel };
})();
