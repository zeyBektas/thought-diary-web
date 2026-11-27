import type { Metadata } from "next";
import "./globals.css";
import { AuthProvider } from "@/components/auth/auth-provider";
import { OrganizationContextProvider } from "@/components/organizations/organization-context-provider";

export const metadata: Metadata = {
  title: "Thought Diary",
  description: "A calm space for reflective journaling.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body>
        <AuthProvider><OrganizationContextProvider>{children}</OrganizationContextProvider></AuthProvider>
      </body>
    </html>
  );
}
