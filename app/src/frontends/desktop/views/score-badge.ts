/**
 * How sure the app is, as a percentage in a colour: strong, plausible or weak.
 */

import Gtk from '@girs/gtk-4.0';

/** Write a score from 0 to 1 into a badge label. */
export function showScore(badge: Gtk.Label, score: number): void {
    badge.set_label(`${Math.round(score * 100)} %`);
    badge.add_css_class(score >= 0.66 ? 'success' : score >= 0.4 ? 'accent' : 'warning');
}

/** A badge of its own, for rows that cannot have a template (Adw.SwitchRow is final). */
export function scoreBadge(score: number): Gtk.Label {
    const badge = new Gtk.Label({ cssClasses: ['caption'], valign: Gtk.Align.CENTER });
    showScore(badge, score);
    return badge;
}
