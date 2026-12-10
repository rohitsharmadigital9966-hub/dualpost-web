# DualPost Studio Web (TEST)

Static, server-less test version of the DualPost Studio desktop app (v1.6.3), served by GitHub Pages:
https://rohitsharmadigital9966-hub.github.io/dualpost-web/

- Runs entirely in the browser: Google sign-in (Google Identity Services), YouTube Data API v3 uploads (resumable, 8 MB chunks), drafts, groups, favourites, templates, bulk upload, "one video per channel".
- Data stays in this browser (localStorage / IndexedDB). Keep the tab open while uploading.
- Facebook and Live are desktop-app only in this test.
- Copyright: claims are kept in this browser. "Refresh claims" needs the DualPost Studio Helper Chrome extension v1.3.0 (`dualpost-helper-extension.zip`, Load unpacked); the page talks to it directly via `externally_connectable` (no local server). Manual add / Paste / Released work without it.
- `config.js` holds the public Google OAuth Web client ID (public by design, not a secret).
