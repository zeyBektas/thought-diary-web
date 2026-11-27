import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AuthProvider } from "@/components/auth/auth-provider";
import { ProtectedRoute } from "@/components/auth/protected-route";
import { getCurrentUser } from "@/lib/api/auth";
import { ApiError } from "@/lib/api/client";
import { getLoginRedirect } from "@/lib/auth/redirect";
import { clearSession } from "@/lib/auth/session";
import type { CurrentUserResponse } from "@/types/api";

const mocks = vi.hoisted(() => ({ router: { replace: vi.fn() } }));
vi.mock("next/navigation", () => ({ useRouter: () => mocks.router, usePathname: () => "/test" }));
vi.mock("@/lib/api/auth", () => ({ getCurrentUser: vi.fn(), logout: vi.fn(), refresh: vi.fn() }));

const current = vi.mocked(getCurrentUser);
const identity = (roles: CurrentUserResponse["roles"], counselorEligible = false): CurrentUserResponse => ({
  userId: "fixture", email: "fixture@example.test", username: null, phone: null,
  firstName: "Synthetic", lastName: "User", status: "ACTIVE", roles, counselorEligible, role: "COUNSELOR",
});

function cache(user = identity(["CLIENT", "COUNSELOR", "PLATFORM_ADMIN"], true)) {
  window.sessionStorage.setItem("thought-diary.auth-session", JSON.stringify({
    accessToken: "access", refreshToken: "refresh", currentUser: user,
  }));
}
afterEach(() => {
  cleanup();
  clearSession(false);
  current.mockReset();
  mocks.router.replace.mockReset();
});

describe("verified capability routes", () => {
  it("allows both client and counselor routes for a verified dual-role user", async () => {
    cache();
    current.mockResolvedValueOnce(identity(["CLIENT", "COUNSELOR"], true));
    render(<AuthProvider>
      <ProtectedRoute allowedRole="CLIENT"><h1>Client area</h1></ProtectedRoute>
      <ProtectedRoute allowedRole="COUNSELOR"><h1>Counselor area</h1></ProtectedRoute>
    </AuthProvider>);
    expect(screen.queryByText("Counselor area")).toBeNull();
    expect(await screen.findByText("Client area")).toBeTruthy();
    expect(screen.getByText("Counselor area")).toBeTruthy();
    expect(current).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["COUNSELOR", identity(["COUNSELOR"])],
    ["PLATFORM_ADMIN", identity(["ADMIN"])],
  ] as const)("denies a verified user without %s capability without logging out", async (allowedRole, user) => {
    cache();
    current.mockResolvedValueOnce(user);
    render(<AuthProvider><ProtectedRoute allowedRole={allowedRole}>Protected content</ProtectedRoute></AuthProvider>);
    expect(await screen.findByText("You do not have access to this area.")).toBeTruthy();
    expect(screen.queryByText("Protected content")).toBeNull();
    expect(mocks.router.replace).not.toHaveBeenCalled();
    expect(window.sessionStorage.getItem("thought-diary.auth-session")).not.toBeNull();
  });

  it("allows the exact verified Platform Admin role", async () => {
    cache();
    current.mockResolvedValueOnce(identity(["PLATFORM_ADMIN"]));
    render(<AuthProvider><ProtectedRoute allowedRole="PLATFORM_ADMIN">Platform administration</ProtectedRoute></AuthProvider>);
    expect(await screen.findByText("Platform administration")).toBeTruthy();
  });

  it("withholds an ordinary protected owner page when verification is unavailable", async () => {
    cache();
    current.mockRejectedValueOnce(new ApiError("Unavailable", 503));
    render(<AuthProvider><ProtectedRoute>Owner diary</ProtectedRoute></AuthProvider>);
    expect(await screen.findByRole("button", { name: "Retry" })).toBeTruthy();
    expect(screen.queryByText("Owner diary")).toBeNull();
    expect(mocks.router.replace).not.toHaveBeenCalled();
    expect(window.sessionStorage.getItem("thought-diary.auth-session")).not.toBeNull();
  });
});

describe("login destination", () => {
  it("keeps a verified dual-role user on the general dashboard by default", () => {
    const user = identity(["CLIENT", "COUNSELOR"], true);
    expect(getLoginRedirect(null, user)).toBe("/dashboard");
    expect(getLoginRedirect("/counselor/diaries?filter=recent", user)).toBe("/counselor/diaries?filter=recent");
  });
  it("does not send an ineligible counselor or legacy administrator to a denied area", () => {
    expect(getLoginRedirect("/counselor/dashboard", identity(["COUNSELOR"]))).toBe("/dashboard");
    expect(getLoginRedirect("/admin", identity(["ADMIN"]))).toBe("/dashboard");
  });
  it.each(["//external.example", "https://external.example", "/\\external.example", "/diaries/..//external.example"])("rejects unsafe redirect %s", value => {
    expect(getLoginRedirect(value, identity(["CLIENT"]))).toBe("/dashboard");
  });
});
