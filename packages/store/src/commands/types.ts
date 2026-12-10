/**
 * The command journal (schema v29, ADR 0006): one row per command the app processed.
 *
 * A command is an envelope with an id, the device that issued it, the epoch it was issued under,
 * the action it names and its input. The journal is the trail of who changed what from which
 * device, the basis for a later delta sync and the recovery path after a forced promotion.
 *
 * The `seq` is the PRIMARY KEY and the ORDER of the journal — never `created_at`, which is the
 * issuing device's clock and only informative.
 */

/** Where a command came from. */
export type CommandOrigin = "mcp" | "assistant" | "cli" | "desktop" | "web";
export const COMMAND_ORIGINS: readonly CommandOrigin[] = ["mcp", "assistant", "cli", "desktop", "web"];

/**
 * What the primary did with a command.
 *
 * `accepted` = the action ran and its answer is stored; `rejected` = it did not run (bad input,
 * or the action threw) and the reason is stored. ADR 0006 names further answers (conflict,
 * blocked) — they come with the preconditions and the promotion work, not in this first slice.
 */
export type CommandStatus = "accepted" | "rejected";
export const COMMAND_STATUSES: readonly CommandStatus[] = ["accepted", "rejected"];

export interface CommandJournalEntry {
  /** The journal position — the order of the journal, gapless. */
  seq: number;
  /** The command id (UUIDv7), unique across the whole journal. */
  id: string;
  /** The device that issued the command. */
  device: string;
  /** The epoch the command was issued under. */
  epoch: number;
  /** The journal position the issuing device had seen, when it knew one. */
  baseSeq: number | null;
  /** The action the command names. */
  action: string;
  /** The version of the action's input schema. */
  schema: number;
  /** The command's input, as JSON. */
  input: unknown;
  /** Where the command came from. */
  origin: CommandOrigin;
  /** What the primary did with it. */
  status: CommandStatus;
  /** The answer — the action's result, or the reason it was rejected. */
  answer: unknown;
  /** When the command was created (the issuing device's clock). */
  createdAt: string;
  /** When the journal row was written (the primary's clock). */
  appliedAt: string;
}

export interface CommandJournalInput {
  id: string;
  device: string;
  epoch: number;
  baseSeq?: number | null;
  action: string;
  schema: number;
  input?: unknown;
  origin: CommandOrigin;
  status: CommandStatus;
  answer?: unknown;
  createdAt: string;
}
