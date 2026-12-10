/**
 * age (https://c2sp.org/age) through typage's STREAM API, for files that must not sit in memory.
 *
 * Every function awaits its async work: under GJS an unawaited promise ends the process with exit 0
 * and no output (ADR 0007 spike). The in-memory `encrypt(Uint8Array)` is used only for the small
 * identity file.
 */

import { closeSync, openSync, readSync, writeSync } from 'node:fs';
import { Decrypter, Encrypter, generateHybridIdentity, identityToRecipient } from 'age-encryption';

const CHUNK = 64 * 1024;

/** A pull-based stream over sync or async chunks — back-pressure keeps memory at one chunk. */
export function toStream(chunks: Iterable<Uint8Array> | AsyncIterable<Uint8Array>): ReadableStream<Uint8Array> {
    const it: Iterator<Uint8Array> | AsyncIterator<Uint8Array> =
        Symbol.asyncIterator in chunks
            ? (chunks as AsyncIterable<Uint8Array>)[Symbol.asyncIterator]()
            : (chunks as Iterable<Uint8Array>)[Symbol.iterator]();
    return new ReadableStream<Uint8Array>({
        async pull(controller) {
            const next = await it.next();
            if (next.done) controller.close();
            else controller.enqueue(next.value);
        },
        async cancel() {
            await it.return?.();
        },
    });
}

/** Every chunk of a stream, in order. */
export async function* fromStream(stream: ReadableStream<Uint8Array>): AsyncGenerator<Uint8Array> {
    const reader = stream.getReader();
    try {
        for (;;) {
            const { done, value } = await reader.read();
            if (done) return;
            if (value && value.length > 0) yield value;
        }
    } finally {
        reader.releaseLock();
    }
}

/** A file as chunks. */
export function* fileChunks(path: string): Generator<Uint8Array> {
    const fd = openSync(path, 'r');
    try {
        const buf = new Uint8Array(CHUNK);
        for (;;) {
            const n = readSync(fd, buf, 0, CHUNK, null);
            if (n === 0) return;
            yield buf.slice(0, n);
        }
    } finally {
        closeSync(fd);
    }
}

export interface EncryptTarget {
    /** An `age1pq…` (or classic `age1…`) recipient. Never both kinds on one file. */
    recipient?: string;
    passphrase?: string;
}

/** Encrypt `chunks` into `dest` (created 0600). Removes nothing on failure — the caller owns the partial name. */
export async function encryptToFile(
    dest: string,
    chunks: Iterable<Uint8Array> | AsyncIterable<Uint8Array>,
    target: EncryptTarget,
): Promise<void> {
    const enc = new Encrypter();
    if (target.recipient) enc.addRecipient(target.recipient);
    else if (target.passphrase) enc.setPassphrase(target.passphrase);
    else throw new Error('encryptToFile: neither a recipient nor a passphrase.');
    const out = await enc.encrypt(toStream(chunks));
    const fd = openSync(dest, 'w', 0o600);
    try {
        for await (const piece of fromStream(out)) {
            let at = 0;
            while (at < piece.length) at += writeSync(fd, piece, at, piece.length - at);
        }
    } finally {
        closeSync(fd);
    }
}

/** Decrypt a file as chunks. Wrong identity or a damaged file throws when the stream is read. */
export async function* decryptFile(
    path: string,
    identities: string[],
    passphrase?: string,
): AsyncGenerator<Uint8Array> {
    const dec = new Decrypter();
    for (const id of identities) dec.addIdentity(id);
    if (passphrase) dec.addPassphrase(passphrase);
    const plain = await dec.decrypt(toStream(fileChunks(path)));
    yield* fromStream(plain);
}

/** Small text, passphrase-encrypted (scrypt at age's default work factor). */
export async function encryptTextWithPassphrase(text: string, passphrase: string): Promise<Uint8Array> {
    const enc = new Encrypter();
    enc.setPassphrase(passphrase);
    return enc.encrypt(text);
}

export async function decryptTextWithPassphrase(data: Uint8Array, passphrase: string): Promise<string> {
    const dec = new Decrypter();
    dec.addPassphrase(passphrase);
    return dec.decrypt(data, 'text');
}

/** A new post-quantum hybrid identity (`AGE-SECRET-KEY-PQ-1…`) and its recipient (`age1pq1…`). */
export async function newHybridIdentity(): Promise<{ identity: string; recipient: string }> {
    const identity = await generateHybridIdentity();
    return { identity, recipient: await identityToRecipient(identity) };
}

export { identityToRecipient };
