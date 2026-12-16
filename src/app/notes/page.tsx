"use client";

import { useEffect } from "react";
import { supabase } from "@/lib/supabase-client";
import { useNavigate } from "react-router-dom";

export default function DashboardPage() {
  const navigate = useNavigate();

  useEffect(() => {
    // Verify session on dashboard load
    const { data, error } = supabase.auth.getSession();

    if (error || !data.session) {
      navigate("/login");
    }
  }, [navigate]);

  return (
    <div className="min-h-screen bg-gray-50">
      <nav className="bg-white shadow-sm border-b border-gray-200">
        <div className="max-w-7xl mx-auto flex items-center justify-between px-6 py-4">
          <div className="flex items-center gap-3">
            <span className="text-xl font-bold text-indigo-600">getitdone</span>
          </div>
          <div className="flex items-center gap-3">
            <span className="text-sm text-gray-600">
              Welcome, {(navigator as any).user?.email || "User"}
            </span>
            <button
              onClick={() => supabase.auth.signOut()}
              className="hidden sm:flex items-center gap-2 px-3 py-1.5 text-sm font-medium text-indigo-600 underline hover:text-indigo-500"
            >
              Logout
            </button>
          </div>
        </div>
      </nav>

      <main className="max-w-7xl mx-auto py-6 px-6">
        <h1 className="mb-6 text-3xl font-bold text-gray-900">
          Your Personal Information Workspace
        </h1>
        <p className="text-gray-600 mb-8">
          Welcome to your personal information management workspace. Use the sidebar
          to capture notes, save links, and organize your information.
        </p>
        <div className="bg-white rounded-lg p-8 shadow-sm">
          <p className="text-gray-600">
            <strong>Note:</strong> This is the initial setup. Notes, projects, and
            full features will be available in subsequent milestones.
          </p>
        </div>
      </main>
    </div>
  );
}