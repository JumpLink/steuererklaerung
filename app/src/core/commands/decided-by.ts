/**
 * Who decided a write — derived from where the call came from, never from a constant.
 *
 * A decision (a contract link, a refund match) records its decider. The caller may name one
 * itself (`decidedBy` in the input); when it does not, the call's ORIGIN says who it was: the
 * person at the terminal, the app, or an agent over MCP. One helper, so no action falls back to
 * a guess of its own.
 */

import type { CommandOrigin } from './envelope.ts';
import type { CommandContext } from './registry.ts';

const DECIDER: Record<CommandOrigin, string> = {
    mcp: 'mcp',
    assistant: 'assistant',
    cli: 'cli',
    desktop: 'app',
    web: 'web',
};

/** The decider an origin stands for. */
export function decidedByOrigin(origin: CommandOrigin): string {
    return DECIDER[origin];
}

/**
 * The decider of a call: the one the input names, else the one the origin implies, else
 * `undefined` (a call that carries no origin, which no write path produces).
 */
export function decidedByOf(context: CommandContext | undefined, named?: string | null): string | undefined {
    if (named) return named;
    return context?.origin ? decidedByOrigin(context.origin) : undefined;
}
