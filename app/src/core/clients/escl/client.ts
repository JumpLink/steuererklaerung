/**
 * Scan with a network scanner over eSCL, the driverless protocol of AirScan. Almost every network
 * scanner and multifunction printer of the last ten years speaks it: plain HTTP, no driver.
 */

import { XMLParser } from 'fast-xml-parser';

import { _, fmt } from '../../lib/i18n.ts';

/** eSCL measures a page in 1/300 inch. */
const A4 = { width: 2480, height: 3508 };
const DOTS_PER_INCH = 300;
const ANSWER_MS = 15_000;
/** Warming up and one slow page. */
const PAGE_MS = 120_000;
const BUSY_WAIT_MS = 1000;
const MOST_PAGES = 100;
const MOST_BYTES = 64 * 1024 * 1024;
const MOST_JOB_BYTES = 512 * 1024 * 1024;
const MOST_XML_BYTES = 1024 * 1024;

const parser = new XMLParser({ removeNSPrefix: true, parseTagValue: false });

type Xml = Record<string, unknown>;

const isXml = (value: unknown): value is Xml => typeof value === 'object' && value !== null;
const child = (node: unknown, ...path: string[]): unknown =>
    path.reduce<unknown>((at, name) => (isXml(at) ? at[name] : undefined), node);

async function request(url: string, init: RequestInit = {}, timeoutMs = ANSWER_MS): Promise<Response> {
    try {
        // A redirect would leave the scanner the person chose.
        return await fetch(url, { ...init, redirect: 'error', signal: AbortSignal.timeout(timeoutMs) });
    } catch (err) {
        throw silent(err);
    }
}

const silent = (cause: unknown): Error => new Error(_('The scanner does not answer.'), { cause });

/** Read an answer, but stop when it gets larger than it can honestly be. */
async function readBody(answer: Response, most: number): Promise<Uint8Array> {
    const parts: Uint8Array[] = [];
    let size = 0;
    const reader = answer.body?.getReader();
    // The time limit of the request also ends a read that waits for a scanner gone silent.
    const next = async (): Promise<Uint8Array | undefined> => {
        try {
            return (await reader?.read())?.value;
        } catch (err) {
            throw silent(err);
        }
    };
    for (let part = await next(); part; part = await next()) {
        size += part.length;
        if (size > most) {
            // Not awaited: the answer is of no use any more, however long it takes to end it.
            void reader?.cancel().catch(() => undefined);
            throw new Error(_('The scanner sent too much data.'));
        }
        parts.push(part);
    }
    const body = new Uint8Array(size);
    let at = 0;
    for (const part of parts) {
        body.set(part, at);
        at += part.length;
    }
    return body;
}

async function readXml(url: string): Promise<unknown> {
    const answer = await request(url);
    if (!answer.ok) throw refused(answer.status);
    return parser.parse(new TextDecoder().decode(await readBody(answer, MOST_XML_BYTES)));
}

const refused = (status: number): Error =>
    new Error(fmt(_('The scanner refused the scan (HTTP {status}).'), { status }));

type Source = 'Platen' | 'Feeder';

/** The feeder when paper lies in it, else the glass. */
async function chooseSource(url: string, capabilities: unknown): Promise<{ source: Source; caps: unknown }> {
    const platen = child(capabilities, 'ScannerCapabilities', 'Platen', 'PlatenInputCaps');
    const feeder = child(capabilities, 'ScannerCapabilities', 'Adf', 'AdfSimplexInputCaps');
    if (!feeder) return { source: 'Platen', caps: platen };
    const state = child(await readXml(`${url}/ScannerStatus`), 'ScannerStatus', 'AdfState');
    if (state === 'ScannerAdfLoaded' || !platen) return { source: 'Feeder', caps: feeder };
    return { source: 'Platen', caps: platen };
}

function settings(version: string, source: Source, caps: unknown): string {
    const side = (name: 'Width' | 'Height', wanted: number): number =>
        Math.min(wanted, Number(child(caps, `Max${name}`)) || wanted);
    return `<?xml version="1.0" encoding="UTF-8"?>
<scan:ScanSettings xmlns:scan="http://schemas.hp.com/imaging/escl/2011/05/03" xmlns:pwg="http://www.pwg.org/schemas/2010/12/sm">
<pwg:Version>${version}</pwg:Version>
<pwg:ScanRegions><pwg:ScanRegion>
<pwg:ContentRegionUnits>escl:ThreeHundredthsOfInches</pwg:ContentRegionUnits>
<pwg:XOffset>0</pwg:XOffset><pwg:YOffset>0</pwg:YOffset>
<pwg:Width>${side('Width', A4.width)}</pwg:Width><pwg:Height>${side('Height', A4.height)}</pwg:Height>
</pwg:ScanRegion></pwg:ScanRegions>
<pwg:InputSource>${source}</pwg:InputSource>
<scan:ColorMode>RGB24</scan:ColorMode>
<pwg:DocumentFormat>image/jpeg</pwg:DocumentFormat>
<scan:DocumentFormatExt>image/jpeg</scan:DocumentFormatExt>
<scan:XResolution>${DOTS_PER_INCH}</scan:XResolution><scan:YResolution>${DOTS_PER_INCH}</scan:YResolution>
</scan:ScanSettings>`;
}

/** The next page of a job, or null after the last one. */
async function nextPage(job: string, most: number): Promise<Uint8Array | null> {
    const until = Date.now() + PAGE_MS;
    while (Date.now() < until) {
        const answer = await request(`${job}/NextDocument`, {}, PAGE_MS);
        if (answer.ok) return await readBody(answer, most);
        if (answer.status === 404 || answer.status === 410) return null;
        if (answer.status !== 503) throw refused(answer.status);
        await new Promise((resolve) => setTimeout(resolve, BUSY_WAIT_MS));
    }
    throw new Error(_('The scanner does not answer.'));
}

/** The address of a job. Some scanners name themselves by a host nobody can resolve: only the path counts. */
function jobUrl(url: string, location: string): string {
    const job = new URL(url);
    // Two slashes at the start would name another host.
    job.pathname = new URL(location, url).pathname.replace(/^\/+/, '/').replace(/\/$/, '');
    return job.href;
}

/**
 * Scan what lies in the scanner: every page in the feeder, or the one on the glass. JPEGs, in order.
 * `stop` ends the job after the page that is under way.
 */
export async function scanPages(
    url: string,
    onPage: (count: number) => void = () => {},
    stop?: AbortSignal,
): Promise<Uint8Array[]> {
    const capabilities = await readXml(`${url}/ScannerCapabilities`);
    const { source, caps } = await chooseSource(url, capabilities);
    const version = String(child(capabilities, 'ScannerCapabilities', 'Version') ?? '2.0').replace(/[^\d.]/g, '');
    const started = await request(`${url}/ScanJobs`, {
        method: 'POST',
        headers: { 'Content-Type': 'text/xml' },
        body: settings(version, source, caps),
    });
    const location = started.headers.get('location');
    if (started.status === 503) throw new Error(_('The scanner is busy.'));
    if (!started.ok || !location) throw refused(started.status);
    const job = jobUrl(url, location);
    const pages: Uint8Array[] = [];
    let left = MOST_JOB_BYTES;
    try {
        while (pages.length < MOST_PAGES && !stop?.aborted) {
            const page = await nextPage(job, Math.min(MOST_BYTES, left));
            if (!page) break;
            pages.push(page);
            left -= page.length;
            onPage(pages.length);
            // The glass has one page; some scanners would scan it again and again.
            if (source === 'Platen') break;
        }
    } finally {
        await request(job, { method: 'DELETE' }).catch(() => undefined);
    }
    if (pages.length === 0) throw new Error(_('The scanner sent no page.'));
    return pages;
}

/** The address a person typed ("192.168.1.20", "scanner.local:8080", a full URL) as the eSCL address. */
export function scannerUrl(typed: string): string | null {
    const text = typed.trim();
    if (!text || /\s/.test(text)) return null;
    let url: URL;
    try {
        url = new URL(/^https?:\/\//i.test(text) ? text : `http://${text}`);
    } catch {
        return null;
    }
    const path = url.pathname.replace(/\/+$/, '');
    return `${url.origin}${path || '/eSCL'}`;
}
