/**
 * The command envelope (ADR 0006 point 4): what a write travels as.
 *
 * A command names the action it wants, carries its input and the id the issuing device made for
 * it. The id is a UUIDv7 — a UUID with the issuing time in its high bits, so ids sort by age and
 * a journal read in id order is also in issue order.
 *
 * The envelope is deliberately transport-free: it says WHAT happened, not how it travelled. The
 * layer that receives it (today: the MCP server, later: a sync channel) fills in the rest.
 */

import { randomUUID } from 'node:crypto';

/** A UUIDv7: 48 bits of milliseconds, then random bits, with the version/variant bits set. */
export type UuidV7 = string;

/**
 * Make a UUIDv7.
 *
 * The repo has no UUIDv7 helper and gjsify has none either, so this is the one place that knows
 * the layout. `randomUUID` gives v4 (random, not sortable), and the v7 layout is simple enough to
 * do by hand: 48 bits of milliseconds since the epoch, 4 bits of version, 12 bits of randomness,
 * 2 bits of variant, 62 bits of randomness.
 *
 * The clock is read once per call and the random part comes from `crypto.randomUUID`, so two ids
 * made in the same millisecond still differ.
 */
export function uuidv7(now: Date = new Date()): UuidV7 {
    const ms = BigInt(now.getTime());
    if (ms < 0n) throw new Error('uuidv7: the clock is before the epoch');
    const random = randomUUID().replaceAll('-', '');
    // 48 bits of time, then the version nibble.
    const time = ms.toString(16).padStart(12, '0');
    const versioned = `7${random.slice(0, 3)}`;
    // The variant bits (10) in the first hex digit of the third group.
    const variant = ((Number.parseInt(random[3], 16) & 0x3) | 0x8).toString(16);
    const rest = random.slice(4);
    return `${time.slice(0, 8)}-${time.slice(8, 12)}-${versioned}-${variant}${rest.slice(0, 3)}-${rest.slice(3, 15)}`;
}

/** Where a command came from — the same set the journal stores. */
export type CommandOrigin = 'mcp' | 'assistant' | 'cli' | 'desktop' | 'web';

/** True when a person gave the command. An agent did, or nobody knows, when this is false. */
export function givenByPerson(origin: CommandOrigin | undefined): boolean {
    return origin === 'cli' || origin === 'desktop' || origin === 'web';
}

/**
 * A row a command wants to change, with the hash the issuing device saw (ADR 0006 point 7).
 *
 * `hash` is `null` when the issuing device saw NO row: the precondition then means "the row must
 * not exist yet". `key` is the row's key — one column for a table with a single-column primary
 * key, several for a composite one (the filing register: entity_id + kind + period).
 */
export interface CommandPrecondition {
    table: string;
    key: string | Record<string, string | number>;
    hash: string | null;
}

export interface CommandEnvelope {
    /** The command id (UUIDv7) — unique, and the idempotency key. */
    id: string;
    /** The device that issued the command. */
    device: string;
    /** The epoch the command was issued under. */
    epoch: number;
    /** The journal position the issuing device had seen, when it knew one. */
    baseSeq?: number | null;
    /** The action the command names. */
    action: string;
    /** The version of the action's input schema. */
    schema: number;
    /** The command's input. */
    input: unknown;
    /** The rows the command expects to find unchanged (ADR 0006 point 7). */
    preconditions?: CommandPrecondition[];
    /** Where the command came from. */
    origin: CommandOrigin;
    /** When the command was created (the issuing device's clock). */
    createdAt?: string;
}
