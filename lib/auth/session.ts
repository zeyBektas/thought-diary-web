import type { ApiUser, AuthResponse, CurrentUserResponse } from "@/types/api";
import { getCurrentUser, refresh } from "@/lib/api/auth";
import { ApiError } from "@/lib/api/client";

const STORAGE_KEY = "thought-diary.auth-session";
let sessionGeneration = 0;
let identityRevision = 0;
export const SESSION_UPDATED_EVENT = "thought-diary:session-updated";
export const SESSION_EXPIRED_EVENT = "thought-diary:session-expired";

export interface AuthSession {
  accessToken: string;
  refreshToken: string;
  user?: ApiUser;
  currentUser?: CurrentUserResponse;
}

type IdentityIssue = "forbidden" | "conflict" | "unavailable";
type SessionScope = Pick<AuthSession, "accessToken" | "refreshToken"> & {
  generation: number;
};

let verified: { scope: SessionScope; user: CurrentUserResponse } | null = null;
let issue: IdentityIssue | null = null;
let identityRequest: { scope: SessionScope; promise: Promise<CurrentUserResponse | null> } | null = null;
let refreshRequest: { generation: number; promise: Promise<AuthSession | null> } | null = null;

function canUseStorage() {
  return typeof window !== "undefined" && "sessionStorage" in window;
}

function notify(eventName: string) {
  if (typeof window !== "undefined") window.dispatchEvent(new Event(eventName));
}

export function readSession(): AuthSession | null {
  if (!canUseStorage()) return null;

  try {
    const stored = window.sessionStorage.getItem(STORAGE_KEY);
    if (!stored) return null;
    const value = JSON.parse(stored) as Partial<AuthSession>;
    if (typeof value.accessToken !== "string" || !value.accessToken ||
        typeof value.refreshToken !== "string" || !value.refreshToken) {
      clearSession(false);
      return null;
    }
    return value as AuthSession;
  } catch {
    clearSession(false);
    return null;
  }
}

export function saveSession(session: AuthSession, publish = true) {
  if (canUseStorage()) {
    window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(session));
    if (publish) notify(SESSION_UPDATED_EVENT);
  }
  return session;
}

export function saveAuthResponse(response: AuthResponse) {
  sessionGeneration += 1;
  verified = null;
  issue = null;
  return saveSession({
    accessToken: response.accessToken,
    refreshToken: response.refreshToken,
    user: response.user,
  });
}

export function getAccessToken() {
  return readSession()?.accessToken;
}

export function clearSession(notifyExpiry = true) {
  sessionGeneration += 1;
  verified = null;
  issue = null;
  if (canUseStorage()) window.sessionStorage.removeItem(STORAGE_KEY);
  if (notifyExpiry) notify(SESSION_EXPIRED_EVENT);
}

export function getSessionGeneration() {
  return sessionGeneration;
}

function scopeFor(session: AuthSession): SessionScope {
  return { generation: sessionGeneration, accessToken: session.accessToken, refreshToken: session.refreshToken };
}

function sameScope(left: SessionScope, right: SessionScope) {
  return left.generation === right.generation &&
    left.accessToken === right.accessToken && left.refreshToken === right.refreshToken;
}

function isCurrent(scope: SessionScope) {
  const session = readSession();
  return session !== null && sameScope(scope, scopeFor(session));
}

export function readVerifiedIdentity() {
  return {
    currentUser: verified && isCurrent(verified.scope) ? verified.user : null,
    identityIssue: issue,
    sessionGeneration,
    identityRevision,
  };
}

function recordFailure(error: unknown, scope: SessionScope) {
  if (!isCurrent(scope)) return;
  if (error instanceof ApiError && error.status === 401) {
    clearSession();
    return;
  }
  verified = null;
  issue = error instanceof ApiError && error.status === 403 ? "forbidden" :
    error instanceof ApiError && error.status === 409 ? "conflict" : "unavailable";
  notify(SESSION_UPDATED_EVENT);
}

function checkIdentity(session: AuthSession, scope: SessionScope, canRefresh: boolean) {
  if (identityRequest && sameScope(identityRequest.scope, scope)) return identityRequest.promise;

  const revision = identityRevision;
  const canPublish = () => revision === identityRevision && isCurrent(scope);
  const promise = (async () => {
    try {
      const user = await getCurrentUser(session.accessToken);
      if (!canPublish()) return null;
      if (typeof user?.userId !== "string" || !user.userId || user.status !== "ACTIVE" ||
          !Array.isArray(user.roles) || typeof user.counselorEligible !== "boolean") {
        throw new Error("Invalid current identity response");
      }
      verified = { scope, user };
      issue = null;
      saveSession({ ...session, currentUser: user });
      return user;
    } catch (error) {
      if (!canPublish()) return null;
      if (canRefresh && error instanceof ApiError && error.status === 401) {
        await refreshSession();
        return revision === identityRevision && scope.generation === sessionGeneration
          ? readVerifiedIdentity().currentUser
          : null;
      }
      recordFailure(error, scope);
      return null;
    }
  })().finally(() => {
    if (identityRequest?.promise === promise) identityRequest = null;
  });

  identityRequest = { scope, promise };
  return promise;
}

export function reconcileSession({ fresh = false }: { fresh?: boolean } = {}): Promise<CurrentUserResponse | null> {
  const session = readSession();
  if (!session) return Promise.resolve(null);
  if (fresh) {
    const generation = sessionGeneration;
    const rotation = refreshRequest?.generation === generation ? refreshRequest.promise : null;
    // Results started before a confirmed mutation cannot verify the new identity state.
    identityRevision += 1;
    identityRequest = null;
    verified = null;
    issue = null;
    notify(SESSION_UPDATED_EVENT);
    if (rotation) {
      return rotation.then(() => generation === sessionGeneration ? reconcileSession() : null);
    }
  }
  return checkIdentity(session, scopeFor(session), true);
}

export function refreshSession() {
  if (refreshRequest?.generation === sessionGeneration) return refreshRequest.promise;

  const session = readSession();
  if (!session) return Promise.resolve(null);

  const scope = scopeFor(session);
  const promise = (async () => {
    let tokens: Awaited<ReturnType<typeof refresh>>;
    try {
      tokens = await refresh(session.refreshToken);
    } catch (error) {
      recordFailure(error, scope);
      return null;
    }
    if (!isCurrent(scope)) return null;
    const rotated = saveSession({ ...session, ...tokens, currentUser: undefined }, false);
    const rotatedScope = scopeFor(rotated);
    // An invalid rotated token is terminal. Do not recurse into refresh again.
    const user = await checkIdentity(rotated, rotatedScope, false);
    return user && isCurrent(rotatedScope) ? readSession() : null;
  })().finally(() => {
    if (refreshRequest?.promise === promise) refreshRequest = null;
  });

  refreshRequest = { generation: scope.generation, promise };
  return promise;
}
