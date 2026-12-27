import GLib from '@girs/glib-2.0';

/**
 * Who is operating this app — recorded as the author of a decision that the store keeps forever
 * (a sign-off's `signedBy`, a manual reclassification's `decidedBy`).
 *
 * A desktop app has exactly one person in front of it, so the desktop session IS the answer; the
 * CLI asks for it explicitly (`--by`) because a script has no such person. It used to be a
 * compiled-in first name, which stamped one developer's name onto every user's audit trail.
 */
export function currentOperator(): string {
    return GLib.get_real_name() || GLib.get_user_name() || 'unbekannt';
}
