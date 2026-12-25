/**
 * A command with a secret on its way to the main device (`onCopy: 'sealed'`): the certificate PIN a
 * person types on the phone to submit a return.
 *
 * The sending device asks for a key, and the main device makes one for this single command. It lives
 * in the memory of the main device, for a few minutes. Files and servers in between see only the
 * encrypted input. The key is signed by the main device, so a server cannot put its own in place.
 */

import { Decrypter, Encrypter } from 'age-encryption';
import { z } from 'zod';

import type { DeviceIdentity } from '@gjsify/peer';

import { newHybridIdentity } from '../archive/age.ts';
import type { CommandEnvelope } from '../commands/envelope.ts';
import type { ActionDefinition } from '../commands/registry.ts';
import { SECRET_FIELD } from '../commands/secret-fields.ts';
import { openSigned, signText } from './signed.ts';
import { VaultError } from './state.ts';

const KEY_KIND = 'steuererklaerung-key-1';
/** Long enough for a slow connection. After that the command can no longer run. */
const KEY_MS = 5 * 60_000;
/** So many failed commands of other devices the main device takes in an hour: a lost phone must not try PINs. */
const MAX_FAILURES = 5;
const FAILURE_MS = 60 * 60_000;
/** Keys that wait for their command. More at once come from no person. */
const MAX_KEYS = 20;

type Input = Record<string, unknown>;

const KeySchema = z.object({ id: z.uuid(), vaultId: z.string(), recipient: z.string().min(1) });
const SealedSchema = z.object({
    id: z.uuid(),
    action: z.string(),
    schema: z.number().int(),
    input: z.record(z.string(), z.unknown()),
});

const isSecret = (key: string, value: unknown): boolean => SECRET_FIELD.test(key) && value != null && value !== '';

/** The input without its secrets: what may be written down. */
export function withoutSecrets(input: Input): Input {
    return Object.fromEntries(Object.entries(input).filter(([key]) => !SECRET_FIELD.test(key)));
}

export function carriesSecret(input: Input): boolean {
    return Object.entries(input).some(([key, value]) => isSecret(key, value));
}

/** The secret an action takes and this input lacks: without it the action would look for a stored one. */
export function missingSecret(action: ActionDefinition, input: Input): string | undefined {
    return Object.keys(action.input.shape).find((key) => SECRET_FIELD.test(key) && !isSecret(key, input[key]));
}

/** The first field that names a file on the device it was entered on. */
export function pathField(input: Input): string | undefined {
    return Object.keys(input).find((key) => /path$/i.test(key) && input[key] !== undefined);
}

/** Encrypt a command for the main device. `offered` is its answer to the question for a key with the id `asked`. */
export async function seal(
    { id, action, schema, input }: Pick<CommandEnvelope, 'id' | 'action' | 'schema' | 'input'>,
    offered: unknown,
    asked: { id: string; vaultId: string; mainId: string | null },
): Promise<{ keyId: string; text: string }> {
    let key: z.infer<typeof KeySchema>;
    try {
        const { text, by } = openSigned(KEY_KIND, z.string().parse(offered));
        key = KeySchema.parse(JSON.parse(text));
        if (by !== asked.mainId) throw new Error('it is not from the main device');
        if (key.id !== asked.id || key.vaultId !== asked.vaultId) throw new Error('it is for something else');
    } catch (err) {
        throw new VaultError('bad-key', `The key for the PIN is not valid: ${(err as Error).message}`);
    }
    const encrypter = new Encrypter();
    encrypter.addRecipient(key.recipient);
    const bytes = await encrypter.encrypt(JSON.stringify({ id, action, schema, input }));
    return { keyId: key.id, text: Buffer.from(bytes).toString('base64') };
}

/** The main device's side: the keys it gave out, and how often a sealed command failed. */
export class SealingKeys {
    readonly #keys = new Map<string, { identity: string; until: number }>();
    /** When the attempts were made that failed or still run. */
    #attempts: number[] = [];

    constructor(
        readonly identity: () => DeviceIdentity,
        readonly now: () => number = Date.now,
    ) {}

    async offer(id: string, vaultId: string): Promise<string> {
        this.#refuseTooMany();
        for (const [known, { until }] of this.#keys) if (until < this.now()) this.#keys.delete(known);
        if (this.#keys.size >= MAX_KEYS) throw new Error('Too many submissions were started at once. Try again later.');
        const made = await newHybridIdentity();
        this.#keys.set(id, { identity: made.identity, until: this.now() + KEY_MS });
        return signText(KEY_KIND, JSON.stringify({ id, vaultId, recipient: made.recipient }), this.identity());
    }

    /**
     * The input of the command. Its key is used up, whatever comes of it. It counts as failed from here
     * on, so many at once get no further than many in a row; {@link accepted} takes that back.
     */
    async open(
        sealed: { keyId: string; text: string },
        envelope: Pick<CommandEnvelope, 'id' | 'action' | 'schema'>,
    ): Promise<Input> {
        this.#refuseTooMany();
        this.#attempts.push(this.now());
        const key = this.#keys.get(sealed.keyId);
        this.#keys.delete(sealed.keyId);
        if (!key || key.until < this.now()) throw new Error('It arrived too late. Enter the PIN again.');
        const decrypter = new Decrypter();
        decrypter.addIdentity(key.identity);
        const text = await decrypter.decrypt(new Uint8Array(Buffer.from(sealed.text, 'base64')), 'text');
        const { id, action, schema, input } = SealedSchema.parse(JSON.parse(text));
        if (id !== envelope.id || action !== envelope.action || schema !== envelope.schema) {
            throw new Error('The encrypted part belongs to another change.');
        }
        return input;
    }

    /** The command succeeded, so its attempt no longer counts. */
    accepted(): void {
        this.#attempts.pop();
    }

    #refuseTooMany(): void {
        this.#attempts = this.#attempts.filter((at) => at > this.now() - FAILURE_MS);
        if (this.#attempts.length >= MAX_FAILURES) {
            throw new Error('Too many failed attempts from other devices. Do this on the main device, or in an hour.');
        }
    }
}
