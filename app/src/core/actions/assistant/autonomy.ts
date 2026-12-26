/**
 * What `assistant.autonomy` means to the MCP child (ADR 0008). Pure: the environment in, a decision
 * out, so the server and the tests ask the same function.
 *
 * The level only exists under the assistant marker. An external client has no autonomy: it keeps
 * obeying `mcp.allowWrite`, which is the person's decision about a client they configured by hand.
 */

import { readOnlyRequested } from '../../config/mcp-readonly.ts';
import {
    ASSISTANT_AUTONOMY_LEVELS,
    DEFAULT_ASSISTANT_AUTONOMY,
    type AssistantAutonomy,
    type McpSettings,
} from '../../config/schema/app-settings.ts';
import { ASSISTANT_ASKS_ENV, ASSISTANT_AUTONOMY_ENV, isAssistantServer } from './change-log.ts';
import { isNeverUnattended, isSelfQueueing, writeTierOf } from './write-tiers.ts';

type Env = Record<string, string | undefined>;

/**
 * The level the assistant child runs at, or `null` for a server that is not the assistant's.
 * Unset means the default (a launch from before the setting existed); a value that names no level
 * means `read-only` — a typo must never widen what the assistant may do.
 */
export function assistantAutonomy(env: Env = process.env): AssistantAutonomy | null {
    if (!isAssistantServer(env)) return null;
    const raw = env[ASSISTANT_AUTONOMY_ENV]?.trim().toLowerCase();
    if (!raw) return DEFAULT_ASSISTANT_AUTONOMY;
    return (ASSISTANT_AUTONOMY_LEVELS as readonly string[]).includes(raw) ? (raw as AssistantAutonomy) : 'read-only';
}

/**
 * Whether the server registers its write tools at all. Under the assistant marker the autonomy level
 * decides — `mcp.allowWrite` does not, because that setting governs external clients; for any other
 * server it is `mcp.allowWrite` as before. `STEUER_MCP_READONLY` always wins.
 */
export function writesExposed(mcp: McpSettings, env: Env = process.env): boolean {
    if (readOnlyRequested(env)) return false;
    const autonomy = assistantAutonomy(env);
    return autonomy === null ? mcp.allowWrite : autonomy !== 'read-only';
}

/** Whether the app's own chat asks before every change, so that this server need not ask again. */
export function asksInChat(env: Env = process.env): boolean {
    return isAssistantServer(env) && env[ASSISTANT_ASKS_ENV]?.trim() === '1';
}

/**
 * Whether a write tool's call waits for the person's approval at this autonomy level.
 *
 * The answer comes from the tool's TIER, not from a name list: `writeTierOf` knows the tier the
 * catalog action's own fields give it (an action that carries the approval flag keeps its gate,
 * whichever name it is exposed under). There is no second path around ADR 0008.
 *
 * `full` asks for nothing except what {@link isNeverUnattended} names. A self-queueing tool answers
 * `false` at every level because it queues itself; the check after it keeps a NEVER_UNATTENDED tool
 * in the generic queue should it ever stop doing so.
 *
 * `askedInChat` ({@link asksInChat}): at `confirm-writes` the person has said yes to this very call in the chat
 * before it got here, so only the approval tier is queued, as at `autonomous`.
 */
export function needsApproval(tool: string, autonomy: AssistantAutonomy, askedInChat = false): boolean {
    if (isSelfQueueing(tool)) return false;
    if (autonomy === 'confirm-writes') {
        const tier = writeTierOf(tool);
        return askedInChat ? tier === 'approval' || tier === 'withheld' : tier !== null;
    }
    if (autonomy === 'autonomous') return writeTierOf(tool) === 'approval';
    if (autonomy === 'full') return isNeverUnattended(tool);
    return false;
}
