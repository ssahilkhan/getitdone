"use client";

import { useState, useEffect } from "react";
import { supabase } from "@/lib/supabase-client";
import { useRouter } from "next/navigation";

export default function LoginPage() {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const router = useRouter();

  const signInWithGoogle = async () => {
    setLoading(true);
    setError(null);

    try {
      // No redirect - we'll handle it with navigate
      const { error: signInError } = await supabase.auth.signInWithOAuth({
        provider: "google",
        options: {
          // Redirect to the current page after auth
          // supabase will handle the callback
        },
      });

      if (signInError) throw signInError;

      // This will redirect to the Google OAuth page
      // The user will be redirected back to /auth/callback
    } catch (err: any) {
      setError(err.message || "Sign in failed");
      setLoading(false);
    }
  };

  // Check current session on page load
  useEffect(() => {
    getSession();
  }, []);

  const getSession = async () => {
    const { data, error: fetchError } = await supabase.auth.getSession();

    if (fetchError) {
      setError(fetchError.message);
      return;
    }

    if (data.session) {
      // User is already signed in, redirect to dashboard
      router.push("/notes");
    }
  };

  if (loading || error) {
    return (
      <div className="min-h-screen flex items-center justify-center p-4">
        {loading && <p className="animate-spin">Signing in...</p>}
        {error && <p className="text-red-600">{error}</p>}
      </div>
    );
  }

  return (
    <min-h-screen bg-gray-50 flex items-center justify-center p-4>
      <div className="max-w-md w-full space-y-8">
        <div />
        <h2 className="mt-6 text-2xl font-bold tracking-tight text-gray-900">
          Sign in to getitdone
        </h2>

        <p className="mt-2 text-sm text-gray-600">
          Manage your personal information securely
        </p>

        <div className="mt-8">
          <button
            onClick={signInWithGoogle}
            disabled={loading}
            className="w-full flex justify-center py-2 px-4 border border-transparent rounded-md shadow-sm text-lg font-medium text-white bg-indigo-600 hover:bg-indigo-700 focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:ring-offset-2 disabled:opacity-50 disabled:pointer-events-none"
          >
            {loading ? "Signing in..." : "Continue with Google"}
          </button>
        </div>

        {error && (
          <p className="mt-4 text-sm text-red-600">{error}</p>
        )}

        <p className="mt-6 text-xs text-gray-500">
          By signing in, you agree to our <a href="#" className="underline text-indigo-600">Terms</a> and <a href="#" className="underline text-indigo-600">Privacy Policy</a>.
        </p>
      </div>
    </min-h-screen>
  );
}