/**
 * Anything a bank call hands back may reach an agent, so credential-looking keys never travel with it.
 */

/** Key names that carry a credential. Dropped from anything a bank call hands back. */
const SECRET_KEY = /(pin|tan|password|passwort|secret|token|api_?key|secret_?key)$/i;

/** A deep copy without any secret-looking key — a bank result is shown to an agent. */
export function stripSecrets(value: unknown): unknown {
    if (Array.isArray(value)) return value.map(stripSecrets);
    if (value === null || typeof value !== 'object') return value;
    if (value instanceof Date) return value;
    const out: Record<string, unknown> = {};
    for (const [key, field] of Object.entries(value as Record<string, unknown>)) {
        if (!SECRET_KEY.test(key)) out[key] = stripSecrets(field);
    }
    return out;
}
