/**
 * Which field names carry a secret — the ONE rule both the journal's redaction and the catalog's
 * risk derivation ask.
 *
 * The rule: a field whose name ends in `pin`, `password`, `passwort`, `secret`, `token`,
 * `apiKey`/`api_key` or `secretKey`/`secret_key` holds a credential. Matched at any depth, in
 * camelCase and snake_case alike.
 *
 * It lives in its own module because two layers need it and neither may depend on the other: the
 * command layer redacts the journal's input by it, and the catalog derives which actions carry a
 * secret — and may therefore never be offered to an agent — from it. One rule, so the journal and
 * the agent gate cannot drift apart: a field the journal redacts is a field the agent gate
 * refuses.
 */

/**
 * The field names whose value is a secret — the same rule `redactSecrets` applies to the
 * journal's input. Matched at any depth, in camelCase and snake_case alike.
 */
export const SECRET_FIELD = /(pin|password|passwort|secret|token|api_?key|secret_?key)$/i;
