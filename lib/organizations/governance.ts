import { ApiError } from "@/lib/api/client";
import type { MembershipEpisode, OrganizationMembership, OrganizationPermission } from "@/types/organizations";

const messages = {
  MEMBERSHIP_STALE: "The membership changed since you reviewed it. Review the latest episode and confirm again.",
  MEMBERSHIP_INVALID_TRANSITION: "The requested change is no longer available for this membership. Review its current status.",
  LAST_EFFECTIVE_ORG_ADMIN: "Assign another effective Organization Admin before making this change.",
  MEMBERSHIP_ALREADY_CURRENT: "This user already has an active or suspended membership episode.",
  MEMBERSHIP_EMAIL_UNVERIFIED: "The account must have a verified email before admission.",
  MEMBERSHIP_ACCOUNT_UNUSABLE: "An active, non-deleted account is required to assign Organization Admin.",
} as const;

export function membershipConflictCode(error: unknown) {
  if (!(error instanceof ApiError) || error.status !== 409 || !error.code || !Object.hasOwn(messages, error.code)) return undefined;
  return error.code as keyof typeof messages;
}

export function membershipConflictMessage(error: unknown) {
  const code = membershipConflictCode(error);
  return code ? messages[code] : undefined;
}

export class UnexpectedMembershipResponse extends Error {
  constructor() {
    super("Unexpected membership response.");
    this.name = "UnexpectedMembershipResponse";
  }
}

/**
 * Classifies a successful permission response against the exact episode that was confirmed.
 * - "changed": the permission moved to the requested value and the revision advanced by exactly one.
 * - "unchanged": the backend's documented same-value no-op; permission and revision are both unchanged.
 * Anything else (another episode, a status change, a wrong permission, a revision that went backwards,
 * stayed put on a real change, or skipped ahead) throws, so callers never apply it as local state.
 */
export function permissionChangeOutcome(
  confirmed: MembershipEpisode,
  requested: OrganizationPermission,
  result: MembershipEpisode,
): "changed" | "unchanged" {
  if (result.id !== confirmed.id || result.organizationId !== confirmed.organizationId || result.userId !== confirmed.userId ||
      result.status !== confirmed.status || result.permission !== requested || !Number.isSafeInteger(result.revision)) {
    throw new UnexpectedMembershipResponse();
  }
  if (confirmed.permission === requested) {
    if (result.revision === confirmed.revision) return "unchanged";
  } else if (result.revision === confirmed.revision + 1) {
    return "changed";
  }
  throw new UnexpectedMembershipResponse();
}

/**
 * Why a membership request was refused with 403, judged from a fresh read rather than from the 403 itself:
 * - "suspended": the organization is suspended, so organization operations are paused.
 * - "access-lost": the caller's own episode no longer carries the required access.
 * - "unavailable": the organization was deleted.
 * - "unknown": nothing in the fresh read explains the refusal.
 */
export type ForbiddenReason = "suspended" | "access-lost" | "unavailable" | "unknown";

export const forbiddenMessages: Record<ForbiddenReason, string> = {
  suspended: "Organization operations are temporarily unavailable because this organization is suspended.",
  "access-lost": "You no longer have access to this member directory.",
  unavailable: "This organization is unavailable.",
  unknown: "This request was denied, and your current organization access could not be confirmed.",
};

/** Classifies a scoped 403 from the caller's own discovery episodes (`GET /organizations/memberships/me`). */
export function scopedForbiddenReason(
  episodes: readonly OrganizationMembership[],
  scope: { userId: string; organizationId: string; membershipId: string; permission?: OrganizationPermission },
): ForbiddenReason {
  const own = episodes.filter((episode) => episode.userId === scope.userId && episode.organizationId === scope.organizationId &&
    episode.organization?.id === scope.organizationId);
  const organization = own[0]?.organization;
  if (organization?.deletedAt) return "unavailable";
  if (organization?.status === "SUSPENDED") return "suspended";
  const episode = own.find((item) => item.id === scope.membershipId);
  if (!episode || episode.status !== "ACTIVE" || !episode.acceptedAt ||
      (scope.permission !== undefined && episode.permission !== scope.permission)) return "access-lost";
  return "unknown";
}
