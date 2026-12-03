import { apiFetch } from "./client";
import { authenticatedFetch } from "./authenticated";

export type InvitationStatus = "PENDING" | "EXPIRED" | "REVOKED" | "ACCEPTED" | "DECLINED" | "INVALID";
export type Invitation = { id: string; organizationId: string; email: string; type: "CLIENT" | "COUNSELOR"; status: InvitationStatus; expiresAt: string };
export const invitationStatus = (token: string) => apiFetch<{ status: InvitationStatus }>("/organizations/invitations/status", { method: "POST", body: { token }, cache: "no-store" });
export const registerInvitee = (input: { token: string; firstName: string; lastName: string; password: string }) => apiFetch<{ message: string }>("/organizations/invitations/register", { method: "POST", body: input });
export const acceptInvitation = (token: string) => authenticatedFetch<{ membership: { organizationId: string } }>("/organizations/invitations/accept", { method: "POST", body: { token }, replayAfterRefresh: false });
export const requestVerification = () => authenticatedFetch<{ verified: boolean }>("/auth/email-verification/request", { method: "POST", replayAfterRefresh: false });
export const confirmVerification = (token: string) => authenticatedFetch<{ verified: boolean }>("/auth/email-verification/confirm", { method: "POST", body: { token }, replayAfterRefresh: false });
const path = (org: string) => `/organizations/${encodeURIComponent(org)}/invitations`;
export const listInvitations = (org: string, signal?: AbortSignal) => authenticatedFetch<Invitation[]>(path(org), { signal, cache: "no-store" });
export const createInvitation = (org: string, email: string, type: "CLIENT" | "COUNSELOR") => authenticatedFetch<Invitation>(path(org), { method: "POST", body: { email, type }, replayAfterRefresh: false });
export const changeInvitation = (org: string, id: string, action: "resend" | "revoke") => authenticatedFetch<Invitation>(`${path(org)}/${encodeURIComponent(id)}/${action}`, { method: "POST", replayAfterRefresh: false });
