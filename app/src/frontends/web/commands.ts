/**
 * The one way the web UI changes something: through the command layer, like every other frontend. So the
 * change is journalled, and on a copy of the books it goes to the main device instead of being lost.
 *
 * An outbound `fetch` deadlocks inside a running handler of the GJS libsoup server. A command may need
 * the network even when its action does not (on a copy it travels), so it starts on a fresh tick.
 */

import { runAction } from '../../core/commands/catalog/run.ts';
import { VaultError, type VaultErrorCode } from '../../core/vault/state.ts';

/** Run an action of the catalog for the person at the browser. A handler may wait for the answer. */
export function runWebAction<T = unknown>(name: string, input: Record<string, unknown>): Promise<T> {
    return new Promise<T>((resolve, reject) => {
        setTimeout(() => {
            runAction(name, input, { origin: 'web' }).then((answer) => resolve(answer as T), reject);
        }, 0);
    });
}

const VAULT_TEXT: Partial<Record<VaultErrorCode, string>> = {
    'not-main': 'Dieses Gerät hat nur eine Kopie der Bücher. Das geht nur auf dem Hauptgerät.',
    'not-connected': 'Das Hauptgerät ist nicht erreichbar. Dafür wird es gebraucht.',
    'nothing-received': 'Auf diesem Gerät sind noch keine Daten angekommen.',
    'state-unreadable': 'Es lässt sich nicht lesen, ob dies das Hauptgerät ist. Deshalb wird nichts geändert.',
    busy: 'Gerade läuft schon eine Übertragung. Bitte gleich noch einmal versuchen.',
};

/** The text of an error for the page, which speaks German only. */
export function webErrorText(err: unknown): string {
    if (err instanceof VaultError) return VAULT_TEXT[err.code] ?? err.message;
    return err instanceof Error ? err.message : String(err);
}
