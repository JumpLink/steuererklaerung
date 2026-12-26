/** <BhBetriebGroup> — Einstellungen: the address and identifiers of the business for the Anlage EÜR and the returns. */

import Adw from '@girs/adw-1';
import GObject from '@girs/gobject-2.0';
import Gtk from '@girs/gtk-4.0';

import { validateSteuernummer } from '../../../../core/actions/validate-steuernummer.ts';
import {
    mutateElster,
    saveBetrieb,
    saveTaxNumber,
    type ElsterBetrieb,
    type ElsterConfig,
} from '../../data/settings.ts';
import type { AppEntity } from '../../entities.ts';
import { _, fmt } from '../../i18n.ts';
import Template from './betrieb-group.blp?template';
import type { SettingsHost } from './settings-host.ts';

type Codes = ReadonlyArray<readonly [code: string, label: string]>;

/** ELSTER Rechtsform codes (E6000602) — the ones a user of this program plausibly is. */
const RECHTSFORMEN: Codes = [
    // Short forms on purpose: the row renders `label (code)` in a ComboRow whose value column
    // ellipsises, and „Gesellschaft bürgerlichen Rechts (270)" came out as „Gesellschaft
    // bürgerlich…" — the code, the part that decides the filing, was the half that got cut.
    ['110', _('Sole proprietorship')],
    ['270', 'GbR'],
    ['271', 'OHG'],
    ['280', 'KG'],
    ['290', 'GmbH & Co. KG'],
    ['141', 'PartG'],
];
const DEFAULT_RECHTSFORM = '270';

/** ELSTER Einkunftsart codes (E6000603). */
const EINKUNFTSARTEN: Codes = [
    ['1', _('Agriculture and forestry')],
    ['2', _('Trade or business')],
    ['3', _('Self-employment')],
];
const DEFAULT_EINKUNFTSART = '2';

/**
 * Offer `codes` in a row and select the stored one; returns the code behind each choice.
 *
 * A stored code the list does not have is appended rather than dropped: the list is what a user of this
 * program plausibly needs, not the whole ELSTER catalogue, and silently resetting an unknown code to the
 * default would file a different Rechtsform than last year.
 */
function offerCodes(row: Adw.ComboRow, codes: Codes, current: string): string[] {
    const known = codes.some(([code]) => code === current);
    const all = known ? codes : [...codes, [current, fmt(_('Code {code}'), { code: current })] as const];
    row.set_model(Gtk.StringList.new(all.map(([code, label]) => `${label} (${code})`)));
    row.set_selected(all.findIndex(([code]) => code === current));
    return all.map(([code]) => code);
}

const text = (row: Adw.EntryRow): string => (row.get_text() ?? '').trim();

export class BhBetriebGroup extends Adw.PreferencesGroup {
    static {
        GObject.registerClass(
            {
                GTypeName: 'BhBetriebGroup',
                Template,
                InternalChildren: [
                    'business_name',
                    'street',
                    'house_number',
                    'postcode',
                    'city',
                    'activity',
                    'business_id',
                    'vat_id',
                    'legal_form',
                    'income_type',
                    'tax_number',
                    'opened',
                ],
            },
            this,
        );
    }

    declare private _business_name: Adw.EntryRow;
    declare private _street: Adw.EntryRow;
    declare private _house_number: Adw.EntryRow;
    declare private _postcode: Adw.EntryRow;
    declare private _city: Adw.EntryRow;
    declare private _activity: Adw.EntryRow;
    declare private _business_id: Adw.EntryRow;
    declare private _vat_id: Adw.EntryRow;
    declare private _legal_form: Adw.ComboRow;
    declare private _income_type: Adw.ComboRow;
    declare private _tax_number: Adw.EntryRow;
    declare private _opened: Adw.EntryRow;

    /** The ELSTER codes behind the choices, in their order. */
    private readonly legalForms: string[];
    private readonly incomeTypes: string[];
    private filled = false;

    constructor(
        private readonly settings: SettingsHost,
        private readonly entity: AppEntity,
        elster: ElsterConfig,
    ) {
        super();
        const { betrieb } = elster;
        this._business_name.set_text(betrieb?.name ?? '');
        this._street.set_text(betrieb?.strasse ?? '');
        this._house_number.set_text(betrieb?.hausnummer ?? '');
        this._postcode.set_text(betrieb?.plz ?? '');
        this._city.set_text(betrieb?.ort ?? '');
        this._activity.set_text(betrieb?.art ?? '');
        this._business_id.set_text(betrieb?.widnr ?? '');
        this._vat_id.set_text(betrieb?.ust_idnr ?? '');
        this.legalForms = offerCodes(this._legal_form, RECHTSFORMEN, betrieb?.rechtsform ?? DEFAULT_RECHTSFORM);
        this.incomeTypes = offerCodes(this._income_type, EINKUNFTSARTEN, betrieb?.einkunftsart ?? DEFAULT_EINKUNFTSART);
        this._tax_number.set_text(elster.tax_number ?? '');
        this._opened.set_text(elster.business_start_date ?? '');
        this.filled = true;
    }

    /** The whole address block is written on every change. */
    private _onChanged(): void {
        const { settings } = this;
        if (!this.filled || settings.isFilling()) return;
        const plz = text(this._postcode);
        if (!/^\d{5}$/.test(plz)) {
            settings.banner(_('The postcode must have 5 digits.'));
            return;
        }
        const widnr = text(this._business_id);
        if (widnr && !/^DE\d{9}$/.test(widnr)) {
            settings.banner(
                _('The W-IdNr must be DE + 9 digits (11 characters) — ELSTER does not take the “-00001” suffix.'),
            );
            return;
        }
        const ustIdnr = text(this._vat_id);
        if (ustIdnr && !/^DE\d{9}$/.test(ustIdnr)) {
            settings.banner(_('The USt-IdNr must be DE + 9 digits.'));
            return;
        }
        const hausnummer = text(this._house_number);
        const betrieb: ElsterBetrieb = {
            name: text(this._business_name),
            strasse: text(this._street),
            plz,
            ort: text(this._city),
            art: text(this._activity),
            ...(hausnummer ? { hausnummer } : {}),
            ...(widnr ? { widnr } : {}),
            ...(ustIdnr ? { ust_idnr: ustIdnr } : {}),
            rechtsform: this.legalForms[this._legal_form.get_selected()] ?? DEFAULT_RECHTSFORM,
            einkunftsart: this.incomeTypes[this._income_type.get_selected()] ?? DEFAULT_EINKUNFTSART,
        };
        settings.saveWith(() => saveBetrieb(this.entity, betrieb), { clearCache: true });
    }

    /**
     * The Steuernummer gates every filing, so it is checked against ERiC where ERiC is installed. The
     * banner says WHO answered: ERiC's verdict is conclusive, a format check is a shape check, and calling
     * the latter "valid" would be a promise it cannot keep.
     */
    private async _onTaxNumber(): Promise<void> {
        const { settings } = this;
        if (settings.isFilling()) return;
        const value = text(this._tax_number);
        const check = await validateSteuernummer(value);
        if (!check.ok) {
            // NOT saved on a failed check: an unusable Steuernummer in the manifest is worse than the old
            // one, because everything downstream keeps believing it.
            settings.banner(fmt(_('Tax number not applied — {reason}'), { reason: check.message }));
            return;
        }
        settings.saveWith(() => saveTaxNumber(this.entity, value), { clearCache: true });
        if (check.checked === 'format') settings.banner(check.message);
    }

    /** The start date decides which years the program may file at all; empty means "not known". */
    private _onOpened(): void {
        const { settings } = this;
        if (settings.isFilling()) return;
        const date = text(this._opened);
        if (date && !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
            settings.banner(_('The opening date must be YYYY-MM-DD, e.g. 2019-04-01.'));
            return;
        }
        settings.saveWith(() => mutateElster(this.entity, { business_start_date: date || null }), { clearCache: true });
    }
}
