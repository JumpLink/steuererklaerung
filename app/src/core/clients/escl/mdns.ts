/**
 * Find scanners in the local network: one multicast DNS question (RFC 6762), asked from a port of our
 * own, so every device answers directly to us and no multicast group has to be joined.
 */

import { createSocket } from 'node:dgram';

const GROUP = '224.0.0.251';
const PORT = 5353;
const SERVICE = '_uscan._tcp.local';
const TYPE = { A: 1, PTR: 12, TXT: 16, SRV: 33 } as const;
/** A name has at most 255 bytes, so more jumps than this are a loop. */
const MOST_JUMPS = 32;

export interface FoundScanner {
    name: string;
    /** Where its eSCL interface lies, without a slash at the end. */
    url: string;
}

interface Answer {
    name: string;
    type: number;
    /** PTR and SRV: the name it points to. */
    target?: string;
    port?: number;
    address?: string;
    texts?: string[];
}

function encodeName(name: string): number[] {
    return [...name.split('.').flatMap((label) => [label.length, ...new TextEncoder().encode(label)]), 0];
}

export function question(service = SERVICE): Uint8Array {
    const header = [0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0];
    // The top bit of the class asks for an answer to us alone.
    return Uint8Array.from([...header, ...encodeName(service), 0, TYPE.PTR, 0x80, 1]);
}

/** Read a name. A pointer jumps to where the rest of it was already written. */
function readName(view: DataView, start: number): { labels: string[]; end: number } {
    const labels: string[] = [];
    let end: number | undefined;
    for (let at = start, jumps = 0; ; ) {
        const length = view.getUint8(at);
        if (length >= 0xc0) {
            end ??= at + 2;
            if (++jumps > MOST_JUMPS) throw new RangeError('The name points to itself.');
            at = view.getUint16(at) & 0x3fff;
        } else if (length === 0) {
            return { labels, end: end ?? at + 1 };
        } else {
            labels.push(new TextDecoder().decode(new Uint8Array(view.buffer, view.byteOffset + at + 1, length)));
            at += length + 1;
        }
    }
}

const joined = (labels: string[]): string => labels.join('.').toLowerCase();

function readTexts(view: DataView, start: number, end: number): string[] {
    const texts: string[] = [];
    for (let at = start; at < end; ) {
        const length = view.getUint8(at);
        texts.push(new TextDecoder().decode(new Uint8Array(view.buffer, view.byteOffset + at + 1, length)));
        at += length + 1;
    }
    return texts;
}

function readAnswers(packet: Uint8Array): { answers: Answer[]; titles: Map<string, string> } {
    const view = new DataView(packet.buffer, packet.byteOffset, packet.byteLength);
    const titles = new Map<string, string>();
    const answers: Answer[] = [];
    let at = 12;
    for (let i = view.getUint16(4); i > 0; i--) at = readName(view, at).end + 4;
    for (let i = view.getUint16(6) + view.getUint16(8) + view.getUint16(10); i > 0; i--) {
        const { labels, end } = readName(view, at);
        const [type, length, data] = [view.getUint16(end), view.getUint16(end + 8), end + 10];
        const answer: Answer = { name: joined(labels), type };
        if (type === TYPE.PTR) {
            const target = readName(view, data).labels;
            answer.target = joined(target);
            titles.set(answer.target, target[0] ?? '');
        } else if (type === TYPE.SRV) {
            answer.port = view.getUint16(data + 4);
            answer.target = joined(readName(view, data + 6).labels);
        } else if (type === TYPE.A && length === 4) {
            answer.address = [0, 1, 2, 3].map((j) => view.getUint8(data + j)).join('.');
        } else if (type === TYPE.TXT) {
            answer.texts = readTexts(view, data, data + length);
        }
        answers.push(answer);
        at = data + length;
    }
    return { answers, titles };
}

/** The scanners one answer names. `from` is who sent it, for an answer that leaves its address out. */
export function scannersIn(packet: Uint8Array, from: string, service = SERVICE): FoundScanner[] {
    let read;
    try {
        read = readAnswers(packet);
    } catch {
        return []; // Anybody in the network can send us anything.
    }
    const { answers, titles } = read;
    const find = (name: string | undefined, type: number): Answer | undefined =>
        answers.find((answer) => answer.name === name && answer.type === type);
    return answers.flatMap(({ name, type, target }) => {
        if (type !== TYPE.PTR || name !== service || !target) return [];
        const place = find(target, TYPE.SRV);
        if (!place?.port) return [];
        const texts = find(target, TYPE.TXT)?.texts ?? [];
        const value = (key: string): string | undefined =>
            texts.find((text) => text.toLowerCase().startsWith(`${key}=`))?.slice(key.length + 1);
        const path = (value('rs') ?? 'eSCL').replace(/^\/+|\/+$/g, '');
        if (!/^[\w./-]*$/.test(path)) return [];
        const address = find(place.target, TYPE.A)?.address ?? from;
        return [{ name: value('ty') || titles.get(target) || address, url: `http://${address}:${place.port}/${path}` }];
    });
}

/** Ask, and collect what answers within `waitMs`. */
export function findScanners(waitMs = 3000): Promise<FoundScanner[]> {
    return new Promise((resolve, reject) => {
        const found = new Map<string, FoundScanner>();
        const socket = createSocket('udp4');
        let timer: ReturnType<typeof setTimeout> | undefined;
        const end = (finish: () => void): void => {
            clearTimeout(timer);
            socket.close();
            finish();
        };
        socket.on('message', (packet: Uint8Array, { address }: { address: string }) => {
            for (const scanner of scannersIn(packet, address)) found.set(scanner.url, scanner);
        });
        socket.on('error', (err: Error) => end(() => reject(err)));
        timer = setTimeout(() => end(() => resolve([...found.values()])), waitMs);
        const ask = question();
        socket.bind(0, () => socket.send(ask, 0, ask.length, PORT, GROUP));
    });
}
