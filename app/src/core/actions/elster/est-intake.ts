/** Store what the answers of the ESt-Intake come to (`core/elster/est-intake.ts`), via the raw-preserving writers. */

import { mutateEstConfig, resolveEntityEst, upsertEstJahr } from '../../config/accessors.ts';
import {
    deriveHaushalt,
    deriveKinderbetreuung,
    deriveLohnersatz,
    planEntlastungAlleinerziehende,
    type EntlastungAnswers,
    type EntlastungDerived,
    type HaushaltAnswers,
    type HaushaltDerived,
    type KinderbetreuungAnswers,
    type KinderbetreuungDerived,
    type LohnersatzAnswers,
    type LohnersatzDerived,
} from '../../elster/est-intake.ts';
import { _, fmt } from '../../lib/i18n.ts';

/**
 * Write the year's answers into its entry. A year without an entry is refused: it needs the gross wage, and
 * a 0 nobody entered would file a return without wages.
 */
function patchJahr(entityId: string, year: number, patch: Parameters<typeof upsertEstJahr>[2]): void {
    if (!resolveEntityEst(entityId)?.jahre.some((j) => j.jahr === year)) {
        throw new Error(
            fmt(
                _(
                    'There is no entry for {year} yet. Enter the Lohnsteuerbescheinigung of {year} in the settings first.',
                ),
                { year: String(year) },
            ),
        );
    }
    upsertEstJahr(entityId, year, patch);
}

/** Derive + persist `jahr.entlastung_alleinerziehende` via the raw-preserving writer (validate-before-write). */
export function applyEntlastungAlleinerziehende(
    entityId: string,
    year: number,
    a: EntlastungAnswers,
): EntlastungDerived {
    const derived = planEntlastungAlleinerziehende(resolveEntityEst(entityId), year, a);
    patchJahr(entityId, year, {
        entlastung_alleinerziehende: {
            monate: derived.monate,
            weitere_kinder: derived.weitere_kinder,
            ...(derived.kind_idnr ? { kind_idnr: derived.kind_idnr } : {}),
        },
    });
    return derived;
}

/**
 * Navigate to a child's year entry (creating both the child's `jahre` array and the year entry when
 * missing), then mutate it — via the raw-preserving est seam. Shared by the per-child intake writers
 * (`applyKinderbetreuung`, `applyHaushalt`) so the config navigation lives in exactly one place.
 */
function mutateKindJahr(
    entityId: string,
    kindIdnr: string,
    year: number,
    fn: (jahr: Record<string, unknown>) => void,
): void {
    mutateEstConfig(entityId, (raw) => {
        const kinder = Array.isArray(raw.kinder) ? (raw.kinder as Array<Record<string, unknown>>) : [];
        const kind = kinder.find((k) => (k as { idnr?: string }).idnr === kindIdnr);
        if (!kind) throw new Error(fmt(_('No child with IdNr “{idnr}” in the est config.'), { idnr: kindIdnr }));
        const jahre = Array.isArray(kind.jahre) ? (kind.jahre as Array<Record<string, unknown>>) : [];
        kind.jahre = jahre;
        const jahr = jahre.find((j) => (j as { jahr?: number }).jahr === year);
        if (!jahr) {
            // The year entry needs `kindergeld_anspruch` (E0500702, the yearly claim in €). A
            // placeholder 0 would file "no Kindergeld" and silence the "kindergeld_anspruch fehlt"
            // check, so the Günstigerprüfung would come out wrong. Refuse instead: the claim is
            // entered first, then the intake writes into that year.
            throw new Error(
                fmt(
                    _(
                        'The child with IdNr “{idnr}” has no entry for {year} yet. Enter the yearly Kindergeld claim for {year} first (Settings → Children).',
                    ),
                    { idnr: kindIdnr, year: String(year) },
                ),
            );
        }
        fn(jahr);
    });
}

/** Derive + persist the child's `jahre[year].kinderbetreuung` (single entry, or removed) via the raw seam. */
export function applyKinderbetreuung(
    entityId: string,
    year: number,
    kindIdnr: string,
    a: KinderbetreuungAnswers,
): KinderbetreuungDerived {
    const derived = deriveKinderbetreuung(a);
    mutateKindJahr(entityId, kindIdnr, year, (jahr) => {
        if (derived.eintrag) jahr.kinderbetreuung = [derived.eintrag];
        else delete jahr.kinderbetreuung;
    });
    return derived;
}

/**
 * Derive + persist the child's `jahre[year].haushalt` (KBK/Ang_HH) block via the raw seam. Writes ONLY
 * the household block; the §24b months come back in the return value (`alleinstehend_*`) for the caller
 * to feed into {@link applyEntlastungAlleinerziehende} — no second §24b writer here.
 */
export function applyHaushalt(entityId: string, year: number, kindIdnr: string, a: HaushaltAnswers): HaushaltDerived {
    const derived = deriveHaushalt(a, year);
    mutateKindJahr(entityId, kindIdnr, year, (jahr) => {
        if (derived.haushalt && Object.keys(derived.haushalt).length) jahr.haushalt = derived.haushalt;
        else delete jahr.haushalt;
    });
    return derived;
}

/** Derive + persist the year's `lohnersatz` block (erhalten/zurückgezahlt) via the raw-preserving writer. */
export function applyLohnersatz(entityId: string, year: number, a: LohnersatzAnswers): LohnersatzDerived {
    const derived = deriveLohnersatz(a);
    patchJahr(entityId, year, {
        lohnersatz: { erhalten: derived.erhalten, zurueckgezahlt: derived.zurueckgezahlt },
    });
    return derived;
}
