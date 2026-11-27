export type OrganizationStatus = "ACTIVE" | "SUSPENDED";

export interface AdminOrganization {
  id: string;
  name: string;
  description: string | null;
  website: string | null;
  logoUrl: string | null;
  status: OrganizationStatus;
  createdAt: string;
  updatedAt: string;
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
