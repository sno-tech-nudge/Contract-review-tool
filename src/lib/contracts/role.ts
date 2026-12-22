import type { DocText } from "../text/locate";
import { ENTITIES, type Entity } from "./entities";
import type { ContractType } from "./types";

// Our side of the deal. Every "favourable" judgement depends on it (the legal
// review approach, step 1), so the review states it before anything else.
export type OurRole =
  | "service-recipient"
  | "service-provider"
  | "lessee"
  | "lessor"
  | "grantor"
  | "grantee"
  | "disclosing"
  | "receiving"
  | "mutual"
  | "employer"
  | "partner";

export const ROLE_LABEL: Record<OurRole, string> = {
  "service-recipient": "Service recipient (we pay for the work)",
  "service-provider": "Service provider (we do the work)",
  lessee: "Lessee or licensee (we occupy the premises)",
  lessor: "Lessor or licensor (we let the premises)",
  grantor: "Grantor (we give the funds)",
  grantee: "Grantee (we receive the funds)",
  disclosing: "Disclosing party (we share the information)",
  receiving: "Receiving party (we receive the information)",
  mutual: "Both disclosing and receiving (mutual)",
  employer: "Employer or host",
  partner: "Partner",
};

// The defined name a contract gives a party → our role, when that party is us.
const TERM_ROLES: [RegExp, OurRole | ((t: ContractType) => OurRole | null)][] = [
  [/^(?:lessee|licensee|tenant)s?$/i, "lessee"],
  [/^(?:lessor|licensor|landlord|owner)s?$/i, "lessor"],
  [/^(?:service provider|vendor|consultant|contractor|supplier|agency|service agency|implementing partner|implementation partner)$/i, (t) => (t === "grant" || t === "csr" ? "grantee" : "service-provider")],
  [/^(?:client|customer|service recipient|purchaser|buyer)$/i, "service-recipient"],
  [/^(?:grantor|donor|funder|sponsor|funding partner)$/i, "grantor"],
  [/^(?:grantee|donee|awardee|beneficiary|beneficiary organi[sz]ation|implementing agency|ngo|ngo partner|(?:[A-Za-z ]+ )?incubatee)$/i, "grantee"],
  [/^(?:disclosing party|discloser)$/i, "disclosing"],
  [/^(?:receiving party|recipient)$/i, (t) => (t === "nda" ? "receiving" : t === "grant" || t === "csr" ? "grantee" : null)],
  [/^(?:employer|host|host organi[sz]ation)$/i, "employer"],
  [/^(?:partner|collaborator|knowledge partner)$/i, "partner"],
  // our own templates call us "the Company" (NDA: the party that discloses)
  [/^(?:company|institute|foundation|organi[sz]ation)$/i, (t) => (t === "nda" ? "disclosing" : t === "service" || t === "consultancy" ? "service-recipient" : t === "lease" ? null : null)],
];

// The table above for the knowledge catalogue.
export const ROLE_TERMS = TERM_ROLES.map(([re, role]) => ({
  names: re.source,
  role: typeof role === "string" ? role : role.toString().replace(/\s+/g, " "),
}));

// A defined name right after a party's description: (hereinafter referred to
// as the "Lessee"), ("Company"), hereinafter called the Consultant.
const DEFINED_NAME = /(?:hereinafter|herein|henceforth)?[\s,]*(?:jointly |individually |collectively )?(?:referred to as|referred as|called|known as)\s+(?:the\s+)?["“'‘]?\s*([A-Z][A-Za-z ]{1,40}?)\s*["”'’)]|\(\s*["“'‘]\s*([A-Z][A-Za-z ]{1,40}?)\s*["”'’]\s*\)/;

export type RoleFinding = { role: OurRole; term: string; quote: string; page: number };

// The opening of the contract, where the parties are named (after any e-stamp certificate).
const PARTIES_SPAN = 9000;

// The other side's role, for when our defined name is just our own name.
const OPPOSITE: Partial<Record<OurRole, OurRole>> = {
  "service-recipient": "service-provider",
  "service-provider": "service-recipient",
  lessee: "lessor",
  lessor: "lessee",
  grantor: "grantee",
  grantee: "grantor",
  disclosing: "receiving",
  receiving: "disclosing",
};

// Defined names in the opening that are not parties ("the Agreement").
const NOT_PARTY =
  /^(?:agreement|mou|memorandum(?: of understanding)?|contract|deed|lease deed|effective date|execution date|commencement date|start date|project|programme|program|grant|grant amount|services?|term|part(?:y|ies)|premises|property|confidential information|deliverables?|purpose|fees?|budget|schedule|annexure|act|rules|amount|contribution|work|scope|representatives?|affiliates?|csr)$|(?:activities|matrix|budget|manager|coordinator|committee|officer|team)$/i;

// Every party name the opening defines ("the Beneficiary", "Kestrel LLP"), so
// rules can tell the counterparty by its own name.
export function definedNames(doc: DocText): string[] {
  const out = new Set<string>();
  for (const m of doc.flat.slice(0, PARTIES_SPAN).matchAll(new RegExp(DEFINED_NAME.source, "g"))) {
    const term = (m[1] ?? m[2] ?? "").trim();
    if (term && !NOT_PARTY.test(term)) out.add(term);
  }
  return [...out];
}

function roleOfTerm(term: string, contractType: ContractType): OurRole | null {
  for (const [re, role] of TERM_ROLES) {
    if (!re.test(term)) continue;
    return typeof role === "function" ? role(contractType) : role;
  }
  return null;
}

export function detectRole(doc: DocText, contractType: ContractType, entity: string): RoleFinding | null {
  const head = doc.flat.slice(0, PARTIES_SPAN);
  const lower = head.toLowerCase();
  if (contractType === "nda" && /\bmutual\b|each party (?:may|shall|will) (?:disclose|receive)|either party (?:may )?disclos|both parties (?:may|wish to|intend to) (?:disclose|exchange)/i.test(head))
    return { role: "mutual", term: "", ...doc.sentenceAt(Math.max(0, lower.search(/mutual|each party|either party|both parties/))) };
  const signals: string[] = entity && entity in ENTITIES ? [...ENTITIES[entity as Entity].signals] : [];
  if (entity === "delta") signals.push("aic ncore", "aic n core");
  // every mention of our name in the opening, in order: the first one is often
  // an e-stamp certificate ("First Party …"), the parties clause comes later
  const mentions: number[] = [];
  for (const s of signals) for (let i = lower.indexOf(s); i >= 0; i = lower.indexOf(s, i + s.length)) mentions.push(i);
  if (entity === "nudge") for (const m of head.matchAll(/\bNLF\b/g)) mentions.push(m.index!);
  mentions.sort((a, b) => a - b);
  for (const at of mentions) {
    // the defined name follows the party's description, within a few lines
    const scope = head.slice(at, at + 600);
    const m = DEFINED_NAME.exec(scope);
    if (!m || m.index > 450) continue;
    const term = (m[1] ?? m[2] ?? "").trim();
    const own = roleOfTerm(term, contractType);
    // quote from our name to the defined name when that fits, so it reads cleanly
    const span = head.slice(at, at + m.index + m[0].length).replace(/\s+/g, " ").trim();
    const where = span.length <= 300 ? { quote: span, page: doc.pageAt(at) } : doc.sentenceAt(at + m.index);
    if (own) return { role: own, term, ...where };
    // our defined name is our own name ("AIC NCore"): read the other party's
    const rest = head.slice(at + m.index + m[0].length, at + m.index + m[0].length + 1500);
    const other = DEFINED_NAME.exec(rest);
    const theirs = other ? roleOfTerm((other[1] ?? other[2] ?? "").trim(), contractType) : null;
    const mine = theirs ? OPPOSITE[theirs] : undefined;
    if (mine) return { role: mine, term, ...where };
    return null;
  }
  return null;
}
