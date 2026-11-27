"use client";

import { useCallback, useLayoutEffect, useRef } from "react";
import { useAuth } from "@/components/auth/auth-provider";
import { isPlatformAdmin } from "@/lib/auth/capabilities";
import { readVerifiedIdentity } from "@/lib/auth/session";

export function useReviewScope() {
  const { currentUser, sessionGeneration } = useAuth();
  const reviewerId = currentUser?.userId;
  const lifetime = useRef(0);
  useLayoutEffect(() => () => { lifetime.current += 1; }, []);

  return useCallback(() => {
    const started = lifetime.current;
    return () => {
      const identity = readVerifiedIdentity();
      return started === lifetime.current && identity.sessionGeneration === sessionGeneration &&
        identity.currentUser?.userId === reviewerId && isPlatformAdmin(identity.currentUser);
    };
  }, [reviewerId, sessionGeneration]);
}
