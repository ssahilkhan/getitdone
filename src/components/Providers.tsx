"use client";

import type { ReactNode } from "react";
import { MasterPasswordProvider } from "@/hooks/use-master-password";

export function Providers({ children }: { children: ReactNode }) {
  return <MasterPasswordProvider>{children}</MasterPasswordProvider>;
}
