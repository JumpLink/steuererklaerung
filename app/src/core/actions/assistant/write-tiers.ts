/**
 * Which approval each write tool of this app's MCP server needs when the assistant calls it
 * (ADR 0008, which replaces the A/B split of ADR 0005).
 *
 * Every MCP tool is a catalog action, and a tier is DERIVED from the action's own fields — there
 * is no name list to keep in step (issue #304, step 2c). The rule is {@link catalogToolTier}; the
 * fields are `approval`, `selfQueueing`, `neverUnattended`, `personOnly` and the secret-bearing
 * input fields. `dev/check-assistant-tiers.js` (`check:assistant-tiers`) pins the approval set and
 * the never-offered set, so a new action that changes either is a decision made in its own commit.
 *
 * Plain data on purpose — no `@lotsman/*` import, so this file is not an AI site for `check:ai`.
 * The catalog is the frontend's to read (the core may not import it): the MCP layer pushes the
 * facts in, and this file decides.
 */

import type { AssistantAutonomy } from '../../config/schema/app-settings.ts';
import { MCP_SERVER_NAME } from '../../config/mcp-server-name.ts';

export type WriteTier = 'autonomous' | 'approval' | 'withheld';

/**
 * The tier of each exposed catalog tool, by name.
 *
 * A tier is a judgement about consequences, and the judgement is written on the ACTION: the
 * `approval` flag keeps the person's decision, a secret in the input means the action is never
 * offered, and everything else is autonomous.
 *
 * The MCP layer REGISTERS the names here when it starts (see `registerCatalogTools`), because the
 * core may not depend on a frontend AND a core action may not reach into the command catalog (the
 * no-nesting rule): the frontend pushes the facts in, the core decides the tier.
 */
const CATALOG_TOOL_TIERS = new Map<string, WriteTier>();

/**
 * The facts about the exposed catalog actions that the tier rule needs, handed over by the
 * caller that knows the catalog.
 *
 * A core action may not import the command catalog (the no-nesting rule), so the catalog's own
 * schemas and names cannot be read here. The MCP layer reads them (it already has the catalog)
 * and passes the results in.
 */
export interface CatalogToolFacts {
    secretFields: readonly string[];
    isRead: boolean;
    needsApproval?: boolean;
    /** The action's own `selfQueueing` flag. */
    selfQueueing?: boolean;
    /** The action's own `neverUnattended` flag: the person confirms it at every level. */
    neverUnattended?: boolean;
    /**
     * The action's own `agentOmitsSecrets` flag: the agent's tool does NOT carry the secret.
     *
     * Then the secret is no reason to withhold the tool — the secret never travels through the
     * model provider, because the agent cannot pass one. The action takes it from a store the
     * person filled.
     */
    agentOmitsSecrets?: boolean;
}

const CATALOG_FACTS = new Map<string, CatalogToolFacts>();

/**
 * The tier of a generated catalog tool — derived, never written by hand.
 *
 *   - a READ has NO tier: it changes nothing, so there is nothing to back up, nothing to log and
 *     nothing to approve. A tier would say "this is a write", and under `confirm-writes` that
 *     would put a plain question to the person.
 *   - an action that carries the APPROVAL flag keeps the person's decision too: `approval`. The
 *     flag is the action's own (`approval: true`), so the rule is read where the action is
 *     written.
 *   - an action whose input carries a SECRET is never offered: `withheld` — unless the action
 *     says it omits the secret for an agent (`agentOmitsSecrets`). Then the agent's tool carries
 *     no secret at all, so there is nothing on the way to the model provider, and the tool is
 *     offered like any other.
 *   - everything else: `autonomous` — the server takes a backup before the session's first write
 *     and logs every call, which is what makes the deletions tolerable.
 */
export function catalogToolTier(actionName: string): WriteTier | null {
    const facts = CATALOG_FACTS.get(actionName);
    if (facts?.isRead) return null;
    if (facts?.needsApproval) return 'approval';
    if ((facts?.secretFields.length ?? 0) > 0 && !facts?.agentOmitsSecrets) return 'withheld';
    return 'autonomous';
}

/**
 * Register the catalog actions the MCP server exposes as tools, with the tier each one has.
 *
 * Called by the MCP server when it starts. The names are the catalog's own, and their tiers are
 * derived — so a new catalog action gets a tier the moment it is exposed, and cannot slip past
 * ADR 0008 unclassified.
 *
 * @param names the catalog actions exposed as tools
 * @param facts per action: the secret-bearing fields of its input and the action's own guard
 *     flags — the caller that knows the catalog's schemas and names supplies them
 */
export function registerCatalogToolTiers(
    names: readonly string[],
    facts: ReadonlyMap<string, CatalogToolFacts> = new Map(),
): void {
    CATALOG_FACTS.clear();
    for (const [name, fact] of facts) CATALOG_FACTS.set(name, fact);
    CATALOG_TOOL_TIERS.clear();
    for (const name of names) {
        const tier = catalogToolTier(name);
        // A READ has no tier: it is not a write, so it belongs in no tier list. `writeTierOf`
        // answers `null` for it, and that is what keeps it out of the approval queue.
        if (tier) CATALOG_TOOL_TIERS.set(name, tier);
    }
}

/**
 * ADD the tier of these catalog tools, keeping the ones already registered.
 *
 * The MCP server registers group by group, and a group brings its own generated tools — so the
 * registration has to ACCUMULATE. The clearing variant above is the one for a caller that owns
 * the whole picture (the server startup, a test that builds its own world).
 *
 * @param names the catalog actions exposed as tools by this group
 * @param facts per action: the secret-bearing fields of its input and the action's own guard
 *     flags
 */
export function addCatalogToolTiers(
    names: readonly string[],
    facts: ReadonlyMap<string, CatalogToolFacts> = new Map(),
): void {
    for (const [name, fact] of facts) CATALOG_FACTS.set(name, fact);
    for (const name of names) {
        const tier = catalogToolTier(name);
        if (tier) CATALOG_TOOL_TIERS.set(name, tier);
    }
}

/** Forget the registered catalog tools — for tests that build their own world. */
export function clearCatalogToolTiers(): void {
    CATALOG_TOOL_TIERS.clear();
    CATALOG_FACTS.clear();
    WITHHELD_NAMES.clear();
}

/** Prefixes an agent may put in front of a tool name: `steuererklaerung.x` (ACP) or `steuererklaerung_x` (opencode). */
const SERVER_PREFIXES = [`${MCP_SERVER_NAME}.`, `${MCP_SERVER_NAME}_`];

function toolKey(name: string): string {
    let key = name.trim().toLowerCase();
    for (const prefix of SERVER_PREFIXES) {
        if (key.startsWith(prefix)) {
            key = key.slice(prefix.length);
            break;
        }
    }
    return key;
}

/** Whether a tool queues its own approval request: its action carries `selfQueueing`. */
export function isSelfQueueing(name: string): boolean {
    return CATALOG_FACTS.get(toolKey(name))?.selfQueueing === true;
}

/**
 * Whether the person confirms this write at every autonomy level, `full` included ("Never ask"
 * still never transmits to ELSTER, #299): its action carries `neverUnattended`.
 */
export function isNeverUnattended(name: string): boolean {
    return CATALOG_FACTS.get(toolKey(name))?.neverUnattended === true;
}

/**
 * The tier of a tool, or `null` when the name is not a write tool of this app (a read, or something
 * that is not ours at all). The name arrives from the agent, so case, padding and the server prefix
 * must not decide the answer.
 */
export function writeTierOf(name: string): WriteTier | null {
    const key = toolKey(name);
    return WITHHELD_NAMES.has(key) ? 'withheld' : (CATALOG_TOOL_TIERS.get(key) ?? null);
}

/**
 * The tools that are never offered to the assistant: no `tools/list` entry, and a call that
 * arrives anyway is declined. The names come from the actions' own `personOnly` flag and secret
 * fields — the MCP layer hands them over ({@link registerWithheldTools}) because the core may not
 * read the catalog.
 */
const WITHHELD_NAMES = new Set<string>();

/** Replace the withheld names. */
export function registerWithheldTools(names: readonly string[]): void {
    WITHHELD_NAMES.clear();
    for (const name of names) WITHHELD_NAMES.add(name);
}

/**
 * The withheld tools by the MCP name lotsman matches on (`steuererklaerung.submit_filing`), for
 * `hostTools.hostConfirmed`. The server never registers them for the assistant; if it ever did, the
 * pane would route the call to the app's own dialog instead of lotsman's.
 */
export function hostConfirmedTools(): readonly { readonly name: string }[] {
    return [...WITHHELD_NAMES].sort().map((tool) => ({ name: `${MCP_SERVER_NAME}.${tool}` }));
}

/**
 * The tools the chat lets run without a question of its own (lotsman's `limits.unasked`), by autonomy level.
 *
 * **One question for one change, never two.** The server asks for the approval tier, and a self-queueing tool
 * only files a request, so the chat stays out of both. An autonomous write runs unasked at `autonomous` and
 * `full`, which is what those levels say; at `confirm-writes` the chat is where the person is asked. A read is
 * never asked about. A tool that is not in the tiers is not in this list either, so it is asked about: a forgotten
 * registration costs a question, not a silent write.
 */
export function unaskedTools(autonomy: AssistantAutonomy): { readonly name?: string; readonly kind?: string }[] {
    const reads = { kind: 'read' };
    if (autonomy === 'read-only') return [reads];
    const names = [...CATALOG_TOOL_TIERS]
        .filter(([name, tier]) => {
            if (tier === 'withheld') return false;
            return autonomy !== 'confirm-writes' || tier === 'approval' || isSelfQueueing(name);
        })
        .map(([name]) => ({ name: `${MCP_SERVER_NAME}.${name}` }));
    return [reads, ...names];
}
