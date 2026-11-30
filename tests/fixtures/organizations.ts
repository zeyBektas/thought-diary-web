import type { Organization, OrganizationMembership } from "@/types/organizations";

export const memberId = "organization-test-user";
export const alpha: Organization = {
  id: "a12bf9df-9111-44d3-81dc-c1939a99b152", name: "Alpha organization", status: "ACTIVE",
  description: null, website: null, logoUrl: null,
  createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z",
};
export const beta: Organization = { ...alpha, id: "b12bf9df-9111-44d3-81dc-c1939a99b152", name: "Beta organization" };

export function episode(organization = alpha, overrides: Partial<OrganizationMembership> = {}): OrganizationMembership {
  return {
    id: `episode-${organization.id}`, organizationId: organization.id, userId: memberId, status: "ACTIVE",
    permission: "MEMBER", revision: 1, acceptedAt: organization.createdAt, joinedAt: organization.createdAt,
    createdAt: organization.createdAt, updatedAt: organization.updatedAt, leftAt: null, removedAt: null,
    organization: { id: organization.id, name: organization.name, status: organization.status, deletedAt: null },
    ...overrides,
  };
}
