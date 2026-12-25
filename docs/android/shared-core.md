# The shared core on Android

Question: can the phone run the code of the desktop app instead of its own? Measured on 2026-12-25 on
an emulator (x86_64, Android 16, debug build) with gjsify 0.64.75. No phone was used.

## Result

The core runs. The sources of `app/src/core` and `packages/*` open the SQLite ledger, compute the
overview and the tax forms, pair two devices over mutual TLS, exchange the books and encrypt the ELSTER
PIN for the main device. 2679 of the desktop's 3342 tests run on the emulator, and all pass. The others
are left out for a reason that [left-out.ts](../../app-android/device-tests/left-out.ts) names: no ERiC,
no agents, no command line, no web server, no PDF output on a phone.

What is not covered: a real phone, an ARM processor, a release build.

## Run the tests

With one emulator or phone connected (`ANDROID_SERIAL` names it when there are several):

```sh
cd app-android
npm run test:device                  # all, about three minutes with the build
npm run test:device -- unit/vault    # those whose path contains this
```

They are an app of their own beside the real one. A new test in `app/tests/test.mts` runs here too,
unless a rule in `left-out.ts` matches it.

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

## The desktop's window

`MainWindow` with all views bundles for Android. By name, 37 of the 127 GTK, Adwaita and Gdk members it
uses are absent from `@gjsify/adwaita-nativescript`, among them `Gtk.Picture`, `Gtk.UriLauncher`,
`Gtk.FileLauncher`, `Gtk.EventControllerFocus`, `Gtk.ListBoxRow`, `Gtk.SizeGroup`, `Gdk.Texture`; some of
the 37 are only types. Before the first view, `GObject.type_ensure` refuses a widget nobody has
constructed yet; past that, `SwitcherShellWidget` of `@gjsify/adwaita-app` is refused because its
template is GTK XML and not the form the port takes. So the window does not open yet. The list of missing widgets by Blueprint is in [target-gap.md](target-gap.md).

The trial that showed this is no longer in the tree; its entry file and settings are in commit
`7cba593e` (`app-android/app/probe/window.ts`, `vite.probe.config.ts`).
