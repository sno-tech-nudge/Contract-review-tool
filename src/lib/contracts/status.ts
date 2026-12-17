// Where a contract stands, shared by the repository and the register.
// Keys are stored; labels are what people see.

export const CONTRACT_STATUSES = {
  draft: "Draft",
  review: "Under review",
  signing: "Signing",
  signed: "Signed & approved",
} as const;
export type ContractStatus = keyof typeof CONTRACT_STATUSES;
export const CONTRACT_STATUS_KEYS = Object.keys(CONTRACT_STATUSES) as ContractStatus[];

export const isContractStatus = (s: unknown): s is ContractStatus => typeof s === "string" && s in CONTRACT_STATUSES;
export const contractStatusLabel = (s: string) => (CONTRACT_STATUSES as Record<string, string>)[s] ?? (s || "Not given");
// still being worked on: no signed copy is expected yet
export const notYetSigned = (s: string) => s === "draft" || s === "review" || s === "signing";

// A status as a register or spreadsheet writes it → a status key ("" when not
// given). "Active", "ended" and "closed" all mean the contract was signed; an
// ended contract shows as expired from its expiry date instead.
export function parseContractStatus(raw: string): ContractStatus | "" {
  const s = raw.toLowerCase().trim();
  if (!s) return "";
  if (/draft|drafting/.test(s)) return "draft";
  if (/yet to|to be signed|not signed|unsigned|sign(ing|ature)|pending|awaiting|sent for/.test(s)) return "signing";
  if (/review|negotiat|under|in progress|discussion/.test(s)) return "review";
  return "signed";
}
