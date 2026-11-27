import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/client";
import { getCurrentUser, refresh } from "@/lib/api/auth";
import { clearSession, readSession, readVerifiedIdentity, reconcileSession, refreshSession, saveAuthResponse } from "@/lib/auth/session";
import type { AuthResponse, CurrentUserResponse } from "@/types/api";

vi.mock("@/lib/api/auth", () => ({ getCurrentUser: vi.fn(), refresh: vi.fn() }));

const current = vi.mocked(getCurrentUser);
const rotate = vi.mocked(refresh);
const key = "thought-diary.auth-session";
const identity = (id: string, roles: CurrentUserResponse["roles"] = ["CLIENT"], counselorEligible = false): CurrentUserResponse => ({
  userId: id, email: id + "@example.test", username: null, phone: null,
  firstName: "Synthetic", lastName: "User", status: "ACTIVE", roles, counselorEligible, role: "CLIENT",
});
const credentials = (id: string): AuthResponse => ({
  accessToken: "access-" + id,
  refreshToken: "refresh-" + id,
  user: { id, email: id + "@example.test", username: null, phone: null,
    firstName: "Synthetic", lastName: "User", status: "ACTIVE", role: { id: "legacy", code: "COUNSELOR" } },
});
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}

beforeEach(() => {
  clearSession(false);
  current.mockReset();
  rotate.mockReset();
});

describe("current identity reconciliation", () => {
  it("restores tokens without granting cached roles or requiring a cached user", async () => {
    const { accessToken, refreshToken } = credentials("a");
    window.sessionStorage.setItem(key, JSON.stringify({
      accessToken, refreshToken, currentUser: identity("a", ["COUNSELOR", "PLATFORM_ADMIN"], true),
    }));
    expect(readVerifiedIdentity().currentUser).toBeNull();
    current.mockResolvedValueOnce(identity("a"));
    expect(await reconcileSession()).toEqual(identity("a"));
    expect(current).toHaveBeenCalledExactlyOnceWith(accessToken);
    expect(readSession()?.currentUser?.roles).toEqual(["CLIENT"]);
  });

  it("coalesces overlapping identity checks and observes eligibility changes", async () => {
    saveAuthResponse(credentials("a"));
    const pending = deferred<CurrentUserResponse>();
    current.mockReturnValueOnce(pending.promise);
    const first = reconcileSession();
    expect(reconcileSession()).toBe(first);
    pending.resolve(identity("a", ["CLIENT", "COUNSELOR"], true));
    expect(await first).toMatchObject({ counselorEligible: true });
    current.mockResolvedValueOnce(identity("a", ["CLIENT", "COUNSELOR"], false));
    expect(await reconcileSession()).toMatchObject({ counselorEligible: false });
    expect(current).toHaveBeenCalledTimes(2);
  });

  it("discards identity that arrives after logout", async () => {
    saveAuthResponse(credentials("a"));
    const pending = deferred<CurrentUserResponse>();
    current.mockReturnValueOnce(pending.promise);
    const first = reconcileSession();
    clearSession();
    pending.resolve(identity("a"));
    expect(await first).toBeNull();
    expect(readSession()).toBeNull();
    expect(readVerifiedIdentity().currentUser).toBeNull();
  });

  it("discards a prior account response after a newer login", async () => {
    saveAuthResponse(credentials("a"));
    const pending = deferred<CurrentUserResponse>();
    current.mockReturnValueOnce(pending.promise);
    const first = reconcileSession();
    saveAuthResponse(credentials("b"));
    current.mockResolvedValueOnce(identity("b"));
    expect(await reconcileSession()).toEqual(identity("b"));
    pending.resolve(identity("a", ["PLATFORM_ADMIN"]));
    expect(await first).toBeNull();
    expect(readSession()?.currentUser).toEqual(identity("b"));
    expect(readVerifiedIdentity().currentUser).toEqual(identity("b"));
  });

  it("reconciles the rotated session and coalesces concurrent refreshes", async () => {
    saveAuthResponse(credentials("a"));
    current.mockResolvedValueOnce(identity("a", ["COUNSELOR"], true));
    await reconcileSession();
    rotate.mockResolvedValueOnce({ accessToken: "new-access", refreshToken: "new-refresh" });
    current.mockResolvedValueOnce(identity("a"));
    const first = refreshSession();
    expect(refreshSession()).toBe(first);
    expect(await first).toMatchObject({ refreshToken: "new-refresh", currentUser: identity("a") });
    expect(rotate).toHaveBeenCalledExactlyOnceWith("refresh-a");
    expect(current).toHaveBeenLastCalledWith("new-access");
    expect(readVerifiedIdentity().currentUser).toEqual(identity("a"));
  });

  it("invalidates after an unauthorized rotated token without looping", async () => {
    saveAuthResponse(credentials("a"));
    rotate.mockResolvedValueOnce({ accessToken: "new-access", refreshToken: "new-refresh" });
    current.mockRejectedValue(new ApiError("Unauthorized", 401));
    expect(await reconcileSession()).toBeNull();
    expect(readSession()).toBeNull();
    expect(rotate).toHaveBeenCalledTimes(1);
    expect(current).toHaveBeenCalledTimes(2);
  });

  it("retains rotated credentials but withholds identity until a transient verification failure recovers", async () => {
    saveAuthResponse(credentials("a"));
    current.mockResolvedValueOnce(identity("a", ["COUNSELOR"], true));
    await reconcileSession();
    rotate.mockResolvedValueOnce({ accessToken: "new-access", refreshToken: "new-refresh" });
    current.mockRejectedValueOnce(new ApiError("Unavailable", 503));
    expect(await refreshSession()).toBeNull();
    expect(readSession()).toMatchObject({ accessToken: "new-access", refreshToken: "new-refresh" });
    expect(readVerifiedIdentity()).toMatchObject({ currentUser: null, identityIssue: "unavailable" });
    current.mockResolvedValueOnce(identity("a"));
    expect(await reconcileSession()).toEqual(identity("a"));
    expect(current).toHaveBeenLastCalledWith("new-access");
    expect(rotate).toHaveBeenCalledTimes(1);
  });

  it.each([
    [403, "forbidden"], [409, "conflict"], [503, "unavailable"], [null, "unavailable"],
  ] as const)("preserves credentials and withholds identity on %s, then retries", async (status, issue) => {
    saveAuthResponse(credentials("a"));
    current.mockResolvedValueOnce(identity("a", ["COUNSELOR"], true));
    await reconcileSession();
    current.mockRejectedValueOnce(status === null ? new TypeError("Network error") : new ApiError("Identity error", status));
    expect(await reconcileSession()).toBeNull();
    expect(readSession()?.refreshToken).toBe("refresh-a");
    expect(readVerifiedIdentity()).toMatchObject({ currentUser: null, identityIssue: issue });
    current.mockResolvedValueOnce(identity("a"));
    expect(await reconcileSession()).toEqual(identity("a"));
    expect(readVerifiedIdentity().identityIssue).toBeNull();
    expect(rotate).not.toHaveBeenCalled();
  });

  it("keeps credentials but withholds identity if token rotation is temporarily unavailable", async () => {
    saveAuthResponse(credentials("a"));
    current.mockResolvedValueOnce(identity("a", ["COUNSELOR"], true));
    await reconcileSession();
    rotate.mockRejectedValueOnce(new ApiError("Unavailable", 503));
    expect(await refreshSession()).toBeNull();
    expect(readSession()?.refreshToken).toBe("refresh-a");
    expect(readVerifiedIdentity()).toMatchObject({ currentUser: null, identityIssue: "unavailable" });
  });
});
