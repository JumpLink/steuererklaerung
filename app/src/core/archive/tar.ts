/**
 * A streaming tar writer and reader — just enough tar for the encrypted backup (ADR 0007).
 *
 * Why not a package: `@gjsify/tar` builds the whole archive as one `Uint8Array` (and reads from
 * one), and a backup holds every invoice and the ledger. The writer here yields 512-byte blocks and
 * file data in 64 KiB pieces, so a backup of any size passes through age's stream without being
 * held in memory.
 *
 * Format: POSIX ustar. A path longer than ustar's name + prefix fields (or with non-ASCII
 * characters) and a file larger than 8 GiB − 1 get a PAX extended header (`x`), which GNU tar, bsdtar
 * and the reader below all understand — the archive has to open in ten years with `tar x` alone.
 * Only regular files and directories are written and read; a symlink or device in an archive is an
 * error, never silently followed.
 */

import { closeSync, fstatSync, openSync, readSync } from 'node:fs';

const BLOCK = 512;
const CHUNK = 64 * 1024;
/** The largest size the 11 octal digits of a ustar header can hold: 8 GiB − 1. */
const USTAR_MAX_SIZE = 0o77777777777;

export type TarSource =
    | { type: 'dir'; name: string; mtime: number; mode?: number }
    | {
          type: 'file';
          name: string;
          mtime: number;
          mode?: number;
          size: number;
          /** The data, exactly `size` bytes — a shorter source is padded with zeros, a longer one cut. */
          read: () => Iterable<Uint8Array>;
      };

const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true });

/** A file on disk as a tar entry. The size is read when the entry is made, from the open file. */
export function fileSource(name: string, path: string, mtime: number, mode = 0o600): TarSource {
    const fd = openSync(path, 'r');
    let size: number;
    try {
        size = fstatSync(fd).size;
    } finally {
        closeSync(fd);
    }
    return {
        type: 'file',
        name,
        mtime,
        mode,
        size,
        read: function* () {
            const f = openSync(path, 'r');
            try {
                const buf = new Uint8Array(CHUNK);
                for (;;) {
                    const n = readSync(f, buf, 0, CHUNK, null);
                    if (n === 0) return;
                    yield buf.slice(0, n);
                }
            } finally {
                closeSync(f);
            }
        },
    };
}

/** In-memory bytes as a tar entry (the `backup.json` description). */
export function bytesSource(name: string, data: Uint8Array, mtime: number, mode = 0o600): TarSource {
    return { type: 'file', name, mtime, mode, size: data.length, read: () => [data] };
}

function octal(value: number, length: number): string {
    return `${value.toString(8).padStart(length - 1, '0')}\0`;
}

function putString(block: Uint8Array, offset: number, text: string): void {
    block.set(encoder.encode(text), offset);
}

function isAscii(text: string): boolean {
    for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) > 0x7e || text.charCodeAt(i) < 0x20) return false;
    return true;
}

/** Split a path into ustar `prefix` + `name` at a slash, or null when it does not fit. */
function splitUstar(path: string): { prefix: string; name: string } | null {
    if (!isAscii(path)) return null;
    if (path.length <= 100) return { prefix: '', name: path };
    for (let i = path.indexOf('/'); i !== -1; i = path.indexOf('/', i + 1)) {
        const prefix = path.slice(0, i);
        const name = path.slice(i + 1);
        if (prefix.length <= 155 && name.length > 0 && name.length <= 100) return { prefix, name };
    }
    return null;
}

function header(
    name: string,
    prefix: string,
    mode: number,
    size: number,
    mtime: number,
    typeflag: string,
    paxName: string,
): Uint8Array {
    const block = new Uint8Array(BLOCK);
    putString(block, 0, name);
    putString(block, 100, octal(mode & 0o7777, 8));
    putString(block, 108, octal(0, 8));
    putString(block, 116, octal(0, 8));
    putString(block, 124, octal(Math.min(size, USTAR_MAX_SIZE), 12));
    putString(block, 136, octal(Math.max(0, Math.floor(mtime)), 12));
    putString(block, 148, '        '); // the checksum counts these eight bytes as spaces
    putString(block, 156, typeflag);
    putString(block, 257, 'ustar\0');
    putString(block, 263, '00');
    putString(block, 345, prefix);
    if (paxName) putString(block, 0, paxName);
    let sum = 0;
    for (const b of block) sum += b;
    putString(block, 148, `${sum.toString(8).padStart(6, '0')}\0 `);
    return block;
}

/** One PAX record: `<length> <key>=<value>\n`, where the length counts its own digits. */
function paxRecord(key: string, value: string): Uint8Array {
    const body = encoder.encode(` ${key}=${value}\n`);
    let length = body.length + 1;
    while (String(length).length + body.length !== length) length = String(length).length + body.length;
    const out = new Uint8Array(length);
    out.set(encoder.encode(String(length)), 0);
    out.set(body, length - body.length);
    return out;
}

function pad(length: number): Uint8Array {
    return new Uint8Array((BLOCK - (length % BLOCK)) % BLOCK);
}

function safeAsciiName(path: string): string {
    // The fallback name a tar without PAX support would extract to; the PAX `path` is authoritative.
    return path.replace(/[^\x20-\x7e]/g, '_').slice(-100);
}

/** The blocks of one entry: PAX header (when needed), ustar header, data, padding. */
export function* tarEntry(source: TarSource): Generator<Uint8Array> {
    const isDir = source.type === 'dir';
    const path = isDir && !source.name.endsWith('/') ? `${source.name}/` : source.name;
    const size = source.type === 'file' ? source.size : 0;
    const mode = source.mode ?? (isDir ? 0o700 : 0o600);

    const split = splitUstar(path);
    const pax: Uint8Array[] = [];
    if (!split) pax.push(paxRecord('path', path));
    if (size > USTAR_MAX_SIZE) pax.push(paxRecord('size', String(size)));
    if (pax.length > 0) {
        const data = new Uint8Array(pax.reduce((n, r) => n + r.length, 0));
        let at = 0;
        for (const r of pax) {
            data.set(r, at);
            at += r.length;
        }
        yield header('PaxHeader', '', 0o644, data.length, source.mtime, 'x', '');
        yield data;
        yield pad(data.length);
    }
    yield header(
        split ? split.name : safeAsciiName(path),
        split ? split.prefix : '',
        mode,
        size,
        source.mtime,
        isDir ? '5' : '0',
        '',
    );
    if (source.type === 'file') {
        let left = size;
        for (const piece of source.read()) {
            if (left <= 0) break;
            const part = piece.length > left ? piece.subarray(0, left) : piece;
            yield part;
            left -= part.length;
        }
        // A file that shrank while it was read: the header promised `size` bytes.
        while (left > 0) {
            const zeros = new Uint8Array(Math.min(left, CHUNK));
            yield zeros;
            left -= zeros.length;
        }
        yield pad(size);
    }
}

/** The whole archive as a stream of chunks: every entry, then two zero blocks. */
export function* tarChunks(sources: Iterable<TarSource>): Generator<Uint8Array> {
    for (const source of sources) yield* tarEntry(source);
    yield new Uint8Array(BLOCK * 2);
}

/** Async twin of {@link tarChunks} for a source list that is produced lazily (a snapshot per database). */
export async function* tarChunksAsync(
    sources: AsyncIterable<TarSource> | Iterable<TarSource>,
): AsyncGenerator<Uint8Array> {
    for await (const source of sources) yield* tarEntry(source);
    yield new Uint8Array(BLOCK * 2);
}

// ── Reader ────────────────────────────────────────────────────────────────────────────────────────

export class TarError extends Error {
    constructor(message: string) {
        super(message);
        this.name = 'TarError';
    }
}

export interface TarHeader {
    path: string;
    type: 'file' | 'dir';
    size: number;
    mode: number;
    mtime: number;
}

export type TarEvent = { header: TarHeader } | { data: Uint8Array } | { end: true };

function field(block: Uint8Array, offset: number, length: number): string {
    let end = offset;
    while (end < offset + length && block[end] !== 0) end++;
    return decoder.decode(block.subarray(offset, end));
}

function parseOctal(block: Uint8Array, offset: number, length: number): number {
    const text = field(block, offset, length).trim();
    if (text === '') return 0;
    if (!/^[0-7]+$/.test(text)) throw new TarError(`Bad number in tar header: "${text}"`);
    return parseInt(text, 8);
}

function parsePax(data: Uint8Array): Record<string, string> {
    const out: Record<string, string> = {};
    let at = 0;
    while (at < data.length) {
        let space = at;
        while (space < data.length && data[space] !== 0x20) space++;
        const length = parseInt(decoder.decode(data.subarray(at, space)), 10);
        if (!Number.isInteger(length) || length <= 0 || at + length > data.length) throw new TarError('Bad PAX record');
        const record = decoder.decode(data.subarray(space + 1, at + length - 1));
        const eq = record.indexOf('=');
        if (eq > 0) out[record.slice(0, eq)] = record.slice(eq + 1);
        at += length;
    }
    return out;
}

/** Pulls exact byte counts out of an async chunk source. */
class Reader {
    private queue: Uint8Array[] = [];
    private queued = 0;
    private done = false;
    private readonly it: AsyncIterator<Uint8Array>;
    constructor(source: AsyncIterable<Uint8Array>) {
        this.it = source[Symbol.asyncIterator]();
    }
    private async fill(want: number): Promise<void> {
        while (!this.done && this.queued < want) {
            const next = await this.it.next();
            if (next.done) this.done = true;
            else if (next.value.length > 0) {
                this.queue.push(next.value);
                this.queued += next.value.length;
            }
        }
    }
    /** Exactly `n` bytes, or fewer at the end of the stream. */
    async take(n: number): Promise<Uint8Array> {
        await this.fill(n);
        const out = new Uint8Array(Math.min(n, this.queued));
        let at = 0;
        while (at < out.length) {
            const head = this.queue[0];
            const want = out.length - at;
            if (head.length <= want) {
                out.set(head, at);
                at += head.length;
                this.queue.shift();
            } else {
                out.set(head.subarray(0, want), at);
                this.queue[0] = head.subarray(want);
                at += want;
            }
        }
        this.queued -= out.length;
        return out;
    }
}

/**
 * Read a tar stream: a `header` event per file or directory, `data` events with its bytes, one
 * `end` at the archive's end marker. A stream that ends before the marker is an error — with age
 * underneath, that is also what a truncated file looks like.
 */
export async function* readTar(source: AsyncIterable<Uint8Array>): AsyncGenerator<TarEvent> {
    const reader = new Reader(source);
    let pax: Record<string, string> = {};
    for (;;) {
        const block = await reader.take(BLOCK);
        if (block.length === 0) throw new TarError('The archive ends without an end marker (truncated?).');
        if (block.length < BLOCK) throw new TarError('The archive ends in the middle of a header (truncated?).');
        if (block.every((b) => b === 0)) {
            yield { end: true };
            return;
        }
        let sum = 0;
        for (let i = 0; i < BLOCK; i++) sum += i >= 148 && i < 156 ? 0x20 : block[i];
        if (sum !== parseOctal(block, 148, 8)) throw new TarError('Tar header checksum mismatch.');

        const typeflag = String.fromCharCode(block[156] || 0x30);
        let size = parseOctal(block, 124, 12);
        const prefix = field(block, 345, 155);
        let path = prefix ? `${prefix}/${field(block, 0, 100)}` : field(block, 0, 100);

        if (typeflag === 'x' || typeflag === 'g') {
            const data = await reader.take(size);
            if (data.length < size) throw new TarError('The archive ends inside a PAX header.');
            await reader.take((BLOCK - (size % BLOCK)) % BLOCK);
            if (typeflag === 'x') pax = parsePax(data);
            continue;
        }
        if (pax.path) path = pax.path;
        if (pax.size) size = Number(pax.size);
        pax = {};

        if (typeflag !== '0' && typeflag !== '5') {
            throw new TarError(`Unsupported entry type "${typeflag}" for ${path} — only files and directories.`);
        }
        const isDir = typeflag === '5';
        yield {
            header: {
                path: isDir ? path.replace(/\/+$/, '') : path,
                type: isDir ? 'dir' : 'file',
                size: isDir ? 0 : size,
                mode: parseOctal(block, 100, 8),
                mtime: parseOctal(block, 136, 12),
            },
        };
        if (isDir) continue;
        let left = size;
        while (left > 0) {
            const data = await reader.take(Math.min(left, CHUNK));
            if (data.length === 0) throw new TarError(`The archive ends inside ${path} (truncated?).`);
            left -= data.length;
            yield { data };
        }
        await reader.take((BLOCK - (size % BLOCK)) % BLOCK);
    }
}
