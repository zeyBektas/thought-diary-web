import { describe, expect, it } from "vitest";
import { permissionChangeOutcome, scopedForbiddenReason, UnexpectedMembershipResponse } from "@/lib/organizations/governance";
import type { MembershipEpisode, OrganizationPermission } from "@/types/organizations";
import { alpha, beta, episode, memberId } from "./fixtures/organizations";

describe("permissionChangeOutcome", () => {
  const { organization: _organization, ...member } = episode(alpha, { revision: 4 });
  const confirmed: MembershipEpisode = member;
  const respond = (overrides: Partial<MembershipEpisode>) => ({ ...confirmed, ...overrides });

  it("accepts an actual change that advances the revision exactly once", () => {
    expect(permissionChangeOutcome(confirmed, "ORG_ADMIN", respond({ permission: "ORG_ADMIN", revision: 5 }))).toBe("changed");
    const admin = { ...confirmed, permission: "ORG_ADMIN" as const };
    expect(permissionChangeOutcome(admin, "MEMBER", { ...admin, permission: "MEMBER", revision: 5 })).toBe("changed");
  });

  it.each(["MEMBER", "ORG_ADMIN"] as const)("accepts the documented same-value %s no-op with an unchanged revision", (permission) => {
    const current = { ...confirmed, permission };
    expect(permissionChangeOutcome(current, permission, { ...current })).toBe("unchanged");
  });

  it.each<[string, OrganizationPermission, Partial<MembershipEpisode>]>([
    ["a revision decrease", "ORG_ADMIN", { permission: "ORG_ADMIN", revision: 3 }],
    ["a revision increase greater than one", "ORG_ADMIN", { permission: "ORG_ADMIN", revision: 6 }],
    ["an unchanged revision on an actual change", "ORG_ADMIN", { permission: "ORG_ADMIN", revision: 4 }],
    ["a mismatched permission", "ORG_ADMIN", { permission: "MEMBER", revision: 5 }],
    ["a same-value request whose revision advanced", "MEMBER", { revision: 5 }],
    ["a different membership episode", "ORG_ADMIN", { id: "other-episode", permission: "ORG_ADMIN", revision: 5 }],
    ["a different organization", "ORG_ADMIN", { organizationId: beta.id, permission: "ORG_ADMIN", revision: 5 }],
    ["a different user", "ORG_ADMIN", { userId: "other-user", permission: "ORG_ADMIN", revision: 5 }],
    ["a status change", "ORG_ADMIN", { status: "SUSPENDED", permission: "ORG_ADMIN", revision: 5 }],
    ["a non-integer revision", "ORG_ADMIN", { permission: "ORG_ADMIN", revision: 4.5 }],
  ])("rejects %s", (_label, requested, overrides) => {
    expect(() => permissionChangeOutcome(confirmed, requested, respond(overrides))).toThrow(UnexpectedMembershipResponse);
  });
});

describe("scopedForbiddenReason", () => {
  const own = episode(alpha, { permission: "ORG_ADMIN" });
  const scope = { userId: memberId, organizationId: alpha.id, membershipId: own.id, permission: "ORG_ADMIN" as const };
  const suspendedOrganization = { ...own.organization, status: "SUSPENDED" as const };

  it("reports suspension only when the fresh discovery read shows a suspended organization", () => {
    expect(scopedForbiddenReason([{ ...own, organization: suspendedOrganization }], scope)).toBe("suspended");
    expect(scopedForbiddenReason([own], scope)).toBe("unknown");
  });

  it("reports deleted organizations as unavailable", () => {
    expect(scopedForbiddenReason([{ ...own, organization: { ...own.organization, deletedAt: alpha.updatedAt } }], scope)).toBe("unavailable");
  });

  it.each([
    ["demoted", [{ ...own, permission: "MEMBER" as const }]],
    ["removed", [{ ...own, status: "REMOVED" as const, removedAt: alpha.updatedAt }]],
    ["replaced by another episode", [{ ...own, id: "replacement" }]],
    ["no longer listed", []],
    ["listed only for another organization", [episode(beta, { permission: "ORG_ADMIN" })]],
  ])("reports lost access when the caller's episode was %s", (_label, episodes) => {
    expect(scopedForbiddenReason(episodes, scope)).toBe("access-lost");
  });

  it("does not require a permission when none is requested", () => {
    expect(scopedForbiddenReason([{ ...own, permission: "MEMBER" }], { ...scope, permission: undefined })).toBe("unknown");
  });
});
