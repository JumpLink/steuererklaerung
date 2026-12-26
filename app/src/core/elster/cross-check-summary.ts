/** The verdict over the cross-checks of a return. Pure, so that a page can say it too. */

/** Readiness signal of a single cross-check. */
export type CrossCheckStatus = 'ok' | 'warn' | 'error' | 'info';

/** Roll-up of a set of cross-checks: per-status counts + the headline verdict. */
export interface CrossCheckSummary {
    ok: number;
    warn: number;
    error: number;
    info: number;
    /** Worst status present (error > warn > ok > info) — the one-glance verdict. */
    status: CrossCheckStatus;
    /** True when no check errored — the machine reconciliation is clean enough to file. */
    clean: boolean;
}

/**
 * Reduce cross-check results to a single verdict (pure). Any `error` means the reconciliation
 * is NOT clean — the honest gate a surface uses instead of a static "abgabebereit". An empty
 * set (e.g. an entity the checks don't apply to) is `clean` with an `info` headline.
 */
export function summarizeCrossChecks(results: readonly { status: CrossCheckStatus }[]): CrossCheckSummary {
    const count = (s: CrossCheckStatus): number => results.filter((r) => r.status === s).length;
    const error = count('error');
    const warn = count('warn');
    const ok = count('ok');
    const info = count('info');
    const status: CrossCheckStatus = error > 0 ? 'error' : warn > 0 ? 'warn' : ok > 0 ? 'ok' : 'info';
    return { ok, warn, error, info, status, clean: error === 0 };
}
