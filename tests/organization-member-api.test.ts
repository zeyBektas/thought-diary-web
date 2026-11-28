import { afterEach, expect, it, vi } from "vitest";
import { decideOrganizationMembership, getOrganizationMembership, leaveOrganizationMembership, listOrganizationMembers } from "@/lib/api/organizations";
import { clearSession, readSession, saveSession } from "@/lib/auth/session";
import type { DirectoryMembership, MembershipEpisode } from "@/types/organizations";
import { verifiedUser } from "./fixtures/current-user";
import { alpha, memberId } from "./fixtures/organizations";

const organizationId = alpha.id;
const id = "b8a10066-282b-4a9b-a398-f2a0db9d4855";
const path = `/organizations/${organizationId}/memberships`;
const membership: MembershipEpisode = {
  id, organizationId, userId: memberId, status: "ACTIVE", permission: "MEMBER", acceptedAt: alpha.createdAt,
  leftAt: null, removedAt: null, joinedAt: alpha.createdAt, createdAt: alpha.createdAt, updatedAt: alpha.updatedAt,
};
const row: DirectoryMembership = { ...membership, user: { firstName: "Synthetic", lastName: "Member", username: null } };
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
  const left: MembershipEpisode = { ...membership, status: "LEFT", leftAt: alpha.createdAt };
  const suspended: MembershipEpisode = { ...membership, status: "SUSPENDED" };
  const removed: MembershipEpisode = { ...membership, status: "REMOVED", removedAt: alpha.createdAt };
  for (const result of [[row], row, left, suspended, removed]) fetchMock.mockResolvedValueOnce(Response.json(result));
  expect(await listOrganizationMembers(organizationId)).toEqual([row]);
  expect(await getOrganizationMembership(organizationId, id.toUpperCase())).toEqual(row);
  expect(await leaveOrganizationMembership(organizationId)).toEqual(left);
  expect(await decideOrganizationMembership(organizationId, id, "suspend", "Synthetic suspension")).toEqual(suspended);
  expect(await decideOrganizationMembership(organizationId, id, "remove", "Synthetic removal")).toEqual(removed);
  expect(requests()).toEqual([
    [path, "GET", undefined],
    [`${path}/${id}`, "GET", undefined],
    [`${path}/me/leave`, "POST", undefined],
    [`${path}/${id}/suspend`, "POST", '{"reason":"Synthetic suspension"}'],
    [`${path}/${id}/remove`, "POST", '{"reason":"Synthetic removal"}'],
  ]);
  expect(fetchMock.mock.calls.every(([, init]) => init.headers.get("Authorization") === "Bearer synthetic-access")).toBe(true);
});

it("rejects bad path IDs before fetching", async () => {
  setup();
  await expect(listOrganizationMembers("not-a-uuid")).rejects.toMatchObject({ status: 400 });
  await expect(getOrganizationMembership(organizationId, "other/episode")).rejects.toMatchObject({ status: 400 });
  await expect(decideOrganizationMembership(organizationId, "me", "remove", "Reason")).rejects.toMatchObject({ status: 400 });
  expect(fetchMock).not.toHaveBeenCalled();
});

it.each([400, 404, 409, 503])("propagates status %i without replaying a lifecycle write", async (status) => {
  setup();
  fetchMock.mockResolvedValueOnce(Response.json({}, { status }));
  await expect(decideOrganizationMembership(organizationId, id, "remove", "Reason")).rejects.toMatchObject({ status });
  expect(fetchMock).toHaveBeenCalledTimes(1);
});

it("leaves the session intact on forbidden access and retries neither leave nor suspend after token rotation", async () => {
  setup();
  fetchMock.mockResolvedValueOnce(Response.json({}, { status: 403 })).mockResolvedValueOnce(Response.json(verifiedUser(["CLIENT"])));
  await expect(listOrganizationMembers(organizationId)).rejects.toMatchObject({ status: 403 });
  expect(readSession()?.accessToken).toBe("synthetic-access");
  for (const write of [() => leaveOrganizationMembership(organizationId), () => decideOrganizationMembership(organizationId, id, "suspend", "Reason")]) {
    fetchMock.mockResolvedValueOnce(Response.json({}, { status: 401 }))
      .mockResolvedValueOnce(Response.json({ accessToken: "rotated", refreshToken: "rotated-refresh" }))
      .mockResolvedValueOnce(Response.json(verifiedUser(["CLIENT"])));
    await expect(write()).rejects.toMatchObject({ status: 401 });
  }
  expect(requests().map(([url]) => url)).toEqual([path, "/auth/me", `${path}/me/leave`, "/auth/refresh", "/auth/me",
    `${path}/${id}/suspend`, "/auth/refresh", "/auth/me"]);
});
