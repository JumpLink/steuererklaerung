# Implementation plan

What gets built next, in this order. Decided by the owner: sync between instances with exactly one
main device (2026-12-24, done), then the Android app on the same code as the desktop (2026-12-25).
The model and its reasons are in [ADR 0006](adr/0006-primary-and-secondary-instances.md); this file
only holds the steps, so a finished step is removed here once its pull request is merged.

One step is one pull request with its tests, its docs and the German catalogue where the UI changes.

## 1. The Android app on the shared code

Today `app-android/` takes four Blueprints, the translations and `packages/scan` from the desktop; its
views, its Paperless client and its settings are its own. The goal: the same core and the same views,
with the phone as a client of the main device. What was measured is in
[android/shared-core.md](android/shared-core.md).

1. **The core on the phone.** Build settings, `process`, SQLite, number and date formats from Android's
   ICU, the `age` encryption of the ELSTER PIN, the device key in the Android keystore. ERiC, the
   agents and the PDF output get an `.android.ts` that says what is not there.
2. **The desktop's window and views.** `MainWindow` instead of the window of `app-android`; missing
   widgets are added in gjsify, not worked around here.
3. **Pairing and sync.** Join the main device by code or QR code, write offline, submit through the
   main device.
4. **One scanner, one inbox.** The phone's camera becomes one more source of the desktop's scan
   dialog. The own Paperless client, inbox and settings of `app-android` are removed.
5. **The core tests on an emulator in CI,** so that a gap shows before a release.

## 2. Sync between instances (#293)

The roles, joining, writing from a copy and the desktop app are done; the ADR describes them.

**Later:** states as deltas, less data on a phone, a storage mailbox (folder, WebDAV, S3), WebRTC.

## 3. Receipt scanner (#358)

Done in the desktop app (photos, camera on Linux, network scanners over eSCL) and in the Android app
(camera, photos), both with `packages/scan`. Later: suggest amount and date from the text without AI.

## 4. Backlog

#295 (a host-installed Claude Code from the Flatpak), #159, #158 (objections, receipts through ERiC),
#63 to #66 (ELSTER mailbox and data retrieval), #55 (ARM), #61 (edition badges), #92, #161.
