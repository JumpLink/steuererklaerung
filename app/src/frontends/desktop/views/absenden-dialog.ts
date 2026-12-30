/**
 * Dialogs for the Absenden (ELSTER submission) surface of the Steuererklärung view.
 *
 *   - {@link promptTestSend} — keystore path + PIN for a TEST transmission (Testmerker, discarded at
 *     the clearing house).
 *   - {@link promptLiveSend} — the same credentials for a LIVE (verbindlich) transmission, behind a
 *     stronger irreversibility warning + a final read of the headline figure.
 *   - {@link promptRelease} — a small confirm dialog with an optional note EntryRow for the sign-off.
 *
 * All are promise-based (like views/dialogs.ts) so the section can `await` them. The two credential
 * dialogs send NOTHING themselves: they resolve with the entered credentials ONLY on the explicit send
 * click (both fields filled), else null. The PIN is returned for a single caller-owned send and is
 * persisted (to the OS keyring) only by the caller, only on `savePin`, only after a successful send.
 */

import { keyringNote } from '../data/elster-secret.ts';
import { _, fmt } from '../i18n.ts';
import { markup } from './util.ts';
import Adw from '@girs/adw-1';
import GObject from '@girs/gobject-2.0';
import Gtk from '@girs/gtk-4.0';

import { BhAbsendenNotice } from './absenden-notice.ts';
import Template from './absenden-dialog.blp?template';
import { BhFreigabeDialog } from './freigabe-dialog.ts';

/** The ELSTER keystore credentials for one transmission (test or live). */
export interface SendCredentials {
    /** Absolute path to the PKCS#12 keystore (.pfx/.p12) that signs the transfer. Unset: the main device has it. */
    keystorePath?: string;
    /** Keystore PIN — used for this call. Persisted to the keyring ONLY when {@link savePin} is set. */
    pin: string;
    /** Whether the user opted to keep this PIN in the OS keyring after the (successful) send. */
    savePin: boolean;
}
/** Back-compat alias — the credentials shape is identical for a test and a live send. */
export type TestSendCredentials = SendCredentials;

/** Pre-fill + capability hints for a credentials dialog (certificate path, keyring-stored PIN, opt-in). */
export interface SendDefaults {
    /** The certificate path configured for the entity (pre-fills the path row). */
    keystorePath?: string;
    /** A PIN already kept in the keyring for the entity (pre-fills the PIN row). */
    pin?: string;
    /** Whether the OS keyring is reachable ⇒ offer the "PIN speichern" toggle. */
    canSavePin: boolean;
    /** Non-blocking doubts about the installed ERiC (too old, no check plugin), shown above the fields. */
    ericNotices?: string[];
    /** The main device sends: its name. The dialog then asks for the PIN only and stores nothing. */
    mainDevice?: string;
}
export type TestSendDefaults = SendDefaults;

/** What makes a test and a binding transmission look different. */
interface SendWords {
    title: string;
    warning: { text: string; icon: string; css?: 'warning' | 'error' };
    summary?: string;
    sendLabel: string;
}

/**
 * The dialog of the two credential-collecting sends (test + live). The send button stays insensitive
 * until BOTH the path and the PIN are set (with a main device: the PIN).
 */
class BhAbsendenDialog extends Adw.Dialog {
    static {
        GObject.registerClass(
            {
                GTypeName: 'BhAbsendenDialog',
                Template,
                InternalChildren: [
                    'send',
                    'warning_icon',
                    'warning',
                    'notices',
                    'summary',
                    'credentials',
                    'keystore',
                    'pin',
                    'save_pin',
                ],
            },
            this,
        );
    }

    declare private _send: Gtk.Button;
    declare private _warning_icon: Gtk.Image;
    declare private _warning: Gtk.Label;
    declare private _notices: Gtk.Box;
    declare private _summary: Gtk.Label;
    declare private _credentials: Adw.PreferencesGroup;
    declare private _keystore: Adw.EntryRow;
    declare private _pin: Adw.PasswordEntryRow;
    declare private _save_pin: Adw.SwitchRow;

    private opener: Gtk.Widget | null = null;
    /** Takes the answer once; null after that, so a later close cannot answer again. */
    private answer: ((value: SendCredentials | null) => void) | null = null;
    /** The main device sends: it has the certificate, only the PIN is asked for. */
    private readonly remote: boolean;
    private readonly canSavePin: boolean;

    constructor(words: SendWords, defaults?: SendDefaults) {
        super();
        this.remote = defaults?.mainDevice !== undefined;
        this.canSavePin = defaults?.canSavePin ?? false;
        this.set_title(words.title);
        this._send.set_label(words.sendLabel);
        // Prominent warning card — test: discarded (Testmerker) · live: verbindlich + irreversibel.
        this._warning_icon.set_from_icon_name(words.warning.icon);
        if (words.warning.css) this._warning_icon.add_css_class(words.warning.css);
        this._warning.set_label(words.warning.text);
        // Optional final read (e.g. the headline figure) before a binding send.
        this._summary.set_visible(Boolean(words.summary));
        this._summary.set_label(words.summary ?? '');
        this.fill(defaults);
        this._onChanged(); // pre-fill may already satisfy both fields
    }

    private fill(defaults?: SendDefaults): void {
        const notices = defaults?.ericNotices ?? [];
        this._notices.set_visible(notices.length > 0);
        for (const notice of notices) this._notices.append(new BhAbsendenNotice(notice));

        if (this.remote)
            this._credentials.set_description(
                markup(
                    fmt(
                        _(
                            '{device} does it, with the certificate that is set up there. The PIN goes there encrypted, for this one time, and is stored nowhere.',
                        ),
                        { device: defaults?.mainDevice || _('The main device') },
                    ),
                ),
            );
        this._keystore.set_visible(!this.remote);
        // Pre-fill from the entity's configured certificate path + any keyring-stored PIN.
        if (defaults?.keystorePath) this._keystore.set_text(defaults.keystorePath);
        if (defaults?.pin) this._pin.set_text(defaults.pin);

        // Opt-in to keep the PIN in the OS keyring — only when a keyring is reachable. Default ON when a
        // PIN was pre-filled (keep the stored one), OFF for a freshly typed PIN (deliberate opt-in).
        this._save_pin.set_visible(this.canSavePin);
        if (!this.canSavePin) return;
        this._save_pin.set_subtitle(keyringNote());
        this._save_pin.set_active(!!defaults?.pin);
    }

    /** Resolves with the credentials on the send click, or null on cancel, Escape or closing. */
    ask(parent: Gtk.Widget): Promise<SendCredentials | null> {
        this.opener = parent;
        return new Promise((resolve) => {
            this.answer = resolve;
            this.present(parent);
        });
    }

    private finish(value: SendCredentials | null): void {
        const { answer } = this;
        if (!answer) return;
        this.answer = null;
        answer(value);
        this.close();
    }

    private _onCancel(): void {
        this.finish(null);
    }

    private _onChanged(): void {
        const hasPath = this.remote || (this._keystore.get_text() ?? '').trim().length > 0;
        const hasPin = (this._pin.get_text() ?? '').length > 0;
        this._send.set_sensitive(hasPath && hasPin);
    }

    private _onBrowse(): void {
        const chooser = new Gtk.FileDialog({ title: _('Choose the ELSTER keystore') });
        chooser.open((this.opener?.get_root() ?? null) as Gtk.Window | null, null, (_s, res) => {
            try {
                const file = chooser.open_finish(res);
                if (file) this._keystore.set_text(file.get_path() ?? '');
            } catch {
                /* user cancelled the file chooser */
            }
        });
    }

    private _onSend(): void {
        const keystorePath = this.remote ? undefined : (this._keystore.get_text() ?? '').trim();
        const pin = this._pin.get_text() ?? '';
        if (keystorePath === '' || !pin) return; // guarded by sensitivity, but never send with a blank field
        this.finish({ keystorePath, pin, savePin: this.canSavePin && this._save_pin.get_active() });
    }
}

/**
 * Present the TEST-send credentials dialog. Resolves with the entered {@link SendCredentials} on the
 * "Test senden" click (both fields non-empty), or null on cancel/close. Sends nothing — the caller
 * sends in test mode (Testmerker, discarded at the clearing house).
 */
export function promptTestSend(
    parent: Gtk.Widget,
    formTitle: string,
    defaults?: SendDefaults,
): Promise<SendCredentials | null> {
    const words: SendWords = {
        title: _('Test transmission'),
        warning: {
            icon: 'dialog-warning-symbolic',
            css: 'warning',
            text: fmt(
                _(
                    'Test transmission of “{form}” to the ELSTER clearing house — it is discarded there (Testmerker). Nothing is filed bindingly.',
                ),
                { form: formTitle },
            ),
        },
        sendLabel: _('Send a test'),
    };
    return new BhAbsendenDialog(words, defaults).ask(parent);
}

/**
 * Present the LIVE (verbindlich) send dialog — a heavier variant of {@link promptTestSend} carrying an
 * irreversibility warning and, when given, a final read of the headline figure (`summary`, e.g.
 * "Erstattung 443,17 €"). Resolves with the entered {@link SendCredentials} on the explicit
 * "Jetzt verbindlich senden" click, or null on cancel/close. Sends nothing itself — the caller performs
 * the live send (via the core release gate) and persists the PIN only on success.
 */
export function promptLiveSend(
    parent: Gtk.Widget,
    formTitle: string,
    defaults?: SendDefaults,
    summary?: string,
): Promise<SendCredentials | null> {
    const words: SendWords = {
        title: _('Submit bindingly'),
        warning: {
            icon: 'dialog-error-symbolic',
            css: 'error',
            text: fmt(
                _(
                    '“{form}” is transmitted BINDINGLY to the Finanzamt. The step can NOT be undone — please read the figures in the check sheet first. This is an early version: check every figure yourself before you file.',
                ),
                { form: formTitle },
            ),
        },
        summary,
        sendLabel: _('Send bindingly now'),
    };
    return new BhAbsendenDialog(words, defaults).ask(parent);
}

/** Certificate and PIN for a message to the tax office that counts. Sends nothing itself, like the ones above. */
export function promptMessageSend(
    parent: Gtk.Widget,
    formTitle: string,
    defaults?: SendDefaults,
): Promise<SendCredentials | null> {
    const words: SendWords = {
        title: _('Send to the tax office'),
        warning: {
            icon: 'dialog-warning-symbolic',
            css: 'warning',
            text: fmt(
                _('“{form}” goes to the Finanzamt as you just read it. A message that was sent cannot be taken back.'),
                { form: formTitle },
            ),
        },
        sendLabel: _('Send now'),
    };
    return new BhAbsendenDialog(words, defaults).ask(parent);
}

/** Certificate and PIN to fetch what others reported about the person. Asks ELSTER nothing itself. */
export function promptFetch(
    parent: Gtk.Widget,
    year: number,
    defaults?: SendDefaults,
): Promise<SendCredentials | null> {
    const words: SendWords = {
        title: _('Fetch from ELSTER'),
        warning: {
            icon: 'dialog-information-symbolic',
            text: fmt(
                _(
                    'ELSTER hands out what was reported about you for {year}. Nothing is submitted, and your entries stay as they are.',
                ),
                { year },
            ),
        },
        sendLabel: _('Fetch now'),
    };
    return new BhAbsendenDialog(words, defaults).ask(parent);
}

/**
 * Confirm a sign-off (release) with an optional note. Resolves with the trimmed note (possibly '')
 * when confirmed, or null on cancel. The note goes on the append-only sign-off record.
 */
export function promptRelease(parent: Gtk.Widget, formTitle: string): Promise<string | null> {
    return new BhFreigabeDialog().ask(parent, formTitle);
}
