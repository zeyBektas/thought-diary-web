import type { EligibleOrganizationMembership, OrganizationMembership } from "@/types/organizations";

function isEligibleMembership(membership: OrganizationMembership): membership is EligibleOrganizationMembership {
  return membership.status === "ACTIVE" && typeof membership.acceptedAt === "string" &&
    membership.organization.id === membership.organizationId && membership.organization.status === "ACTIVE" &&
    membership.organization.deletedAt === null;
}

export function eligibleOrganizationMemberships(episodes: readonly OrganizationMembership[], userId: string) {
  const byOrganization = new Map<string, EligibleOrganizationMembership>();
  let duplicate = false;
  for (const episode of episodes) {
    if (episode.userId !== userId || !isEligibleMembership(episode)) continue;
    const previous = byOrganization.get(episode.organizationId);
    duplicate ||= previous !== undefined;
    // Match the backend's episode ordering, even if duplicate records arrive out of order.
    if (!previous || episode.joinedAt > previous.joinedAt ||
        (episode.joinedAt === previous.joinedAt && episode.id > previous.id)) {
      byOrganization.set(episode.organizationId, episode);
    }
  }
  if (duplicate && process.env.NODE_ENV === "development") {
    console.warn("Multiple eligible membership episodes were returned for an organization.");
  }
  return [...byOrganization.values()];
}
