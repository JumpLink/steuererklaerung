/**
 * <BhGemeldeteDatenDialog> — what others reported to the tax administration about a person for one year.
 * Fetching asks ELSTER with the certificate; nothing is submitted. A value is only entered when the person
 * takes it over.
 */

import Adw from '@girs/adw-1';
import GObject from '@girs/gobject-2.0';
import type Gtk from '@girs/gtk-4.0';

import type { PrefilledData } from '../../../core/actions/prefilled-data.ts';
import { runAction } from '../../../core/commands/catalog/run.ts';
import { mayRun } from '../../../core/config/abilities.ts';
import { prefilledFieldLabel } from '../../../core/elster/prefilled-label.ts';
import {
    valuesFromProposals,
    type PrefilledProposal,
    type ReceiptView,
} from '../../../core/elster/prefilled-receipt.ts';
import { deDate } from '../../../core/lib/format.ts';
import { fmtDe } from '../../../core/lib/money.ts';
import type { PrefilledDataView } from '../../../core/presenters/prefilled-data.ts';
import { keyringAvailable, lookupElsterPin, storeElsterPin } from '../data/elster-secret.ts';
import type { EstJahr } from '../data/settings.ts';
import { errorText } from '../error-text.ts';
import { _, fmt } from '../i18n.ts';
import { reads } from '../read/index.ts';
import { phoneSizeDialog } from '../widgets/responsive.ts';
import { promptFetch, type SendDefaults } from './absenden-dialog.ts';
import { ensurePrivacyAck } from './datenschutz-dialog.ts';
import { errorDialog } from './dialogs.ts';
import Template from './gemeldete-daten-dialog.blp?template';
import { GroupRows } from './util.ts';

const TAX_CLASSES = ['', 'I', 'II', 'III', 'IV', 'V', 'VI'];

function shown({ field }: PrefilledProposal, value: number): string {
    return field === 'steuerklasse' ? TAX_CLASSES[value] : `${fmtDe(value)} €`;
}

/** On where nothing is entered yet. What the person entered is only replaced when they say so. */
function proposalRow(proposal: PrefilledProposal): Adw.SwitchRow {
    const { field, current, proposed } = proposal;
    const reported = shown(proposal, proposed);
    return new Adw.SwitchRow({
        title: prefilledFieldLabel(field),
        subtitle: current
            ? fmt(_('{value}, entered: {current}'), { value: reported, current: shown(proposal, current) })
            : reported,
        use_markup: false,
        active: !current,
    });
}

function receiptRow({ title, issuer, lines }: ReceiptView): Adw.ExpanderRow {
    const row = new Adw.ExpanderRow({ title, subtitle: issuer ?? '', use_markup: false });
    for (const { label, value } of lines) {
        row.add_row(new Adw.ActionRow({ title: label, subtitle: value, use_markup: false, css_classes: ['property'] }));
    }
    return row;
}

export class BhGemeldeteDatenDialog extends Adw.Dialog {
    static {
        GObject.registerClass(
            {
                GTypeName: 'BhGemeldeteDatenDialog',
                Template,
                InternalChildren: ['way', 'state', 'fetch', 'proposals', 'taking', 'take_row', 'notes', 'receipts'],
            },
            this,
        );
    }

    declare private _way: Adw.PreferencesGroup;
    declare private _state: Adw.ActionRow;
    declare private _fetch: Adw.ButtonRow;
    declare private _proposals: Adw.PreferencesGroup;
    declare private _taking: Adw.PreferencesGroup;
    declare private _take_row: Adw.ButtonRow;
    declare private _notes: Adw.PreferencesGroup;
    declare private _receipts: Adw.PreferencesGroup;

    private readonly lists: Record<'proposals' | 'notes' | 'receipts', GroupRows>;
    private choices: { proposal: PrefilledProposal; chosen: Adw.SwitchRow }[] = [];

    /** Use {@link open}. */
    constructor(
        private view: PrefilledDataView,
        private readonly take: (patch: Partial<EstJahr>) => void,
    ) {
        super();
        this.lists = {
            proposals: new GroupRows(this._proposals),
            notes: new GroupRows(this._notes),
            receipts: new GroupRows(this._receipts),
        };
        this.set_title(fmt(_('Reported data {year}'), { year: view.data.year }));
        this.fill();
    }

    /** `take` stores what the person took over. */
    static async open(
        parent: Gtk.Widget,
        entityId: string,
        year: number,
        take: (patch: Partial<EstJahr>) => void,
    ): Promise<void> {
        try {
            const dialog = new BhGemeldeteDatenDialog(await reads.prefilledData(entityId, year), take);
            phoneSizeDialog(dialog, 720, parent);
            dialog.present(parent);
        } catch (err) {
            await errorDialog(parent, _('Could not load'), errorText(err));
        }
    }

    private fill(): void {
        const { data, ericAvailable } = this.view;
        const { fetchedAt, year } = data;
        this._state.set_subtitle(
            fetchedAt
                ? fmt(_('Fetched on {date}'), { date: deDate(fetchedAt.slice(0, 10)) })
                : fmt(
                      _(
                          'Employers, health insurers and agencies report wages, benefits and contributions for {year}. ELSTER hands them out with a certificate that is registered with your tax ID. Nothing is submitted.',
                      ),
                      { year },
                  ),
        );
        const problem = !mayRun('fetch_prefilled_data')
            ? _('Only in the app itself, not in a browser')
            : ericAvailable
              ? null
              : _('ERiC not available');
        this._fetch.set_sensitive(problem === null);
        this._way.set_description(problem);

        this.choices = data.proposals.map((proposal) => ({ proposal, chosen: proposalRow(proposal) }));
        for (const { chosen } of this.choices) chosen.connect('notify::active', () => this.offerTaking());
        this.showList(
            'proposals',
            this.choices.map((c) => c.chosen),
        );
        this._taking.set_visible(this.choices.length > 0);
        this.offerTaking();
        this.showList(
            'notes',
            data.notes.map((text) => new Adw.ActionRow({ title: text, use_markup: false })),
        );
        this.showList('receipts', data.receipts.map(receiptRow));
    }

    private showList(which: 'proposals' | 'notes' | 'receipts', rows: Gtk.Widget[]): void {
        this.lists[which].fill(rows);
        this[`_${which}`].set_visible(rows.length > 0);
    }

    private get chosen(): PrefilledProposal[] {
        return this.choices.filter((c) => c.chosen.get_active()).map((c) => c.proposal);
    }

    private offerTaking(): void {
        this._take_row.set_sensitive(this.chosen.length > 0);
    }

    private async _onFetch(): Promise<void> {
        const { entityId, year } = this.view.data;
        if (!(await ensurePrivacyAck(this))) return; // licence § 5: before the first contact
        const answer = await promptFetch(this, year, this.defaults());
        if (!answer) return;
        const { keystorePath, pin, savePin } = answer;
        await this.run(_('Could not fetch the data'), async () => {
            const input = { entityId, year, keystorePath, pin };
            const data = (await runAction('fetch_prefilled_data', input, { origin: 'desktop' })) as PrefilledData;
            // Only a PIN that worked is kept.
            if (savePin) storeElsterPin(entityId, pin);
            this.view = { ...this.view, data };
            this.fill();
            if (data.receipts.length === 0) {
                await errorDialog(
                    this,
                    _('Nothing there'),
                    fmt(
                        _(
                            'ELSTER has no receipts for {year}. Employers and insurers have until the end of February of the next year to report.',
                        ),
                        { year },
                    ),
                );
            }
        });
    }

    /** From a copy the main device asks ELSTER, so there is only the PIN to enter. */
    private defaults(): SendDefaults {
        const { data, device, keystorePath } = this.view;
        if (device) return { canSavePin: false, mainDevice: device.name };
        const canSavePin = keyringAvailable();
        const pin = canSavePin ? (lookupElsterPin(data.entityId) ?? undefined) : undefined;
        return { keystorePath, pin, canSavePin };
    }

    private async _onTake(): Promise<void> {
        await this.run(_('Could not save'), async () => {
            this.take(valuesFromProposals(this.chosen, this.view.entered ?? undefined));
            this.close();
        });
    }

    private async run(failed: string, action: () => Promise<void>): Promise<void> {
        this.set_sensitive(false);
        try {
            await action();
        } catch (err) {
            await errorDialog(this, failed, errorText(err));
        } finally {
            this.set_sensitive(true);
        }
    }
}
