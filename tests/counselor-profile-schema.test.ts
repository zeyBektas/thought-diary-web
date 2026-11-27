import { expect, it } from "vitest";

import { counselorProfileSchema } from "@/schemas/counselor-profile";

it("normalizes both fields and accepts omission and explicit clears", () => {
  expect(counselorProfileSchema.parse({})).toEqual({});
  expect(counselorProfileSchema.parse({ biography: null })).toEqual({ biography: null });
  expect(counselorProfileSchema.parse({
    professionalTitle: "  Therapist  ", biography: "\r\n First\r\nSecond\rThird\tfourth  ",
  })).toEqual({ professionalTitle: "Therapist", biography: "First\nSecond\nThird\tfourth" });
});

it.each([["professionalTitle", 120], ["biography", 2000]] as const)("enforces the backend length boundaries for %s", (field, max) => {
  expect(counselorProfileSchema.safeParse({ [field]: "a" }).success).toBe(true);
  expect(counselorProfileSchema.safeParse({ [field]: "a".repeat(max) }).success).toBe(true);
  expect(counselorProfileSchema.safeParse({ [field]: "\u{1F642}".repeat(max) }).success).toBe(true);
  expect(counselorProfileSchema.safeParse({ [field]: "\u2600\uFE0F".repeat(max) }).success).toBe(true);
  expect(counselorProfileSchema.safeParse({ [field]: "a".repeat(max + 1) }).success).toBe(false);
  expect(counselorProfileSchema.safeParse({ [field]: " \t " }).success).toBe(false);
});

it.each([
  ["professionalTitle", "a\nb"],
  ["professionalTitle", "a\tb"],
  ["professionalTitle", "a\u0085b"],
  ["professionalTitle", "<tag>"],
  ["biography", "a\u0000b"],
  ["biography", "a\u007fb"],
  ["biography", "a>b"],
])("rejects invalid supplied %s text", (field, value) => {
  expect(counselorProfileSchema.safeParse({ [field]: value }).success).toBe(false);
});
