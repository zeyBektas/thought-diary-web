import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import OrganizationAdminLayout from "@/app/admin/organizations/layout";
import OrganizationsPage from "@/app/admin/organizations/page";
import OrganizationDetailPage from "@/app/admin/organizations/[id]/page";
import { AuthProvider } from "@/components/auth/auth-provider";
import { getCurrentUser } from "@/lib/api/auth";
import { createAdminOrganization, getAdminOrganization, getOrganizationHistory, listAdminOrganizations, reactivateOrganization, suspendOrganization } from "@/lib/api/admin-organizations";
import { ApiError } from "@/lib/api/client";
import { clearSession, readSession, reconcileSession, saveSession } from "@/lib/auth/session";
import type { AdminOrganization } from "@/types/admin-organizations";
import type { CurrentUserResponse } from "@/types/api";
import { verifiedUser } from "./fixtures/current-user";

const nav = vi.hoisted(() => ({ id: "a12bf9df-9111-44d3-81dc-c1939a99b152", replace: vi.fn() }));
vi.mock("next/navigation", () => ({
  useParams: () => ({ id: nav.id }),
  usePathname: () => "/admin/organizations",
  useRouter: () => ({ replace: nav.replace }),
}));
vi.mock("@/lib/api/auth", () => ({ getCurrentUser: vi.fn(), logout: vi.fn(), refresh: vi.fn() }));
vi.mock("@/lib/api/admin-organizations", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/api/admin-organizations")>(),
  createAdminOrganization: vi.fn(), getAdminOrganization: vi.fn(), listAdminOrganizations: vi.fn(),
  getOrganizationHistory: vi.fn(),
  suspendOrganization: vi.fn(), reactivateOrganization: vi.fn(),
}));

// jsdom does not implement native dialog methods; Chromium covers modal behavior.
Object.defineProperties(HTMLDialogElement.prototype, {
  showModal: { configurable: true, value(this: HTMLDialogElement) { this.open = true; } },
  close: { configurable: true, value(this: HTMLDialogElement) { this.open = false; } },
});

const id = nav.id;
const nextId = "b12bf9df-9111-44d3-81dc-c1939a99b152";
const active: AdminOrganization = {
  id, name: "Current organization", description: "Synthetic description", website: "https://example.test", logoUrl: null,
  status: "ACTIVE", createdAt: "2026-01-01T12:00:00Z", updatedAt: "2026-01-01T12:00:00Z",
  suspendedAt: null, suspendedById: null, suspensionReason: null, reactivatedAt: null,
};
const suspended: AdminOrganization = {
  ...active, status: "SUSPENDED", suspendedAt: active.createdAt, suspendedById: "admin", suspensionReason: "Suspended for review",
};
const nextOrg: AdminOrganization = { ...active, id: nextId, name: "Second organization" };
const admin = verifiedUser(["PLATFORM_ADMIN"], false, "admin");
const current = vi.mocked(getCurrentUser);
const list = vi.mocked(listAdminOrganizations);
const detail = vi.mocked(getAdminOrganization);
const create = vi.mocked(createAdminOrganization);
const suspend = vi.mocked(suspendOrganization);
const reactivate = vi.mocked(reactivateOrganization);
beforeEach(() => vi.mocked(getOrganizationHistory).mockResolvedValue([]));

function tree(view: "list" | "detail") {
  return <AuthProvider><OrganizationAdminLayout>
    {view === "list" ? <OrganizationsPage /> : <OrganizationDetailPage />}
  </OrganizationAdminLayout></AuthProvider>;
}

function open(view: "list" | "detail", user: CurrentUserResponse | null = admin) {
  if (user) {
    saveSession({ accessToken: "synthetic", refreshToken: "synthetic-refresh", currentUser: admin }, false);
    if (!current.getMockImplementation()) current.mockResolvedValue(user);
  }
  return render(tree(view));
}

it("renders the refresh label with a card background override", async () => {
  list.mockResolvedValue([]);
  open("list");
  const refreshButton = await screen.findByRole("button", { name: "Refresh list" });
  expect(refreshButton.className).toContain("!bg-card");
});

it("displays scoped lifecycle history with actor and reason", async () => {
  detail.mockResolvedValue(active);
  vi.mocked(getOrganizationHistory).mockResolvedValue([{ id: "event", actorUserId: "admin", action: "ORGANIZATION_SUSPENDED", createdAt: active.createdAt, reason: "Review" }]);
  open("detail");
  await screen.findByText("Organization suspended");
  expect(screen.getByText("Reason: Review")).toBeTruthy();
  expect(screen.getByText(/Actor ID: admin/)).toBeTruthy();
  expect(getOrganizationHistory).toHaveBeenCalledWith(id, expect.any(AbortSignal));
});

it("shows a lifecycle history permission error without exposing events", async () => {
  detail.mockResolvedValue(active);
  vi.mocked(getOrganizationHistory).mockRejectedValue(new ApiError("Forbidden", 403));
  open("detail");
  expect(await screen.findByText("You do not have permission to view lifecycle history.")).toBeTruthy();
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

const button = (name: string) => screen.getByRole<HTMLButtonElement>("button", { name });
const title = (name: string) => screen.findByRole("heading", { name });
const change = (name: string, value: string) => fireEvent.change(screen.getByLabelText(name), { target: { value } });

async function clickReady(name: string) {
  const choice = await screen.findByRole<HTMLButtonElement>("button", { name });
  await waitFor(() => expect(choice.disabled).toBe(false));
  fireEvent.click(choice);
}

async function confirmDialog(action: "Suspend" | "Reactivate") {
  await clickReady(action);
  return screen.findByRole("dialog", { name: action + " " + active.name });
}

afterEach(() => {
  cleanup();
  clearSession(false);
  vi.resetAllMocks();
  nav.id = id;
});

it("redirects an anonymous visitor without requesting organizations", async () => {
  open("list", null);
  await waitFor(() => expect(nav.replace).toHaveBeenCalledWith("/login?redirect=%2Fadmin%2Forganizations"));
  expect(list).not.toHaveBeenCalled();
});

it.each([
  ["ordinary user", verifiedUser(["CLIENT"])],
  ["legacy admin", { ...verifiedUser(["ADMIN"]), role: "ADMIN" } satisfies CurrentUserResponse],
  ["organization admin (CLIENT globally)", verifiedUser(["CLIENT"], false, "scoped-admin")],
])("denies a verified %s even with cached Platform Admin data", async (_label, user) => {
  const view = open("list", user);
  await screen.findByText("You do not have access to this area.");
  view.rerender(tree("detail"));
  expect(screen.getByText("You do not have access to this area.")).toBeTruthy();
  expect(list).not.toHaveBeenCalled();
  expect(detail).not.toHaveBeenCalled();
});

it("waits for verified authority, then preserves server order and both statuses", async () => {
  const identity = deferred<CurrentUserResponse>();
  current.mockReturnValue(identity.promise);
  list.mockResolvedValue([{ ...suspended, id: nextId, name: nextOrg.name }, active]);
  open("list");
  await waitFor(() => expect(current).toHaveBeenCalled());
  expect(list).not.toHaveBeenCalled();
  await act(async () => identity.resolve(admin));
  const rows = within(await screen.findByRole("list", { name: "Organizations" })).getAllByRole("listitem");
  expect(rows.map((row) => within(row).getByRole("link").textContent)).toEqual([nextOrg.name, active.name]);
  expect(within(rows[0]).getByText("Suspended")).toBeTruthy();
  expect(within(rows[1]).getByText("Active")).toBeTruthy();
  expect(within(rows[1]).getByRole("link").getAttribute("href")).toBe("/admin/organizations/" + id);
});

it("distinguishes list loading, offline failure, retry and empty results", async () => {
  list.mockRejectedValueOnce(new TypeError("Offline")).mockResolvedValueOnce([]);
  open("list");
  await screen.findByText("Organizations could not be loaded.");
  await clickReady("Retry list");
  await screen.findByText("No organizations yet.");
});

it("validates fields, prevents duplicate creation and refreshes after confirmed success", async () => {
  const write = deferred<AdminOrganization>();
  list.mockResolvedValueOnce([]).mockResolvedValueOnce([active]);
  create.mockReturnValue(write.promise);
  open("list");
  await clickReady("Create organization");
  expect(screen.getByText(/does not create a membership or assign an Organization Admin/)).toBeTruthy();
  change("Website (optional)", "ftp://example.test");
  fireEvent.click(button("Create"));
  expect(screen.getByText(/Enter a valid HTTP or HTTPS URL/)).toBeTruthy();
  expect(create).not.toHaveBeenCalled();
  change("Name", "  Current organization  ");
  change("Website (optional)", "https://example.test");
  fireEvent.click(button("Create"));
  fireEvent.submit(screen.getByRole("form", { name: "Create organization" }));
  expect(create).toHaveBeenCalledExactlyOnceWith({ name: active.name, description: null, website: active.website, logoUrl: null });
  expect(screen.queryByText("Organization created.")).toBeNull();
  await act(async () => write.resolve(active));
  expect(await screen.findByRole("link", { name: "View " + active.name })).toBeTruthy();
  expect(await screen.findByRole("link", { name: active.name })).toBeTruthy();
  expect(list).toHaveBeenCalledTimes(2);
});

it.each([400, 409, 503])("preserves the creation draft on %i", async (status) => {
  list.mockResolvedValue([]);
  create.mockRejectedValue(new ApiError("Synthetic", status));
  open("list");
  await clickReady("Create organization");
  change("Name", active.name);
  change("Description (optional)", "Unsubmitted description");
  fireEvent.click(button("Create"));
  await screen.findByText(status === 409 ? /already exists/ : status === 400 ? /not accepted/ : /could not be confirmed/);
  expect(screen.getByLabelText<HTMLInputElement>("Name").value).toBe(active.name);
  expect(screen.getByLabelText<HTMLTextAreaElement>("Description (optional)").value).toBe("Unsubmitted description");
  expect(screen.queryByRole("link", { name: "View " + active.name })).toBeNull();
  expect(create).toHaveBeenCalledTimes(1);
});

it("hides loaded collection data after a forbidden action without discarding the session", async () => {
  list.mockResolvedValueOnce([active]);
  create.mockRejectedValueOnce(new ApiError("Forbidden", 403));
  open("list");
  await clickReady("Create organization");
  change("Name", "Not authorized");
  fireEvent.click(button("Create"));
  await screen.findByText("You do not have permission to manage organizations.");
  expect(screen.queryByRole("link", { name: active.name })).toBeNull();
  expect(screen.queryByRole("button", { name: "Create" })).toBeNull();
  expect(readSession()).not.toBeNull();
});

it("withholds organization data and actions when verified Platform Admin authority is lost", async () => {
  detail.mockResolvedValue(active);
  open("detail");
  await title(active.name);
  current.mockResolvedValue(verifiedUser(["CLIENT"], false, admin.userId));
  await act(async () => { await reconcileSession({ fresh: true }); });
  await screen.findByText("You do not have access to this area.");
  expect(screen.queryByText(active.name)).toBeNull();
  expect(screen.queryByRole("button", { name: "Suspend" })).toBeNull();
  expect(readSession()).not.toBeNull();
});

it("discards a pending detail result when the route changes", async () => {
  const old = deferred<AdminOrganization>();
  detail.mockReturnValueOnce(old.promise).mockResolvedValueOnce(nextOrg);
  const view = open("detail");
  await waitFor(() => expect(detail).toHaveBeenCalledWith(id));
  nav.id = nextId;
  view.rerender(tree("detail"));
  await title(nextOrg.name);
  await act(async () => old.resolve(active));
  expect(screen.queryByText(active.name)).toBeNull();
  expect(screen.getByRole("heading", { name: nextOrg.name })).toBeTruthy();
});

it.each(["logout", "account switch"])("discards a pending decision result after %s", async (transition) => {
  const write = deferred<AdminOrganization>();
  detail.mockResolvedValue(active);
  suspend.mockReturnValueOnce(write.promise);
  open("detail");
  await confirmDialog("Suspend");
  change("Reason", "Reason from the original session");
  fireEvent.click(button("Confirm suspend"));
  expect(suspend).toHaveBeenCalledTimes(1);

  await act(async () => {
    clearSession();
    if (transition === "account switch") {
      current.mockResolvedValue(verifiedUser(["PLATFORM_ADMIN"], false, "different-admin"));
      saveSession({ accessToken: "other-synthetic", refreshToken: "other-refresh" });
      await reconcileSession();
    }
  });
  if (transition === "account switch") await title(active.name);
  else await waitFor(() => expect(nav.replace).toHaveBeenCalled());

  const reads = detail.mock.calls.length;
  await act(async () => write.resolve(suspended));
  expect(detail).toHaveBeenCalledTimes(reads);
  expect(screen.queryByText(/Organization suspended\./)).toBeNull();
  expect(screen.queryByText(suspended.suspensionReason ?? "Missing fixture")).toBeNull();
});

it("never loads an invalid ID, and treats 404 as unavailable", async () => {
  nav.id = "untrusted";
  const view = open("detail");
  await screen.findByText("This organization is unavailable.");
  expect(detail).not.toHaveBeenCalled();
  nav.id = id;
  detail.mockRejectedValueOnce(new ApiError("Missing", 404));
  view.rerender(tree("detail"));
  await waitFor(() => expect(detail).toHaveBeenCalledExactlyOnceWith(id));
  await screen.findByText("This organization is unavailable.");
  expect(screen.queryByRole("button", { name: "Suspend" })).toBeNull();
});

it("uses a fresh detail read and refuses to open confirmation when state changed", async () => {
  detail.mockResolvedValueOnce(active).mockResolvedValueOnce(suspended);
  open("detail");
  await clickReady("Suspend");
  await screen.findByText(/organization status changed/);
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(button("Reactivate")).toBeTruthy();
  expect(suspend).not.toHaveBeenCalled();
});

it("validates the reason, serializes suspension, and shows reactivation without grant restoration", async () => {
  const write = deferred<AdminOrganization>();
  const reactivated = { ...suspended, status: "ACTIVE", reactivatedAt: active.updatedAt } satisfies AdminOrganization;
  detail.mockResolvedValueOnce(active).mockResolvedValueOnce(active).mockResolvedValueOnce(suspended)
    .mockResolvedValueOnce(suspended).mockResolvedValueOnce(reactivated);
  suspend.mockReturnValue(write.promise);
  reactivate.mockResolvedValueOnce(reactivated);
  open("detail");
  const dialog = await confirmDialog("Suspend");
  expect(within(dialog).getByText("Current organization status: Active")).toBeTruthy();
  expect(within(dialog).getByText(/revokes organization-associated diary-sharing grants.*Independent relationships and grants are unaffected/)).toBeTruthy();
  fireEvent.click(button("Confirm suspend"));
  expect(within(dialog).getByText("Enter a reason of 1 to 500 characters.")).toBeTruthy();
  expect(suspend).not.toHaveBeenCalled();
  change("Reason", "  Suspend now  ");
  fireEvent.click(button("Confirm suspend"));
  fireEvent.click(button("Confirm suspend"));
  expect(suspend).toHaveBeenCalledExactlyOnceWith(id, { reason: "Suspend now" });
  expect(screen.queryByText(/Organization suspended\./)).toBeNull();
  await act(async () => write.resolve(suspended));
  await screen.findByText(/Organization suspended\./);
  expect(screen.getByText(suspended.suspensionReason ?? "Missing fixture")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Suspend" })).toBeNull();
  const second = await confirmDialog("Reactivate");
  expect(within(second).getByText("Current organization status: Suspended")).toBeTruthy();
  expect(within(second).getByText(/does not restore previously revoked diary-sharing grants/)).toBeTruthy();
  change("Reason", "Reactivate now");
  fireEvent.click(button("Confirm reactivate"));
  await screen.findByText("Organization reactivated. Previously revoked grants were not restored.");
  expect(screen.getByText("Last reactivated")).toBeTruthy();
  expect(reactivate).toHaveBeenCalledExactlyOnceWith(id, { reason: "Reactivate now" });
  expect(detail).toHaveBeenCalledTimes(5);
});

it.each([new ApiError("Stale", 409), new ApiError("Unavailable", 503), new TypeError("Offline")])(
  "refetches after an uncertain or conflicting decision and requires fresh confirmation (%s)", async (failure) => {
    detail.mockResolvedValue(active);
    suspend.mockRejectedValueOnce(failure);
    open("detail");
    await confirmDialog("Suspend");
    change("Reason", "Keep the reason");
    fireEvent.click(button("Confirm suspend"));
    await screen.findByText(/Review the latest details before confirming again/);
    await waitFor(() => expect(button("Suspend").disabled).toBe(false));
    expect(detail).toHaveBeenCalledTimes(3);
    expect(suspend).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("dialog")).toBeNull();
    await confirmDialog("Suspend");
    expect(screen.getByLabelText<HTMLInputElement>("Reason").value).toBe("Keep the reason");
    expect(suspend).toHaveBeenCalledTimes(1);
  },
);
