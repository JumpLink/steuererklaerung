/** <BhBelegAngabenGroup> — what is known about a receipt, to read only, and its file. */

import Adw from '@girs/adw-1';
import GObject from '@girs/gobject-2.0';

import { deDate, eur } from '../../../core/lib/format.ts';
import { herkunftSatz } from '../../../core/mail-eingang/herkunft.ts';
import type { DmsDocument } from '../../../core/presenters/belege.ts';
import { dmsProviderFor } from '../data/dms.ts';
import type { AppEntity } from '../entities.ts';
import { errorText } from '../error-text.ts';
import { _ } from '../i18n.ts';
import './amount-row.ts';
import type { BhAmountRow } from './amount-row.ts';
import Template from './beleg-angaben-group.blp?template';
import { openCopy } from './datei-oeffnen.ts';
import { errorDialog } from './dialogs.ts';
import './dokumentregel-row.ts';
import type { BhDokumentregelRow } from './dokumentregel-row.ts';
import './rechnungsart-row.ts';
import type { BhRechnungsartRow } from './rechnungsart-row.ts';
import './wert-row.ts';
import type { BhWertRow } from './wert-row.ts';

const DMS_LABEL: Record<string, string> = { builtin: _('built-in DMS'), paperless: 'Paperless' };

const EXTENSION: Record<string, string> = {
    'application/pdf': 'pdf',
    'image/png': 'png',
    'image/jpeg': 'jpg',
    'image/webp': 'webp',
};

export class BhBelegAngabenGroup extends Adw.PreferencesGroup {
    static {
        GObject.registerClass(
            {
                GTypeName: 'BhBelegAngabenGroup',
                Template,
                InternalChildren: ['heading', 'date', 'number', 'net', 'vat', 'kind', 'rule', 'origin'],
            },
            this,
        );
    }

    declare private _heading: BhAmountRow;
    declare private _date: BhWertRow;
    declare private _number: BhWertRow;
    declare private _net: BhWertRow;
    declare private _vat: BhWertRow;
    declare private _kind: BhRechnungsartRow;
    declare private _rule: BhDokumentregelRow;
    declare private _origin: Adw.ActionRow;

    private entity: AppEntity | null = null;
    private doc: DmsDocument | null = null;

    fill(entity: AppEntity, doc: DmsDocument, dms: 'builtin' | 'paperless'): void {
        this.entity = entity;
        this.doc = doc;
        this.set_description(DMS_LABEL[dms] ?? dms);
        const { gross, net, vat, created } = doc;
        const sender = doc.correspondent?.trim() ?? '';
        const total = gross ?? net;
        this._heading.fill(
            { title: doc.title?.trim() || sender || _('(untitled)'), subtitle: sender },
            total != null ? eur(total) : '',
            'heading',
        );
        this._date.value = created ? deDate(created) : null;
        this._number.value = doc.invoiceNumber;
        const split = net != null && vat != null;
        this._net.value = split ? eur(net) : null;
        this._vat.value = split ? eur(vat) : null;
        this._kind.fill(doc);
        if (dms === 'paperless') void this._rule.askPaperless(entity.id, doc);
        else this._rule.fill(doc);
        const mail = doc.origin?.kind === 'mail' ? doc.origin : null;
        this._origin.set_subtitle(mail ? herkunftSatz(mail) : '');
        this._origin.set_visible(mail !== null);
    }

    private async _onOpen(): Promise<void> {
        const { entity, doc } = this;
        if (!entity || !doc) return;
        try {
            const file = await dmsProviderFor(entity).getFile(doc.id);
            if (!file) throw new Error(_('The receipt file is not available.'));
            const name = `beleg-${doc.id.replace(/[^A-Za-z0-9_-]/g, '_')}.${EXTENSION[file.mimeType] ?? 'bin'}`;
            openCopy(this, 'belege', name, file.bytes);
        } catch (err) {
            await errorDialog(this, _('Could not open the original'), errorText(err));
        }
    }
}
