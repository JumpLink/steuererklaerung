/** Network scanners: the DNS answers they send, and one scan against a small fake scanner. */
import { describe, expect, it } from '@gjsify/unit';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';

import { question, scannersIn, scannerUrl, scanPages } from '../../../src/core/clients/escl/index.ts';

const bytes = (text: string): number[] => [...new TextEncoder().encode(text)];
const label = (text: string): number[] => [bytes(text).length, ...bytes(text)];
const word = (value: number): number[] => [value >> 8, value & 255];
const record = (name: number[], type: number, data: number[]): number[] => [
    ...name,
    ...word(type),
    ...word(1),
    0,
    0,
    0,
    120,
    ...word(data.length),
    ...data,
];

/** `Büro Scanner._uscan._tcp.local` at printer.local:8080, with pointers like a real answer. */
function answer({ withAddress = true, path = 'eSCL' } = {}): Uint8Array {
    const head = [0, 0, 0x84, 0, 0, 0, 0, 1, 0, 0, 0, withAddress ? 3 : 2];
    const service = [...label('_uscan'), ...label('_tcp'), ...label('local'), 0]; // at 12
    const local = [0xc0, 12 + 7 + 5];
    const pointer = record(service, 12, [...label('Büro Scanner'), 0xc0, 12]);
    const instance = [0xc0, 12 + service.length + 10];
    const host = [...label('printer'), ...local];
    const place = record(instance, 33, [0, 0, 0, 0, ...word(8080), ...host]);
    const texts = record(instance, 16, [...label(`rs=/${path}/`), ...label('vers=2.6')]);
    const address = withAddress ? record(host, 1, [192, 168, 1, 20]) : [];
    return Uint8Array.from([...head, ...pointer, ...place, ...texts, ...address]);
}

interface Fake {
    url: string;
    requests: string[];
    settings: string;
}

/** A scanner with `pages` in its feeder, or one page on the glass. */
async function withScanner(
    pages: number,
    use: (fake: Fake) => Promise<void>,
    { host = '//unknown-host.invalid', capabilities = '' } = {},
): Promise<void> {
    const fake: Fake = { url: '', requests: [], settings: '' };
    let [left, busy] = [Math.max(1, pages), true];
    const server = createServer((req, res) => {
        fake.requests.push(`${req.method} ${req.url}`);
        const send = (status: number, body: string | Uint8Array = '', headers = {}): void => {
            res.writeHead(status, headers);
            res.end(body);
        };
        const caps = '<s:MaxWidth>2550</s:MaxWidth><s:MaxHeight>3300</s:MaxHeight>';
        if (req.url === '/eSCL/ScannerCapabilities') {
            send(
                200,
                capabilities ||
                    `<s:ScannerCapabilities xmlns:s="s" xmlns:p="p"><p:Version>2.63</p:Version><s:Platen><s:PlatenInputCaps>${caps}</s:PlatenInputCaps></s:Platen><s:Adf><s:AdfSimplexInputCaps>${caps}</s:AdfSimplexInputCaps></s:Adf></s:ScannerCapabilities>`,
            );
        } else if (req.url === '/eSCL/ScannerStatus') {
            const state = pages > 0 ? 'ScannerAdfLoaded' : 'ScannerAdfEmpty';
            send(200, `<s:ScannerStatus xmlns:s="s"><s:AdfState>${state}</s:AdfState></s:ScannerStatus>`);
        } else if (req.url === '/eSCL/ScanJobs') {
            req.on('data', (chunk: Uint8Array) => (fake.settings += new TextDecoder().decode(chunk)));
            req.on('end', () => send(201, '', { Location: `http:${host}/eSCL/ScanJobs/7` }));
        } else if (req.url === '/eSCL/ScanJobs/7/NextDocument') {
            if (busy) {
                busy = false;
                send(503);
            } else if (left > 0) send(200, Uint8Array.from([0xff, 0xd8, left--]));
            else send(404);
        } else send(req.method === 'DELETE' ? 200 : 404);
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    fake.url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/eSCL`;
    try {
        await use(fake);
    } finally {
        server.close();
    }
}

export default async () => {
    await describe('eSCL: finding scanners', async () => {
        await it('asks for scanners and wants the answer for itself', async () => {
            const ask = question();
            expect(Array.from(ask.subarray(12, 19))).toStrictEqual(label('_uscan'));
            expect(Array.from(ask.subarray(-4))).toStrictEqual([0, 12, 0x80, 1]);
        });

        await it('reads name, port and path, and goes only to who answered', async () => {
            const expected = [{ name: 'Büro Scanner', url: 'http://192.168.1.99:8080/eSCL' }];
            // This one names 192.168.1.20 as its address.
            expect(scannersIn(answer(), '192.168.1.99')).toStrictEqual(expected);
            expect(scannersIn(answer({ withAddress: false }), '192.168.1.99')).toStrictEqual(expected);
        });

        await it('ignores rubbish, loops and strange paths', async () => {
            expect(scannersIn(Uint8Array.from([1, 2, 3]), 'x')).toStrictEqual([]);
            const loop = Uint8Array.from([0, 0, 0x84, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0xc0, 12]);
            expect(scannersIn(loop, 'x')).toStrictEqual([]);
            expect(scannersIn(answer().slice(0, 60), 'x')).toStrictEqual([]);
            expect(scannersIn(answer({ path: 'a@b?c' }), 'x')).toStrictEqual([]);
        });

        await it('takes an address the way a person types it', async () => {
            expect(scannerUrl(' 192.168.1.20 ')).toBe('http://192.168.1.20/eSCL');
            expect(scannerUrl('scanner.local:8080')).toBe('http://scanner.local:8080/eSCL');
            expect(scannerUrl('http://scanner.local/other/')).toBe('http://scanner.local/other');
            expect(scannerUrl('')).toBe(null);
            expect(scannerUrl('a b')).toBe(null);
        });
    });

    await describe('eSCL: scanning', async () => {
        await it('takes every page from a loaded feeder and ends the job', async () => {
            await withScanner(2, async (fake) => {
                const told: number[] = [];
                const pages = await scanPages(fake.url, (count) => told.push(count));
                expect(pages.map((page) => page[2])).toStrictEqual([2, 1]);
                expect(told).toStrictEqual([1, 2]);
                expect(fake.settings.includes('<pwg:InputSource>Feeder<')).toBe(true);
                expect(fake.settings.includes('<pwg:Height>3300<')).toBe(true);
                expect(fake.settings.includes('<pwg:Version>2.63<')).toBe(true);
                expect(fake.requests.at(-1)).toBe('DELETE /eSCL/ScanJobs/7');
            });
        });

        await it('ends the job when it is told to stop', async () => {
            await withScanner(5, async (fake) => {
                const stop = new AbortController();
                const pages = await scanPages(fake.url, () => stop.abort(), stop.signal);
                expect(pages.length).toBe(1);
                expect(fake.requests.at(-1)).toBe('DELETE /eSCL/ScanJobs/7');
            });
        });

        await it('takes one page from the glass when the feeder is empty', async () => {
            await withScanner(0, async (fake) => {
                expect((await scanPages(fake.url)).length).toBe(1);
                expect(fake.settings.includes('<pwg:InputSource>Platen<')).toBe(true);
            });
        });

        await it('stays with the chosen scanner when the job names another host', async () => {
            await withScanner(
                1,
                async (fake) => {
                    await scanPages(fake.url).catch(() => undefined);
                    expect(fake.requests).toContain('GET /other-host.invalid/eSCL/ScanJobs/7/NextDocument');
                },
                { host: '//scanner.invalid//other-host.invalid' },
            );
        });

        await it('stops reading an answer that never ends', async () => {
            await withScanner(
                1,
                async (fake) => {
                    let message = '';
                    await scanPages(fake.url).catch((err: Error) => (message = err.message));
                    expect(message).toBe('The scanner sent too much data.');
                },
                { capabilities: 'x'.repeat(2 * 1024 * 1024) },
            );
        });

        await it('says so when nothing answers', async () => {
            let message = '';
            await scanPages('http://127.0.0.1:9/eSCL').catch((err: Error) => (message = err.message));
            expect(message).toBe('The scanner does not answer.');
        });
    });
};
