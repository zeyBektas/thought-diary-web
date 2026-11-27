import { z } from "zod";
import type { AdminCounselorProfile, CounselorReviewEvent } from "@/types/api";
import { authenticatedFetch } from "./authenticated";
import { ApiError } from "./client";

const collection = "/admin/counselors";
const profileIdSchema = z.uuid();

export function isCounselorProfileId(id: string) {
  return profileIdSchema.safeParse(id).success;
}

function profilePath(id: string) {
  if (!isCounselorProfileId(id)) throw new ApiError("Invalid counselor profile ID.", 400);
  return collection + "/" + encodeURIComponent(id);
}

export function listCounselorReviews() {
  return authenticatedFetch<AdminCounselorProfile[]>(collection, { cache: "no-store" });
}

export async function getCounselorReview(id: string) {
  return authenticatedFetch<AdminCounselorProfile>(profilePath(id), { cache: "no-store" });
}

export async function getCounselorReviewHistory(id: string) {
  return authenticatedFetch<CounselorReviewEvent[]>(profilePath(id) + "/history", { cache: "no-store" });
}

export type CounselorDecision = "approve" | "reject" | "suspend" | "reinstate";

async function decide(id: string, action: CounselorDecision, reason?: string) {
  return authenticatedFetch<AdminCounselorProfile>(profilePath(id) + "/" + action, {
    method: "POST",
    replayAfterRefresh: false,
    ...(reason !== undefined && { body: { reason } }),
  });
}

export const approveCounselor = (id: string) => decide(id, "approve");
export const rejectCounselor = (id: string, reason: string) => decide(id, "reject", reason);
export const suspendCounselor = (id: string, reason: string) => decide(id, "suspend", reason);
export const reinstateCounselor = (id: string, reason: string) => decide(id, "reinstate", reason);
