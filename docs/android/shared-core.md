# The shared core on Android

Question: can the phone run the code of the desktop app instead of its own? Measured on 2026-12-25 on
an emulator (x86_64, Android 16, debug build) with gjsify 0.64.75 and the demo data. No phone was used.

## Result

The core runs. The unchanged sources of `app/src/core` and `packages/*` opened the SQLite ledger,
created the demo books and computed the overview with its tax estimate. Two devices in one process
paired over mutual TLS and exchanged the books and later changes.

| Tests, unchanged, on the emulator | Passed |
|---|---|
| Pairing and following the main device (`vault/sync`, `devices/node`) | 18 of 18 |
| Most of the core suite (without ERiC, agents, CLI, web and MCP) | 1025 of 1112 |

The failures of the large run, by cause:

- ERiC and the PDF output (Cairo) are not there on a phone.
- Fixtures and source files that were not copied to the emulator.
- Probably: `vi.stubEnv` changes another `process.env` than the one the core reads. The tests about
  changes on a copy failed in the large run and passed when run on their own. A build with one shared
  `process.env` printed no result; why is open.
- `age-encryption` answers "invalid version line". It protects the ELSTER PIN on its way to the main
  device, so submitting from the phone does not work yet.
- `RegExp` built at run time with `\p{…}` (`dokumentregeln/paperless-erklaerung.ts`).

Not every failure was traced to its cause.

## How it is built

- gjsify maps `node:fs` to a small bridge on NativeScript and `net`, `tls`, `dgram`, `zlib` to nothing.
  The app has the real GLib/Gio on the phone (`@gjsify/gi-runtime-android`, `-tls`), so the build
  points these names at gjsify's normal Gio-based modules through its `aliases` option, with
  `giReal: ["Gio", "GLib", "GioUnix"]`.
- `node:sqlite` needs `@gjsify/native-sqlite-bridge` and `androidx.sqlite:sqlite-bundled`.
- Vite replaces `process.env` by `{}` in an app build; `define` has to point it at the real one.
- One file (`codeSplitting: false`): with chunks, core modules run before the setup.

## What the phone's JavaScript engine lacks

NativeScript's V8 is built without ICU.

- **`Intl` is missing, and `toLocaleString('de-DE')` ignores its arguments without an error:** an
  amount reads `1234.5` instead of `1.234,50`. Nothing with amounts may ship before this is fixed.
- `normalize()` and `localeCompare()` do nothing useful for umlauts.
- A module with `/\p{L}/u` in it does not compile. `app-android/unicode-classes.ts` writes such
  literals out at build time.

## The desktop's window

`MainWindow` with all views bundles for Android. By name, 37 of the 127 GTK, Adwaita and Gdk members it
uses are absent from `@gjsify/adwaita-nativescript`, among them `Gtk.Picture`, `Gtk.UriLauncher`,
`Gtk.FileLauncher`, `Gtk.EventControllerFocus`, `Gtk.ListBoxRow`, `Gtk.SizeGroup`, `Gdk.Texture`; some of
the 37 are only types. Before the first view, `GObject.type_ensure` refuses a widget nobody has
constructed yet; past that, `SwitcherShellWidget` of `@gjsify/adwaita-app` is refused because its
template is GTK XML and not the form the port takes. So the window does not open yet. The list of missing widgets by Blueprint is in [target-gap.md](target-gap.md).
