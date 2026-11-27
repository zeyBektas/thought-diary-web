import type { CounselorApplicationResponse, CounselorProfileInput } from "@/types/api";
import { authenticatedFetch } from "./authenticated";

const applications = "/counselor-applications";
const mine = applications + "/me";

export function getCounselorApplication() {
  return authenticatedFetch<CounselorApplicationResponse>(mine, { cache: "no-store" });
}

export function submitCounselorApplication(body: CounselorProfileInput) {
  return authenticatedFetch<CounselorApplicationResponse>(applications, { method: "POST", body });
}

export function updateCounselorProfile(body: CounselorProfileInput) {
  return authenticatedFetch<CounselorApplicationResponse>(mine, { method: "PATCH", body });
}

export function resubmitCounselorApplication(body: CounselorProfileInput) {
  return authenticatedFetch<CounselorApplicationResponse>(mine + "/resubmit", { method: "POST", body });
}
