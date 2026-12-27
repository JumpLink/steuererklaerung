/**
 * The assistant's approval queue (ADR 0008): tiers, routing per autonomy level, the await tool, and
 * `request_submission`. A temp ledger and made-up tools throughout; nothing calls ERiC.
 */
import { afterEach, beforeEach, describe, expect, it } from '@gjsify/unit';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';

import {
    claimApprovalRequest,
    decideApprovalRequest,
    getApprovalRequest,
    listApprovalRequests,
    APPROVAL_TTL_MS,
    type ApprovalStoreOptions,
} from '../../../src/core/actions/assistant/approvals.ts';
import { approvalArgsText } from '../../../src/core/actions/assistant/tool-words.ts';
import { assistantAutonomy, needsApproval, writesExposed } from '../../../src/core/actions/assistant/autonomy.ts';
import { CATALOG, listCatalogActions } from '../../../src/core/commands/catalog/index.ts';
import { requestSubmission } from '../../../src/core/actions/assistant/submission-request.ts';
import { SessionBackupGate } from '../../../src/core/actions/assistant/session-backup.ts';
import type { AssistantAutonomy } from '../../../src/core/config/schema/app-settings.ts';
import { isNeverUnattended, isSelfQueueing, writeTierOf } from '../../../src/core/actions/assistant/write-tiers.ts';
import { ASSISTANT_AUTONOMY_ENV, ASSISTANT_ENV } from '../../../src/core/actions/assistant/change-log.ts';
import {
    registerAllCatalogTools,
    registerCatalogToolTiersForAllGroups,
    withheldToolNames,
} from '../../../src/frontends/mcp/catalog-registry.ts';
import { awaitApproval, routeWritesThroughApprovals } from '../../../src/frontends/mcp/approvals.ts';
import { guardAssistantWrites } from '../../../src/frontends/mcp/write-guard.ts';
import type { SubmissionOverview } from '../../../src/core/actions/elster/submission-overview.ts';

type Handler = (...a: unknown[]) => Promise<{ isError?: boolean; content: { text: string }[] }>;

function stubServer() {
    const handlers: Record<string, Handler> = {};
    const server = {
        registerTool: (name: string, _c: unknown, cb: Handler) => {
            handlers[name] = cb;
            return undefined;
        },
    } as unknown as McpServer;
    return { server, handlers };
}

const body = (r: { content: { text: string }[] }) => JSON.parse(r.content[0].text) as Record<string, unknown>;

export default async () => {
    await describe('assistant approvals', async () => {
        let dir = '';
        let store: ApprovalStoreOptions;
        let clock = 0;

        beforeEach(() => {
            // `lock_period` is an action: its approval tier is a field of the action, not a name list.
            registerCatalogToolTiersForAllGroups();
            dir = mkdtempSync(join(tmpdir(), 'approvals-test-'));
            clock = Date.parse('2026-12-10T10:00:00Z');
            store = { dbPath: join(dir, 'ledger.db'), signalPath: join(dir, 'signal'), now: () => new Date(clock) };
        });
        afterEach(() => rmSync(dir, { recursive: true, force: true }));

        const noSleep = { sleep: async () => undefined, now: () => clock };

        await it('derives exactly one tier for every write, from the action’s own fields', async () => {
            // The tier is a function of the action (`catalogToolTier`), so a write cannot be in two
            // tiers; what must hold is that the approval set and the never-offered set are the ones
            // ADR 0008 names.
            const writes = listCatalogActions().filter((a) => a.effects !== 'read');
            const never = new Set(withheldToolNames());
            const approval = writes
                .filter((a) => a.approval && !never.has(a.name))
                .map((a) => a.name)
                .sort();
            expect(approval).toStrictEqual([
                'cancel_outgoing_invoice',
                'cancel_qonto_invoice',
                'delete_receipt',
                'finalize_outgoing_invoice',
                'finalize_qonto_invoice',
                'lock_period',
                'merge_duplicate_invoices',
                'request_submission',
                'send_qonto_invoice',
                'send_recurring_invoice_email',
                'write_deadlines_ics',
                'write_recurring_invoices_ics',
                'write_revenue_listing',
            ]);
            expect(writes.filter((a) => a.approval && never.has(a.name)).map((a) => a.name)).toStrictEqual([]);
            expect([...never].includes('submit_filing') && [...never].includes('sign_off_filing')).toBe(true);
        });

        await it('resolves the autonomy level from the environment, only under the marker', async () => {
            expect(assistantAutonomy({})).toBe(null);
            expect(assistantAutonomy({ [ASSISTANT_ENV]: '1' })).toBe('autonomous');
            expect(assistantAutonomy({ [ASSISTANT_ENV]: '1', [ASSISTANT_AUTONOMY_ENV]: 'confirm-writes' })).toBe(
                'confirm-writes',
            );
            expect(assistantAutonomy({ [ASSISTANT_ENV]: '1', [ASSISTANT_AUTONOMY_ENV]: 'typo' })).toBe('read-only');
        });

        await it('exposes writes by autonomy for the assistant and by allowWrite for everyone else', async () => {
            const off = { allowWrite: false } as never;
            const a = (level: string) => ({ [ASSISTANT_ENV]: '1', [ASSISTANT_AUTONOMY_ENV]: level });
            expect(writesExposed(off, a('autonomous'))).toBe(true);
            expect(writesExposed(off, a('confirm-writes'))).toBe(true);
            expect(writesExposed(off, a('read-only'))).toBe(false);
            expect(writesExposed(off, {})).toBe(false);
            expect(writesExposed({ allowWrite: true } as never, {})).toBe(true);
            expect(writesExposed(off, { ...a('autonomous'), STEUER_MCP_READONLY: '1' })).toBe(false);
        });

        await it('never lists a withheld tool', async () => {
            const { server, handlers } = stubServer();
            registerAllCatalogTools(server);
            for (const t of withheldToolNames()) expect([t, t in handlers]).toStrictEqual([t, false]);
            expect(Object.keys(handlers).length > 0).toBe(true);
        });

        function routed(autonomy: AssistantAutonomy) {
            const { server, handlers } = stubServer();
            const logPath = join(dir, 'log.ndjson');
            let backups = 0;
            const router = routeWritesThroughApprovals(server, { session: 'ses_t', autonomy, store });
            guardAssistantWrites(server, {
                session: 'ses_t',
                logPath,
                gate: new SessionBackupGate(() => {
                    backups++;
                }),
            });
            const ran: unknown[] = [];
            const w = (name: string) =>
                server.registerTool(
                    name,
                    { title: name, annotations: { readOnlyHint: false }, inputSchema: {} } as never,
                    (async (args: unknown) => {
                        ran.push([name, args]);
                        return { content: [{ type: 'text', text: '{"done":true}' }] };
                    }) as never,
                );
            return { handlers, router, ran, w, backups: () => backups };
        }

        await it('runs an autonomous write straight away, queues an approval-tier one without running it', async () => {
            const r = routed('autonomous');
            r.w('lock_period');
            r.w('remove_filing');
            await r.handlers.remove_filing({ a: 1 }, {});
            expect(r.ran.length).toBe(1);
            const out = body(await r.handlers.lock_period({ id: 'x' }, {}));
            expect(out.status).toBe('approval_pending');
            expect(r.ran.length).toBe(1);
            expect(listApprovalRequests('pending', store).length).toBe(1);
            expect(existsSync(join(dir, 'signal'))).toBe(true);
        });

        await it('executes an approved call once, through the write guard', async () => {
            const r = routed('autonomous');
            r.w('lock_period');
            const id = body(await r.handlers.lock_period({ id: 'x' }, {})).id as string;
            expect(r.backups()).toBe(0);
            expect(decideApprovalRequest(id, 'approved', store)).toBe(true);
            const out = body((await awaitApproval(id, 5, r.router, noSleep)) as never);
            expect(out.status).toBe('executed');
            expect(r.ran).toStrictEqual([['lock_period', { id: 'x' }]]);
            expect(r.backups()).toBe(1);
            const again = body((await awaitApproval(id, 5, r.router, noSleep)) as never);
            expect(again.status).toBe('executed');
            expect(r.ran.length).toBe(1);
            expect(claimApprovalRequest(id, 'approved', store)).toBe(false);
        });

        await it('fails a request stored under a tool name that no longer exists', async () => {
            const old = routed('autonomous');
            old.w('lock_period');
            const id = body(await old.handlers.lock_period({ id: 'x' }, {})).id as string;
            // A release deleted the tool: the new server's router does not know the name.
            const next = routed('autonomous');
            next.w('remove_filing');
            expect(decideApprovalRequest(id, 'approved', store)).toBe(true);
            const out = body((await awaitApproval(id, 5, next.router, noSleep)) as never);
            expect(out.status).toBe('failed');
            expect(next.ran.length).toBe(0);
            expect(JSON.stringify(out.result)).toContain('lock_period');
            expect(JSON.stringify(out.result)).toContain('not available');
        });

        await it('does not run a rejected call and reports it', async () => {
            const r = routed('autonomous');
            r.w('lock_period');
            const id = body(await r.handlers.lock_period({}, {})).id as string;
            decideApprovalRequest(id, 'rejected', store);
            expect(body((await awaitApproval(id, 5, r.router, noSleep)) as never).status).toBe('rejected');
            expect(r.ran.length).toBe(0);
        });

        await it('expires a request nobody decided in time', async () => {
            const r = routed('autonomous');
            r.w('lock_period');
            const id = body(await r.handlers.lock_period({}, {})).id as string;
            clock += APPROVAL_TTL_MS + 1000;
            expect(body((await awaitApproval(id, 5, r.router, noSleep)) as never).status).toBe('expired');
            expect(decideApprovalRequest(id, 'approved', store)).toBe(false);
            expect(r.ran.length).toBe(0);
        });

        await it('stays pending after the timeout and says to call again', async () => {
            const r = routed('autonomous');
            r.w('lock_period');
            const id = body(await r.handlers.lock_period({}, {})).id as string;
            const sleep = async (ms: number) => {
                clock += ms;
            };
            const out = body((await awaitApproval(id, 2, r.router, { sleep, now: () => clock })) as never);
            expect(out.status).toBe('pending');
        });

        await it('routes every write through approval under confirm-writes', async () => {
            const r = routed('confirm-writes');
            r.w('remove_filing');
            const out = body(await r.handlers.remove_filing({}, {}));
            expect(out.status).toBe('approval_pending');
            expect(r.ran.length).toBe(0);
            expect(needsApproval('remove_filing', 'confirm-writes')).toBe(true);
            expect(needsApproval('remove_filing', 'autonomous')).toBe(false);
            expect(needsApproval('request_submission', 'confirm-writes')).toBe(false);
        });

        await it('resolves the full level, and still reads an unknown value as read-only', async () => {
            const env = (level: string) => ({ [ASSISTANT_ENV]: '1', [ASSISTANT_AUTONOMY_ENV]: level });
            expect(assistantAutonomy(env('full'))).toBe('full');
            expect(assistantAutonomy(env(' FULL '))).toBe('full');
            expect(assistantAutonomy(env('fully'))).toBe('read-only');
            expect(writesExposed({ allowWrite: false } as never, env('full'))).toBe(true);
            expect(writesExposed({ allowWrite: true } as never, { ...env('full'), STEUER_MCP_READONLY: '1' })).toBe(
                false,
            );
            // An external client has no level: `full` in the environment means nothing without the marker.
            expect(assistantAutonomy({ [ASSISTANT_AUTONOMY_ENV]: 'full' })).toBe(null);
        });

        await it('runs an approval-tier write directly under full, through the guard', async () => {
            const r = routed('full');
            r.w('lock_period');
            r.w('remove_filing');
            expect(needsApproval('lock_period', 'full')).toBe(false);
            expect(writeTierOf('lock_period')).toBe('approval');
            expect(needsApproval('lock_period', 'autonomous')).toBe(true);
            expect(r.router.has('lock_period')).toBe(false);
            const out = body(await r.handlers.lock_period({ year: 2025 }, {}));
            expect(out.done).toBe(true);
            expect(r.ran.length).toBe(1);
            expect(listApprovalRequests(undefined, store).length).toBe(0);
        });

        await it('lists the never-unattended writes as approval-tier facts that queue at every level', async () => {
            // The fact is a field of the action (`neverUnattended`), not a name list.
            const neverUnattended = ['request_submission'];
            expect(
                listCatalogActions()
                    .filter((a) => a.neverUnattended)
                    .map((a) => a.name),
            ).toStrictEqual(neverUnattended);
            for (const tool of neverUnattended) {
                expect([tool, writeTierOf(tool)]).toStrictEqual([tool, 'approval']);
                expect(isNeverUnattended(`steuererklaerung.${tool}`)).toBe(true);
            }
            expect(isNeverUnattended('lock_period')).toBe(false);
            // At every level the tool either queues itself or the generic queue holds it back.
            for (const level of ['autonomous', 'confirm-writes', 'read-only', 'full'] as const) {
                for (const tool of neverUnattended) {
                    expect([level, tool, isSelfQueueing(tool) || needsApproval(tool, level)]).toStrictEqual([
                        level,
                        tool,
                        true,
                    ]);
                }
            }
        });

        await it('keeps request_submission self-queueing under full: not wrapped, and the level never reaches it', async () => {
            const r = routed('full');
            r.w('request_submission');
            expect(r.router.has('request_submission')).toBe(false);
            const fs = await import('node:fs');
            for (const file of [
                'src/core/actions/assistant/submission-request.ts',
                'src/core/commands/catalog/filing-actions.ts',
            ]) {
                expect([file, /autonomy/i.test(fs.readFileSync(file, 'utf-8'))]).toStrictEqual([file, false]);
            }
        });

        await it('still queues a submission summary the agent cannot approve, whatever the level', async () => {
            const overview = async () =>
                ({
                    ericAvailable: true,
                    ericVersion: '1',
                    forms: [
                        {
                            title: 'Anlage EÜR',
                            snapshot: { id: 's1', period: null, figures: { headline: { gewinn: 1 } } },
                            testBlockers: [],
                            liveBlockers: [],
                            ericWarnings: [],
                            isTestArtifact: true,
                        },
                    ],
                }) as unknown as SubmissionOverview;
            const saved = { ...process.env };
            process.env[ASSISTANT_ENV] = '1';
            process.env[ASSISTANT_AUTONOMY_ENV] = 'full';
            try {
                const out = await requestSubmission({ entity: 'e', year: 2025, form: 'euer', mode: 'live' }, 'ses', {
                    overview,
                    store,
                });
                expect(out.ok).toBe(true);
                if (!out.ok) return;
                expect(getApprovalRequest(out.record.id, store)?.status).toBe('pending');
                expect(getApprovalRequest(out.record.id, store)?.kind).toBe('submission');
            } finally {
                for (const key of [ASSISTANT_ENV, ASSISTANT_AUTONOMY_ENV]) {
                    if (saved[key] === undefined) delete process.env[key];
                    else process.env[key] = saved[key];
                }
            }
        });

        await it('never registers a withheld tool under full', async () => {
            const { server, handlers } = stubServer();
            routeWritesThroughApprovals(server, { session: 'ses_t', autonomy: 'full', store });
            registerAllCatalogTools(server);
            for (const t of withheldToolNames()) expect([t, t in handlers]).toStrictEqual([t, false]);
            expect(Object.keys(handlers).length > 0).toBe(true);
        });

        await it('refuses request_submission when the return is not ready', async () => {
            const overview = async () =>
                ({
                    ericAvailable: true,
                    ericVersion: '1',
                    forms: [
                        {
                            title: 'X',
                            snapshot: { id: 's1' },
                            testBlockers: ['No sign-off.'],
                            liveBlockers: ['No sign-off.'],
                            ericWarnings: [],
                            isTestArtifact: true,
                        },
                    ],
                }) as unknown as SubmissionOverview;
            const out = await requestSubmission({ entity: 'e', year: 2025, form: 'euer', mode: 'test' }, 'ses', {
                overview,
                store,
            });
            expect(out.ok).toBe(false);
            expect(listApprovalRequests(undefined, store).length).toBe(0);
        });

        await it('queues a submission summary when ready, and it has no bare approve and no PIN', async () => {
            const overview = async () =>
                ({
                    ericAvailable: true,
                    ericVersion: '1',
                    forms: [
                        {
                            title: 'Anlage EÜR',
                            snapshot: { id: 's1', period: null, figures: { headline: { gewinn: 1 } } },
                            testBlockers: [],
                            liveBlockers: [],
                            ericWarnings: [],
                            isTestArtifact: true,
                        },
                    ],
                }) as unknown as SubmissionOverview;
            const out = await requestSubmission({ entity: 'e', year: 2025, form: 'euer', mode: 'test' }, 'ses', {
                overview,
                store,
            });
            expect(out.ok).toBe(true);
            if (!out.ok) return;
            const rec = getApprovalRequest(out.record.id, store);
            expect(rec?.kind).toBe('submission');
            expect((rec?.details as { snapshotId: string } | null)?.snapshotId).toBe('s1');
            expect(JSON.stringify(rec).toLowerCase().includes('pin')).toBe(false);
            let threw = false;
            try {
                decideApprovalRequest(out.record.id, 'approved', store);
            } catch {
                threw = true;
            }
            expect(threw).toBe(true);
            expect(decideApprovalRequest(out.record.id, 'rejected', store)).toBe(true);
        });

        await it('shows the arguments complete, with hidden characters spelled out', () => {
            const last = 'document 999 goes to the trash';
            const text = approvalArgsText({ groups: [...Array(200).fill('\n"harmless"'), last] });
            expect(text).toContain(last);
            expect(JSON.parse(text).groups.length).toBe(201);
            expect(approvalArgsText({ to: 'a\u202eb\u200b@example.org' })).toContain(
                'a\\u{202e}b\\u{200b}@example.org',
            );
            expect(approvalArgsText({ to: 'Müller – 5 € 👍' })).toContain('Müller – 5 € 👍');
        });

        await it('puts no PIN field in the approval tool schemas', async () => {
            const fs = await import('node:fs');
            // `request_submission` is a catalog action of the filing group.
            const req = Object.keys(
                (CATALOG['request_submission'].input as unknown as { shape: Record<string, unknown> }).shape,
            ).join(' ');
            expect(req.length > 20).toBe(true);
            expect(/\bpin\b/i.test(req)).toBe(false);
            const approvals = fs.readFileSync('src/frontends/mcp/approvals.ts', 'utf-8');
            const aw = approvals.slice(
                approvals.indexOf('inputSchema'),
                approvals.indexOf('annotations', approvals.indexOf('inputSchema')),
            );
            expect(/\bpin\b/i.test(aw)).toBe(false);
        });
    });
};
