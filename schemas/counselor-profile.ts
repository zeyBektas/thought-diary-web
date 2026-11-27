import { z } from "zod";

// Match the backend's validator.js Length, which counts presentation sequences as one.
function textLength(value: string) {
  return Array.from(value).length - (value.match(/[^\uFE0F\uFE0E][\uFE0F\uFE0E]/g)?.length ?? 0);
}

export const counselorProfileSchema = z.object({
  professionalTitle: z.string().trim()
    .refine((value) => textLength(value) >= 1 && textLength(value) <= 120, "Enter 1 to 120 characters or clear the title.")
    .regex(/^[^<>\p{Cc}]+$/u, "Use single-line plain text without angle brackets.")
    .nullish(),
  biography: z.string().transform((value) => value.replace(/\r\n?/g, "\n").trim())
    .refine((value) => textLength(value) >= 1 && textLength(value) <= 2000, "Enter 1 to 2,000 characters or clear the biography.")
    .refine((value) => /^(?:[\n\t]|[^<>\p{Cc}])+$/u.test(value), "Use plain text without angle brackets or control characters.")
    .nullish(),
});

export const counselorDecisionReasonSchema = z.string().trim()
  .refine((value) => {
    const length = textLength(value);
    return length >= 1 && length <= 500;
  }, "Enter a reason of 1 to 500 characters.")
  .regex(/^[^<>\p{Cc}]+$/u, "Use plain text without angle brackets or control characters.");
