/**
 * The catalog actions as MCP tools (ADR 0006 step 1d-mcp).
 *
 * The MCP server has its hand-written tools and the catalog has the core writes. Where a tool
 * already does a write, the tool stays (see {@link CATALOG_COVERAGE}); where no tool does it, the
 * catalog action is exposed AS a tool, named exactly like the action.
 *
 * ## Where the generated tools are registered
 *
 * They are registered AFTER the hand-written ones, and that order matters:
 *
 *   - the **command layer** (`routeWritesThroughCommands`) is installed before any tool is
 *     registered, and it wraps every tool with `readOnlyHint: false`. A generated tool is such a
 *     tool, so the call runs as a command: validated, journalled, one row.
 *   - the **approval router** and the **write guard** are installed before it as well. A generated
 *     tool therefore queues for approval under `confirm-writes` and is blocked under `read-only`,
 *     exactly like a hand-written write tool — there is no second path around ADR 0008.
 *
 * ## The journal row
 *
 * The command layer registers an action for every write tool, under the tool's name. For a
 * generated tool that name IS the catalog name, so the row says the catalog action — and the
 * action the command layer registers is the CATALOG ACTION itself, with only the transport's
 * wrapper swapped: the catalog's `effects`, the catalog's `description`, the catalog's
 * `schemaVersion` and the catalog's input schema. One row, under the catalog name, with the
 * catalog's effects — not the command layer's own table, which knows only the hand-written tools.
 *
 * The catalog action is NOT put into the registry beforehand: the command layer registers the
 * action it runs, and a second registration under one name is refused by the registry.
 */

import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';

import { CATALOG, listCatalogActions } from '../../core/commands/catalog/index.ts';
import { binaryFieldsOf, secretFieldsOf } from '../../core/commands/catalog/risks.ts';
import { registerCatalogToolTiers } from '../../core/actions/assistant/write-tiers.ts';
import { mcpErrorFrom, mcpSuccess } from './types.ts';
import { CATALOG_COVERAGE, mayBeGenerated, twinsOf } from './catalog-tools.ts';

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
 * twin.
 *
 * JSON is text, so a field that holds bytes (`z.instanceof(Uint8Array)`) has no JSON Schema —
 * the conversion fails rather than losing the field. The replacement is the pattern the catalog
 * itself already uses for a file: `import_account_file` carries `bytesBase64`. So the tool takes
 * `bytesBase64` (a base64 string) and the handler decodes it back to the bytes the action wants.
 *
 * The catalog's own schema stays untouched — the core owns it, and the desktop hands over real
 * bytes.
 */
function toolShape(name: string): z.ZodRawShape {
    const action = CATALOG[name];
    const shape: Record<string, z.ZodType> = {};
    for (const [key, value] of Object.entries(action?.input.shape ?? {})) {
        shape[key] = value as z.ZodType;
    }
    for (const field of binaryFieldsOf(name)) {
        delete shape[field];
        shape[`${field}Base64`] = z
            .string()
            .describe(`The file's bytes, base64-encoded (the JSON form of \`${field}\`).`);
    }
    return shape as z.ZodRawShape;
}

/**
 * The arguments the action gets: the tool's own, with the base64 fields decoded back to bytes.
 */
function toActionInput(name: string, args: Record<string, unknown>): Record<string, unknown> {
    const input: Record<string, unknown> = { ...args };
    for (const field of binaryFieldsOf(name)) {
        const encoded = input[`${field}Base64`];
        if (typeof encoded !== 'string') continue;
        delete input[`${field}Base64`];
        input[field] = decodeBase64(encoded);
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
 * Register the catalog actions that have no hand-written tool as MCP tools.
 *
 * The tool's schema is the action's zod shape, the description is the action's description, and
 * the handler runs the action — the very same core write the desktop makes.
 *
 * The annotations follow the action's `effects`: a `local` action touches nothing but the ledger
 * (`openWorldHint: false`), an `external` one can reach the network (`openWorldHint: true`).
 * `readOnlyHint: false` — every catalog action is a write. `idempotentHint: false` — the catalog
 * does not promise that a repeated call does nothing twice.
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
export function registerCatalogTools(server: McpServer): void {
    const names: string[] = [];
    for (const action of listCatalogActions()) {
        const name = action.name;
        const coverage = CATALOG_COVERAGE[name];
        if (!coverage || coverage.state !== 'generated') continue;
        // A secret in the input, a twin of an approval-gated tool, or a person-only action: the
        // coverage table says `exempt`, and the check below refuses it even if the table were
        // wrong.
        if (!mayBeGenerated(name)) continue;
        names.push(name);
    }

    // The tier of every generated tool, derived from the catalog (ADR 0008). The core owns the
    // decision — the tier says what happens to a call — so the MCP layer hands over the names it
    // exposes and the facts it read from the catalog: the secret-bearing fields of each input,
    // whether the action is a twin of a gated write, and whether the action itself asks for the
    // person's approval. Without this a generated tool would have NO tier: it would run unasked
    // under `confirm-writes`, which is exactly what ADR 0008 forbids.
    registerCatalogToolTiers(
        names,
        new Map(
            names.map((name) => [
                name,
                {
                    secretFields: secretFieldsOf(name),
                    twinOfGated: twinsOf(name).length > 0,
                    isRead: CATALOG[name]?.effects === 'read',
                    // The action's OWN flag: an action that asks for the person's approval keeps
                    // that gate, whichever name it is exposed under.
                    needsApproval: CATALOG[name]?.approval === true,
                },
            ]),
        ),
    );

    for (const action of listCatalogActions()) {
        const name = action.name;
        if (!names.includes(name)) continue;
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
                    destructiveHint: false,
                    idempotentHint: false,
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
                    const answer = await action.run(toActionInput(name, args), { extra: {} });
                    return mcpSuccess(answer);
                } catch (err) {
                    return mcpErrorFrom(err);
                }
            },
        );
    }
}
