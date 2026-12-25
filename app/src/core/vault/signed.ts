/**
 * A text signed by the device that wrote it. A server passes such a text on and cannot change it,
 * and the receiver sees which device it comes from.
 */

import { createPublicKey, verify } from 'node:crypto';

import { deviceIdOf, signWithIdentity, type DeviceIdentity } from '@gjsify/peer';
import { z } from 'zod';

const SignedSchema = z.object({ text: z.string(), key: z.string(), signature: z.string() });

/** The fixed DER prefix of a raw Ed25519 public key (RFC 8410). */
const ED25519_SPKI = Buffer.from('302a300506032b6570032100', 'hex');

/** The kind is part of what is signed, so one kind of text cannot be passed off as another. */
const bytesOf = (kind: string, text: string): Uint8Array => new TextEncoder().encode(`${kind}\n${text}`);

export function signText(kind: string, text: string, identity: DeviceIdentity): string {
    return JSON.stringify({
        text,
        key: Buffer.from(identity.publicKey).toString('base64'),
        signature: Buffer.from(signWithIdentity(identity, bytesOf(kind, text))).toString('base64'),
    });
}

/** The text and the id of the device that signed it. Throws when the signature does not fit. */
export function openSigned(kind: string, json: string): { text: string; by: string } {
    const signed = SignedSchema.parse(JSON.parse(json));
    const raw = Buffer.from(signed.key, 'base64');
    if (raw.length !== 32) throw new Error('the key has a wrong length');
    const key = createPublicKey({ key: Buffer.concat([ED25519_SPKI, raw]), format: 'der', type: 'spki' });
    if (!verify(null, bytesOf(kind, signed.text), key, Buffer.from(signed.signature, 'base64'))) {
        throw new Error('the signature does not fit');
    }
    // The id of a device is made from its key, so the key needs no other proof.
    return { text: signed.text, by: deviceIdOf(raw) };
}
