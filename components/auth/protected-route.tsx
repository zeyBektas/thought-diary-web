"use client";

import { Fragment, useEffect, type ReactNode } from "react";
import { usePathname, useRouter } from "next/navigation";

import { useAuth } from "./auth-provider";
import { isClient, isCounselorEligible, isPlatformAdmin } from "@/lib/auth/capabilities";

const capabilities = {
  CLIENT: isClient,
  COUNSELOR: isCounselorEligible,
  PLATFORM_ADMIN: isPlatformAdmin,
};

export function ProtectedRoute({ children, allowedRole }: {
  children: ReactNode;
  allowedRole?: keyof typeof capabilities;
}) {
  const { isAuthenticated, isLoading, currentUser, identityIssue, retryIdentity, sessionGeneration } = useAuth();
  const pathname = usePathname();
  const router = useRouter();

  useEffect(() => {
    if (!isLoading && !isAuthenticated) {
      router.replace(`/login?redirect=${encodeURIComponent(pathname)}`);
    }
  }, [isAuthenticated, isLoading, pathname, router]);

  if (isLoading || !isAuthenticated) {
    return (
      <main className="flex min-h-screen items-center justify-center px-6">
        <p className="text-sm text-muted-foreground">Checking your session...</p>
      </main>
    );
  }
  if (!currentUser) {
    const message = identityIssue === "forbidden" ? "Your identity could not be verified with the current permissions." :
      identityIssue === "conflict" ? "Your session changed. Check your identity again." :
      "We couldn't verify your session. Please try again.";
    return (
      <main className="flex min-h-screen flex-col items-center justify-center gap-3 px-6">
        <p role="status" className="text-sm text-muted-foreground">{message}</p>
        <button type="button" className="underline" onClick={() => void retryIdentity()}>Retry</button>
      </main>
    );
  }
  if (allowedRole && !capabilities[allowedRole](currentUser)) {
    return (
      <main className="flex min-h-screen items-center justify-center px-6">
        <p role="status" className="text-sm text-muted-foreground">You do not have access to this area.</p>
      </main>
    );
  }
  return <Fragment key={`${sessionGeneration}:${currentUser.userId}`}>{children}</Fragment>;
}
