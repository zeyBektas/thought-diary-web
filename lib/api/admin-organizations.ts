import { z } from "zod";
import type { AdminOrganization, CreateOrganizationInput, OrganizationDecisionInput, OrganizationHistoryEvent } from "@/types/admin-organizations";
import { authenticatedFetch } from "./authenticated";
import { ApiError } from "./client";

export const organizationAdminPath = "/admin/organizations";
const organizationIdSchema = z.uuid();

export function isOrganizationId(id: string) {
  return organizationIdSchema.safeParse(id).success;
}

function detailPath(id: string) {
  if (!isOrganizationId(id)) throw new ApiError("Invalid organization ID.", 400);
  return organizationAdminPath + "/" + id.toLowerCase();
}

export function listAdminOrganizations() {
  return authenticatedFetch<AdminOrganization[]>(organizationAdminPath, { cache: "no-store" });
}

export function createAdminOrganization(body: CreateOrganizationInput) {
  return authenticatedFetch<AdminOrganization>(organizationAdminPath, { method: "POST", body, replayAfterRefresh: false });
}

export async function getAdminOrganization(id: string, signal?: AbortSignal) {
  return authenticatedFetch<AdminOrganization>(detailPath(id), { cache: "no-store", ...(signal && { signal }) });
}

export function getOrganizationHistory(id: string, signal?: AbortSignal) {
  return authenticatedFetch<OrganizationHistoryEvent[]>(detailPath(id) + "/history", { cache: "no-store", signal, replayAfterRefresh: false });
}

async function decide(id: string, action: "suspend" | "reactivate", body: OrganizationDecisionInput) {
  return authenticatedFetch<AdminOrganization>(detailPath(id) + "/" + action, {
    method: "POST", body, replayAfterRefresh: false,
  });
}

export const suspendOrganization = (id: string, body: OrganizationDecisionInput) => decide(id, "suspend", body);
export const reactivateOrganization = (id: string, body: OrganizationDecisionInput) => decide(id, "reactivate", body);
