import {
  createKeyring,
  unlockKeyring,
  recoverKeyring,
  changeMasterPassword,
  generateNonce,
  parseRecoveryKey,
  WrongPasswordError,
  DecryptionError,
  fromBase64,
  toBase64,
  type Keyring,
} from "../lib/crypto-service";

const ITER = 1000; // fast for tests; production default is 600k
const DEVICE_A = "a".repeat(32);
const DEVICE_B = "b".repeat(32);

describe("crypto-service", () => {
  test("encrypt/decrypt round-trip", async () => {
    const { session } = await createKeyring("pw", DEVICE_A, ITER);
    const blob = await session.encryptJSON({ hello: "wörld ✓" }, "note|1");
    expect(await session.decryptJSON(blob, "note|1")).toEqual({ hello: "wörld ✓" });
  });

  test("same plaintext produces different ciphertext and nonce", async () => {
    const { session } = await createKeyring("pw", DEVICE_A, ITER);
    const a = await session.encryptJSON({ x: 1 }, "c");
    const b = await session.encryptJSON({ x: 1 }, "c");
    expect(a.n).not.toBe(b.n);
    expect(a.c).not.toBe(b.c);
  });

  test("tampered ciphertext is rejected", async () => {
    const { session } = await createKeyring("pw", DEVICE_A, ITER);
    const blob = await session.encryptJSON({ secret: 1 }, "c");
    const bytes = fromBase64(blob.c);
    bytes[0] ^= 1;
    await expect(session.decryptJSON({ ...blob, c: toBase64(bytes) }, "c")).rejects.toBeInstanceOf(DecryptionError);
  });

  test("ciphertext bound to its context (cannot be swapped between records)", async () => {
    const { session } = await createKeyring("pw", DEVICE_A, ITER);
    const blob = await session.encryptJSON({ a: 1 }, "note|1");
    await expect(session.decryptJSON(blob, "note|2")).rejects.toBeInstanceOf(DecryptionError);
  });

  test("correct password unlocks, wrong password is rejected", async () => {
    const { keyring } = await createKeyring("correct horse", DEVICE_A, ITER);
    await expect(unlockKeyring(keyring, "correct horse", DEVICE_A)).resolves.toBeDefined();
    await expect(unlockKeyring(keyring, "wrong", DEVICE_A)).rejects.toBeInstanceOf(WrongPasswordError);
  });

  test("a second device can read records written by the first (shared DEK)", async () => {
    const { keyring, session: a } = await createKeyring("pw", DEVICE_A, ITER);
    const blob = await a.encryptJSON({ note: "from A" }, "note|1");
    const b = await unlockKeyring(keyring, "pw", DEVICE_B);
    expect(await b.decryptJSON(blob, "note|1")).toEqual({ note: "from A" });
    const blobB = await b.encryptJSON({ note: "from B" }, "note|2");
    expect(blobB.k).toBe(DEVICE_B);
    expect(await a.decryptJSON(blobB, "note|2")).toEqual({ note: "from B" });
  });

  test("devices use distinct keys, so identical nonces never reuse a (key, nonce) pair", async () => {
    const { keyring, session: a } = await createKeyring("pw", DEVICE_A, ITER);
    const b = await unlockKeyring(keyring, "pw", DEVICE_B);
    const origRandom = crypto.getRandomValues.bind(crypto);
    // Force identical nonces on both devices
    const spy = jest.spyOn(crypto, "getRandomValues").mockImplementation(((arr: Uint8Array) => {
      arr.fill(7);
      return arr;
    }) as any);
    const ca = await a.encryptJSON({ same: true }, "c");
    const cb = await b.encryptJSON({ same: true }, "c");
    spy.mockRestore();
    expect(ca.n).toBe(cb.n);
    expect(ca.c).not.toBe(cb.c); // different keys => different ciphertext
    void origRandom;
  });

  test("recovery key restores access and sets a new password", async () => {
    const { keyring, recoveryKey, session } = await createKeyring("old", DEVICE_A, ITER);
    const blob = await session.encryptJSON({ keep: "me" }, "c");
    const rec = await recoverKeyring(keyring, recoveryKey, "new", DEVICE_B);
    expect(await rec.session.decryptJSON(blob, "c")).toEqual({ keep: "me" });
    await expect(unlockKeyring(rec.keyring, "old", DEVICE_A)).rejects.toBeInstanceOf(WrongPasswordError);
    await expect(unlockKeyring(rec.keyring, "new", DEVICE_A)).resolves.toBeDefined();
    // the same recovery key still works afterwards
    await expect(recoverKeyring(rec.keyring, recoveryKey, "newer", DEVICE_A)).resolves.toBeDefined();
  });

  test("wrong or malformed recovery key is rejected", async () => {
    const { keyring } = await createKeyring("pw", DEVICE_A, ITER);
    await expect(recoverKeyring(keyring, "not-a-key", "x", DEVICE_A)).rejects.toBeInstanceOf(WrongPasswordError);
    const other = "00000000-".repeat(7) + "00000000";
    await expect(recoverKeyring(keyring, other, "x", DEVICE_A)).rejects.toBeInstanceOf(WrongPasswordError);
  });

  test("changing the password keeps data readable", async () => {
    const { keyring, session } = await createKeyring("one", DEVICE_A, ITER);
    const blob = await session.encryptJSON({ v: 1 }, "c");
    await expect(changeMasterPassword(keyring, "bad", "two")).rejects.toBeInstanceOf(WrongPasswordError);
    const next: Keyring = await changeMasterPassword(keyring, "one", "two");
    const s2 = await unlockKeyring(next, "two", DEVICE_B);
    expect(await s2.decryptJSON(blob, "c")).toEqual({ v: 1 });
    await expect(unlockKeyring(next, "one", DEVICE_B)).rejects.toBeInstanceOf(WrongPasswordError);
  });

  test("tampered keyring wrapped key is rejected as wrong password", async () => {
    const { keyring } = await createKeyring("pw", DEVICE_A, ITER);
    const bytes = fromBase64(keyring.wrapPassword.c);
    bytes[3] ^= 1;
    const bad = { ...keyring, wrapPassword: { ...keyring.wrapPassword, c: toBase64(bytes) } };
    await expect(unlockKeyring(bad, "pw", DEVICE_A)).rejects.toBeInstanceOf(WrongPasswordError);
  });

  test("nonces are 12 bytes and recovery key parses", async () => {
    expect(generateNonce()).toHaveLength(12);
    const { recoveryKey } = await createKeyring("pw", DEVICE_A, ITER);
    expect(parseRecoveryKey(recoveryKey)).toHaveLength(32);
  });
});
