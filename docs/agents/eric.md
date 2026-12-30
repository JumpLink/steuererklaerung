# ERiC: validation and submission

Moved out of AGENTS.md. The one rule that stays there: ERiC is never committed to this repo.

- ERiC is the tax authority's native lib: **proprietary + version-expiring** → NEVER committed
  to this repo, even encrypted (git-secret is wrong for it — see
  [`packages/eric/README.md`](packages/eric/README.md)). The repo holds only our wrapper
  (`packages/eric/src` — Vala binding + koffi).
- The vendor licence (§ 4 (1)) allows shipping ERiC together with our own software as one
  product. Official release builds do: the release pipeline fetches a slim ERiC 44.3.6.0 from a
  private repo (secret `ERIC_DEPLOY_KEY`, a read-only deploy key; without it the build has no
  ERiC) and `app/dev/ship-eric.ts` adds it to the payload at `lib/steuererklaerung/eric/<platform>/`. Nothing of ERiC is ever in
  THIS repo. Forks and self-builds keep working with their own ERiC (`ERIC_HOME`). Sublicensing and
  passing the right on to third parties stay forbidden (§ 4 (3)); the app shows the
  Datenschutzschreiben before the first send (§ 5) and points at the local log files (§ 15).
  Lookup order: `ERIC_HOME`, bundled copy, per-user data dir. The slim runtime
  (`packages/eric/src/platform.ts`) has tax years ≥ 2024 only.
- **Setup:** download ERiC (developer registration at elster.de) into
  the per-user data dir via `setup_eric` (or point `ERIC_HOME` at a runtime); build our GJS
  binding once with `gjsify run -w @steuererklaerung/eric build:meson` (needs `meson`/`valac`,
  NOT ERiC → gitignored `packages/eric/prebuilds/`). The binding dlopens ERiC by absolute path
  (`eric-shim.c`), so no `LD_LIBRARY_PATH` is needed.
- **ERiC is OPTIONAL** — everything except validate/submit works without it, and the
  loader degrades to an actionable message (no GI crash). Schemas/examples ship under
  `app/elster/ERiC-*` (gitignored); `app/elster/README.md` documents the local layout.

## Flathub build: user-provided ERiC in the sandbox (#172)

The Flathub build ships no ERiC and no Hersteller-ID (licence § 4). It does ship our GJS binding
(`libsteuereric.so` + typelib, built by the `steuererklaerung` module through `meson`; no ERiC is
needed to build it), otherwise a user-provided ERiC could never be loaded. The CI job `flatpak`
asserts that the binding is in the build and that no `libericapi*` is. Then it installs the app and
runs `app/dev/eric-flatpak-check.sh` in the real sandbox, with a stand-in library of our own
(`app/dev/eric-standin/standin.c`), because ERiC may not be in CI. Status of the checklist:

| Checkpoint | Evidence |
|---|---|
| Binding is in the ERiC-less Flatpak | CI step "The build carries the ERiC binding" |
| No ERiC → "not available", no crash, the XML is still written | the check in the sandbox; `eric-sandbox.test.ts` |
| JAR in the data folder of the app (`~/.var/app/<id>/data/steuererklaerung/downloads`), unpacked by `setup_eric` | the check in the sandbox |
| `ERIC_HOME` via `flatpak override --user --env=ERIC_HOME=… --filesystem=…` | the check in the sandbox |
| Folder chosen in the app: libraries and plugins load through the document portal (`/run/user/…/doc/…`), logs go to the data folder | the check in the sandbox, with the path `flatpak document-export` gives; the file chooser itself is not part of it |
| Own Hersteller-ID used; a placeholder blocks before ERiC | `submit.test.ts` (`hasPlaceholderHerstellerId`, readiness blocker) |
| The privacy dialog comes before the first submission | `privacy-ack.test.ts` |

A stand-in shows that the libraries, the plugins and the log file work from each of these places. What the
real ERiC says about a return is checked outside the sandbox (`app/dev/eric-demo-check.sh`).
