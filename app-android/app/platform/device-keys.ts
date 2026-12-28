/**
 * The keys of this phone as a paired device. Their file is sealed with a key in the Android keystore, which
 * never leaves it: a copy of the app's files is no second device. No way back to a readable file: when the
 * keystore has lost its key, the phone has to be paired again.
 */
import { existsSync, readFileSync } from "node:fs";

import { generateIdentity, type DeviceIdentity } from "@gjsify/peer";

import { keepDeviceKeysIn } from "../../../app/src/core/devices/files.ts";
import { writePrivate } from "../../../app/src/core/lib/private-file.ts";

const ALIAS = "steuererklaerung-device-keys";
const { Cipher, KeyGenerator } = javax.crypto;
const { KeyGenParameterSpec, KeyProperties } = android.security.keystore;
const { Base64 } = android.util;

/** The bytes of an identity as text, everything else as it is. */
type Stored = Omit<DeviceIdentity, "publicKey" | "x25519PublicKey" | "certificateDer"> & {
  publicKey: string;
  x25519PublicKey: string;
  certificateDer: string;
};

function key(): javax.crypto.SecretKey {
  const store = java.security.KeyStore.getInstance("AndroidKeyStore");
  store.load(null!);
  if (store.containsAlias(ALIAS)) return store.getKey(ALIAS, null!) as javax.crypto.SecretKey;
  const generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
  const purposes = KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT;
  const wanted = new KeyGenParameterSpec.Builder(ALIAS, purposes)
    .setBlockModes([KeyProperties.BLOCK_MODE_GCM])
    .setEncryptionPaddings([KeyProperties.ENCRYPTION_PADDING_NONE])
    .setKeySize(256)
    .build();
  generator.init(wanted);
  return generator.generateKey();
}

const cipher = (): javax.crypto.Cipher => Cipher.getInstance("AES/GCM/NoPadding");

function seal(text: string): string {
  const sealing = cipher();
  sealing.init(Cipher.ENCRYPT_MODE, key());
  const sealed = sealing.doFinal(new java.lang.String(text).getBytes("UTF-8"));
  const [iv, content] = [sealing.getIV(), sealed].map((bytes) => Base64.encodeToString(bytes, Base64.NO_WRAP));
  return `${JSON.stringify({ sealed: 1, iv, content })}\n`;
}

function unseal(file: string): string {
  const { iv, content } = JSON.parse(file) as { iv: string; content: string };
  const opening = cipher();
  const nonce = new javax.crypto.spec.GCMParameterSpec(128, Base64.decode(iv, Base64.NO_WRAP));
  opening.init(Cipher.DECRYPT_MODE, key(), nonce);
  return String(new java.lang.String(opening.doFinal(Base64.decode(content, Base64.NO_WRAP)), "UTF-8"));
}

const toText = (bytes: Uint8Array): string => Buffer.from(bytes).toString("base64");
const toBytes = (text: string): Uint8Array => new Uint8Array(Buffer.from(text, "base64"));

function load(file: string): DeviceIdentity {
  const stored = JSON.parse(unseal(readFileSync(file, "utf-8"))) as Stored;
  return {
    ...stored,
    publicKey: toBytes(stored.publicKey),
    x25519PublicKey: toBytes(stored.x25519PublicKey),
    certificateDer: toBytes(stored.certificateDer),
  };
}

function create(file: string): DeviceIdentity {
  const made = generateIdentity();
  const stored: Stored = {
    ...made,
    publicKey: toText(made.publicKey),
    x25519PublicKey: toText(made.x25519PublicKey),
    certificateDer: toText(made.certificateDer),
  };
  writePrivate(file, seal(JSON.stringify(stored)));
  return made;
}

keepDeviceKeysIn({ load, loadOrCreate: (file) => (existsSync(file) ? load(file) : create(file)) });
