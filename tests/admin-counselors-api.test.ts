import { afterEach, expect, it, vi } from "vitest";
import {
  approveCounselor, getCounselorReview, getCounselorReviewHistory, listCounselorReviews,
  rejectCounselor, reinstateCounselor, suspendCounselor,
} from "@/lib/api/admin-counselors";
import { clearSession, saveSession } from "@/lib/auth/session";
import { counselorDecisionReasonSchema } from "@/schemas/counselor-profile";

const id = "7256a9df-9111-44d3-81dc-c1939a99b152";
const mine = "/admin/counselors/" + id;
const profile = { id, userId: "different-user-id", biography: null, suspendedAt: null, rejectionReason: null };
const fetchMock = vi.fn();

function setup() {
  vi.stubGlobal("fetch", fetchMock);
  saveSession({ accessToken: "synthetic", refreshToken: "synthetic-refresh" }, false);
}

afterEach(() => {
  clearSession(false);
  vi.unstubAllGlobals();
  fetchMock.mockReset();
});

it("calls all seven endpoints using the profile ID and exact request bodies", async () => {
  setup();
  for (const body of [[profile], profile, profile, profile, profile, profile, []]) {
    fetchMock.mockResolvedValueOnce(Response.json(body));
  }
  expect(await listCounselorReviews()).toEqual([profile]);
  expect(await getCounselorReview(id)).toEqual(profile);
  expect(await approveCounselor(id)).toEqual(profile);
  expect(await rejectCounselor(id, "Needs review")).toEqual(profile);
  expect(await suspendCounselor(id, "Suspension reason")).toEqual(profile);
  expect(await reinstateCounselor(id, "Reinstatement reason")).toEqual(profile);
  expect(await getCounselorReviewHistory(id)).toEqual([]);
  expect(fetchMock.mock.calls.map(([url, init]) => [new URL(url).pathname + new URL(url).search, init.method ?? "GET", init.body])).toEqual([
    ["/admin/counselors", "GET", undefined],
    [mine, "GET", undefined],
    [mine + "/approve", "POST", undefined],
    [mine + "/reject", "POST", '{"reason":"Needs review"}'],
    [mine + "/suspend", "POST", '{"reason":"Suspension reason"}'],
    [mine + "/reinstate", "POST", '{"reason":"Reinstatement reason"}'],
    [mine + "/history", "GET", undefined],
  ]);
  for (const [, init] of fetchMock.mock.calls) expect(init.headers.get("Authorization")).toBe("Bearer synthetic");
});

it("rejects invalid IDs before fetching and passes conflicts through", async () => {
  setup();
  await expect(getCounselorReview("not-a-uuid")).rejects.toMatchObject({ status: 400 });
  expect(fetchMock).not.toHaveBeenCalled();
  fetchMock.mockResolvedValueOnce(Response.json({ message: "Stale state" }, { status: 409 }));
  await expect(approveCounselor(id)).rejects.toMatchObject({ status: 409, message: "Stale state" });
  expect(fetchMock).toHaveBeenCalledTimes(1);
});

it("reconciles a decision's 401 through shared auth but never replays the decision", async () => {
  setup();
  fetchMock.mockResolvedValueOnce(Response.json({}, { status: 401 }))
    .mockResolvedValueOnce(Response.json({ accessToken: "rotated", refreshToken: "rotated-refresh" }))
    .mockResolvedValueOnce(Response.json({ userId: "admin", status: "ACTIVE", roles: ["PLATFORM_ADMIN"], counselorEligible: false }));
  await expect(suspendCounselor(id, "Reason")).rejects.toMatchObject({ status: 401 });
  expect(fetchMock.mock.calls.map(([url]) => new URL(url).pathname)).toEqual([mine + "/suspend", "/auth/refresh", "/auth/me"]);
});

it("validates trimmed reasons with the backend's Unicode boundaries", () => {
  expect(counselorDecisionReasonSchema.parse("  Reason  ")).toBe("Reason");
  expect(counselorDecisionReasonSchema.safeParse("a".repeat(500)).success).toBe(true);
  expect(counselorDecisionReasonSchema.safeParse("\u2600\uFE0F".repeat(500)).success).toBe(true);
  for (const value of ["", " ", "a".repeat(501), "a<b", "a>b", "a\tb", "a\u0085b"]) {
    expect(counselorDecisionReasonSchema.safeParse(value).success).toBe(false);
  }
});
