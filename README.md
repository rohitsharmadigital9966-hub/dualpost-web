# DualPost Studio Web (TEST)

Static, server-less test version of the DualPost Studio desktop app (v1.6.4); web version 1.7.0-web, served by GitHub Pages:
https://rohitsharmadigital9966-hub.github.io/dualpost-web/

- Runs entirely in the browser: Google sign-in (Google Identity Services), YouTube Data API v3 uploads (resumable, 8 MB chunks), drafts, groups, favourites, templates, bulk upload, "one video per channel".
- Data stays in this browser (localStorage / IndexedDB). Keep the tab open while uploading.
- Facebook and Live are desktop-app only in this test.
- Copyright: claims are kept in this browser. "Refresh claims" needs the DualPost Studio Helper Chrome extension v1.3.0+ (ST Digital requests need v1.4.0; Studio steps below need v1.5.2) (`dualpost-helper-extension.zip`, Load unpacked); the page talks to it directly via `externally_connectable` (no local server). Manual add / Paste / Released work without it.
- `config.js` holds the public Google OAuth Web client ID (public by design, not a secret).
- 1.6.5-web: Channel Art (set one YouTube banner on many channels: 16:9 check, Fit to 2560x1440, safe-area preview; channelBanners.insert + brandingSettings check).
- 1.6.5-web: Copyright > Email account: connect Gmail (separate Google sign-in, gmail.send scope) and send claim-removal emails from the page; sent emails are logged on each claim. "Open in Gmail" stays as fallback. Needs the Gmail API enabled in the Google Cloud project.
- 1.6.5-web: Copyright > ST Digital tab for RDC Media Private Limited / Digital Media Marketing claims: "Send to ST" creates the claim-release request on cms.stdigital.in through the Helper extension 1.4.0 with your own Chrome login (no password stored); duplicates are skipped ("Already requested").

## 1.7.0-web

New in New Upload, Bulk Upload (common default in "Common settings for all videos" + per-video override in each row; runs per video after the upload) and the Edit dialog (History > Edit):

- **Reuse details**: pick one of the channel's recent uploads (thumbnails + search, or History, or a pasted link) and copy title, description, tags, category, playlists, made-for-kids, language, Rights management (artists, label, genres, ownership; Song follows the new title and Custom ID the new video's ID; ISRC / UPC / GRID / release date are not copied because they identify one recording) and "import end screen from that video" (queued Studio step). Rights come from this app's saved uploads, or are read from Studio through the Helper extension.
- **Video links**: choose videos (channel uploads / History / pasted URL); inserts `▶ Watch: <title> https://youtu.be/<id>` lines at the top or bottom of the description.
- **Playlists**: added with `playlistItems.insert` after the upload (one or more), "+ Create new playlist" (`playlists.insert`), and "Add playlist link to description" (`https://www.youtube.com/playlist?list=<id>`).
- **Tags**: chips (Enter / comma adds, ✕ removes), YouTube 500-character counter (commas and quotes counted like YouTube), "Suggest tags" (most-used tags of the channel's recent uploads) and "Copy tags from a video". Bulk: common "Tags for every video".
- **Rights management** (channels linked to a CMS / Content ID): Ownership (Global default / specific territories), Asset type Music Video, Song (default = title), Custom ID (default = the uploaded video's ID), Artists chips (required; reusable saved Artists list + "Find on YouTube" by @handle or name with avatar and subscribers), Record label, Genres, optional ISRC / UPC / GRID / Release date. Option to also add the artists to the description ("Singer: name (@handle) link") and tags. "Singer in description" is also available on its own.
- **Studio setup after upload (fixes "Ads off")**, default ON (Settings > Studio setup after upload; per upload / per bulk row): saves Rights management (so the upload policy is applied), turns Monetization On and submits Ad suitability "None of the above". Default artists / label / genres in Settings are used when a video has no Rights set. History shows "Rights management: Done / Pending / Failed", "Monetization: On / Pending / Failed" with the reason and "↻ Retry Studio setup"; "⚙ Studio setup" on older rows; "⚙ Fix Ads off for existing videos" runs it on any chosen videos of a channel.
- **End screen**: import from a video, or template "Best for viewer + Subscribe", "Specific video + Subscribe", "Playlist + Subscribe". **Cards**: up to 5 video / playlist cards with start times.
- **Community** page (sidebar): one or more channels, text, up to 5 images or a poll (2 to 5 options), optional video link, Post now; recent posts with status / error. Upload option "Create a community post when published" (posted after the scheduled time).
- Video language (defaultLanguage / defaultAudioLanguage).

Limits:
- Rights management, Monetization, Ad suitability, end screens, cards and community posts have **no public API**. They run through the **DualPost Studio Helper extension 1.5.2** (`dualpost-helper-extension.zip`: remove the old one, Load unpacked again), which drives YouTube Studio / youtube.com in a separate window of **your own Chrome, where YouTube must be signed in** with the account that owns or manages the channel. The page shows "Update the Helper extension to 1.5.2" when an older one is installed.
- Steps run after YouTube has processed the video (first try after ~3 minutes, then every 5 minutes for up to 3 hours while Studio says "processing"). **Keep the DualPost tab open**; pending steps continue when the page is opened again.
- These steps use Studio's page UI (labels, buttons, thumbnails), so a Studio redesign can break a step; the History shows the step that failed. They were tested against a simulated extension only, not against live Studio.
- Rights management needs a CMS-linked channel; Monetization needs a YPP channel; community posts need an eligible channel (the error is shown if the post box is missing). Posting for a brand channel switches youtube.com in that Chrome to that channel.
- Artist search by name uses `search.list` (100 quota units); @handle lookup costs 1 unit.
- OAuth scopes unchanged (`youtube.upload`, `youtube`, `youtube.readonly`): `youtube` already covers playlists.insert / playlistItems.insert / search.list, so no reconnect is needed.

## 1.7.2-web (Helper extension 1.5.3)

- Rights management: Song / Custom ID / Label / Artists / Genres are now typed with real key input (Studio ignored the synthetic events, so the Artists chip was never created and Studio refused the Save while the app still showed "Done"). Each artist chip is checked, inline Studio errors and an unsaved Save button are detected, and the video is reloaded and Rights read back before the step is marked Done.
- Monetization waits until Rights management is really Done (and fails with a clear reason if Rights failed).
- Helper: the Studio window now closes about 10 s after the last step (the old 5-minute timer died when Chrome put the extension to sleep), a left-over window is closed when the extension wakes, and the Google account slot per channel is remembered so Studio opens on the right account at once (much faster).
- Update: remove the old Helper extension and Load unpacked `dualpost-helper-extension.zip` again (1.5.3), then "↻ Retry Studio setup" on failed videos.

