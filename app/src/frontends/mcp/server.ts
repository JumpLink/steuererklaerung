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
import { registerMcpPrompts } from './prompts.ts';
import { guardTaxOnlyTools } from './tax-guard.ts';
import { guardAssistantWrites } from './write-guard.ts';
import { AWAIT_APPROVAL_TOOL, registerAwaitApprovalTool, routeWritesThroughApprovals } from './approvals.ts';
import { routeWritesThroughCommands } from './command-layer.ts';
import { registerCatalogTools } from './catalog-registry.ts';
import { openToolsByName, type ToolOpenerOptions } from './open-tools.ts';
import { assistantSetup, startTools } from '../../core/actions/assistant/start-tools.ts';
import { CATALOG } from '../../core/commands/catalog/index.ts';
import { loadManifest } from '../../core/config/manifest.ts';
import type { Manifest } from '../../core/config/schema/manifest.ts';
import { asksInChat, assistantAutonomy, writesExposed } from '../../core/actions/assistant/autonomy.ts';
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
 * Every tool is a catalog action, so a group's list is the catalog actions that serve its domain.
 */
export function describeMcpTools(_ctx: AppContext): McpGroupTools[] {
    return MCP_GROUPS.map((group) => {
        const tools: McpToolInfo[] = [];
        const server = recordingServer(tools);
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

    // The app's own assistant begins with few tools and switches others on by name. Before everything else, so
    // that it sees the tools as they are finally registered, behind all guards.
    const listAll = isAssistantServer() ? openToolsByName(server, assistantToolStart()) : null;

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
            ? routeWritesThroughApprovals(server, {
                  session: session ?? 'assistant',
                  autonomy,
                  askedInChat: asksInChat(),
              })
            : null;
    if (session) guardAssistantWrites(server, { session, gate: sessionBackups });
    // The command layer goes in LAST: it must wrap the actual execution and not the queueing.
    // A call that needs approval is queued by the router above and returns there — no journal
    // row; the approved call runs later through the guard and reaches the command layer, which
    // leaves exactly one row. A read tool never enters it at all.
    routeWritesThroughCommands(server);

    // Every group registers the catalog actions that serve its domain. They go after the approval
    // router, the write guard and the command layer, so they queue, are blocked and are
    // journalled like every other write. A person-only action is never registered at all.
    //
    // The tiers come with the group: a tier belongs to the ACTION, not to the group it is exposed
    // in — so it does not matter which group is switched off.
    for (const group of MCP_GROUPS) {
        if (!mcp.groups[group]) continue;
        registerCatalogTools(server, group);
    }
    if (router) registerAwaitApprovalTool(server, router);
    listAll?.();

    return server;
}

/** What each group is about, for the model that looks for a tool. */
const AREA_WORDS: Readonly<Record<McpGroup, string>> = {
    dms: 'receipts, documents',
    paperless: 'the Paperless archive',
    qonto: 'Qonto accounts and invoices',
    transactions: 'account files, bank fetch',
    reconcile: 'open items, filed returns, assessments',
    documentWorkflow: 'document rules, mailbox',
    crossSystem: 'matching, expense rules',
    elster: 'tax reports, categories, refunds, splits',
    invoices: 'outgoing and recurring invoices',
    contacts: 'customers, suppliers',
    contracts: 'contracts',
    workspace: 'settings, backups, journal',
    projects: 'projects, time',
    filing: 'check and prepare returns',
    financing: 'loans, budget',
};

/** What the assistant starts with, by the person's setup. A manifest that cannot be read is no setup. */
function assistantToolStart(): ToolOpenerOptions {
    let manifest: Manifest | null = null;
    try {
        manifest = loadManifest();
    } catch {
        // Nothing set up yet, or a broken file: the tools say so when they are called.
    }
    const start = startTools(assistantSetup(manifest), (tool) => CATALOG[tool]?.requiresCapability);
    return {
        // The answer to a request the assistant made itself, so it is never looked up.
        start: new Set([...start, AWAIT_APPROVAL_TOOL]),
        areaOf: (tool) => CATALOG[tool]?.group ?? 'workspace',
        areas: AREA_WORDS,
    };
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
