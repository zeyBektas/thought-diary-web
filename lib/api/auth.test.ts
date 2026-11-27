import { beforeEach, describe, expect, it, vi } from "vitest";
import { getCurrentUser } from "./auth";
import { apiFetch } from "./client";

vi.mock("./client", () => ({ apiFetch: vi.fn() }));

const request = vi.mocked(apiFetch);

describe("getCurrentUser", () => {
  beforeEach(() => {
    request.mockReset();
  });

  it("requests current identity with the supplied bearer credential", async () => {
    const identity = { userId: "fixture", roles: ["CLIENT", "COUNSELOR"], counselorEligible: true };
    request.mockResolvedValue(identity);

    await expect(getCurrentUser("synthetic-access")).resolves.toBe(identity);
    expect(request).toHaveBeenCalledExactlyOnceWith("/auth/me", { accessToken: "synthetic-access", cache: "no-store" });
  });

  it.each([401, 403, 409, 503])("passes %i back to the reconciliation caller without retrying", async (status) => {
    const failure = Object.assign(new Error("Identity request failed"), { status });
    request.mockRejectedValue(failure);

    await expect(getCurrentUser("synthetic-access")).rejects.toBe(failure);
    expect(request).toHaveBeenCalledTimes(1);
  });
});
