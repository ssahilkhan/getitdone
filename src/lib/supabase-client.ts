"use client";

import { createClient } from "@supabase/supabase-js";

// These are safe to expose in the browser - they are the anon key
// Never use service_role key in client code
export const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!
);