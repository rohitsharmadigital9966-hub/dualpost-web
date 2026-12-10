// Copyright screen helpers shared by the renderer (window.CRText) and Node (require).
// Pure functions only: summaries, filters, copy-all links text, email text, link parsing.
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.CRText = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const STATUS = {
    monetized: { label: 'Monetized by claimant', cls: 'bad' },
    blocked: { label: 'Blocked', cls: 'warn' },
    blocked_some: { label: 'Blocked in some countries', cls: 'warn' },
    disputed: { label: 'Dispute in progress', cls: 'warn' },
    tracked: { label: 'Tracked only (no ad revenue loss)', cls: '' },
    claimed: { label: 'Claimed', cls: 'warn' },
    released: { label: 'Released', cls: 'ok' },
  };
  function statusInfo(c) {
    if (c && c.released) return STATUS.released;
    return STATUS[(c && c.status) || 'claimed'] || STATUS.claimed;
  }

  function videoIdFrom(s) {
    s = String(s || '').trim();
    if (/^[A-Za-z0-9_-]{11}$/.test(s)) return s;
    const m = s.match(/(?:youtu\.be\/|[?&]v=|\/shorts\/|\/embed\/|\/live\/|\/video\/)([A-Za-z0-9_-]{11})/);
    return m ? m[1] : '';
  }
  const linkFor = (id) => (id ? 'https://youtu.be/' + id : '');
  const shortLink = (id) => (id ? 'youtu.be/' + id : '');

  function isActive(c) { return !c.released; }
  function chanKey(c) { return c.channelId || ('name:' + (c.channelName || '')); }

  // Claims visible for a channel filter ('' = all channels).
  function byChannel(claims, channel) { return channel ? claims.filter((c) => chanKey(c) === channel) : claims.slice(); }

  // Companies list with active-claim counts, sorted by count desc. "All companies" is added by the UI.
  function companies(claims) {
    const m = new Map();
    for (const c of claims) {
      const name = c.company || 'Unknown company';
      if (!m.has(name)) m.set(name, { name, count: 0, total: 0 });
      const e = m.get(name); e.total++; if (isActive(c)) e.count++;
    }
    return [...m.values()].sort((a, b) => b.count - a.count || b.total - a.total || a.name.localeCompare(b.name));
  }

  // Rows for the table: ONLY the selected company (or all), active first, then released.
  function rowsFor(claims, company) {
    const list = company && company !== '__all' ? claims.filter((c) => (c.company || 'Unknown company') === company) : claims.slice();
    return list.sort((a, b) => (a.released - b.released) || String(b.lastSeen || b.firstSeen || '').localeCompare(String(a.lastSeen || a.firstSeen || '')));
  }

  function sameMonth(iso, now) {
    if (!iso) return false; const d = new Date(iso), n = new Date(now || Date.now());
    return d.getFullYear() === n.getFullYear() && d.getMonth() === n.getMonth();
  }

  // Stats for the cards. channels: [{key,name}] known channels (connected + seen in claims).
  function summary(claims, channels, now) {
    const active = claims.filter(isActive);
    const per = (channels || []).map((ch) => {
      const cl = active.filter((c) => chanKey(c) === ch.key);
      return { key: ch.key, name: ch.name, count: cl.length, companies: new Set(cl.map((c) => c.company || 'Unknown company')).size };
    });
    return { total: active.length, channels: per, released: claims.filter((c) => c.released && sameMonth(c.releasedAt, now)).length };
  }

  // Newline list of unique links of the given (active) claims.
  function linksText(rows) {
    const seen = new Set(); const out = [];
    for (const c of rows) { const l = c.videoId ? linkFor(c.videoId) : (c.link || ''); if (l && !seen.has(l)) { seen.add(l); out.push(l); } }
    return out.join('\n');
  }

  // Short polite email to the claimant company; the user edits it before sending.
  function emailText(company, rows) {
    rows = rows.filter(isActive);
    const chans = [...new Set(rows.map((c) => c.channelName).filter(Boolean))];
    const chanTxt = chans.join(', ') || 'our YouTube channel';
    const lines = rows.map((c, i) => {
      const l = c.videoId ? linkFor(c.videoId) : (c.link || '');
      return `${i + 1}. ${c.videoTitle || 'Video'}${chans.length > 1 && c.channelName ? ' (' + c.channelName + ')' : ''}\n   Song: ${c.song || '-'}\n   Link: ${l || '-'}`;
    });
    const co = company && company !== '__all' ? company : 'Team';
    const many = rows.length > 1; const pl = many ? 's' : '';
    return [
      `Subject: Request to Release Copyright Claim${pl} - ${chanTxt}`,
      '',
      `Hello ${co}${co === 'Team' ? '' : ' team'},`,
      '',
      `I am the owner of the YouTube channel ${chanTxt}. ${many ? 'Copyright claims have' : 'A copyright claim has'} been placed by your organization on the video${pl} listed below. The music in ${many ? 'these videos is' : 'this video is'} licensed / used with permission, so I respectfully request that you review and release the claim${pl}.`,
      '',
      `Channel: ${chanTxt}`,
      '',
      `Video${pl}:`,
      ...lines,
      '',
      'I am happy to provide the license or proof of permission on request.',
      '',
      'Thank you for your time and assistance.',
      '',
      'Best regards,',
      chanTxt,
    ].join('\n');
  }

  // "Company | link | song" lines → [{company, video, song}] (invalid lines reported).
  function parsePaste(text) {
    const ok = [], bad = [];
    String(text || '').split(/\r?\n/).forEach((line, i) => {
      const t = line.trim(); if (!t) return;
      const p = t.split('|').map((x) => x.trim());
      if (p.length < 2 || !p[0] || !p[1]) { bad.push(i + 1); return; }
      ok.push({ company: p[0], video: p[1], song: p.slice(2).join(' | ') });
    });
    return { ok, bad };
  }

  return { STATUS, statusInfo, videoIdFrom, linkFor, shortLink, isActive, chanKey, byChannel, companies, rowsFor, summary, linksText, emailText, parsePaste, sameMonth };
});
