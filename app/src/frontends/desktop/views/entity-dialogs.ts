/**
 * Renaming and removing an entity from the GUI.
 *
 * Adding one arrived with the setup assistant; these are the other two thirds of the registry, and
 * until now the only way to either was to hand-edit `steuererklaerung.json` — a gitignored file
 * holding real Steuernummern, which is the last file anyone should be opening in a text editor to
 * fix a typo in a display name.
 *
 * Removal is confirmed and rename is not, and that asymmetry is deliberate rather than habit: a
 * name is one field and typing the old one back costs nothing, while removal takes an entity out of
 * the registry with no undo in this app. The confirmation therefore also says what removal does
 * NOT do — the data stays — because "Entfernen" next to a firm name reads like "delete my books".
 */

import Adw from '@girs/adw-1';
import type Gtk from '@girs/gtk-4.0';

import { runAction } from '../../../core/commands/catalog/run.ts';
import { BhEntityUmbenennenDialog } from './entity-umbenennen-dialog.ts';
import { _, fmt } from '../i18n.ts';
import { errorText } from '../error-text.ts';
import { reads } from '../read/index.ts';

/** Report the outcome to the caller (which toasts it and reloads). */
export type EntityDialogResult = (message: string, changed: boolean) => void;

/** Rename an entity's display name. The id stays put — things reference it by value. */
export async function presentRenameEntity(
    parent: Gtk.Widget,
    entity: { id: string; name: string },
    done: EntityDialogResult,
): Promise<void> {
    const name = await new BhEntityUmbenennenDialog().ask(parent, entity.name);
    if (!name) return;
    try {
        // Only the display name. The id is carried by ledger rows, filing records and
        // `elster.entity_id`, so changing it here would silently orphan them; the assistant
        // derives it once at creation and it stays.
        await runAction('update_entity', { id: entity.id, patch: { name } }, { origin: 'desktop' });
        done(fmt(_('Entity renamed: {name}'), { name }), true);
    } catch (err) {
        done(fmt(_('Rename failed: {error}'), { error: errorText(err) }), false);
    }
}

/** Take an entity out of the registry. Its data is kept. */
export async function presentRemoveEntity(
    parent: Gtk.Widget,
    entity: { id: string; name: string },
    done: EntityDialogResult,
): Promise<void> {
    // Ask the ledger BEFORE offering the action, so a locked entity gets an explanation instead of
    // a refusal after the user has already committed to the decision.
    let locked: number[];
    try {
        locked = await reads.lockedYears(entity.id);
    } catch (err) {
        done(errorText(err), false);
        return;
    }
    if (locked.length > 0) {
        const blocked = new Adw.AlertDialog({
            heading: _('Removal blocked'),
            body: fmt(
                _(
                    '“{name}” has locked years ({years}). Locked books must stay with the entity ' +
                        'under which they were filed (GoBD).',
                ),
                { name: entity.name, years: locked.join(', ') },
            ),
        });
        blocked.add_response('close', _('Got it'));
        blocked.present(parent);
        return;
    }

    const dialog = new Adw.AlertDialog({
        heading: fmt(_('Remove “{name}”?'), { name: entity.name }),
        body: _(
            'The entity disappears from the list. Transactions, receipts, invoices and filings are ' +
                'kept — only the entry is removed, not the data.',
        ),
    });
    dialog.add_response('cancel', _('Cancel'));
    dialog.add_response('remove', _('Remove'));
    dialog.set_response_appearance('remove', Adw.ResponseAppearance.DESTRUCTIVE);
    dialog.set_close_response('cancel');

    dialog.connect('response', (_d, response) => {
        if (response !== 'remove') return;
        void (async () => {
            try {
                await runAction('remove_entity', { id: entity.id }, { origin: 'desktop' });
                done(fmt(_('Entity removed: {name}'), { name: entity.name }), true);
            } catch (err) {
                // The last-entity and GoBD refusals both land here; both messages are already written
                // for a human, so pass them through rather than paraphrasing.
                done(errorText(err), false);
            }
        })();
    });
    dialog.present(parent);
}
