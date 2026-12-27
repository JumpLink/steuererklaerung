# The window in a browser

`steuer web` serves the window of the desktop app, built for a browser (`gjsify run build:web` → `dist/web`): the
same templates, the same views. `@gjsify/adwaita-web` draws them. The core stays on the server.

- **`server.ts`** starts it, **`page.ts`** serves the page with its content security policy.
- **`guard.ts`** (only the server's own pages) and **`session-token.ts`** (only with the token of this start) stand
  in front of every route.
- **`window/`** is the way between the two: `main.ts` starts the window in the page, `client.ts` asks, `server.ts`
  answers `POST /api/window/read/<name>`, `POST /api/window/action/<name>` and the language catalogue.

Where a browser needs other code, it is a file `x.web.ts` beside `x.ts`; the build takes it by itself. Before you write
one, look whether the piece is missing in `@gjsify/adwaita-web` and belongs there.

## What a browser may ask for

- **Reads** are listed in `window/reads.ts` with their arguments. A new read of the window does not compile without its
  line. An entity crosses as its id; the server uses the entity as it knows it.
- **Actions** are listed in `window/actions.ts`. An action that is the person's alone (`personOnly`) never goes there,
  because a program that has the token could call it as well, and no input may name a path of the server.
  `tests/unit/web/window.test.ts` holds both rules and fails for an action the window calls and nobody decided about.
- **Three settings are the exception** the owner decided on (2026-12-27): `patch_entity_section`, `save_entity_dms` and
  `save_entity_invoicing`, for the tax master data, the receipt store and the invoicing. `window/settings-rules.ts` names
  the open fields; everything else in them is refused. Closed on purpose: the mail account and the address of Paperless,
  because a password kept on the computer is sent there.
- **The views show only what works.** They ask `mayRun(action)` and `can(ability)` of `core/config/abilities.ts`, and
  `main.ts` sets both from the same list the server uses.
- **No read may tell a token, a password or a PIN.** The same test asks for every one of them and looks.
