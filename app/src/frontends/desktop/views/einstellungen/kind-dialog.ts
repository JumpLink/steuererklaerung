/**
 * <BhKindDialog> — the form for one child of the private return (Anlage Kind). A dialog, not inline
 * rows: the identity fields plus the year figures are more than a settings row can hold, and they are
 * entered once and then corrected rarely.
 */

import Adw from '@girs/adw-1';
import GObject from '@girs/gobject-2.0';

import type { EstKind } from '../../../../core/actions/est-kinder.ts';
import { runAction } from '../../../../core/commands/catalog/run.ts';
import type { AppEntity } from '../../entities.ts';
import { errorText } from '../../error-text.ts';
import { _, fmt } from '../../i18n.ts';
import Template from './kind-dialog.blp?template';
import type { SettingsHost } from './settings-host.ts';

/** `kindschaftsverhaeltnis` as the schema spells it, in the order of the template. */
const VERHAELTNIS = ['1', '2', '3'] as const;

const text = (row: Adw.EntryRow): string => (row.get_text() ?? '').trim();

/** Someone has to look at the form again; the message says at what. */
class FormFehler extends Error {}

export class BhKindDialog extends Adw.Dialog {
    static {
        GObject.registerClass(
            {
                GTypeName: 'BhKindDialog',
                Template,
                InternalChildren: [
                    'banner',
                    'first_name',
                    'surname',
                    'born',
                    'tax_id',
                    'benefits_office',
                    'relation',
                    'year_group',
                    'benefit',
                ],
            },
            this,
        );
    }

    declare private _banner: Adw.Banner;
    declare private _first_name: Adw.EntryRow;
    declare private _surname: Adw.EntryRow;
    declare private _born: Adw.EntryRow;
    declare private _tax_id: Adw.EntryRow;
    declare private _benefits_office: Adw.EntryRow;
    declare private _relation: Adw.ComboRow;
    declare private _year_group: Adw.PreferencesGroup;
    declare private _benefit: Adw.EntryRow;

    /** `existing` null creates a child. */
    constructor(
        private readonly settings: SettingsHost,
        private readonly entity: AppEntity,
        private readonly year: number,
        private readonly existing: EstKind | null,
    ) {
        super();
        this._year_group.set_title(fmt(_('Details {year}'), { year }));
        this._benefit.set_title(fmt(_('Kindergeld claim {year} (€ per year)'), { year }));
        if (existing) this.fill(existing);
    }

    private fill(kind: EstKind): void {
        this.set_title(_('Edit child'));
        this._first_name.set_text(kind.vorname);
        this._surname.set_text(kind.nachname ?? '');
        this._born.set_text(kind.geburtsdatum);
        this._tax_id.set_text(kind.idnr ?? '');
        this._benefits_office.set_text(kind.familienkasse ?? '');
        this._relation.set_selected(Math.max(0, VERHAELTNIS.indexOf(kind.kindschaftsverhaeltnis)));
        const jahr = kind.jahre?.find((j) => j.jahr === this.year);
        if (jahr) this._benefit.set_text(String(jahr.kindergeld_anspruch));
    }

    private read(): EstKind {
        const vorname = text(this._first_name);
        if (!vorname) throw new FormFehler(_('The first name is missing.'));
        const geburtsdatum = text(this._born);
        if (!/^\d{4}-\d{2}-\d{2}$/.test(geburtsdatum))
            throw new FormFehler(_('The date of birth must be in YYYY-MM-DD format.'));
        // Checked here rather than at save time in the core: an IdNr that is almost right is the
        // kind of thing ELSTER rejects months later, and the person who can fix it is looking at
        // the letter right now.
        const idnr = text(this._tax_id);
        if (idnr && !/^\d{11}$/.test(idnr)) throw new FormFehler(_('The child’s Steuer-IdNr has exactly 11 digits.'));
        const nachname = text(this._surname);
        const familienkasse = text(this._benefits_office);
        return {
            ...this.existing,
            vorname,
            geburtsdatum,
            kindschaftsverhaeltnis: VERHAELTNIS[this._relation.get_selected()] ?? '1',
            ...(nachname ? { nachname } : {}),
            ...(idnr ? { idnr } : {}),
            ...(familienkasse ? { familienkasse } : {}),
            jahre: this.readYears(),
        } as EstKind;
    }

    /**
     * The year block is MERGED, never replaced: a child may carry Schulgeld or Betreuungskosten for this
     * year that this form does not show, and rewriting the entry would drop them.
     */
    private readYears(): NonNullable<EstKind['jahre']> {
        const previous = this.existing?.jahre ?? [];
        const claim = text(this._benefit);
        if (!claim) return previous;
        const kindergeld_anspruch = Number(claim.replace(',', '.'));
        if (!Number.isFinite(kindergeld_anspruch)) throw new FormFehler(_('The Kindergeld claim is not a number.'));
        const others = previous.filter((j) => j.jahr !== this.year);
        const thisYear = previous.find((j) => j.jahr === this.year);
        return [...others, { ...thisYear, jahr: this.year, kindergeld_anspruch } as (typeof previous)[number]];
    }

    private _onSave(): void {
        const { settings, entity } = this;
        try {
            const kind = this.read();
            settings.saveWith(() => runAction('upsert_kind', { entityId: entity.id, kind }, { origin: 'desktop' }), {
                clearCache: true,
                reload: true,
            });
            this.close();
        } catch (err) {
            const message = err instanceof FormFehler ? err.message : null;
            this._banner.set_title(message ?? fmt(_('Could not save: {error}'), { error: errorText(err) }));
            this._banner.set_revealed(true);
        }
    }
}
