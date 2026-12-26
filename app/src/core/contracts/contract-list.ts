/**
 * What a list of contracts (ADR 0004) is made of: its filters, the monthly total, how urgent a notice
 * deadline is and which finding a row shows. Pure, so a view works it out from what it already has;
 * `presenters/contracts.ts` reads the ledger.
 */

import type { ContractDetail, ContractMatch, ContractSummary } from '../actions/contracts.ts';
import type { ContractFinding, NoticeDeadline } from './contracts.ts';

export type { ContractDetail, ContractMatch, ContractSummary };

/** Which contracts a list shows. `deadline` = the notice date is near enough to act on. */
export type ContractFilter = 'all' | 'active' | 'deadline' | 'archived';

/** How close the next notice deadline is — what a badge is coloured by. */
export type DeadlineUrgency = 'none' | 'later' | 'soon' | 'urgent';

/** Less than this many days to the latest notice date: act now, the deadline is the hard one. */
export const DEADLINE_URGENT_DAYS = 14;

/** Within this many days the deadline is worth showing as its own filter. */
export const DEADLINE_SOON_DAYS = 60;

/** The findings of one contract, keyed by contract id — absent means none were derivable. */
export type ContractFindings = Record<string, ContractFinding[]>;

export interface ContractOverview {
    /** Every contract of the entity including the archived ones; {@link filterContracts} narrows. */
    contracts: ContractSummary[];
    findings: ContractFindings;
    /** EUR per month over the active contracts. */
    monthlyTotal: number;
}

export interface ContractDetailView {
    detail: ContractDetail;
    /** Candidate bookings, the accounts they came from and the findings; absent if unreadable. */
    match?: ContractMatch;
}

/** EUR per month over the ACTIVE contracts of the list — a cancelled one no longer costs. */
export function monthlyTotal(list: readonly ContractSummary[]): number {
    const sum = list.reduce((s, c) => s + (c.status === 'active' ? (c.monthlyAmount ?? 0) : 0), 0);
    return Math.round(sum * 100) / 100;
}

/** How urgent the deadline is; everything without a fixed notice date is `none`. */
export function deadlineUrgency(d: NoticeDeadline): DeadlineUrgency {
    if (d.kind !== 'fixed') return 'none';
    if (d.daysLeft <= DEADLINE_URGENT_DAYS) return 'urgent';
    if (d.daysLeft <= DEADLINE_SOON_DAYS) return 'soon';
    return 'later';
}

/** The date a finding is about — what the list sorts and dates them by. */
export function findingDate(f: ContractFinding): string {
    if (f.kind === 'missing') return f.expectedDate;
    if (f.kind === 'no_data') return f.since;
    return f.date;
}

/**
 * The newest finding — the one line a list row has room for. `no_data` ranks last regardless of
 * date: it is a property of the ACCOUNT, not of the contract, so it is identical on every contract
 * paid from that account and would otherwise mask what is actually wrong with this one. It still
 * wins when it is all there is.
 */
export function latestFinding(findings: readonly ContractFinding[] | undefined): ContractFinding | undefined {
    if (!findings?.length) return undefined;
    const specific = findings.filter((f) => f.kind !== 'no_data');
    const pool = specific.length ? specific : findings;
    return pool.reduce((newest, f) => (findingDate(f) > findingDate(newest) ? f : newest));
}

/** The filter chips over a loaded list. `all` hides the archived ones; `archived` shows only those. */
export function filterContracts(list: readonly ContractSummary[], filter: ContractFilter): ContractSummary[] {
    if (filter === 'archived') return list.filter((c) => c.status === 'archived');
    const live = list.filter((c) => c.status !== 'archived');
    if (filter === 'active') return live.filter((c) => c.status === 'active');
    if (filter === 'deadline') {
        const urgent = (c: ContractSummary) => {
            const u = deadlineUrgency(c.deadline);
            return u === 'soon' || u === 'urgent';
        };
        return live.filter(urgent);
    }
    return live;
}
