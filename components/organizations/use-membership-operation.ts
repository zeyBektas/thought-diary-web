"use client";

import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { useAuth } from "@/components/auth/auth-provider";
import { isPlatformAdmin } from "@/lib/auth/capabilities";
import { getAccessToken, readVerifiedIdentity } from "@/lib/auth/session";

export type MembershipOperation = { signal: AbortSignal; current: () => boolean };

export function useMembershipOperation(platform: boolean, checkContext?: () => boolean) {
  const { currentUser, session, sessionGeneration, identityRevision } = useAuth();
  const userId = currentUser?.userId;
  const token = session?.accessToken;
  const request = useRef<AbortController | null>(null);
  const [pending, setPending] = useState(false);

  useLayoutEffect(() => () => {
    request.current?.abort();
    request.current = null;
  }, [userId, token, sessionGeneration, identityRevision, platform, checkContext]);

  const run = useCallback(async (task: (operation: MembershipOperation) => Promise<void>) => {
    if (request.current) return;
    const controller = new AbortController();
    const authorized = () => {
      const verified = readVerifiedIdentity();
      return !!userId && !!token && verified.currentUser?.userId === userId && verified.currentUser.status === "ACTIVE" &&
        verified.sessionGeneration === sessionGeneration && verified.identityRevision === identityRevision && getAccessToken() === token &&
        (!platform || isPlatformAdmin(verified.currentUser)) && (!checkContext || checkContext());
    };
    if (!authorized()) return;
    request.current = controller;
    setPending(true);
    try {
      await task({ signal: controller.signal, current: () => request.current === controller && authorized() });
    } finally {
      if (request.current === controller) {
        request.current = null;
        setPending(false);
      }
    }
  }, [userId, token, sessionGeneration, identityRevision, platform, checkContext]);

  return { run, pending };
}
