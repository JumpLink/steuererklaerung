# 2. All AI features go through lotsman and the bundled opencode

- Status: **Accepted**; implemented except for the probe of step 2 (see the amendments of 2026-12-26 and 2026-12-30)
- Date: 2026-10-10
- Deciders: Pascal Garber
- Related: [AI jobs study](../architecture/ai-jobs-study.md),
  [ADR 0001](0001-country-modules-and-per-entity-tax-switch.md),
  [lotsman ADR 0001: lotsman as an embeddable widget](https://github.com/JumpLink/lotsman/blob/main/docs/adr/0001-lotsman-as-an-embeddable-widget.md),
  [lotsman ADR 0004: a headless job API](https://github.com/JumpLink/lotsman/blob/main/docs/adr/0004-headless-job-api.md)

## Context

The app calls a language model in five places: invoice extraction, metadata review and
document-type classification (one-shot jobs over OCR text), plus the assistant chat in a
one-shot and an agentic form. Two providers exist, the Claude Agent SDK and Scaleway, chosen by
`LLM_PROVIDER`. The agentic chat imports the Claude Agent SDK directly and bypasses the
`LLMProvider` port. The SDK does not resolve under GJS, so those paths run on Node only.

The one-shot jobs parse the model's JSON leniently and cast it to a type; nothing validates it.
Their prompts hard-code German VAT rates, § 13b and a German category list.

[lotsman](https://github.com/JumpLink/lotsman) is an ACP client that starts coding agents as
subprocesses. It stays a standalone app that keeps growing, and it will also ship LGPL packages
(`@lotsman/core`, `@lotsman/widget`) so other GTK apps can embed it. A probe showed that opencode
2.0.25 honours the MCP servers a client passes in ACP `session/new`, so this app can hand its own
`steuer mcp` tools to a bundled opencode without touching the user's global configuration.

## Decision

- **One login for every AI feature.** The user connects one provider once, in the embedded lotsman
  widget, and the chat and every one-shot job use it.
- **Chat:** the assistant becomes the `@lotsman/widget` chat with a bundled opencode. The app
  passes `steuer mcp` through `session/new` `mcpServers`; the in-process tools move to MCP tools.
- **One-shot jobs** stay behind the `LLMProvider` port. A new `OpencodeProvider` runs them through
  lotsman's headless job API (`runJob`) against the same agent, data directory and login as the
  widget. The answer is the agent's final ACP message, read as JSON and validated by this app's
  Zod schema (amended 2026-10-11, see below).
- **The Claude Agent SDK goes completely**: `ClaudeAgentProvider`, `chat-agent.ts` and the
  optional dependency.
- **Scaleway** as a separate direct provider goes too if opencode can connect it as a provider
  (verified in step 2); otherwise it stays as the one exception. **"No AI" stays**: every feature
  keeps its non-AI path (`app/dev/ai-boundary.allow.json`).
- **Validated output:** every job validates the model's answer with a Zod schema and rejects it
  otherwise. Prompts, VAT rates and category lists come from the country module (ADR 0001).
- **Privacy:** receipt data and tax figures only go to a provider the user connected. Free hosted
  defaults are refused through a model allow-list in the job API.
  (Amended 2026-10-22: the rule narrows models, not providers. The widget offers to connect every
  provider lotsman supports — `providerOnboarding: true` — and `denyFreeHostedModels` still refuses
  free hosted models from any of them.)
  (Amended again 2026-10-22, issue #95: the interactive pane no longer refuses a free hosted model.
  It passes no policy, so lotsman's warning card shows while one is selected and the person decides —
  free models must work "to try it out". Unattended jobs keep `denyFreeHostedModels`: nobody is
  there to read a card.)
- **History:** conversation history lives in this app's data directory, readable only by the user,
  is included in the app's backups, and can be deleted in Settings.
- **UI:** lotsman's current interface is a proof of concept, and so was this app's old assistant
  panel. The widget gets a fresh design (GNOME HIG, libadwaita), agreed with screenshots before it
  is built. The lotsman app then uses the same widget.

## Order of work

1. **Implemented (2026-10-11):** Zod-validated output for the three one-shot jobs, for every
   provider (`completeJson` in `clients/llm/index.ts`). Since 2026-12-30 the
   prompt and the lists for German books (`core/countries/de/receipt-fields.ts`) come from the German
   country module and are enforced: an answer outside a list leaves the field empty.
2. **Planned, not implemented:** probe how often the final-text JSON of the three jobs comes back
   malformed (lotsman ADR 0004, its step 2) and
   whether opencode can connect Scaleway; scratch HOME, demo text only, a user-connected model.
3. **Planned, not implemented (in lotsman):** injectable paths and settings, `@lotsman/core`,
   `mcpServers` plumbing, the headless job API with deny-all permissions, a connected check and
   the model allow-list.
4. **Implemented (2026-10-11), except the connected check:** `OpencodeProvider` and
   `LLM_PROVIDER=opencode` run the three jobs through `runJob`. Planned: engine status reports
   whether a provider is connected.
5. **Planned, not implemented (in lotsman):** the widget design, then `@lotsman/widget` with inline
   provider onboarding; the lotsman app moves onto it.
6. **Planned, not implemented:** the chat moves to the widget plus `steuer mcp`; the intake
   proposals flow gets an MCP tool with an approval step in the app.
7. **Planned, not implemented:** opencode becomes the default; the Claude Agent SDK and its
   provider are removed, with a migration note for users of the Claude CLI login.

## Consequences

- The app depends on lotsman's packages and is meant to bundle opencode in a future Flatpak
  (planned, not built yet; packaging today is deb/rpm); opencode's version is pinned through
  lotsman's agent catalog. opencode announces a v2 API, so the job API in lotsman is
  the one place that absorbs its changes.
- Every AI path runs under GJS; the Node-only Claude path disappears.
- Until step 7 the existing providers keep working unchanged.
- A model answer that fails validation is an error the user sees, never a silently cast value.

## Amendment 2026-10-11: final ACP text instead of `json_schema`

[lotsman ADR 0004](https://github.com/JumpLink/lotsman/blob/main/docs/adr/0004-headless-job-api.md)
decides the transport of the headless job API, and it is not the one named above.

- **The answer is the final message, not `opencode serve` structured output.** `runJob<T>` runs one
  ACP turn and reads the agent's last message after `end_turn`: either the whole trimmed message is
  one JSON value, or its last ```` ```json ```` block is. `opencode serve` `json_schema` is dropped
  as the primary path: it is a second protocol to one agent, it bypasses lotsman's ACP permission gate
  and model gate, and it ties the job API to opencode.
- **This app validates.** `OpencodeProvider` passes its Zod schema's `parse` as `runJob`'s `parse`,
  and may pass the JSON Schema as `schema` for the prompt instruction. A mismatch is a `JobError`
  of kind `'invalid'`, no JSON at all is `'malformed'`; both reach the user, there is no automatic
  retry. That is the "validated output" bullet above, now enforced at one place.
- **The model allow-list is mandatory.** `modelPolicy` is a required `runJob` option and is checked
  before the prompt; the jobs pass the same policy as the chat. Permissions default to deny-all.
- **The result-sink tool stays the fallback.** If the probe in step 2 shows final-text JSON is not
  rarely malformed, lotsman adds it behind the same `parse`; this app's code does not change.
- **Built.** `runJob` shipped in `@lotsman/core` 0.3.0; `OpencodeProvider` calls it with the
  assistant pane's agent, data directory, login and `LOTSMAN_MODEL_POLICY`. A failure becomes an
  `AiJobError` built from `JobError.kind` alone, so the answer and the parser's complaint are
  never logged.

## Amendment 2026-10-12: which opencode — a setting, bundled by default

The pane and the one-shot jobs share one resolver (`resolveLotsmanAgent`), and it now passes lotsman an
explicit choice `{ id: 'opencode', source }` instead of none, because without one lotsman prefers the
person's own install. `source` is the user setting `aiAgentSource` (`settings.json`): `bundled`
(default; the copy shipped with the app, own isolated config) or `host` (the person's own opencode
with their login and models). The model policy against free hosted models applies to both. If the
chosen copy is missing, lotsman falls back and the app logs its note; with nothing available the pane
shows its no-agent page and a job fails with `no-agent`.

## Amendment 2026-12-26: Lotsman 0.9, limits for every agent, the default

- **`EmbeddedChat` instead of our own pane parts.** Lotsman 0.9 finds the agents, downloads opencode, asks for a
  provider and shows the questions. Our agent search, the download page and its dialog are gone.
- **The person's own agents come first, opencode is the fallback.** This replaces "bundled by default" of
  2026-10-12. The setting `aiAgentSource` is gone; a value in an old `settings.json` is ignored.
- **Every agent has this app's tools and nothing else** (`limits: { tools: 'host-only' }`,
  [lotsman ADR 0062](https://github.com/JumpLink/lotsman/blob/main/docs/adr/0062-a-hosts-limits-for-every-agent.md)):
  no shell, no files, no web, no settings or servers of the person's own.
- **Free hosted models do not answer any more**, in the pane either. This takes back the amendment of 2026-10-22
  (issue #95). opencode refuses its free models once its own tools are taken away, and we do not loosen the limits
  for them. Whoever has no agent downloads opencode and connects a provider first. Jobs keep
  `denyFreeHostedModels`.
- **A chat begun without limits is not continued under them.** It can be read; the pane says so and offers a new chat.
- **Lotsman is the default engine** (`DEFAULT_AI_ENGINE`), and `LLM_PROVIDER` defaults to `opencode` with it, so the
  chat and the jobs share one login. A choice somebody made before stays.
- **Conversations are part of the backups**, as decided under "History". The login is not.

## Amendment 2026-12-30: one way to an AI

- **Step 7 is finished (#96).** The old pane, the providers `claude` and `scaleway`, the setting `aiEngine` and the
  Claude Agent SDK are gone. An `aiEngine` in an old `settings.json` is ignored.
- **`LLM_PROVIDER` can only switch the AI off** (`none`). For `claude` or `scaleway` a job stops and says so: a
  document never goes to another place than the person set.
- **Reading a receipt of the built-in DMS** sent the picture itself to Claude. The agent gets the text now, from the
  scanner or from the PDF. A picture without text is refused, with the scanner named as the way.
- **Connected check (step 4):** done since 0.9, in the settings.
