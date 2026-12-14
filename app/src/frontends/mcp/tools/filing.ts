/**
 * The ELSTER filing MCP tool that is still hand-written: `request_submission`.
 *
 * Every other tool of the filing group is a catalog action now (issue #304, step 2c, PR 7). This one
 * moves with the next commit, which turns it into an action too.
 */

import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { AppContext } from '../../../core/context.ts';
import { assistantSessionId } from '../../../core/actions/assistant/change-log.ts';
import { requestSubmission } from '../../../core/actions/assistant/submission-request.ts';
import { mcpErrorFrom, mcpSuccess } from '../types.ts';

/** The filing tool: the request to submit. Registered under the group `filing`. */
export function registerFilingTools(server: McpServer, _ctx: AppContext): void {
    // ── request_submission ──────────────────────────────────────────────
    server.registerTool(
        'request_submission',
        {
            title: 'Request submission to ELSTER (the person confirms)',
            description:
                'Ask the person to send a finished return to ELSTER. This does NOT send anything: it checks that the return is ready (snapshot, cross-checks, ERiC), refuses with the blockers if not, and otherwise queues a request whose summary the person reads in the app. The person types the keystore PIN themselves and the app signs off and sends. Afterwards call `assistant_await_approval` with the returned id to learn the outcome. Use mode "test" first (ELSTER discards it); "live" is the real transmission.',
            inputSchema: {
                entity: z.string().describe('Ledger entity id as configured in steuererklaerung.json'),
                form: z.enum(['ustva', 'euer', 'uste', 'gewst', 'feststellung']).describe('Which return'),
                year: z.number().describe('Tax year, e.g. 2025'),
                period: z.string().optional().describe('USt-VA only: YYYY-Qn or YYYY-MM'),
                mode: z.enum(['test', 'live']).default('test').describe('test = Testmerker, live = real'),
            },
            annotations: { readOnlyHint: false, idempotentHint: false, openWorldHint: false },
        },
        async (params) => {
            try {
                const out = await requestSubmission(params, assistantSessionId() ?? 'assistant');
                if (!out.ok) {
                    return mcpSuccess({
                        status: 'refused',
                        message: 'The return is not ready to be sent. Nothing was queued.',
                        blockers: out.blockers,
                    });
                }
                return mcpSuccess({
                    status: 'approval_pending',
                    id: out.record.id,
                    message: `Waiting for the person. Call assistant_await_approval with id ${out.record.id}.`,
                });
            } catch (err) {
                return mcpErrorFrom(err);
            }
        },
    );
}
