# Implementation plan

What gets built next, in this order. Decided by the owner: sync between instances with exactly one
main device (2026-12-24, done), then the Android app on the same code as the desktop (2026-12-25), then the web
version on that code too (2026-12-26).
The model and its reasons are in [ADR 0006](adr/0006-primary-and-secondary-instances.md); this file
only holds the steps, so a finished step is removed here once its pull request is merged.

One step is one pull request with its tests, its docs and the German catalogue where the UI changes.

## 1. The Android app on the shared code

Today `app-android/` takes four Blueprints, the translations and `packages/scan` from the desktop; its
views, its Paperless client and its settings are its own. The goal: the same core and the same views,
with the phone as a client of the main device. What was measured is in
[android/shared-core.md](android/shared-core.md).

The core runs on the phone and is tested there in CI (`app-android/shared-core.ts`, `app/platform`,
`device-tests`). The app itself does not use it yet; that starts with the first step.

1. **The desktop's window and views.** `MainWindow` instead of the window of `app-android`, on top of
   `app/platform`; missing widgets are added in gjsify, not worked around here.
2. **Pairing and sync.** Join the main device by code or QR code, write offline, submit through the
   main device. The device key goes into the Android keystore.
3. **One scanner, one inbox.** The phone's camera becomes one more source of the desktop's scan
   dialog. The own Paperless client, inbox and settings of `app-android` are removed.
4. **PDF files.** They are drawn with Cairo, which the phone does not have.

## The web version on the shared code

The goal: `steuer web` serves the desktop's window, built for the browser from the same Blueprint templates
and the same TypeScript, with as little code of its own as possible. Today `frontends/web/client` has its
own views (about 8500 lines). GTK and Adwaita come from `@gjsify/adwaita-web`; what is missing there is added
in gjsify, not here. The core stays on the server: no view needs it in its process any more, and
`frontends/web/window` carries the reads and actions of the window over HTTP.

1. **The window in the browser.** `read/channel.ts`, `core/commands/catalog/run.ts` and the modules in
   `app/dev/core-access.json` get a browser version, as on Android. Settings and approvals that are the person's alone
   have no way from a browser yet; which of them get one is the owner's decision.
2. **The old client goes**, once every view of it has its counterpart, in the same pull request.

## 2. Sync between instances (#293)

The roles, joining, writing from a copy and the desktop app are done; the ADR describes them.

**Later:** states as deltas, less data on a phone, a storage mailbox (folder, WebDAV, S3), WebRTC.

## 3. Receipt scanner (#358)

Done in the desktop app (photos, camera on Linux, network scanners over eSCL) and in the Android app
(camera, photos), both with `packages/scan`. Later: suggest amount and date from the text without AI.

## 4. Backlog

#295 (a host-installed Claude Code from the Flatpak), #159, #158 (objections, receipts through ERiC),
#63 to #66 (ELSTER mailbox and data retrieval), #55 (ARM), #61 (edition badges), #92, #161.
