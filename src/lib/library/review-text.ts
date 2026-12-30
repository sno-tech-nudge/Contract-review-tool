// Pure helpers for the legal review of clause wording: hiding personal and
// bank details in wording taken from signed contracts, a stable key for a
// wording wherever it appears, and the review statuses. No database access,
// so the review engine can use them.

// What a legal reviewer said about one wording.
export type ClauseView = "use" | "change" | "not_for_use" | "update";

export const CLAUSE_VIEW_LABEL: Record<ClauseView, string> = {
  use: "Use as is",
  change: "Use with changes",
  not_for_use: "Not for our use",
  update: "Update if reused",
};

// How a library version may be used. Only approved and draft versions are
// offered as suggested wording; the rest stay for comparison.
export type LibraryStatus = "approved" | "draft" | "reference" | "not_for_use";
export const LIBRARY_STATUSES: LibraryStatus[] = ["approved", "draft", "reference", "not_for_use"];

export const LIBRARY_STATUS_LABEL: Record<LibraryStatus, string> = {
  approved: "Approved",
  draft: "Draft: to approve",
  reference: "Reference: not approved",
  not_for_use: "Not for our use",
};

export const LIBRARY_STATUS_MEANING: Record<LibraryStatus, string> = {
  approved: "Approved by the legal reviewer. Offered first as suggested wording.",
  draft: "New wording proposed by the legal reviewer, not yet approved. Offered after approved and contract wording, marked as a draft.",
  reference: "Imported or needing changes. Used to recognise clauses, never offered as wording.",
  not_for_use: "The legal reviewer found it unsuitable for us. Used to recognise clauses; a contract that follows it is flagged.",
};

export const offerable = (status: string) => status === "approved" || status === "draft";

// A reviewer's view written as in the reviewed spreadsheet ("Use as is",
// "Not for NLF use", …).
export function readView(cell: string): ClauseView | "" {
  const v = cell.trim().toLowerCase();
  if (!v) return "";
  if (/^not for/.test(v)) return "not_for_use";
  if (/^use with change/.test(v)) return "change";
  if (/^use as is/.test(v)) return "use";
  if (/^update/.test(v)) return "update";
  return "";
}

// Personal and bank details copied from signed contracts. Masked wherever
// such wording is shown, suggested or downloaded; the contracts themselves
// keep them.
export const MASKS: RegExp[] = [
  /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, // e-mail
  /\b[A-Z]{4}0[A-Z0-9]{6}\b/g, // IFSC
  /\b\d{2}[A-Z]{5}\d{4}[A-Z][A-Z\d]Z[A-Z\d]\b/g, // GSTIN
  /\b[A-Z]{5}\d{4}[A-Z]\b/g, // PAN
  /(?:\+91[\s-]?)?\b[6-9]\d{4}[\s-]?\d{5}\b/g, // mobile
  /\b0\d{2,4}[\s-]\d{6,8}\b/g, // landline
  /\b\d{9,18}\b/g, // account numbers
  // amounts with a currency
  /(?:INR|Rs\.?|₹|USD|US\$|\$)\s?\d[\d,]*(?:\.\d+)?(?:\s?(?:\/-|lakhs?|crores?|million|thousand))?/gi,
  /\b\d[\d,]*(?:\.\d+)?\s?(?:lakhs?|crores?)\b/gi,
  // amounts in words: "(INR one crore ninety thousand only)", "Rupees five lakh only"
  /\b(?:INR|Rupees|Rs\.?)\s+(?:[A-Za-z]+[\s,-]+){1,14}only\b/gi,
];

export const MASK = "[●]";

export function maskPersonalData(text: string): string {
  let out = text;
  for (const re of MASKS) out = out.replace(re, MASK);
  return out;
}

// A stable key for a wording: its letters and digits after masking, hashed.
// The same clause from the library, a download or a stored contract gets the
// same key whatever its line breaks, punctuation or masking.
export function clauseTextKey(text: string): string {
  const flat = maskPersonalData(text).toLowerCase().replace(/[^a-z0-9]+/g, "");
  let a = 0x811c9dc5;
  let b = 0x01000193 ^ flat.length;
  for (let i = 0; i < flat.length; i++) {
    const c = flat.charCodeAt(i);
    a = Math.imul(a ^ c, 0x01000193) >>> 0;
    b = Math.imul(b ^ c, 0x5bd1e995) >>> 0;
  }
  return a.toString(16).padStart(8, "0") + b.toString(16).padStart(8, "0");
}

// What the review engine needs from a stored review.
// With its clause type and wording it is also recognised in a contract when the
// contract it came from is not in the repository.
export type ClauseReviewNote = { textKey: string; view: ClauseView | ""; note: string; reviewer: string; clauseType?: string; text?: string };
