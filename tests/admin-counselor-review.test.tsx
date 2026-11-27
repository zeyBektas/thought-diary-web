import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import CounselorReviewLayout from "@/app/admin/counselors/layout";
import CounselorReviewPage from "@/app/admin/counselors/page";
import CounselorReviewDetailPage from "@/app/admin/counselors/[id]/page";
import { AuthProvider } from "@/components/auth/auth-provider";
import { getCurrentUser } from "@/lib/api/auth";
import {
  approveCounselor, getCounselorReview, getCounselorReviewHistory, listCounselorReviews,
  rejectCounselor, reinstateCounselor, suspendCounselor,
} from "@/lib/api/admin-counselors";
import { ApiError } from "@/lib/api/client";
import { clearSession, readSession, reconcileSession, saveAuthResponse, saveSession } from "@/lib/auth/session";
import type { AdminCounselorProfile, CounselorApprovalStatus, CounselorReviewEvent, CurrentUserResponse } from "@/types/api";
import { verifiedUser } from "./fixtures/current-user";

const nav = vi.hoisted(() => ({
  id: "012bf9df-9111-44d3-81dc-c1939a99b152",
  status: null as string | null,
  replace: vi.fn(),
}));
vi.mock("next/navigation", () => ({
  useParams: () => ({ id: nav.id }),
  usePathname: () => "/admin/counselors",
  useRouter: () => ({ replace: nav.replace }),
  useSearchParams: () => new URLSearchParams(nav.status ? { status: nav.status } : {}),
}));
vi.mock("@/lib/api/auth", () => ({ getCurrentUser: vi.fn(), logout: vi.fn(), refresh: vi.fn() }));
vi.mock("@/lib/api/admin-counselors", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/api/admin-counselors")>(),
  approveCounselor: vi.fn(), getCounselorReview: vi.fn(), getCounselorReviewHistory: vi.fn(),
  listCounselorReviews: vi.fn(), rejectCounselor: vi.fn(), reinstateCounselor: vi.fn(), suspendCounselor: vi.fn(),
}));

const id = nav.id;
const nextId = "368af9df-9111-44d3-81dc-c1939a99b152";
const current = vi.mocked(getCurrentUser);
const list = vi.mocked(listCounselorReviews);
const detail = vi.mocked(getCounselorReview);
const history = vi.mocked(getCounselorReviewHistory);
const admin = verifiedUser(["PLATFORM_ADMIN"], false, "admin");
const profile: AdminCounselorProfile = {
  id, userId: "applicant", approvalStatus: "PENDING", professionalTitle: "Counselor in training",
  biography: "Professional background", rejectionReason: null,
  createdAt: "2026-01-01T00:00:00Z", updatedAt: "2026-01-02T00:00:00Z",
  approvedById: null, approvedAt: null, rejectedById: null, rejectedAt: null, suspendedById: null, suspendedAt: null,
  user: { firstName: "Applicant", lastName: "User", username: "applicant", status: "ACTIVE", deletedAt: null },
};
const actions = ["Approve", "Reject", "Suspend", "Reinstate"];
const button = (name: string) => screen.getByRole<HTMLButtonElement>("button", { name });
const reason = () => screen.getByRole<HTMLInputElement>("textbox", { name: "Reason" });

function tree(view: "list" | "detail") {
  return <AuthProvider><CounselorReviewLayout>
    {view === "list" ? <CounselorReviewPage /> : <CounselorReviewDetailPage />}
  </CounselorReviewLayout></AuthProvider>;
}

function open(view: "list" | "detail", user: CurrentUserResponse | null = admin) {
  if (user) {
    saveSession({ accessToken: "synthetic", refreshToken: "synthetic-refresh" }, false);
    if (!current.getMockImplementation()) current.mockResolvedValue(user);
  }
  return render(tree(view));
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

async function pick(action: string) {
  const choice = await screen.findByRole<HTMLButtonElement>("button", { name: action });
  await waitFor(() => expect(choice.disabled).toBe(false));
  fireEvent.click(choice);
  return await screen.findByRole<HTMLFormElement>("form", { name: action + " Applicant User" });
}

afterEach(() => {
  cleanup();
  clearSession(false);
  vi.resetAllMocks();
  nav.id = id;
  nav.status = null;
});

it("redirects an anonymous visitor without fetching admin data", async () => {
  open("list", null);
  await waitFor(() => expect(nav.replace).toHaveBeenCalledWith("/login?redirect=%2Fadmin%2Fcounselors"));
  expect(list).not.toHaveBeenCalled();
});

it.each([
  verifiedUser(["CLIENT"]), verifiedUser(["COUNSELOR"], true), verifiedUser(["ADMIN"]),
])("denies verified non-admin identities without reading profiles or history", async (user) => {
  open("detail", user);
  expect(await screen.findByText("You do not have access to this area.")).toBeTruthy();
  expect(detail).not.toHaveBeenCalled();
  expect(history).not.toHaveBeenCalled();
});

it("waits for verified identity before any read and allows an admin with additional roles", async () => {
  const identity = deferred<CurrentUserResponse>();
  current.mockReturnValue(identity.promise);
  list.mockResolvedValueOnce([]);
  open("list");
  await waitFor(() => expect(current).toHaveBeenCalled());
  expect(list).not.toHaveBeenCalled();
  await act(async () => identity.resolve(verifiedUser(["CLIENT", "COUNSELOR", "PLATFORM_ADMIN"], true)));
  expect(await screen.findByText("No counselor applications yet.")).toBeTruthy();
});

it("filters and pages in server order without refetching; keeps deleted accounts visible", async () => {
  const pending = Array.from({ length: 21 }, (_, index) => ({
    ...profile, id: id + index, user: { ...profile.user, firstName: "Pending " + index },
  }));
  const other = (["APPROVED", "REJECTED", "SUSPENDED"] as const).map((status) => ({
    ...profile, id: id + status, approvalStatus: status,
    user: { ...profile.user, firstName: status, status: "INACTIVE" as const, deletedAt: profile.createdAt },
  }));
  list.mockResolvedValueOnce([other[0], ...pending, ...other.slice(1)]);
  const view = open("list");
  const select = await screen.findByLabelText<HTMLSelectElement>("Application status");
  expect(select.value).toBe("PENDING");
  expect(screen.getAllByRole("listitem")).toHaveLength(20);
  expect(screen.getAllByRole("listitem")[0].textContent).toContain("Pending 0 User");
  expect(button("Previous").disabled).toBe(true);
  fireEvent.click(button("Next"));
  expect(screen.getByText("Page 2 of 2")).toBeTruthy();
  expect(screen.getAllByRole("listitem")).toHaveLength(1);
  expect(button("Next").disabled).toBe(true);
  fireEvent.change(select, { target: { value: "ALL" } });
  expect(nav.replace).toHaveBeenCalledWith("/admin/counselors?status=ALL", { scroll: false });
  for (const status of ["ALL", "APPROVED", "REJECTED", "SUSPENDED", "PENDING"]) {
    nav.status = status;
    view.rerender(tree("list"));
    if (status === "ALL") expect(screen.getAllByRole("listitem")[0].textContent).toContain("APPROVED User");
    else if (status !== "PENDING") {
      expect(screen.getAllByRole("listitem")).toHaveLength(1);
      expect(screen.getByText("Inactive (deleted)")).toBeTruthy();
    } else expect(screen.getByText("Page 1 of 2")).toBeTruthy();
  }
  expect(list).toHaveBeenCalledTimes(1);
});

it("distinguishes list loading, failure, no matches, and an empty dataset", async () => {
  const request = deferred<AdminCounselorProfile[]>();
  list.mockRejectedValueOnce(new TypeError("Offline")).mockReturnValueOnce(request.promise).mockResolvedValueOnce([]);
  open("list");
  await screen.findByText("Counselor applications could not be loaded.");
  fireEvent.click(button("Retry list"));
  expect(screen.getByText("Loading counselor applications...")).toBeTruthy();
  await act(async () => request.resolve([{ ...profile, approvalStatus: "APPROVED" }]));
  expect(screen.getByText("No applications match this status.")).toBeTruthy();
  fireEvent.click(button("Refresh list"));
  expect(await screen.findByText("No counselor applications yet.")).toBeTruthy();
});

it.each([
  ["PENDING", ["Approve", "Reject"]], ["APPROVED", ["Suspend"]], ["REJECTED", []], ["SUSPENDED", ["Reinstate"]],
] as const)("only shows valid actions for %s", async (approvalStatus, valid) => {
  detail.mockResolvedValueOnce({ ...profile, approvalStatus });
  history.mockResolvedValueOnce([]);
  open("detail");
  await screen.findByText("No review history yet.");
  for (const action of actions) {
    expect(Boolean(screen.queryByRole("button", { name: action }))).toBe(valid.some((value: string) => value === action));
  }
});

it("shows an admin's own profile and history without decision actions", async () => {
  detail.mockResolvedValueOnce({ ...profile, userId: admin.userId });
  history.mockResolvedValueOnce([]);
  open("detail");
  expect(await screen.findByText("Administrators cannot review their own applications.")).toBeTruthy();
  expect(await screen.findByText("No review history yet.")).toBeTruthy();
  for (const action of actions) expect(screen.queryByRole("button", { name: action })).toBeNull();
  expect(approveCounselor).not.toHaveBeenCalled();
});

it.each([
  ["Approve", "PENDING", "APPROVED", approveCounselor, "Application approved."],
  ["Reject", "PENDING", "REJECTED", rejectCounselor, "Application rejected."],
  ["Suspend", "APPROVED", "SUSPENDED", suspendCounselor, "Counselor profile suspended. Existing sharing grants were revoked."],
  ["Reinstate", "SUSPENDED", "APPROVED", reinstateCounselor, "Counselor profile reinstated. Previous sharing grants were not restored."],
] as const)("checks fresh state and requires explicit confirmation before %s", async (action, from, to, method, success) => {
  detail.mockResolvedValue({ ...profile, approvalStatus: from });
  history.mockResolvedValue([]);
  const pending = deferred<AdminCounselorProfile>();
  vi.mocked(method).mockReturnValueOnce(pending.promise);
  open("detail");
  const form = await pick(action);
  expect(within(form).getByText(new RegExp("Current application status: " + from[0] + from.slice(1).toLowerCase()))).toBeTruthy();
  expect(detail).toHaveBeenCalledTimes(2);
  expect(method).not.toHaveBeenCalled();
  if (action !== "Approve") {
    fireEvent.change(reason(), { target: { value: "  <invalid> " } });
    fireEvent.submit(form);
    expect(reason().getAttribute("aria-invalid")).toBe("true");
    expect(method).not.toHaveBeenCalled();
    fireEvent.change(reason(), { target: { value: "  Review complete  " } });
  } else expect(screen.queryByRole("textbox", { name: "Reason" })).toBeNull();
  fireEvent.submit(form);
  fireEvent.submit(form);
  expect(method).toHaveBeenCalledExactlyOnceWith(...(action === "Approve" ? [id] : [id, "Review complete"]));
  expect(screen.queryByText(success)).toBeNull();
  await act(async () => pending.resolve({ ...profile, approvalStatus: to }));
  expect(await screen.findByText(success)).toBeTruthy();
  expect(history).toHaveBeenCalledTimes(2);
});

it("does not open a confirmation when the preflight profile no longer allows the action", async () => {
  detail.mockResolvedValueOnce(profile).mockResolvedValueOnce({ ...profile, approvalStatus: "REJECTED" });
  history.mockResolvedValue([]);
  open("detail");
  await screen.findByText("No review history yet.");
  fireEvent.click(button("Approve"));
  expect(await screen.findByText(/application state changed/)).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Confirm approve" })).toBeNull();
  expect(approveCounselor).not.toHaveBeenCalled();
});

it.each([new ApiError("Conflict", 409), new ApiError("Unavailable", 503), new TypeError("Network failure")])(
  "refetches profile and history after a recoverable write failure and reconfirms the preserved reason",
  async (error) => {
    detail.mockResolvedValue(profile);
    history.mockResolvedValue([]);
    vi.mocked(rejectCounselor).mockRejectedValueOnce(error);
    open("detail");
    const form = await pick("Reject");
    fireEvent.change(reason(), { target: { value: "Keep this reason" } });
    fireEvent.submit(form);
    await waitFor(() => expect(history).toHaveBeenCalledTimes(2));
    expect(detail).toHaveBeenCalledTimes(3);
    expect(screen.queryByRole("button", { name: "Confirm reject" })).toBeNull();
    await pick("Reject");
    expect(reason().value).toBe("Keep this reason");
    expect(rejectCounselor).toHaveBeenCalledTimes(1);
  },
);

it("preserves the confirmation on validation failure and clears private data on 403", async () => {
  detail.mockResolvedValue(profile);
  history.mockResolvedValue([]);
  vi.mocked(rejectCounselor).mockRejectedValueOnce(new ApiError("Validation error", 400))
    .mockRejectedValueOnce(new ApiError("Forbidden", 403));
  open("detail");
  const form = await pick("Reject");
  fireEvent.change(reason(), { target: { value: "Still in the form" } });
  fireEvent.submit(form);
  expect(await screen.findByText(/reason was not accepted/)).toBeTruthy();
  expect(reason().value).toBe("Still in the form");
  fireEvent.submit(form);
  expect(await screen.findByText(/do not have permission to complete this review/)).toBeTruthy();
  expect(screen.queryByText(profile.biography ?? "")).toBeNull();
  expect(screen.queryByText("Review history")).toBeNull();
  expect(readSession()).not.toBeNull();
});

it("shows a neutral missing-profile state and supports a fresh retry", async () => {
  detail.mockRejectedValueOnce(new ApiError("Not found", 404)).mockResolvedValueOnce(profile);
  history.mockResolvedValue([]);
  open("detail");
  expect(await screen.findByText("This counselor profile is unavailable.")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
  fireEvent.click(button("Retry profile"));
  expect(await screen.findByRole("heading", { name: "Applicant User" })).toBeTruthy();
});

it("narrows history metadata and renders only text, with retry independent of the profile", async () => {
  const event: CounselorReviewEvent = {
    id: "first", actorUserId: "actor", action: "COUNSELOR_SUSPENDED", result: "SUCCESS",
    metadata: { from: "APPROVED", to: "SUSPENDED", reason: "<b>Plain text</b>", revokedGrantCount: 0 },
    correlationId: null, createdAt: profile.createdAt,
  };
  detail.mockResolvedValueOnce(profile);
  history.mockRejectedValueOnce(new ApiError("Unavailable", 503)).mockResolvedValueOnce([
    event, { ...event, id: "second", action: "__proto__", metadata: { from: "secret", reason: ["private"], revokedGrantCount: -2 } },
  ]);
  const { container } = open("detail");
  expect(await screen.findByText("Review history could not be loaded.")).toBeTruthy();
  expect(screen.getByRole("heading", { name: "Applicant User" })).toBeTruthy();
  fireEvent.click(button("Retry history"));
  expect(await screen.findByText("Profile suspended")).toBeTruthy();
  expect(screen.getByText("Approved to Suspended")).toBeTruthy();
  expect(screen.getByText("<b>Plain text</b>")).toBeTruthy();
  expect(screen.getByText("Other review event")).toBeTruthy();
  expect(screen.queryByText(/private|secret|-2/)).toBeNull();
  expect(container.querySelector("b")).toBeNull();
  expect(detail).toHaveBeenCalledTimes(1);
});

it("discards a response for a previous profile and withholds detail after role loss", async () => {
  const old = deferred<AdminCounselorProfile>();
  detail.mockReturnValueOnce(old.promise).mockResolvedValueOnce({
    ...profile, id: nextId, approvalStatus: "APPROVED" as CounselorApprovalStatus, user: { ...profile.user, firstName: "Second" },
  });
  history.mockResolvedValue([]);
  const view = open("detail");
  await waitFor(() => expect(detail).toHaveBeenCalledWith(id));
  nav.id = nextId;
  view.rerender(tree("detail"));
  await screen.findByRole("heading", { name: "Second User" });
  await act(async () => old.resolve(profile));
  expect(screen.queryByRole("heading", { name: "Applicant User" })).toBeNull();
  current.mockResolvedValueOnce(verifiedUser(["CLIENT"], false, "admin"));
  await act(async () => { await reconcileSession(); });
  expect(await screen.findByText("You do not have access to this area.")).toBeTruthy();
  expect(screen.queryByRole("heading", { name: "Second User" })).toBeNull();
});

it("discards a decision response after logout and account switching", async () => {
  const old = deferred<AdminCounselorProfile>();
  detail.mockResolvedValue(profile);
  history.mockResolvedValue([]);
  vi.mocked(approveCounselor).mockReturnValueOnce(old.promise);
  open("detail");
  fireEvent.submit(await pick("Approve"));
  expect(approveCounselor).toHaveBeenCalledTimes(1);
  detail.mockResolvedValueOnce({ ...profile, biography: "Replacement session view" });
  await act(async () => {
    clearSession();
    saveAuthResponse({
      accessToken: "replacement", refreshToken: "replacement-refresh",
      user: {
        id: "second-admin", email: "second-admin@example.test", username: null, phone: null,
        firstName: "Second", lastName: "Admin", status: "ACTIVE",
        role: { id: "admin-role", code: "PLATFORM_ADMIN" },
      },
    });
    current.mockResolvedValue(verifiedUser(["PLATFORM_ADMIN"], false, "second-admin"));
    await reconcileSession();
  });
  await screen.findByText("Replacement session view");
  await act(async () => old.resolve({ ...profile, approvalStatus: "APPROVED" }));
  expect(screen.getByText("Replacement session view")).toBeTruthy();
  expect(screen.queryByText("Application approved.")).toBeNull();
  expect(history).toHaveBeenCalledTimes(2);
});
