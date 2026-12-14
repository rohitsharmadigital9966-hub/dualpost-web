// Online test with a fake Studio (sandbox Chrome cannot reach Google). Real login test happens on the user's PC.
process.env.DP_SLOTS_DIR = '/tmp/dpslots'; process.env.DP_HEADLESS = '1'; process.env.DP_NOSANDBOX = '1'; process.env.DP_IDLE_MS = '3000';
const S = require('../slots'); const B = require('../browser');
const A = 'UCBR8-60-B28hp2BmDPdntcQ', C = 'UCK8sQmJBp8GCxrOtXWBpyEA';
const mode = {};
async function mock(id) {
  const h = await B.launch(id);
  await h.ctx.route(/youtube\.com|google\.com/, (r) => {
    const u = r.request().url(); const m = mode[id];
    if (/accounts\.google/.test(u)) return r.fulfill({ body: '<html><body>Sign in</body></html>', contentType: 'text/html' });
    if (m === 'login') return r.fulfill({ body: "<html><body><script>location.replace('https://accounts.google.com/signin')</script></body></html>", contentType: 'text/html' });
    if (m === 'noperm') return r.fulfill({ body: "<html><body><h1>Oops, you don't have permission to view this page.</h1><p>" + 'x'.repeat(80) + '</p></body></html>', contentType: 'text/html' });
    const ch = m === 'other' ? C : id;
    return r.fulfill({ body: `<html><head><title>Channel content - YouTube Studio</title><script>window.ytcfg={get:k=>k==='CHANNEL_ID'?'${ch}':null}</script></head><body>Studio dashboard ${'y'.repeat(80)}</body></html>`, contentType: 'text/html' });
  });
  return h;
}
(async () => {
  S.create({ channelId: A, title: 'Test A', email: 'a@example.com' }); S.create({ channelId: C, title: 'Test B', email: 'b@example.com' });
  try { S.create({ channelId: 'bad' }); } catch (e) { console.log('1 bad id rejected:', e.message); }
  for (const [m, id] of [['ok', A], ['other', A], ['noperm', A], ['login', A], ['ok', C]]) {
    mode[id] = m; const h = await mock(id); const v = await B.verify(id, h.page);
    console.log('2 verify', m, id.slice(0, 8), JSON.stringify(v).slice(0, 140)); await B.close(id);
  }
  mode[A] = 'other'; await mock(A);
  let r = await B.runSlot(A, [{ key: 'v1', op: 'studio-rights', videoId: 'vid1', config: { artists: ['X'] } }, { key: 'v2', op: 'studio-monetize', videoId: 'vid2' }], { keepOpen: true });
  console.log('3 wrong channel run:', JSON.stringify(r.map((x) => x.key + ':' + x.status + ' / ' + x.error)), 'slot=', S.get(A).status);
  for (const id of [A, C]) {
    mode[id] = 'ok'; const hh = await mock(id); const v = await B.verify(id, hh.page); await new Promise((z) => setTimeout(z, 1500));
    console.log('4 health', id.slice(0, 8), 'verify', v.ok, 'sizeMB', S.dirSizeMB(S.get(id).dir), 'ramMB', S.ramMB(S.get(id).dir)); await B.close(id);
  }
  mode[A] = 'ok'; const h = await mock(A); setTimeout(() => { h.ctx.close(); }, 2500);
  r = await B.runSlot(A, [{ key: 'v1', op: 'studio-monetize', videoId: 'vid1' }, { key: 'v2', op: 'studio-monetize', videoId: 'vid2' }], { keepOpen: true });
  console.log('5 window close:', JSON.stringify(r.map((x) => x.key + ':' + x.status)));
  console.log('6 status:', S.list().map((s) => s.title + ':' + s.status).join(' | '));
  process.exit(0);
})().catch((e) => { console.error('ERR', e.message); process.exit(1); });
