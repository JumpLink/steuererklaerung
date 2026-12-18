/**
 * Which field names carry a secret — the ONE rule both the journal's redaction and the catalog's
 * risk derivation ask.
 *
 * The rule: a field whose name ends in `pin`, `password`, `passwort`, `passphrase`, `secret`,
 * `token`, `apiKey`/`api_key`, `secretKey`/`secret_key` or `identities` holds a credential. Matched
 * at any depth, in camelCase and snake_case alike.
 *
 * `passphrase` and `identities` are here for the ARCHIVE KEY: the passphrase protects the identity
 * file, and the identities ARE the age secret keys themselves — `AGE-SECRET-KEY-…` opens every
 * backup. A field the journal redacts is a field the CLI never turns into a flag, so both belong
 * in the same rule: the one that decides what may travel and what may be written down.
 *
 * It lives in its own module because two layers need it and neither may depend on the other: the
 * command layer redacts the journal's input by it, and the catalog derives which actions carry a
 * secret — and may therefore never be offered to an agent — from it. One rule, so the journal and
 * the agent gate cannot drift apart: a field the journal redacts is a field the agent gate
 * refuses.
 */
export const SECRET_FIELD = /(pin|password|passwort|passphrase|secret|token|api_?key|secret_?key|identities)$/i;
