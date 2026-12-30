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

1. **Real phones.** One run on a Xiaomi (Android 17, ARM) covered the demo, every page, typing, the scanner with a
   chosen picture, pairing over Wi-Fi with a typed code, and working without a connection. Still to try: the camera,
   pairing with it, and the PIN dialog.
2. **Stores.** The app is released as an APK on GitHub and the project page since 0.2.0
   ([android/release.md](android/release.md)). Google Play wants libraries for 16 KB pages (gjsify #2971), F-Droid has
   to accept the prebuilt V8 of NativeScript.

## 2. The web version on the shared code

`steuer web` serves the desktop's window, built for the browser from the same Blueprint templates and the
same TypeScript. GTK and Adwaita come from `@gjsify/adwaita-web`; what is missing there is added in gjsify,
not here. The core stays on the server, and `frontends/web/window` carries the reads and actions of the window
over HTTP. `frontends/web/README.md` says what a browser may do and what not.

**Later:** the receipt scanner with the camera of the browser, dropping files on the window. Which settings
a browser may save is the owner's decision (`frontends/web/README.md`).

## 3. Sync between instances (#293)

The roles, joining, writing from a copy and the desktop app are done; the ADR describes them.

**Later:** states as deltas, less data on a phone, the shared folder over WebDAV or S3 and on
a phone, WebRTC.

## 4. Receipt scanner (#358)

Done in the desktop app (photos, camera on Linux, network scanners over eSCL) and in the Android app
(camera app, photos, network scanners), with one dialog.
The dialog of a receipt offers the amount and the date its text names, without AI (`core/lib/receipt-text.ts`).
A real network scanner was never tried with the phone.

## 5. Open issues, in this order (2026-12-30)

Every open issue was checked against the code; the finished ones are closed. One pull request each:

1. **#96** the old AI engine goes, one way to an AI is left.
2. **#390, #277** the current Lotsman without a second copy of the gjsify modules; tests that do not depend on an
   ERiC on the developer's computer.
3. **#268** the import of an ELSTER protocol without `pdftotext`, so that it works in every package. Done with pdf.js;
   compared with `pdftotext` on sample documents, not yet on a protocol of Mein ELSTER.
4. **#358** amount and date of a scanned receipt suggested from its text, without AI. Done.
5. **#27** what the AI may answer (tax rates, categories) comes from the country module and is enforced. Done.
6. **#274** long blocks of the window measured in CI, and the worst ones removed. Done for long lists; the
   start of the window (about 0.5 s) is left.
7. **#399** the half covered month at the end of the table in a narrow window. Done.
8. **#172** an ERiC the person brings along, loaded inside the Flatpak: with a stand-in library in CI. Done.
9. **#158, #159** documents, messages, objections and requests for more time to the tax office through ERiC. The
   core, the commands and the dialogs under Fristen are done, checked against the schemas. The check with the real
   ERiC and a test transmission need the owner.
10. **#65** the data others reported to the tax administration (wage statement, benefits, insurance): fetched from
    ELSTER and offered for the income tax data. Done with a stand-in for ERiC, checked against the schemas; to try it
    needs the owner's certificate. This covers **#64** (closed).
11. **#63** the ELSTER mailbox (notices as data). It needs a second library of ELSTER ("otto") for the download, and
    every download has to be confirmed within a day. After the owner tried 10.

**#161** (the receipt store of Mein ELSTER) is closed: ERiC has no way to read or write it.

Waiting: **#295** (a Claude Code of the host from the Flatpak) for a transport in Lotsman, **#294** (touch widgets)
for Priel, **#92** (a paid service) for the owner's decision.
