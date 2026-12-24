/**
 * `request_bank_fetch` and its execution (ADR 0008, the `bank` approval kind). The assistant may ASK
 * for a call to the bank (the balance, the transactions, a sync) but never makes it: it queues a
 * request whose operation, account and period the person reads, and the app executes it. A FinTS
 * call is interactive — the TAN is answered inside ONE awaited call and cannot be resumed — so the
 * app that owns the dialog has to be the one that runs it. The PIN and the TAN exist only in that
 * call: never in the queue, the MCP child, a log or the agent.
 *
 * There is no bare "approve" for this kind. It is approved by being run: `executeBankRequest`
 * claims the request (once, ever), runs it, and stores the outcome as the request's result.
 */

import type { ApprovalRecord } from '@steuererklaerung/store';

import { getAccountConfig, getPin, loadFinTSConfig } from '../../config/index.ts';
import { stripSecrets } from '../../lib/strip-secrets.ts';
import { fintsBalance, fintsSync, fintsTransactions } from '../fints.ts';
import {
    claimApprovalRequest,
    completeApprovalRequest,
    getApprovalRequest,
    requestApproval,
    type ApprovalStoreOptions,
} from './approvals.ts';

export const BANK_OPERATIONS = ['balance', 'transactions', 'sync'] as const;
export type BankOperation = (typeof BANK_OPERATIONS)[number];

export interface BankRequestInput {
    operation: BankOperation;
    /** The configured FinTS account name; omit when there is only one. */
    account?: string;
    /** The bank account number (from `list_fints_accounts`) — required for balance and transactions. */
    accountNumber?: string;
    /** First day of the period (YYYY-MM-DD), transactions only. */
    from?: string;
    /** Last day of the period (YYYY-MM-DD), transactions only. */
    to?: string;
}

/** What the approval dialog shows. Plain data, no PIN, no TAN. */
export interface BankDetails {
    operation: BankOperation;
    /** The configured FinTS account name (resolved). */
    account: string;
    accountNumber: string | null;
    from: string | null;
    to: string | null;
}

export interface BankRequestDeps {
    /** Resolve the configured account name; defaults to the manifest's FinTS section. */
    resolveAccount?: (name: string | undefined) => string;
    store?: ApprovalStoreOptions;
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;

function checkDay(label: string, value: string | undefined): string | null {
    if (value === undefined || value === '') return null;
    if (!DAY.test(value) || Number.isNaN(new Date(value).getTime())) {
        throw new Error(`${label} must be a day as YYYY-MM-DD, not "${value}".`);
    }
    return value;
}

function defaultResolveAccount(name: string | undefined): string {
    return getAccountConfig(loadFinTSConfig(), name).name;
}

/** The English one-liner stored with the request; the app words the German dialog itself. */
function summaryOf(d: BankDetails): string {
    switch (d.operation) {
        case 'balance':
            return `Fetch the balance of account ${d.accountNumber} at the bank “${d.account}”.`;
        case 'transactions': {
            const period = d.from || d.to ? ` (${d.from ?? '…'} to ${d.to ?? '…'})` : '';
            return `Fetch the transactions of account ${d.accountNumber} at the bank “${d.account}”${period}.`;
        }
        case 'sync':
            return `Synchronize the bank parameters and accounts with the bank “${d.account}”.`;
    }
}

/** The checked call. Throws a plain message when the input cannot be one. */
function detailsOf(input: BankRequestInput, deps: BankRequestDeps): BankDetails {
    if (!(BANK_OPERATIONS as readonly string[]).includes(input.operation)) {
        throw new Error(`Unknown bank operation "${input.operation}". Use balance, transactions or sync.`);
    }
    const needsNumber = input.operation !== 'sync';
    if (needsNumber && !input.accountNumber) {
        throw new Error(`The ${input.operation} needs an accountNumber (see list_fints_accounts).`);
    }
    const from = input.operation === 'transactions' ? checkDay('from', input.from) : null;
    const to = input.operation === 'transactions' ? checkDay('to', input.to) : null;
    if (from && to && from > to) throw new Error('from must not be after to.');
    return {
        operation: input.operation,
        account: (deps.resolveAccount ?? defaultResolveAccount)(input.account),
        accountNumber: needsNumber ? (input.accountNumber ?? null) : null,
        from,
        to,
    };
}

/**
 * Queue a call to the bank. Nothing contacts the bank here; the returned request waits for the
 * person to run it in the app.
 */
export function requestBankFetch(input: BankRequestInput, session: string, deps: BankRequestDeps = {}): ApprovalRecord {
    const details = detailsOf(input, deps);
    return requestApproval(
        {
            session,
            kind: 'bank',
            tool: 'request_bank_fetch',
            args: { ...details },
            summary: summaryOf(details),
            details,
        },
        deps.store,
    );
}

// ── The execution ────────────────────────────────────────────────────────────────────────────────

const MAX_MESSAGE = 240;

/**
 * A message about a failed bank call that is safe to hand to an agent: the first line only,
 * shortened, with the configured PIN and anything that looks like `pin=…` blanked. A raw protocol
 * dump never gets through.
 */
export function bankSafeMessage(err: unknown, secrets: readonly string[] = []): string {
    let text = (err instanceof Error ? err.message : String(err)).split('\n')[0].trim();
    for (const secret of secrets) {
        if (secret.length > 0) text = text.split(secret).join('***');
    }
    text = text.replace(/\b(pin|tan|password|passwort)\b\s*[:=]\s*\S+/gi, '$1=***');
    if (text.length > MAX_MESSAGE) text = `${text.slice(0, MAX_MESSAGE)}…`;
    return text || 'The bank call failed.';
}

export type BankExecutionOutcome =
    | { ok: true; operation: BankOperation; result: unknown }
    | { ok: false; message: string };

export interface BankExecutionDeps {
    /** The call to the bank; defaults to the FinTS core actions. Tests stub it. */
    run?: (details: BankDetails) => Promise<unknown>;
    store?: ApprovalStoreOptions;
}

function runForReal(d: BankDetails): Promise<unknown> {
    switch (d.operation) {
        case 'sync':
            return fintsSync(d.account);
        case 'balance':
            return fintsBalance(d.accountNumber ?? '', d.account);
        case 'transactions':
            return fintsTransactions(d.accountNumber ?? '', d.account, d.from ?? undefined, d.to ?? undefined);
    }
}

/** What the bank answered, without secrets, plus what was kept locally. */
function resultOf(d: BankDetails, raw: unknown): unknown {
    const stored = `The bank parameters of “${d.account}” were saved locally.`;
    const data = stripSecrets(raw);
    switch (d.operation) {
        case 'sync':
            return { operation: d.operation, account: d.account, ...(data as object), stored };
        case 'balance':
            return {
                operation: d.operation,
                account: d.account,
                accountNumber: d.accountNumber,
                balance: data,
                stored,
            };
        case 'transactions':
            return {
                operation: d.operation,
                account: d.account,
                accountNumber: d.accountNumber,
                from: d.from,
                to: d.to,
                count: Array.isArray(data) ? data.length : 0,
                statements: data,
                stored,
            };
    }
}

function secretsOf(d: BankDetails): string[] {
    try {
        const account = getAccountConfig(loadFinTSConfig(), d.account);
        const pin = getPin(account);
        return pin ? [pin] : [];
    } catch {
        return [];
    }
}

/**
 * Make the call at once, where the person sits in front of it: the terminal asks for the PIN and the
 * TAN itself, so nothing has to wait in the queue.
 */
export async function fetchFromBank(
    input: BankRequestInput,
    deps: BankRequestDeps & Pick<BankExecutionDeps, 'run'> = {},
): Promise<unknown> {
    const d = detailsOf(input, deps);
    try {
        return resultOf(d, await (deps.run ?? runForReal)(d));
    } catch (err) {
        throw new Error(bankSafeMessage(err, secretsOf(d)));
    }
}

/**
 * Carry out a queued bank fetch: claim the request (once, ever), run the call through the
 * registered FinTS interaction (the app's TAN dialog) and store the outcome as the request's
 * result, which is what `assistant_await_approval` hands back to the agent. A cancelled TAN dialog
 * or a bank error is a `failed` request with a bank-safe message.
 */
export async function executeBankRequest(id: string, deps: BankExecutionDeps = {}): Promise<BankExecutionOutcome> {
    const record = getApprovalRequest(id, deps.store);
    if (!record || record.kind !== 'bank') return { ok: false, message: 'This is not a bank request.' };
    if (record.status !== 'pending') return { ok: false, message: `The request is already ${record.status}.` };
    const d = record.details as BankDetails;
    if (!claimApprovalRequest(id, 'pending', deps.store)) {
        return { ok: false, message: 'The request was decided in the meantime.' };
    }
    try {
        const raw = await (deps.run ?? runForReal)(d);
        const result = resultOf(d, raw);
        completeApprovalRequest(id, 'executed', result, deps.store);
        return { ok: true, operation: d.operation, result };
    } catch (err) {
        const outcome = { ok: false as const, message: bankSafeMessage(err, secretsOf(d)) };
        completeApprovalRequest(id, 'failed', outcome, deps.store);
        return outcome;
    }
}
