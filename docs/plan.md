# Implementation plan

What gets built next, in this order. Decided by the owner: sync between instances with exactly one
main device (2026-12-24, done), then the Android app on the same code as the desktop (2026-12-25), then the web
version on that code too (2026-12-26).
The model and its reasons are in [ADR 0006](adr/0006-primary-and-secondary-instances.md); this file
only holds the steps, so a finished step is removed here once its pull request is merged.

One step is one pull request with its tests, its docs and the German catalogue where the UI changes.

## 1. The Android app on the shared code

The goal: the same core and the same views, with the phone as a client of the main device. The core runs
on the phone and is tested there in CI, and the app opens the desktop's window with its views; how, is in
[android/shared-core.md](android/shared-core.md).

Done: pairing by code or QR code, writing offline, submitting through the main device, the receipt scanner,
PDF files. What is open:

1. **Real phones.** So far everything ran in an emulator. Try the camera, pairing with it, and the PIN dialog.
2. **A first release.** A release build runs in the emulator (target API 36, version from `app/package.json`:
   0.12.3 has the code 1203). Open: where it is published and with which signing key, which is the owner's
   decision, then the listing. Google Play also wants libraries for 16 KB pages (gjsify #2971); F-Droid has to
   accept the prebuilt V8 of NativeScript (`docs/nativescript-fdroid-recipe.md` in gjsify).

## 2. The web version on the shared code

`steuer web` serves the desktop's window, built for the browser from the same Blueprint templates and the
same TypeScript. GTK and Adwaita come from `@gjsify/adwaita-web`; what is missing there is added in gjsify,
not here. The core stays on the server, and `frontends/web/window` carries the reads and actions of the window
over HTTP. `frontends/web/README.md` says what a browser may do and what not.

**Later:** the receipt scanner with the camera of the browser, dropping files on the window. Which settings
a browser may save is the owner's decision (`frontends/web/README.md`).

## 3. Sync between instances (#293)

The roles, joining, writing from a copy and the desktop app are done; the ADR describes them.

**Later:** states as deltas, less data on a phone, a storage mailbox (folder, WebDAV, S3), WebRTC.

## 4. Receipt scanner (#358)

Done in the desktop app (photos, camera on Linux, network scanners over eSCL) and in the Android app
(camera app, photos, network scanners), with one dialog.
A real network scanner was never tried with the phone. Later: suggest amount and date from the text without AI.

## 5. Backlog

#295 (a host-installed Claude Code from the Flatpak), #159, #158 (objections, receipts through ERiC),
#63 to #66 (ELSTER mailbox and data retrieval), #55 (ARM), #61 (edition badges), #92, #161.
