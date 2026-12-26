import { _ } from '../lib/i18n.ts';

/** Where Paperless users find the same function. A function, not a constant: see the locale rule in lib/i18n.ts. */
export function paperlessMailHint(): string {
    return _(
        'With Paperless-ngx, Paperless fetches the receipts from the mailbox itself: in Paperless under „Mail“ add an account and a rule (action „Dokument verarbeiten“). There is nothing to set up here.',
    );
}
