/**
 * The tool group of a catalog action — required where an action becomes a tool.
 *
 * The MCP server exposes a generated tool under the group of the catalog action it exposes. So a
 * catalog action has to SAY which group it serves: without a group a generated tool would sit in
 * no group at all, and the one group that could never be switched off — which is what the
 * `catalog` pseudo-group was.
 *
 * ## Why a wrapper and not a required field on `defineAction`
 *
 * `defineAction` also defines the actions the command layer and the CLI register. Those are not
 * tools: they run inside the app and are not exposed to an external client, so they have no tool
 * group. Making the field required there would mean inventing a group for every command-layer
 * action — a field that carries no meaning and is only there to satisfy a type.
 *
 * So the requirement lives WHERE it means something: `defineCatalogAction` takes the same
 * definition but REQUIRES the group, at compile time (the parameter type has no `?`) and at
 * runtime (a group that is not one of {@link MCP_GROUPS} is refused).
 *
 * The runtime check is not redundant with the type: `McpGroup` is a string union, and a value
 * that reaches the action from a config file or a cast can carry any string. The check turns
 * such a value into a clear error at the point where the action is defined — not into a tool
 * that belongs to no group and can never be switched off.
 */

import type { z } from 'zod';
import { defineAction, type ActionGuards, type CommandContext, type TypedActionDefinition } from '../registry.ts';
import { MCP_GROUPS, type McpGroup } from '../../config/schema/app-settings.ts';

/** The group names a catalog action may use. */
export const CATALOG_GROUPS: readonly McpGroup[] = MCP_GROUPS;

/** Is that string one of the tool groups? */
export function isMcpGroup(value: string): value is McpGroup {
    return (MCP_GROUPS as readonly string[]).includes(value);
}

/**
 * Define a catalog action — an action that becomes an MCP tool — WITH its tool group.
 *
 * The group is required: there is no default, because a default would silently put every
 * forgotten action into one group and make the switch mean something different from what the
 * action says.
 */
export function defineCatalogAction<Shape extends z.ZodRawShape>(
    definition: {
        name: string;
        schemaVersion: number;
        input: z.ZodObject<Shape>;
        /** What the action does, for an AI agent — one or two sentences. */
        description: string;
        /** What the action does beyond the ledger. */
        effects: 'local' | 'external' | 'read';
        /** The tool group the action serves — REQUIRED. */
        group: McpGroup;
        network?: boolean;
        primaryOnly?: boolean;
        personOnly?: boolean;
        personOnlyReason?: string;
        agentOmitsSecrets?: boolean;
        agentOmittedFields?: string[];
        terminalOnly?: boolean;
        approval?: boolean;
        approvalReason?: string;
        rejection?: (answer: unknown) => string | null;
        cancellable?: boolean;
        journalAnswer?: (answer: unknown) => unknown;
        run(input: z.infer<z.ZodObject<Shape>>, context?: CommandContext): Promise<unknown> | unknown;
    } & ActionGuards,
): TypedActionDefinition<z.infer<z.ZodObject<Shape>>> {
    if (!isMcpGroup(definition.group)) {
        throw new Error(
            `The catalog action ${definition.name} says the group "${definition.group}", which is not a tool group. Known groups: ${MCP_GROUPS.join(', ')}.`,
        );
    }
    return defineAction({
        ...definition,
        group: definition.group,
    });
}

/** The `rejection` of an action whose answer says itself whether it worked: `{ ok, message }`. */
export function notOkRejection(answer: unknown): string | null {
    const { ok, message } = answer as { ok: boolean; message: string };
    return ok ? null : message;
}
