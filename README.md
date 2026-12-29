# Steuererklärung

A native GNOME application that computes the annual profit statement (EÜR), the VAT
pre-return (USt-VA) and income tax from your own bank transactions and receipts, and submits
the finished return to ELSTER through **ERiC**.

It exists because Linux has no serious tax software. The official ElsterFormular was
Windows-only and was discontinued. What remains is the browser portal *Mein ELSTER*, where
you type numbers in by hand with no bookkeeping underneath. This project tries to cover the
whole path from bank transaction to filed return on your own machine.

> **Early version (0.x).** Steuererklärung is open source and started as a tool for the
> maintainer's own tax returns; so far it has only been tested on those. The maintainer is not
> a tax adviser: the tax rules were worked out from the cited legal sources with the help of AI,
> and most of the code is vibe-coded (see [Transparency](#transparency-how-this-is-made)). Expect
> mistakes and check every return before you send it. If something is wrong or your case is
> missing, please [open an issue](https://github.com/JumpLink/steuererklaerung/issues): the app
> gets better through its users' feedback.

![Overview](docs/screenshots/01-uebersicht.png)

| | |
|---|---|
| ![Tax return](docs/screenshots/09-steuererklaerung.png) | ![Anlage EÜR](docs/screenshots/10-euer.png) |
| ![Receipt inbox](docs/screenshots/02-beleg-eingang.png) | ![Reports](docs/screenshots/08-auswertungen.png) |

All screenshots use the bundled demo entity: an invented company with invented numbers.
The app follows your system language — English and German, with the official German tax
terms kept in both. A [screen-by-screen tour](docs/app/README.md) shows every view in German.

## Who it is for

Freelancers, small businesses and private individuals in Germany who prepare their own tax
returns, including English speakers who file via ELSTER. Without the tax returns, the app
also works as plain bookkeeping (receipts, bank transactions, invoices), outside Germany
too as long as you keep your books in euros. The interface speaks English and
German; the tax logic follows German law, so the official terms stay German in both. This
README glosses them where needed.

## Features

One core, four interfaces: the logic lives in shared actions, and the CLI, the app, the
web UI and the MCP server are thin adapters on top.

- **Native app** (GTK 4 + libadwaita): overview, receipt inbox, transactions, invoices,
  time tracking, contacts, reports, tax, accounts, settings.
- **CLI** (`steuer`): 23 command groups, most read commands print JSON. Everything works
  here first, including filing.
- **Web UI** (`steuer web`, local only, 127.0.0.1): the window of the app in a browser. Submitting to ELSTER, credentials and approvals stay in the app itself. It opens only with the address the terminal prints.
- **Android app** (from version 0.2.0, an APK on the
  [release page](https://github.com/JumpLink/steuererklaerung/releases)): the window of the app on a phone, with a
  receipt scanner. Pair it with the app on your computer, or use it alone. ELSTER runs only on the computer.
- **AI assistant** (optional, off by default): answers questions about your books and enters things
  for you, with the agent you already have or with OpenCode. What it looks up goes to the provider
  you choose: [docs/app/ki-und-mcp.md](docs/app/ki-und-mcp.md).
- **MCP server** (`steuer mcp`): lets an AI assistant search and tag receipts. Read-only by
  default; write tools are an opt-in setting.

**Taxes.** Anlage EÜR (income-surplus statement, § 4 (3) EStG, driven by transactions),
USt-VA and annual VAT return, trade tax (GewSt 1 A), separate and uniform assessment for
partnerships, private income tax (employment income, deductions, § 35a household services,
§ 24b, childcare). Also an asset register with straight-line depreciation (AfA), private
use shares, business cessation, reverse charge (§ 13b) and cross-checks between forms.

**Receipts.** A built-in document store or **Paperless-ngx**, chosen per entity. Receipts
are linked to transactions, and missing receipts for claimed input VAT show up as a to-do
list. Invoice fields are read straight out of an e-invoice (ZUGFeRD/XRechnung), without any
AI call.

**Banking.** Qonto API (optional), FinTS/HBCI, CAMT.052/053 files from any bank, PayPal and
Amazon exports for enrichment. Everything lands in a local store (NDJSON + SQLite).

**Invoicing.** Outgoing invoices via Qonto or fully self-hosted: draft, finalise, PDF per
DIN 5008 with SEPA QR code, XRechnung XML, cancellation. Recurring invoices with reminders.

**Filing.** Review PDF and ERiC XML per form, ERiC validation, immutable filing snapshots,
a fingerprint-bound approval gate, test submission before the real one.

The full command reference is in [`app/README.md`](app/README.md) (German).

## Requirements

A current Linux with GNOME libraries, all taken from your distribution:

- gjs 1.86 or newer (Fedora 43+, Ubuntu 25.10+)
- GTK 4 and libadwaita for the native app
- libsoup3, json-glib, gnutls, libnghttp2
- libsqlite3 (sqlite-libs on Fedora, libsqlite3-0 on Debian/Ubuntu)
- pango and cairo
- blueprint-compiler, only to build the app UI
- optional: libsecret (ELSTER PIN in the keyring), poppler-glib (receipt preview)

On Fedora:

```bash
sudo dnf install gjs gtk4 libadwaita libsoup3 json-glib gnutls libnghttp2 \
                 sqlite-libs pango cairo blueprint-compiler
```

## Install and build

The toolchain is [**gjsify**](https://github.com/gjsify/gjsify): TypeScript is built for
GJS and runs there, not on Node. **Never run `npm install`.** This is a gjsify workspace and
npm prunes the dependencies gjsify manages.

```bash
npm install -g @gjsify/cli   # once: bootstrap the toolchain, the only npm call
gjsify install               # dependencies from gjsify-lock.json
gjsify run build             # build CLI, app and web UI
```

Then run from `app/`:

```bash
cd app
gjsify run start --help        # the CLI
gjsify run start:app           # the native app
gjsify run start web           # the web UI; open the address it prints
gjsify run start mcp           # the MCP server (stdio)
```

The CLI calls itself `steuer` in its help and in the docs. No installed command of that
name exists yet; `gjsify run start` stands in for it.

### Try the demo

The repo ships a complete invented company, *Fischer & Weber GbR*, with a second private
entity, transactions, receipts and invoices. `--demo` (or `STEUER_DEMO=1`) switches every
interface to it without touching real data:

```bash
cd app
gjsify run start --demo demo seed     # create the demo data (idempotent)
STEUER_DEMO=1 gjsify run start:app    # the app on the demo data
```

### Your own data

All configuration lives in one file, `steuererklaerung.json`: entities, tax numbers,
accounts, receipt sources, invoicing backend. It is gitignored and never leaves your
machine. Start from [`app/steuererklaerung.example.json`](app/steuererklaerung.example.json):

```bash
cp app/steuererklaerung.example.json app/steuererklaerung.json
cp app/.env.example app/.env          # credentials for bank, document store, LLM
cd app && gjsify run start config validate
```

An older `buchhaltung.json` (the project's previous name) is still read, with a notice.

### Optional integrations

Qonto (bank and invoicing) and Paperless-ngx (documents) are optional. Without them, use
CAMT/FinTS imports and the built-in document store.

## ERiC: bring your own binary

Submission and the official plausibility check use **ERiC** (ELSTER Rich Client), the native
library from the Bavarian tax authority.

> **ERiC is proprietary and is not checked into this repo.** The vendor licence (§ 4 (1))
> allows shipping it together with our own software as one product, but forbids sublicensing
> and passing the right on (§ 4 (3)). The source repo holds only our own wrapper
> ([`packages/eric`](packages/eric/README.md)): no ERiC source, no binaries, no schemas.
> Official release builds bundle a slim ERiC 44.3.6.0 (Linux, Windows, macOS), which the release
> pipeline fetches from a private repo. Release builds also carry the app's own 5-digit ELSTER
> Hersteller-ID (written from a build secret): the identifier that marks submissions on the wire
> as this software. It never appears in the source repo; your own free identifier (ELSTER
> developer area) in the settings overrides it. The Flathub build carries neither ERiC nor this
> identifier: export the return as XML and upload it in *Mein ELSTER*. Neither ERiC nor
> this identifier may be extracted from the release bundles for use by other software:
> redistribution belongs to this one product (§ 4 (1)), passing either on is forbidden
> (§ 4 (3)), and ELSTER can block the identifier on violation (§ 9). The app shows the tax
> authority's Datenschutzschreiben and asks for your acknowledgement before the first send.

Forks and self-builds provide ERiC themselves (developer registration in the
[ELSTER developer area](https://www.elster.de/eportal/infoseite/entwickler), accepting the
licence). Run `steuererklaerung setup_eric` after putting the JAR for your platform into the
app's `downloads` directory, or point `ERIC_HOME` at an existing install. The bundled runtime
covers tax years 2024 and later; for older years point `ERIC_HOME` at a full ERiC. The search
order is `ERIC_HOME`, then the bundled copy, then the per-user install.

```bash
export ERIC_HOME=/path/to/eric/runtime           # contains lib/libericapi.so (dll/ericapi.dll on Windows)
gjsify run -w @steuererklaerung/eric build:meson # Linux/GJS only: compile our binding once
```

**Without ERiC everything works except validation and submission**: computing, reports,
receipts, invoices, XML and review PDF. The loader tells you what is missing instead of
crashing. You can also upload the generated XML to *Mein ELSTER* by hand. Details:
[`app/docs/eric-license-considerations.md`](app/docs/eric-license-considerations.md).

## Maturity

The app does not cover every case. It was built and tried on a dissolved partnership (GbR), a
sole proprietorship and private income tax cases; anything else is untested. Every figure can
be expanded down to single transactions (`steuererklaerung explain_figure`). The native app is marked as a preview: reading and reviewing work
everywhere, writing in few places, and filing itself runs through the CLI.

### Transparency: how this is made

The project is developed largely through vibe coding. The code is written with AI coding
agents; the maintainer directs the work and reviews the results. Most lines are not
hand-written. Where that AI work is involved, sorted roughly: the application runtime and
CLI (`app/src/`), the GJS bindings (`packages/`), the test suite, the documentation (this
README included), and the distribution packaging (Flatpak manifest, metainfo, CI). The
screenshots come from real app runs, not AI-generated images.

Every tax rule the app uses links to its legal source in
[`docs/references/tax-sources.md`](docs/references/tax-sources.md). This is not tax advice
and comes without warranty (see the [AGPL](LICENSE)): check your return before you send it.

### Disclaimer

This software is not tax advice and does not replace it. No guarantee is given for the
correctness of computed values. Whoever submits a return is responsible for its content.
Only ELSTER's validation and the tax office's assessment are binding.

## Further reading

- [`CONTRIBUTING.md`](CONTRIBUTING.md): how to contribute
- [`docs/`](docs/README.md): tax workflow, deadlines, and the cited references (German)
- [`docs/app/README.md`](docs/app/README.md): the app, view by view
- [`app/README.md`](app/README.md): full command reference and configuration
- [`AGENTS.md`](AGENTS.md): working rules for humans and AI agents

## License

[AGPL-3.0-or-later](LICENSE) © Pascal Garber.

The app is AGPL. The reusable packages under `packages/*` are
[LGPL-3.0-or-later](packages/eric/LICENSE), each with its own licence text.

You may use, modify and share it freely. The AGPL adds one condition to the GPL: if you
offer this program **as a network service**, you must give that service's users the source
of your version. Running it locally for yourself adds no obligation.

The wrapper in `packages/eric` is our own code; **ERiC itself is not shipped**. Dependencies
with other licences that get pulled into a build: `lib-fints` (LGPL-2.1-or-later), the
Adwaita icons (LGPL-3.0-or-later / CC-BY-SA-3.0) and Adwaita Sans (OFL-1.1) in the web UI. Whoever distributes a bundled artefact must meet their terms.
