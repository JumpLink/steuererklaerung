/**
 * The assistant's server starts with few tools and switches others on when the model asks for them by name.
 *
 * Why, and which ones: `core/actions/assistant/start-tools.ts`. Only for the app's own assistant
 * (`STEUER_ASSISTANT=1`); a client the person connects gets the whole list as before.
 *
 * **`open_tools` runs nothing.** It makes tools visible, and each is then called by its own name with its own
 * arguments, so lotsman's gate, the tiers, the approvals and the change log see what they always saw. Tools that
 * were never registered (a group that is off, a withheld one, writes under `read-only`) cannot be opened.
 *
 * **Whether an agent takes new tools during a chat is not assumed.** MCP has `tools/list_changed` for it, and an
 * agent that listens asks for the list again at once. One that does not is told apart by that: the tools it was
 * refused are remembered under its name and are there from the start of its next chat.
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import type { McpServer, RegisteredTool } from '@modelcontextprotocol/sdk/server/mcp.js';
import { ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';

import { userDataDir } from '../../core/paths.ts';

export const OPEN_TOOLS = 'open_tools';

/** How long an agent has to ask for the list again. */
const RELIST_MS = 3000;
/** What an agent needs to put a new list to use. Measured by lotsman: OpenCode 2.1.4 has none 200 ms after it. */
const TAKEN_IN_MS = 600;
/** So many remembered tools at most: they count towards the size of the start. */
const REMEMBERED_MAX = 10;

type Json = Record<string, unknown>;

/**
 * A tool as the model needs it. What goes: the name of the schema language, the limits of a safe integer, a title
 * that only repeats the name, and `execution`, which no agent here reads. The annotations stay: lotsman reads them.
 */
export function slimTool(tool: Json): Json {
    const { execution: _execution, title, ...rest } = tool;
    return {
        ...rest,
        ...(title === undefined || title === tool.name ? {} : { title }),
        inputSchema: slimSchema(tool.inputSchema),
    };
}

function slimSchema(value: unknown): unknown {
    if (Array.isArray(value)) return value.map(slimSchema);
    if (typeof value !== 'object' || value === null) return value;
    const out: Json = {};
    for (const [key, inner] of Object.entries(value)) {
        if (key === '$schema' && typeof inner === 'string') continue;
        if (key === 'maximum' && inner === Number.MAX_SAFE_INTEGER) continue;
        if (key === 'minimum' && inner === Number.MIN_SAFE_INTEGER) continue;
        out[key] = slimSchema(inner);
    }
    return out;
}

/** The tools an agent could not take during a chat, by the name it gives itself. */
export interface OpenedMemory {
    read(client: string): readonly string[];
    add(client: string, tools: readonly string[]): void;
}

export function openedMemory(path = join(userDataDir(), 'assistant-tools.json')): OpenedMemory {
    const load = (): Record<string, string[]> => {
        try {
            const raw: unknown = existsSync(path) ? JSON.parse(readFileSync(path, 'utf-8')) : {};
            return typeof raw === 'object' && raw !== null ? (raw as Record<string, string[]>) : {};
        } catch {
            return {};
        }
    };
    return {
        read: (client) => {
            const list = Object.entries(load()).find(([name]) => name === client)?.[1];
            return Array.isArray(list) ? list.filter((name) => typeof name === 'string').slice(0, REMEMBERED_MAX) : [];
        },
        add: (client, tools) => {
            const all = new Map(Object.entries(load()));
            const before = Array.isArray(all.get(client)) ? (all.get(client) ?? []) : [];
            all.set(client, [...new Set([...tools, ...before])].slice(0, REMEMBERED_MAX));
            try {
                mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
                writeFileSync(path, `${JSON.stringify(Object.fromEntries(all), null, 2)}\n`, { mode: 0o600 });
            } catch (err) {
                console.error(`[mcp] ${path} not written: ${err instanceof Error ? err.message : err}`);
            }
        },
    };
}

export interface ToolOpenerOptions {
    /** The tools a chat begins with. A name that is not registered is passed over. */
    readonly start: ReadonlySet<string>;
    /** The area `open_tools` lists a tool under. */
    readonly areaOf: (tool: string) => string;
    /** What each area is about, in a few words. An area without a word here is listed by its name. */
    readonly areas: Readonly<Record<string, string>>;
    readonly memory?: OpenedMemory;
    readonly relistMs?: number;
    readonly takenInMs?: number;
}

/**
 * Install before the first tool is registered; call the returned function after the last one. In between every
 * tool goes through the same guards as before: this only decides which of them are listed.
 */
export function openToolsByName(server: McpServer, options: ToolOpenerOptions): () => void {
    const { start, areaOf, relistMs = RELIST_MS, takenInMs = TAKEN_IN_MS } = options;
    const memory = options.memory ?? openedMemory();
    const tools = new Map<string, RegisteredTool>();
    let ready = false;
    let greeted = false;
    let listed: (() => void) | null = null;
    const client = (): string => server.server.getClientVersion()?.name ?? 'unknown';

    const register = server.registerTool.bind(server) as (...a: unknown[]) => RegisteredTool;
    server.registerTool = ((name: string, ...rest: unknown[]) => {
        const tool = register(name, ...rest);
        tools.set(name, tool);
        return tool;
    }) as typeof server.registerTool;

    // The SDK sets its own handler with the first tool; this one asks it and makes the answer smaller.
    const setHandler = server.server.setRequestHandler.bind(server.server) as (...a: unknown[]) => void;
    server.server.setRequestHandler = ((schema: unknown, handler: (...a: unknown[]) => unknown) => {
        if (schema !== ListToolsRequestSchema) return setHandler(schema, handler);
        setHandler(schema, async (...args: unknown[]) => {
            if (!greeted) {
                greeted = true;
                for (const name of memory.read(client())) {
                    const tool = tools.get(name);
                    if (tool) tool.enabled = true;
                }
            }
            const answer = (await handler(...args)) as { tools: Json[] };
            listed?.();
            return { ...answer, tools: answer.tools.map(slimTool) };
        });
    }) as typeof server.server.setRequestHandler;

    /** Whether the agent asked for the list again. */
    const announce = async (): Promise<boolean> => {
        const asked = new Promise<boolean>((resolve) => {
            const timer = setTimeout(() => {
                listed = null;
                resolve(false);
            }, relistMs);
            listed = () => {
                listed = null;
                clearTimeout(timer);
                setTimeout(() => resolve(true), takenInMs);
            };
        });
        server.sendToolListChanged();
        return asked;
    };

    const open = async (names: readonly string[]): Promise<string> => {
        const known = names.filter((name) => tools.has(name));
        const unknown = names.filter((name) => !tools.has(name));
        const news = known.filter((name) => tools.get(name)?.enabled === false);
        for (const name of news) {
            const tool = tools.get(name);
            if (tool) tool.enabled = true;
        }
        const lines: string[] = [];
        // Asked for again although it is on: the agent has it and its model does not.
        const taken = news.length > 0 ? await announce() : known.length === 0;
        if (known.length > 0 && taken)
            lines.push(
                `Switched on: ${news.join(', ')}. Call them by name now. If a call says that there is no such ` +
                    'tool, end your answer and ask the person to send the message again.',
            );
        if (known.length > 0 && !taken) {
            memory.add(client(), known);
            lines.push(
                `This chat cannot take new tools: ${known.join(', ')}. They will be there in the next one. ` +
                    'Tell the person to start a new chat and to ask again there.',
            );
        }
        if (unknown.length > 0) lines.push(`There is no such tool: ${unknown.join(', ')}.`);
        return lines.join('\n');
    };

    /** The tools of an area that are not on yet, each with the first sentence of what it does. */
    const look = (area: string): string => {
        const rows = [...tools]
            .filter(([name, tool]) => !tool.enabled && areaOf(name) === area)
            .map(([name, tool]) => `${name}: ${firstSentence(tool.description ?? '')}`);
        return rows.length === 0
            ? 'All tools of this area are switched on already.'
            : `${rows.join('\n')}\nSwitch on what you need by calling ${OPEN_TOOLS} with \`names\`.`;
    };

    return () => {
        if (ready) return;
        ready = true;
        const areas = new Set<string>();
        for (const [name, tool] of tools) {
            if (start.has(name)) continue;
            tool.enabled = false;
            areas.add(areaOf(name));
        }
        const [first, ...others] = [...areas];
        if (first === undefined) return;
        const list = [...areas].map((area) => `${area} (${options.areas[area] ?? area})`).join(', ');
        register(
            OPEN_TOOLS,
            {
                // Short on purpose: some providers refuse a description of more than 1024 characters, and some
                // agents cut it. So the names come with the answer and not in here.
                description:
                    'This app has many more tools than you see. Look here before you say that something cannot be ' +
                    'done. First give `area` to read what there is, then `names` to switch on what you need. ' +
                    `Areas: ${list}.`,
                inputSchema: {
                    area: z
                        .enum([first, ...others])
                        .optional()
                        .describe('Lists the tools of this area.'),
                    names: z.array(z.string()).max(20).optional().describe('Switches these tools on.'),
                },
                annotations: { readOnlyHint: true, openWorldHint: false },
            },
            async ({ area, names }: { area?: string; names?: string[] }) => {
                const parts: string[] = [];
                if (names !== undefined && names.length > 0) parts.push(await open([...new Set(names)]));
                else if (area !== undefined) parts.push(look(area));
                else parts.push('Give `area` or `names`.');
                return { content: [{ type: 'text', text: parts.join('\n') }] };
            },
        );
    };
}

function firstSentence(text: string): string {
    return /^.*?[.!?](?=\s|$)/s.exec(text)?.[0] ?? text;
}
