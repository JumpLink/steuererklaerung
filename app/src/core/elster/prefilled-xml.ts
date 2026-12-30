/**
 * Fetching what employers, health insurers and agencies reported to the tax administration about a person
 * (vorausgefüllte Steuererklärung, Verfahren `ElsterDatenabholung`, DatenArt `ElsterVaStDaten`).
 *
 * It takes two calls: ELSTER first lists the receipts of a year, then hands out those asked for by id. A
 * receipt comes encrypted for the certificate (`decodeData` in packages/eric). Nothing is declared, and a
 * receipt can be fetched any number of times, so nothing has to be confirmed either.
 *
 * Both calls go out without a Testmerker: with one, ELSTER looks into its test accounts, where the person
 * does not exist.
 */

import { XMLParser } from 'fast-xml-parser';

import { buildEdsEnvelope, escapeXml } from './eds-envelope.ts';
import { pad } from './xml-format.ts';

/** ERiC datenartVersion; the year of the receipts plays no part in it. */
export const PREFILLED_DATENART_VERSION = 'ElsterVaStDaten_32';
/** The plugin of the ERiC that checks these requests. */
export const PREFILLED_PLUGIN = 'checkElsterDatenabholung';

/** One call takes at most this many receipts (handbook 9.2.3). */
export const MAX_PER_CALL = 100;

/** ELSTER hands out the last four years (handbook 9.9.5). */
export const PREFILLED_YEARS = 4;

const NS = 'http://finkonsens.de/elster/elsterdatenabholung/v3';

export interface PrefilledRequest {
    /** The 11-digit tax ID of the person the receipts are about. */
    idNumber: string;
    year: number;
    herstellerId?: string;
    datenLieferant?: string;
}

/** A receipt ELSTER has for the year. */
export interface ReceiptListing {
    id: string;
    kind: string;
    version: string | null;
    hash: string | null;
}

function envelope(request: PrefilledRequest, elements: readonly string[]): string {
    return buildEdsEnvelope({
        verfahren: 'ElsterDatenabholung',
        datenArt: 'ElsterVaStDaten',
        vorgang: 'send-Auth',
        testMode: false,
        herstellerId: request.herstellerId,
        datenLieferant: request.datenLieferant,
        empfaenger: 'CS',
        empfaengerArt: 'L',
        nutzdaten: elements.map(
            (element) =>
                `${pad(16)}<Datenabholung xmlns="${NS}" version="32">\n${pad(20)}${element}\n${pad(16)}</Datenabholung>\n`,
        ),
    });
}

const about = ({ idNumber, year }: PrefilledRequest): string =>
    `idnr="${escapeXml(idNumber)}" veranlagungsjahr="${year}"`;

/** The first call: which receipts are there? */
export function buildReceiptQuery(request: PrefilledRequest): string {
    return envelope(request, [`<Anfrage ${about(request)}/>`]);
}

/** The second call: hand out these. */
export function buildReceiptPickup(request: PrefilledRequest, ids: readonly string[]): string {
    return envelope(
        request,
        ids.map((id) => `<Abholung id="${escapeXml(id)}" ${about(request)}/>`),
    );
}

type Node = Record<string, unknown>;

const parser = new XMLParser({
    ignoreAttributes: false,
    attributeNamePrefix: '@',
    removeNSPrefix: true,
    parseTagValue: false,
    parseAttributeValue: false,
    isArray: (name) => ['Nutzdatenblock', 'Id'].includes(name),
});

const child = (node: unknown, ...path: string[]): unknown =>
    path.reduce<unknown>((n, name) => (n !== null && typeof n === 'object' ? (n as Node)[name] : undefined), node);

const textOf = (value: unknown): string | null => (typeof value === 'string' && value.trim() ? value.trim() : null);

function blocksOf(answer: string): Node[] {
    return (child(parser.parse(answer), 'Elster', 'DatenTeil', 'Nutzdatenblock') as Node[] | undefined) ?? [];
}

/** What the answer to the first call lists. */
export function parseReceiptListing(answer: string): ReceiptListing[] {
    return blocksOf(answer).flatMap((block) => {
        const ids = (child(block, 'Nutzdaten', 'Datenabholung', 'Anfrage', 'Id') as Node[] | undefined) ?? [];
        return ids.flatMap((entry) => {
            const id = textOf(entry['@id']);
            const kind = textOf(entry['@belegart']);
            if (!id || !kind) return [];
            return [{ id, kind, version: textOf(entry['@schemaversion']), hash: textOf(entry['@hashwert']) }];
        });
    });
}

/** What the answer to the second call brings, by id: the encrypted receipts (base64). One that failed is missing. */
export function parseReceiptPickup(answer: string): Map<string, string> {
    const found = new Map<string, string>();
    for (const block of blocksOf(answer)) {
        const pickup = child(block, 'Nutzdaten', 'Datenabholung', 'Abholung');
        const id = textOf(child(pickup, '@id'));
        const data = textOf(child(pickup, 'Datenpaket'));
        if (id && data) found.set(id, data.replace(/\s+/g, ''));
    }
    return found;
}
