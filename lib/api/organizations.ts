import { z } from "zod";
import type { Organization, OrganizationMembership } from "@/types/organizations";
import { authenticatedFetch } from "./authenticated";
import { ApiError } from "./client";

const organizationIdSchema = z.uuid();

export function listMyOrganizationMemberships(signal?: AbortSignal) {
  return authenticatedFetch<OrganizationMembership[]>("/organizations/memberships/me", { signal, cache: "no-store" });
}

export async function getMemberOrganization(id: string, signal?: AbortSignal) {
  if (!organizationIdSchema.safeParse(id).success) throw new ApiError("Invalid organization ID.", 400);
  return authenticatedFetch<Organization>(`/organizations/${id.toLowerCase()}`, { signal, cache: "no-store" });
}
