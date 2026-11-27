import { afterEach, expect, it, vi } from "vitest";
import { eligibleOrganizationMemberships } from "@/lib/organizations/memberships";
import { clearSession, saveSession } from "@/lib/auth/session";
import { getMemberOrganization, listMyOrganizationMemberships } from "@/lib/api/organizations";
import { alpha, beta, episode, memberId } from "./fixtures/organizations";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  clearSession(false);
});

it("uses only the authenticated member's accepted active episodes in active non-deleted organizations", () => {
  const valid = episode();
  const candidate = episode(beta);
  expect(eligibleOrganizationMemberships([
    valid,
    ...(["SUSPENDED", "LEFT", "REMOVED"] as const).map((status) => ({ ...candidate, status, permission: "ORG_ADMIN" as const })),
    { ...candidate, acceptedAt: null },
    { ...candidate, userId: "unrelated-account" },
    { ...candidate, organization: { ...candidate.organization, deletedAt: beta.updatedAt } },
    { ...candidate, organization: { ...candidate.organization, status: "SUSPENDED" } },
    { ...candidate, organization: { ...candidate.organization, id: alpha.id } },
  ], memberId)).toEqual([valid]);
});

it("deduplicates by organization and chooses the latest episode deterministically without logging identifiers", () => {
  vi.stubEnv("NODE_ENV", "development");
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  const older = episode(alpha, { id: "z-older" });
  const recent = episode(alpha, { id: "a-new", joinedAt: "2026-01-02T00:00:00.000Z" });
  const newest = { ...recent, id: "b-new", permission: "ORG_ADMIN" as const };
  const separate = episode(beta);
  expect(eligibleOrganizationMemberships([older, recent, newest, separate], memberId)).toEqual([newest, separate]);
  expect(eligibleOrganizationMemberships([newest, older, recent, separate], memberId)).toEqual([newest, separate]);
  expect(warn).toHaveBeenCalledTimes(2);
  expect(warn).toHaveBeenLastCalledWith("Multiple eligible membership episodes were returned for an organization.");
});

it("uses exactly the two member GET endpoints without persisting or passing a selected context to the API", async () => {
  const fetchMock = vi.fn().mockResolvedValueOnce(Response.json([episode()])).mockResolvedValueOnce(Response.json(alpha));
  vi.stubGlobal("fetch", fetchMock);
  saveSession({ accessToken: "synthetic", refreshToken: "synthetic-refresh" }, false);
  const { signal } = new AbortController();
  expect(await listMyOrganizationMemberships(signal)).toEqual([episode()]);
  expect(await getMemberOrganization(alpha.id.toUpperCase(), signal)).toEqual(alpha);
  await expect(getMemberOrganization("../admin/organizations", signal)).rejects.toMatchObject({ status: 400 });
  expect(fetchMock.mock.calls.map(([url, options]) => [new URL(url).pathname, options.method ?? "GET", options.cache, options.signal])).toEqual([
    ["/organizations/memberships/me", "GET", "no-store", signal],
    ["/organizations/" + alpha.id, "GET", "no-store", signal],
  ]);
  for (const [, options] of fetchMock.mock.calls) {
    expect([...options.headers]).toEqual([["authorization", "Bearer synthetic"]]);
    expect(options.body).toBeUndefined();
  }
});
