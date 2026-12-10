/**
 * The MCP server's writes as commands (ADR 0006 point 4: every write is a command).
 *
 * Every tool with `readOnlyHint: false` becomes a registered action named after the tool, with
 * the tool's own zod `inputSchema` as its input schema and `schemaVersion: 1`. A call runs as a
 * command: a fresh UUIDv7 id, the input validated against the schema, the action run, and a row
 * in the command journal — accepted with the answer, or rejected with the reason.
 *
 * WHERE THIS WRAPPER SITS. It must wrap the ACTUAL execution and not the queueing, so it is
 * installed AFTER the approval router and after the write guard:
 *
 *   - The router is installed first, the guard second, so the router's handler runs first. A
 *     call that needs approval is QUEUED there and returns — it never reaches the guard, and with
 *     the command layer inside the guard it never reaches the journal either. A queued call is
 *     not a command yet.
 *   - An APPROVED call is executed later through the router's own handle, which reaches the
 *     guard's handler and from there the command layer — exactly one journal row.
 *   - A read tool never enters this wrapper at all.
 */

import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';

import { isAssistantServer } from '../../core/actions/assistant/change-log.ts';
import { CURRENT_EPOCH, executeCommand } from '../../core/commands/execute.ts';
import { uuidv7 } from '../../core/commands/envelope.ts';
import { deviceId } from '../../core/commands/device.ts';
import { defineAction, registerAction, getAction, type CommandContext } from '../../core/commands/registry.ts';

type Handler = (...a: unknown[]) => unknown;

export interface CommandLayerOptions {
    /** Where the journal lives. Defaults to the app's ledger. */
    dbPath?: string;
    /** This device's id. Defaults to the id in the app's data directory. */
    device?: string;
    /** Where the commands come from. Defaults to `assistant` under `STEUER_ASSISTANT=1`, else `mcp`. */
    origin?: 'mcp' | 'assistant';
    /** The clock. Defaults to the system clock. */
    now?: () => Date;
}

/**
 * The origin a command from this server has: the app's own assistant pane, or an external client
 * (Claude Code, ChatGPT, …) talking to the registered MCP server.
 */
export function commandOrigin(env: Record<string, string | undefined> = process.env): 'mcp' | 'assistant' {
    return isAssistantServer(env) ? 'assistant' : 'mcp';
}

/** The reason when a tool result is an MCP error (`isError: true`), else `null`. */
export function toolRejection(answer: unknown): string | null {
    const r = answer as { isError?: boolean; content?: { text?: unknown }[] } | null | undefined;
    if (!r?.isError) return null;
    const text = r.content?.[0]?.text;
    return typeof text === 'string' && text !== '' ? text : 'The tool reported an error.';
}

/**
 * Install the command layer over `server.registerTool`.
 *
 * The wrapper only touches WRITE tools — the ones whose own `readOnlyHint: false` says they
 * change something. A read tool is not a command and leaves no journal row.
 */
export function routeWritesThroughCommands(server: McpServer, opts: CommandLayerOptions = {}): void {
    const orig = server.registerTool.bind(server) as (...a: unknown[]) => unknown;
    const origin = opts.origin ?? commandOrigin();

    server.registerTool = ((
        name: string,
        config: { annotations?: { readOnlyHint?: boolean }; inputSchema?: unknown },
        cb: Handler,
    ) => {
        if (config?.annotations?.readOnlyHint !== false || typeof cb !== 'function') {
            return orig(name, config, cb);
        }

        // The action: the tool's own name, its own input schema, version 1. The schema is the
        // tool's `inputSchema` — a raw zod shape — wrapped in the object the registry wants.
        const shape = (config.inputSchema ?? {}) as z.ZodRawShape;
        const action = defineAction({
            name,
            schemaVersion: 1,
            input: z.object(shape),
            // The tool's own handler is the action's work: the command runs exactly what the
            // tool would have run, and the tool's result is the command's answer.
            run: async (input: unknown, context?: CommandContext) => cb(input, context?.extra ?? {}),
            rejection: toolRejection,
        });
        // A tool registered twice under one name would mean two commands with one name.
        if (!getAction(name)) registerAction(action);

        return orig(name, config, async (...a: unknown[]) => {
            const args = a[0];
            const extra = a[1];
            const device = opts.device ?? deviceId();
            const result = await executeCommand(
                {
                    id: uuidv7(opts.now?.() ?? new Date()),
                    device,
                    epoch: CURRENT_EPOCH,
                    action: name,
                    schema: 1,
                    input: args ?? {},
                    origin,
                    createdAt: (opts.now?.() ?? new Date()).toISOString(),
                },
                { dbPath: opts.dbPath, origin, now: opts.now, context: { extra }, action },
            );
            // The command's answer IS the handler's result — the caller sees what it saw before.
            return (result.answer ?? null) as unknown;
        });
    }) as typeof server.registerTool;
}
