import { Suspense, type ReactNode } from "react";
import { ProtectedRoute } from "@/components/auth/protected-route";
import { DiaryLayout } from "@/components/diary/diary-layout";

export default function CounselorReviewLayout({ children }: { children: ReactNode }) {
  return (
    <ProtectedRoute allowedRole="PLATFORM_ADMIN">
      <DiaryLayout>
        <main className="mx-auto max-w-6xl px-4 py-8 sm:px-6">
          <Suspense fallback={<p role="status" className="text-sm text-muted-foreground">Loading counselor review...</p>}>
            {children}
          </Suspense>
        </main>
      </DiaryLayout>
    </ProtectedRoute>
  );
}
