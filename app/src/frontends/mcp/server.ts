/**
 * MCP Server for steuererklaerung automation.
 * Provides LLM-optimized tools for Paperless-NGX, Qonto, ELSTER and the ledger store.
 *
 * Supports two transports:
 * - stdio (default): Claude Code auto-starts the server process
 * - http: Standalone HTTP server for future webhook/multi-client use
 */

import 'dotenv/config';
import { randomUUID } from 'node:crypto';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { createAppContext } from '../../core/context.ts';
import type { AppContext } from '../../core/context.ts';
import { registerDmsTools } from './tools/dms.ts';
import { registerPaperlessTools } from './tools/paperless.ts';
import { registerQontoTools } from './tools/qonto.ts';
import { registerCrossSystemTools } from './tools/cross-system.ts';
import { registerReconcileStoreTools } from './tools/reconcile-store.ts';
import { registerDocumentWorkflowTools } from './tools/document-workflow.ts';
import { registerTransactionsTools } from './tools/transactions.ts';
import { registerElsterTools } from './tools/elster.ts';
import { registerFilingTools } from './tools/filing.ts';
import { registerInvoicesTools } from './tools/invoices.ts';
import { registerContactsTools } from './tools/contacts.ts';
import { registerContractsTools } from './tools/contracts.ts';
import { registerMcpPrompts } from './prompts.ts';
import { guardTaxOnlyTools } from './tax-guard.ts';
import { guardAssistantWrites, withholdFromAssistant } from './write-guard.ts';
import { registerAwaitApprovalTool, routeWritesThroughApprovals } from './approvals.ts';
import { routeWritesThroughCommands } from './command-layer.ts';
import { registerCatalogTools } from './catalog-registry.ts';
import { assistantAutonomy, writesExposed } from '../../core/actions/assistant/autonomy.ts';
import { assistantSessionId, isAssistantServer } from '../../core/actions/assistant/change-log.ts';
import { SessionBackupGate } from '../../core/actions/assistant/session-backup.ts';
import { runConfiguredBackup } from '../../core/actions/backup-encrypted.ts';
import { createHttpMcpServer, DEFAULT_MCP_HOST } from './http-server.ts';
import { loadAppSettings, MCP_GROUPS, restrictMcpToReadOnly, type McpGroup } from '../../core/config/index.ts';
import { refusingFinTSInteraction, setFinTSInteraction } from '../../core/clients/fints/interaction.ts';

const SERVER_NAME = 'steuererklaerung';
const SERVER_VERSION = '0.1.1';

/** One per process: the child serves one assistant session, and a second HTTP connection must not snapshot again. */
const sessionBackups = new SessionBackupGate(async () => {
    await runConfiguredBackup({ reason: 'assistant-session' });
});

/**
 * A registrar for a group that has NO hand-written tool file — the group exists only for the
 * catalog actions of that domain.
 *
 * The generated tools are registered per group, so the group switch covers them: a person who
 * turns a domain off loses the domain's catalog actions too, and the ones that stay keep their
 * command layer, their approval gate and their write guard — those wrap by ANNOTATION, not by
 * group.
 */
function noHandWrittenTools(server: McpServer, ctx: AppContext): void {
    void server;
    void ctx;
}

/**
 * Group → its tool-registration function. The single source for what each group exposes.
 *
 * A registrar registers the group's HAND-WRITTEN tools. The generated tools of the catalog
 * actions that serve the same domain are registered right after them, per group — so a group is
 * never empty: either a file of hand-written tools, or the catalog actions of that domain, or
 * both.
 */
export const GROUP_REGISTRARS: Record<McpGroup, (server: McpServer, ctx: AppContext) => void> = {
    dms: registerDmsTools,
    paperless: registerPaperlessTools,
    qonto: registerQontoTools,
    transactions: registerTransactionsTools,
    reconcile: registerReconcileStoreTools,
    documentWorkflow: registerDocumentWorkflowTools,
    crossSystem: registerCrossSystemTools,
    elster: registerElsterTools,
    invoices: registerInvoicesTools,
    contacts: registerContactsTools,
    contracts: registerContractsTools,
    filing: registerFilingTools,
    // The three groups that exist only for the catalog: they have no hand-written tool file.
    workspace: noHandWrittenTools,
    projects: noHandWrittenTools,
    financing: noHandWrittenTools,
};

export interface McpToolInfo {
    name: string;
    title: string;
    description: string;
    /** false ⇒ a mutating tool (exposed only with mcp.allowWrite). */
    readOnly: boolean;
    /**
     * The `openWorldHint` annotation: true ⇒ the tool leaves the machine (the network, another
     * service). It is READ OFF the registration, not from a second list — so the test can see
     * what the server really tells the client.
     */
    openWorld: boolean;
}
export interface McpGroupTools {
    /**
     * The group the tools belong to. Every tool belongs to a domain — the generated tools of the
     * catalog included, because a catalog action carries the group of the domain it serves. So
     * there is no `catalog` group: every group can be switched off, and every tool with it.
     */
    group: McpGroup;
    tools: McpToolInfo[];
}

/** Tool config as seen at registration time (the 2nd arg of server.registerTool). */
interface ToolConfig {
    title?: string;
    description?: string;
    annotations?: { readOnlyHint?: boolean; openWorldHint?: boolean };
}

/**
 * A stub that records what a registration would register, without running anything.
 *
 * Handlers are never invoked, so `ctx`'s clients are not used; registration only reads
 * `ctx.config`.
 */
function recordingServer(tools: McpToolInfo[]): McpServer {
    return {
        registerTool: (name: string, config: ToolConfig) => {
            tools.push({
                name,
                title: config?.title ?? name,
                description: config?.description ?? '',
                readOnly: config?.annotations?.readOnlyHint !== false,
                openWorld: config?.annotations?.openWorldHint === true,
            });
            return undefined;
        },
    } as unknown as McpServer;
}

/**
 * Enumerate EVERY tool of EVERY group with its title/description/read-only flag — derived
 * from the real registration code via a recording stub (no second list to drift). Handlers
 * are never invoked, so `ctx`'s clients are not used; registration only reads `ctx.config`.
 * Ignores the enabled/allowWrite settings on purpose: the UI shows the full catalogue.
 *
 * The GENERATED tools are part of their group here, exactly as they are in the running server:
 * a group's list holds its hand-written tools AND the catalog actions that serve the domain.
 */
export function describeMcpTools(ctx: AppContext): McpGroupTools[] {
    return MCP_GROUPS.map((group) => {
        const tools: McpToolInfo[] = [];
        const server = recordingServer(tools);
        try {
            GROUP_REGISTRARS[group](server, ctx);
        } catch {
            /* a group that can't introspect (e.g. missing config) just lists what it managed */
        }
        try {
            registerCatalogTools(server, group);
        } catch {
            /* same: a group whose catalog actions cannot be read lists what it managed */
        }
        return { group, tools };
    });
}

/**
 * Create a configured McpServer, exposing only the tool groups enabled in the workspace
 * config (`mcp.groups`) and — unless `mcp.allowWrite` is set — omitting the mutating
 * tools. This governs what external clients (ChatGPT, Claude Code, …) can use.
 *
 * `restrictMcpToReadOnly` can only take `allowWrite` away: an agent the app spawned itself passes
 * `STEUER_MCP_READONLY` and gets the read-only catalogue regardless of the manifest.
 */
export function createMcpServerWithTools(ctx: AppContext): McpServer {
    const server = new McpServer({
        name: SERVER_NAME,
        version: SERVER_VERSION,
    });

    const mcp = restrictMcpToReadOnly(loadAppSettings().mcp);
    if (!mcp.enabled) return server; // expose nothing

    // Read-only enrichment-workflow prompts — always exposed (no allowWrite gate).
    // Registered before the write-tool gate below so the wrapper never touches them.
    registerMcpPrompts(server, ctx);

    // Gate the mutating tools centrally — identified by each tool's own `readOnlyHint`
    // annotation, so there is no hand-maintained name list to drift as tools are added.
    if (!writesExposed(mcp)) {
        const orig = server.registerTool.bind(server);
        server.registerTool = ((
            name: string,
            config: { annotations?: { readOnlyHint?: boolean } },
            ...rest: unknown[]
        ) =>
            config?.annotations?.readOnlyHint === false
                ? undefined
                : (orig as (...a: unknown[]) => unknown)(name, config, ...rest)) as typeof server.registerTool;
    }
    guardTaxOnlyTools(server);
    const session = assistantSessionId();
    // The approval router goes in before the guard: the first wrapper installed runs first, so a
    // queued call is not yet a write (no backup, no change-log line) and an approved one runs
    // through the guard like any other.
    const autonomy = assistantAutonomy();
    const router =
        autonomy && autonomy !== 'read-only'
            ? routeWritesThroughApprovals(server, { session: session ?? 'assistant', autonomy })
            : null;
    if (session) guardAssistantWrites(server, { session, gate: sessionBackups });
    if (isAssistantServer()) withholdFromAssistant(server);
    // The command layer goes in LAST: it must wrap the actual execution and not the queueing.
    // A call that needs approval is queued by the router above and returns there — no journal
    // row; the approved call runs later through the guard and reaches the command layer, which
    // leaves exactly one row. A read tool never enters it at all.
    routeWritesThroughCommands(server);

    // Every group registers its hand-written tools AND the generated tools of the catalog actions
    // that serve the same domain. The generated ones come LAST inside the group, so a generated
    // tool never shadows a hand-written one — and they go after the approval router, the write
    // guard and the command layer, so they queue, are blocked and are journalled exactly like
    // every other write.
    //
    // The tiers come with the group: a tier belongs to the ACTION, not to the group it is exposed
    // in — so it does not matter which group is switched off.
    for (const group of MCP_GROUPS) {
        if (!mcp.groups[group]) continue;
        GROUP_REGISTRARS[group](server, ctx);
        registerCatalogTools(server, group);
    }
    if (router) registerAwaitApprovalTool(server, router);

    return server;
}

export interface StartMcpServerOptions {
    transport?: 'stdio' | 'http';
    port?: number;
    host?: string;
}

export async function startMcpServer(options: StartMcpServerOptions = {}): Promise<void> {
    const { transport: mode = 'stdio', port = 3020, host = DEFAULT_MCP_HOST } = options;
    // Undo the CLI entry's terminal TAN prompt: under stdio transport, stdin IS the MCP protocol
    // channel, so a bank prompt would read protocol bytes as a TAN and corrupt the session. Beyond
    // that, a TAN is the user's second factor — an agent must not be able to answer one. Resetting
    // to the refusing default makes a FinTS call fail with a clear message instead.
    setFinTSInteraction(refusingFinTSInteraction());
    const ctx = createAppContext();

    if (mode === 'http') {
        const transports = new Map<string, StreamableHTTPServerTransport>();

        const app = createHttpMcpServer({
            port,
            serverName: SERVER_NAME,
            version: SERVER_VERSION,
            createServer: () => {
                const server = createMcpServerWithTools(ctx);
                const transport = new StreamableHTTPServerTransport({
                    sessionIdGenerator: () => randomUUID(),
                    enableJsonResponse: true,
                    onsessioninitialized: (sessionId: string) => {
                        console.error(`[mcp] Session ${sessionId} initialized (${transports.size + 1} active)`);
                        transports.set(sessionId, transport);
                    },
                });
                server.server.onclose = async () => {
                    const sid = transport.sessionId;
                    if (sid && transports.has(sid)) {
                        transports.delete(sid);
                        console.error(`[mcp] Session ${sid} closed (${transports.size} active)`);
                    }
                };
                return { server, transport };
            },
        });

        app.listen(port, host, () => {
            console.error(`[mcp] ${SERVER_NAME} v${SERVER_VERSION} listening on http://${host}:${port}/mcp`);
        });
    } else {
        // stdio transport — Claude Code auto-starts and manages this process
        const server = createMcpServerWithTools(ctx);
        const transport = new StdioServerTransport();
        await server.connect(transport);
        // @gjsify/process auto-resumes the stdin read stream when the SDK attaches
        // its `.on('data')` listener, exactly like Node.
        //
        // Park until the CLIENT GOES AWAY — not forever. This used to be
        // `new Promise<never>(() => {})`, which nothing can ever settle, so a
        // server whose client died just kept running. The evidence is the parent
        // pointer: several of these were found REPARENTED TO `systemd --user`
        // (PPID 1's user instance), which only happens once the process that
        // spawned them is gone — a live client keeps the pipe's write end open, so
        // an EOF-less park means the process can only ever be reaped by hand.
        //
        // Do NOT count concurrently-running servers as leaks: several Claude Code
        // sessions can be open at once and each legitimately owns one. The
        // liveness test is whether a process still has a LIVE client ancestor, not
        // whether it belongs to the session doing the counting — getting that
        // backwards kills healthy servers out from under parallel sessions.
        //
        // stdin EOF is the signal: for a stdio child, the parent closing the pipe
        // IS "you are done". The MCP SDK will not report it — its
        // StdioServerTransport attaches only `data` and `error` to stdin and calls
        // `close()` (hence `onclose`) solely on an explicit shutdown, so EOF
        // handling is deliberately left to the server author.
        await new Promise<void>((resolve) => {
            // CHAIN, never clobber: `server.connect()` already installed the
            // Protocol's own `onclose` for its bookkeeping, and overwriting it
            // would silently disable the SDK's cleanup.
            const sdkOnClose = transport.onclose;
            transport.onclose = () => {
                sdkOnClose?.();
                resolve();
            };
            process.stdin.once('end', resolve);
            process.stdin.once('close', resolve);
        });
        console.error('[mcp] client disconnected (stdin closed) — exiting');
        // An explicit exit, because returning is not enough: the GJS runtime loop
        // this CLI arms keeps the process parked at 0 % CPU with nothing left to
        // serve, and only `process.exit()` tears the GLib loop down. `return` in
        // front is the house rule — a bare `process.exit()` under GJS schedules the
        // exit and keeps running, which double-exits.
        return process.exit(0);
    }
}
