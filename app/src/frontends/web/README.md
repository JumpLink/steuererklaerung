# The web server

`steuer web` serves a page and answers it. Who may ask is decided in front of every route: `guard.ts` (only the
server's own pages) and `session-token.ts` (only with the token of this start).

- **`client/`** is the page of today, with routes of its own (`*-routes.ts`).
- **`window/`** is the way of the desktop's window to the core, for the day it runs in the browser: the same reads and
  actions by name, `POST /api/window/read/<name>` and `POST /api/window/action/<name>`.

## What a browser may ask for

- **Reads** are listed in `window/reads.ts` with their arguments. A new read of the window does not compile without its
  line. An entity crosses as its id; the server uses the entity as it knows it.
- **Actions** are listed in `window/actions.ts`. An action that is the person's alone (`personOnly`) never goes there,
  and no input may name a path of the server. `tests/unit/web/window.test.ts` holds both rules and fails for an action
  the window calls and nobody decided about.
- **No read may tell a token, a password or a PIN.** The same test asks for every one of them and looks.
