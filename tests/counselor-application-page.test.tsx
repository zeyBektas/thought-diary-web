import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

import CounselorApplicationPage from "@/app/counselor-application/page";
import { AuthProvider } from "@/components/auth/auth-provider";
import { ProtectedRoute } from "@/components/auth/protected-route";
import { getCurrentUser } from "@/lib/api/auth";
import {
  getCounselorApplication,
  resubmitCounselorApplication,
  submitCounselorApplication,
  updateCounselorProfile,
} from "@/lib/api/counselor-applications";
import { ApiError } from "@/lib/api/client";
import { getLoginRedirect } from "@/lib/auth/redirect";
import { clearSession, readSession, reconcileSession, saveAuthResponse, saveSession } from "@/lib/auth/session";
import type { CounselorApplicationResponse, CurrentUserResponse } from "@/types/api";
import { verifiedUser } from "./fixtures/current-user";

const { replace } = vi.hoisted(() => ({ replace: vi.fn() }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace }),
  usePathname: () => "/counselor-application",
}));
vi.mock("@/lib/api/auth", () => ({ getCurrentUser: vi.fn(), logout: vi.fn(), refresh: vi.fn() }));
vi.mock("@/lib/api/counselor-applications", () => ({
  getCounselorApplication: vi.fn(),
  submitCounselorApplication: vi.fn(),
  updateCounselorProfile: vi.fn(),
  resubmitCounselorApplication: vi.fn(),
}));

const identity = vi.mocked(getCurrentUser);
const lookup = vi.mocked(getCounselorApplication);
const apply = vi.mocked(submitCounselorApplication);
const save = vi.mocked(updateCounselorProfile);
const resubmit = vi.mocked(resubmitCounselorApplication);
const client = verifiedUser(["CLIENT"]);
const dual = verifiedUser(["CLIENT", "COUNSELOR"]);
const eligible = verifiedUser(["CLIENT", "COUNSELOR"], true);
const base = {
  userId: client.userId, id: "profile", professionalTitle: "Therapist", biography: "Original bio",
  createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z",
};
const pending: CounselorApplicationResponse = { ...base, approvalStatus: "PENDING" };
const approved: CounselorApplicationResponse = { ...base, approvalStatus: "APPROVED" };
const rejected: CounselorApplicationResponse = { ...base, approvalStatus: "REJECTED", rejectionReason: "<b>Clarify your title.</b>" };
const missing = new ApiError("No application", 404);
const action = (name: string) => screen.getByRole("button", { name });
const title = () => screen.getByRole<HTMLInputElement>("textbox", { name: "Professional title (optional)" });
const biography = () => screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Biography (optional)" });

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

function renderPage(user: CurrentUserResponse = client) {
  saveSession({ accessToken: "access", refreshToken: "refresh" }, false);
  identity.mockResolvedValue(user);
  return render(
    <AuthProvider>
      <CounselorApplicationPage />
      <ProtectedRoute allowedRole="CLIENT"><p>Client features</p></ProtectedRoute>
      <ProtectedRoute allowedRole="COUNSELOR"><p>Counselor features</p></ProtectedRoute>
    </AuthProvider>,
  );
}

afterEach(() => {
  cleanup();
  clearSession(false);
  vi.resetAllMocks();
});

it("allows a safe return to the application after login without any counselor role", async () => {
  render(<AuthProvider><CounselorApplicationPage /></AuthProvider>);
  await waitFor(() => expect(replace).toHaveBeenCalledWith("/login?redirect=%2Fcounselor-application"));
  expect(getLoginRedirect("/counselor-application", client)).toBe("/counselor-application");
  expect(lookup).not.toHaveBeenCalled();
});

it("submits an empty application once, requires a post-write identity check, and retains client access", async () => {
  lookup.mockRejectedValueOnce(missing);
  const write = deferred<CounselorApplicationResponse>();
  apply.mockReturnValueOnce(write.promise);
  renderPage();
  const button = await screen.findByRole("button", { name: "Apply" });
  const form = button.closest("form");
  if (!form) throw new Error("Expected application form");
  fireEvent.submit(form);
  fireEvent.submit(form);
  expect(apply).toHaveBeenCalledExactlyOnceWith({});

  const stale = deferred<CurrentUserResponse>();
  const fresh = deferred<CurrentUserResponse>();
  identity.mockReturnValueOnce(stale.promise).mockReturnValueOnce(fresh.promise);
  const earlierCheck = reconcileSession();
  await act(async () => { write.resolve(pending); });
  expect(identity).toHaveBeenCalledTimes(3);
  await act(async () => {
    stale.resolve(eligible);
    expect(await earlierCheck).toBeNull();
  });
  expect(screen.queryByText("Counselor features", { exact: true })).toBeNull();
  expect(screen.queryByRole("heading", { name: "Pending review" })).toBeNull();
  await act(async () => { fresh.resolve(dual); });
  expect(await screen.findByRole("heading", { name: "Pending review" })).toBeTruthy();
  expect(screen.getByText("Application submitted.")).toBeTruthy();
  expect(screen.getByText("Client features")).toBeTruthy();
  expect(screen.queryByText("Counselor features", { exact: true })).toBeNull();
});

it("shows field errors without discarding the draft and sends only an intentional clear", async () => {
  lookup.mockResolvedValueOnce(pending);
  save.mockResolvedValueOnce({ ...pending, biography: null });
  renderPage(dual);
  await screen.findByRole("heading", { name: "Pending review" });
  fireEvent.change(title(), { target: { value: "   " } });
  fireEvent.change(biography(), { target: { value: "" } });
  fireEvent.click(action("Save profile"));
  expect(title().getAttribute("aria-describedby")).toBe("professional-title-error");
  expect(title().value).toBe("   ");
  expect(save).not.toHaveBeenCalled();
  fireEvent.change(title(), { target: { value: base.professionalTitle } });
  fireEvent.click(action("Save profile"));
  expect(await screen.findByText("Professional profile saved.")).toBeTruthy();
  expect(save).toHaveBeenCalledExactlyOnceWith({ biography: null });
  expect(identity).toHaveBeenCalledTimes(2);
});

it.each([rejected, { ...rejected, rejectionReason: null }] as const)("resubmits rejected profiles with or without feedback", async (profile) => {
  lookup.mockResolvedValueOnce(profile);
  resubmit.mockResolvedValueOnce(pending);
  renderPage(dual);
  await screen.findByRole("heading", { name: "Rejected" });
  expect(Boolean(screen.queryByText("Rejection feedback"))).toBe(Boolean(profile.rejectionReason));
  if (profile.rejectionReason) expect(screen.getByText(profile.rejectionReason).querySelector("b")).toBeNull();
  expect(screen.queryByRole("button", { name: "Save profile" })).toBeNull();
  if (profile.rejectionReason) fireEvent.change(title(), { target: { value: " Revised title " } });
  fireEvent.click(action("Resubmit"));
  expect(await screen.findByText("Application resubmitted.")).toBeTruthy();
  expect(resubmit).toHaveBeenCalledExactlyOnceWith(profile.rejectionReason ? { professionalTitle: "Revised title" } : {});
  expect(screen.queryByText("Rejection feedback")).toBeNull();
  expect(screen.queryByText("Counselor features", { exact: true })).toBeNull();
  expect(identity).toHaveBeenCalledTimes(2);
});

it("denies resubmission without a current counselor assignment", async () => {
  lookup.mockResolvedValueOnce(rejected);
  renderPage(client);
  expect(await screen.findByText("Resubmission is currently unavailable.")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Resubmit" })).toBeNull();
});

it("renders suspended profiles read-only", async () => {
  lookup.mockResolvedValueOnce({ ...base, approvalStatus: "SUSPENDED" });
  renderPage(dual);
  expect(await screen.findByRole("heading", { name: "Suspended" })).toBeTruthy();
  expect(screen.getByText(base.biography)).toBeTruthy();
  expect(screen.queryByRole("textbox")).toBeNull();
  for (const name of ["Apply", "Save profile", "Resubmit"]) expect(screen.queryByRole("button", { name })).toBeNull();
});

it("only verified identity can grant access when an administrator approves the profile", async () => {
  lookup.mockResolvedValueOnce(pending).mockResolvedValue(approved);
  renderPage(dual);
  await screen.findByRole("heading", { name: "Pending review" });
  fireEvent.click(action("Refresh status"));
  expect(await screen.findByRole("heading", { name: "Approved" })).toBeTruthy();
  expect(screen.getByText("Counselor features are currently unavailable.")).toBeTruthy();
  expect(screen.queryByText("Counselor features", { exact: true })).toBeNull();
  expect(action("Save profile")).toBeTruthy();
  identity.mockResolvedValueOnce(eligible);
  fireEvent.click(action("Refresh status"));
  expect(await screen.findByText("Counselor features", { exact: true })).toBeTruthy();
  expect(screen.getByText("Client features")).toBeTruthy();
});

it("fails closed when post-write verification fails, then recovers without signing in again", async () => {
  lookup.mockResolvedValueOnce(approved);
  save.mockResolvedValueOnce({ ...approved, biography: "Updated" });
  const { container } = renderPage(eligible);
  await screen.findByRole("heading", { name: "Approved" });
  expect(screen.getByText("Counselor features", { exact: true })).toBeTruthy();
  identity.mockRejectedValueOnce(new ApiError("Unavailable", 503));
  fireEvent.change(biography(), { target: { value: "Updated" } });
  fireEvent.click(action("Save profile"));
  await waitFor(() => expect(screen.getAllByRole("button", { name: "Retry" }).length).toBeGreaterThan(0));
  expect(screen.queryByText("Counselor features", { exact: true })).toBeNull();
  expect(container.querySelector("textarea")).toBeNull();
  expect(readSession()?.refreshToken).toBe("refresh");
  identity.mockResolvedValueOnce(dual);
  fireEvent.click(screen.getAllByRole("button", { name: "Retry" })[0]);
  expect(await screen.findByText("Professional profile saved.")).toBeTruthy();
  expect(biography().value).toBe("Updated");
  expect(screen.queryByText("Counselor features", { exact: true })).toBeNull();
});

it("keeps the draft and session when application submission is forbidden", async () => {
  lookup.mockRejectedValueOnce(missing);
  apply.mockRejectedValueOnce(new ApiError("Internal revocation details", 403));
  renderPage();
  await screen.findByRole("button", { name: "Apply" });
  fireEvent.change(title(), { target: { value: "Draft title" } });
  fireEvent.click(action("Apply"));
  expect(await screen.findByText(/Further review may be required/)).toBeTruthy();
  expect(title().value).toBe("Draft title");
  expect(screen.queryByText(/Internal revocation details/)).toBeNull();
  expect(replace).not.toHaveBeenCalled();
  expect(readSession()).not.toBeNull();
});

it("preserves the draft on a server validation error without refetching or replaying the write", async () => {
  lookup.mockRejectedValueOnce(missing);
  apply.mockRejectedValueOnce(new ApiError("Invalid input", 400));
  renderPage();
  await screen.findByRole("button", { name: "Apply" });
  fireEvent.change(title(), { target: { value: "Draft title" } });
  fireEvent.click(action("Apply"));
  expect(await screen.findByText(/profile details could not be accepted/)).toBeTruthy();
  expect(title().value).toBe("Draft title");
  expect(lookup).toHaveBeenCalledTimes(1);
  expect(apply).toHaveBeenCalledTimes(1);
});

it("refetches after conflicts and keeps draft revisions for the new lifecycle action", async () => {
  lookup.mockResolvedValueOnce(pending).mockResolvedValueOnce(rejected);
  save.mockRejectedValueOnce(new ApiError("Conflict", 409));
  renderPage(dual);
  await screen.findByRole("heading", { name: "Pending review" });
  fireEvent.change(title(), { target: { value: "Unsaved revision" } });
  fireEvent.click(action("Save profile"));
  expect(await screen.findByRole("button", { name: "Resubmit" })).toBeTruthy();
  expect(title().value).toBe("Unsaved revision");
  expect(screen.queryByRole("button", { name: "Save profile" })).toBeNull();
  expect(lookup).toHaveBeenCalledTimes(2);
  expect(resubmit).not.toHaveBeenCalled();
});

it("blocks repeat writes after an uncertain outcome until status is known", async () => {
  lookup.mockRejectedValueOnce(missing).mockRejectedValueOnce(new ApiError("Unavailable", 503)).mockResolvedValueOnce(pending);
  apply.mockRejectedValueOnce(new TypeError("Network failure"));
  renderPage();
  await screen.findByRole("button", { name: "Apply" });
  fireEvent.change(biography(), { target: { value: "Unsaved text" } });
  fireEvent.click(action("Apply"));
  expect(await screen.findByText(/Application status could not be loaded/)).toBeTruthy();
  expect((action("Apply") as HTMLButtonElement).disabled).toBe(true);
  expect(biography().value).toBe("Unsaved text");
  fireEvent.click(action("Refresh status"));
  expect(await screen.findByRole("heading", { name: "Pending review" })).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Apply" })).toBeNull();
  expect(biography().value).toBe("Unsaved text");
  expect(apply).toHaveBeenCalledTimes(1);
});

it("does not treat a failed lookup as a missing application", async () => {
  lookup.mockRejectedValueOnce(new ApiError("Forbidden", 403));
  renderPage();
  expect(await screen.findByText(/Application status could not be loaded/)).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Apply" })).toBeNull();
  expect(readSession()).not.toBeNull();
});

it("discards an earlier account's mutation result after logout and a different login", async () => {
  lookup.mockRejectedValueOnce(missing).mockResolvedValueOnce({ ...approved, userId: "other" });
  const write = deferred<CounselorApplicationResponse>();
  apply.mockReturnValueOnce(write.promise);
  renderPage();
  await screen.findByRole("button", { name: "Apply" });
  fireEvent.change(title(), { target: { value: "Private first-account draft" } });
  fireEvent.click(action("Apply"));
  await act(async () => {
    clearSession();
    saveAuthResponse({
      accessToken: "other-access", refreshToken: "other-refresh",
      user: { id: "other", email: "other@example.test", username: null, phone: null, firstName: "Other",
        lastName: "User", role: { code: "CLIENT", id: "client" }, status: "ACTIVE" },
    });
    identity.mockResolvedValue(verifiedUser(["CLIENT"], false, "other"));
    await reconcileSession();
  });
  expect(await screen.findByRole("heading", { name: "Approved" })).toBeTruthy();
  await act(async () => { write.resolve(pending); });
  expect(screen.getByRole("heading", { name: "Approved" })).toBeTruthy();
  expect(title().value).toBe("Therapist");
  expect(screen.queryByText("Application submitted.")).toBeNull();
  expect(identity).toHaveBeenCalledTimes(2);
});
