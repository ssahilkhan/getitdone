"use client";

import { useEffect } from "react";
import { supabase } from "@/lib/supabase-client";
import { useRouter } from "next/navigation";

function DashboardLayout({ children }: { children: React.ReactNode }) {
  const router = useRouter();

  useEffect(() => {
    // Check if user is authenticated
    const { data, error } = supabase.auth.getSession();

    if (error) {
      router.replace("/login");
      return;
    }

    if (!data.session) {
      router.replace("/login");
    }
  }, [router]);

  return children;
}

export default DashboardLayout;