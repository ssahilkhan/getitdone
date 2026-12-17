"use client";

import { useEffect } from "react";
import { supabase } from "@/lib/supabase-client";
import { useRouter } from "next/navigation";

export default function AuthCallback() {
  const router = useRouter();

  useEffect(() => {
    const handleCallback = async () => {
      // Handle the OAuth callback
      // Supabase will redirect here after Google auth completes
      const { data, error } = await supabase.auth.getSession();

      if (error) {
        // There was an error, maybe the user denied permission
        // Redirect back to login or show error
        router.replace("/login");
        return;
      }

      // Check if we have a session
      if (data.session) {
        // User is signed in, redirect to dashboard
        router.replace("/notes");
      } else {
        // No session - redirect to login
        router.replace("/login");
      }
    };

    handleCallback();
  }, [router]);

  // Return loading UI while callback processes
  return null;
}