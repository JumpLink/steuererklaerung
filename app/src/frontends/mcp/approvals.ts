/**
 * The MCP side of the assistant's approval queue (ADR 0008). A write that needs approval does not
 * run: it is queued and the agent gets an id. `assistant_await_approval` then waits for the
 * person's decision and, for a generic call, EXECUTES the stored call through the original handler —
 * and through the write guard, so the backup and the change log see it like any other write.
 *
 * Nothing here decides. Only the app or `steuer approvals` moves a request out of `pending`.
 */

import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';

import {
    claimApprovalRequest,
    completeApprovalRequest,
    getApprovalRequest,
    requestApproval,
    type ApprovalStoreOptions,
} from '../../core/actions/assistant/approvals.ts';
import { needsApproval } from '../../core/actions/assistant/autonomy.ts';
import type { AssistantAutonomy } from '../../core/config/schema/app-settings.ts';
import { mcpError, mcpSuccess } from './types.ts';

type Handler = (...a: unknown[]) => unknown;

/**
 * `assistant_await_approval` is the one tool that is NOT a catalog action, on purpose. It is a
 * protocol tool of this frontend: it waits for the person's decision and runs the stored call
 * through the router, and no other frontend has anything like it — the desktop decides in a dialog,
 * the CLI through `steuer decide_approval_request`. A catalog action is a core write every frontend can make;
 * this is not one, so nothing counts it as a missing catalog action (`CATALOG_COVERAGE`
 * and the tier map leave it out: it is read-only and carries no tier).
 */
export const AWAIT_APPROVAL_TOOL = 'assistant_await_approval';
export const AWAIT_MAX_SECONDS = 600;
export const AWAIT_DEFAULT_SECONDS = 60;

export interface ApprovalRouting {
    session: string;
    autonomy: AssistantAutonomy;
    /** The chat asked the person about this call already (`asksInChat`). Default: it did not. */
    askedInChat?: boolean;
    store?: ApprovalStoreOptions;
}

export interface ApprovalRouter {
    has(tool: string): boolean;
    /** Run a stored call. Rejects when the tool is not registered in this server. */
    invoke(tool: string, args: unknown, extra?: unknown): Promise<unknown>;
    readonly store: ApprovalStoreOptions | undefined;
}

/**
 * Wrap `server.registerTool` so a write tool that needs approval at this autonomy level queues its
 * call instead of running it. Install it BEFORE `guardAssistantWrites` (the first wrapper installed runs first): a queued call is then not a write yet, and an approved one runs through the guard like any other.
 */
export function routeWritesThroughApprovals(server: McpServer, opts: ApprovalRouting): ApprovalRouter {
    const orig = server.registerTool.bind(server) as (...a: unknown[]) => unknown;
    // Arguments of a call the person approved. A WeakSet on the object, so a concurrent call of the
    // same tool can never be mistaken for the approved one.
    const approved = new WeakSet<object>();
    const entries = new Map<string, Handler>();

    server.registerTool = ((
        name: string,
        config: { title?: string; annotations?: { readOnlyHint?: boolean } },
        cb: Handler,
    ) => {
        if (
            config?.annotations?.readOnlyHint !== false ||
            typeof cb !== 'function' ||
            !needsApproval(name, opts.autonomy, opts.askedInChat)
        ) {
            return orig(name, config, cb);
        }
        const handler: Handler = async (...a: unknown[]) => {
            const args = a[0];
            if (args && typeof args === 'object' && approved.has(args)) return cb(...a);
            const record = requestApproval(
                {
                    session: opts.session,
                    kind: 'generic',
                    tool: name,
                    args: args ?? {},
                    summary: `Run “${config.title ?? name}” (${name}).`,
                },
                opts.store,
            );
            return mcpSuccess({
                status: 'approval_pending',
                id: record.id,
                message: `The person has to approve this first. Call ${AWAIT_APPROVAL_TOOL} with id ${record.id}.`,
            });
        };
        entries.set(name, async (...a: unknown[]) => {
            const args = a[0];
            if (args && typeof args === 'object') approved.add(args);
            return handler(...a);
        });
        return orig(name, config, handler);
    }) as typeof server.registerTool;

    return {
        has: (tool) => entries.has(tool),
        invoke: async (tool, args, extra) => {
            const run = entries.get(tool);
            if (!run) throw new Error(`The tool ${tool} is not available in this server.`);
            return run(args ?? {}, extra);
        },
        store: opts.store,
    };
}

export interface AwaitDeps {
    sleep?: (ms: number) => Promise<void>;
    now?: () => number;
}

const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

function outputOf(result: unknown): { isError: boolean; output: unknown } {
    const r = result as { isError?: boolean; content?: { text?: string }[] } | undefined;
    const text = r?.content?.[0]?.text;
    let output: unknown = text ?? null;
    if (typeof text === 'string') {
        try {
            output = JSON.parse(text);
        } catch {
            output = text;
        }
    }
    return { isError: !!r?.isError, output };
}

/** Wait for the decision on one request; execute it when it is an approved generic call. */
export async function awaitApproval(id: string, timeoutSeconds: number, router: ApprovalRouter, deps: AwaitDeps = {}) {
    const sleep = deps.sleep ?? defaultSleep;
    const now = deps.now ?? Date.now;
    const deadline = now() + Math.min(Math.max(timeoutSeconds, 0), AWAIT_MAX_SECONDS) * 1000;
    for (;;) {
        const record = getApprovalRequest(id, router.store);
        if (!record) return mcpError(`There is no approval request ${id}.`);
        if (record.status === 'rejected') {
            return mcpSuccess({
                status: 'rejected',
                id,
                message: 'The person rejected this. Do not retry it; ask what they want instead.',
            });
        }
        if (record.status === 'expired') {
            return mcpSuccess({
                status: 'expired',
                id,
                message: 'Nobody decided in time. Make the request again if it is still needed.',
            });
        }
        if (record.status === 'executed' || record.status === 'failed') {
            return mcpSuccess({ status: record.status, id, result: record.result });
        }
        if (
            record.status === 'approved' &&
            record.kind === 'generic' &&
            claimApprovalRequest(id, 'approved', router.store)
        ) {
            let outcome: { isError: boolean; output: unknown };
            try {
                outcome = outputOf(await router.invoke(record.tool, record.args));
            } catch (err) {
                outcome = { isError: true, output: { error: err instanceof Error ? err.message : String(err) } };
            }
            const status = outcome.isError ? 'failed' : 'executed';
            completeApprovalRequest(id, status, outcome.output, router.store);
            return mcpSuccess({ status, id, result: outcome.output });
        }
        const remaining = deadline - now();
        if (remaining <= 0) {
            return mcpSuccess({
                status: record.status === 'pending' ? 'pending' : record.status,
                id,
                message: `Still waiting for the person. Call ${AWAIT_APPROVAL_TOOL} again.`,
            });
        }
        await sleep(Math.min(1000, remaining));
    }
}

export function registerAwaitApprovalTool(server: McpServer, router: ApprovalRouter, deps: AwaitDeps = {}): void {
    server.registerTool(
        AWAIT_APPROVAL_TOOL,
        {
            title: 'Wait for an approval',
            description: `Wait for the person's decision on a request you made (a write that needs approval, request_submission or request_bank_fetch). Returns the outcome: executed with the result, rejected, expired, or still pending after the timeout (then call again). An approved call is executed here, once; a submission or a bank fetch is run by the app, and this returns its outcome. Waits at most ${AWAIT_MAX_SECONDS} seconds; requests expire after 24 hours.`,
            inputSchema: {
                id: z.string().describe('The id the request returned, e.g. apr_1a2b3c4d5e6f'),
                timeout_s: z
                    .number()
                    .min(0)
                    .max(AWAIT_MAX_SECONDS)
                    .default(AWAIT_DEFAULT_SECONDS)
                    .describe(`Seconds to wait, at most ${AWAIT_MAX_SECONDS}`),
            },
            annotations: { readOnlyHint: true, openWorldHint: false },
        },
        async (params: { id: string; timeout_s: number }) => awaitApproval(params.id, params.timeout_s, router, deps),
    );
}
