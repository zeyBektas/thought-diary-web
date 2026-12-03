import type { Organization } from "./organizations";

export type { OrganizationStatus } from "./organizations";

export interface AdminOrganization extends Organization {
  suspendedAt: string | null;
  suspendedById: string | null;
  suspensionReason: string | null;
  reactivatedAt: string | null;
}

export interface CreateOrganizationInput {
  name: string;
  description?: string | null;
  website?: string | null;
  logoUrl?: string | null;
}

export interface OrganizationDecisionInput {
  reason: string;
}

export interface OrganizationHistoryEvent {
  id: string;
  actorUserId: string;
  action: "ORGANIZATION_CREATED" | "ORGANIZATION_SUSPENDED" | "ORGANIZATION_REACTIVATED";
  createdAt: string;
  reason: string | null;
}
