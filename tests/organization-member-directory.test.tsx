import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import OrganizationAdminLayout from "@/app/admin/organizations/layout";
import AdminMembers from "@/app/admin/organizations/[id]/members/page";
import ScopedMembers from "@/app/organizations/[organizationId]/members/page";
import { AuthProvider } from "@/components/auth/auth-provider";
import { OrganizationContextProvider } from "@/components/organizations/organization-context-provider";
import { OrganizationSelector } from "@/components/organizations/organization-selector";
import { getAdminOrganization } from "@/lib/api/admin-organizations";
import { getCurrentUser } from "@/lib/api/auth";
import { ApiError } from "@/lib/api/client";
import {
  decideOrganizationMembership, getMemberOrganization, getOrganizationMembership, leaveOrganizationMembership, listMyOrganizationMemberships, listOrganizationMembers,
} from "@/lib/api/organizations";
import { clearSession, readSession, reconcileSession, saveSession } from "@/lib/auth/session";
import { readOrganizationPreference, writeOrganizationPreference } from "@/lib/organizations/preference";
import type { CurrentUserResponse } from "@/types/api";
import type { DirectoryMembership, MembershipEpisode } from "@/types/organizations";
import { verifiedUser } from "./fixtures/current-user";
import { alpha, beta, episode, memberId } from "./fixtures/organizations";

const nav = vi.hoisted(() => ({ id: "a12bf9df-9111-44d3-81dc-c1939a99b152", replace: vi.fn() }));
vi.mock("next/navigation", () => ({ useParams: () => ({ id: nav.id, organizationId: nav.id }), usePathname: () => `/organizations/${nav.id}/members`, useRouter: () => ({ replace: nav.replace }) }));
vi.mock("@/lib/api/auth", () => ({ getCurrentUser: vi.fn(), refresh: vi.fn(), logout: vi.fn() }));
vi.mock("@/lib/api/admin-organizations", async (original) => ({
  ...await original<typeof import("@/lib/api/admin-organizations")>(), getAdminOrganization: vi.fn(),
}));
vi.mock("@/lib/api/organizations", () => ({
  decideOrganizationMembership: vi.fn(), getMemberOrganization: vi.fn(), getOrganizationMembership: vi.fn(), leaveOrganizationMembership: vi.fn(),
  listMyOrganizationMemberships: vi.fn(), listOrganizationMembers: vi.fn(),
}));

Object.defineProperties(HTMLDialogElement.prototype, {
  showModal: { configurable: true, value(this: HTMLDialogElement) { this.open = true; } },
  close: { configurable: true, value(this: HTMLDialogElement) { this.open = false; } },
});

const client = verifiedUser(["CLIENT"], false, memberId);
const admin = verifiedUser(["PLATFORM_ADMIN"], false, memberId);
const myAdminEpisode = episode(alpha, { permission: "ORG_ADMIN" });
const adminOrganization = { ...alpha, suspendedAt: null, suspendedById: null, suspensionReason: null, reactivatedAt: null } as const;
const makeRow = (name: string, overrides: Partial<MembershipEpisode> = {}): DirectoryMembership => {
  const { organization, ...fields } = episode(alpha, { id: `episode-${name}`, userId: `user-${name}`, ...overrides });
  expect(organization.id).toBe(alpha.id);
  return { ...fields, user: { firstName: name, lastName: "Test", username: null } };
};
const row = makeRow("Target", { acceptedAt: null });
const otherAdmin = makeRow("Other Admin", { permission: "ORG_ADMIN" });
const identity = vi.mocked(getCurrentUser);
const discovery = vi.mocked(listMyOrganizationMemberships);
const validate = vi.mocked(getMemberOrganization);
const globalDetail = vi.mocked(getAdminOrganization);
const list = vi.mocked(listOrganizationMembers);
const detail = vi.mocked(getOrganizationMembership);
const write = vi.mocked(decideOrganizationMembership);
const leave = vi.mocked(leaveOrganizationMembership);

function open(mode: "global" | "scoped" | "selector" = "scoped", user = mode === "global" ? admin : client) {
  saveSession({ accessToken: "synthetic", refreshToken: "synthetic-refresh", currentUser: admin }, false);
  if (!identity.getMockImplementation()) identity.mockResolvedValue(user);
  if (!discovery.getMockImplementation()) discovery.mockResolvedValue(mode === "global" ? [] : [myAdminEpisode]);
  validate.mockResolvedValue(alpha);
  globalDetail.mockResolvedValue(adminOrganization);
  return render(<AuthProvider><OrganizationContextProvider>
    {mode === "global" ? <OrganizationAdminLayout><AdminMembers /></OrganizationAdminLayout>
      : mode === "selector" ? <OrganizationSelector counselor /> : <ScopedMembers />}
  </OrganizationContextProvider></AuthProvider>);
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { resolve, promise };
}

async function clickReady(name: string) {
  const choice = await screen.findByRole<HTMLButtonElement>("button", { name });
  await waitFor(() => expect(choice.disabled).toBe(false));
  fireEvent.click(choice);
}

function setReason(value: string) {
  fireEvent.change(screen.getByLabelText("Reason"), { target: { value } });
}

afterEach(() => {
  cleanup();
  clearSession(false);
  window.sessionStorage.clear();
  vi.resetAllMocks();
  nav.id = alpha.id;
});

it("loads only after verified identity and context, keeping server-order history, permission and acceptance separate", async () => {
  const verification = deferred<CurrentUserResponse>();
  identity.mockReturnValue(verification.promise);
  const suspended = makeRow("Suspended", { status: "SUSPENDED" });
  const left = makeRow("Left Admin", { status: "LEFT", permission: "ORG_ADMIN", leftAt: alpha.updatedAt });
  const removed = makeRow("Removed", { status: "REMOVED", removedAt: alpha.updatedAt });
  list.mockResolvedValue([row, otherAdmin, suspended, left, removed]);
  open();
  await waitFor(() => expect(identity).toHaveBeenCalled());
  expect(list).not.toHaveBeenCalled();
  await act(async () => verification.resolve(client));
  const rows = within(await screen.findByRole("list", { name: "Membership episodes" })).getAllByRole("listitem");
  expect(rows.map((item) => within(item).getByRole("heading").textContent)).toEqual(["Target Test", "Other Admin Test", "Suspended Test", "Left Admin Test", "Removed Test"]);
  expect(within(rows[0]).getByText("Unaccepted")).toBeTruthy();
  expect(within(rows[0]).getByRole("button", { name: "Suspend Target Test" })).toBeTruthy();
  expect(within(rows[1]).getByText("Organization Admin")).toBeTruthy();
  expect(within(rows[1]).queryAllByRole("button")).toHaveLength(0);
  expect(within(rows[2]).getAllByRole("button").map((button) => button.textContent)).toEqual(["Remove"]);
  expect(within(rows[3]).getByText("Left on")).toBeTruthy();
  expect(within(rows[4]).getByText("Removed on")).toBeTruthy();
  expect(rows.slice(3).every((item) => within(item).queryAllByRole("button").length === 0)).toBe(true);
});

it.each(["ordinary", "cross-organization"])("denies %s scoped access before a roster request", async (kind) => {
  if (kind === "ordinary") discovery.mockResolvedValue([episode()]);
  else nav.id = beta.id;
  open();
  await screen.findByText("Current organization: " + alpha.name);
  expect(screen.getByText(/Select a validated organization where you are an active Organization Admin/)).toBeTruthy();
  expect(list).not.toHaveBeenCalled();
  expect(globalDetail).not.toHaveBeenCalled();
});

it("allows a verified global admin without membership but not legacy ADMIN", async () => {
  list.mockResolvedValue([otherAdmin]);
  const view = open("global");
  expect(await screen.findByRole("button", { name: "Suspend Other Admin Test" })).toBeTruthy();
  expect(globalDetail).toHaveBeenCalledWith(alpha.id, expect.any(AbortSignal));
  expect(validate).not.toHaveBeenCalled();
  expect(screen.queryByRole("button", { name: "Leave organization" })).toBeNull();
  identity.mockResolvedValue(verifiedUser(["ADMIN"], false, memberId));
  await act(async () => { await reconcileSession({ fresh: true }); });
  await screen.findByText("You do not have access to this area.");
  expect(screen.queryByText("Other Admin Test")).toBeNull();
  expect(list).toHaveBeenCalledTimes(1);
  view.unmount();
});

it("shows loading, a retryable roster error, and an empty result", async () => {
  list.mockRejectedValueOnce(new TypeError("Offline")).mockResolvedValue([]);
  open("global");
  await screen.findByText("Members could not be loaded. Try again.");
  await clickReady("Retry members");
  await screen.findByText("There are no membership episodes.");
});

it("preflights the episode, validates and trims the reason, and disables duplicate writes", async () => {
  const fresh = deferred<DirectoryMembership>();
  const result = deferred<MembershipEpisode>();
  const suspended = { ...row, status: "SUSPENDED" } as const;
  list.mockResolvedValueOnce([row]).mockResolvedValueOnce([suspended]);
  detail.mockReturnValueOnce(fresh.promise);
  write.mockReturnValueOnce(result.promise);
  open();
  await clickReady("Suspend Target Test");
  expect(detail).toHaveBeenCalledWith(alpha.id, row.id, expect.any(AbortSignal));
  expect(screen.queryByRole("dialog")).toBeNull();
  await act(async () => fresh.resolve(row));
  const dialog = await screen.findByRole("dialog", { name: "Suspend Target Test" });
  expect(within(dialog).getByText("Current membership status: Active")).toBeTruthy();
  for (const reason of [" ", "a".repeat(501), "a<b", "a\u0085b", "a\u2028b"]) {
    setReason(reason);
    await clickReady("Confirm suspend");
    expect(screen.getByLabelText("Reason").getAttribute("aria-invalid")).toBe("true");
  }
  expect(write).not.toHaveBeenCalled();
  setReason("  Synthetic reason  ");
  await clickReady("Confirm suspend");
  fireEvent.submit(dialog.querySelector("form")!);
  expect(write).toHaveBeenCalledExactlyOnceWith(alpha.id, row.id, "suspend", "Synthetic reason");
  await act(async () => result.resolve(suspended));
  await screen.findByText(/^Membership suspended\./);
  expect(await screen.findByRole("button", { name: "Remove Target Test" })).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Suspend Target Test" })).toBeNull();
  expect(readOrganizationPreference(memberId)).toBe(alpha.id);
});

it("refreshes a changed or missing target without allowing the old confirmation", async () => {
  list.mockResolvedValueOnce([row]).mockResolvedValue([]);
  detail.mockRejectedValueOnce(new ApiError("Missing", 404));
  open();
  await clickReady("Suspend Target Test");
  await screen.findByText("This membership episode is unavailable.");
  await screen.findByText("There are no membership episodes.");
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(write).not.toHaveBeenCalled();
});

it.each([new ApiError("Conflict", 409), new ApiError("Unavailable", 503), new TypeError("Offline")])("recovers from %s without replaying and retains the draft for new confirmation", async (error) => {
  list.mockResolvedValue([row]);
  detail.mockResolvedValue(row);
  write.mockRejectedValueOnce(error);
  open();
  await clickReady("Remove Target Test");
  await screen.findByRole("dialog");
  setReason("Keep this draft");
  await clickReady("Confirm remove");
  await screen.findByText(/before confirming again/);
  await screen.findByRole("button", { name: "Remove Target Test" });
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(write).toHaveBeenCalledTimes(1);
  expect(detail).toHaveBeenCalledTimes(2);
  expect(discovery).toHaveBeenCalledTimes(2);
  await clickReady("Remove Target Test");
  await screen.findByRole("dialog");
  expect(screen.getByLabelText<HTMLInputElement>("Reason").value).toBe("Keep this draft");
  expect(detail).toHaveBeenCalledTimes(3);
  expect(write).toHaveBeenCalledTimes(1);
});

it("withholds the directory after demotion without clearing valid ordinary context or logging out", async () => {
  discovery.mockResolvedValueOnce([myAdminEpisode]).mockResolvedValueOnce([episode()]);
  list.mockResolvedValue([row]);
  detail.mockResolvedValue(row);
  write.mockRejectedValueOnce(new ApiError("Forbidden", 403));
  open();
  await clickReady("Suspend Target Test");
  await screen.findByRole("dialog");
  setReason("Test reason");
  await clickReady("Confirm suspend");
  await screen.findByText("You do not have access to this member directory.");
  await screen.findByText("Current organization: " + alpha.name);
  expect(screen.queryByRole("list", { name: "Membership episodes" })).toBeNull();
  expect(screen.queryByRole("link", { name: "Members" })).toBeNull();
  expect(readSession()?.accessToken).toBe("synthetic");
  expect(list).toHaveBeenCalledTimes(1);
});

it.each(["suspend", "remove"] as const)("clears the global admin's own selected context after %s", async (action) => {
  const own = makeRow("Self", { id: myAdminEpisode.id, userId: memberId, permission: "ORG_ADMIN" });
  const ended: DirectoryMembership = { ...own, status: action === "suspend" ? "SUSPENDED" : "REMOVED" };
  discovery.mockResolvedValueOnce([myAdminEpisode]).mockResolvedValueOnce([{ ...myAdminEpisode, status: ended.status }]);
  writeOrganizationPreference(memberId, alpha.id);
  list.mockResolvedValueOnce([own]).mockResolvedValueOnce([ended]);
  detail.mockResolvedValueOnce(own);
  write.mockResolvedValueOnce(ended);
  open("global");
  await waitFor(() => expect(validate).toHaveBeenCalledWith(alpha.id, expect.any(AbortSignal)));
  await clickReady(action === "suspend" ? "Suspend Self Test" : "Remove Self Test");
  await screen.findByRole("dialog");
  setReason("Synthetic self-transition");
  await clickReady(`Confirm ${action}`);
  await screen.findByText(action === "suspend" ? /^Membership suspended\./ : /^Membership removed\./);
  expect(readOrganizationPreference(memberId)).toBeNull();
  expect(discovery).toHaveBeenCalledTimes(2);
  expect(await screen.findByRole("heading", { name: "Self Test" })).toBeTruthy();
  expect(readSession()?.accessToken).toBe("synthetic");
});

it("drops a delayed roster on context change even if the request completes", async () => {
  const late = deferred<DirectoryMembership[]>();
  list.mockReturnValue(late.promise);
  open();
  await waitFor(() => expect(list).toHaveBeenCalledTimes(1));
  fireEvent.change(screen.getByRole("combobox"), { target: { value: "personal" } });
  expect(list.mock.calls[0][1]?.aborted).toBe(true);
  await act(async () => late.resolve([row]));
  expect(screen.queryByText("Target Test")).toBeNull();
  expect(screen.queryByRole("button", { name: "Leave organization" })).toBeNull();
  expect(list).toHaveBeenCalledTimes(1);
});

it.each(["MEMBER", "ORG_ADMIN"] as const)("confirms %s self-leave and clears context/preference before discovery finishes", async (permission) => {
  const own = episode(alpha, { permission });
  const next = deferred<(typeof own)[]>();
  discovery.mockResolvedValueOnce([own]).mockResolvedValueOnce([own]).mockReturnValueOnce(next.promise);
  leave.mockResolvedValueOnce({ ...own, status: "LEFT", leftAt: alpha.updatedAt });
  open("selector");
  await clickReady("Leave organization");
  expect(screen.getByText(/Rejoining creates a new membership/)).toBeTruthy();
  expect(leave).not.toHaveBeenCalled();
  await clickReady("Confirm leave");
  await screen.findByText("You left the organization. Your personal work is unchanged.");
  expect(leave).toHaveBeenCalledExactlyOnceWith(alpha.id);
  expect(readOrganizationPreference(memberId)).toBeNull();
  expect(screen.queryByText("Current organization: " + alpha.name)).toBeNull();
  expect(readSession()?.accessToken).toBe("synthetic");
  await act(async () => next.resolve([episode(beta)]));
  expect(screen.getByRole<HTMLSelectElement>("combobox").value).toBe("personal");
});

it("does not apply a leave confirmation to a replacement membership episode", async () => {
  const changed = episode(alpha, { id: "new-episode" });
  discovery.mockResolvedValueOnce([myAdminEpisode]).mockResolvedValue([changed]);
  open("selector");
  await clickReady("Leave organization");
  await clickReady("Confirm leave");
  await screen.findByText(/Your membership changed/);
  expect(leave).not.toHaveBeenCalled();
  expect(screen.queryByRole("dialog")).toBeNull();
});

it("rechecks context after an uncertain self-leave and does not repeat it", async () => {
  discovery.mockResolvedValueOnce([myAdminEpisode]).mockResolvedValueOnce([myAdminEpisode])
    .mockResolvedValueOnce([{ ...myAdminEpisode, status: "LEFT", leftAt: alpha.updatedAt }]);
  leave.mockRejectedValueOnce(new TypeError("Offline"));
  open("selector");
  await clickReady("Leave organization");
  await clickReady("Confirm leave");
  await screen.findByText(/Leaving could not be confirmed/);
  await screen.findByText("This organization is no longer available to you.");
  expect(leave).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole("button", { name: "Leave organization" })).toBeNull();
  expect(readOrganizationPreference(memberId)).toBeNull();
});
