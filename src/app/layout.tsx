import type { Metadata } from "next";
import "./globals.css";
import { Providers } from "@/components/Providers";

export const metadata: Metadata = {
  title: "GetItDone",
  description: "Secure notes app with encryption, reminders, and Gmail integration",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en">
      <body className="min-h-screen bg-gray-50"><Providers>{children}</Providers></body>
    </html>
  );
}