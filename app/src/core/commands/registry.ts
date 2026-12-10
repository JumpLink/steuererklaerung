/**
 * The action registry (ADR 0006): the named, versioned writes the command layer knows.
 *
 * An action is a name, the version of its input schema, a zod schema for that input and the
 * function that does the work. The registry is what the command layer looks a command up in —
 * and what the MCP server registers its write tools as, so a tool and a command name the same
 * thing instead of two parallel lists that drift.
 *
 * The input schema is a zod object: the MCP tools carry exactly such a shape (`inputSchema` is a
 * raw shape, which is what `z.object` takes), so a tool's schema becomes the action's schema
 * without a second copy.
 */

import { z } from 'zod';

/** The zod shape an action's input must have. */
export type ActionInputSchema = z.ZodObject<z.ZodRawShape>;

export interface ActionDefinition<Input = unknown> {
    /** The action's name — the command's `action`. */
    name: string;
    /** The version of the input schema. Bumped when the input changes meaning. */
    schemaVersion: number;
    /** The input schema. A command whose input does not fit is REJECTED, not run. */
    input: ActionInputSchema;
    /**
     * True for an action only the primary may run (ADR 0006 point 1). Not checked yet — there
     * is no promotion, so every instance is the primary.
     */
    primaryOnly?: boolean;
    /** The work itself. Its result is the command's answer. */
    run: (input: Input) => Promise<unknown> | unknown;
}

const registry = new Map<string, ActionDefinition>();

/**
 * Define an action — a plain function, so an action can be written where it is implemented and
 * registered where the command layer is put together.
 */
export function defineAction<Input extends z.ZodTypeAny>(definition: {
    name: string;
    schemaVersion: number;
    input: z.ZodObject<z.ZodRawShape>;
    primaryOnly?: boolean;
    run: (input: z.infer<Input>) => Promise<unknown> | unknown;
}): ActionDefinition<z.infer<Input>> {
    return {
        name: definition.name,
        schemaVersion: definition.schemaVersion,
        input: definition.input,
        primaryOnly: definition.primaryOnly,
        run: definition.run as (input: unknown) => Promise<unknown> | unknown,
    };
}

/**
 * Put an action into the registry. An action registered twice under the same name is a bug — two
 * places that mean different things by one command name — so the second one is refused.
 */
export function registerAction(action: ActionDefinition): void {
    if (registry.has(action.name)) {
        throw new Error(`The action ${action.name} is already registered.`);
    }
    registry.set(action.name, action);
}

/** The action with that name, or `null` when the registry has never heard of it. */
export function getAction(name: string): ActionDefinition | null {
    return registry.get(name) ?? null;
}

/** Every registered action, by name. */
export function listActions(): ActionDefinition[] {
    return [...registry.values()].sort((a, b) => a.name.localeCompare(b.name));
}

/** Drop every action — for tests that build a registry of their own. */
export function clearActions(): void {
    registry.clear();
}
