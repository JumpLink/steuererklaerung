/** The check sheet of a form as a PDF: every figure in the order of the form, to read before the release. */

import type Gtk from '@girs/gtk-4.0';

import type { FilingFormType } from '../../../core/actions/elster/snapshots.ts';
import type { AppEntity } from '../entities.ts';
import { errorText } from '../error-text.ts';
import { _, fmt } from '../i18n.ts';
import { reads } from '../read/index.ts';
import type { PruefblattForm } from '../read/models.ts';
import { errorDialog } from './dialogs.ts';
import { saveFileViaDialog } from './datei-oeffnen.ts';

const FORMS: readonly string[] = ['est', 'euer', 'uste', 'gewst', 'feststellung'] satisfies PruefblattForm[];

/** Every form but the USt-VA. */
export const hasPruefblatt = (form: FilingFormType): form is PruefblattForm => FORMS.includes(form);

export async function savePruefblatt(
    parent: Gtk.Widget,
    { form, title }: { form: FilingFormType; title: string },
    entity: AppEntity,
    year: number,
    failed: string,
): Promise<void> {
    if (!hasPruefblatt(form)) return;
    try {
        const { filename, bytes } = await reads.pruefblatt(entity, year, form);
        saveFileViaDialog(parent, filename, bytes, fmt(_('{form} check sheet'), { form: title }));
    } catch (err) {
        await errorDialog(parent, failed, errorText(err));
    }
}
