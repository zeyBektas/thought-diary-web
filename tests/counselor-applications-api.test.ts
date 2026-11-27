import { afterEach, expect, it, vi } from "vitest";

import {
  getCounselorApplication,
  resubmitCounselorApplication,
  submitCounselorApplication,
  updateCounselorProfile,
} from "@/lib/api/counselor-applications";
import { clearSession, saveSession } from "@/lib/auth/session";
import type { CounselorApplicationResponse } from "@/types/api";

afterEach(() => {
  clearSession(false);
  vi.unstubAllGlobals();
});

it("uses the four authenticated endpoints and preserves omission versus null", async () => {
  const profile = {
    id: "profile", userId: "applicant", professionalTitle: "Therapist", biography: null,
    createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z",
  };
  const rejected: CounselorApplicationResponse = { ...profile, approvalStatus: "REJECTED", rejectionReason: "Clarify the title." };
  const pending: CounselorApplicationResponse = { ...profile, approvalStatus: "PENDING" };
  const fetch = vi.fn()
    .mockResolvedValueOnce(Response.json(rejected))
    .mockResolvedValueOnce(Response.json(pending, { status: 201 }))
    .mockResolvedValueOnce(Response.json(pending))
    .mockResolvedValueOnce(Response.json(pending));
  vi.stubGlobal("fetch", fetch);
  saveSession({ accessToken: "synthetic", refreshToken: "synthetic" }, false);

  const result = await getCounselorApplication();
  expect(result.approvalStatus === "REJECTED" && result.rejectionReason).toBe("Clarify the title.");
  expect(await submitCounselorApplication({})).not.toHaveProperty("rejectionReason");
  expect(await updateCounselorProfile({ biography: null })).toEqual(pending);
  expect(await resubmitCounselorApplication({ professionalTitle: "Revised" })).toEqual(pending);

  expect(fetch.mock.calls.map(([url, init]) => [new URL(url).pathname, init.method ?? "GET", init.body])).toEqual([
    ["/counselor-applications/me", "GET", undefined],
    ["/counselor-applications", "POST", "{}"],
    ["/counselor-applications/me", "PATCH", '{"biography":null}'],
    ["/counselor-applications/me/resubmit", "POST", '{"professionalTitle":"Revised"}'],
  ]);
  for (const [, init] of fetch.mock.calls) expect(init.headers.get("Authorization")).toBe("Bearer synthetic");
  expect(fetch.mock.calls[0][1].cache).toBe("no-store");
});
