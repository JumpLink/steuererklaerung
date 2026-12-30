import type { DmsProvider } from '@steuererklaerung/dms';

import { _ } from '../lib/i18n.ts';

/**
 * Translate a document ref (`paperless:<id>`, or a built-in id) into the id the resolved
 * provider knows. Fails loud on a ref from the other back-end instead of asking for a document that
 * would be somebody else's.
 */
export function providerDocumentId(provider: DmsProvider, documentRef: string): string {
    const ref = documentRef.trim();
    if (!ref) throw new Error(_('No document given.'));
    const prefixed = /^(builtin|paperless):(.+)$/.exec(ref);
    if (!prefixed) return ref;
    const [, dms, id] = prefixed;
    if (dms !== provider.kind) {
        throw new Error(_('This document belongs to a different document store — nothing was read.'));
    }
    return id;
}

/** The ref the ledger keeps for a document of this provider: what `documentUse` looks for. */
export function storedDocumentRef(provider: DmsProvider, id: string): string {
    return provider.kind === 'paperless' ? `paperless:${id}` : id;
}
