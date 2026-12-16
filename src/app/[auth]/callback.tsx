"use client";

import { useEffect } from "react";
import { supabase } from "@/lib/supabase-client";
import { useNavigate } from "react-router-dom";

export default function AuthCallback() {
  useEffect(() => {
    // Handle the OAuth callback
    // Supabase will redirect here after Google auth completes
    const { data, error } = supabase.auth.getSession();

    if (error) {
      // There was an error, maybe the user denied permission
      // Redirect back to login or show error
      const navigate = useNavigate();
      navigate("/login");
      return;
    }

    // Check if we have a session
    if (data.session) {
      // User is signed in, redirect to dashboard
      const navigate = useNavigate();
      navigate("/");
    } else {
      // No session - redirect to login
      const navigate = useNavigate();
      navigate("/login");
    }
  }, []);

  // Return loading UI while callback processes
  return null;
}