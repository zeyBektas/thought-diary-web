import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import InvitationPage from "@/app/invitations/accept/page";
import VerifyEmailPage from "@/app/verify-email/page";
import { acceptInvitation, confirmVerification, invitationStatus, registerInvitee, requestVerification } from "@/lib/api/invitations";

const mocks = vi.hoisted(() => ({ auth: { isLoading: false, isAuthenticated: false, currentUser: null as null | { email: string }, signIn: vi.fn(), retryIdentity: vi.fn() }, refresh: vi.fn() }));
vi.mock("@/components/auth/auth-provider", () => ({ useAuth: () => mocks.auth }));
vi.mock("@/components/organizations/organization-context-provider", () => ({ useOrganizationContext: () => ({ refreshMemberships: mocks.refresh }) }));
vi.mock("@/components/organizations/organization-selector", () => ({ OrganizationSelector: () => <p>Organization selector</p> }));
vi.mock("@/lib/api/invitations", () => ({ invitationStatus: vi.fn(), registerInvitee: vi.fn(), acceptInvitation: vi.fn(), requestVerification: vi.fn(), confirmVerification: vi.fn() }));
vi.mock("@/lib/api/auth", () => ({ login: vi.fn() }));
const token = "abcdefghijklmnopqrstuvwxyz0123456789ABCDEFG";
const status = vi.mocked(invitationStatus);
beforeEach(() => { window.history.replaceState(null, "", `/invitations/accept#token=${token}`); status.mockResolvedValue({ status: "PENDING" }); mocks.auth.isAuthenticated = false; mocks.auth.currentUser = null; });
afterEach(() => { cleanup(); vi.clearAllMocks(); window.sessionStorage.clear(); window.localStorage.clear(); });

it.each([["INVALID", "invalid or unavailable"], ["EXPIRED", "expired"], ["REVOKED", "cancelled"], ["ACCEPTED", "already been used"], ["DECLINED", "declined"]] as const)("displays %s feedback and removes the token from the URL", async (value, message) => {
  status.mockResolvedValue({ status: value }); render(<InvitationPage />);
  expect(await screen.findByText(new RegExp(message))).toBeTruthy();
  expect(window.location.hash).toBe(""); expect(window.localStorage.length).toBe(0); expect(window.sessionStorage.length).toBe(0);
});

it("registers without exposing account existence, retaining the invitation only in memory", async () => {
  vi.mocked(registerInvitee).mockResolvedValue({ message: "If registration is possible, sign in and verify your email to continue." });
  render(<InvitationPage />); fireEvent.click(await screen.findByRole("button", { name: "Register" }));
  fireEvent.change(screen.getByLabelText("First name"), { target: { value: "Test" } });
  fireEvent.change(screen.getByLabelText("Last name"), { target: { value: "Person" } });
  fireEvent.change(screen.getByLabelText("Password"), { target: { value: "safe-password" } });
  fireEvent.click(screen.getByRole("button", { name: "Continue" }));
  expect(await screen.findByText(/If registration is possible/)).toBeTruthy();
  expect(registerInvitee).toHaveBeenCalledWith({ token, firstName: "Test", lastName: "Person", password: "safe-password" });
  expect(window.location.hash).toBe(""); expect(window.sessionStorage.length).toBe(0);
});

it("requests verification, accepts once and refreshes identity and memberships", async () => {
  mocks.auth.isAuthenticated = true; mocks.auth.currentUser = { email: "test@example.test" };
  vi.mocked(requestVerification).mockResolvedValue({ verified: false });
  let resolve!: (value: { membership: { organizationId: string } }) => void;
  vi.mocked(acceptInvitation).mockReturnValue(new Promise((done) => { resolve = done; }));
  render(<InvitationPage />);
  fireEvent.click(await screen.findByRole("button", { name: "Request email verification" }));
  expect(await screen.findByText(/Verification email sent/)).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Accept invitation" }));
  fireEvent.click(screen.getByRole("button", { name: "Accept invitation" }));
  expect(acceptInvitation).toHaveBeenCalledTimes(1);
  resolve({ membership: { organizationId: "org" } });
  expect(await screen.findByText(/Invitation accepted/)).toBeTruthy();
  expect(mocks.auth.retryIdentity).toHaveBeenCalled(); expect(mocks.refresh).toHaveBeenCalled();
});

it("confirms the normal verification challenge without persisting it", async () => {
  mocks.auth.isAuthenticated = true; mocks.auth.currentUser = { email: "test@example.test" };
  vi.mocked(confirmVerification).mockResolvedValue({ verified: true });
  window.history.replaceState(null, "", `/verify-email#token=${token}`); render(<VerifyEmailPage />);
  fireEvent.click(await screen.findByRole("button", { name: "Verify email" }));
  await waitFor(() => expect(confirmVerification).toHaveBeenCalledWith(token));
  expect(await screen.findByText(/Email verified/)).toBeTruthy(); expect(window.location.hash).toBe("");
});

it("does not log invitation secrets when checking a link", async () => {
  const log = vi.spyOn(console, "log"); const warn = vi.spyOn(console, "warn"); const error = vi.spyOn(console, "error");
  render(<InvitationPage />); await screen.findByRole("button", { name: "Register" });
  expect(JSON.stringify([log.mock.calls, warn.mock.calls, error.mock.calls])).not.toContain(token);
  log.mockRestore(); warn.mockRestore(); error.mockRestore();
});

it("signs an existing user in without navigating away from the invitation", async () => {
  const { login } = await import("@/lib/api/auth");
  vi.mocked(login).mockResolvedValue({ accessToken: "access", refreshToken: "refresh", user: {} as never });
  render(<InvitationPage />);
  fireEvent.change(await screen.findByLabelText("Email"), { target: { value: "invitee@example.test" } });
  fireEvent.change(screen.getByLabelText("Password"), { target: { value: "password" } });
  fireEvent.click(screen.getAllByRole("button", { name: "Sign in" }).at(-1)!);
  await waitFor(() => expect(mocks.auth.signIn).toHaveBeenCalled());
  expect(login).toHaveBeenCalledWith({ email: "invitee@example.test", password: "password" });
});

it("shows invalid or expired verification feedback", async () => {
  mocks.auth.isAuthenticated = true; mocks.auth.currentUser = { email: "test@example.test" };
  vi.mocked(confirmVerification).mockRejectedValue(new Error("invalid"));
  window.history.replaceState(null, "", `/verify-email#token=${token}`); render(<VerifyEmailPage />);
  fireEvent.click(await screen.findByRole("button", { name: "Verify email" }));
  await screen.findByRole("alert");
  expect(screen.getByRole("alert").textContent).toMatch(/invalid or expired/);
});
