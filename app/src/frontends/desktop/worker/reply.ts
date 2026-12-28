/**
 * What a worker answers with: the value, or the error in a form that crosses the thread boundary.
 *
 * Comlink would carry an `Error` across as name + message + stack and drop everything else, so
 * `ConfigError.detail`, `PaperlessSetupError.fields` and the class itself (which `remedyFor` in
 * views/util.ts tests with `instanceof`) would be lost.
 *
 * Pure TS — no gi://, so the tests and the Node build use it unchanged.
 */

import {
    ApiError,
    ConfigError,
    DmsUnsupportedError,
    ManifestMissingError,
    PaperlessSetupError,
    type ErrorDetail,
} from '../../../core/lib/errors.ts';

export interface SerializedError {
    name: string;
    message: string;
    detail?: ErrorDetail;
    fields?: string[];
    capability?: string;
    dmsType?: string;
    configPath?: string;
    service?: string;
    statusCode?: number;
    body?: string;
}

export type Reply<T> = { ok: true; value: T } | { ok: false; error: SerializedError };

/** Turn a thrown value into something that survives a structured clone. */
export function serializeError(err: unknown): SerializedError {
    if (!(err instanceof Error)) return { name: 'Error', message: String(err) };
    const e = err as Error & Partial<Omit<SerializedError, 'name' | 'message'>>;
    const out: SerializedError = { name: e.name, message: e.message };
    if (e.detail !== undefined) out.detail = e.detail;
    if (e.fields !== undefined) out.fields = [...e.fields];
    if (e.capability !== undefined) out.capability = e.capability;
    if (e.dmsType !== undefined) out.dmsType = e.dmsType;
    if (e.configPath !== undefined) out.configPath = e.configPath;
    if (e.service !== undefined) out.service = e.service;
    if (e.statusCode !== undefined) out.statusCode = e.statusCode;
    if (e.body !== undefined) out.body = e.body;
    return out;
}

/** Rebuild the error class the main thread's `instanceof` checks expect. Unknown names become a plain Error. */
export function rehydrateError(s: SerializedError): Error {
    switch (s.name) {
        case 'ManifestMissingError':
            return new ManifestMissingError(s.message, s.configPath, s.detail);
        case 'PaperlessSetupError': {
            const e = new PaperlessSetupError(s.message, s.fields ?? []);
            return withDetail(e, s);
        }
        case 'DmsUnsupportedError': {
            const e = new DmsUnsupportedError(s.capability ?? '', s.dmsType ?? '', s.message);
            return withDetail(e, s);
        }
        case 'ConfigError':
            return new ConfigError(s.message, s.configPath, s.detail);
        case 'ApiError':
            return new ApiError(s.service ?? '', s.statusCode ?? 0, s.body ?? '', s.message);
        default: {
            const e = new Error(s.message);
            if (s.name) e.name = s.name;
            if (s.detail) (e as Error & { detail?: ErrorDetail }).detail = s.detail;
            return e;
        }
    }
}

function withDetail<E extends ConfigError>(e: E, s: SerializedError): E {
    if (s.detail) (e as { detail?: ErrorDetail }).detail = s.detail;
    if (s.configPath) (e as { configPath?: string }).configPath = s.configPath;
    return e;
}

/** Run the work and fold its outcome into a {@link Reply} — a thrown error must not go through Comlink raw. */
export async function guard<T>(run: () => Promise<T>): Promise<Reply<T>> {
    try {
        return { ok: true, value: await run() };
    } catch (err) {
        return { ok: false, error: serializeError(err) };
    }
}

/** {@link guard} for a read that does not wait. */
export function guardNow<T>(run: () => T): Reply<T> {
    try {
        return { ok: true, value: run() };
    } catch (err) {
        return { ok: false, error: serializeError(err) };
    }
}
