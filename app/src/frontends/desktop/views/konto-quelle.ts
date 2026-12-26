/**
 * The ways an account gets into the app, as writes that wait for the last page of the dialog.
 *
 * All go through the same core actions the web and the command line use, so an account added here is the
 * same as one added there.
 */

import { readFileSync } from 'node:fs';
import { basename } from 'node:path';

import type Gtk from '@girs/gtk-4.0';

import {
    connectionAccountPattern,
    type ImportFormat,
    type ImportResult,
    importedAccountKeys,
} from '../../../core/actions/accounts.ts';
import { runAction } from '../../../core/commands/catalog/run.ts';
import type { Manifest } from '../../../core/config/index.ts';
import { errorText } from '../error-text.ts';
import { _, fmt } from '../i18n.ts';

/** What the last page writes. */
export interface PendingAccount {
    /** Shown on the last page, e.g. "Qonto (all accounts of the connection)". */
    label: string;
    /** Known before the write for a live connection; a file learns its keys from the import. */
    pattern?: string;
    commit(): Promise<{ message: string; keys: string[] }>;
}

/** What a page of the dialog asks the dialog for. */
export interface AddAccountHost {
    /** Null without a workspace: then there is nobody to assign an account to. */
    readonly manifest: Manifest | null;
    readonly narrowSource: Gtk.Widget;
    /** Go on to the question whose account it is. */
    next(pending: PendingAccount): void;
    /** Report and close. */
    finish(message: string): void;
    openSettings(): void;
}

/** The formats a file may have, with the words a person knows them by. */
export function formats(): Array<{ id: ImportFormat; label: string; hint: string }> {
    return [
        { id: 'camt', label: 'CAMT.052/053 (XML)', hint: _('The standard statement of almost every bank') },
        {
            id: 'paypal',
            label: _('PayPal activity report (CSV)'),
            hint: _('Enrichment only — not in the profit statement'),
        },
        { id: 'qonto-xls', label: _('Qonto export (XLS)'), hint: _('Enriches existing transactions') },
        { id: 'amazon', label: _('Amazon orders (CSV)'), hint: _('Enriches existing transactions') },
    ];
}

/** Formats that only add to bookings already there: no new account, nothing to assign. */
export const ENRICH_ONLY: ReadonlySet<ImportFormat> = new Set(['qonto-xls', 'amazon']);

export function fileImport(path: string, format: ImportFormat, full: boolean): PendingAccount {
    const file = basename(path);
    return {
        label: file,
        commit: async () => {
            const result = (await runAction(
                'import_account_file',
                { format, filename: file, bytesBase64: readFileSync(path).toString('base64'), full },
                { origin: 'desktop' },
            )) as ImportResult;
            const added = (result.reports ?? []).reduce((n, r) => n + (r.added ?? 0), 0);
            const message = result.reports
                ? fmt(_('{file}: {count} new transactions imported.'), { file, count: added })
                : fmt(_('{file}: {count} transactions enriched.'), { file, count: result.enrich?.updated ?? 0 });
            return { message, keys: importedAccountKeys(result) };
        },
    };
}

export function qontoConnection(input: {
    login: string;
    secretKey: string;
    env: 'staging' | 'production';
}): PendingAccount {
    const pattern = connectionAccountPattern('qonto');
    return {
        label: _('Qonto (every account of the connection)'),
        pattern,
        commit: async () => {
            const { env } = (await runAction('connect_qonto', input, { origin: 'desktop' })) as { env: string };
            return {
                message: fmt(_('Qonto connected ({env}). Sync now to fetch transactions.'), { env }),
                keys: [pattern],
            };
        },
    };
}

export interface FintsAccess {
    name: string;
    url: string;
    blz: string;
    userId: string;
    productId: string;
    pin: string;
}

export function fintsConnection(input: FintsAccess): PendingAccount {
    const { name } = input;
    const pattern = connectionAccountPattern('fints', name);
    return {
        label: `FinTS · ${name}`,
        pattern,
        commit: async () => {
            await runAction('connect_fints', { ...input }, { origin: 'desktop' });
            return {
                message: fmt(_('Bank “{name}” connected. Sync now to fetch transactions.'), { name }),
                keys: [pattern],
            };
        },
    };
}

/** Give the accounts to the entity. They are in the app already, so a failure only adds a note to `message`. */
export async function assignAccounts(message: string, keys: readonly string[], entityId: string): Promise<string> {
    try {
        const shared = new Set<string>();
        for (const key of keys) {
            const { sharedWith } = (await runAction('assign_account', { key, entityId }, { origin: 'desktop' })) as {
                sharedWith: { name: string }[];
            };
            for (const { name } of sharedWith) shared.add(name);
        }
        if (shared.size === 0) return message;
        return `${message} ${fmt(_('It also still counts for {entities} through a pattern.'), {
            entities: [...shared].join(', '),
        })}`;
    } catch (err) {
        return `${message} ${fmt(_('Not assigned: {error}'), { error: errorText(err) })}`;
    }
}
