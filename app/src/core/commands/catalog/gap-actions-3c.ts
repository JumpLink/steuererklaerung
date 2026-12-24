/**
 * The catalog actions of the last parity gaps, slice 3c (ADR 0006 step 2d-3c): the FinTS calls.
 *
 * A FinTS call is interactive. The bank asks for a TAN inside the call, and the answer is given
 * in ONE awaited function (`FinTSInteraction.requestTan`) — it cannot be resumed later. So an
 * agent cannot be the one that makes a call that may ask:
 *
 *   - `list_fints_accounts` / `list_fints_tan_methods` READ what the last sync stored on disk.
 *     The bank is not asked; with nothing stored they answer that the person has to sync first.
 *   - `request_bank_fetch` QUEUES a balance, a transactions or a sync request (the `bank`
 *     approval kind) and returns its id. The desktop app shows it, the person confirms, and the
 *     app makes the call with its own TAN dialog. The agent reads the outcome with
 *     `assistant_await_approval`. There is no bare "approve" for this kind. On the CLI the person
 *     is at the terminal, so the call is made at once and the terminal asks.
 *
 * No credential is an input or an answer: the PIN comes from the environment or the app's dialog,
 * the TAN only from the dialog.
 */

import { z } from 'zod';

import { assistantSessionId } from '../../actions/assistant/change-log.ts';
import { BANK_OPERATIONS, fetchFromBank, requestBankFetch } from '../../actions/assistant/bank-request.ts';
import { readFintsAccounts, readFintsTanMethods } from '../../actions/fints.ts';
import { defineCatalogAction } from './group.ts';

const accountField = z
    .string()
    .min(1)
    .optional()
    .describe('The configured FinTS account name. Omit when only one is configured.');

/** The answer without the balance, the statements and the bank parameters. */
function withoutBankData(answer: unknown): unknown {
    const { status, id, operation, account, accountNumber, from, to, count } = answer as Record<string, unknown>;
    return { status, id, operation, account, accountNumber, from, to, count };
}

/** The actions of this module, in the order the catalog registers them. */
export function listGapActions3c() {
    return Object.values(GAP_ACTIONS_3C);
}

const GAP_ACTIONS_3C = {
    /**
     * The bank accounts of the last sync, or "sync first" when there is none.
     */
    list_fints_accounts: defineCatalogAction({
        group: 'transactions',
        name: 'list_fints_accounts',
        description:
            'List the bank accounts the last FinTS sync stored (account numbers, IBANs, types). Reads local data only — the bank is not contacted and no TAN is asked. When nothing was synchronized yet the answer says so: the person has to run a sync first (request_bank_fetch with operation "sync"). Read-only: nothing is written and nothing is journaled.',
        schemaVersion: 1,
        input: z.object({ account: accountField }),
        effects: 'read',
        network: false,
        run: (input) => readFintsAccounts(input.account),
    }),

    /** The TAN methods of the last sync. */
    list_fints_tan_methods: defineCatalogAction({
        group: 'transactions',
        name: 'list_fints_tan_methods',
        description:
            'List the TAN methods the bank offered at the last FinTS sync. Reads local data only — the bank is not contacted and no TAN is asked. When nothing was synchronized yet the answer says so: the person has to run a sync first (request_bank_fetch with operation "sync"). Read-only: nothing is written and nothing is journaled.',
        schemaVersion: 1,
        input: z.object({ account: accountField }),
        effects: 'read',
        network: false,
        run: (input) => readFintsTanMethods(input.account),
    }),

    /**
     * Queue a call to the bank: an agent cannot answer the bank's TAN, so the app makes the call.
     * The terminal can ask, so there the call is made at once.
     */
    request_bank_fetch: defineCatalogAction({
        group: 'transactions',
        name: 'request_bank_fetch',
        description:
            'Ask the person to fetch the balance or the transactions of a bank account, or to synchronize with the bank (FinTS). This does NOT contact the bank: it queues a request the person reviews in the app; the app asks for the TAN and makes the call. Returns an id — then call assistant_await_approval with it to get the outcome (a sync also saves the bank parameters locally). The request cannot be approved from here or from the terminal, only by running it in the app. On the command line the call is made at once instead, and the terminal asks for the TAN. Find the account numbers with list_fints_accounts.',
        schemaVersion: 1,
        input: z.object({
            operation: z
                .enum(BANK_OPERATIONS)
                .describe(
                    'balance = current balance, transactions = the statements of a period, sync = refresh the bank parameters and accounts.',
                ),
            account: accountField,
            accountNumber: z
                .string()
                .min(1)
                .optional()
                .describe('The bank account number (from list_fints_accounts). Required for balance and transactions.'),
            from: z.string().optional().describe('transactions only: first day of the period (YYYY-MM-DD).'),
            to: z.string().optional().describe('transactions only: last day of the period (YYYY-MM-DD).'),
        }),
        effects: 'external',
        selfQueueing: true,
        // The bank's answer goes to the person; the journal keeps what was asked.
        journalAnswer: withoutBankData,
        run: (input, context) => {
            if (context?.origin === 'cli') return fetchFromBank(input);
            const record = requestBankFetch(input, assistantSessionId() ?? 'assistant');
            return {
                status: 'approval_pending',
                id: record.id,
                message: `The person has to run this in the app. Call assistant_await_approval with id ${record.id}.`,
            };
        },
    }),
};
