/**
 * What the contracts surface (ADR 0004) reads: the list with its findings and monthly total, one
 * contract with its candidate bookings, and the accounts a contract may be paid from.
 *
 * Reads only. The writes are commands (`core/actions/contracts.ts`), the rules are in
 * `core/contracts/contracts.ts`, and what a list makes of them is in `core/contracts/contract-list.ts`.
 */

import { loadContract, loadContracts, matchContract, type ContractMatch } from '../actions/contracts.ts';
import { entityAccountKeys } from '../actions/entity-accounts.ts';
import {
    type ContractDetailView,
    type ContractFindings,
    type ContractOverview,
    monthlyTotal,
} from '../contracts/contract-list.ts';

const today0 = () => new Date().toISOString().slice(0, 10);

/**
 * The contracts of an entity with their findings and monthly total. One `matchContract` per contract
 * (each opens the ledger), fail-soft: a contract whose bookings cannot be read is still listed, just
 * without findings.
 */
export function loadContractOverview(
    opts: { entityId?: string; includeArchived?: boolean; today?: string } = {},
): ContractOverview {
    const today = opts.today ?? today0();
    const contracts = loadContracts({
        entityId: opts.entityId,
        includeArchived: opts.includeArchived ?? true,
        today,
    });
    const findings: ContractFindings = {};
    for (const c of contracts) {
        try {
            const m = matchContract(c.id, undefined, today);
            if (m) findings[c.id] = m.findings;
        } catch {
            /* bookings unreadable — the contract is listed without findings */
        }
    }
    return { contracts, findings, monthlyTotal: monthlyTotal(contracts) };
}

/** One contract with its linked bookings, documents and candidates. Undefined if the id is unknown. */
export function loadContractDetail(id: string, today: string = today0()): ContractDetailView | undefined {
    const detail = loadContract(id, today);
    if (!detail) return undefined;
    let match: ContractMatch | undefined;
    try {
        match = matchContract(id, undefined, today);
    } catch {
        /* bookings unreadable — detail without candidates */
    }
    return match ? { detail, match } : { detail };
}

/**
 * The accounts a contract may be paid from, for the form's picker. Fail-soft: without transaction
 * data the form offers "any account" only instead of refusing to open.
 */
export function contractAccountKeys(entityId: string): string[] {
    try {
        return entityAccountKeys(entityId);
    } catch {
        return [];
    }
}
