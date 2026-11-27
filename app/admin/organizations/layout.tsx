import type { ReactNode } from "react";
import { ProtectedRoute } from "@/components/auth/protected-route";
import { DiaryLayout } from "@/components/diary/diary-layout";

export default function OrganizationAdminLayout({ children }: { children: ReactNode }) {
  return (
    <ProtectedRoute allowedRole="PLATFORM_ADMIN">
      <DiaryLayout>
        <main className="mx-auto max-w-6xl px-4 py-8 sm:px-6">{children}</main>
      </DiaryLayout>
    </ProtectedRoute>
  );
}
