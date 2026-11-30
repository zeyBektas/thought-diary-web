import { z } from "zod";
import type { DirectoryMembership, MembershipAdmission, MembershipDecision, MembershipEpisode, MembershipHistoryEvent,
  MembershipLeave, MembershipPermissionChange, Organization, OrganizationMembership } from "@/types/organizations";
import { authenticatedFetch } from "./authenticated";
import { ApiError } from "./client";

const organizationIdSchema = z.uuid();
const membershipRevisionSchema = z.int().min(1).max(2147483647);

function uuid(id: string, subject: string) {
  if (!organizationIdSchema.safeParse(id).success) throw new ApiError(`Invalid ${subject} ID.`, 400);
  return id.toLowerCase();
}

function directoryPath(organizationId: string) {
  return `/organizations/${uuid(organizationId, "organization")}/memberships`;
}

function revision(value: number) {
  if (!membershipRevisionSchema.safeParse(value).success) throw new ApiError("Invalid membership revision.", 400);
  return value;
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

export async function leaveOrganizationMembership(organizationId: string, { membershipId, expectedRevision }: MembershipLeave) {
  return authenticatedFetch<MembershipEpisode>(`${directoryPath(organizationId)}/me/leave`, {
    method: "POST", body: { membershipId: uuid(membershipId, "membership"), expectedRevision: revision(expectedRevision) }, replayAfterRefresh: false,
  });
}

export async function decideOrganizationMembership(organizationId: string, membershipId: string, action: "suspend" | "remove", { reason, expectedRevision }: MembershipDecision) {
  return authenticatedFetch<MembershipEpisode>(`${directoryPath(organizationId)}/${uuid(membershipId, "membership")}/${action}`, {
    method: "POST", body: { reason, expectedRevision: revision(expectedRevision) }, replayAfterRefresh: false,
  });
}

export async function admitOrganizationMember(organizationId: string, { userId, reason }: MembershipAdmission) {
  return authenticatedFetch<MembershipEpisode>(`/admin${directoryPath(organizationId)}`, {
    method: "POST", body: { userId: uuid(userId, "user"), reason }, replayAfterRefresh: false,
  });
}

export async function changeOrganizationPermission(organizationId: string, membershipId: string, { permission, reason, expectedRevision }: MembershipPermissionChange) {
  return authenticatedFetch<DirectoryMembership>(`/admin${directoryPath(organizationId)}/${uuid(membershipId, "membership")}/permission`, {
    method: "PATCH", body: { permission, reason, expectedRevision: revision(expectedRevision) }, replayAfterRefresh: false,
  });
}

export async function getMembershipHistory(organizationId: string, membershipId: string, signal?: AbortSignal) {
  return authenticatedFetch<MembershipHistoryEvent[]>(`/admin${directoryPath(organizationId)}/${uuid(membershipId, "membership")}/history`, {
    signal, cache: "no-store", replayAfterRefresh: false,
  });
}
