"use client";

import { createBrowserClient } from "@supabase/ssr";

// Placeholders keep prerendering/builds from crashing when the env vars are not set;
// real requests simply fail until NEXT_PUBLIC_SUPABASE_URL / _PUBLISHABLE_KEY are configured.
const url = process.env.NEXT_PUBLIC_SUPABASE_URL || "http://localhost:54321";
const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || "missing-publishable-key";

export const isSupabaseEnvConfigured = Boolean(
  process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY
);

export const supabase = createBrowserClient(url, key);
