/** The words for the receipts fetched from ELSTER. What has none here is shown with the name ELSTER uses. */

import { _, fmt } from '../lib/i18n.ts';
import type { PrefilledField } from './prefilled-receipt.ts';

export function receiptKindLabel(kind: string): string {
    const labels: Record<string, string> = {
        VaSt_LStB: _('Wage statement'),
        VaSt_LErsL: _('Benefits that replace wages'),
        VaSt_KRV: _('Health and nursing care insurance'),
        VaSt_RBM: _('Pension'),
        VaSt_RIE: _('Riester pension contributions'),
        VaSt_RUE: _('Basic pension contributions'),
        VaSt_VWL: _('Capital-forming benefits'),
        VaSt_FSA: _('Exemption order at a bank'),
        VaSt_ZUS: _('Subsidies to insurance contributions'),
        VaSt_GDB: _('Degree of disability'),
    };
    return labels[kind] ?? kind;
}

export function receiptFieldLabel(name: string): string {
    const labels: Record<string, string> = {
        // The period and the tax class
        Anfang: _('From'),
        Beginn: _('From'),
        VonDat: _('From'),
        Ende: _('Until'),
        BisDat: _('Until'),
        GueltigAb: _('Valid from'),
        Klasse: _('Tax class'),
        Faktor: _('Factor'),
        Steuerfreibetrag: _('Tax-free allowance'),
        Hinzurechnungsbetrag: _('Added amount'),
        Unbefristet: _('Without an end'),
        // The wage statement
        AnzahlU: _('Number of periods without wages (U)'),
        Grossbuchstaben: _('Capital letters'),
        BruttoArbLohn: _('Gross wages'),
        LSteuer: _('Wage tax'),
        Soli: _('Solidarity surcharge'),
        ArbnKiSteuer: _('Church tax'),
        EhegKiSteuer: _('Church tax of the spouse'),
        ErmStBetrMKalJahr: _('Wages for several years'),
        ErmStVBezMKalJahr: _('Pension payments for several years'),
        VBez: _('Pension payments from an employer'),
        KurzArbGeld: _('Short-time work and similar benefits'),
        LeistungenProgVorbeh: _('Benefits that raise the tax rate'),
        StFreiArbLohnDBA: _('Tax-free wages under a tax treaty'),
        StFreiArbLohnATE: _('Tax-free wages for work abroad'),
        ArbgAnteilRenVers: _('Pension insurance, employer'),
        ArbnAnteilRenVers: _('Pension insurance, employee'),
        ArbgAnteilBerufsVers: _('Pension scheme of a profession, employer'),
        ArbnAnteilBerufsVers: _('Pension scheme of a profession, employee'),
        StFreiGeKrankVers: _('Tax-free subsidy to statutory health insurance'),
        StFreiPrKrankVers: _('Tax-free subsidy to private health insurance'),
        StFreiGePflegVers: _('Tax-free subsidy to nursing care insurance'),
        ArbnAnteilKrankVers: _('Health insurance, employee'),
        ArbnAnteilPflegVers: _('Nursing care insurance, employee'),
        ArbnAnteilArblVers: _('Unemployment insurance, employee'),
        BeitrPrKrankVers: _('Contributions to private health insurance'),
        ArbnAnteilWBUmlage: _('Winter employment levy, employee'),
        ArbgAnteilZusatzVers: _('Supplementary pension, employer'),
        ArbnAnteilZusatzVers: _('Supplementary pension, employee'),
        AnzahlArbTag: _('Working days'),
        StFreiArbgLeistg: _('Tax-free travel to work from the employer'),
        PauschArbgLeistg: _('Travel to work taxed at a flat rate'),
        StFreiFahrtKAusw: _('Tax-free travel from the employer'),
        StFreiVerpfleg: _('Tax-free meals on business trips'),
        StFreiDopHaushalt: _('Tax-free second household'),
        // The other receipts
        Betrag: _('Amount'),
        BetragFSA: _('Amount'),
        Wert: _('Amount'),
        VertragsNr: _('Contract'),
        ZertifiNr: _('Certification'),
        Anpassungsbetrag: _('Pension adjustment'),
        EndeSperrfrist: _('End of the holding period'),
        Grad: _('Degree of disability'),
    };
    return labels[name] ?? name;
}

/** The kinds of amounts an insurer reports (`BetragArt` of `VaSt_KRV`). */
export function insuranceAmountLabel(code: string): string {
    const labels: Record<string, string> = {
        '01': _('Health insurance, basic cover without sick pay'),
        '02': _('Health insurance, basic cover with sick pay'),
        '05': _('Nursing care insurance'),
        '06': _('Refunded: health insurance without sick pay'),
        '07': _('Refunded: health insurance with sick pay'),
        '10': _('Refunded: nursing care insurance'),
        '11': _('Health insurance in total, with additional cover'),
        '12': _('Refunded: health insurance in total'),
        '13': _('Nursing care insurance in total, with additional cover'),
        '14': _('Refunded: nursing care insurance in total'),
        '15': _('Subsidy to health insurance'),
        '16': _('Subsidy to nursing care insurance'),
        '17': _('Subsidy to health insurance claimed back'),
        '18': _('Subsidy to nursing care insurance claimed back'),
    };
    return labels[code] ?? fmt(_('Amount ({code})'), { code });
}

/** A field of the income tax data, as the settings call it. */
export function prefilledFieldLabel(field: PrefilledField): string {
    return {
        bruttoarbeitslohn: receiptFieldLabel('BruttoArbLohn'),
        steuerklasse: receiptFieldLabel('Klasse'),
        lohnsteuer: receiptFieldLabel('LSteuer'),
        soli: receiptFieldLabel('Soli'),
        kirchensteuer: receiptFieldLabel('ArbnKiSteuer'),
        rv_arbeitnehmer: receiptFieldLabel('ArbnAnteilRenVers'),
        rv_arbeitgeber_steuerfrei: receiptFieldLabel('ArbgAnteilRenVers'),
        kv_basis: receiptFieldLabel('ArbnAnteilKrankVers'),
        pv_basis: receiptFieldLabel('ArbnAnteilPflegVers'),
        av_arbeitnehmer: receiptFieldLabel('ArbnAnteilArblVers'),
        erhalten: _('Benefits received'),
        zurueckgezahlt: _('Benefits paid back'),
    }[field];
}
