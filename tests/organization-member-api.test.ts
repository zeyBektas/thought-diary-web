import { afterEach, expect, it, vi } from "vitest";
import { admitOrganizationMember, changeOrganizationPermission, decideOrganizationMembership, getMembershipHistory, getOrganizationMembership, leaveOrganizationMembership, listOrganizationMembers } from "@/lib/api/organizations";
import { clearSession, readSession, saveSession } from "@/lib/auth/session";
import { membershipConflictCode } from "@/lib/organizations/governance";
import type { DirectoryMembership, MembershipEpisode } from "@/types/organizations";
import { verifiedUser } from "./fixtures/current-user";
import { alpha, memberId } from "./fixtures/organizations";

const organizationId = alpha.id;
const id = "b8a10066-282b-4a9b-a398-f2a0db9d4855";
const path = `/organizations/${organizationId}/memberships`;
const membership: MembershipEpisode = {
  id, organizationId, userId: memberId, status: "ACTIVE", permission: "MEMBER", revision: 1, acceptedAt: alpha.createdAt,
  leftAt: null, removedAt: null, joinedAt: alpha.createdAt, createdAt: alpha.createdAt, updatedAt: alpha.updatedAt,
};
const row: DirectoryMembership = { ...membership, user: { firstName: "Synthetic", lastName: "Member", username: null } };
const leaveBody = { membershipId: id, expectedRevision: 1 };
const decision = { reason: "Reason", expectedRevision: 1 };
const fetchMock = vi.fn();

function setup() {
  vi.stubGlobal("fetch", fetchMock);
  saveSession({ accessToken: "synthetic-access", refreshToken: "synthetic-refresh" }, false);
}

afterEach(() => {
  clearSession(false);
  vi.unstubAllGlobals();
  fetchMock.mockReset();
});

const requests = () => fetchMock.mock.calls.map(([url, init]) => [new URL(url).pathname + new URL(url).search, init.method ?? "GET", init.body]);

it("uses episode IDs, exact methods and bodies, and retains nullable directory fields", async () => {
  setup();
  const left: MembershipEpisode = { ...membership, revision: 2, status: "LEFT", leftAt: alpha.createdAt };
  const suspended: MembershipEpisode = { ...membership, revision: 2, status: "SUSPENDED" };
  const removed: MembershipEpisode = { ...membership, revision: 3, status: "REMOVED", removedAt: alpha.createdAt };
  for (const result of [[row], row, left, suspended, removed]) fetchMock.mockResolvedValueOnce(Response.json(result));
  expect(await listOrganizationMembers(organizationId)).toEqual([row]);
  expect(await getOrganizationMembership(organizationId, id.toUpperCase())).toEqual(row);
  expect(await leaveOrganizationMembership(organizationId, leaveBody)).toEqual(left);
  expect(await decideOrganizationMembership(organizationId, id, "suspend", { reason: "Synthetic suspension", expectedRevision: 1 })).toEqual(suspended);
  expect(await decideOrganizationMembership(organizationId, id, "remove", { reason: "Synthetic removal", expectedRevision: 2 })).toEqual(removed);
  expect(requests()).toEqual([
    [path, "GET", undefined],
    [`${path}/${id}`, "GET", undefined],
    [`${path}/me/leave`, "POST", JSON.stringify(leaveBody)],
    [`${path}/${id}/suspend`, "POST", '{"reason":"Synthetic suspension","expectedRevision":1}'],
    [`${path}/${id}/remove`, "POST", '{"reason":"Synthetic removal","expectedRevision":2}'],
  ]);
  expect(fetchMock.mock.calls.every(([, init]) => init.headers.get("Authorization") === "Bearer synthetic-access")).toBe(true);
});

it("rejects bad path IDs before fetching", async () => {
  setup();
  await expect(listOrganizationMembers("not-a-uuid")).rejects.toMatchObject({ status: 400 });
  await expect(getOrganizationMembership(organizationId, "other/episode")).rejects.toMatchObject({ status: 400 });
  await expect(decideOrganizationMembership(organizationId, "me", "remove", decision)).rejects.toMatchObject({ status: 400 });
  await expect(admitOrganizationMember(organizationId, { userId: "not-a-uuid", reason: "Reason" })).rejects.toMatchObject({ status: 400 });
  expect(fetchMock).not.toHaveBeenCalled();
});

it.each([400, 404, 409, 503])("propagates status %i without replaying a lifecycle write", async (status) => {
  setup();
  fetchMock.mockResolvedValueOnce(Response.json({}, { status }));
  await expect(decideOrganizationMembership(organizationId, id, "remove", decision)).rejects.toMatchObject({ status });
  expect(fetchMock).toHaveBeenCalledTimes(1);
});

it("leaves the session intact on forbidden access and retries neither leave nor suspend after token rotation", async () => {
  setup();
  fetchMock.mockResolvedValueOnce(Response.json({}, { status: 403 })).mockResolvedValueOnce(Response.json(verifiedUser(["CLIENT"])));
  await expect(listOrganizationMembers(organizationId)).rejects.toMatchObject({ status: 403 });
  expect(readSession()?.accessToken).toBe("synthetic-access");
  for (const write of [() => leaveOrganizationMembership(organizationId, leaveBody), () => decideOrganizationMembership(organizationId, id, "suspend", decision)]) {
    fetchMock.mockResolvedValueOnce(Response.json({}, { status: 401 }))
      .mockResolvedValueOnce(Response.json({ accessToken: "rotated", refreshToken: "rotated-refresh" }))
      .mockResolvedValueOnce(Response.json(verifiedUser(["CLIENT"])));
    await expect(write()).rejects.toMatchObject({ status: 401 });
  }
  expect(requests().map(([url]) => url)).toEqual([path, "/auth/me", `${path}/me/leave`, "/auth/refresh", "/auth/me",
    `${path}/${id}/suspend`, "/auth/refresh", "/auth/me"]);
});

it("uses exact Platform Admin admission, permission and history contracts", async () => {
  setup();
  const userId = "02f62fdd-36ac-4362-9a58-c38134ce6394";
  const admission = { userId, reason: "Synthetic admission" };
  const permission = { permission: "ORG_ADMIN", reason: "Synthetic promotion", expectedRevision: 1 } as const;
  const promoted = { ...row, userId, revision: 2, permission: "ORG_ADMIN" };
  for (const result of [{ ...membership, userId }, promoted, []]) fetchMock.mockResolvedValueOnce(Response.json(result));
  expect(await admitOrganizationMember(organizationId, admission)).toEqual({ ...membership, userId });
  expect(await changeOrganizationPermission(organizationId, id, permission)).toEqual(promoted);
  expect(await getMembershipHistory(organizationId, id)).toEqual([]);
  expect(requests()).toEqual([
    [`/admin${path}`, "POST", JSON.stringify(admission)],
    [`/admin${path}/${id}/permission`, "PATCH", JSON.stringify(permission)],
    [`/admin${path}/${id}/history`, "GET", undefined],
  ]);
});

it.each(["MEMBERSHIP_STALE", "MEMBERSHIP_INVALID_TRANSITION", "LAST_EFFECTIVE_ORG_ADMIN",
  "MEMBERSHIP_ALREADY_CURRENT", "MEMBERSHIP_EMAIL_UNVERIFIED", "MEMBERSHIP_ACCOUNT_UNUSABLE"])("preserves the backend conflict code %s", async (code) => {
  setup();
  fetchMock.mockResolvedValueOnce(Response.json({ statusCode: 409, code, message: "Synthetic conflict" }, { status: 409 }));
  const error = await leaveOrganizationMembership(organizationId, leaveBody).catch((failure: unknown) => failure);
  expect(membershipConflictCode(error)).toBe(code);
  expect(fetchMock).toHaveBeenCalledTimes(1);
});
