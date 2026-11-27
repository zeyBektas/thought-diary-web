import type { CurrentUserResponse, RoleCode } from "@/types/api";

type CurrentUser = CurrentUserResponse | null | undefined;

export function hasRole(user: CurrentUser, role: RoleCode): boolean {
  return user?.status === "ACTIVE" && Array.isArray(user.roles) && user.roles.includes(role);
}

export function isClient(user: CurrentUser): boolean {
  return hasRole(user, "CLIENT");
}

export function isCounselor(user: CurrentUser): boolean {
  return hasRole(user, "COUNSELOR");
}

export function isCounselorEligible(user: CurrentUser): boolean {
  return user?.counselorEligible === true && isCounselor(user);
}

export function isPlatformAdmin(user: CurrentUser): boolean {
  return hasRole(user, "PLATFORM_ADMIN");
}
