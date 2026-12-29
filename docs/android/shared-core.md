# The shared core on Android

Question: can the phone run the code of the desktop app instead of its own? Measured on 2026-12-25 on
an emulator (x86_64, Android 16, debug build) with gjsify 0.64.75. No phone was used.

## Result

The core runs. The sources of `app/src/core` and `packages/*` open the SQLite ledger, compute the
overview and the tax forms, pair two devices over mutual TLS, exchange the books and encrypt the ELSTER
PIN for the main device. 2679 of the desktop's 3342 tests run on the emulator, and all pass. The others
are left out for a reason that [left-out.ts](../../app-android/device-tests/left-out.ts) names: no ERiC,
no agents, no command line, no web server on a phone.

What CI does not cover: a real phone and an ARM processor. Both were tried by hand with 0.2.0 on Android 17. How the app is released is in [release.md](release.md).

## Run the tests

With one emulator or phone connected (`ANDROID_SERIAL` names it when there are several):

```sh
cd app-android
npm run test:device                  # all, about three minutes with the build
npm run test:device -- unit/vault    # those whose path contains this
```

They are an app of their own beside the real one. A new test in `app/tests/test.mts` runs here too,
unless a rule in `left-out.ts` matches it.

The window is not part of them. `npm run test:start` (an emulator only: it removes the app first) starts the
real app, goes from the welcome to the demo and saves a check sheet there. The CI runs both.

## How it is built

`app-android/shared-core.ts` holds the build settings, `app-android/app/platform` what has to exist
before the first module of the core runs.

- gjsify maps `node:fs` to a small bridge on NativeScript and `net`, `tls`, `dgram`, `zlib` to nothing.
  The app has the real GLib/Gio on the phone (`@gjsify/gi-runtime-android`, `-tls`), so the build
  points these names at gjsify's normal Gio-based modules through its `aliases` option, with
  `giReal: ["Gio", "GLib", "GioUnix"]`.
- `node:sqlite` needs `@gjsify/native-sqlite-bridge` and `androidx.sqlite:sqlite-bundled`.
- Vite writes `{}` for `process.env` **and** for `globalThis.process.env` in an app build. With only one of
  them corrected, parts of the code see another environment, without an error.
- One file (`codeSplitting: false`): with chunks, core modules run before the setup.
- Android starts an app in `/`. GLib is told the app's own directory, or relative paths lead nowhere.

## What the phone's JavaScript engine lacks

NativeScript's V8 is built without ICU, and `toLocaleString('de-DE')` ignores its arguments without an
error: an amount would read `1234.5` instead of `1.234,50`.

- **Numbers and dates** come from Android's own ICU (`platform/intl.ts`). An option nobody translated is
  refused, not ignored. One known difference: English times read `9:04 AM`, not `09:04 AM`.
- **Sorting** German and English texts is done in JavaScript (`platform/latin-order.ts`), tested against
  Node's `Intl.Collator`; other characters go to Android's collator. Through Java alone, sorting 2000 names
  took about 5 seconds in a debug build, now 0.07.
- **`\p{L}`** does not compile. `unicode-classes.ts` writes such literals out at build time, so the core
  must not put them into a text for `new RegExp`.
- **`Response`** turns a stream into the text `[object ReadableStream]`, also without an error, and
  `crypto.subtle` is incomplete. `platform/web.ts` replaces both.
- There is no `Intl` object. Nothing in the core uses it.
- **`fetch`** sends a text and nothing else: a `Uint8Array` or a form arrives empty, without an error, and an
  answer has no `body`. `platform/requests.ts` and `platform/blob.ts` send bytes and files as they are, and
  `device-tests/http.test.ts` checks it. The desktop's tests with `node:http` do not run on a phone, so a new
  kind of request needs a case there.
- **Addresses without https** are refused by Android unless the manifest allows them. It does: a network
  scanner speaks plain HTTP. The settings warn beside the address of a Paperless without https.

## The desktop's window

The app starts `MainWindow` of the desktop with all its views (`app-android/app/start.ts`). The Blueprint
templates and the TypeScript are the same files; GTK and Adwaita come from `@gjsify/adwaita-nativescript`
and are drawn with Android's own views. A widget or a layout rule that is missing is added in gjsify, not
worked around here.

A few files of the window have a version for the phone. The list is `OWN` in
[vite.config.ts](../../app-android/vite.config.ts), the files are in `app-android/app/platform`:

| Desktop | On the phone |
|---|---|
| read worker (`read/channel.ts`) | the same queries on the main thread; there is no worker with SQLite |
| what is painted with Cairo (`widgets/drawing.ts`): charts, the corners of a scan | Android's canvas, with the same painting code |
| the page of a PDF file, drawn with Cairo and Pango (`packages/invoice-pdf/src/sheet-cairo.ts`) | `PdfDocument` of Android (`platform/pdf-sheet.ts`, set in `shared-core.ts`); the layout is the same code, the letters are Roboto |
| symbolic icons from the icon theme (`icons.ts`) | the same icons from `@gjsify/adwaita-icons`, collected at build time (`app-android/icons.ts`) |
| restart into demo or own data (`restart.ts`) | the activity starts anew |
| nightly backup in a process of its own (`background-backup.ts`) | in the app's process |
| camera (`scan/camera.ts`) | the camera app of the phone takes the photo, for a receipt and for a pairing code; that needs no permission |
| scan worker (`scan/channel.ts`) | a worker of NativeScript with the same steps (`scan/api.ts`), Android's picture decoders and its own way to send bytes (`app-android/app/scan`) |
| assistant panel (`lotsman-panel.ts`) | not offered (`start.ts`); an agent needs a program on the device |
| device node, a process of its own (`device-node.ts`) | in the app's process, so other devices reach the phone only while the app is open |
| device keys, a file only its owner reads | the file is sealed with a key in the Android keystore (`platform/device-keys.ts`) |
| backup folder of one's choice | not offered: `start.ts` takes it away with `limitAbilities`, a view asks `can(…)` |

Opening and choosing files goes through Android's own dialogs (`platform/files.ts`).

Rules that hold for the window's code because it runs on the phone too:

- No top-level `await` before `Application.run`, and `activate` adds a window at once. Android ends an
  app whose window takes too long.
- A field or method of a widget class must not have the name of a member of NativeScript's `View`
  (`_context`, `_onLoaded`, `parent`). Nothing reports the clash.
- The demo data is copied out of `app/demo` before a build (`npm run sync:demo`), and once more into the
  app's documents at the start, because an update replaces the app's files.
- A worker of NativeScript has no GObject engine: a module in it that imports GLib keeps it from starting, and
  nothing says so. `plainWorkers` (`app-android/shared-core.ts`) stops the build instead.

No version of the Android app has been released.
