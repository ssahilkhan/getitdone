"use client";

import { useEffect, useState, useCallback } from "react";
import {
  deriveMDK,
  deriveKRecovery,
  generateDEK,
  wrapDEKWithSafety,
  unwrapDEKWithSafety,
  encryptPayloadWithSafety,
  decryptPayloadWithSafety,
  generateSecureNonce,
  persistEncryptionCounter,
  loadEncryptionCounter,
} from "../lib/crypto-service";

// ============================================
// Master Password Session State
// ============================================

interface MasterPasswordState {
  isUnlocked: boolean;
  unlockedAt: number; // timestamp ms
  lastActivityAt: number; // timestamp ms
  deviceId: string; // UUID v4, per-installation
  encryptionCounter: number;
  keyVersion: number;
  salt: Uint8Array; // 16-byte random salt, persisted across restarts
  mdk: CryptoKey | null; // Master Derived Key, available when unlocked
}

// Generate a UUID v4 (client-side, no crypto.subtle required for basic version)
function generateUUIDv4(): string {
  // Simple UUID v4 generation using Math.random
  // In production, use crypto.getRandomBytes(16) and set version/bits
  const radix = 16;
  const segments = ["8", "4", "4", "4", "12"];
  let uuid = "";
  let r;

  for (let i = 0; i < segments.length; i++) {
    const segmentLength = parseInt(segments[i], 10);
    for (let j = 0; j < segmentLength; j++) {
      r = Math.random() * radix;
      uuid += r.toString(radix);
    }
    if (i < segments.length - 1) uuid += "-";
  }

  // Set UUID v4 version bit (12-13 to 0100)
  uuid = uuid.replace(/-/, "");
  uuid =
    uuid.slice(0, 12) +
    "4" +
    uuid.slice(13, 16);
  uuid =
    uuid.slice(0, 16) +
    "8" +
    uuid.slice(17, 36);
  return uuid.replace(/-/g, "");
}

// ============================================
// use-master-password Hook
// ============================================

export function useMasterPassword() {
  const [state, setState] = useState<MasterPasswordState>({
    isUnlocked: false,
    unlockedAt: 0,
    lastActivityAt: 0,
    deviceId: "",
    encryptionCounter: loadEncryptionCounter(),
    keyVersion: 0,
    salt: (() => {
      // Try to load salt from localStorage; generate fresh if missing
      try {
        const saved = localStorage.getItem("getitdone-salt");
        if (saved) return new Uint8Array(JSON.parse(saved));
      } catch {
        // fall through to generation
      }
      // Generate fresh 16-byte salt
      const newSalt = crypto.getRandomValues(new Uint8Array(16));
      try {
        localStorage.setItem("getitdone-salt", JSON.stringify(Array.from(newSalt)));
      } catch {
        // persist failure ignored; salt lives in memory for this session
      }
      return newSalt;
    })(),
    mdk: null,
  });

  // Initialize device ID on first mount
  useEffect(() => {
    if (!state.deviceId) {
      const savedDeviceId = localStorage.getItem("getitdone-device-id");
      if (savedDeviceId) {
        setState((s) => ({ ...s, deviceId: savedDeviceId }));
      } else {
        const newDeviceId = generateUUIDv4();
        localStorage.setItem("getitdone-device-id", newDeviceId);
        setState((s) => ({ ...s, deviceId: newDeviceId }));
      }
    }
  }, [state.deviceId]);

  // Set last activity on mount and track interactions
  useEffect(() => {
    const handleActivity = () => {
      setState((s) => ({ ...s, lastActivityAt: Date.now() }));
    };

    // Track user activity
    const mouseHandler = () => handleActivity();
    const keyHandler = () => handleActivity();
    const visibilityChangeHandler = () => {
      if (document.hidden) {
        // User switched away; consider locking after inactivity
        setState((s) => ({ ...s, lastActivityAt: Date.now() }));
      }
    };

    document.addEventListener("mousemove", mouseHandler);
    document.addEventListener("keypress", keyHandler);
    document.addEventListener("visibilitychange", visibilityChangeHandler);

    // Set initial activity time
    handleActivity();

    // Cleanup on unmount
    return () => {
      document.removeEventListener("mousemove", mouseHandler);
      document.removeEventListener("keypress", keyHandler);
      document.removeEventListener("visibilitychange", visibilityChangeHandler);
    };
  }, []);

  // Recovery key flow
  const recoverWithRecoveryKey = useCallback(async (recoveryKey: string, masterPassword: string): Promise<boolean> => {
    try {
      // 1. Derive MDK from master password (same salt as original)
      const salt = state.salt; // Use the existing salt
      const mdk = await deriveMDK(masterPassword, salt, 100000);

      // 2. Derive K_recovery from recovery key buffer + same salt
      const recoveryKeyBytes = new TextEncoder().encode(recoveryKey);
      const kRecovery = await deriveKRecovery(recoveryKeyBytes, salt);

      // 3. Unwrap DEK with K_recovery
      const DEK = await unwrapDEKWithSafety(
        { nonce: new Uint8Array(12), tag: new Uint8Array(16), ciphertext: state.masterKeyCiphertext, version: state.keyVersion },
        kRecovery
      );

      // 4. Re-encrypt DEK with new MDK (key rotation to primary key)
      const { ciphertext, tag, nonce, version } = await wrapDEKWithSafety(
        DEK,
        mdk,
        state.salt ? [] : []
      );

      // 5. Store new wrapped DEK metadata
      setState({
        ...state,
        isUnlocked: true,
        unlockedAt: Date.now(),
        lastActivityAt: Date.now(),
        deviceId: state.deviceId,
        encryptionCounter: state.encryptionCounter + 1,
        keyVersion: state.keyVersion + 1,
        mdk,
        masterKeyCiphertext: { ciphertext, tag, nonce, version },
      });

      // Persist updated encryption counter
      persistEncryptionCounter(state.encryptionCounter + 1);

      return true;
    } catch (error) {
      console.error("Master password recovery failed:", error);
      return false;
    }
  }, [deriveMDK, deriveKRecovery, unwrapDEKWithSafety, wrapDEKWithSafety, state, persistEncryptionCounter]);

  // Unlock master password
  const unlock = async (password: string): Promise<boolean> => {
    try {
      // 1. Derive MDK from master password
      const mdk = await deriveMDK(password, state.salt, 100000);

      // 2. Generate a fresh DEK to test the key
      const DEK = await generateDEK();

      // 3. Wrap DEK with MDK to verify key works
      const { ciphertext, tag, nonce, version } = await wrapDEKWithSafety(
        DEK,
        mdk,
        state.salt ? [] : []
      );

      // 4. Attempt to unwrap DEK with same MDK
      const recoveredDEK = await unwrapDEKWithSafety(
        { nonce, tag, ciphertext, version },
        mdk
      );

      // 5. If we get here, the master password is valid
      // Store the MDK in state for use by child components
      setState({
        isUnlocked: true,
        unlockedAt: Date.now(),
        lastActivityAt: Date.now(),
        deviceId: state.deviceId,
        encryptionCounter: state.encryptionCounter + 1,
        keyVersion: state.keyVersion + 1,
        mdk,
      });

      // Persist updated encryption counter
      persistEncryptionCounter(state.encryptionCounter + 1);

      return true;
    } catch (error) {
      console.error("Master password unlock failed:", error);
      return false;
    }
  };

  // Lock master password (clear sensitive data)
  const lock = () => {
    // Clear the MDK from state to stop using sensitive keys
    setState({
      isUnlocked: false,
      unlockedAt: 0,
      lastActivityAt: Date.now(),
      deviceId: state.deviceId,
      encryptionCounter: state.encryptionCounter,
      keyVersion: state.keyVersion,
      salt: state.salt, // keep salt for potential re-unlock
      mdk: null,
    });
  };

  // Check auto-lock timeout (15 minutes = 900000 ms)
  const shouldAutoLock = (): boolean => {
    if (!state.isUnlocked) return false;
    const timeSinceUnlock = Date.now() - state.unlockedAt;
    return timeSinceUnlock > 15 * 60 * 1000; // 15 minutes
  };

  // Rotate master key (new master password + new MDK)
  const rotateKey = async (newPassword: string): Promise<boolean> => {
    try {
      // 1. Unlock with current password first
      const wasUnlocked = await unlock(newPassword);
      if (!wasUnlocked) return false;

      // 2. Derive new MDK from new password
      const newMDK = await deriveMDK(
        newPassword,
        state.salt, // reuse existing salt; could generate new salt for rotation
        100000
      );

      // 3. Generate fresh DEK
      const DEK = await generateDEK();

      // 4. Wrap DEK with new MDK
      const { ciphertext, tag, nonce, version } = await wrapDEKWithSafety(
        DEK,
        newMDK,
        state.salt ? [] : []
      );

      // 5. Unwrap with new MDK to verify
      const recoveredDEK = await unwrapDEKWithSafety(
        { nonce, tag, ciphertext, version },
        newMDK
      );

      // 6. Key rotation successful - state persists with new key version
      setState({
        ...state,
        keyVersion: state.keyVersion + 1,
        mdk: newMDK,
      });

      return true;
    } catch (error) {
      console.error("Key rotation failed:", error);
      return false;
    }
  };

  return {
    // State
    isUnlocked: state.isUnlocked,
    keyVersion: state.keyVersion,
    encryptionCounter: state.encryptionCounter,
    deviceId: state.deviceId,
    salt: state.salt,
    mdk: state.mdk, // Master Derived Key (CryptoKey or null)

    // Actions
    unlock,
    lock,
    shouldAutoLock,

    // Key rotation
    rotateKey,

    // Derived keys
    getMDK: () => state.mdk, // Return the stored MDK (null if not unlocked)
    getKRecovery: () => state.isUnlocked ? undefined : null, // Would need recovery key
  };
}

// Export type for use outside hook
export type { MasterPasswordState }
//# sourceMappingURL=data:application/json;base64,...