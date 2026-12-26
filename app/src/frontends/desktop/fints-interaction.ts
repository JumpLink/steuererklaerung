/**
 * The window's answer to a bank's questions — the app half of the {@link FinTSInteraction} seam.
 *
 * Before this, the app could add a FinTS bank in "Konto hinzufügen" and then never sync it once:
 * the first TAN challenge blocked on stdin, and the eventual error told the user to run
 * `fints sync --account …` in a terminal. The dialog is the missing half of a flow the app already
 * offered.
 *
 * An `Adw.AlertDialog`, not a modal window: it renders inside the app window (and is therefore
 * visible to the screenshot rig), and its response closes the promise the FinTS session is
 * awaiting. Cancelling REJECTS — an empty TAN sent to the bank would burn one of the user's
 * attempts against a lock counter.
 */

import Gio from '@girs/gio-2.0';
import type Gtk from '@girs/gtk-4.0';

import type { FinTSInteraction, PinRequest, TanRequest } from '../../core/clients/fints/interaction.ts';
import { BhBankFrageDialog, type BankQuestion } from './bank-frage-dialog.ts';
import { showToast } from './toast.ts';
import { _, fmt } from './i18n.ts';

/**
 * The window a dialog should attach to — the app's active window, resolved at ask time.
 *
 * `Gio.Application.get_default()` types as the Gio base class, which has no window accessor; the
 * running instance IS a Gtk.Application, so the cast is what the type system is missing, not a
 * guess about the object.
 */
function activeWindow(): Gtk.Window | null {
    const app = Gio.Application.get_default() as Gtk.Application | null;
    return app?.get_active_window() ?? null;
}

function ask(question: BankQuestion): Promise<string> {
    const parent = activeWindow();
    if (!parent) return Promise.reject(new Error(_('No window is open in which the bank could ask.')));
    return new BhBankFrageDialog().ask(parent, question);
}

export const dialogFinTSInteraction: FinTSInteraction = {
    requestTan(request: TanRequest): Promise<string> {
        const method = request.method ? ` (${request.method})` : '';
        return ask({
            heading: fmt(_('TAN for “{account}”{method}'), { account: request.accountName, method }),
            // The bank's own challenge text carries the essentials (amount, recipient, which card),
            // so it is shown verbatim rather than summarised.
            body: request.challenge ?? _('The bank requires a TAN for this access.'),
            kind: 'tan',
        });
    },
    requestPin(request: PinRequest): Promise<string> {
        return ask({
            heading: fmt(_('PIN for “{account}”'), { account: request.accountName }),
            body: fmt(_('Online banking PIN of bank {blz}. It is used for this session only.'), { blz: request.blz }),
            kind: 'pin',
        });
    },
    notify(message: string): void {
        // Decoupled confirmation can take minutes; the toast is what keeps the app from looking hung.
        showToast(message, 8);
    },
};
