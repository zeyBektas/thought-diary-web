import { z } from "zod";
import type { DirectoryMembership, MembershipEpisode, Organization, OrganizationMembership } from "@/types/organizations";
import { authenticatedFetch } from "./authenticated";
import { ApiError } from "./client";

const organizationIdSchema = z.uuid();

function uuid(id: string, subject: string) {
  if (!organizationIdSchema.safeParse(id).success) throw new ApiError(`Invalid ${subject} ID.`, 400);
  return id.toLowerCase();
}

function directoryPath(organizationId: string) {
  return `/organizations/${uuid(organizationId, "organization")}/memberships`;
}

export function listMyOrganizationMemberships(signal?: AbortSignal) {
  return authenticatedFetch<OrganizationMembership[]>("/organizations/memberships/me", { signal, cache: "no-store" });
}

export async function getMemberOrganization(id: string, signal?: AbortSignal) {
  return authenticatedFetch<Organization>(`/organizations/${uuid(id, "organization")}`, { signal, cache: "no-store" });
}

export async function listOrganizationMembers(organizationId: string, signal?: AbortSignal) {
  return authenticatedFetch<DirectoryMembership[]>(directoryPath(organizationId), { signal, cache: "no-store" });
}

export async function getOrganizationMembership(organizationId: string, membershipId: string, signal?: AbortSignal) {
  return authenticatedFetch<DirectoryMembership>(`${directoryPath(organizationId)}/${uuid(membershipId, "membership")}`, { signal, cache: "no-store" });
}

export async function leaveOrganizationMembership(organizationId: string) {
  return authenticatedFetch<MembershipEpisode>(`${directoryPath(organizationId)}/me/leave`, { method: "POST", replayAfterRefresh: false });
}

export async function decideOrganizationMembership(organizationId: string, membershipId: string, action: "suspend" | "remove", reason: string) {
  return authenticatedFetch<MembershipEpisode>(`${directoryPath(organizationId)}/${uuid(membershipId, "membership")}/${action}`, {
    method: "POST", body: { reason }, replayAfterRefresh: false,
  });
}
