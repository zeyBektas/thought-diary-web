import type { CurrentUserResponse, RoleCode } from "@/types/api";

export function verifiedUser(roles: RoleCode[], counselorEligible = false, userId = "mock-id"): CurrentUserResponse {
  return {
    userId, email: "fixture@example.test", username: null, phone: null,
    firstName: "Test", lastName: "User", status: "ACTIVE", roles, counselorEligible,
    role: "CLIENT",
  };
}
