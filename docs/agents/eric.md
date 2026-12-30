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

## Messages to the tax office (#158, #159)

Documents, messages, requests for more time and objections go through the same ERiC as the returns, in one
envelope of the Verfahren `ElsterNachricht`. A draft lives in the ledger (`tax_office_messages`), so the text and
the files are kept with what ELSTER answered.

| Kind (`TaxOfficeMessage.type`) | ELSTER form | Plugin |
|---|---|---|
| `documents` | Belegnachreichung 24 | `checkElsterNachricht` |
| `message` | SonstigeNachrichten 22 | `checkElsterNachricht` |
| `extension` | Fristverlaengerung 22 | `checkElsterNachricht` |
| `objection` | Einspruch 23 | `checkEinspruch` |
| `objection-supplement` | EinspruchNachtrag 2 | `checkEinspruch` |
| `objection-withdrawal` | EinspruchRuecknahme 2 | `checkEinspruch` |

- **Rules live in one place:** `core/elster/tax-office-message.ts` (codes, limits, what is missing), the XML in
  `tax-office-message-xml.ts`, the path from draft to answer in `core/actions/tax-office-messages.ts`.
- **Who signs:** the person of the income tax return, the only owner of a business, or the partnership itself.
  Where that is not clear the message is refused (`tax-office-sender.ts`), never guessed.
- **Certificate:** ELSTER takes a Belegnachreichung only from an organisation certificate, or from a personal one
  that was registered with the tax ID. The other kinds have no such rule.
- **An objection against the EÜR alone does not exist** (it has no notice of its own); the app says which notice to
  object to.
- **Sending** is for the person only, like a return: a live one needs the PIN, `allowLive` and the fingerprint of
  what was read. Before the call the draft is latched as `submitting`. If the transfer breaks off, only the person
  can say in the app whether it arrived (`settle_tax_office_message`); nothing sends it twice.
- **In the window** (Fristen, group "To the tax office"): `nachricht-form-dialog.ts` writes a draft,
  `nachricht-dialog.ts` shows what goes out and sends it. A letter or notice leads there with "Answer" or "Object". A
  browser writes and checks drafts and sends nothing; from a copy of the books the main device sends.
- **The slim runtime** needs both plugins (`NEEDED_PLUGIN` in `packages/eric/src/platform.ts`). A release built from
  an older one tells the person that the plugin is missing.
- **What was checked:** the XML of 144 sample messages (every kind, tax and sender) against the schemas of ERiC
  44.3.6.0. Not yet: the plugins of the real ERiC and a test transmission; both need the owner.

## Data others reported (#65)

Employers, insurers and agencies report wages, benefits and contributions to the tax administration, and ELSTER
hands them out for the last four years (vorausgefüllte Steuererklärung): Verfahren `ElsterDatenabholung`, DatenArt
`ElsterVaStDaten`, plugin `checkElsterDatenabholung`.

- **Two calls:** ELSTER lists the receipts of a year, then hands out those asked for by id, at most 100 per call. A
  receipt comes encrypted; `decodeData` of `packages/eric` (`EricDekodiereDaten`) opens it with the certificate. Some
  come in ISO-8859-15, so both bindings convert them.
- **Without a test mark:** with one, ELSTER looks into its test accounts, where the person does not exist. The call
  submits nothing and can be repeated; there is nothing to confirm.
- **Certificate:** one that was registered with the tax ID of the person. The income tax settings have none, so the
  one of the only business the person runs alone is offered.
- **Kept** in the ledger (`prefilled_receipts`). ELSTER names a hash per receipt, so an unchanged one is not fetched
  again, and one that ELSTER no longer lists is dropped. Receipts that only say who the person is
  (`VaSt_Pers1` to `VaSt_Pers3`: address, bank account, religion, tax number) are never fetched.
- **Taken over** is only what the person picks, through `save_est_jahr`. `core/elster/prefilled-receipt.ts` proposes the
  wage statement and the benefits, where one field there is one field here. Two jobs with tax class I to V are added
  up; with class VI, or with a tax-free subsidy to the health insurance, it says so and proposes nothing. The other
  receipts are shown.
- **In the window:** settings of the person, wage statement, "Take from reported data…"
  (`gemeldete-daten-dialog.ts`). From a copy of the books the main device asks ELSTER.
- **In code:** `core/elster/prefilled-xml.ts` (the calls), `core/actions/prefilled-data.ts` (the way). The schemas and
  the field lists are in the ERiC documentation under `Datenarten/ElsterDatenabholung`.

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
