import { verifiedUser } from "./fixtures/current-user";
import type { CurrentUserResponse } from "@/types/api";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { ApiError } from "@/lib/api/client";

const mocks = vi.hoisted(() => ({ list: vi.fn(), auth: { session: null as null | { accessToken: string }, currentUser: null as CurrentUserResponse | null, isAuthenticated: false, isLoading: false } }));
vi.mock("@/lib/api/counselor-diaries", () => ({ listCounselorDiaries: mocks.list, getCounselorDiary: vi.fn() }));
vi.mock("@/components/auth/auth-provider", () => ({ useAuth: () => mocks.auth }));
vi.mock("next/navigation", () => ({ usePathname: () => "/counselor/diaries", useRouter: () => ({ replace: vi.fn() }) }));
vi.mock("next/link", () => ({ default: ({ children, href }: { children: React.ReactNode; href: string }) => <a href={href}>{children}</a> }));
import CounselorDiariesPage from "@/app/counselor/diaries/page";

const entry = (id: string, createdAt = "2026-01-01T00:00:00.000Z") => ({ id, createdAt, updatedAt: createdAt, entryType: "FREE_JOURNAL" as const, content: { text: `Entry ${id}` }, primaryEmotion: null, intensityBefore: null, intensityAfter: null, client: { id: "client", firstName: "Ada", lastName: "Client" } });
function authenticate() { mocks.auth = { session: { accessToken: "token" }, currentUser: verifiedUser(["COUNSELOR"], true), isAuthenticated: true, isLoading: false }; }
beforeEach(() => { vi.resetAllMocks(); mocks.auth = { session: null, currentUser: null, isAuthenticated: false, isLoading: false }; });
afterEach(() => cleanup());

describe("counselor shared diaries", () => {
  it("removes previously loaded entries when pagination confirms access was denied", async () => {
    authenticate();
    mocks.list.mockResolvedValueOnce({ entries: [entry("one")], nextCursor: "next" })
      .mockRejectedValueOnce(new ApiError("denied", 403));
    render(<CounselorDiariesPage />);
    expect(await screen.findByText("Entry one")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Load more" }));
    expect(await screen.findByText("Your counselor access is no longer active.")).toBeTruthy();
    expect(screen.queryByText("Entry one")).toBeNull();
    expect(screen.queryByRole("button", { name: "Load more" })).toBeNull();
  });
  it("shows loading, then entries and links without owner controls", async () => { authenticate(); let resolve!: (value: unknown) => void; mocks.list.mockReturnValue(new Promise((r) => { resolve = r; })); render(<CounselorDiariesPage />); expect(screen.getByText("Loading shared diaries…")).toBeTruthy(); await act(async () => resolve({ entries: [entry("one")], nextCursor: null })); expect(await screen.findByText("Ada Client")).toBeTruthy(); expect(screen.getByRole("link", { name: /entry one/i }).getAttribute("href")).toBe("/counselor/diaries/one"); expect(screen.getByText("You’ve reached the end.")).toBeTruthy(); expect(screen.queryByText("Edit")).toBeNull(); expect(screen.queryByText("Delete")).toBeNull(); });
  it("shows empty and retryable initial errors, including 403", async () => { authenticate(); mocks.list.mockResolvedValueOnce({ entries: [], nextCursor: null }); render(<CounselorDiariesPage />); expect(await screen.findByText("No shared diary entries yet.")).toBeTruthy(); cleanup(); authenticate(); mocks.list.mockRejectedValueOnce(new ApiError("denied", 403)).mockResolvedValueOnce({ entries: [], nextCursor: null }); render(<CounselorDiariesPage />); expect((await screen.findByRole("alert")).textContent).toContain("no longer active"); fireEvent.click(screen.getByRole("button", { name: "Try again" })); expect(await screen.findByText("No shared diary entries yet.")).toBeTruthy(); });
  it("appends cursor pages, forwards the cursor, and prevents duplicate loading", async () => { authenticate(); let resolve!: (value: unknown) => void; mocks.list.mockResolvedValueOnce({ entries: [entry("one")], nextCursor: "opaque cursor/==" }).mockReturnValueOnce(new Promise((r) => { resolve = r; })); render(<CounselorDiariesPage />); await screen.findByText("Ada Client"); fireEvent.click(screen.getByRole("button", { name: "Load more" })); fireEvent.click(screen.getByRole("button", { name: "Loading…" })); expect(mocks.list).toHaveBeenCalledTimes(2); await act(async () => resolve({ entries: [entry("two")], nextCursor: null })); expect(await screen.findByText(/Entry two/)).toBeTruthy(); expect(screen.getByText("You’ve reached the end.")).toBeTruthy(); expect(mocks.list).toHaveBeenLastCalledWith("token", { cursor: "opaque cursor/==" }); });
  it("preserves entries when loading another page fails and retries", async () => { authenticate(); mocks.list.mockResolvedValueOnce({ entries: [entry("one")], nextCursor: "next" }).mockRejectedValueOnce(new Error("temporary failure")).mockResolvedValueOnce({ entries: [entry("two")], nextCursor: null }); render(<CounselorDiariesPage />); await screen.findByText("Ada Client"); fireEvent.click(screen.getByRole("button", { name: "Load more" })); expect((await screen.findByRole("alert")).textContent).toContain("temporary failure"); expect(screen.getByText(/Entry one/)).toBeTruthy(); fireEvent.click(screen.getByRole("button", { name: "Try again" })); expect(await screen.findByText(/Entry two/)).toBeTruthy(); });
  it("does not call the API when unauthenticated", async () => { render(<CounselorDiariesPage />); await waitFor(() => expect(mocks.list).not.toHaveBeenCalled()); });
  it("does not call the API for a client session", async () => { mocks.auth = { session: { accessToken: "client-token" }, currentUser: verifiedUser(["CLIENT"]), isAuthenticated: true, isLoading: false }; render(<CounselorDiariesPage />); await waitFor(() => expect(mocks.list).not.toHaveBeenCalled()); });
});
