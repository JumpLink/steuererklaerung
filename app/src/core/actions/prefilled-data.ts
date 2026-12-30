/**
 * What others reported to the tax administration about a person: fetched from ELSTER for one year, kept in
 * the ledger, and offered for the income tax data. Only the person fetches it, with the PIN, and picks what
 * is taken over (`save_est_jahr`).
 */

import type { EricSendResult, EricValidationResult, SendXmlOptions } from '@steuererklaerung/eric';
import { listPrefilledReceipts, type PrefilledReceipt, replacePrefilledReceipts } from '@steuererklaerung/store';

import { estJahr, resolveEntityEst } from '../config/index.ts';
import { ericTexts } from '../elster/eric-texts.ts';
import {
    type PrefilledProposal,
    proposePrefilled,
    type ReceiptView,
    viewReceipt,
} from '../elster/prefilled-receipt.ts';
import {
    buildReceiptPickup,
    buildReceiptQuery,
    MAX_PER_CALL,
    parseReceiptListing,
    parseReceiptPickup,
    PREFILLED_DATENART_VERSION,
    PREFILLED_PLUGIN,
    PREFILLED_YEARS,
    type PrefilledRequest,
    type ReceiptListing,
} from '../elster/prefilled-xml.ts';
import { _, fmt } from '../lib/i18n.ts';
import { applyEricHome, getEricStatus } from './elster/eric-status.ts';
import { isPrivacyAcknowledged } from './elster/privacy-ack.ts';
import { hasPlaceholderHerstellerId } from './elster/submit.ts';
import { withLedger } from './ledger-scope.ts';
import { taxOfficeSender } from './tax-office-sender.ts';

/** The calls into ERiC. */
export interface PrefilledEric {
    validateXml(xml: string, datenartVersion: string): EricValidationResult;
    sendXml(xml: string, datenartVersion: string, opts: SendXmlOptions): EricSendResult;
    decodeData(base64: string, opts: { keystorePath: string; pin: string }): string;
}

/** Replaced in the tests, which never load ERiC. */
export const prefilledEricDeps: { status: typeof getEricStatus; load: () => Promise<PrefilledEric> } = {
    status: getEricStatus,
    load: async () => {
        const { validateXml, sendXml, decodeData } = await import('@steuererklaerung/eric');
        return { validateXml, sendXml, decodeData };
    },
};

/** What is there for one year. */
export interface PrefilledData {
    entityId: string;
    year: number;
    /** When it was last fetched. Null: never, or ELSTER had nothing. */
    fetchedAt: string | null;
    receipts: ReceiptView[];
    /** The values that differ from what is entered. */
    proposals: PrefilledProposal[];
    notes: string[];
}

/** The kinds that hold nothing but who the person is, down to the bank account: those are not fetched. */
const isAboutThePerson = (kind: string): boolean => /^VaSt_Pers\d/.test(kind);

export function listPrefilledData(entityId: string, year: number): PrefilledData {
    const receipts = withLedger((db) => listPrefilledReceipts(db, entityId, year));
    const est = resolveEntityEst(entityId);
    return {
        entityId,
        year,
        fetchedAt:
            receipts
                .map((r) => r.fetchedAt)
                .sort()
                .at(-1) ?? null,
        receipts: receipts.map(viewReceipt),
        ...proposePrefilled(receipts, est ? estJahr(est, year) : undefined),
    };
}

export interface FetchPrefilledDataInput {
    entityId: string;
    year: number;
    pin: string;
    keystorePath?: string;
}

interface Session {
    eric: PrefilledEric;
    request: PrefilledRequest;
    certificate: { keystorePath: string; pin: string };
}

/** Everything that can be refused before ELSTER is asked. */
async function open(input: FetchPrefilledDataInput): Promise<Session> {
    const settings = taxOfficeSender(input.entityId);
    if (!resolveEntityEst(input.entityId)) throw new Error(_('Only for a person with an income tax return.'));
    const { idNumber } = settings.sender;
    if (!idNumber) {
        throw new Error(_('The tax ID (11 digits) is missing. Enter it in the settings under Person.'));
    }
    const thisYear = new Date().getFullYear();
    if (input.year < thisYear - PREFILLED_YEARS || input.year > thisYear) {
        throw new Error(
            fmt(_('ELSTER has these data for the last {count} years only.'), { count: String(PREFILLED_YEARS) }),
        );
    }
    if (!isPrivacyAcknowledged()) {
        throw new Error(
            _(
                'The privacy notice of the tax administration has not been confirmed yet — read and confirm it first (the app shows it before sending; in the terminal: `steuer acknowledge_privacy`).',
            ),
        );
    }
    const keystorePath = input.keystorePath?.trim() || settings.keystorePath;
    if (!keystorePath) {
        throw new Error(_('No certificate path (.pfx) configured — store it in the settings or pass it in.'));
    }
    applyEricHome({ eric_home: settings.ericHome });
    const status = await prefilledEricDeps.status(settings.ericHome);
    if (!status.available) {
        throw new Error(_('ERiC library not available — install/import the system library (see the accounts view).'));
    }
    if (status.plugins.length > 0 && !status.plugins.includes(PREFILLED_PLUGIN)) {
        throw new Error(
            fmt(_('This ERiC has no plugin to fetch data ({plugin}). Choose a complete ERiC in the settings.'), {
                plugin: PREFILLED_PLUGIN,
            }),
        );
    }
    const { herstellerId, datenLieferant } = settings;
    return {
        eric: await prefilledEricDeps.load(),
        request: { idNumber, year: input.year, herstellerId, datenLieferant },
        certificate: { keystorePath, pin: input.pin },
    };
}

/** One call to ELSTER. Throws with its own words when it refuses. */
function ask({ eric, certificate }: Session, xml: string): string {
    if (hasPlaceholderHerstellerId(xml)) {
        throw new Error(_('There is no ELSTER Hersteller-ID. Enter one in the settings.'));
    }
    const checked = eric.validateXml(xml, PREFILLED_DATENART_VERSION);
    if (!checked.valid) {
        throw new Error(
            fmt(_('ERiC validation failed: {error}'), {
                error: ericTexts(checked.fehler).join('\n') || checked.fehler || _('(no error text)'),
            }),
        );
    }
    // Nothing is declared here, so this is no live submission of a return: see prefilled-xml.ts.
    const answer = eric.sendXml(xml, PREFILLED_DATENART_VERSION, { ...certificate, allowLive: true });
    if (!answer.ok) {
        const said = [...ericTexts(answer.serverantwortXml), ...ericTexts(answer.fehler)];
        throw new Error(
            fmt(
                _(
                    'ELSTER did not hand out the data (code {code}): {error}\nThe certificate has to be registered with the tax ID of this person.',
                ),
                { code: answer.returnCode, error: [...new Set(said)].join('\n') || _('(no error text)') },
            ),
        );
    }
    return answer.serverantwortXml;
}

/** The receipts that are new or have changed, decoded. One that does not come out right is left out. */
function pickUp(session: Session, wanted: readonly ReceiptListing[]): Map<string, string> {
    const found = new Map<string, string>();
    for (let from = 0; from < wanted.length; from += MAX_PER_CALL) {
        const ids = wanted.slice(from, from + MAX_PER_CALL).map((r) => r.id);
        for (const [id, data] of parseReceiptPickup(ask(session, buildReceiptPickup(session.request, ids)))) {
            found.set(id, session.eric.decodeData(data, session.certificate));
        }
    }
    return found;
}

/** Fetch what ELSTER has for a year. Only the person calls this, with the PIN. */
export async function fetchPrefilledData(input: FetchPrefilledDataInput): Promise<PrefilledData> {
    const { entityId, year } = input;
    const session = await open(input);
    const listed = parseReceiptListing(ask(session, buildReceiptQuery(session.request))).filter(
        (r) => !isAboutThePerson(r.kind),
    );
    const known = new Map(withLedger((db) => listPrefilledReceipts(db, entityId, year)).map((r) => [r.id, r]));
    const isKnown = (r: ReceiptListing) => r.hash !== null && known.get(r.id)?.hash === r.hash;
    const fetched = pickUp(
        session,
        listed.filter((r) => !isKnown(r)),
    );

    const fetchedAt = new Date().toISOString();
    const receipts = listed.flatMap((r): Omit<PrefilledReceipt, 'entityId' | 'year'>[] => {
        const xml = isKnown(r) ? known.get(r.id)!.xml : fetched.get(r.id);
        return xml ? [{ ...r, xml, fetchedAt }] : [];
    });
    withLedger((db) => replacePrefilledReceipts(db, entityId, year, receipts));

    const data = listPrefilledData(entityId, year);
    const missing = listed.length - receipts.length;
    if (missing > 0) {
        data.notes.push(fmt(_('ELSTER named {count} more that could not be fetched.'), { count: String(missing) }));
    }
    return data;
}
