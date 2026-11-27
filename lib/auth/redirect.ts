import { isClient, isCounselorEligible, isPlatformAdmin } from "./capabilities";
import type { CurrentUserResponse } from "@/types/api";

export function getLoginRedirect(value: string | null, user: CurrentUserResponse | null) {
  const eligible = isCounselorEligible(user);
  const fallback = eligible && !isClient(user) ? "/counselor/dashboard" : "/dashboard";
  if (!value || !value.startsWith("/") || value.startsWith("//") || value.includes("\\") || /[\u0000-\u001f\u007f]/.test(value)) {
    return fallback;
  }

  const origin = "http://localhost";
  const url = new URL(value, origin);
  if (url.origin !== origin || url.pathname.startsWith("//")) return fallback;
  if (!eligible && /^\/counselor(?:\/|$)/.test(url.pathname)) return fallback;
  if (!isPlatformAdmin(user) && /^\/admin(?:\/|$)/.test(url.pathname)) return fallback;
  return `${url.pathname}${url.search}${url.hash}`;
}
