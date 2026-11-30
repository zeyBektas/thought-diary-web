import { ApiError } from "@/lib/api/client";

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
