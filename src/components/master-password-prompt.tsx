"use client";

import { useState } from "react";
import { useMasterPassword } from "../hooks/use-master-password";

export default function MasterPasswordPrompt() {
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const { isUnlocked, lock, shouldAutoLock, rotateKey } = useMasterPassword();

  // Check if we need to prompt for master password
  const needsUnlock = !isUnlocked && !shouldAutoLock();

  // Auto-lock check (debounced)
  const autoLockTimeout = setTimeout(() => {
    if (isUnlocked && shouldAutoLock()) {
      lock();
    }
  }, 14 * 60 * 1000); // 14 minutes; lock at 15 min mark

  useEffect(() => {
    return () => clearTimeout(autoLockTimeout);
  }, [isUnlocked]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsLoading(true);
    setError(null);

    const success = await useMasterPassword().unlock(password);

    if (success) {
      // Navigate away or show success
      setPassword("");
      setIsLoading(false);
    } else {
      setError("Unable to unlock your data. Check your master password and try again.");
      setIsLoading(false);
    }
  };

  // If already unlocked, don't show prompt
  if (isUnlocked) {
    return null;
  }

  return (
    <div className="min-h-screen bg-gray-950 text-white flex items-center justify-center p-8">
      <div className="max-w-md w-full space-y-6 p-8 bg-gray-900 rounded-lg shadow-xl">
        <div />
        <h2 className="text-xl font-bold text-center text-white">Secure Personal Workspace</h2>

        <p className="text-gray-300 text-center">
          Enter your master password to access your encrypted personal information.
        </p>

        {error && (
          <div className="bg-red-500 text-white p-3 rounded-md text-center">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label className="block text-sm font-medium text-white mb-2">
              Master Password
            </label>
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              disabled={isLoading}
              required
              className="w-full px-4 py-2 bg-gray-800 text-white border border-gray-600 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>

          <div>
            <button
              type="submit"
              disabled={isLoading}
              className="w-full py-3 bg-blue-600 text-white font-medium rounded-md hover:bg-blue-700 transition-colors">
              {isLoading ? "Unlocking..." : "Unlock Workspace"}
            </button>
          </div>
        </form>

        <p className="text-sm text-gray-400 text-center">
          <a href="#" className="underline text-gray-300">
            Forgot master password?{" "}
            <span className="font-medium text-blue-400">
              Recovery key required for device migration.
            </span>
          </a>
        </p>
      </div>
    </div>
  );
}