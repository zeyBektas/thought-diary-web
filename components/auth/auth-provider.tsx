"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";

import { logout as logoutRequest } from "@/lib/api/auth";
import {
  clearSession,
  readSession,
  readVerifiedIdentity,
  reconcileSession,
  saveAuthResponse,
  SESSION_EXPIRED_EVENT,
  SESSION_UPDATED_EVENT,
  type AuthSession,
} from "@/lib/auth/session";
import type { AuthResponse, CurrentUserResponse } from "@/types/api";

interface AuthContextValue extends ReturnType<typeof readVerifiedIdentity> {
  session: AuthSession | null;
  isLoading: boolean;
  isAuthenticated: boolean;
  retryIdentity: typeof reconcileSession;
  signIn: (response: AuthResponse) => Promise<CurrentUserResponse | null>;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

function sessionSnapshot() {
  const session = readSession();
  return { session, ...readVerifiedIdentity() };
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [snapshot, setSnapshot] = useState<ReturnType<typeof sessionSnapshot> | null>(null);

  useEffect(() => {
    const sync = () => setSnapshot(sessionSnapshot());
    const verify = () => { void reconcileSession(); };
    const frame = window.requestAnimationFrame(() => {
      sync();
      verify();
    });
    window.addEventListener(SESSION_UPDATED_EVENT, sync);
    window.addEventListener(SESSION_EXPIRED_EVENT, sync);
    window.addEventListener("focus", verify);
    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener(SESSION_UPDATED_EVENT, sync);
      window.removeEventListener(SESSION_EXPIRED_EVENT, sync);
      window.removeEventListener("focus", verify);
    };
  }, []);

  const signIn = useCallback((response: AuthResponse) => {
    saveAuthResponse(response);
    return reconcileSession();
  }, []);

  const signOut = useCallback(async () => {
    const session = readSession();
    clearSession();
    if (session) {
      try {
        await logoutRequest(session.refreshToken);
      } catch {
        // Local credentials are cleared even if remote logout is unavailable.
      }
    }
  }, []);

  const value = useMemo<AuthContextValue>(() => {
    const session = snapshot?.session ?? null;
    const currentUser = snapshot?.currentUser ?? null;
    const identityIssue = snapshot?.identityIssue ?? null;
    return {
      session,
      currentUser,
      identityIssue,
      sessionGeneration: snapshot?.sessionGeneration ?? 0,
      identityRevision: snapshot?.identityRevision ?? 0,
      isLoading: snapshot === null || Boolean(session && !currentUser && !identityIssue),
      isAuthenticated: session !== null,
      retryIdentity: reconcileSession,
      signIn,
      signOut,
    };
  }, [snapshot, signIn, signOut]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) throw new Error("useAuth must be used within an AuthProvider");
  return context;
}
