import isLength from "validator/lib/isLength";
import isURL from "validator/lib/isURL";
import { z } from "zod";

const singleLine = /^[^<>\p{Cc}\u2028\u2029]+$/u;
const webUrl = z.string().trim()
  .refine((value) => isLength(value, { max: 2048 }), "Use at most 2,048 characters.")
  .refine((value) => isURL(value, { protocols: ["http", "https"], require_protocol: true }), "Enter a valid HTTP or HTTPS URL.")
  .nullish();

export const createOrganizationSchema = z.object({
  name: z.string().trim()
    .refine((value) => isLength(value, { min: 1, max: 120 }), "Enter a name of 1 to 120 characters.")
    .regex(singleLine, "Use single-line plain text without angle brackets or control characters."),
  description: z.string().trim()
    .refine((value) => isLength(value, { min: 1, max: 2000 }), "Enter 1 to 2,000 characters or leave the description empty.")
    .regex(/^(?:[\n\r\t]|[^<>\p{Cc}])+$/u, "Use plain text without angle brackets or control characters.")
    .nullish(),
  website: webUrl,
  logoUrl: webUrl,
});

// Counts Unicode code points, matching the backend's CodePointLength: not
// UTF-16 units (`.length`) and not grapheme clusters. An emoji outside the BMP
// counts once; combining marks, variation selectors and ZWJ count separately.
// (validator's isLength skips U+FE0E/U+FE0F, so it is not used for reasons.)
export function codePointLength(value: string) {
  return Array.from(value).length;
}

// Both sides trim with String.prototype.trim before validating.
export const organizationReasonSchema = z.string().trim()
  .refine((value) => {
    const length = codePointLength(value);
    return length >= 1 && length <= 500;
  }, "Enter a reason of 1 to 500 characters.")
  .regex(singleLine, "Use single-line plain text without angle brackets or control characters.");
