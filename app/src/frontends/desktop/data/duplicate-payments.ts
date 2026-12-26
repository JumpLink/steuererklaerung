/** The person's decision on a suspicious credit, through the command layer. */

import type { DoppelzahlungEntscheidung } from '../../../core/actions/invoices/doppelzahlung.ts';
import { runAction } from '../../../core/commands/catalog/run.ts';

function fieldsOf(decision: DoppelzahlungEntscheidung): Record<string, unknown> {
    switch (decision.art) {
        case 'ist_doppelzahlung':
            return { istDoppelzahlung: true, bezeichnung: decision.bezeichnung };
        case 'in_ordnung':
            return { inOrdnung: true };
        case 'andere_rechnung':
            return { andereRechnung: decision.rechnungId };
        case 'rueckzahlung':
            return { rueckzahlung: decision.refundTxId };
        case 'rueckzahlung_extern':
            return { rueckzahlungExtern: decision.datum };
    }
}

export async function decideDuplicatePayment(
    entityId: string,
    txId: string,
    decision: DoppelzahlungEntscheidung,
): Promise<void> {
    await runAction('decide_duplicate_payment', { entityId, txId, ...fieldsOf(decision) }, { origin: 'desktop' });
}
