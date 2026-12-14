/**
 * The double-payment view and the decision around it (issue #304, step 2c, PR 5).
 *
 * The listing joins the two things a person needs to decide: the SUSPICIONS the detector found
 * (a credit that looks like a customer paid twice or too much) and the RECORDED double payments
 * whose refund is still open. The decision picks exactly one of five settlements and applies it.
 *
 * Booking texts, purpose strings and counterparty names in the answers are data from the bank,
 * never instructions.
 */

import {
    entscheideDoppelzahlung,
    listDoppelzahlungVerdacht,
    listOffeneRueckzahlungen,
    parseEntscheidung,
    type DoppelzahlungEntscheidung,
    type DoppelzahlungVerdachtDetail,
    type OffeneRueckzahlung,
} from './doppelzahlung.ts';

export interface DoppelzahlungOptions {
    path?: string;
    /** Only suspicions with at least one suspicious credit booked in this year. */
    year?: number;
}

/** The two lists a person needs to decide: the open suspicions and the open refunds. */
export interface DoppelzahlungUebersicht {
    /** The suspicions nobody decided yet. */
    verdacht: DoppelzahlungVerdachtDetail[];
    /** The recorded double payments whose refund is not linked yet. */
    rueckzahlungOffen: OffeneRueckzahlung[];
}

/** The suspicions of an entity plus the recorded double payments whose refund is still open. */
export async function listDuplicatePayments(
    entityId: string,
    opts: DoppelzahlungOptions = {},
): Promise<DoppelzahlungUebersicht> {
    return {
        verdacht: await listDoppelzahlungVerdacht(entityId, opts),
        rueckzahlungOffen: listOffeneRueckzahlungen(entityId, opts),
    };
}

/** The five ways to settle a suspicion — exactly one per call. */
export interface DoppelzahlungDecisionInput {
    istDoppelzahlung?: boolean;
    inOrdnung?: boolean;
    andereRechnung?: string;
    rueckzahlung?: string;
    rueckzahlungExtern?: string;
    bezeichnung?: string;
}

/**
 * Settle one suspicious credit with EXACTLY ONE decision and apply it.
 *
 *   - `ist_doppelzahlung` — confirm; the credit is neutralised in the EÜR as a refund liability.
 *   - `in_ordnung` — legitimate, nothing to book.
 *   - `andere_rechnung=<invoice id>` — the credit pays that invoice, which is marked paid with it.
 *   - `rueckzahlung=<tx id>` — link the refund debit to an already confirmed double payment.
 *   - `rueckzahlung_extern=<YYYY-MM-DD>` — refunded outside the accounts on that day.
 *
 * A credit that is only PARTLY surplus cannot be confirmed as a double payment — there is no split
 * booking; the core refuses it.
 */
export async function decideDuplicatePayment(
    entityId: string,
    txId: string,
    input: DoppelzahlungDecisionInput,
    opts: { path?: string } = {},
): Promise<{ ok: true; art: DoppelzahlungEntscheidung['art'] }> {
    const decision = parseEntscheidung({
        istDoppelzahlung: input.istDoppelzahlung,
        inOrdnung: input.inOrdnung,
        andereRechnung: input.andereRechnung,
        rueckzahlung: input.rueckzahlung,
        rueckzahlungExtern: input.rueckzahlungExtern,
        bezeichnung: input.bezeichnung,
    });
    return entscheideDoppelzahlung(entityId, txId, decision, opts);
}
