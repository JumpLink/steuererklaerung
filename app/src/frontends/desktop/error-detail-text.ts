/**
 * The wording of an error `detail` (see `ErrorDetail` in core/lib/errors.ts), kept free of GTK so a
 * test can run it: the test bundle must not import a GUI typelib, and `i18n.ts` does.
 *
 * `_` is a PARAMETER named like the translation function on purpose — the extractor keys on the
 * name, so the msgids below are collected, while the caller decides which catalogue answers.
 */

import type { ErrorDetail } from '../../core/lib/errors.ts';

export type Translate = (msgid: string) => string;

/** Fill `{name}` placeholders (same contract as `fmt` in i18n.ts, which this module cannot import). */
function fmt(template: string, values: Record<string, string | number>): string {
    return template.replace(/\{(\w+)\}/g, (whole, name: string) => (name in values ? String(values[name]) : whole));
}

/** The text for a `detail`, or `null` when its code is unknown to this version of the window. */
export function translateDetail(detail: ErrorDetail, _: Translate): string | null {
    const p = detail.params ?? {};
    switch (detail.code) {
        case 'manifest-missing':
            return fmt(
                _(
                    'No configuration found at {path} (looked for {file}, then the old name {legacy}). ' +
                        'Run the setup assistant, or "steuer config_migrate" to merge old configurations.',
                ),
                p,
            );
        case 'manifest-save-missing':
            return fmt(_('There is no configuration at {path} to save to.'), p);
        case 'manifest-unreadable':
            return fmt(_('{name} could not be read: {error}'), p);
        case 'manifest-bad-json':
            return fmt(_('{name} is not valid JSON: {error}'), p);
        case 'manifest-not-migrated':
            return fmt(
                _('{name} has not been migrated to configuration format v{version} yet. Run "steuer config_migrate".'),
                p,
            );
        case 'manifest-invalid':
            return fmt(_('The configuration at {path} is invalid:\n{issues}'), p);
        case 'manifest-too-new':
            return fmt(
                _(
                    'This configuration is version {fileVersion}; this app knows version {appVersion}. ' +
                        'A newer version wrote it and it is NOT changed here — saving would drop everything ' +
                        'this version does not know yet. Please use the newer version or restore the file from a backup.',
                ),
                p,
            );
        case 'manifest-no-entity':
            return _('The configuration contains no entity.');
        case 'entity-not-found':
            return fmt(_('Entity "{id}" not found in the configuration. Known entities: {known}.'), p);
        case 'entity-section-missing':
            return fmt(_('Entity "{id}" has no "{section}" section.'), p);
        case 'paperless-missing':
            return _('The configuration has no "paperless" section. Set up Paperless in the settings.');
        case 'paperless-invalid':
            return fmt(_('Invalid Paperless section in the configuration:\n{issues}'), p);
        case 'fints-missing':
            return _('The configuration has no "fints" section. Configure the FinTS bank connections.');
        case 'backup-busy':
            return fmt(_('A backup is already running (process {pid}, since {since}).'), p);
        case 'backup-busy-unknown':
            return _('A backup is already running.');
        case 'backup-inside':
            return fmt(_('The backup folder {root} lies inside {tree} — please choose another one.'), p);
        case 'backup-integrity':
            return fmt(_('The integrity check of the copy {dest} failed: {verdict}'), p);
        case 'file-locked':
            return _('Another program is changing the data right now. Please try again in a moment.');
        case 'vault-state-unreadable':
            return _('It cannot be read whether this is the main device, so nothing is changed.');
        case 'store-read-only':
        case 'vault-not-main':
            return _('This device holds a copy. This step is only possible on the main device.');
        case 'vault-not-current':
            return _('Newer data is on its way. Wait until it is here.');
        case 'vault-nothing-received':
            return _('No data has arrived on this device yet.');
        case 'vault-already-main':
            return _('This is the main device already.');
        case 'vault-unknown-source':
            return _('This device is revoked. Pair it again first.');
        case 'vault-bad-snapshot':
            return _('The received data was damaged on the way. The transfer is tried again.');
        case 'vault-newer-app':
            return _('The main device runs a newer version of the app. Update this one first.');
        case 'vault-other-books':
            return _('The other device holds other data or follows another main device.');
        case 'vault-joined-client':
            return _('The other device holds only a copy itself. Use the data of the main device or of a server.');
        case 'vault-not-connected':
            return _('The main device is not reachable. This step needs it.');
        case 'vault-no-answer':
            return _('The main device has not answered. It may still do this; look there before you repeat it.');
        case 'vault-bad-key':
            return _('The connection to the main device could not be verified, so the PIN was not sent.');
        case 'vault-bad-folder':
            return _('This folder cannot be used. It has to exist, be writable and lie outside the data of the app.');
        case 'vault-not-arrived':
            return _('The shared folder does not hold all files yet.');
        case 'vault-needs-secret':
            return _('On this device the PIN has to be entered each time.');
        case 'vault-unknown-change':
            return _('This change no longer exists.');
        case 'vault-already-sent':
            return _('This change is already on its way to the main device.');
        case 'vault-busy':
            return _('Data is being received right now. Try again in a moment.');
        case 'device-list-unreadable':
            return _('The list of devices cannot be read.');
        case 'device-list-busy':
            return _('The list of devices is being changed by another process. Try again.');
        case 'device-unknown-device':
            return _('This device is not paired.');
        case 'device-empty-name':
            return _('A device needs a name.');
        case 'device-bad-address':
            return _('That is not an address. Write it as host:port.');
        case 'device-bad-code':
            return _('That is not a pairing code.');
        case 'device-other-app':
            return _('This code belongs to another app, or to the demo.');
        case 'device-own-code':
            return _('This is the code of this device itself.');
        case 'device-pairing-failed':
            return _('Pairing did not work. Are both devices in the same network, and is the code still valid?');
        case 'device-pairing-open':
            return _('A pairing code is already shown in another window or terminal.');
        case 'device-node-not-running':
            return _('The device service does not answer. Try again in a moment.');
        default:
            return null;
    }
}
