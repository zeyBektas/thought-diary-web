import type { CounselorDecision } from "@/lib/api/admin-counselors";
import type { AdminCounselorProfile, CounselorApprovalStatus } from "@/types/api";

export const profileStatuses = {
  PENDING: "Pending",
  APPROVED: "Approved",
  REJECTED: "Rejected",
  SUSPENDED: "Suspended",
} satisfies Record<CounselorApprovalStatus, string>;

export type ReviewFilter = CounselorApprovalStatus | "ALL";
export const reviewFilters: ReviewFilter[] = ["PENDING", "ALL", "APPROVED", "REJECTED", "SUSPENDED"];
export const reviewPath = "/admin/counselors";

export function isProfileStatus(value: unknown): value is CounselorApprovalStatus {
  return typeof value === "string" && Object.hasOwn(profileStatuses, value);
}

export function reviewFilter(value: string | null): ReviewFilter {
  return value === "ALL" || isProfileStatus(value) ? value : "PENDING";
}

export function reviewQuery(filter: ReviewFilter) {
  return filter === "PENDING" ? "" : "?status=" + filter;
}

export const validDecisions: Record<CounselorApprovalStatus, readonly CounselorDecision[]> = {
  PENDING: ["approve", "reject"],
  APPROVED: ["suspend"],
  REJECTED: [],
  SUSPENDED: ["reinstate"],
};

export function applicantName({ user }: AdminCounselorProfile) {
  return [user.firstName, user.lastName].filter(Boolean).join(" ") || user.username || "Unnamed applicant";
}

export function accountStatus({ user }: AdminCounselorProfile) {
  const status = user.status[0] + user.status.slice(1).toLowerCase();
  return user.deletedAt ? status + " (deleted)" : status;
}

export function formatReviewDate(value: string, includeTime = false) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "Date unavailable" : date.toLocaleString(undefined, {
    dateStyle: "medium",
    ...(includeTime && { timeStyle: "short" }),
  });
}
