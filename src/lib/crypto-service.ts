// Encryption core for getitdone. Web Crypto API only — no custom algorithms.
//
// Key hierarchy
//   master password --PBKDF2-SHA256--> MDK  (AES-GCM, wraps the DEK)
//   recovery key    --HKDF-SHA256----> K_rec (AES-GCM, wraps the same DEK)
//   DEK: 256-bit random root key, shared by all of the user's devices.
//        It is only ever stored wrapped (by MDK and by K_rec) in the "keyring".
//   per-device record key = HKDF(DEK, info = "getitdone/record/v1/" + deviceId)
//
// AES-GCM nonce uniqueness
//   Every device encrypts with its OWN subkey (derived from the DEK and its
//   random 128-bit deviceId), so two devices never encrypt under the same
//   (key, nonce) pair even if they happen to draw the same random nonce. That
//   makes cross-device nonce reuse impossible by construction rather than by
//   probability. Within one device key nonces are random 96-bit values, so
//   concurrent writes and restarts need no shared counter; the collision
//   probability is ~n^2 / 2^97 (about 2^-33 after 2^32 records, NIST's limit).
//   Any device can decrypt any record because the record carries its `keyId`
//   (the writing device's id) and the reader derives that subkey from the DEK.
//
// Every ciphertext is bound to a caller-supplied context string (AAD) such as
// "note|<id>", so a ciphertext cannot be swapped between records undetected.

export const KEYRING_VERSION = 1;
export const DEFAULT_PBKDF2_ITERATIONS = 600_000;

const enc = new TextEncoder();
const dec = new TextDecoder();

// ---------- helpers ----------

export class WrongPasswordError extends Error {
  constructor() {
    super("Incorrect master password or recovery key");
    this.name = "WrongPasswordError";
  }
}

export class DecryptionError extends Error {
  constructor(message = "Data could not be decrypted (wrong key or tampered)") {
    super(message);
    this.name = "DecryptionError";
  }
}

export function randomBytes(n: number): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(new ArrayBuffer(n));
  crypto.getRandomValues(out);
  return out;
}

export function toBase64(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
  return btoa(s);
}

export function fromBase64(b64: string): Uint8Array<ArrayBuffer> {
  const s = atob(b64);
  const out = new Uint8Array(new ArrayBuffer(s.length));
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

function fromHex(hex: string): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(new ArrayBuffer(hex.length / 2));
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.substr(i * 2, 2), 16);
  return out;
}

function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

/** Generate a random 128-bit device / key id (hex). */
export function generateDeviceId(): string {
  return toHex(randomBytes(16));
}

/** Generate a fresh random 96-bit AES-GCM nonce. */
export function generateNonce(): Uint8Array<ArrayBuffer> {
  return randomBytes(12);
}

// ---------- recovery key ----------

/** 256-bit recovery key shown once to the user, formatted as 8 groups of 8 hex chars. */
export function generateRecoveryKey(): string {
  const hex = toHex(randomBytes(32));
  return hex.match(/.{8}/g)!.join("-");
}

export function parseRecoveryKey(text: string): Uint8Array<ArrayBuffer> {
  const hex = text.replace(/[\s-]/g, "").toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(hex)) {
    throw new WrongPasswordError();
  }
  return fromHex(hex);
}

// ---------- key derivation ----------

export async function deriveMDK(
  masterPassword: string,
  salt: Uint8Array,
  iterations: number = DEFAULT_PBKDF2_ITERATIONS
): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey("raw", enc.encode(masterPassword), "PBKDF2", false, [
    "deriveKey",
  ]);
  return crypto.subtle.deriveKey(
    { name: "PBKDF2", salt: salt as BufferSource, iterations, hash: "SHA-256" },
    base,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"]
  );
}

export async function deriveKRecovery(
  recoveryKeyBytes: Uint8Array,
  salt: Uint8Array
): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey("raw", recoveryKeyBytes as BufferSource, "HKDF", false, [
    "deriveKey",
  ]);
  return crypto.subtle.deriveKey(
    {
      name: "HKDF",
      hash: "SHA-256",
      salt: salt as BufferSource,
      info: enc.encode("getitdone/recovery/v1"),
    },
    base,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"]
  );
}

// ---------- low-level AES-GCM (nonce + ciphertext||tag) ----------

export interface Sealed {
  /** base64 12-byte nonce */
  n: string;
  /** base64 ciphertext with the 16-byte GCM tag appended */
  c: string;
}

async function seal(key: CryptoKey, plaintext: Uint8Array, aad: string): Promise<Sealed> {
  const nonce = generateNonce();
  const ct = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv: nonce, additionalData: enc.encode(aad) },
    key,
    plaintext as BufferSource
  );
  return { n: toBase64(nonce), c: toBase64(new Uint8Array(ct)) };
}

async function open(key: CryptoKey, sealed: Sealed, aad: string): Promise<Uint8Array> {
  try {
    const pt = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: fromBase64(sealed.n), additionalData: enc.encode(aad) },
      key,
      fromBase64(sealed.c)
    );
    return new Uint8Array(pt);
  } catch {
    throw new DecryptionError();
  }
}

// ---------- keyring (wrapped DEK) ----------

export interface Keyring {
  v: number;
  iterations: number;
  /** base64 PBKDF2 salt for the master password */
  salt: string;
  /** base64 HKDF salt for the recovery key */
  recoverySalt: string;
  /** DEK wrapped by the MDK */
  wrapPassword: Sealed;
  /** DEK wrapped by K_recovery */
  wrapRecovery: Sealed;
  updatedAt: number;
}

const AAD_WRAP_PW = "keyring|password|v1";
const AAD_WRAP_REC = "keyring|recovery|v1";

async function importDEK(raw: Uint8Array): Promise<CryptoKey> {
  return crypto.subtle.importKey("raw", raw as BufferSource, "HKDF", false, ["deriveKey"]);
}

async function buildKeyring(
  dekRaw: Uint8Array,
  masterPassword: string,
  recoveryBytes: Uint8Array,
  iterations: number
): Promise<Keyring> {
  const salt = randomBytes(16);
  const recoverySalt = randomBytes(16);
  const mdk = await deriveMDK(masterPassword, salt, iterations);
  const kRec = await deriveKRecovery(recoveryBytes, recoverySalt);
  return {
    v: KEYRING_VERSION,
    iterations,
    salt: toBase64(salt),
    recoverySalt: toBase64(recoverySalt),
    wrapPassword: await seal(mdk, dekRaw, AAD_WRAP_PW),
    wrapRecovery: await seal(kRec, dekRaw, AAD_WRAP_REC),
    updatedAt: Date.now(),
  };
}

export interface CryptoSession {
  readonly deviceId: string;
  /** Encrypt a JSON-serialisable value; `context` is authenticated but not stored. */
  encryptJSON(value: unknown, context: string): Promise<EncryptedBlob>;
  decryptJSON<T = unknown>(blob: EncryptedBlob, context: string): Promise<T>;
}

export interface EncryptedBlob extends Sealed {
  /** id of the device whose subkey encrypted this blob */
  k: string;
}

const RECORD_INFO = "getitdone/record/v1/";

class Session implements CryptoSession {
  private subkeys = new Map<string, Promise<CryptoKey>>();
  constructor(private dek: CryptoKey, readonly deviceId: string) {}

  private subkey(keyId: string): Promise<CryptoKey> {
    let p = this.subkeys.get(keyId);
    if (!p) {
      p = crypto.subtle.deriveKey(
        {
          name: "HKDF",
          hash: "SHA-256",
          salt: new Uint8Array(32) as BufferSource,
          info: enc.encode(RECORD_INFO + keyId),
        },
        this.dek,
        { name: "AES-GCM", length: 256 },
        false,
        ["encrypt", "decrypt"]
      );
      this.subkeys.set(keyId, p);
    }
    return p;
  }

  async encryptJSON(value: unknown, context: string): Promise<EncryptedBlob> {
    const key = await this.subkey(this.deviceId);
    const sealed = await seal(key, enc.encode(JSON.stringify(value)), context);
    return { ...sealed, k: this.deviceId };
  }

  async decryptJSON<T = unknown>(blob: EncryptedBlob, context: string): Promise<T> {
    const key = await this.subkey(blob.k);
    const pt = await open(key, blob, context);
    return JSON.parse(dec.decode(pt)) as T;
  }
}

function newSession(dek: CryptoKey, deviceId: string): CryptoSession {
  return new Session(dek, deviceId);
}

/** First-time setup: creates a DEK + keyring. Returns the recovery key to show ONCE. */
export async function createKeyring(
  masterPassword: string,
  deviceId: string,
  iterations: number = DEFAULT_PBKDF2_ITERATIONS
): Promise<{ keyring: Keyring; recoveryKey: string; session: CryptoSession }> {
  const dekRaw = randomBytes(32);
  const recoveryKey = generateRecoveryKey();
  try {
    const keyring = await buildKeyring(dekRaw, masterPassword, parseRecoveryKey(recoveryKey), iterations);
    return { keyring, recoveryKey, session: newSession(await importDEK(dekRaw), deviceId) };
  } finally {
    dekRaw.fill(0);
  }
}

/** Unlock with the master password. Throws WrongPasswordError if it is wrong. */
export async function unlockKeyring(
  keyring: Keyring,
  masterPassword: string,
  deviceId: string
): Promise<CryptoSession> {
  const mdk = await deriveMDK(masterPassword, fromBase64(keyring.salt), keyring.iterations);
  let raw: Uint8Array;
  try {
    raw = await open(mdk, keyring.wrapPassword, AAD_WRAP_PW);
  } catch {
    throw new WrongPasswordError();
  }
  try {
    return newSession(await importDEK(raw), deviceId);
  } finally {
    raw.fill(0);
  }
}

/** Unlock with the recovery key and set a new master password. */
export async function recoverKeyring(
  keyring: Keyring,
  recoveryKey: string,
  newMasterPassword: string,
  deviceId: string
): Promise<{ keyring: Keyring; session: CryptoSession }> {
  const recoveryBytes = parseRecoveryKey(recoveryKey);
  const kRec = await deriveKRecovery(recoveryBytes, fromBase64(keyring.recoverySalt));
  let raw: Uint8Array;
  try {
    raw = await open(kRec, keyring.wrapRecovery, AAD_WRAP_REC);
  } catch {
    throw new WrongPasswordError();
  }
  try {
    // Same recovery key stays valid: keep its salt and wrapped copy, replace the password side.
    const salt = randomBytes(16);
    const mdk = await deriveMDK(newMasterPassword, salt, keyring.iterations);
    const next: Keyring = {
      ...keyring,
      salt: toBase64(salt),
      wrapPassword: await seal(mdk, raw, AAD_WRAP_PW),
      updatedAt: Date.now(),
    };
    return { keyring: next, session: newSession(await importDEK(raw), deviceId) };
  } finally {
    raw.fill(0);
  }
}

/** Change the master password (requires the current one). */
export async function changeMasterPassword(
  keyring: Keyring,
  currentPassword: string,
  newPassword: string
): Promise<Keyring> {
  const mdk = await deriveMDK(currentPassword, fromBase64(keyring.salt), keyring.iterations);
  let raw: Uint8Array;
  try {
    raw = await open(mdk, keyring.wrapPassword, AAD_WRAP_PW);
  } catch {
    throw new WrongPasswordError();
  }
  try {
    const salt = randomBytes(16);
    const next = await deriveMDK(newPassword, salt, keyring.iterations);
    return {
      ...keyring,
      salt: toBase64(salt),
      wrapPassword: await seal(next, raw, AAD_WRAP_PW),
      updatedAt: Date.now(),
    };
  } finally {
    raw.fill(0);
  }
}

export function isKeyring(value: unknown): value is Keyring {
  const k = value as Keyring;
  return !!k && k.v === KEYRING_VERSION && !!k.salt && !!k.wrapPassword && !!k.wrapRecovery;
}

// Exposed for tests only.
export const __internal = { bytesEqual };
