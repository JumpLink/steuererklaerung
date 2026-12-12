/**
 * The assistant's approval queue (schema v28, ADR 0008): a call of the assistant that waits for the
 * person's decision. `generic` requests are executed by the MCP server once approved; a `submission`
 * is completed by the app's own dialog (it asks the keystore PIN itself) and stores the outcome; a
 * `bank` fetch is run by the app too (the bank's TAN is answered inside that one call).
 */

export type ApprovalKind = "generic" | "submission" | "bank";

/**
 * `running` = claimed by whoever executes it right now (a second claim must fail, so an approved
 * call can never run twice); it is not one of the decisions.
 */
export type ApprovalStatus = "pending" | "approved" | "rejected" | "expired" | "running" | "executed" | "failed";
export const APPROVAL_STATUSES: readonly ApprovalStatus[] = [
  "pending",
  "approved",
  "rejected",
  "expired",
  "running",
  "executed",
  "failed",
];

export interface ApprovalRecord {
  id: string;
  createdAt: string;
  /** The ACP session (or generated server session) that asked. */
  session: string;
  kind: ApprovalKind;
  tool: string;
  /** The call's arguments, as the assistant sent them. */
  args: unknown;
  /** One English line saying what approving does. */
  summary: string;
  /** For a submission: the structured summary the dialog shows. Never carries a PIN. */
  details: unknown;
  status: ApprovalStatus;
  decidedAt: string | null;
  /** The outcome once executed / failed. */
  result: unknown;
}

export interface ApprovalInput {
  id: string;
  session: string;
  kind: ApprovalKind;
  tool: string;
  args: unknown;
  summary: string;
  details?: unknown;
}
