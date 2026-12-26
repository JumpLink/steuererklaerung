/** The check sheet of a form as a PDF: every figure in the order of the form, to read before the release. */

import type Gtk from '@girs/gtk-4.0';

import type { FilingFormType } from '../../../core/actions/elster/snapshots.ts';
import {
    loadEstPdf,
    loadEuerPdf,
    loadFeststellungPdf,
    loadGewstPdf,
    loadUstePdf,
} from '../../../core/presenters/steuer.ts';
import { appSession } from '../data/session.ts';
import type { AppEntity } from '../entities.ts';
import { errorText } from '../error-text.ts';
import { _, fmt } from '../i18n.ts';
import { errorDialog } from './dialogs.ts';
import { saveFileViaDialog } from './util.ts';

/** The USt-VA has none. */
const LOADERS: Partial<Record<FilingFormType, typeof loadEstPdf>> = {
    est: loadEstPdf,
    euer: loadEuerPdf,
    uste: loadUstePdf,
    gewst: loadGewstPdf,
    feststellung: loadFeststellungPdf,
};

export const hasPruefblatt = (form: FilingFormType): boolean => LOADERS[form] !== undefined;

export async function savePruefblatt(
    parent: Gtk.Widget,
    { form, title }: { form: FilingFormType; title: string },
    entity: AppEntity,
    year: number,
    failed: string,
): Promise<void> {
    const load = LOADERS[form];
    if (!load) return;
    try {
        const { filename, bytes } = await load(appSession(), entity, year);
        saveFileViaDialog(parent, filename, bytes, fmt(_('{form} check sheet'), { form: title }));
    } catch (err) {
        await errorDialog(parent, failed, errorText(err));
    }
}
