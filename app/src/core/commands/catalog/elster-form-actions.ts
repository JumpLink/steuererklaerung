/**
 * The six tax forms as XML, as an ERiC verdict and as a file.
 *
 * `generate_*_xml` and `validate_*_eric` are reads: they answer with the XML or the verdict and write
 * nothing. `write_filing_xml` and `write_pruefblatt` put a file on this device.
 *
 * ERiC is a local library. It checks a form against the schema and its plausibility rules, asks no
 * server and needs no PIN. It is not installed everywhere, so a verdict says whether ERiC ran
 * (`available`) as well as whether the form passed (`valid`). At the CLI both a failed and a missing
 * check end with an error, so a script cannot mistake either for a pass.
 */

import { readFileSync, writeFileSync } from 'node:fs';

import { z } from 'zod';

import { applyEricHome, getEricStatus } from '../../actions/elster/eric-status.ts';
import { buildForm, type BuiltForm, type FormScope } from '../../actions/elster/form-build.ts';
import { FILING_FORMS } from '../../actions/elster/filing-keys.ts';
import type { FilingFormType } from '../../actions/elster/snapshots.ts';
import { writeSteuerblattPdf } from '../../actions/elster/steuerblatt-pdf.ts';
import { datenartVersionFor } from '../../actions/elster/submit.ts';
import { resolveDefaultElster, resolveEntityElster, type ElsterConfig } from '../../config/index.ts';
import { ensureFolderOf, exportPath, fileSize, summarize } from './export-files.ts';
import { withPeriod } from '../../config/index.ts';
import { defineCatalogAction } from './group.ts';
import {
    accountKeysSchema,
    accountsOf,
    businessEntitySchema,
    elsterOf,
    estOf,
    monthSchema,
    privateEntitySchema,
    quarterSchema,
    reportEntity,
    taxYearSchema,
} from './report-scope.ts';

const annualInput = z.object({
    entityId: businessEntitySchema,
    year: taxYearSchema,
    accountKeys: accountKeysSchema,
});
const ustvaInput = z.object({
    entityId: businessEntitySchema,
    year: taxYearSchema,
    quarter: quarterSchema,
    month: monthSchema,
});
const estInput = annualInput.extend({ entityId: privateEntitySchema });

const xmlPath = z
    .string()
    .min(1)
    .optional()
    .describe('Check this XML file of the form as it is, instead of building the form from the books.');

const fileInput = z.object({
    form: z.enum(FILING_FORMS).describe('The tax form.'),
    entityId: z
        .string()
        .min(1)
        .optional()
        .describe(
            'The entity (workspace), by its id in the manifest. Omit for the default business entity, or for the default private one with the form est.',
        ),
    year: taxYearSchema,
    quarter: quarterSchema,
    month: monthSchema,
    accountKeys: accountKeysSchema,
    outputPath: z
        .string()
        .min(1)
        .optional()
        .describe('The file to write. Omit for a name in the workspace’s export directory.'),
});

interface FormInput {
    entityId?: string;
    year: number;
    quarter?: number;
    month?: number;
    accountKeys?: string[];
}

/** The scope of one form: the entity, its config with the period of this call, and its accounts. */
function scopeFor(form: FilingFormType, input: FormInput): FormScope {
    const periodic = form === 'ustva';
    if (!periodic && (input.quarter != null || input.month != null)) {
        throw new Error(`The form ${form} is for a whole year and takes no quarter or month.`);
    }
    if (periodic && input.accountKeys?.length) {
        throw new Error('The USt-VA always covers the whole entity and takes no accountKeys.');
    }
    if (form === 'est') {
        const entity = reportEntity(input.entityId, 'privat');
        return {
            entityId: entity.id,
            year: input.year,
            est: estOf(entity),
            accountKeys: accountsOf(entity, input.accountKeys),
        };
    }
    const entity = reportEntity(input.entityId, 'business');
    return {
        entityId: entity.id,
        year: input.year,
        elster: withPeriod(elsterOf(entity), input),
        // The USt-VA comes from the documents of the period, or from the bookings the config names.
        accountKeys: periodic ? [] : accountsOf(entity, input.accountKeys),
    };
}

/** The XML of a form, with what to look at before it is used. */
async function generate(form: FilingFormType, input: FormInput) {
    const built = await buildForm(form, scopeFor(form, input));
    return { xml: built.ericXml(), blockers: built.blockers, warnings: built.warnings };
}

interface EricVerdict {
    available: boolean;
    valid: boolean;
    datenartVersion: string;
    hinweise: string;
    fehler: string;
    message?: string;
}

/** Whether this device checks the form itself: it has ERiC, or the form is a file that lies here. */
async function checksHere(input: { entityId?: string; xmlPath?: string }): Promise<boolean> {
    return !!input.xmlPath || (await getEricStatus(elsterFor(input)?.eric_home)).available;
}

function elsterFor(input: { entityId?: string }): ElsterConfig | undefined {
    return (input.entityId ? resolveEntityElster(input.entityId) : undefined) ?? resolveDefaultElster();
}

async function validate(form: FilingFormType, input: FormInput & { xmlPath?: string }): Promise<EricVerdict> {
    const xml = input.xmlPath
        ? readFileSync(input.xmlPath, 'utf-8')
        : (await buildForm(form, scopeFor(form, input))).ericXml();
    const datenartVersion = datenartVersionFor(form, input.year, xml);

    const { isEricAvailable, validateXml, ERIC_NOT_FOUND_MESSAGE, shutdownEric } =
        await import('@steuererklaerung/eric');
    // A person may keep ERiC in a folder of their own. It has to be known before ERiC is looked for.
    const elster = elsterFor(input);
    if (elster) applyEricHome(elster);
    if (!isEricAvailable()) {
        return {
            available: false,
            valid: false,
            datenartVersion,
            hinweise: '',
            fehler: '',
            message: ERIC_NOT_FOUND_MESSAGE,
        };
    }
    try {
        // ERiC takes UTF-8 without a byte order mark only.
        const verdict = validateXml(xml.replace(/encoding="[^"]*"/, 'encoding="UTF-8"'), datenartVersion);
        return {
            available: true,
            valid: verdict.valid,
            datenartVersion,
            hinweise: verdict.hinweise ?? '',
            fehler: verdict.fehler ?? '',
        };
    } finally {
        shutdownEric();
    }
}

/** Why a verdict is not a pass. `null` when the form passed. */
function verdictRejection(answer: unknown): string | null {
    const verdict = answer as EricVerdict;
    if (verdict.valid) return null;
    return verdict.available
        ? `ERiC rejects the form:\n${verdict.fehler}`
        : (verdict.message ?? 'ERiC is not available.');
}

/** Refuse a file for the tax office while its figures are incomplete. */
function refuseBlocked(built: BuiltForm): void {
    if (built.blockers.length > 0) throw new Error(`The form is not complete:\n${built.blockers.join('\n')}`);
}

export const ELSTER_FORM_ACTIONS = {
    generate_ustva_xml: defineCatalogAction({
        group: 'filing',
        name: 'generate_ustva_xml',
        description:
            'Build the USt-VA (Umsatzsteuer-Voranmeldung) as XML in the ERiC envelope, as ERiC checks and sends it. Answers with the XML, with `blockers` (what makes the figures incomplete) and with `warnings`. Mein ELSTER does not import this XML; `write_filing_xml` writes the file for the portal. Read-only.',
        schemaVersion: 1,
        input: ustvaInput,
        effects: 'read',
        network: true,
        requiresCapability: 'vatReturn',
        run: (input) => generate('ustva', input),
    }),

    generate_euer_xml: defineCatalogAction({
        group: 'filing',
        name: 'generate_euer_xml',
        description:
            'Build the Anlage EÜR (Einnahmen-Überschuss-Rechnung) as XML in the ERiC envelope, as ERiC checks and sends it. Answers with the XML, with `blockers` (what makes the figures incomplete) and with `warnings`. Mein ELSTER does not import this XML; `write_filing_xml` writes the file for the portal. Read-only.',
        schemaVersion: 1,
        input: annualInput,
        effects: 'read',
        network: true,
        requiresCapability: 'taxFiling',
        run: (input) => generate('euer', input),
    }),

    generate_uste_xml: defineCatalogAction({
        group: 'filing',
        name: 'generate_uste_xml',
        description:
            'Build the annual VAT return (USt-Jahreserklärung) as XML in the ERiC envelope, as ERiC checks and sends it. Answers with the XML, with `blockers` (what makes the figures incomplete) and with `warnings`. Mein ELSTER does not import this XML; `write_filing_xml` writes the file for the portal. Read-only.',
        schemaVersion: 1,
        input: annualInput,
        effects: 'read',
        network: true,
        requiresCapability: 'vatReturn',
        run: (input) => generate('uste', input),
    }),

    generate_gewst_xml: defineCatalogAction({
        group: 'filing',
        name: 'generate_gewst_xml',
        description:
            'Build the trade tax return (Gewerbesteuererklärung) as XML in the ERiC envelope, as ERiC checks and sends it. Answers with the XML, with `blockers` (what makes the figures incomplete) and with `warnings`. Mein ELSTER does not import this XML; `write_filing_xml` writes the file for the portal. Read-only.',
        schemaVersion: 1,
        input: annualInput,
        effects: 'read',
        network: true,
        requiresCapability: 'tradeTax',
        run: (input) => generate('gewst', input),
    }),

    generate_feststellung_xml: defineCatalogAction({
        group: 'filing',
        name: 'generate_feststellung_xml',
        description:
            'Build the determination of a partnership’s profit (Feststellungserklärung) as XML in the ERiC envelope, as ERiC checks and sends it. Answers with the XML, with `blockers` (what makes the figures incomplete) and with `warnings`. Mein ELSTER does not import this XML; `write_filing_xml` writes the file for the portal. Read-only.',
        schemaVersion: 1,
        input: annualInput,
        effects: 'read',
        network: true,
        requiresCapability: 'taxFiling',
        run: (input) => generate('feststellung', input),
    }),

    generate_est_xml: defineCatalogAction({
        group: 'filing',
        name: 'generate_est_xml',
        description:
            'Build the income tax return (Einkommensteuererklärung, E10) as XML in the ERiC envelope, as ERiC checks and sends it. Answers with the XML, with `blockers` (what makes the figures incomplete) and with `warnings`. Mein ELSTER does not import this XML; `write_filing_xml` writes the file for the portal. Read-only.',
        schemaVersion: 1,
        input: estInput,
        effects: 'read',
        network: false,
        requiresCapability: 'incomeTax',
        defaultEntityKind: 'privat',
        run: (input) => generate('est', input),
    }),

    validate_ustva_eric: defineCatalogAction({
        group: 'filing',
        name: 'validate_ustva_eric',
        description:
            'Check the USt-VA (Umsatzsteuer-Voranmeldung) with the local ERiC library: the schema and the plausibility rules. ERiC asks no server and needs no PIN. The answer says whether ERiC ran (`available`) and whether the form passed (`valid`). Read-only.',
        schemaVersion: 2,
        input: ustvaInput.extend({ xmlPath }),
        effects: 'read',
        network: true,
        requiresCapability: 'vatReturn',
        agentOmittedFields: ['xmlPath'],
        onCopy: 'live',
        answersHere: checksHere,
        rejection: verdictRejection,
        run: (input) => validate('ustva', input),
    }),

    validate_euer_eric: defineCatalogAction({
        group: 'filing',
        name: 'validate_euer_eric',
        description:
            'Check the Anlage EÜR (Einnahmen-Überschuss-Rechnung) with the local ERiC library: the schema and the plausibility rules. ERiC asks no server and needs no PIN. The answer says whether ERiC ran (`available`) and whether the form passed (`valid`). Read-only.',
        schemaVersion: 2,
        input: annualInput.extend({ xmlPath }),
        effects: 'read',
        network: true,
        requiresCapability: 'taxFiling',
        agentOmittedFields: ['xmlPath'],
        onCopy: 'live',
        answersHere: checksHere,
        rejection: verdictRejection,
        run: (input) => validate('euer', input),
    }),

    validate_uste_eric: defineCatalogAction({
        group: 'filing',
        name: 'validate_uste_eric',
        description:
            'Check the annual VAT return (USt-Jahreserklärung) with the local ERiC library: the schema and the plausibility rules. ERiC asks no server and needs no PIN. The answer says whether ERiC ran (`available`) and whether the form passed (`valid`). Read-only.',
        schemaVersion: 2,
        input: annualInput.extend({ xmlPath }),
        effects: 'read',
        network: true,
        requiresCapability: 'vatReturn',
        agentOmittedFields: ['xmlPath'],
        onCopy: 'live',
        answersHere: checksHere,
        rejection: verdictRejection,
        run: (input) => validate('uste', input),
    }),

    validate_gewst_eric: defineCatalogAction({
        group: 'filing',
        name: 'validate_gewst_eric',
        description:
            'Check the trade tax return (Gewerbesteuererklärung) with the local ERiC library: the schema and the plausibility rules. ERiC asks no server and needs no PIN. The answer says whether ERiC ran (`available`) and whether the form passed (`valid`). Read-only.',
        schemaVersion: 2,
        input: annualInput.extend({ xmlPath }),
        effects: 'read',
        network: true,
        requiresCapability: 'tradeTax',
        agentOmittedFields: ['xmlPath'],
        onCopy: 'live',
        answersHere: checksHere,
        rejection: verdictRejection,
        run: (input) => validate('gewst', input),
    }),

    validate_feststellung_eric: defineCatalogAction({
        group: 'filing',
        name: 'validate_feststellung_eric',
        description:
            'Check the determination of a partnership’s profit (Feststellungserklärung) with the local ERiC library: the schema and the plausibility rules. ERiC asks no server and needs no PIN. The answer says whether ERiC ran (`available`) and whether the form passed (`valid`). Read-only.',
        schemaVersion: 2,
        input: annualInput.extend({ xmlPath }),
        effects: 'read',
        network: true,
        requiresCapability: 'taxFiling',
        agentOmittedFields: ['xmlPath'],
        onCopy: 'live',
        answersHere: checksHere,
        rejection: verdictRejection,
        run: (input) => validate('feststellung', input),
    }),

    validate_est_eric: defineCatalogAction({
        group: 'filing',
        name: 'validate_est_eric',
        description:
            'Check the income tax return (Einkommensteuererklärung, E10) with the local ERiC library: the schema and the plausibility rules. ERiC asks no server and needs no PIN. The answer says whether ERiC ran (`available`) and whether the form passed (`valid`). Read-only.',
        schemaVersion: 2,
        input: estInput.extend({ xmlPath }),
        effects: 'read',
        network: false,
        requiresCapability: 'incomeTax',
        defaultEntityKind: 'privat',
        agentOmittedFields: ['xmlPath'],
        onCopy: 'live',
        answersHere: checksHere,
        rejection: verdictRejection,
        run: (input) => validate('est', input),
    }),

    write_filing_xml: defineCatalogAction({
        group: 'filing',
        name: 'write_filing_xml',
        description:
            'Write a tax form as an XML file. For the USt-VA it is the file the person uploads in Mein ELSTER (Umsatzsteuer-Voranmeldung, XML-Import). Mein ELSTER imports no annual return: their file holds the ERiC envelope, for a check with ERiC. Refused while the figures are incomplete, with the reasons. Sends nothing. Returns the path, the size and the warnings.',
        schemaVersion: 1,
        input: fileInput,
        effects: 'external',
        onCopy: 'here',
        requiresCapability: 'taxFiling',
        // The file replaces what is there, so where it goes is the person's choice.
        agentOmittedFields: ['outputPath'],
        run: async (input) => {
            const built = await buildForm(input.form, scopeFor(input.form, input));
            refuseBlocked(built);
            const body = built.portalFile?.() ?? built.ericXml();
            const path = ensureFolderOf(input.outputPath ?? exportPath(`${built.fileStem}.xml`));
            writeFileSync(path, body);
            const size = fileSize(path);
            return {
                form: input.form,
                path,
                size,
                portalImport: built.portalFile !== undefined,
                warnings: built.warnings,
                summary: summarize(`XML ${input.form} ${input.year}`, path, size),
            };
        },
    }),

    write_pruefblatt: defineCatalogAction({
        group: 'filing',
        name: 'write_pruefblatt',
        description:
            'Write the check sheet (Prüf-Datenblatt) of a tax form as a PDF: every figure line by line, to compare with the form in Mein ELSTER or to type it in there. Returns the path, the size, and what is still incomplete (`blockers`) or needs a look (`warnings`).',
        schemaVersion: 1,
        input: fileInput,
        effects: 'external',
        onCopy: 'here',
        requiresCapability: 'taxFiling',
        // The file replaces what is there, so where it goes is the person's choice.
        agentOmittedFields: ['outputPath'],
        run: async (input) => {
            const built = await buildForm(input.form, scopeFor(input.form, input));
            const path = ensureFolderOf(input.outputPath ?? exportPath(`${built.fileStem}-pruefblatt.pdf`));
            await writeSteuerblattPdf(built.sheet(), path);
            const size = fileSize(path);
            return {
                form: input.form,
                path,
                size,
                blockers: built.blockers,
                warnings: built.warnings,
                summary: summarize(`Prüfblatt ${input.form} ${input.year}`, path, size),
            };
        },
    }),
} as const;

/** The actions of this module, for the catalog's `define` calls. */
export function listElsterFormActions() {
    return Object.values(ELSTER_FORM_ACTIONS);
}
