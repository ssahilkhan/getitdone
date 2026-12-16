"use client";

import { useEffect } from "react";
import { supabase } from "@/lib/supabase-client";
import { useNavigate } from "react-router-dom";

function DashboardLayout({ children }: { children: React.ReactNode }) {
  const navigate = useNavigate();

  useEffect(() => {
    // Check if user is authenticated
    const { data, error } = supabase.auth.getSession();

    if (error) {
      navigate("/login");
      return;
    }

    if (!data.session) {
      navigate("/login");
    }
  }, [navigate]);

  return children;
}

export default DashboardLayout;