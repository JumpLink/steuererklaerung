/**
 * What the window and the core say to each other, as JSON text. On the desktop their answers cross a thread and
 * keep every value a structured clone keeps; this carries the same ones: `Map`, `Set`, `Date`, bytes, `undefined`
 * in a list, and the numbers JSON writes as `null`.
 *
 * Pure TS: the page and the server use the same file.
 */

/** Marks an object of the text that stands for something else. */
const TAG = '$';

type Tagged = { [TAG]: string; v?: unknown };

const CHUNK = 0x8000;

function toBase64(bytes: Uint8Array): string {
    let text = '';
    for (let i = 0; i < bytes.length; i += CHUNK) text += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
    return btoa(text);
}

const fromBase64 = (text: string): Uint8Array => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));

const tagged = (tag: string, v?: unknown): Tagged => ({ [TAG]: tag, ...(v === undefined ? {} : { v }) });

function pack(value: unknown): unknown {
    switch (typeof value) {
        case 'string':
        case 'boolean':
            return value;
        case 'number':
            return Number.isFinite(value) ? value : tagged('number', String(value));
        case 'undefined':
            return tagged('undefined');
        case 'object':
            break;
        default:
            throw new TypeError(`A ${typeof value} cannot leave the window.`);
    }
    if (value === null) return null;
    if (Array.isArray(value)) return value.map(pack);
    if (value instanceof Uint8Array) return tagged('bytes', toBase64(value));
    if (value instanceof Date) return tagged('date', value.getTime());
    if (value instanceof Map)
        return tagged(
            'map',
            [...value].map(([k, v]) => [pack(k), pack(v)]),
        );
    if (value instanceof Set) return tagged('set', [...value].map(pack));
    // A field that is undefined is a field that is not there, as in JSON.
    const fields = Object.entries(value).filter(([, v]) => v !== undefined);
    if (Object.hasOwn(value, TAG))
        return tagged(
            'object',
            fields.map(([k, v]) => [k, pack(v)]),
        );
    return Object.fromEntries(fields.map(([k, v]) => [k, pack(v)]));
}

function unpackTagged({ [TAG]: tag, v }: Tagged): unknown {
    if (tag === 'undefined') return undefined;
    if (tag === 'bytes' && typeof v === 'string') return fromBase64(v);
    if (tag === 'date' && typeof v === 'number') return new Date(v);
    if (tag === 'number' && (v === 'NaN' || v === 'Infinity' || v === '-Infinity')) return Number(v);
    if (tag === 'set' && Array.isArray(v)) return new Set(v.map(unpack));
    if ((tag === 'map' || tag === 'object') && Array.isArray(v)) {
        const entries = v.map((pair): [unknown, unknown] => {
            if (!Array.isArray(pair) || pair.length !== 2) throw new TypeError('This is no message of the window.');
            return [unpack(pair[0]), unpack(pair[1])];
        });
        return tag === 'map' ? new Map(entries) : Object.fromEntries(entries as [string, unknown][]);
    }
    throw new TypeError('This is no message of the window.');
}

function unpack(value: unknown): unknown {
    if (typeof value !== 'object' || value === null) return value;
    if (Array.isArray(value)) return value.map(unpack);
    if (Object.hasOwn(value, TAG)) return unpackTagged(value as Tagged);
    // `fromEntries` defines the fields: a `__proto__` of the text stays a field and changes no prototype.
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, unpack(v)]));
}

export const toWire = (value: unknown): string => JSON.stringify(pack(value));

export const fromWire = (text: string): unknown => unpack(JSON.parse(text));
