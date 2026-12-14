# Channel Slots: design v1 (2026-12-14)

Status: design only. Abhi koi code nahi. Purana Helper path waise hi chalta rahega.

## 0. Ek zaroori baat
Web page (GitHub Pages) aur Chrome extension, dono khud alag `--user-data-dir` wala Chrome nahi khol sakte. Isliye user ke PC par ek chhota local program chahiye: **DualPost Slot Runner** (Node.js + Playwright). Ye real Chrome (`channel: 'chrome'`) chalata hai. Electron nahi (embedded webview mein Google login block hota hai).

## 1. Files (naya module, purana code untouched)
```
slot-runner/                     (repo mein naya folder, PC par chalega)
  package.json                   playwright-core dependency
  runner.js                      HTTP server, sirf 127.0.0.1:47321, pairing token
  slots.js                       slot store + Chrome launch/close
  verify.js                      Studio se channelId padhna, no-permission check
  exec.js                        ek step chalana (studio-steps ko call)
  health.js                      health check + profile size + RAM
shared/
  studio-steps.js                Rights, Monetization, End screen, Cards, Rights readback.
                                 extension/studio.js se COPY (move nahi). Selectors argument mein.
  studio-selectors.json          saare selectors ek jagah
beta/slots.js                    web UI: Slots panel, setup wizard, health, "Dobara login" button
beta/dp-web.js                   sirf ek chhota hook: slot ready ho to step runner ko, warna purana Helper
beta/index.html                  CSP connect-src mein http://127.0.0.1:47321
```
Community post, banner, learn mode: koi change nahi.

## 2. Data model
Runner (`%APPDATA%/DualPost/slots.json`):
```
Slot {
  channelId, title, email,
  dir: ".../slots/slot-<channelId>",
  status: new | login_pending | ready | needs_login | error,
  createdAt, readyAt,
  lastCheck: { at, ok, openChannelId, reason },
  sizeMB, lastRamMB
}
Settings { concurrency: 1, delayMin: 20, delayMax: 60, port: 47321, token }
```
Web (beta IndexedDB, existing job rows mein):
```
Step { jobId, videoId, channelId, kind: rights|monetize|endscreen|cards,
       status: pending|running|done|failed|paused|needs_login,
       via: slot|helper, error, attempts, updatedAt }
```
Password ya cookie kabhi tool ya runner ke data mein nahi. Login sirf Chrome profile ke andar rehta hai.

## 3. Slot state machine
```
new --(Setup)--> login_pending --(user login + channel khola, verify OK)--> ready
ready --(verify fail / no permission)--> needs_login --(Dobara login, verify OK)--> ready
koi bhi --(Chrome launch error)--> error --(Retry)--> new
```

## 4. Step state machine
```
pending --(scheduler uthaye)--> running
running --> done          step success (Rights ke baad readback OK)
running --> failed        asli step error (text + Studio message)
running --> paused        user ne slot window band ki
running --> needs_login   verify fail: channel mismatch ya no permission (step chala hi nahi)
failed | paused | needs_login --(Retry / Run all pending)--> pending
done hamesha done rahega (resume wahin se)
```
Monetize ka purana rule same: Rights pending/paused/needs_login ho to Monetize ruke; Rights failed to Monetize failed.

## 5. Setup wizard (har slot)
1. Web: channel card par "Slot banao" -> runner `POST /slots {channelId, title, email}`.
2. Runner normal Chrome kholta hai: `--user-data-dir=slot-<id> --no-first-run`, **bina debugging/automation flag** ke, `accounts.google.com` par. Isse "Chrome is being controlled" banner nahi aata aur Google "browser not secure" nahi bolta.
3. User khud login karta hai, Studio mein wahi channel kholta hai, tool mein "Ho gaya" dabata hai.
4. Runner wo Chrome band karta hai, Playwright `launchPersistentContext(dir, {channel:'chrome', headless:false, ignoreDefaultArgs:['--enable-automation']})` se kholta hai, verify karta hai. Match -> `ready`.

## 6. Verify (har kaam se pehle)
`studio.youtube.com/channel/<channelId>` kholo. Page se `ytcfg CHANNEL_ID` padho.
- Match nahi, ya "don't have permission" page, ya Google login page -> koi step nahi. Slot `needs_login`, us channel ke saare pending steps `needs_login`, message: "<Channel naam> (<email>): is slot mein dobara login karo" + button.

## 7. Scheduler (web mein, existing studioTick ki jagah slot mode mein)
- Pending steps channelId se group.
- Concurrency default 1 (setting). Ek slot ke saare pending steps khatam, phir slot close, random 20-60 s, phir agla slot.
- Runner side bhi har slot par lock, taaki ek slot do kaam saath na chale.

## 8. Health check button
Slot kholo -> verify -> batao: login OK ya nahi, kaun sa channelId/title khula, profile size (MB), Chrome RAM (MB, process tree ka sum), phir close.

## 9. Runner API (localhost only, header X-DP-Token)
```
GET  /health                    runner zinda hai? version
GET  /slots                     list
POST /slots                     slot banao + login Chrome kholo
POST /slots/:id/done            login ke baad verify
POST /slots/:id/check           health check
POST /slots/:id/run             {steps:[...]} -> har step ka result
DELETE /slots/:id               slot hatao (profile folder bhi, confirm ke baad)
```
Public https page se localhost call ke liye CORS + `Access-Control-Allow-Private-Network: true`.

## 10. Rollout
1. Sirf beta, flag `dev.slots`. Slot nahi hai to purana Helper path.
2. Pehle 2 channels ke slots. Report: profile size + RAM.
3. User test ke baad hi baaki channels. Live sirf "live kar do" par.

## Risk / dhyan
- Har slot ek alag Chrome profile: disk aur RAM. 50 slots par disk badhega (size step 2 mein naap ke batayenge).
- Google naye device jaisa login maan sakta hai, pehli baar verification maang sakta hai (user khud karega).
- Studio UI badla to sirf studio-selectors.json badlega.
