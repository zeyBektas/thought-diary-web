import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import OrganizationAdminLayout from "@/app/admin/organizations/layout";
import AdminMembers from "@/app/admin/organizations/[id]/members/page";
import { MembershipHistory } from "@/components/organizations/membership-history";
import ScopedMembers from "@/app/organizations/[organizationId]/members/page";
import { AuthProvider } from "@/components/auth/auth-provider";
import { OrganizationContextProvider } from "@/components/organizations/organization-context-provider";
import { OrganizationSelector } from "@/components/organizations/organization-selector";
import { getAdminOrganization } from "@/lib/api/admin-organizations";
import { getCurrentUser } from "@/lib/api/auth";
import { ApiError } from "@/lib/api/client";
import {
  admitOrganizationMember, changeOrganizationPermission, decideOrganizationMembership, getMemberOrganization,
  getMembershipHistory, getOrganizationMembership, leaveOrganizationMembership, listMyOrganizationMemberships, listOrganizationMembers,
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
  admitOrganizationMember: vi.fn(), changeOrganizationPermission: vi.fn(), getMembershipHistory: vi.fn(),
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
const admit = vi.mocked(admitOrganizationMember);
const changePermission = vi.mocked(changeOrganizationPermission);
const history = vi.mocked(getMembershipHistory);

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
  const suspended = { ...row, status: "SUSPENDED", revision: row.revision + 1 } as const;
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
  expect(write).toHaveBeenCalledExactlyOnceWith(alpha.id, row.id, "suspend", { reason: "Synthetic reason", expectedRevision: row.revision });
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
  discovery.mockResolvedValueOnce([myAdminEpisode]).mockResolvedValue([episode()]);
  list.mockResolvedValue([row]);
  detail.mockResolvedValue(row);
  write.mockRejectedValueOnce(new ApiError("Forbidden", 403));
  open();
  await clickReady("Suspend Target Test");
  await screen.findByRole("dialog");
  setReason("Test reason");
  await clickReady("Confirm suspend");
  await screen.findByText("You no longer have access to this member directory.");
  expect(screen.queryByText(/suspended/)).toBeNull();
  await screen.findByText("Current organization: " + alpha.name);
  expect(screen.queryByRole("list", { name: "Membership episodes" })).toBeNull();
  expect(screen.queryByRole("link", { name: "Members" })).toBeNull();
  expect(readSession()?.accessToken).toBe("synthetic");
  expect(list).toHaveBeenCalledTimes(1);
});

it.each(["suspend", "remove"] as const)("clears the global admin's own selected context after %s", async (action) => {
  const own = makeRow("Self", { id: myAdminEpisode.id, userId: memberId, permission: "ORG_ADMIN" });
  const ended: DirectoryMembership = { ...own, status: action === "suspend" ? "SUSPENDED" : "REMOVED", revision: own.revision + 1 };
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
  leave.mockResolvedValueOnce({ ...own, status: "LEFT", leftAt: alpha.updatedAt, revision: own.revision + 1 });
  open("selector");
  await clickReady("Leave organization");
  expect(screen.getByText(/Rejoining creates a new membership/)).toBeTruthy();
  expect(leave).not.toHaveBeenCalled();
  await clickReady("Confirm leave");
  await screen.findByText("You left the organization. Your personal work is unchanged.");
  expect(leave).toHaveBeenCalledExactlyOnceWith(alpha.id, { membershipId: own.id, expectedRevision: own.revision });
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

it("validates direct admission and refreshes the roster without escalating permission", async () => {
  const result = deferred<MembershipEpisode>();
  const admitted = makeRow("Admitted", { userId: beta.id });
  list.mockResolvedValueOnce([]).mockResolvedValueOnce([admitted]);
  admit.mockReturnValueOnce(result.promise);
  open("global");
  await clickReady("Admit member");
  expect(screen.getByText("Enter a valid user UUID.")).toBeTruthy();
  fireEvent.change(screen.getByLabelText("User UUID"), { target: { value: beta.id } });
  await clickReady("Admit member");
  expect(screen.getByLabelText("Admission reason").getAttribute("aria-invalid")).toBe("true");
  expect(admit).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText("Admission reason"), { target: { value: " Synthetic admission " } });
  await clickReady("Admit member");
  fireEvent.submit(screen.getByRole("form", { name: "Direct admission" }));
  expect(admit).toHaveBeenCalledExactlyOnceWith(alpha.id, { userId: beta.id, reason: "Synthetic admission" });
  await act(async () => result.resolve(admitted));
  await screen.findByText("User admitted as an active Member.");
  await screen.findByRole("heading", { name: "Admitted Test" });
  expect(list).toHaveBeenCalledTimes(2);
  expect(changePermission).not.toHaveBeenCalled();
});

it.each([
  ["MEMBERSHIP_EMAIL_UNVERIFIED", "The account must have a verified email before admission."],
  ["MEMBERSHIP_ALREADY_CURRENT", "This user already has an active or suspended membership episode."],
])("handles admission conflict %s without replay", async (code, message) => {
  list.mockResolvedValue([]);
  admit.mockRejectedValueOnce(new ApiError("Internal message", 409, code));
  open("global");
  fireEvent.change(await screen.findByLabelText("User UUID"), { target: { value: beta.id } });
  fireEvent.change(screen.getByLabelText("Admission reason"), { target: { value: "Synthetic admission" } });
  await clickReady("Admit member");
  await screen.findByText(message);
  await screen.findByLabelText("User UUID");
  expect(admit).toHaveBeenCalledTimes(1);
});

it("requires a new permission confirmation after a stale revision and submits the refreshed revision", async () => {
  const target = makeRow("Promotion", { revision: 3 });
  const refreshed = { ...target, revision: 5 };
  const updated = { ...refreshed, revision: 6, permission: "ORG_ADMIN" } as const;
  list.mockResolvedValueOnce([target]).mockResolvedValueOnce([refreshed]).mockResolvedValueOnce([updated]);
  detail.mockResolvedValueOnce(target).mockResolvedValue(refreshed);
  changePermission.mockRejectedValueOnce(new ApiError("Conflict", 409, "MEMBERSHIP_STALE")).mockResolvedValueOnce(updated);
  open("global");
  await clickReady("Promote Promotion Test");
  const dialog = await screen.findByRole("dialog");
  expect(within(dialog).getByText(/does not grant access to diary content/)).toBeTruthy();
  await clickReady("Confirm promote");
  expect(changePermission).not.toHaveBeenCalled();
  setReason("Keep this draft");
  await clickReady("Confirm promote");
  await screen.findByText(/changed since you reviewed it/);
  expect(screen.queryByRole("dialog")).toBeNull();
  await clickReady("Promote Promotion Test");
  await screen.findByRole("dialog");
  expect(screen.getByLabelText<HTMLInputElement>("Reason").value).toBe("Keep this draft");
  expect(changePermission).toHaveBeenCalledExactlyOnceWith(alpha.id, target.id, {
    permission: "ORG_ADMIN", reason: "Keep this draft", expectedRevision: 3,
  });
  await clickReady("Confirm promote");
  await screen.findByText(/Membership permission changed to Organization Admin/);
  expect(changePermission).toHaveBeenLastCalledWith(alpha.id, target.id, {
    permission: "ORG_ADMIN", reason: "Keep this draft", expectedRevision: 5,
  });
  expect(await screen.findByRole("button", { name: "Demote Promotion Test" })).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Promote Promotion Test" })).toBeNull();
});

it("distinguishes a last-admin suspend conflict from stale revision and links back to the directory", async () => {
  list.mockResolvedValue([row]);
  detail.mockResolvedValue(row);
  write.mockRejectedValueOnce(new ApiError("Conflict", 409, "LAST_EFFECTIVE_ORG_ADMIN"));
  open();
  await clickReady("Suspend Target Test");
  await screen.findByRole("dialog");
  setReason("Synthetic reason");
  await clickReady("Confirm suspend");
  await screen.findByText("Assign another effective Organization Admin before making this change.");
  expect(screen.queryByText(/changed since you reviewed it/)).toBeNull();
  expect(screen.getByRole("link", { name: /Back to member directory/ }).getAttribute("href")).toBe(`/organizations/${alpha.id}/members`);
  expect(write).toHaveBeenCalledTimes(1);
});

it("explains a last-admin leave conflict without clearing selected context", async () => {
  leave.mockRejectedValueOnce(new ApiError("Conflict", 409, "LAST_EFFECTIVE_ORG_ADMIN"));
  open("selector");
  await clickReady("Leave organization");
  await clickReady("Confirm leave");
  await screen.findByText("Another effective Organization Admin must be assigned before you can leave.");
  expect(screen.getByText("Current organization: " + alpha.name)).toBeTruthy();
  expect(readOrganizationPreference(memberId)).toBe(alpha.id);
  expect(leave).toHaveBeenCalledTimes(1);
});

it("refuses to submit self-leave if the confirmed episode has been replaced", async () => {
  discovery.mockResolvedValueOnce([myAdminEpisode]).mockResolvedValue([{ ...myAdminEpisode, id: beta.id }]);
  open("selector");
  await clickReady("Leave organization");
  await clickReady("Confirm leave");
  await screen.findByText(/Your membership changed/);
  await screen.findByText("Current organization: " + alpha.name);
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(leave).not.toHaveBeenCalled();
  expect(readOrganizationPreference(memberId)).toBe(alpha.id);
});

const suspendedText = "Organization operations are temporarily unavailable because this organization is suspended.";
const neutralText = "This request was denied, and your current organization access could not be confirmed.";
const suspendedEpisode = { ...myAdminEpisode, organization: { ...myAdminEpisode.organization, status: "SUSPENDED" as const } };

async function confirmSuspension() {
  await clickReady("Suspend Target Test");
  await screen.findByRole("dialog");
  setReason("Synthetic reason");
  await clickReady("Confirm suspend");
}

it("explains a scoped 403 from a suspended organization without claiming lost access or logging out", async () => {
  discovery.mockResolvedValueOnce([myAdminEpisode]).mockResolvedValue([suspendedEpisode]);
  list.mockResolvedValue([row]);
  detail.mockResolvedValue(row);
  write.mockRejectedValueOnce(new ApiError("Forbidden", 403));
  open();
  await confirmSuspension();
  await screen.findByText(suspendedText);
  expect(screen.queryByText(/no longer have access/)).toBeNull();
  expect(screen.queryByRole("list", { name: "Membership episodes" })).toBeNull();
  expect(readSession()?.accessToken).toBe("synthetic");
  expect(write).toHaveBeenCalledTimes(1);
});

it("explains a scoped roster 403 from a suspended organization", async () => {
  discovery.mockResolvedValueOnce([myAdminEpisode]).mockResolvedValue([suspendedEpisode]);
  list.mockRejectedValueOnce(new ApiError("Forbidden", 403));
  open();
  await screen.findByText(suspendedText);
  expect(readSession()?.accessToken).toBe("synthetic");
});

it("uses neutral messaging when a fresh read does not explain a scoped 403", async () => {
  list.mockRejectedValueOnce(new ApiError("Forbidden", 403));
  open();
  await screen.findByText(neutralText);
  expect(screen.queryByText(suspendedText)).toBeNull();
  expect(screen.queryByText(/no longer have access/)).toBeNull();
  expect(readSession()?.accessToken).toBe("synthetic");
});

it.each([
  ["suspended organization", { ...adminOrganization, status: "SUSPENDED" as const }, suspendedText],
  ["active organization", adminOrganization, neutralText],
])("classifies a Platform Admin admission 403 for an %s", async (_label, organization, text) => {
  globalDetail.mockResolvedValueOnce(adminOrganization).mockResolvedValueOnce(organization);
  list.mockResolvedValue([]);
  admit.mockRejectedValueOnce(new ApiError("Forbidden", 403));
  open("global");
  await screen.findByText("There are no membership episodes.");
  fireEvent.change(screen.getByLabelText("User UUID"), { target: { value: beta.id } });
  fireEvent.change(screen.getByLabelText("Admission reason"), { target: { value: "Synthetic admission" } });
  await clickReady("Admit member");
  await screen.findByText(text);
  if (text === neutralText) expect(screen.queryByText(suspendedText)).toBeNull();
  expect(admit).toHaveBeenCalledTimes(1);
  expect(readSession()?.accessToken).toBe("synthetic");
});

it("reports lost Platform Admin authority when the organization re-read is itself refused", async () => {
  const target = makeRow("Promotion");
  globalDetail.mockResolvedValueOnce(adminOrganization).mockRejectedValueOnce(new ApiError("Forbidden", 403));
  list.mockResolvedValue([target]);
  detail.mockResolvedValue(target);
  changePermission.mockRejectedValueOnce(new ApiError("Forbidden", 403));
  open("global");
  await clickReady("Promote Promotion Test");
  await screen.findByRole("dialog");
  setReason("Synthetic reason");
  await clickReady("Confirm promote");
  await screen.findByText("You no longer have access to this member directory.");
  expect(changePermission).toHaveBeenCalledTimes(1);
});

it.each([
  ["a revision that skips ahead", { revision: 3 }],
  ["a revision that goes backwards", { revision: 0 }],
  ["a mismatched permission", { permission: "MEMBER" as const, revision: 2 }],
  ["another episode", { id: "episode-Other", revision: 2 }],
])("treats a permission response with %s as unconfirmed and refreshes instead of applying it", async (_label, overrides) => {
  const target = makeRow("Promotion");
  list.mockResolvedValue([target]);
  detail.mockResolvedValue(target);
  changePermission.mockResolvedValueOnce({ ...target, permission: "ORG_ADMIN", ...overrides });
  open("global");
  await clickReady("Promote Promotion Test");
  await screen.findByRole("dialog");
  setReason("Synthetic reason");
  await clickReady("Confirm promote");
  await screen.findByText("The result could not be confirmed. Review the latest membership before confirming again.");
  expect(screen.queryByText(/Membership permission changed/)).toBeNull();
  expect(await screen.findByRole("button", { name: "Promote Promotion Test" })).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Demote Promotion Test" })).toBeNull();
  expect(changePermission).toHaveBeenCalledTimes(1);
  expect(list).toHaveBeenCalledTimes(2);
});

it("explains a leave refused because the organization was suspended", async () => {
  discovery.mockResolvedValueOnce([myAdminEpisode]).mockResolvedValueOnce([myAdminEpisode]).mockResolvedValue([suspendedEpisode]);
  leave.mockRejectedValueOnce(new ApiError("Forbidden", 403));
  open("selector");
  await clickReady("Leave organization");
  await clickReady("Confirm leave");
  await screen.findByText(/You cannot leave right now\. Organization operations are temporarily unavailable/);
  expect(leave).toHaveBeenCalledTimes(1);
  expect(readSession()?.accessToken).toBe("synthetic");
});

it("explains a suspended organization found before submitting a leave", async () => {
  discovery.mockResolvedValueOnce([myAdminEpisode]).mockResolvedValue([suspendedEpisode]);
  open("selector");
  await clickReady("Leave organization");
  await clickReady("Confirm leave");
  await screen.findByText(/You cannot leave right now/);
  expect(leave).not.toHaveBeenCalled();
});

const auditedEpisodeId = "b8a10066-282b-4a9b-a398-f2a0db9d4855";
const historyEvent = {
  id: "be8f253c-8ab6-4a6e-a229-c3c88b94c224", actorUserId: beta.id, targetId: auditedEpisodeId, organizationId: alpha.id,
  action: "ORGANIZATION_ADMIN_ASSIGNED", result: "SUCCESS", createdAt: alpha.createdAt,
  metadata: { from: "MEMBER", to: "ORG_ADMIN", revision: 2, reason: "Synthetic staffing", private: { email: "hidden@example.test" } },
};

function openHistory(user = admin) {
  saveSession({ accessToken: "synthetic", refreshToken: "synthetic-refresh" }, false);
  identity.mockResolvedValue(user);
  return render(<AuthProvider><MembershipHistory organizationId={alpha.id} membershipId={auditedEpisodeId} /></AuthProvider>);
}

it("loads a known episode without roster access and renders only approved history fields", async () => {
  history.mockResolvedValue([
    historyEvent,
    { ...historyEvent, id: "unknown", action: "sensitive-unknown-action", metadata: { reason: "Private diary content", grantId: alpha.id } },
    { ...historyEvent, id: "withheld", metadata: { reason: "Contact hidden@example.test" } },
  ]);
  openHistory();
  const events = await screen.findByRole("list", { name: "Membership events" });
  expect(within(events).getByText("Synthetic staffing")).toBeTruthy();
  expect(within(events).getAllByText(beta.id)).toHaveLength(3);
  expect(within(events).getByText("Unrecognized membership event")).toBeTruthy();
  expect(within(events).getByText("Withheld")).toBeTruthy();
  expect(events.textContent).not.toMatch(/hidden@example.test|Private diary content|sensitive-unknown-action/);
  expect(list).not.toHaveBeenCalled();
  expect(globalDetail).not.toHaveBeenCalled();
  expect(history).toHaveBeenCalledExactlyOnceWith(alpha.id, auditedEpisodeId, expect.any(AbortSignal));
});

it("does not combine history from a different episode", async () => {
  history.mockResolvedValue([historyEvent, { ...historyEvent, targetId: beta.id }]);
  openHistory();
  await screen.findByText("Membership history could not be loaded.");
  expect(screen.queryByText("Synthetic staffing")).toBeNull();
});

it("supports an empty history response", async () => {
  history.mockResolvedValue([]);
  openHistory();
  await screen.findByText("No history was recorded for this episode.");
});

it("does not request history for legacy ADMIN", async () => {
  openHistory(verifiedUser(["ADMIN"], false, memberId));
  await waitFor(() => expect(identity).toHaveBeenCalled());
  expect(history).not.toHaveBeenCalled();
});
