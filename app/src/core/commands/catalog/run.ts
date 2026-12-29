/**
 * `runAction` — the one way a frontend runs a core write (ADR 0006 step 1d, point 18).
 *
 * The helper builds the envelope, hands it to {@link executeCommand} and gives the caller the
 * action's answer. Everything else — the validation, the preconditions, the journal row, the
 * one-at-a-time order — is the command layer's business, not the caller's.
 *
 * ## What it does NOT do
 *
 * It does NOT swallow an error. A core action that throws throws through `runAction` **unchanged**,
 * so the call site keeps the error handling it has today (the same message in the same dialog).
 * The command layer journals the failure as `rejected` on its own; the caller does not have to
 * report it twice.
 *
 * It also does NOT look the action up in the registry by itself — the caller says WHICH action it
 * means, and the registry refuses an unknown name. That is what makes a typo a loud error instead
 * of a silently missing write.
 */

import { executeCommand, runRead } from '../execute.ts';
import { uuidv7, type CommandEnvelope, type CommandOrigin } from '../envelope.ts';
import { deviceId } from '../device.ts';
import { getAction, type ActionDefinition, type CommandContext } from '../registry.ts';
import { currentEpoch } from '../../vault/state.ts';
import { CATALOG } from './index.ts';

/** How a caller runs an action. */
export interface RunActionOptions {
    /**
     * Where the command came from: `desktop` for the app, `cli` for the terminal. The MCP server
     * has its own path and does not use this helper.
     */
    origin: CommandOrigin;
    /** Where the journal lives. Defaults to the app's ledger. */
    dbPath?: string;
    /** This device's id. Defaults to the id in the app's data directory. */
    device?: string;
    /** The clock. Defaults to the system clock. */
    now?: () => Date;
    /** The action to run, when the caller holds its own instance. */
    action?: ActionDefinition;
    /**
     * What the transport knows and the action cannot see in its input — the same seam the MCP
     * server uses for its request context. It travels beside the input, never inside it, so the
     * journal's `input` stays the action's own data.
     *
     * The desktop passes its {@link PresenterSession} here: the presenters that write need the
     * app's session (its caches, its read worker), and a session is a live object — it cannot
     * travel as JSON.
     */
    context?: CommandContext;
    /**
     * Without a connection to the main device, keep the write here and send it later. The answer is then
     * {@link WAITING}. Only for an action that allows it (`mayWait`).
     */
    mayWait?: boolean;
}

/** The answer to a write that waits on this device for the main device. */
export const WAITING = Symbol('waiting for the main device');

/**
 * Run the named action with the given input, through the command layer.
 *
 * The action's answer comes back as it is. An action that throws throws here, unchanged, and an input
 * that does not fit the action's schema throws too.
 *
 * ## A READ is not a command
 *
 * An action with `effects: 'read'` changes nothing. It gets **no id, no journal row and no
 * serialization**: the command layer validates the input against the schema and runs the action,
 * and that is all. A journal row for a read would be noise — the journal answers "what changed",
 * and a read changed nothing — and it would grow the ledger with a row per question asked.
 *
 * The scope caveat: a read that runs INSIDE a local write sees that write's uncommitted data,
 * because the write's transaction is still open. A read is not a snapshot of the world before the
 * write; it is the state at the moment it runs.
 */
export async function runAction(name: string, input: unknown, opts: RunActionOptions): Promise<unknown> {
    // The catalog first, the registry second: the catalog IS the catalog, whether anybody
    // registered it or not. A frontend that writes through `runAction` therefore needs no
    // registration step — and a name the catalog does not know falls through to the registry,
    // where the MCP server's own actions live.
    const action = opts.action ?? CATALOG[name] ?? getAction(name);
    if (!action) throw new Error(`There is no action named ${name}.`);

    refuseUnknownFields(action, input);

    // A READ: validate and run. No envelope, no journal row, no serialization — the action
    // changes nothing, so there is nothing to journal and nothing to replay.
    if (action.effects === 'read') {
        const parsed = action.input.safeParse(input);
        if (!parsed.success) {
            throw new Error(`The input for ${name} does not fit its schema: ${parsed.error.message}`);
        }
        return runRead(action, parsed.data as Record<string, unknown>, { ...opts.context, origin: opts.origin });
    }

    const now = opts.now ?? (() => new Date());
    const device = opts.device ?? deviceId();
    const envelope: CommandEnvelope = {
        id: uuidv7(now()),
        device,
        epoch: currentEpoch(),
        action: name,
        schema: action.schemaVersion,
        input,
        origin: opts.origin,
        createdAt: now().toISOString(),
    };
    const result = await executeCommand(envelope, {
        dbPath: opts.dbPath,
        device,
        origin: opts.origin,
        now: opts.now,
        context: opts.context,
        action,
        mayWait: opts.mayWait,
    });
    if (result.waiting) return WAITING;
    // The input did not fit, so the action never ran. A caller reads an answer as success: throw,
    // as the read above does. A failure the action itself reported is its answer.
    if (result.entry.status === 'rejected' && !action.rejection?.(result.answer)) {
        throw new Error(String(result.answer));
    }
    return result.answer;
}

/**
 * Refuse a field the action does not have, however deep it sits. The schema would drop it without a
 * word, and the caller would believe it was used: a dialog once lost the project of an invoice that
 * way, and the settings the sender and the document type of every document rule.
 */
function refuseUnknownFields(action: ActionDefinition, input: unknown): void {
    if (typeof input !== 'object' || input === null) return;
    const parsed = action.input.safeParse(input);
    // An input that does not fit has no parsed form to compare with; its own fields can still be named.
    const unknown = parsed.success
        ? droppedFields(input, parsed.data)
        : Object.entries(input)
              .filter(([key, value]) => value !== undefined && !(key in action.input.shape))
              .map(([key]) => key);
    if (unknown.length) throw new Error(`The action ${action.name} has no field ${unknown.join(', ')}.`);
}

/** The paths of the fields `input` has and `parsed` lost, e.g. `rules.0.korrespondent`. */
function droppedFields(input: unknown, parsed: unknown, path = ''): string[] {
    if (!isContainer(input) || !isContainer(parsed)) return [];
    return Object.entries(input).flatMap(([key, value]) => {
        if (value === undefined) return [];
        if (!(key in parsed)) return [path + key];
        return droppedFields(value, parsed[key], `${path}${key}.`);
    });
}

/** A plain object or an array; a date, a buffer or a class is a value of its own. */
function isContainer(value: unknown): value is Record<string, unknown> {
    if (typeof value !== 'object' || value === null) return false;
    return Array.isArray(value) || Object.getPrototypeOf(value) === Object.prototype;
}
