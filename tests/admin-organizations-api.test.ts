import { afterEach, expect, it, vi } from "vitest";
import {
  createAdminOrganization, getAdminOrganization, listAdminOrganizations, reactivateOrganization, suspendOrganization,
} from "@/lib/api/admin-organizations";
import { clearSession, readSession, saveSession } from "@/lib/auth/session";
import { codePointLength, createOrganizationSchema, organizationReasonSchema } from "@/schemas/admin-organization";
import type { AdminOrganization } from "@/types/admin-organizations";
import { verifiedUser } from "./fixtures/current-user";

const id = "a12bf9df-9111-44d3-81dc-c1939a99b152";
const path = "/admin/organizations";
const organization: AdminOrganization = {
  id, name: "Synthetic organization", status: "ACTIVE", description: null, website: null, logoUrl: null,
  createdAt: "2026-01-01T12:00:00.000Z", updatedAt: "2026-01-01T12:00:00.000Z", suspendedAt: null,
  suspendedById: null, suspensionReason: null, reactivatedAt: null,
};
const fetchMock = vi.fn();

function setup() {
  vi.stubGlobal("fetch", fetchMock);
  saveSession({ accessToken: "synthetic", refreshToken: "synthetic-refresh" }, false);
}

afterEach(() => {
  clearSession(false);
  vi.unstubAllGlobals();
  fetchMock.mockReset();
});

it("uses the five exact endpoints and sends only the documented fields", async () => {
  setup();
  const suspended = { ...organization, status: "SUSPENDED", suspendedAt: organization.createdAt, suspensionReason: "Suspend reason" } satisfies AdminOrganization;
  const reactivated = { ...suspended, status: "ACTIVE", reactivatedAt: organization.updatedAt } satisfies AdminOrganization;
  for (const result of [[organization], organization, organization, suspended, reactivated]) {
    fetchMock.mockResolvedValueOnce(Response.json(result));
  }
  expect(await listAdminOrganizations()).toEqual([organization]);
  expect(await createAdminOrganization({ name: organization.name, logoUrl: null })).toEqual(organization);
  expect(await getAdminOrganization(id.toUpperCase())).toEqual(organization);
  expect(await suspendOrganization(id, { reason: "Suspend reason" })).toEqual(suspended);
  expect(await reactivateOrganization(id, { reason: "Reactivate reason" })).toEqual(reactivated);
  expect(fetchMock.mock.calls.map(([url, init]) => [new URL(url).pathname + new URL(url).search, init.method ?? "GET", init.body])).toEqual([
    [path, "GET", undefined],
    [path, "POST", '{"name":"Synthetic organization","logoUrl":null}'],
    [path + "/" + id, "GET", undefined],
    [path + "/" + id + "/suspend", "POST", '{"reason":"Suspend reason"}'],
    [path + "/" + id + "/reactivate", "POST", '{"reason":"Reactivate reason"}'],
  ]);
  for (const [, init] of fetchMock.mock.calls) expect(init.headers.get("Authorization")).toBe("Bearer synthetic");
});

it("rejects malformed UUIDs without fetching", async () => {
  setup();
  await expect(getAdminOrganization("not-an-id")).rejects.toMatchObject({ status: 400 });
  await expect(suspendOrganization("../other", { reason: "Reason" })).rejects.toMatchObject({ status: 400 });
  await expect(reactivateOrganization("abc", { reason: "Reason" })).rejects.toMatchObject({ status: 400 });
  expect(fetchMock).not.toHaveBeenCalled();
});

it.each([400, 404, 409, 503])("preserves API status %i and never repeats the write", async (status) => {
  setup();
  fetchMock.mockResolvedValueOnce(Response.json({ message: "Synthetic error" }, { status }));
  await expect(suspendOrganization(id, { reason: "Reason" })).rejects.toMatchObject({ status, message: "Synthetic error" });
  expect(fetchMock).toHaveBeenCalledTimes(1);
});

it("preserves a forbidden response and reconciles without signing out", async () => {
  setup();
  fetchMock.mockResolvedValueOnce(Response.json({}, { status: 403 }))
    .mockResolvedValueOnce(Response.json(verifiedUser(["CLIENT"])));
  await expect(getAdminOrganization(id)).rejects.toMatchObject({ status: 403 });
  expect(fetchMock.mock.calls.map(([url]) => new URL(url).pathname)).toEqual([path + "/" + id, "/auth/me"]);
  expect(readSession()?.accessToken).toBe("synthetic");
});

it("reconciles a 401 without replaying a creation or lifecycle write", async () => {
  setup();
  for (const write of [() => createAdminOrganization({ name: "Test" }), () => reactivateOrganization(id, { reason: "Reason" })]) {
    fetchMock.mockResolvedValueOnce(Response.json({}, { status: 401 }))
      .mockResolvedValueOnce(Response.json({ accessToken: "rotated", refreshToken: "rotated-refresh" }))
      .mockResolvedValueOnce(Response.json(verifiedUser(["PLATFORM_ADMIN"])));
    await expect(write()).rejects.toMatchObject({ status: 401 });
  }
  expect(fetchMock.mock.calls.map(([url]) => new URL(url).pathname)).toEqual([
    path, "/auth/refresh", "/auth/me", path + "/" + id + "/reactivate", "/auth/refresh", "/auth/me",
  ]);
});

it("propagates network errors without replay", async () => {
  setup();
  const offline = new TypeError("Offline");
  fetchMock.mockRejectedValueOnce(offline);
  await expect(suspendOrganization(id, { reason: "Reason" })).rejects.toBe(offline);
  expect(fetchMock).toHaveBeenCalledTimes(1);
});

it("normalizes creation fields and preserves null or omitted optional fields", () => {
  expect(createOrganizationSchema.parse({ name: "  Test  " })).toEqual({ name: "Test" });
  expect(createOrganizationSchema.parse({ name: "  Test  ", website: " https://example.test ", logoUrl: null, description: " a\r\nb\tc " }))
    .toEqual({ name: "Test", website: "https://example.test", logoUrl: null, description: "a\r\nb\tc" });
  expect(createOrganizationSchema.safeParse({ name: "a".repeat(120), description: "a".repeat(2000), website: "http://[::1]:8080" }).success).toBe(true);
  expect(createOrganizationSchema.safeParse({ name: "a", website: "https://example.test/".padEnd(2048, "a") }).success).toBe(true);
  for (const invalid of [
    { name: " " }, { name: "a".repeat(121) }, { name: "a\u2028b" }, { name: "a\nb" }, { name: "a<b" },
    { description: " " }, { description: "a\u0085b" }, { description: "a".repeat(2001) }, { description: "a>b" },
    { website: "ftp://example.test" }, { website: "https://localhost" }, { website: "//example.test" },
    { website: "https://example.test/".padEnd(2049, "a") }, { logoUrl: "https://example.test:70000" }, { logoUrl: "javascript:alert(1)" },
  ]) expect(createOrganizationSchema.safeParse({ name: "a", ...invalid }).success).toBe(false);
});

it("validates a trimmed reason using the backend length and plain-text rules", () => {
  expect(organizationReasonSchema.parse("  Reason  ")).toBe("Reason");
  for (const value of ["", " ", "a".repeat(501), "a<b", "a>b", "a\tb", "a\u0085b", "a\u2028b", "a\u2029b"]) {
    expect(organizationReasonSchema.safeParse(value).success).toBe(false);
  }
});

// Keep in sync with the backend vectors in thought-diary/src/modules/organizations/dto/organization.dto.spec.ts.
// Woman ZWJ woman ZWJ girl: 5 code points, 1 grapheme cluster.
const family = String.fromCodePoint(0x1f469, 0x200d, 0x1f469, 0x200d, 0x1f467);
const reasonVectors: [label: string, input: string, valid: boolean][] = [
  ["empty", "", false],
  ["whitespace only", " \t\n ", false],
  ["one ASCII character", "a", true],
  ["500 ASCII characters", "a".repeat(500), true],
  ["501 ASCII characters", "a".repeat(501), false],
  ["one emoji", "\u{1F600}", true],
  ["500 emoji (1000 UTF-16 units)", "\u{1F600}".repeat(500), true],
  ["501 emoji", "\u{1F600}".repeat(501), false],
  ["250 e + combining acute (500 code points)", "e\u0301".repeat(250), true],
  ["501 code points with combining marks", `${"e\u0301".repeat(250)}e`, false],
  ["100 ZWJ families (500 code points)", family.repeat(100), true],
  ["ZWJ families plus one", `${family.repeat(100)}a`, false],
  ["250 emoji presentation pairs", "\u2600\uFE0F".repeat(250), true],
  ["500 emoji presentation pairs (1000 code points)", "\u2600\uFE0F".repeat(500), false],
  ["inner newline", "a\nb", false],
  ["NUL", "a\u0000b", false],
  ["C1 control", "a\u0085b", false],
  ["line separator", "a\u2028b", false],
  ["paragraph separator", "a\u2029b", false],
  ["angle bracket", "a<b", false],
  ["surrounding whitespace around 500", `  ${"a".repeat(500)}\t\n`, true],
  ["surrounding whitespace around 501", `  ${"a".repeat(501)}  `, false],
  ["surrounding newlines around one character", "\n a \n", true],
];

it.each(reasonVectors)("applies the shared reason rule: %s", (_label, input, valid) => {
  const parsed = organizationReasonSchema.safeParse(input);
  expect(parsed.success).toBe(valid);
  if (parsed.success) expect(parsed.data).toBe(input.trim());
});

it("counts reason length in code points, not UTF-16 units or grapheme clusters", () => {
  expect("\u{1F600}".length).toBe(2);
  expect(codePointLength("\u{1F600}")).toBe(1);
  expect(codePointLength("e\u0301")).toBe(2);
  expect(codePointLength("\u2600\uFE0F")).toBe(2);
  expect(codePointLength(family)).toBe(5);
});
