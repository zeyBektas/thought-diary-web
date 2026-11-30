export type OrganizationStatus = "ACTIVE" | "SUSPENDED";
export type MembershipStatus = "ACTIVE" | "SUSPENDED" | "LEFT" | "REMOVED";
export type OrganizationPermission = "MEMBER" | "ORG_ADMIN";

export interface Organization {
  id: string;
  name: string;
  description: string | null;
  website: string | null;
  logoUrl: string | null;
  status: OrganizationStatus;
  createdAt: string;
  updatedAt: string;
}

interface OrganizationSummary {
  id: string;
  name: string;
  status: OrganizationStatus;
  deletedAt: string | null;
}

export interface MembershipEpisode {
  id: string;
  organizationId: string;
  userId: string;
  status: MembershipStatus;
  permission: OrganizationPermission;
  revision: number;
  acceptedAt: string | null;
  leftAt: string | null;
  removedAt: string | null;
  joinedAt: string;
  createdAt: string;
  updatedAt: string;
}

export interface DirectoryMembership extends MembershipEpisode {
  user: { firstName: string; lastName: string; username: string | null };
}

export interface OrganizationMembership extends MembershipEpisode {
  organization: OrganizationSummary;
}

export interface MembershipAdmission { userId: string; reason: string }
export interface MembershipPrecondition { expectedRevision: number }
export interface MembershipLeave extends MembershipPrecondition { membershipId: string }
export interface MembershipDecision extends MembershipPrecondition { reason: string }
export interface MembershipPermissionChange extends MembershipDecision { permission: OrganizationPermission }

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

export interface MembershipHistoryEvent {
  id: string;
  actorUserId: string;
  targetId: string;
  organizationId: string;
  action: string;
  result: string;
  metadata: Json;
  createdAt: string;
}

export type EligibleOrganizationMembership = OrganizationMembership & {
  status: "ACTIVE";
  acceptedAt: string;
  organization: OrganizationSummary & { status: "ACTIVE"; deletedAt: null };
};

export interface ValidatedOrganizationContext {
  organization: Organization & { status: "ACTIVE" };
  // This episode describes discovery; scoped operations still require server authorization.
  membership: EligibleOrganizationMembership;
  generation: number;
}
