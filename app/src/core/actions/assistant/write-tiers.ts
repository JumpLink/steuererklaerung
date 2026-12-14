/**
 * Which approval each write tool of this app's MCP server needs when the assistant calls it
 * (ADR 0008, which replaces the A/B split of ADR 0005). Every tool annotated `readOnlyHint: false`
 * is in exactly ONE of the three lists below; `dev/check-assistant-tiers.js`
 * (`check:assistant-tiers`) fails the build for a write tool in none, so adding one forces the
 * decision in the commit that adds it.
 *
 * The lists are the one thing maintained by hand. The catalogue of readable tools is not: it is
 * `mcp.groups` plus each tool's own `readOnlyHint` (ADR 0003), so there is no second list of reads
 * to drift. A tier is a judgement about consequences and cannot be derived from an annotation.
 *
 * Plain data on purpose — no `@lotsman/*` import, so this file is not an AI site for `check:ai` and
 * the gate script can read the arrays without loading TypeScript. {@link HOST_CONFIRMED_TOOLS} is
 * shaped like lotsman's `HostToolMatch` so the pane can hand it over as `hostTools.hostConfirmed`.
 */

import { MCP_SERVER_NAME } from '../mcp-clients.ts';

/**
 * Approval — the call is queued, the person decides in the app, and only then does the server run
 * it. What lands here is hard to undo or in someone's name: a Festschreibung, a cancellation that
 * leaves a Stornorechnung, and a submission to ELSTER (`request_submission`, which the app's own
 * dialog completes with the keystore PIN the assistant never sees).
 *
 * The invoice cancellation is a CATALOG action (`cancel_outgoing_invoice`), and it carries the
 * APPROVAL flag itself — so it keeps the person's decision under whichever name it is exposed.
 */
export const APPROVAL_TOOLS = [] as const;

/**
 * Hand-written tools that queue themselves: `request_submission` checks readiness first and stores
 * a structured summary for the app's own dialog. The server must not wrap it in the generic queue.
 *
 * A catalog action says the same through its own `selfQueueing` flag (`request_bank_fetch` stores
 * the operation for the app, which makes the call and answers the TAN) — see {@link isSelfQueueing}.
 * The name is listed here only because the hand-written tool has no action to carry the flag.
 */
export const SELF_QUEUEING_TOOLS = [] as const;

/**
 * Never unattended — the writes the person confirms at EVERY autonomy level, `full` included
 * ("Never ask" still never transmits to ELSTER, #299). Today that is `request_submission`, which
 * queues itself (see {@link SELF_QUEUEING_TOOLS}) and whose dialog the keystore PIN completes.
 *
 * One named place instead of name checks scattered over the approval decision. Step 2c PR 7
 * turns this into an action field once `request_submission` is a catalog action; until then
 * the hand-written tool cannot carry the fact itself. The other things the person keeps at `full`
 * are already facts of the catalog: `personOnly` actions are never offered (so the agent cannot
 * raise its own level), `selfQueueing` actions keep queueing (the bank's TAN is the person's),
 * and the withheld tools are never registered.
 */
export const NEVER_UNATTENDED = [] as const;

/**
 * Withheld — never registered for the assistant, so it does not appear in `tools/list` at all.
 * `submit_filing` takes the keystore PIN as an argument: an agent that sees the field asks the
 * person for the PIN in the chat, and the PIN then goes to the model provider before any refusal
 * could run. `sign_off_filing` is the person's own confirmation of a return; the assistant asks for
 * it through `request_submission`, whose dialog signs off and sends in one step.
 */
export const WITHHELD_TOOLS = ['submit_filing', 'sign_off_filing'] as const;

/**
 * Autonomous — the assistant just does it. The server takes a backup before the session's first
 * write and logs every call, which is what makes the deletions here tolerable: the person can undo
 * the session from the backup.
 *
 * The ELSTER decisions (the finding, the confirmation, the refund, the split, the project, the
 * recurring cost, the classification) are CATALOG actions now — they carry no approval flag, so
 * {@link catalogToolTier} derives `autonomous` for them and this list needs no second entry.
 */
export const AUTONOMOUS_TOOLS = [] as const;

export type WriteTier = 'autonomous' | 'approval' | 'withheld';

const TIER_OF: ReadonlyMap<string, WriteTier> = new Map<string, WriteTier>([
    ...AUTONOMOUS_TOOLS.map((name): [string, WriteTier] => [name, 'autonomous']),
    ...APPROVAL_TOOLS.map((name): [string, WriteTier] => [name, 'approval']),
    ...WITHHELD_TOOLS.map((name): [string, WriteTier] => [name, 'withheld']),
]);

/**
 * The catalog actions the MCP server exposes as tools of their own (ADR 0006 step 1d-mcp).
 *
 * The list above is maintained by hand, because a tier is a judgement about consequences. A
 * GENERATED catalog tool is not a judgement: it is a core write nobody wrote a tool for, and its
 * tier follows from the catalog itself — a twin of a gated write keeps the person's decision, an
 * action that carries a secret is never offered, and everything else is autonomous.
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
    twinOfGated: boolean;
    isRead: boolean;
    needsApproval?: boolean;
    /** The action's own `selfQueueing` flag. */
    selfQueueing?: boolean;
    /** The action's own `neverUnattended` flag: the person confirms it at every level. */
    neverUnattended?: boolean;
}

const CATALOG_FACTS = new Map<string, CatalogToolFacts>();

/**
 * The tier of a generated catalog tool — derived, never written by hand.
 *
 *   - a READ has NO tier: it changes nothing, so there is nothing to back up, nothing to log and
 *     nothing to approve. A tier would say "this is a write", and under `confirm-writes` that
 *     would put a plain question to the person.
 *   - a TWIN of a gated write (`submit_filing` beside `submit_filing`) keeps the
 *     person's decision: `approval`.
 *   - an action that carries the APPROVAL flag keeps the person's decision too: `approval`. The
 *     flag is the action's own (`approval: true`), so the rule is read where the action is
 *     written — the name is never listed here a second time.
 *   - an action whose input carries a SECRET is never offered: `withheld`.
 *   - everything else: `autonomous` — the server takes a backup before the session's first write
 *     and logs every call, which is what makes the deletions tolerable.
 */
export function catalogToolTier(actionName: string): WriteTier | null {
    const facts = CATALOG_FACTS.get(actionName);
    if (facts?.isRead) return null;
    if (facts?.twinOfGated) return 'approval';
    if (facts?.needsApproval) return 'approval';
    if ((facts?.secretFields.length ?? 0) > 0) return 'withheld';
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
 * @param facts per action: the secret-bearing fields of its input, whether it is a twin of a
 *     gated write, and whether the action itself carries the approval flag — the caller that
 *     knows the catalog's schemas and names supplies them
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
 * @param facts per action: the secret-bearing fields of its input, whether it is a twin of a
 *     gated write, and whether the action itself carries the approval flag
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

/**
 * Whether a tool queues its own approval request: a hand-written one named in
 * {@link SELF_QUEUEING_TOOLS}, or a catalog tool whose action carries `selfQueueing`.
 */
export function isSelfQueueing(name: string): boolean {
    const key = toolKey(name);
    return (SELF_QUEUEING_TOOLS as readonly string[]).includes(key) || CATALOG_FACTS.get(key)?.selfQueueing === true;
}

/** Whether the person confirms this write at every autonomy level — see {@link NEVER_UNATTENDED}. */
export function isNeverUnattended(name: string): boolean {
    const key = toolKey(name);
    return (NEVER_UNATTENDED as readonly string[]).includes(key) || CATALOG_FACTS.get(key)?.neverUnattended === true;
}

/**
 * The tier of a tool, or `null` when the name is not a write tool of this app (a read, or something
 * that is not ours at all). The name arrives from the agent, so case, padding and the server prefix
 * must not decide the answer.
 */
export function writeTierOf(name: string): WriteTier | null {
    const key = toolKey(name);
    return TIER_OF.get(key) ?? CATALOG_TOOL_TIERS.get(key) ?? null;
}

/**
 * The withheld tools by the MCP name lotsman matches on (`steuererklaerung.submit_filing`), for
 * `hostTools.hostConfirmed`. The server never registers them for the assistant; if it ever did, the
 * pane would route the call to the app's own dialog instead of lotsman's.
 */
export const HOST_CONFIRMED_TOOLS: readonly { readonly name: string }[] = WITHHELD_TOOLS.map((tool) => ({
    name: `${MCP_SERVER_NAME}.${tool}`,
}));
