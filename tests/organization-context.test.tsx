import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { AuthProvider } from "@/components/auth/auth-provider";
import { OrganizationContextProvider, useOrganizationContext } from "@/components/organizations/organization-context-provider";
import { OrganizationSelector } from "@/components/organizations/organization-selector";
import { getCurrentUser, refresh } from "@/lib/api/auth";
import { getMemberOrganization, listMyOrganizationMemberships } from "@/lib/api/organizations";
import { ApiError } from "@/lib/api/client";
import { clearSession, readSession, reconcileSession, refreshSession, saveSession } from "@/lib/auth/session";
import { readOrganizationPreference, writeOrganizationPreference } from "@/lib/organizations/preference";
import type { CurrentUserResponse } from "@/types/api";
import type { Organization, OrganizationMembership } from "@/types/organizations";
import { verifiedUser } from "./fixtures/current-user";
import { alpha, beta, episode, memberId } from "./fixtures/organizations";

vi.mock("@/lib/api/auth", () => ({ getCurrentUser: vi.fn(), logout: vi.fn(), refresh: vi.fn() }));
vi.mock("@/lib/api/organizations", () => ({ getMemberOrganization: vi.fn(), listMyOrganizationMemberships: vi.fn() }));

const identity = vi.mocked(getCurrentUser);
const memberships = vi.mocked(listMyOrganizationMemberships);
const detail = vi.mocked(getMemberOrganization);
const member = verifiedUser(["CLIENT"], false, memberId);
const credentials = { accessToken: "synthetic", refreshToken: "synthetic-refresh" };
const alphaEpisode = episode(alpha, { permission: "ORG_ADMIN" });
const twoChoices = [alphaEpisode, episode(beta)];

function Probe() {
  const selection = useOrganizationContext()?.selection;
  return <>
    <output data-testid="phase">{selection?.phase}</output>
    {selection?.phase === "active" && <div data-testid="validated">{selection.context.membership.id}:{selection.context.membership.permission}</div>}
  </>;
}

function open(user: CurrentUserResponse = member) {
  saveSession({ ...credentials, currentUser: user }, false);
  if (!identity.getMockImplementation()) identity.mockResolvedValue(user);
  return render(<AuthProvider><OrganizationContextProvider><OrganizationSelector counselor /><Probe /></OrganizationContextProvider></AuthProvider>);
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

async function phase(expected: string) {
  await waitFor(() => expect(screen.getByTestId("phase").textContent).toBe(expected));
}

function select(value: string) {
  fireEvent.change(screen.getByRole("combobox", { name: "Organization context" }), { target: { value } });
}

function click(name: string) {
  fireEvent.click(screen.getByRole("button", { name }));
}

const currentLabel = (organization: Organization) => `Current organization: ${organization.name}`;

afterEach(() => {
  cleanup();
  clearSession(false);
  window.sessionStorage.clear();
  vi.resetAllMocks();
});

it("waits for verified identity and shows no selector for zero eligible memberships, even for Platform Admin", async () => {
  const verification = deferred<CurrentUserResponse>();
  const admin = verifiedUser(["PLATFORM_ADMIN"], false, memberId);
  identity.mockReturnValueOnce(verification.promise);
  memberships.mockResolvedValueOnce([episode(alpha, { status: "REMOVED" })]);
  open(admin);
  await waitFor(() => expect(identity).toHaveBeenCalled());
  expect(memberships).not.toHaveBeenCalled();
  await act(async () => verification.resolve(admin));
  await phase("unselected");
  expect(screen.queryByRole("combobox")).toBeNull();
  expect(detail).not.toHaveBeenCalled();
});

it("auto-selects a single episode only after the server validates it and retains episode metadata in memory", async () => {
  const validation = deferred<Organization>();
  memberships.mockResolvedValueOnce([alphaEpisode]);
  detail.mockReturnValueOnce(validation.promise);
  open();
  await phase("validating");
  expect(screen.queryByText(currentLabel(alpha))).toBeNull();
  expect(screen.queryByTestId("validated")).toBeNull();
  expect(readOrganizationPreference(memberId)).toBeNull();
  await act(async () => validation.resolve(alpha));
  expect(await screen.findByText(currentLabel(alpha))).toBeTruthy();
  expect(screen.getByTestId("validated").textContent).toBe(`${alphaEpisode.id}:ORG_ADMIN`);
  expect(readOrganizationPreference(memberId)).toBe(alpha.id);
});

it("restores a saved eligible choice and an independent choice clears it without making a validation request", async () => {
  writeOrganizationPreference(memberId, beta.id);
  memberships.mockResolvedValue(twoChoices);
  detail.mockResolvedValueOnce(beta);
  open();
  await screen.findByText(currentLabel(beta));
  expect(detail.mock.calls.map(([id]) => id)).toEqual([beta.id]);
  select("personal");
  await phase("personal");
  expect(screen.queryByText(currentLabel(beta))).toBeNull();
  expect(readOrganizationPreference(memberId)).toBeNull();
  click("Refresh organizations");
  await phase("personal");
  expect(detail).toHaveBeenCalledTimes(1);
});

it.each(["../admin/organizations", beta.id])("clears an invalid or no-longer-eligible preference (%s) without auto-fallback", async (id) => {
  writeOrganizationPreference(memberId, id);
  memberships.mockResolvedValueOnce([alphaEpisode]);
  open();
  await screen.findByText("This organization is no longer available to you.");
  expect(detail).not.toHaveBeenCalled();
  expect(readOrganizationPreference(memberId)).toBeNull();
  expect(screen.queryByTestId("validated")).toBeNull();
});

it("switches immediately to no context, ignores delayed validation from an older selection, and persists only the winner", async () => {
  const slow = deferred<Organization>();
  const fast = deferred<Organization>();
  memberships.mockResolvedValueOnce(twoChoices);
  detail.mockResolvedValueOnce(alpha).mockReturnValueOnce(slow.promise).mockReturnValueOnce(fast.promise);
  open();
  await phase("unselected");
  expect(detail).not.toHaveBeenCalled();
  select(alpha.id);
  await screen.findByText(currentLabel(alpha));
  select(beta.id);
  await phase("validating");
  expect(screen.queryByText(currentLabel(alpha))).toBeNull();
  expect(screen.queryByTestId("validated")).toBeNull();
  select(alpha.id);
  expect(detail.mock.calls[1][1]?.aborted).toBe(true);
  await act(async () => fast.resolve(alpha));
  await screen.findByText(currentLabel(alpha));
  await act(async () => slow.resolve(beta));
  expect(screen.queryByText(currentLabel(beta))).toBeNull();
  expect(readOrganizationPreference(memberId)).toBe(alpha.id);
});

it.each([403, 404])("clears a denied restored selection (%i) without logout or fallback", async (status) => {
  writeOrganizationPreference(memberId, beta.id);
  memberships.mockResolvedValueOnce(twoChoices);
  detail.mockRejectedValueOnce(new ApiError("Synthetic error", status));
  open();
  await phase("error");
  expect(screen.getByRole("alert").textContent).toMatch(status === 403 ? /no longer have access/ : /no longer available/);
  expect(screen.queryByTestId("validated")).toBeNull();
  expect(readOrganizationPreference(memberId)).toBeNull();
  expect(readSession()?.accessToken).toBe(credentials.accessToken);
  expect(detail).toHaveBeenCalledTimes(1);
});

it.each([new TypeError("Offline"), new ApiError("Unavailable", 503)])("fails closed on validation failure and retries via fresh discovery (%s)", async (error) => {
  memberships.mockResolvedValue(twoChoices);
  detail.mockResolvedValueOnce(alpha).mockRejectedValueOnce(error).mockResolvedValueOnce(alpha);
  writeOrganizationPreference(memberId, alpha.id);
  open();
  await screen.findByText(currentLabel(alpha));
  click("Refresh organizations");
  await screen.findByText(/Organization access could not be verified/);
  expect(screen.queryByText(currentLabel(alpha))).toBeNull();
  expect(screen.queryByTestId("validated")).toBeNull();
  click("Retry organizations");
  await screen.findByText(currentLabel(alpha));
  expect(memberships).toHaveBeenCalledTimes(3);
});

it("handles discovery failure without looking up a stored selection until discovery succeeds", async () => {
  writeOrganizationPreference(memberId, alpha.id);
  memberships.mockRejectedValueOnce(new TypeError("Offline")).mockResolvedValueOnce([alphaEpisode]);
  detail.mockResolvedValueOnce(alpha);
  open();
  await screen.findByText("Your organizations could not be loaded.");
  expect(detail).not.toHaveBeenCalled();
  click("Retry organizations");
  await screen.findByText(currentLabel(alpha));
});

it("refresh clears a selected organization when its episode ends rather than falling back to a remaining choice", async () => {
  writeOrganizationPreference(memberId, alpha.id);
  memberships.mockResolvedValueOnce(twoChoices).mockResolvedValueOnce([{ ...alphaEpisode, status: "LEFT" }, episode(beta)]);
  detail.mockResolvedValueOnce(alpha);
  open();
  await screen.findByText(currentLabel(alpha));
  click("Refresh organizations");
  await screen.findByText(/no longer available/);
  expect(screen.queryByRole("option", { name: alpha.name })).toBeNull();
  expect(screen.getByRole("option", { name: beta.name })).toBeTruthy();
  expect(detail).toHaveBeenCalledTimes(1);
  expect(readOrganizationPreference(memberId)).toBeNull();
});

it("refetches and revalidates on token rotation, discarding a prior discovery response", async () => {
  const previous = deferred<OrganizationMembership[]>();
  memberships.mockReturnValueOnce(previous.promise).mockResolvedValueOnce([episode(beta)]);
  detail.mockResolvedValueOnce(beta);
  vi.mocked(refresh).mockResolvedValueOnce({ accessToken: "rotated", refreshToken: "rotated-refresh" });
  open();
  await waitFor(() => expect(memberships).toHaveBeenCalledTimes(1));
  await act(async () => { await refreshSession(); });
  await screen.findByText(currentLabel(beta));
  expect(memberships.mock.calls[0][0]?.aborted).toBe(true);
  await act(async () => previous.resolve([alphaEpisode]));
  expect(detail.mock.calls.map(([id]) => id)).toEqual([beta.id]);
});

it("does not display a context while current identity is being reverified", async () => {
  memberships.mockResolvedValue([alphaEpisode]);
  detail.mockResolvedValue(alpha);
  open();
  await screen.findByText(currentLabel(alpha));
  const verification = deferred<CurrentUserResponse>();
  let pendingIdentity: Promise<CurrentUserResponse | null> | undefined;
  identity.mockReturnValueOnce(verification.promise);
  act(() => { pendingIdentity = reconcileSession({ fresh: true }); });
  await phase("inactive");
  expect(screen.queryByTestId("validated")).toBeNull();
  await act(async () => { verification.resolve(member); await pendingIdentity; });
  await screen.findByText(currentLabel(alpha));
  expect(memberships).toHaveBeenCalledTimes(2);
  expect(detail).toHaveBeenCalledTimes(2);
});

it.each(["logout", "different account", "new generation for same account"])("rejects an old validation after %s", async (transition) => {
  const pending = deferred<Organization>();
  const nextUserId = transition === "different account" ? "different-user" : memberId;
  memberships.mockResolvedValueOnce(twoChoices).mockResolvedValueOnce([episode(beta, { userId: nextUserId })]);
  detail.mockReturnValueOnce(pending.promise).mockResolvedValueOnce(beta);
  open();
  await phase("unselected");
  select(alpha.id);
  await phase("validating");
  await act(async () => {
    clearSession();
    if (transition !== "logout") {
      identity.mockResolvedValue(verifiedUser(["CLIENT"], false, nextUserId));
      saveSession(credentials);
      await reconcileSession();
    }
  });
  if (transition === "logout") await phase("inactive");
  else await screen.findByText(currentLabel(beta));
  await act(async () => pending.resolve(alpha));
  expect(screen.queryByText(currentLabel(alpha))).toBeNull();
  expect(readOrganizationPreference(memberId)).toBe(transition === "new generation for same account" ? beta.id : null);
  expect(detail.mock.calls[0][1]?.aborted).toBe(true);
});

it("keeps stored choices isolated by user and does not publish a result after provider unmount", async () => {
  writeOrganizationPreference("other-user", alpha.id);
  memberships.mockResolvedValueOnce(twoChoices);
  const pending = deferred<Organization>();
  detail.mockReturnValueOnce(pending.promise);
  const view = open();
  await phase("unselected");
  expect(detail).not.toHaveBeenCalled();
  select(beta.id);
  view.unmount();
  await act(async () => pending.resolve(beta));
  expect(readOrganizationPreference("other-user")).toBe(alpha.id);
  expect(readOrganizationPreference(memberId)).toBeNull();
  expect(detail.mock.calls[0][1]?.aborted).toBe(true);
});
