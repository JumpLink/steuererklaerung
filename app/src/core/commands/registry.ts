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

import type { z } from 'zod';

/** The zod shape an action's input must have. */
export type ActionInputSchema = z.ZodObject<z.ZodRawShape>;

/**
 * What the transport knows about a call and the action cannot see in its input — today the MCP
 * request context. It travels beside the input, never inside it, so the journal's `input` stays
 * the action's own data.
 */
export interface CommandContext {
    /** The transport's request context (the MCP `extra`). */
    extra?: unknown;
}

/**
 * An action as the REGISTRY holds it: the input is `unknown`, because the registry looks an
 * action up by name and does not know its input type.
 */
export interface ActionDefinition {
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
    /**
     * For an action that reports failure in its result instead of throwing (an MCP tool answers
     * `isError: true`): the reason when `answer` is such a failure, otherwise `null`. The command is
     * then journalled as rejected, with the answer as it is.
     */
    rejection?: (answer: unknown) => string | null;
    /**
     * The work itself. Its result is the command's answer.
     *
     * The input is `any` here on purpose: the registry looks an action up by NAME and does not
     * know its input type, so the stored shape has to accept every action's `run` — and `run` is
     * contravariant in its input, so no other type does. The action itself is typed
     * ({@link TypedActionDefinition}) — there `run` sees the action's own input type.
     */
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- the registry holds actions of every input type
    run: (input: any, context?: CommandContext) => Promise<unknown> | unknown;
}

/**
 * An action as it was WRITTEN: the input type comes from the schema, so `run` sees the action's
 * own input and not `unknown`. Registering it takes the wider shape.
 */
export interface TypedActionDefinition<Input> extends Omit<ActionDefinition, 'run'> {
    run: (input: Input, context?: CommandContext) => Promise<unknown> | unknown;
}

const registry = new Map<string, ActionDefinition>();

/**
 * Define an action — a plain function, so an action can be written where it is implemented and
 * registered where the command layer is put together.
 *
 * The input type comes from the schema, so `run` sees the action's own input type and not
 * `unknown`.
 */
export function defineAction<Shape extends z.ZodRawShape>(definition: {
    name: string;
    schemaVersion: number;
    input: z.ZodObject<Shape>;
    primaryOnly?: boolean;
    rejection?: (answer: unknown) => string | null;
    run(input: z.infer<z.ZodObject<Shape>>, context?: CommandContext): Promise<unknown> | unknown;
}): TypedActionDefinition<z.infer<z.ZodObject<Shape>>> {
    return {
        name: definition.name,
        schemaVersion: definition.schemaVersion,
        input: definition.input,
        primaryOnly: definition.primaryOnly,
        rejection: definition.rejection,
        run: definition.run as (input: unknown, context?: CommandContext) => Promise<unknown> | unknown,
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
