# PR 6 — the ELSTER tools become catalog actions

Issue #304, step 2c, PR 6: delete the 23 hand-written MCP tools in
`app/src/frontends/mcp/tools/elster.ts` and expose the catalog actions instead.

## The mapping

### Reused — the action already exists, the tool becomes it

| Old tool | New action | Note |
|---|---|---|
| `elster_euer_report` | `euer_report` | the action already calls `euerReportByTransactions` |
| `elster_uste_report` | `uste_report` | `requiresCapability: vatReturn` moves onto the action |
| `elster_gewst_report` | `gewst_report` | `requiresCapability: tradeTax` moves onto the action |
| `elster_feststellung_datenblatt` | `feststellung_report` | `requiresCapability: taxFiling` already on the action |
| `hinweise_ok` | `mark_hint_done` | the action recomputes the finding first (fingerprint) — a superset |
| `buchung_bestaetigen` | `confirm_classification` | the action refuses a hand-rebooked booking — a superset |
| `buchung_aufteilen` | `save_split` + `unassign_split` | the action has `despiteFiling` + `decidedBy` |
| `projekt_zuordnen` | `assign_project` + `unassign_project` | the action takes a null project + a rule |
| `record_classification` | `record_classification_decision` + `remove_classification_decision` | the tool's `remove: true` branch is the second action |
| `erstattung_entscheiden` (loesen) | `resolve_refund` | the action already exists |

### New — the action does not exist yet

| Old tool | New action | Effects |
|---|---|---|
| `elster_explain_figure` | `explain_figure` | read |
| `frei_verfuegbar` | `calculate_available_funds` | read |
| `hinweise_list` | `list_findings` | read |
| `buchungen_zu_pruefen` | `list_bookings_to_review` | read |
| `erstattungen_list` | `list_refunds` | read |
| `erstattung_entscheiden` (ja) | `link_refund` | external |
| `erstattung_entscheiden` (nein) | `reject_refund_candidate` | local |
| `aufteilungen_list` | `list_splits` | read |
| `projekt_ergebnis` | `show_project_result` | read |
| `laufende_kosten_list` | `list_recurring_costs` | read |
| `laufende_kosten_entscheiden` | `decide_recurring_cost` | local |
| `elster_stammdaten` | `read_master_data` | read, `requiresCapability: taxFiling` |
| `elster_cross_checks` | `compute_cross_checks` | read, `requiresCapability: taxFiling` |
| `elster_decision_log` | `read_decision_log` | read |
| `elster_period_status` | `read_period_status` | read, `requiresCapability: taxFiling` |

## The steps

1. `refactor(core)`: the logic the tools did themselves moves to the core —
   `src/core/actions/elster/elster-views.ts` (the entity resolution + the presenter wrappers).
2. `feat(mcp)`: the new catalog actions in `src/core/commands/catalog/elster-actions.ts`, the
   tool file deleted, `GROUP_REGISTRARS.elster` → `noHandWrittenTools`, the name tables cleaned,
   the parity rows rewritten, the docs and prompts updated, the tests added.

## The guards that must not change

- tier: the seven autonomous writes stay autonomous (they change no figure of a filed return and
  transmit nothing). `erstattung_entscheiden` was autonomous → `link_refund` /
  `reject_refund_candidate` stay autonomous.
- effects: `external` for the tools that read the enriched booking list (Paperless is HTTP),
  `local` for the pure ledger writes.
- `requiresCapability`: `elster_uste_report` → vatReturn, `elster_gewst_report` → tradeTax,
  `elster_feststellung_datenblatt` / `elster_stammdaten` / `elster_cross_checks` /
  `elster_period_status` → taxFiling.
- `personOnly`: none of the 23 was person-only. None of them transmits to ELSTER, signs or locks.
- destructive / idempotent: as the hand-written tool's annotations said.
- precondition (`expectedRowHash`): none of the 23 had one.

## Left for PR 7

Nothing of the 23 queues a submission or a bank approval. `request_submission` and
`assistant_await_approval` are not in `tools/elster.ts` — they live in the filing group, which
PR 7 decides.
