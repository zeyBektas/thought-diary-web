import { describe, expect, it } from "vitest";
import type { CurrentUserResponse } from "@/types/api";
import {
  hasRole,
  isClient,
  isCounselor,
  isCounselorEligible,
  isPlatformAdmin,
} from "./capabilities";

const client: CurrentUserResponse = {
  userId: "fixture-user",
  email: "fixture-user@example.test",
  username: null,
  firstName: "Test",
  lastName: "User",
  phone: null,
  status: "ACTIVE",
  roles: ["CLIENT"],
  counselorEligible: false,
  role: "CLIENT",
};

describe("current user capabilities", () => {
  it("uses current assignments and ignores the legacy role code", () => {
    const user: CurrentUserResponse = { ...client, role: "COUNSELOR" };
    expect(isClient(user)).toBe(true);
    expect(isCounselor(user)).toBe(false);
    expect(isCounselorEligible(user)).toBe(false);
    expect(isPlatformAdmin(user)).toBe(false);
  });

  it("separates the counselor role from approval", () => {
    const pending: CurrentUserResponse = { ...client, roles: ["COUNSELOR"] };
    expect(isCounselor(pending)).toBe(true);
    expect(isCounselorEligible(pending)).toBe(false);
    expect(isCounselorEligible({ ...pending, counselorEligible: true })).toBe(true);
    expect(isCounselorEligible({ ...client, counselorEligible: true })).toBe(false);
  });

  it("preserves client access for an eligible counselor with both assignments", () => {
    const user: CurrentUserResponse = {
      ...client,
      roles: ["CLIENT", "COUNSELOR"],
      counselorEligible: true,
    };
    expect(isClient(user)).toBe(true);
    expect(isCounselorEligible(user)).toBe(true);
  });

  it("requires the exact current Platform Admin assignment", () => {
    const legacyAdmin: CurrentUserResponse = { ...client, roles: ["ADMIN"], role: "ADMIN" };
    expect(hasRole(legacyAdmin, "ADMIN")).toBe(true);
    expect(isPlatformAdmin(legacyAdmin)).toBe(false);
    expect(isPlatformAdmin({ ...legacyAdmin, role: "PLATFORM_ADMIN" })).toBe(false);

    const multiRole: CurrentUserResponse = {
      ...client,
      roles: ["CLIENT", "COUNSELOR", "PLATFORM_ADMIN"],
      counselorEligible: true,
    };
    expect(isPlatformAdmin(multiRole)).toBe(true);
    expect(isClient(multiRole)).toBe(true);
    expect(isCounselorEligible(multiRole)).toBe(true);
  });

  it("does not grant access with absent or empty current roles", () => {
    // Model a legacy cache entry or malformed network response.
    const { roles, ...legacy } = client;
    expect(roles).toEqual(["CLIENT"]);
    expect(isClient(legacy as CurrentUserResponse)).toBe(false);
    expect(isClient({ ...client, roles: [] })).toBe(false);
    expect(isClient(null)).toBe(false);
  });

  it.each(["INACTIVE", "SUSPENDED"] as const)("denies capabilities for %s accounts", (status) => {
    const user: CurrentUserResponse = {
      ...client,
      status,
      roles: ["CLIENT", "COUNSELOR", "PLATFORM_ADMIN"],
      counselorEligible: true,
    };
    expect(isClient(user)).toBe(false);
    expect(isCounselor(user)).toBe(false);
    expect(isCounselorEligible(user)).toBe(false);
    expect(isPlatformAdmin(user)).toBe(false);
  });
});
