// 0.5.0 mock test: one shared Gmail login, two brand channels, switch via channel switcher (fake YouTube; real test on user's PC)
process.env.DP_SLOTS_DIR = '/tmp/dpshared'; process.env.DP_HEADLESS = '1'; process.env.DP_NOSANDBOX = '1';
require('fs').rmSync('/tmp/dpshared', { recursive: true, force: true });
const S = require('../slots'); const B = require('../browser');
const A = 'UCBR8-60-B28hp2BmDPdntcQ', C = 'UCK8sQmJBp8GCxrOtXWBpyEA', X = 'UCxxxxxxxxxxxxxxxxxxxxxx';
let active = A; let loggedIn = true; const log = [];
const routed = new WeakSet();
async function mock(id) {
  const h = await B.launch(id);
  if (routed.has(h.ctx)) return h; routed.add(h.ctx);
  await h.ctx.route(/youtube\.com|google\.com/, (r) => {
    const u = new URL(r.request().url()); log.push(u.pathname);
    const html = (b) => r.fulfill({ body: '<html><body>' + b + '</body></html>', contentType: 'text/html' });
    if (!loggedIn || u.host === 'accounts.google.com') return html("Sign in<script>if(location.host!=='accounts.google.com')location.replace('https://accounts.google.com/signin')</script>");
    if (u.pathname === '/signin') { const pid = u.searchParams.get('pageid'); active = pid === 'p-a' ? A : pid === 'p-c' ? C : active; return html(`<script>location.replace(${JSON.stringify(u.searchParams.get('next'))})</script>`); }
    if (u.pathname === '/channel_switcher' || u.pathname === '/account') {
      const acc = (name, ch, pid) => ({ accountName: { simpleText: name }, serviceEndpoint: { selectActiveIdentityEndpoint: { supportedTokens: [{ pageIdToken: { pageId: pid } }, { offlineCacheKeyToken: { clientCacheKey: ch.slice(2) } }, { accountSigninToken: { signinUrl: '/signin?authuser=0&pageid=' + pid } }] } } });
      return html(`<script>window.ytInitialData=${JSON.stringify({ c: [acc('Select Music Hit', A, 'p-a'), acc('Select Music Bhojpuri', C, 'p-c')] })}</script>${'z'.repeat(60)}`);
    }
    const ch = u.pathname.startsWith('/channel/') ? u.pathname.split('/')[2] : active;
    if (ch !== active) return html("<h1>Oops, you don't have permission to view this page.</h1>" + 'x'.repeat(80) + `<script>window.ytcfg={get:k=>k==='CHANNEL_ID'?'${active}':null}</script>`);
    return html(`<script>window.ytcfg={get:k=>k==='CHANNEL_ID'?'${active}':null}</script>Studio ${'y'.repeat(80)}`);
  });
  return h;
}
(async () => {
  S.create({ channelId: A, title: 'Select Music Hit' }); S.create({ channelId: C, title: 'Select Music Bhojpuri' }); S.create({ channelId: X, title: 'Other Gmail Channel' });
  console.log('dirs shared:', S.dirOf(S.get(A)) === S.dirOf(S.get(C)), S.dirOf(S.get(A)));
  let h = await mock(A); console.log('A (already active):', JSON.stringify(await B.verify(A, h.page)));
  h = await mock(C); console.log('C (switch):', JSON.stringify(await B.verify(C, h.page)), 'saved pageId', S.get(C).pageId);
  console.log('A (switch back):', JSON.stringify(await B.verify(A, h.page)));
  console.log('X (not on gmail):', JSON.stringify(await B.verify(X, h.page)).slice(0, 160));
  loggedIn = false; console.log('logged out:', JSON.stringify(await B.verify(C, h.page)).slice(0, 120)); loggedIn = true;
  S.put(A, { pageId: '' }); const hc = await (async () => { await B.close(A); await B.close(C); const hh = await mock(A); return hh; })();
  const r = await B.health(A); console.log('health A learns pageId:', r.ok, S.get(A).pageId);
  await B.close(A); await B.close(C);
  active = A; await mock(C);
  console.log('ext use C:', await B.extOp(C, { op: 'use' }), 'active now', active === C ? 'C' : 'A');
  console.log('ext href:', (await B.extOp(C, { op: 'nav', url: 'https://studio.youtube.com/channel/' + C + '/videos' })).slice(0, 60));
  try { await B.extOp(C, { op: 'nav', url: 'https://evil.com/' }); console.log('BAD nav allowed'); } catch (e) { console.log('nav guard ok'); }
  console.log('ext bye:', await B.extOp(C, { op: 'bye' }));
  await mock(A); console.log('ext use A after bye (lock released):', await B.extOp(A, { op: 'use' }), active === A ? 'A' : 'C'); await B.extOp(A, { op: 'bye' });
  { const hh = await mock(A); await hh.ctx.close(); await new Promise((r) => setTimeout(r, 500));
    console.log('paused after user close:', B.paused(), JSON.stringify((await B.runSlot(A, [{ key: 'k', op: 'studio-rights-read', videoId: 'v' }]))[0]).slice(0, 90));
    try { await B.extOp(A, { op: 'use' }); console.log('BAD ext ran'); } catch (e) { console.log('ext blocked ok'); }
    B.resume(); console.log('resumed:', !B.paused()); }
  S.remove(C); console.log('shared dir kept after remove:', require('fs').existsSync(S.SHARED_DIR));
  process.exit(0);
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
