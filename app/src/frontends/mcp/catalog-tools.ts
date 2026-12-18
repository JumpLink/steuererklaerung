/**
 * The coverage of the catalog: what the MCP server already does of it (ADR 0006 step 1d-mcp).
 *
 * The catalog (`src/core/commands/catalog/`) is the ONE list of the core writes: named,
 * versioned actions with a zod input, a description for an agent and an `effects` classification.
 * Every MCP tool is a catalog action (issue #304, step 2c): the one protocol tool of the
 * frontend, `assistant_await_approval` in `approvals.ts`, is not a core write and is not counted
 * here as a missing action.
 *
 * Every catalog action is in EXACTLY ONE state:
 *
 *   - `generated` — the server exposes the catalog action AS a tool, named exactly like the action. The tool's schema is the action's zod shape, its
 *     description is the action's description, and its handler runs the action.
 *   - `exempt: '<reason>'` — the action is deliberately NOT exposed. Two reasons are mandatory:
 *
 *     1. **A secret in the input.** The action's schema has a field whose name ends in `pin`,
 *        `password`, `passwort`, `secret`, `token`, `apiKey`/`api_key` or `secretKey`/`secret_key`
 *        (the same rule `redactSecrets` uses, at any depth). Such an action is a credential's
 *        path through an agent: the field would end up in the model provider's request. The check
 *        is DERIVED from the schema, not written by hand, so a new secret field is caught when it
 *        appears.
 *
 *        The action may EXEMPT itself from this one, and only from this one: with
 *        `agentOmitsSecrets` the agent's tool exists and its schema DROPS the secret — so the
 *        agent cannot pass one, and the action takes the secret from a store the person filled.
 *        The person-only rule below is never exemtable.
 *     2. **A person-only write.** The action changes what the assistant or any agent may do,
 *        records the person's own consent, changes where the data or the backups go, or signs and
 *        submits. Only the person may run it — an agent that may change the gate governs itself,
 *        and an agent that may move the backup recipient holds the key to the data. The flag is
 *        the action's own (`personOnly`), and the check is DERIVED from it, like the one above.
 *
 * The coverage is DERIVED, not written by hand: a table of one entry per catalog action could only
 * repeat what the action already says, and it would repeat it wrong the day an action changed. Two
 * facts decide the state, and both are read from the action itself.
 */

import { CATALOG, listCatalogActions } from '../../core/commands/catalog/index.ts';
import {
    agentOmitsSecretsOf,
    isPersonOnly,
    personOnlyReasonOf,
    secretFieldsOf,
} from '../../core/commands/catalog/risks.ts';

/** One catalog action's state. */
export type CatalogCoverage = { state: 'generated' } | { state: 'exempt'; reason: string };

/**
 * Why an action is exempt — the reasons the ACTION carries.
 *
 * An action can carry two of them at once: it is person-only AND its input holds a secret. The
 * reason then says both, because both are why no agent may pass it.
 *
 * The reasons are the action's OWN: a person-only action says why it is one (`personOnlyReason`),
 * and a secret is named by the field that carries it. Both are read from the action, so the reason
 * cannot fall behind the state it explains.
 */
function exemptionReason(actionName: string): string {
    const parts: string[] = [];
    const personOnly = personOnlyReasonOf(actionName);
    if (personOnly) parts.push(personOnly);
    const secret = secretFieldsOf(actionName);
    if (secret.length > 0) {
        parts.push(
            `The input carries ${secret.map((field) => `\`${field}\``).join(', ')} — a secret by name, so it must not travel through an agent.`,
        );
    }
    return parts.join(' ');
}

/**
 * The state of ONE catalog action — derived from the action's own facts.
 *
 * The two exemptions are the two facts the action carries: a secret in its input, and the
 * person-only flag. Everything else is generated.
 */
export function coverageOf(actionName: string): CatalogCoverage {
    if (isPersonOnly(actionName)) {
        return { state: 'exempt', reason: exemptionReason(actionName) };
    }
    // A secret in the input keeps the action away from an agent — UNLESS the action says that
    // the agent's tool drops the secret. Then the agent's tool carries no secret, so there is
    // nothing on the way to the model provider, and the action takes the secret from a store the
    // person filled.
    if (secretFieldsOf(actionName).length > 0 && !agentOmitsSecretsOf(actionName)) {
        return { state: 'exempt', reason: exemptionReason(actionName) };
    }
    return { state: 'generated' };
}

/**
 * The coverage of every catalog action: one entry per action, derived.
 *
 * The keys are the catalog's names. A test asserts that this table and the catalog have the same
 * names — no action may be forgotten, and no entry may point at nothing.
 */
export const CATALOG_COVERAGE: Record<string, CatalogCoverage> = Object.fromEntries(
    listCatalogActions().map((action) => [action.name, coverageOf(action.name)]),
);

/** The catalog actions whose input carries a secret. */
export function secretBearingActions(): string[] {
    return listCatalogActions()
        .map((a) => a.name)
        .filter((name) => secretFieldsOf(name).length > 0)
        .sort();
}

/** The catalog actions that are exposed as a generated tool, by name. */
export function generatedActions(): string[] {
    return Object.entries(CATALOG_COVERAGE)
        .filter(([, coverage]) => coverage.state === 'generated')
        .map(([name]) => name)
        .sort();
}

/** The catalog actions that are deliberately not exposed, by name. */
export function exemptActions(): string[] {
    return Object.entries(CATALOG_COVERAGE)
        .filter(([, coverage]) => coverage.state === 'exempt')
        .map(([name]) => name)
        .sort();
}

/**
 * The catalog actions only the PERSON may run — with the reason the catalog wrote down.
 *
 * The list is DERIVED from the actions' own `personOnly` flag, not written by hand: an action
 * that is flagged person-only is exempt, and one that is not flagged is never exempt for that
 * reason.
 */
export function personOnlyExemptions(): { name: string; reason: string }[] {
    return listCatalogActions()
        .map((action) => action.name)
        .filter((name) => isPersonOnly(name))
        .map((name) => ({ name, reason: personOnlyReasonOf(name) ?? '' }))
        .sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * Whether an action may be exposed as a generated tool.
 *
 * Two things forbid it, and both are DERIVED, so a new catalog action cannot slip past them:
 *
 *   - a **secret** in the input (the field names the core's redaction rule names) — unless the
 *     action says it omits the secrets for an agent (`agentOmitsSecrets`), in which case the
 *     agent's tool carries no secret at all;
 *   - the action being **person-only** — it changes what the assistant may do, records the
 *     person's own consent, changes where the data or the backups go, or signs and submits.
 *
 * Both are the two exemptions {@link coverageOf} knows, so the answer is the coverage's — one
 * place decides, and the others read it.
 */
export function mayBeGenerated(actionName: string): boolean {
    if (!CATALOG[actionName]) return false;
    return coverageOf(actionName).state === 'generated';
}

/**
 * The catalog action a GENERATED tool runs — or `null` when the name is not one.
 *
 * The command layer asks this for every write tool it wraps. For a generated tool the answer is
 * the catalog action, so the command the journal records IS the catalog action: its name, its
 * schema version, its input schema, its description and its `effects`. For a tool that is no catalog
 * action (a test's own) the answer is `null` — the command layer builds its own action.
 */
export function generatedCatalogAction(actionName: string) {
    if (!mayBeGenerated(actionName)) return null;
    return CATALOG[actionName] ?? null;
}
