/**
 * The catalog actions as MCP tools (ADR 0006 step 1d-mcp).
 *
 * Every MCP tool is a catalog action, named exactly like the action (see
 * {@link mayBeGenerated}). The one other tool of the server, `assistant_await_approval`, is a
 * protocol tool of this frontend (`approvals.ts`), not a core write.
 *
 * ## Where the generated tools are registered
 *
 * The order of the wrappers matters:
 *
 *   - the **command layer** (`routeWritesThroughCommands`) is installed before any tool is
 *     registered, and it wraps every tool with `readOnlyHint: false`. A generated tool is such a
 *     tool, so the call runs as a command: validated, journalled, one row.
 *   - the **approval router** and the **write guard** are installed before it as well. A generated
 *     tool therefore queues for approval under `confirm-writes` and is blocked under `read-only`,
 *     there is no second path around ADR 0008.
 *
 * ## Which group a generated tool belongs to
 *
 * The group is the ACTION's own (`group` on the catalog action), so a generated tool lives in the
 * same group as the other tools of its domain. That is what makes the group switch mean
 * one thing: a person who turns the domain off loses that domain's tools. There is no `catalog` group any more — every tool belongs to a domain, and
 * every domain can be switched off.
 *
 * The registration is therefore PER GROUP: {@link registerCatalogTools} takes the group and
 * registers only the tools of that group.
 *
 * ## The journal row
 *
 * The command layer registers an action for every write tool, under the tool's name. For a
 * generated tool that name IS the catalog name, so the row says the catalog action — and the
 * action the command layer registers is the CATALOG ACTION itself, with only the transport's
 * wrapper swapped: the catalog's `effects`, the catalog's `description`, the catalog's
 * `schemaVersion` and the catalog's input schema. One row, under the catalog name, with the
 * catalog's effects — not the command layer's default, which is `external`.
 *
 * The catalog action is NOT put into the registry beforehand: the command layer registers the
 * action it runs, and a second registration under one name is refused by the registry.
 */

import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';

import { CATALOG, listCatalogActions } from '../../core/commands/catalog/index.ts';
import { runRead } from '../../core/commands/execute.ts';
import type { ActionDefinition } from '../../core/commands/registry.ts';
import { agentDroppedFieldsOf, binaryFieldsOf, secretFieldsOf } from '../../core/commands/catalog/risks.ts';
import {
    registerCatalogToolTiers,
    registerWithheldTools,
    addCatalogToolTiers,
    type CatalogToolFacts,
} from '../../core/actions/assistant/write-tiers.ts';
import { mcpErrorFrom, mcpSuccess } from './types.ts';
import { coverageOf, mayBeGenerated } from './catalog-tools.ts';
import type { McpGroup } from '../../core/config/index.ts';
import { MCP_GROUPS } from '../../core/config/index.ts';

/**
 * The tool's description: the catalog action's own.
 *
 * The catalog is the ONE source for every frontend, and the description is written for the same
 * reader in all of them — an agent that sees the name and the schema. So the tool says what the
 * catalog says, word for word.
 */
function descriptionOf(name: string): string {
    return CATALOG[name]?.description ?? name;
}

/**
 * The tool's input shape: the action's own, with the BINARY fields replaced by their base64
 * twin — and with the fields an AGENT may not name dropped.
 *
 * JSON is text, so a field that holds bytes (`z.instanceof(Uint8Array)`) has no JSON Schema —
 * the conversion fails rather than losing the field. The replacement is the pattern the catalog
 * itself already uses for a file: `import_account_file` carries `bytesBase64`. So the tool takes
 * `bytesBase64` (a base64 string) and the handler decodes it back to the bytes the action wants.
 *
 * The catalog's own schema stays untouched — the core owns it, and the desktop hands over real
 * bytes.
 *
 * The dropped fields are the SECRETS of the action plus the ones the action names itself
 * (`agentOmittedFields`). An action that says it omits the secrets for an agent says so because
 * it takes them from a store the person filled — so the agent's tool must not carry them at all,
 * or the value would travel through the model provider on its way to the action.
 */
function toolShape(name: string): z.ZodRawShape {
    const action = CATALOG[name];
    const shape: Record<string, z.ZodType> = {};
    for (const [key, value] of Object.entries(action?.input.shape ?? {})) {
        shape[key] = value as z.ZodType;
    }
    for (const field of agentDroppedFieldsOf(name)) delete shape[field];
    for (const field of binaryFieldsOf(name)) {
        if (!(field in shape)) continue;
        const text = z.string().describe(`The file's bytes, base64-encoded (the JSON form of \`${field}\`).`);
        shape[`${field}Base64`] = shape[field].safeParse(undefined).success ? text.optional() : text;
        delete shape[field];
    }
    return shape as z.ZodRawShape;
}

/**
 * The arguments the action gets: the tool's own, with the base64 fields decoded back to bytes.
 *
 * A field the agent may not name is REFUSED, not ignored: a silent drop would let a caller think
 * the value it sent was used. The refusal says which field it was, so the caller learns that the
 * secret comes from the store instead.
 */
export function toActionInput(name: string, args: Record<string, unknown>): Record<string, unknown> {
    const input: Record<string, unknown> = { ...args };
    for (const field of binaryFieldsOf(name)) {
        const encoded = input[`${field}Base64`];
        if (typeof encoded !== 'string') continue;
        delete input[`${field}Base64`];
        input[field] = decodeBase64(encoded);
    }
    for (const field of agentDroppedFieldsOf(name)) {
        if (input[field] === undefined) continue;
        throw new Error(
            `The field \`${field}\` is not part of this tool: it comes from the person, not from the caller.`,
        );
    }
    return input;
}

/**
 * Base64 to bytes — without `Buffer`, so the same code runs in GJS and in Node.
 */
function decodeBase64(encoded: string): Uint8Array {
    const binary = atob(encoded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
    return bytes;
}

/**
 * The facts the core needs to derive a tier for a catalog action.
 *
 * The shape is the core's — the core decides what a tier is — so the MCP layer only supplies
 * what it read from the catalog.
 */
type TierFacts = CatalogToolFacts;

/**
 * The tier facts of these catalog actions — what the core needs to derive a tier.
 *
 * The tier of a generated tool is derived from the catalog (ADR 0008). The core owns the
 * decision — the tier says what happens to a call — so the MCP layer hands over the names it
 * exposes and the facts it read from the catalog: the secret-bearing fields of each input,
 * whether the action is a read, and the action's own approval, self-queueing and
 * never-unattended flags. Without this a generated tool would have NO tier: it would run unasked
 * under `confirm-writes`, which is exactly what ADR 0008 forbids.
 */
function tierFactsOf(names: string[]): Map<string, TierFacts> {
    return new Map(
        names.map((name) => [
            name,
            {
                secretFields: secretFieldsOf(name),
                isRead: CATALOG[name]?.effects === 'read',
                // The action's OWN flag: an action that asks for the person's approval keeps
                // that gate, whichever name it is exposed under.
                needsApproval: CATALOG[name]?.approval === true,
                // The action's OWN flag: it queues its own request, so the generic queue must not.
                selfQueueing: CATALOG[name]?.selfQueueing === true,
                neverUnattended: CATALOG[name]?.neverUnattended === true,
                // The action's OWN flag: its tool carries no secret, so the secret is no reason
                // to withhold it.
                agentOmitsSecrets: CATALOG[name]?.agentOmitsSecrets === true,
            },
        ]),
    );
}

/**
 * Register the tier of EVERY generated tool — all groups together.
 *
 * The tier is a property of the ACTION, not of the group it is exposed in — so it is registered
 * once, for all groups, and a group that is switched off simply exposes no tool with that tier.
 */
export function registerCatalogToolTiersForAllGroups(): void {
    const names = generatedActionsOf().map((action) => action.name);
    registerCatalogToolTiers(names, tierFactsOf(names));
    registerWithheldCatalogTools();
}

/**
 * The writes that are NEVER offered to an agent, at any autonomy level: the actions flagged
 * `personOnly` and the ones whose input carries a secret (`submit_filing` takes the keystore PIN).
 *
 * The same exemptions the coverage knows — a withheld write IS an exempt action, so the list is
 * the coverage's and not a second rule that could disagree with it.
 */
export function withheldToolNames(): string[] {
    return listCatalogActions()
        .filter((action) => action.effects !== 'read')
        .map((action) => action.name)
        .filter((name) => coverageOf(name).state === 'exempt');
}

/**
 * Tell the core which writes are never offered. The assistant pane's gate declines them whatever
 * kind the agent reports, and lotsman routes them to the app's own dialog. The desktop calls this
 * before it builds the pane; the MCP server never registers them at all.
 */
export function registerWithheldCatalogTools(): void {
    registerWithheldTools(withheldToolNames());
}

/**
 * The generated tools — of one group, or of all of them.
 *
 * A catalog action is a generated tool when it may be generated at all: a secret in the input or
 * a person-only action is exempt, and the check refuses it.
 *
 * Without a group the answer is every generated tool, which is what the tier registration wants:
 * a tier is a property of the action, not of the group it is exposed in.
 */
function generatedActionsOf(group?: McpGroup): ActionDefinition[] {
    const actions: ActionDefinition[] = [];
    for (const action of listCatalogActions()) {
        if (!action.group) continue;
        if (group && action.group !== group) continue;
        if (!mayBeGenerated(action.name)) continue;
        actions.push(action);
    }
    return actions;
}

/**
 * Register the catalog actions of ONE group as MCP tools.
 *
 * The tool's schema is the action's zod shape, the description is the action's description, and
 * the handler runs the action — the very same core write the desktop makes.
 *
 * The annotations follow the action's `effects`: a `local` action touches nothing but the ledger
 * (`openWorldHint: false`), an `external` one can reach the network (`openWorldHint: true`).
 * `readOnlyHint: false` — every catalog action is a write. `destructiveHint` and `idempotentHint`
 * are the action's own `destructive` / `idempotent` flags, both false unless the action says so.
 *
 * The guards are the action's too (`requiresCapability`, `precondition`, `selfQueueing`,
 * `approval`): the tax guard, the command layer and the tier derivation read them off the action,
 * so this registration carries no guard of its own.
 *
 * ## A READ is not routed through the command layer
 *
 * A read action (`effects: 'read'`) changes nothing, so it is not a command: no id, no journal row,
 * no serialization. Its tool therefore carries `readOnlyHint: true` — the annotation the MCP
 * specification reserves for a tool that does not modify anything — and the command layer leaves it
 * alone (`routeWritesThroughCommands` only wraps tools with `readOnlyHint: false`). The write guard
 * and the approval router read the same annotation, so a read is neither blocked under `read-only`
 * nor queued for an approval it does not need.
 *
 * `openWorldHint` for a read: the read's OWN `network` flag says it. A read that reaches the
 * network (a report asks Paperless for the invoices) is `openWorldHint: true`; a read that only
 * reads the local files (the ledger, the manifest) is `false`. The flag is DERIVED from the
 * catalog, never listed here — the MCP layer must not keep a second truth about which read
 * leaves the machine.
 */
export function registerCatalogTools(server: McpServer, group: McpGroup): void {
    const actions = generatedActionsOf(group);
    const names = actions.map((action) => action.name);

    // The tier of THIS group's generated tools, added to the ones already registered: the tier
    // belongs to the action, so each group brings its own and the groups accumulate.
    addCatalogToolTiers(names, tierFactsOf(names));

    for (const action of actions) {
        const name = action.name;
        server.registerTool(
            name,
            {
                title: name,
                description: descriptionOf(name),
                inputSchema: toolShape(name),
                annotations: {
                    // A read changes nothing, so it says so — and the command layer, the write
                    // guard and the approval router all read this annotation.
                    readOnlyHint: action.effects === 'read',
                    // The action's own hints; an action that says nothing promises nothing.
                    destructiveHint: action.destructive === true,
                    idempotentHint: action.idempotent === true,
                    // A write that reaches the network says so through its `effects`. A read says
                    // it through its own `network` flag — so a local read is honestly annotated
                    // as local, and a network read as one that leaves the machine.
                    openWorldHint:
                        action.effects === 'external' || (action.effects === 'read' && action.network === true),
                },
            },
            async (args: Record<string, unknown>) => {
                try {
                    // A read runs straight: it is not a command, so it gets no id, no journal row
                    // and no serialization. The command layer does not wrap it (its annotation
                    // says `readOnlyHint: true`), so the handler is the one that runs.
                    const input = toActionInput(name, args) as Record<string, unknown>;
                    const answer = await (action.effects === 'read'
                        ? runRead(action, input, { extra: {}, origin: 'mcp' })
                        : action.run(input, { extra: {} }));
                    return mcpSuccess(answer);
                } catch (err) {
                    return mcpErrorFrom(err);
                }
            },
        );
    }
}

/**
 * Register the generated tools of EVERY group — the whole catalogue.
 *
 * The RUNNING server never calls this: it registers group by group, so a group that is switched
 * off takes its generated tools with it. This is for the places that want the whole catalogue
 * regardless of the switches — the tests, and the tooling that counts the tools.
 */
export function registerAllCatalogTools(server: McpServer): void {
    for (const group of MCP_GROUPS) registerCatalogTools(server, group);
}
