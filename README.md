# DualPost Studio Web (TEST)

Static, server-less test version of the DualPost Studio desktop app (v1.6.4); web version 1.6.5-web, served by GitHub Pages:
https://rohitsharmadigital9966-hub.github.io/dualpost-web/

- Runs entirely in the browser: Google sign-in (Google Identity Services), YouTube Data API v3 uploads (resumable, 8 MB chunks), drafts, groups, favourites, templates, bulk upload, "one video per channel".
- Data stays in this browser (localStorage / IndexedDB). Keep the tab open while uploading.
- Facebook and Live are desktop-app only in this test.
- Copyright: claims are kept in this browser. "Refresh claims" needs the DualPost Studio Helper Chrome extension v1.3.0+ (ST Digital requests need v1.4.0) (`dualpost-helper-extension.zip`, Load unpacked); the page talks to it directly via `externally_connectable` (no local server). Manual add / Paste / Released work without it.
- `config.js` holds the public Google OAuth Web client ID (public by design, not a secret).
- 1.6.5-web: Channel Art (set one YouTube banner on many channels: 16:9 check, Fit to 2560x1440, safe-area preview; channelBanners.insert + brandingSettings check).
- 1.6.5-web: Copyright > Email account: connect Gmail (separate Google sign-in, gmail.send scope) and send claim-removal emails from the page; sent emails are logged on each claim. "Open in Gmail" stays as fallback. Needs the Gmail API enabled in the Google Cloud project.
- 1.6.5-web: Copyright > ST Digital tab for RDC Media Private Limited / Digital Media Marketing claims: "Send to ST" creates the claim-release request on cms.stdigital.in through the Helper extension 1.4.0 with your own Chrome login (no password stored); duplicates are skipped ("Already requested").
