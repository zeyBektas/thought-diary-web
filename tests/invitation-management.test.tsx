import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { Invitations } from "@/components/organizations/invitations";
import { changeInvitation, createInvitation, listInvitations } from "@/lib/api/invitations";
import { getAdminOrganization } from "@/lib/api/admin-organizations";
import { alpha, beta, episode, memberId } from "./fixtures/organizations";
import { verifiedUser } from "./fixtures/current-user";

const state = vi.hoisted(() => ({ currentUser: null as unknown, selection: null as unknown, isCurrentContext: () => true }));
vi.mock("@/components/auth/auth-provider", () => ({ useAuth: () => ({ currentUser: state.currentUser, session: { accessToken: "access" }, sessionGeneration: 1, identityRevision: 1 }) }));
vi.mock("@/lib/auth/session", () => ({ getAccessToken: () => "access", readVerifiedIdentity: () => ({ currentUser: state.currentUser, sessionGeneration: 1, identityRevision: 1 }) }));
vi.mock("@/components/organizations/organization-context-provider", () => ({ useOrganizationContext: () => ({ selection: state.selection, isCurrentContext: state.isCurrentContext }) }));
vi.mock("@/components/organizations/organization-selector", () => ({ OrganizationSelector: () => null }));
vi.mock("@/lib/api/invitations", () => ({ listInvitations: vi.fn(), createInvitation: vi.fn(), changeInvitation: vi.fn() }));
vi.mock("@/lib/api/admin-organizations", async (original) => ({ ...await original<typeof import("@/lib/api/admin-organizations")>(), getAdminOrganization: vi.fn() }));
const list = vi.mocked(listInvitations);
const entry = { id: "invitation", organizationId: alpha.id, email: "client@example.test", type: "CLIENT" as const, status: "PENDING" as const, expiresAt: "2027-01-01T00:00:00Z" };
function activeOrganization() { vi.mocked(getAdminOrganization).mockResolvedValue({ ...alpha, suspendedAt: null, suspendedById: null, suspensionReason: null, reactivatedAt: null } as never); }
function select(org = alpha, permission: "ORG_ADMIN" | "MEMBER" = "ORG_ADMIN", generation = 1) { state.selection = { phase: "active", context: { organization: org, membership: episode(org, { permission }), generation } }; }
afterEach(() => { cleanup(); vi.resetAllMocks(); });

it("limits organization controls to the active organization admin", async () => {
  state.currentUser = verifiedUser(["CLIENT"], false, memberId); select(alpha, "MEMBER"); render(<Invitations id={alpha.id} />);
  expect(screen.getByText(/Select this organization/)).toBeTruthy(); expect(list).not.toHaveBeenCalled();
});

it("lists, creates, resends and cancels invitations for platform administrators", async () => {
  state.currentUser = verifiedUser(["PLATFORM_ADMIN"], false, memberId); select(); list.mockResolvedValue([entry]);
  activeOrganization();
  vi.mocked(createInvitation).mockResolvedValue(entry); vi.mocked(changeInvitation).mockResolvedValue(entry);
  render(<Invitations id={alpha.id} platform />);
  expect(await screen.findByText(/client@example.test/)).toBeTruthy();
  fireEvent.change(screen.getByLabelText("Email"), { target: { value: "next@example.test" } });
  fireEvent.change(screen.getByLabelText("Invite as"), { target: { value: "COUNSELOR" } });
  fireEvent.click(screen.getByRole("button", { name: "Send invitation" }));
  await waitFor(() => expect(createInvitation).toHaveBeenCalledWith(alpha.id, "next@example.test", "COUNSELOR"));
  await waitFor(() => expect(screen.getByRole<HTMLButtonElement>("button", { name: "Resend" }).disabled).toBe(false));
  fireEvent.click(screen.getByRole("button", { name: "Resend" }));
  await waitFor(() => expect(changeInvitation).toHaveBeenCalledWith(alpha.id, entry.id, "resend"));
  await waitFor(() => expect(screen.getByRole<HTMLButtonElement>("button", { name: "Cancel invitation" }).disabled).toBe(false));
  fireEvent.click(screen.getByRole("button", { name: "Cancel invitation" }));
  await waitFor(() => expect(changeInvitation).toHaveBeenCalledWith(alpha.id, entry.id, "revoke"));
});

it("discards an old organization's delayed response after switching", async () => {
  state.currentUser = verifiedUser(["CLIENT"], false, memberId); select();
  let resolve!: (value: typeof entry[]) => void;
  list.mockReturnValueOnce(new Promise((done) => { resolve = done; })).mockResolvedValue([]);
  const view = render(<Invitations id={alpha.id} />); await waitFor(() => expect(list).toHaveBeenCalled());
  select(beta, "ORG_ADMIN", 2); view.rerender(<Invitations id={beta.id} />);
  expect(await screen.findByText("No invitations yet.")).toBeTruthy();
  await act(async () => resolve([entry])); expect(screen.queryByText(/client@example.test/)).toBeNull();
});

it("prevents duplicate invitation submissions and reports server errors", async () => {
  state.currentUser = verifiedUser(["PLATFORM_ADMIN"], false, memberId); select(); list.mockResolvedValue([]);
  activeOrganization();
  let reject!: (reason: Error) => void;
  vi.mocked(createInvitation).mockReturnValue(new Promise((_, fail) => { reject = fail; }));
  render(<Invitations id={alpha.id} platform />); await screen.findByText("No invitations yet.");
  fireEvent.change(screen.getByLabelText("Email"), { target: { value: "next@example.test" } });
  fireEvent.click(screen.getByRole("button", { name: "Send invitation" }));
  fireEvent.click(screen.getByRole("button", { name: "Send invitation" }));
  expect(createInvitation).toHaveBeenCalledTimes(1);
  await act(async () => reject(new Error("Invitation rejected")));
  expect(await screen.findByRole("alert")).toBeTruthy();
});

it("does not expose platform controls to an ordinary user", () => {
  state.currentUser = verifiedUser(["CLIENT"], false, memberId); select();
  render(<Invitations id={alpha.id} platform />);
  expect(screen.getByRole("alert").textContent).toMatch(/do not have access/); expect(list).not.toHaveBeenCalled();
});

it("allows a platform administrator to cancel, but not create or resend, while suspended", async () => {
  state.currentUser = verifiedUser(["PLATFORM_ADMIN"], false, memberId); select(); list.mockResolvedValue([entry]);
  vi.mocked(getAdminOrganization).mockResolvedValue({ ...alpha, status: "SUSPENDED" } as never);
  render(<Invitations id={alpha.id} platform />);
  await screen.findByText(/client@example.test/);
  expect(screen.getByRole<HTMLButtonElement>("button", { name: "Send invitation" }).disabled).toBe(true);
  expect(screen.getByRole<HTMLButtonElement>("button", { name: "Resend" }).disabled).toBe(true);
  expect(screen.getByRole<HTMLButtonElement>("button", { name: "Cancel invitation" }).disabled).toBe(false);
});
