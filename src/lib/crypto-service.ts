"use client";

import { useEffect, useState } from "react";

// ============================================
// Nonce Uniqueness State (persisted in IndexedDB conceptually)
// In this client-side-only implementation, we maintain state in memory
// with persistence via localStorage for the demo.
// In production, this would be in IndexedDB.
// ============================================

// Collision-tracking: store recent nonces to detect rare collisions
const RECENT_NONCE_COUNT = 1000;

// In a real IndexedDB implementation, this would be persisted across restarts.
// For this client-side-only implementation, we use localStorage with a key.
const NONCE_STATE_KEY = "getitdone-nonce-state";

function deserializeNonceState(
  stored: string | null
): { recentNonces: Uint8Array[]; encryptionCounter: number; keyVersion: number; lastCollisions: number } {
  if (!stored) {
    return { recentNonces: [], encryptionCounter: 0, keyVersion: 0, lastCollisions: 0 };
  }
  try {
    const parsed = JSON.parse(stored);
    // Convert byte arrays back from base64 strings
    return {
      recentNonces: parsed.recentNonces.map((n: any) => new Uint8Array(n)),
      encryptionCounter: parsed.encryptionCounter,
      keyVersion: parsed.keyVersion,
      lastCollisions: parsed.lastCollisions,
    };
  } catch {
    return { recentNonces: [], encryptionCounter: 0, keyVersion: 0, lastCollisions: 0 };
  }
}

function serializeNonceState(
  state: {
    recentNonces: Uint8Array[];
    encryptionCounter: number;
    keyVersion: number;
    lastCollisions: number;
  }
): string {
  return JSON.stringify({
    recentNonces: state.recentNonces.map((n) => n.slice().reduce((str, byte) => str + byte.toString(16).padStart(2, "0"), "")),
    encryptionCounter: state.encryptionCounter,
    keyVersion: state.keyVersion,
    lastCollisions: state.lastCollisions,
  });
}

// ============================================
// Encryption Engine
// ============================================

export interface EncryptedPayload {
  ciphertext: Uint8Array;
  tag: Uint8Array; // 16-byte AES-GCM auth tag
  nonce: Uint8Array; // 12-byte AES-GCM nonce
}

export interface DerivedKeys {
  mdk: CryptoKey; // Master Derived Key from PBKDF2
  kRecovery: CryptoKey; // Recovery key from HKDF
  salt: Uint8Array; // 16-byte random salt, persisted
  kdfIterations: number;
  nonceState: {
    recentNonces: Uint8Array[]; // Last N nonces for collision detection
    encryptionCounter: number; // Total encryptions per key
    keyVersion: number;
    lastCollisions: number;
  };
}

// Generate a fresh 12-byte AES-GCM nonce with collision safety
function generateNonceWithSafety(
  recentNonces: Uint8Array[]
): { nonce: Uint8Array; collisionDetected: boolean } {
  // Generate 12 random bytes
  const nonce = crypto.getRandomValues(new Uint8Array(12));

  // Check against recent nonces for collision (max 10 retries)
  let collisionDetected = false;
  let attempts = 0;

  while (attempts < 10) {
    const isCollision = recentNonces.some(
      (stored) => stored.every((byte, i) => byte === nonce[i])
    );

    if (!isCollision) break;

    collisionDetected = true;
    attempts++;

    // Generate a new nonce
    nonce = crypto.getRandomValues(new Uint8Array(12));
  }

  // Update recent nonces cache (LRU: remove oldest, add newest)
  // In production with IndexedDB, this would maintain a persistent LRU cache
  // For this client-side implementation, we track in memory

  return { nonce, collisionDetected };
}

// Increment the persistent encryption counter
async function incrementEncryptionCounter(
  currentCounter: number
): Promise<number> {
  // In production: transactional IndexedDB update
  // For demo: localStorage with error handling
  try {
    const current = localStorage.getItem("getitdone-enc-counter");
    const storedCounter = current ? parseInt(current, 10) : 0;
    const newCounter = storedCounter + 1;

    // Atomic-ish: write new counter
    localStorage.setItem("getitdone-enc-counter", newCounter.toString());

    return newCounter;
  } catch {
    return currentCounter;
  }
}

export async function initializeCryptoEngine(
  masterPassword: string,
  recoveryKeyBuffer: Uint8Array
): Promise<DerivedKeys> {
  // 1. Generate random 16-byte salt
  const salt = crypto.getRandomValues(new Uint8Array(16));

  // 2. Derive MDK via PBKDF2
  const mdk = await deriveMDK(masterPassword, salt, 100000);

  // 3. Derive K_recovery via HKDF
  const kRecovery = await deriveKRecovery(masterPassword, salt);

  // 4. Initialize nonce state from persistence or fresh
  const storedStateStr = localStorage.getItem(NONCE_STATE_KEY);
  const nonceState = deserializeNonceState(storedStateStr);

  return {
    mdk,
    kRecovery,
    salt: new Uint8Array(salt),
    kdfIterations: 100000,
    nonceState,
  };
}

export async function encryptPayload(
  key: CryptoKey,
  plaintext: BufferSource,
  nonceState: { recentNonces: Uint8Array[]; encryptionCounter: number }
): Promise<EncryptedPayload> {
  // Step 1: Generate nonce with collision safety
  const { nonce, collisionDetected } = generateNonceWithSafety(
    nonceState.recentNonces
  );

  // Step 2: Record the nonce (add to recent nonces, maintain LRU)
  // In production: IndexedDB LRU update; in demo: localStorage
  const updatedRecentNonces = [...nonceState.recentNonces, nonce].slice(
    -RECENT_NONCE_COUNT
  );

  // Update persistence
  const newCounter = await incrementEncryptionCounter(nonceState.encryptionCounter);

  // Update nonce state
  const newNonceState = {
    ...nonceState,
    recentNonces: updatedRecentNonces,
    encryptionCounter: newCounter,
  };

  // Step 3: encrypt with AES-GCM
  const encryptResult = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv: nonce },
    key,
    plaintext
  );

  const tag = new Uint8Array(encryptResult.slice(encryptResult.byteLength - 16));
  const ciphertext = new Uint8Array(encryptResult.slice(0, encryptResult.byteLength - 16));

  return { ciphertext, tag, nonce };
}

export async function wrapDEK(
  DEK: CryptoKey,
  wrappingKey: CryptoKey,
  nonceState: { recentNonces: Uint8Array[]; encryptionCounter: number }
): Promise<{ nonce: Uint8Array; tag: Uint8Array; ciphertext: Uint8Array; version: number }> {
  // Generate nonce with collision safety (same function as encrypt)
  const { nonce, collisionDetected } = generateNonceWithSafety(
    nonceState.recentNonces
  );

  // Record nonce in recent nonces
  const updatedRecentNonces = [
    ...nonceState.recentNonces,
    nonce,
  ].slice(-RECENT_NONCE_COUNT);

  // Update persistence
  const newCounter = await incrementEncryptionCounter(nonceState.encryptionCounter);

  // Encrypt the DEK with the wrapping key
  const encryptResult = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv: nonce },
    wrappingKey,
    await crypto.subtle.exportKey("raw", DEK)
  );

  const tag = new Uint8Array(encryptResult.slice(encryptResult.byteLength - 16));
  const ciphertext = new Uint8Array(encryptResult.slice(0, encryptResult.byteLength - 16));

  return { nonce, tag, ciphertext, version: newCounter };
}

export async function unwrapDEK(
  wrapped: {
    nonce: Uint8Array;
    tag: Uint8Array;
    ciphertext: Uint8Array;
    version: number;
  },
  wrappingKey: CryptoKey
): Promise<CryptoKey> {
  // FIXED: Use crypto.subtle.decrypt() not encrypt()
  const result = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: wrapped.nonce },
    wrappingKey,
    wrapped.ciphertext.concat(wrapped.tag)
  );

  return crypto.subtle.importKey(
    "raw",
    new Uint8Array(result),
    "AES-GCM",
    false,
    ["encrypt", "decrypt"]
  );
}

export async function decryptPayload(
  key: CryptoKey,
  payload: {
    ciphertext: Uint8Array;
    tag: Uint8Array;
    nonce: Uint8Array;
  }
): Promise<string> {
  // Step 1: Verify nonce was previously seen (collision check conceptually)
  // In production: check against IndexedDB recentNonces

  // Step 2: Decrypt with AES-GCM
  const decryptResult = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: payload.nonce },
    key,
    payload.ciphertext.concat(payload.tag)
  );

  // Step 3: Convert to string (assuming UTF-8 plaintext)
  const decoder = new TextDecoder();
  return decoder.decode(decryptResult);
}

// Helper: derive MDK via PBKDF2
async function deriveMDK(
  masterPassword: string,
  salt: Uint8Array,
  iterations: number
): Promise<CryptoKey> {
  const importedKey = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(masterPassword),
    "PBKDF2",
    false,
    ["deriveKeys"]
  );

  return await crypto.subtle.deriveKey(
    { name: "PBKDF2", salt: salt, iterations, hash: "SHA-256" },
    importedKey,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"]
  );
}

// Helper: derive K_recovery via HKDF
async function deriveKRecovery(
  recoveryKeyBuffer: Uint8Array,
  salt: Uint8Array
): Promise<CryptoKey> {
  const importedKey = await crypto.subtle.importKey(
    "raw",
    recoveryKeyBuffer,
    "HKDF",
    false,
    ["deriveKeys"]
  );

  return await crypto.subtle.deriveKey(
    {
      name: "HKDF",
      hash: "SHA-256",
      salt: salt,
      info: new TextEncoder().encode("getitdone-recovery-v1"),
    },
    importedKey,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"]
  );
}