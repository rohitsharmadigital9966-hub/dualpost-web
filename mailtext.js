// Gmail helpers shared by the desktop main process (require) and the web version (window.MailText).
// Pure functions: RFC 2822 message with UTF-8 headers (RFC 2047 "B" encoded words) and a base64 UTF-8 body,
// returned as base64url for POST https://gmail.googleapis.com/gmail/v1/users/me/messages/send { raw }.
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.MailText = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  function utf8(s) { return new TextEncoder().encode(String(s == null ? '' : s)); }
  function b64(bytes) {
    let out = '';
    for (let i = 0; i < bytes.length; i += 3) {
      const a = bytes[i], b = bytes[i + 1], c = bytes[i + 2];
      out += B64[a >> 2] + B64[((a & 3) << 4) | ((b || 0) >> 4)] + (b === undefined ? '=' : B64[((b & 15) << 2) | ((c || 0) >> 6)]) + (c === undefined ? '=' : B64[c & 63]);
    }
    return out;
  }
  const b64url = (bytes) => b64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const oneLine = (s) => String(s == null ? '' : s).replace(/[\r\n]+/g, ' ').trim();
  const isAscii = (s) => /^[\x20-\x7e]*$/.test(s);

  // RFC 2047: split into encoded words of at most 75 chars without cutting a character (or a surrogate pair) in half.
  function encodeHeader(value) {
    const s = oneLine(value);
    if (isAscii(s)) return s;
    const words = []; let cur = '';
    for (const ch of s) { // iterates code points
      const next = cur + ch;
      if (b64(utf8(next)).length > 75 - 12) { words.push(cur); cur = ch; } else cur = next;
    }
    if (cur) words.push(cur);
    return words.map((w) => `=?UTF-8?B?${b64(utf8(w))}?=`).join('\r\n ');
  }
  const EMAIL_RE = /^[^\s@,<>"]+@[^\s@,<>"]+\.[^\s@,<>"]+$/;
  // "a@x.com, b@y.com" -> ['a@x.com','b@y.com']; invalid -> null
  function parseAddressList(v) {
    const list = String(v || '').split(/[,;]/).map((x) => x.trim()).filter(Boolean);
    if (!list.length || list.some((a) => !EMAIL_RE.test(a))) return null;
    return list;
  }
  function wrap76(s) { const out = []; for (let i = 0; i < s.length; i += 76) out.push(s.slice(i, i + 76)); return out.join('\r\n'); }

  // o: { from, fromName, to (string or list), subject, body, date (Date), messageId }
  function buildMime(o) {
    const to = Array.isArray(o.to) ? o.to : parseAddressList(o.to);
    if (!to || !to.length) throw new Error('Enter a valid email address (e.g. name@company.com).');
    const from = oneLine(o.from);
    if (!EMAIL_RE.test(from)) throw new Error('Choose the Gmail account to send from.');
    const fromHdr = o.fromName ? `${encodeHeader(o.fromName.replace(/["\\]/g, ''))} <${from}>` : from;
    const body = String(o.body == null ? '' : o.body).replace(/\r?\n/g, '\r\n');
    const head = [
      `From: ${fromHdr}`,
      `To: ${to.join(', ')}`,
      `Subject: ${encodeHeader(o.subject || '')}`,
      `Date: ${(o.date || new Date()).toUTCString().replace('GMT', '+0000')}`,
      ...(o.messageId ? [`Message-ID: <${oneLine(o.messageId)}>`] : []),
      'MIME-Version: 1.0',
      'Content-Type: text/plain; charset="UTF-8"',
      'Content-Transfer-Encoding: base64',
    ];
    return head.join('\r\n') + '\r\n\r\n' + wrap76(b64(utf8(body))) + '\r\n';
  }
  const rawFor = (o) => b64url(utf8(buildMime(o)));

  // Turn a Gmail API error JSON into { message, code, action }.
  const ENABLE_URL = 'https://console.cloud.google.com/apis/library/gmail.googleapis.com?project=dualpost-studio';
  function gmailError(status, data) {
    const e = (data && data.error) || {};
    const reason = (e.errors && e.errors[0] && e.errors[0].reason) || '';
    const details = JSON.stringify(e.details || []);
    const raw = e.message || (data && data.error_description) || `HTTP ${status}`;
    if (/SERVICE_DISABLED|accessNotConfigured/.test(reason + ' ' + details + ' ' + raw) || /has not been used in project|is disabled/i.test(raw)) {
      return { code: 'GMAIL_DISABLED', action: null, message: `Gmail API is not enabled in the Google Cloud project (dualpost-studio). The developer must enable it once: ${ENABLE_URL} . Until then use "Open in Gmail".` };
    }
    if (status === 401 || /invalid_grant|invalid_token/i.test(raw)) return { code: 'AUTH', action: 'reconnect-gmail', message: 'Gmail login has expired. Click Reconnect next to the email account (Copyright > Email account).' };
    if (reason === 'insufficientPermissions' || /insufficient/i.test(raw)) return { code: 'PERMISSION', action: 'reconnect-gmail', message: 'Gmail send permission was not granted. Reconnect the email account and tick "Send email on your behalf".' };
    if (status === 429 || reason === 'rateLimitExceeded' || reason === 'userRateLimitExceeded' || /quota/i.test(reason)) return { code: 'QUOTA', action: 'retry', message: 'Gmail sending limit reached. Please wait and try again later.' };
    if (status === 400 && /invalid to header|recipient/i.test(raw)) return { code: 'BAD_TO', action: null, message: 'Gmail rejected the recipient address: ' + raw };
    return { code: 'HTTP_' + status, action: status >= 500 ? 'retry' : null, message: ('Gmail: ' + raw).slice(0, 400) };
  }
  // Decode the email from an OpenID id_token (payload only; the token came straight from Google's token endpoint).
  function emailFromIdToken(idt) {
    try {
      const p = String(idt || '').split('.')[1]; if (!p) return '';
      const s = p.replace(/-/g, '+').replace(/_/g, '/');
      const bin = typeof atob === 'function' ? atob(s + '==='.slice((s.length + 3) % 4)) : Buffer.from(s, 'base64').toString('binary');
      const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
      return JSON.parse(new TextDecoder().decode(bytes)).email || '';
    } catch (_) { return ''; }
  }
  return { SEND_URL: 'https://gmail.googleapis.com/gmail/v1/users/me/messages/send', SCOPES: ['https://www.googleapis.com/auth/gmail.send', 'openid', 'email'], ENABLE_URL, utf8, b64, b64url, encodeHeader, parseAddressList, buildMime, rawFor, gmailError, emailFromIdToken, EMAIL_RE };
});
