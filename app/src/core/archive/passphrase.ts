/**
 * Passphrases for the archive key's identity file (ADR 0007).
 *
 * The app proposes six random words from the EFF large wordlist (7776 words, about 77 bits) and
 * refuses what a guesser tries first. The rule, stated once so the docs can quote it:
 *
 *   at least 12 characters, at least 6 different characters, not digits only, not a run of the
 *   alphabet or of keyboard keys, not a common password.
 *
 * A phrase of four ordinary words passes by length. scrypt at age's default work factor slows each
 * guess, but it cannot rescue "password1234".
 */

import { _ } from '../lib/i18n.ts';
import { EFF_LARGE_WORDLIST } from './eff-wordlist.ts';

export const PASSPHRASE_MIN_LENGTH = 12;
export const PASSPHRASE_MIN_DISTINCT = 6;
export const GENERATED_WORD_COUNT = 6;

const RUNS = [
    '0123456789',
    'abcdefghijklmnopqrstuvwxyz',
    'qwertzuiopasdfghjklyxcvbnm',
    'qwertyuiopasdfghjklzxcvbnm',
    '1qaz2wsx3edc4rfv',
];
const COMMON = [
    'password',
    'passwort',
    'passwd',
    'letmein',
    'iloveyou',
    'welcome',
    'willkommen',
    'geheim',
    'secret',
    'admin',
    'steuer',
    'sicherung',
    'backup',
    'hallo',
    'changeme',
];

function reversed(s: string): string {
    return [...s].reverse().join('');
}

/** A uniform index in [0, n) from the platform's random source, without modulo bias. */
function randomIndex(n: number): number {
    const limit = 0x10000 - (0x10000 % n);
    const buf = new Uint16Array(1);
    for (;;) {
        globalThis.crypto.getRandomValues(buf);
        if (buf[0] < limit) return buf[0] % n;
    }
}

/** Six random words from the EFF large wordlist, joined by single spaces. */
export function generatePassphrase(words = GENERATED_WORD_COUNT): string {
    const out: string[] = [];
    for (let i = 0; i < words; i++) out.push(EFF_LARGE_WORDLIST[randomIndex(EFF_LARGE_WORDLIST.length)]);
    return out.join(' ');
}

/** Why a passphrase is refused, or null when it is acceptable. */
export function weakPassphraseReason(passphrase: string): string | null {
    if (passphrase.length < PASSPHRASE_MIN_LENGTH) {
        return _('The passphrase is too short: it needs at least 12 characters.');
    }
    const lower = passphrase.toLowerCase();
    if (new Set(lower).size < PASSPHRASE_MIN_DISTINCT) {
        return _('The passphrase uses too few different characters: it needs at least 6.');
    }
    const compact = lower.replace(/[^a-z0-9]/g, '');
    if (/^\d+$/.test(compact)) return _('The passphrase must not be only digits.');
    for (const run of RUNS) {
        for (const form of [run, reversed(run)]) {
            if (compact.length >= 6 && form.includes(compact)) {
                return _('The passphrase is a run of the alphabet or of keyboard keys.');
            }
        }
    }
    // A common word only counts when it makes up most of the phrase; inside a long phrase it is fine.
    for (const word of COMMON) {
        if (compact.includes(word) && compact.length < word.length + 8) {
            return _('The passphrase is a common password.');
        }
    }
    return null;
}
