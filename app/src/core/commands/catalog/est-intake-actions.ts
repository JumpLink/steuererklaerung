/**
 * The four intake writes of the private income tax return: a plain answer about the year becomes a
 * validated block of the ESt config. The desktop's assistant asks the same questions and calls the
 * same core functions (`actions/elster/est-intake.ts`).
 *
 * With `dryRun` the answer is what would be written, and nothing is written.
 */

import { z } from 'zod';

import { entlastungBetrag } from '../../elster/entlastungsbetrag.ts';
import { resolveEntityEst } from '../../config/index.ts';
import {
    deriveHaushalt,
    deriveKinderbetreuung,
    deriveLohnersatz,
    planEntlastungAlleinerziehende,
    type EntlastungDerived,
} from '../../elster/est-intake.ts';
import {
    applyEntlastungAlleinerziehende,
    applyHaushalt,
    applyKinderbetreuung,
    applyLohnersatz,
} from '../../actions/elster/est-intake.ts';
import { defineCatalogAction } from './group.ts';
import { estOf, privateEntitySchema, reportEntity, taxYearSchema } from './report-scope.ts';

const month = (what: string) =>
    z
        .string()
        .regex(/^\d{4}-(0[1-9]|1[0-2])$/)
        .optional()
        .describe(what);

const kindIdnr = z.string().min(1).describe('The IdNr of the child, as it stands in the ESt config.');

const common = {
    entityId: privateEntitySchema,
    year: taxYearSchema,
    dryRun: z.boolean().optional().describe('Only answer with what would be written. Nothing is written.'),
};

/** The private entity an intake writes to. It must have an ESt config. */
function estEntityId(entityId: string | undefined): string {
    const entity = reportEntity(entityId, 'privat');
    estOf(entity);
    return entity.id;
}

function entlastungAnswer(d: EntlastungDerived) {
    return { monate: d.monate, weitereKinder: d.weitere_kinder, betrag: entlastungBetrag(d.monate, d.weitere_kinder) };
}

const EST_INTAKE_ACTIONS = {
    est_intake_entlastung: defineCatalogAction({
        group: 'elster',
        name: 'est_intake_entlastung',
        description:
            'Write the single-parent relief (Entlastungsbetrag für Alleinerziehende, §24b) into the private income tax return, from the months of the year in which the person lived alone with a child. Returns the months, the amount and the notes.',
        schemaVersion: 1,
        input: z.object({
            ...common,
            alleinstehendMitKind: z
                .boolean()
                .describe(
                    'Was the person a single parent during the year, at least for a while: unmarried, no other adult in the household, a child living there? False writes 0 months.',
                ),
            von: month('The first month that applied ("YYYY-MM"). Omit: from January.'),
            bis: month('The last month that applied ("YYYY-MM"). Omit: through December.'),
            kindIdnr: kindIdnr.optional().describe('The IdNr of the child the basic amount is claimed for.'),
            weitereKinder: z
                .number()
                .int()
                .min(0)
                .optional()
                .describe('Further children in the household, beyond the first. Omit to keep the number on file.'),
            andererVolljaehrigerImHaushalt: z
                .boolean()
                .optional()
                .describe('Does another adult live in the household? Then the relief does not apply.'),
        }),
        effects: 'local',
        requiresCapability: 'incomeTax',
        defaultEntityKind: 'privat',
        onCopy: 'live',
        run: ({ entityId, year, dryRun, ...answers }) => {
            const id = estEntityId(entityId);
            const derived = dryRun
                ? planEntlastungAlleinerziehende(resolveEntityEst(id), year, answers)
                : applyEntlastungAlleinerziehende(id, year, answers);
            return {
                entityId: id,
                year,
                ...entlastungAnswer(derived),
                kindIdnr: derived.kind_idnr ?? null,
                hinweise: derived.hinweise,
                written: !dryRun,
            };
        },
    }),

    est_intake_haushalt: defineCatalogAction({
        group: 'elster',
        name: 'est_intake_haushalt',
        description:
            'Write the household/separation timeline of one child into the private income tax return: the household block (KBK) and the months the child lived with you. One timeline feeds both — the §24b months are derived from it. Returns the derived months and the notes.',
        schemaVersion: 1,
        input: z.object({
            ...common,
            kindIdnr,
            getrenntGelebt: z.boolean().describe('Did the parents live APART during the year (at least for a while)?'),
            getrenntAb: month(
                'The first month of the separation ("YYYY-MM"), which may lie in an earlier year. Omit: from January.',
            ),
            getrenntBis: month('The last month of the separation ("YYYY-MM"). Omit: through December.'),
            kindBeiWem: z
                .enum(['ich', 'anderer'])
                .optional()
                .describe('Whom the child lived with during the separation. Default: "ich".'),
            kindImGemeinsamenHaushalt: z
                .boolean()
                .optional()
                .describe('Did the child belong to the household during a SHARED household? Default: true.'),
            setEntlastung: z
                .boolean()
                .optional()
                .describe('Also write the derived §24b months into the tax return’s single-parent block.'),
        }),
        effects: 'local',
        requiresCapability: 'incomeTax',
        defaultEntityKind: 'privat',
        onCopy: 'live',
        run: ({ entityId, year, dryRun, setEntlastung, kindIdnr: child, ...answers }) => {
            const id = estEntityId(entityId);
            const derived = dryRun ? deriveHaushalt(answers, year) : applyHaushalt(id, year, child, answers);
            const relief = {
                alleinstehendMitKind: derived.alleinstehend_monate > 0,
                von: derived.alleinstehend_von,
                bis: derived.alleinstehend_bis,
                kindIdnr: child,
            };
            const entlastung = setEntlastung
                ? dryRun
                    ? planEntlastungAlleinerziehende(resolveEntityEst(id), year, relief)
                    : applyEntlastungAlleinerziehende(id, year, relief)
                : null;
            return {
                entityId: id,
                year,
                kindIdnr: child,
                alleinstehendMonate: derived.alleinstehend_monate,
                haushalt: derived.haushalt ?? null,
                hinweise: derived.hinweise,
                entlastung: entlastung && entlastungAnswer(entlastung),
                written: !dryRun,
            };
        },
    }),

    est_intake_kinderbetreuung: defineCatalogAction({
        group: 'elster',
        name: 'est_intake_kinderbetreuung',
        description:
            'Write the childcare costs of one child into the private income tax return: the provider, the period, the amount and the share that is yours. The costs are deductible only ONCE per child across both parents — say who deducts them ("ich", "anderer" or "haelftig"). Returns the entry and the notes.',
        schemaVersion: 1,
        input: z.object({
            ...common,
            kindIdnr,
            hatKosten: z
                .boolean()
                .describe('Were there deductible childcare costs (nursery, after-school club, childminder)?'),
            dienstleister: z.string().optional().describe('The name of the provider, e.g. the nursery.'),
            betragGesamt: z
                .number()
                .optional()
                .describe('The total for the year in € — what BOTH parents paid together (the care portion only).'),
            zeitraumVon: z.string().optional().describe('The period from, "TT.MM". Default: 01.01.'),
            zeitraumBis: z.string().optional().describe('The period to, "TT.MM". Default: 31.12.'),
            kindImHaushalt: z
                .boolean()
                .optional()
                .describe('Did the child belong to YOUR household during the period? Default: true.'),
            abzug: z
                .enum(['ich', 'anderer', 'haelftig'])
                .describe('Who deducts the costs: "ich" (all), "anderer" (none) or "haelftig" (half).'),
        }),
        effects: 'local',
        requiresCapability: 'incomeTax',
        defaultEntityKind: 'privat',
        onCopy: 'live',
        run: ({ entityId, year, dryRun, kindIdnr: child, ...answers }) => {
            const id = estEntityId(entityId);
            const derived = dryRun ? deriveKinderbetreuung(answers) : applyKinderbetreuung(id, year, child, answers);
            return {
                entityId: id,
                year,
                kindIdnr: child,
                eintrag: derived.eintrag,
                hinweise: derived.hinweise,
                written: !dryRun,
            };
        },
    }),

    est_intake_lohnersatz: defineCatalogAction({
        group: 'elster',
        name: 'est_intake_lohnersatz',
        description:
            'Write the tax-free wage replacement of a year (Elterngeld, Arbeitslosengeld, Krankengeld, §32b) into the private income tax return: what was received and what was paid back in that calendar year. It is tax-free but changes the tax rate on the rest. Returns the net amount and the notes.',
        schemaVersion: 1,
        input: z.object({
            ...common,
            hatLohnersatz: z.boolean().describe('Was there any, received or paid back? False writes 0.'),
            erhalten: z.number().min(0).optional().describe('Received in the calendar year, in €.'),
            zurueckgezahlt: z.number().min(0).optional().describe('Paid back in the calendar year, in €.'),
            art: z.string().optional().describe('The kind, e.g. "Elterngeld". Only used in the notes.'),
        }),
        effects: 'local',
        requiresCapability: 'incomeTax',
        defaultEntityKind: 'privat',
        onCopy: 'live',
        run: ({ entityId, year, dryRun, ...answers }) => {
            if (answers.hatLohnersatz && answers.erhalten == null && answers.zurueckgezahlt == null) {
                throw new Error('Give `erhalten` or `zurueckgezahlt`, or set `hatLohnersatz` to false.');
            }
            const id = estEntityId(entityId);
            const derived = dryRun ? deriveLohnersatz(answers) : applyLohnersatz(id, year, answers);
            return { entityId: id, year, ...derived, written: !dryRun };
        },
    }),
};

/** The intake actions, for the catalog's index. */
export function listEstIntakeActions() {
    return Object.values(EST_INTAKE_ACTIONS);
}
