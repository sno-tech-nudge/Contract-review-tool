import type { Located, Match } from "../../text/locate";
import { ENTITIES, type Entity } from "../../contracts/entities";
import type { OurRole } from "../../contracts/role";
import type { LegalRule, RuleContext, RuleOutcome } from "./rules";

// Round 2 of the legal review approach (the "blueprint"):
//  step 5, risk from our side: who each key term favours, read from our role
//          in the deal (lib/contracts/role.ts);
//  step 6, the not-for-profit lens: donor flow-down, reporting, neutrality,
//          safeguarding, beneficiary data, records, conflicts of interest;
// and drafting errors the legal review found in our own templates.
// A rule that needs our side passes quietly when the role is unknown.

const pass = (detail: string, evidence?: Located | null): RuleOutcome => ({ status: "pass", detail, evidence });
const issue = (detail: string, evidence?: Located | null, severity?: RuleOutcome["severity"]): RuleOutcome => ({ status: "issue", detail, evidence, severity });
const warn = (detail: string, evidence?: Located | null, severity?: RuleOutcome["severity"]): RuleOutcome => ({ status: "warning", detail, evidence, severity });

// ───────────── Whose obligation is it? ─────────────

export type Side = "us" | "them" | "both";

// The names a contract gives each role. "Beneficiary" is left out: it usually
// means programme participants, not a party.
export const ROLE_NAMES: Record<OurRole, string> = {
  "service-recipient": "client|customer|service recipient|purchaser|buyer",
  "service-provider": "service provider|vendor|consultant|contractor|supplier|agency",
  lessee: "lessee|licensee|tenant",
  lessor: "lessor|licensor|landlord|owner",
  grantor: "grantor|donor|funder|sponsor|funding partner",
  grantee: "grantee|donee|awardee|implementing (?:agency|partner|organi[sz]ation)|ngo partner|incubatee",
  disclosing: "disclosing party|discloser",
  receiving: "receiving party|recipient",
  mutual: "",
  employer: "employer|host(?: organi[sz]ation)?",
  partner: "",
};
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
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const BOTH = /\b(?:each|either|neither|both|all) (?:of the )?part(?:y|ies)(?:'s|’s)?\b|\bthe parties\b|\beach of (?:them|us)\b|\bmutual(?:ly)?\b/gi;

// Patterns for our names and theirs, or null when the tool cannot tell.
export function sides(c: RuleContext): { us: RegExp; them: RegExp } | null {
  const role = c.role;
  const opposite = role ? OPPOSITE[role] : undefined;
  if (!role || !opposite) return null;
  const own = [ROLE_NAMES[role]];
  if (c.entity && c.entity in ENTITIES) own.push(...ENTITIES[c.entity as Entity].signals.map(escape));
  if (c.entity === "nudge") own.push("nlf");
  if (c.entity === "delta") own.push("aic");
  if (c.ourTerm && !new RegExp(`^(?:${ROLE_NAMES[opposite]})$`, "i").test(c.ourTerm)) own.push(escape(c.ourTerm));
  const theirs = [ROLE_NAMES[opposite], ...(c.theirTerms ?? []).map(escape)];
  return { us: new RegExp(`\\b(?:${own.join("|")})\\b`, "gi"), them: new RegExp(`\\b(?:${theirs.join("|")})\\b`, "gi") };
}

// The party named last in a stretch of text (the one nearest the verb).
// Null when what follows the name is a thing it owns ("NLF IP shall be
// treated as confidential"): then the sentence binds someone else.
const OWNED = /^(?:'s|’s)?\s*(?:ip|intellectual property|information|data|materials?|documents?|property|premises|funds?|logo|name|brand|personnel|staff|employees|representatives)\b/i;
function lastNamed(text: string, s: { us: RegExp; them: RegExp }): Side | null {
  let best: { at: number; end: number; side: Side } | null = null;
  for (const [re, side] of [[s.us, "us"], [s.them, "them"], [BOTH, "both"]] as const) {
    for (const m of text.matchAll(new RegExp(re.source, "gi"))) if (!best || m.index! >= best.at) best = { at: m.index!, end: m.index! + m[0].length, side };
  }
  if (!best) return null;
  return OWNED.test(text.slice(best.end)) ? null : best.side;
}

// The words between the start of the sentence (or clause) and an index.
function lead(c: RuleContext, index: number, max = 220): string {
  const flat = c.doc.flat;
  let s = index;
  while (s > 0 && index - s < max) {
    const ch = flat[s - 1];
    if (ch === ";" || (ch === "." && /\s/.test(flat[s] ?? " ") && !/\d/.test(flat[s - 2] ?? ""))) break;
    s--;
  }
  return flat.slice(s, index);
}

// Who carries an obligation matched by re: "by the X" inside the match (a
// passive), else the party named last before it in the sentence.
function obligor(c: RuleContext, m: Match, s: { us: RegExp; them: RegExp }): Side | null {
  const by = /\bby (?:the )?([A-Za-z][\w ]{1,40})/.exec(m.match[0]);
  if (by) {
    const side = lastNamed(by[1], s);
    if (side) return side;
  }
  return lastNamed(lead(c, m.match.index) + m.match[0].slice(0, Math.max(0, m.match[0].search(/\b(?:shall|will|may|agrees?|undertakes?)\b/))), s);
}

// Every match of re, grouped by whose obligation it is.
function bySide(c: RuleContext, re: RegExp, s: { us: RegExp; them: RegExp }, limit = 30, keep: (m: Match) => boolean = () => true) {
  const out: Record<Side, Match[]> = { us: [], them: [], both: [] };
  for (const m of c.doc.findAll(re, limit)) {
    if (!keep(m)) continue;
    const side = obligor(c, m, s);
    if (side) out[side].push(m);
  }
  return out;
}

// Roles in which we receive the money.
export const WE_ARE_PAID: OurRole[] = ["service-provider", "grantee", "lessor"];
// Roles in which we pay.
export const WE_PAY: OurRole[] = ["service-recipient", "grantor", "lessee"];

// ───────────── Patterns ─────────────

const INDEMNITY = /(?:shall|will|agrees? to|undertakes? to|hereby agrees? to)\s+(?:at (?:its|their) (?:own )?(?:cost|expense)[,\s]+)?(?:(?:fully|defend|and|,)\s+){0,3}(?:indemnify|keep [^.;]{1,40}?indemnified|hold [^.;]{1,30}?harmless)/i;
const CAP =
  /(?:(?:aggregate|total|maximum|entire|cumulative) )?liability[^.;]{0,140}?(?:shall not (?:in (?:the )?aggregate )?exceed|(?:shall be |is )?limited to|(?:shall be |is )?capped at|shall in no event exceed|not exceeding)/i;
const CARVE_OUT = /\bexcept\b|\bsave (?:for|in)\b|\bother than\b|shall not (?:apply|limit)|does not (?:apply|limit)|nothing in this[^.]{0,60}(?:limit|exclude)/i;
const CARVED = /fraud|wil(?:l)?ful (?:misconduct|default)|gross negligence|death|personal injury|bodily injury|breach of (?:confidentiality|data protection|clause[^.]{0,20}confidential)/i;
const DEATH_EXCLUSION =
  /(?:not (?:be )?(?:liable|responsible)|no (?:liability|responsibility)|exclud\w*[^.;]{0,40}liabilit\w*|waives?[^.;]{0,40}claims?|releases?[^.;]{0,40}from (?:any|all) (?:liability|claims?))[^.;]{0,180}?(?:\bdeath\b|personal injur|bodily injur|loss of (?:life|limbs?)|injur(?:y|ies) to (?:any )?persons?)/i;
const CONVENIENCE =
  /terminat\w*[^.;]{0,140}?(?:for convenience|without (?:(?:assigning|giving|stating|providing|any) )?(?:any )?(?:reasons?|cause)|at any time[^.;]{0,40}?(?:by|upon|on|with) (?:giving|providing|serving)?[^.;]{0,20}?(?:\d+|thirty|sixty|ninety|fifteen|seven)[^.;]{0,10}days?'? (?:prior )?(?:written )?notice|at any time(?![^.;]{0,60}\b(?:if|in the event|for (?:any )?(?:material )?breach|upon (?:the )?breach|in case))|(?:by|upon|on|with) (?:giving|providing|serving) [^.;]{0,30}?(?:days?|months?)(?:'s?|’s?)? (?:prior )?(?:written )?notice)/i;
// termination for a reason, not for convenience
const FOR_CAUSE = /breach|default|fails?\b|failure|\bif\b|in the event|insolven|bankrupt|winding up|misconduct|non-?complian/i;
const SET_OFF = /(?:right to|entitled to|may|shall be entitled to)\s+(?:set[- ]?off|deduct|withhold|adjust|recover)[^.;]{0,100}?(?:from|against)[^.;]{0,80}?(?:amounts?|sums?|payments?|fees|invoices?|monies|grant|deposit)/i;
const PAY_ON_ACCEPTANCE =
  /accept(?:ance|ed|able)|approv(?:al|ed) (?:of|by)|(?:to the )?satisf(?:actory|action)|(?:upon|on|after) (?:the )?(?:completion|delivery|submission|receipt) of|milestones?|deliverables? (?:are|is|have been|being) (?:accepted|approved|delivered)|utili[sz]ation certificate|tranches?|undisputed invoice|verification of/i;
const ADVANCE = /(?:advance|upfront|up-front|in advance|on signing)[^.;]{0,60}?(\d{2,3})\s?(?:%|per ?cent)|(\d{2,3})\s?(?:%|per ?cent)[^.;]{0,40}?(?:advance|upfront|up-front|in advance|on signing)/i;
const CONFIDENTIAL_DUTY = /(?:shall|will|agrees? to|undertakes? to)\s+(?:\w+\s+){0,3}?(?:keep|maintain|hold|treat|preserve)[^.;]{0,40}?(?:confidential|in (?:strict )?confidence|secret)/i;
const OUTCOME_PROMISE =
  /(?:guarantees?|warrants?|ensures?|undertakes? to (?:achieve|deliver|ensure)|commits? to (?:achieve|deliver))[^.;]{0,60}?(?:results?|outcomes?|impact|targets?|success|placements?|enrol?ments?|improvements?|increase in|reduction in)\b/i;

const CURE = /(?:cure|remedy|rectify|make good)[^.;]{0,80}?within\s+(?:a period of\s+)?(?:\d+|\w+)\s*(?:\(\d+\)\s*)?(?:business |working |calendar )?days|(?:\d+|\w+)\s*(?:\(\d+\)\s*)?days?[^.;]{0,60}?to (?:cure|remedy|rectify)/i;
const EXIT_PAYMENT =
  /(?:payment|pay|paid|compensat\w+|fees?)[^.;]{0,80}?(?:for|towards)[^.;]{0,40}?(?:services?|work|deliverables?|expenses?)[^.;]{0,40}?(?:rendered|performed|completed|done|delivered|incurred|provided)|pro[- ]?rata|unspent|unutili[sz]ed|refund/i;
const EXIT_RETURN = /(?:return|hand over|handover|deliver up|surrender)[^.;]{0,100}?(?:data|information|materials?|documents?|property|records|equipment|premises)|(?:delete|destroy|erase)[^.;]{0,60}?(?:data|information|materials?|copies|records)/i;
const EXIT_TRANSITION = /transition|hand ?over|handover|successor|replacement (?:service provider|vendor)|orderly (?:wind|transfer)/i;

export const POSITION_RULES: LegalRule[] = [
  // ───────────── Step 5: risk from our side ─────────────
  {
    id: "risk-indemnity-side",
    law: "RISK",
    title: "Who gives the indemnity",
    reference: "Indian Contract Act, 1872, ss.124-125 (contracts of indemnity). Legal review approach, step 5: an indemnity should run from the party that controls the risk, and we should not give one we cannot control",
    severity: "important",
    appliesWhen: "Contracts with an indemnity, when our side of the deal is known",
    checks: "Passes when the indemnity is mutual or runs from the counterparty to us. Flags an indemnity only we give, and one we give for any loss however caused.",
    applies: (c) => !!sides(c) && c.doc.has(INDEMNITY),
    recommendation: "Make the indemnity mutual, or limit ours to losses caused by our breach, negligence or wilful misconduct, and keep it within the liability cap.",
    evaluate: (c) => {
      const s = sides(c)!;
      const g = bySide(c, INDEMNITY, s);
      const ours = g.us[0];
      if (g.both.length) return pass("The indemnity is mutual: each party indemnifies the other.", g.both[0]);
      if (ours && !g.them.length) {
        const broad = /(?:any and all|all) (?:losses|claims|damages|liabilit)[^.;]{0,120}(?:howsoever|however|whatsoever) (?:arising|caused)|(?:arising out of|in connection with|relating to) this agreement/i.test(ours.quote) && !/breach|neglig|wil(?:l)?ful|misconduct|fraud/i.test(ours.quote);
        return issue(
          `Only we give an indemnity; the counterparty gives none.${broad ? " It covers any loss in connection with the agreement, not just losses we cause." : ""}`,
          ours,
          broad && !c.doc.has(CAP) ? "critical" : "important"
        );
      }
      if (g.them.length && !ours) return pass("The counterparty indemnifies us and we give no indemnity: this favours us.", g.them[0]);
      if (g.them.length && ours) return pass("Both parties give an indemnity.", ours);
      return warn("The contract has an indemnity, but the tool could not tell who gives it. Check that it runs from the party that controls the risk.", c.doc.find(INDEMNITY), "confirm");
    },
  },
  {
    id: "risk-liability-cap",
    law: "RISK",
    title: "Whose liability is capped",
    reference: "Indian Contract Act, 1872, s.73 (compensation for loss caused by breach). Legal review approach, step 5: watch for our liability uncapped while theirs is capped",
    severity: "important",
    appliesWhen: "Contracts with an indemnity or liability terms, when our side of the deal is known",
    checks: "Passes when liability is capped for both parties, or theirs is uncapped while ours is capped. Flags a cap that protects only the counterparty, and no cap at all where we are the party carrying the risk.",
    applies: (c) => !!sides(c) && (c.doc.has(/liabilit|indemnif/i)),
    recommendation: "Ask for a mutual cap (commonly the fees or grant amount paid or payable in the previous 12 months), with carve-outs for fraud, wilful misconduct and death or personal injury.",
    evaluate: (c) => {
      const s = sides(c)!;
      const g = bySide(c, CAP, s);
      if (g.both.length) return pass("Both parties' liability is capped.", g.both[0]);
      if (g.them.length && !g.us.length) return issue("The cap protects only the counterparty: their liability is capped while ours is not.", g.them[0]);
      if (g.us.length) return pass(g.them.length ? "Both parties' liability is capped." : "Our liability is capped and the counterparty's is not: this favours us.", g.us[0]);
      const capAny = c.doc.find(CAP);
      if (capAny) return warn("The contract caps liability, but the tool could not tell whose. Check the cap covers our liability too.", capAny, "confirm");
      if (c.role && (WE_ARE_PAID.includes(c.role) || c.role === "receiving") && c.doc.has(INDEMNITY))
        return warn("There is no cap on liability, and we are the party doing the work or receiving the funds, so our exposure is unlimited.", c.doc.find(INDEMNITY));
      return pass("No liability cap, which does not work against us here.");
    },
  },
  {
    id: "risk-cap-carve-outs",
    law: "RISK",
    title: "Carve-outs from the counterparty's cap",
    reference: "Legal review approach, step 5: a cap should not protect fraud, wilful misconduct, death or personal injury, or a breach of confidentiality or data protection by the party holding our information",
    severity: "drafting",
    appliesWhen: "Contracts that cap the counterparty's liability, when we pay or share information",
    checks: "Flags a cap protecting the counterparty that does not carve out fraud, wilful misconduct, death or personal injury, or confidentiality and data breaches.",
    applies: (c) => !!sides(c) && !!c.role && [...WE_PAY, "disclosing"].includes(c.role) && c.doc.has(CAP),
    recommendation: "Add: the cap does not apply to fraud, wilful misconduct or gross negligence, death or personal injury, or a breach of confidentiality or data protection.",
    evaluate: (c) => {
      const s = sides(c)!;
      const g = bySide(c, CAP, s);
      const theirs = [...g.them, ...g.both];
      if (!theirs.length) return pass("The cap does not protect the counterparty.");
      const at = theirs[0];
      const around = c.doc.flat.slice(Math.max(0, at.match.index - 300), at.match.index + 700);
      if (CARVE_OUT.test(around) && CARVED.test(around)) return pass("The cap carves out the serious cases.", at);
      return warn("The cap protecting the counterparty has no carve-out for fraud, wilful misconduct, death or personal injury, or confidentiality and data breaches.", at);
    },
  },
  {
    id: "risk-death-injury-exclusion",
    law: "RISK",
    title: "Exclusion of liability for death or injury",
    reference:
      "Indian Contract Act, 1872, s.23: a term opposed to public policy is void, and an exclusion of liability for death or personal injury caused by negligence is unlikely to be enforced. Legal review approach, step 6: safety of participants comes first",
    severity: "important",
    appliesWhen: "Contracts that exclude liability for death, personal injury or loss of life or limb",
    checks: "Flags wording that excludes liability for death or personal injury. Carve-outs that keep such liability are fine.",
    applies: (c) => c.doc.has(DEATH_EXCLUSION),
    recommendation: "Remove the exclusion, or limit it to injury not caused by the excluding party's negligence or breach; for programmes with participants, make safety duties and insurance explicit.",
    evaluate: (c) => {
      const hit = c.doc.findAll(DEATH_EXCLUSION, 10).find((m) => !CARVE_OUT.test(lead(c, m.match.index) + m.match[0]));
      if (!hit) return pass("Liability for death or personal injury is carved out, not excluded.", c.doc.find(DEATH_EXCLUSION));
      const s = sides(c);
      const who = s ? obligor(c, hit, s) : null;
      return issue(
        `The contract excludes liability for death or personal injury${who === "us" ? " on our side" : who === "them" ? " on the counterparty's side" : ""}. Such an exclusion may not be enforceable and puts participants' safety second.`,
        hit
      );
    },
  },
  {
    id: "risk-termination-exit",
    law: "RISK",
    title: "Exit rights",
    reference: "Legal review approach, step 5: termination and exit rights, notice and cure periods should be balanced, or in our favour",
    severity: "important",
    appliesWhen: "Contracts with a termination clause, when our side of the deal is known",
    checks: "Passes when both parties (or we alone) can terminate for convenience. Flags a right to terminate for convenience that only the counterparty has, and termination for breach without a cure period.",
    applies: (c) => !!sides(c) && c.doc.has(/terminat/i),
    recommendation: "Ask for the same right to terminate on notice, and a cure period (commonly 15 to 30 days) before termination for a remediable breach.",
    evaluate: (c) => {
      const s = sides(c)!;
      const g = bySide(c, CONVENIENCE, s, 12, (m) => !FOR_CAUSE.test(m.match[0]));
      // a cure period matters when the counterparty can end the deal for our breach
      const exposed = !!c.role && ["service-provider", "grantee", "lessee"].includes(c.role);
      const noCure = exposed && !c.doc.find(CURE);
      const cureNote = noCure ? " There is no cure period before termination for breach." : "";
      const mutual = g.both[0] ?? (g.us.length && g.them.length ? g.us[0] : undefined);
      if (mutual) return noCure ? warn(`Both parties can terminate on notice.${cureNote}`, mutual, "drafting") : pass("Both parties can terminate on notice.", mutual);
      if (g.them.length) return issue(`Only the counterparty can terminate on notice without cause; we cannot.${cureNote}`, g.them[0]);
      if (g.us.length) return noCure ? warn(`We can terminate on notice without cause.${cureNote}`, g.us[0], "drafting") : pass("We can terminate on notice without cause: this favours us.", g.us[0]);
      return warn(`Neither party can terminate for convenience, so we can only leave for breach.${cureNote}`, c.doc.find(/terminat/i), "confirm");
    },
  },
  {
    id: "risk-exit-consequences",
    law: "RISK",
    title: "What happens on exit",
    reference: "Legal review approach, step 5: on exit, check payment for work done, return of data and materials, and transition",
    severity: "drafting",
    appliesWhen: "Contracts with a termination clause, when our side of the deal is known",
    checks: "Looks for payment (or refund) on termination, return or deletion of data and materials, and, where we buy services, transition to a new provider.",
    applies: (c) => !!c.role && c.doc.has(/terminat/i) && c.contractType !== "nda",
    recommendation: "Add what happens on termination: payment for work done up to the date (or refund of unspent funds), return or deletion of our data and materials, and handover.",
    evaluate: (c) => {
      const missing: string[] = [];
      if (!c.doc.has(EXIT_PAYMENT)) missing.push(c.role === "grantor" || c.role === "grantee" ? "refund or settlement of funds" : "payment for work done to the date of termination");
      if (!c.doc.has(EXIT_RETURN)) missing.push(c.role === "lessee" || c.role === "lessor" ? "handing back the premises" : "return or deletion of data and materials");
      if (c.role === "service-recipient" && c.contractType === "service" && !c.doc.has(EXIT_TRANSITION)) missing.push("handover to us or a new provider");
      if (!missing.length) return pass("Exit terms cover payment, return of materials and handover.");
      const paid = !!c.role && WE_ARE_PAID.includes(c.role) && missing[0].startsWith("payment");
      return warn(`On termination the contract does not say: ${missing.join("; ")}.`, null, paid ? "important" : "drafting");
    },
  },
  {
    id: "risk-set-off",
    law: "RISK",
    title: "Set-off against what we are owed",
    reference: "Legal review approach, step 5: indemnity triggers, insurance and set-off",
    severity: "important",
    appliesWhen: "Contracts with a right of set-off or deduction, when we are the party being paid",
    checks: "Flags a right for the counterparty to set off or withhold amounts from what it owes us.",
    applies: (c) => !!sides(c) && !!c.role && WE_ARE_PAID.includes(c.role) && c.doc.has(SET_OFF),
    recommendation: "Limit set-off to amounts that are agreed or finally determined as due, with notice and reasons.",
    evaluate: (c) => {
      const g = bySide(c, SET_OFF, sides(c)!);
      const theirs = g.them[0] ?? g.both[0];
      if (!theirs) return pass("Only we may set off amounts.", g.us[0]);
      if (/agreed|undisputed|finally determined|admitted|due and payable/i.test(theirs.quote)) return pass("The counterparty may set off only amounts that are agreed or due.", theirs);
      return issue("The counterparty may set off or withhold amounts from what it owes us, not limited to amounts that are agreed or due.", theirs);
    },
  },
  {
    id: "risk-pay-for-acceptance",
    law: "RISK",
    title: "Payment for accepted work",
    reference: "Legal review approach, step 5: we pay only for accepted deliverables, on stated timelines",
    severity: "important",
    appliesWhen: "Service and consultancy contracts and grants we pay for",
    checks: "Passes when payment follows acceptance, milestones, reports or a utilisation certificate. Flags payment not tied to any of these, and advances of half or more.",
    applies: (c) => !!c.role && ["service-recipient", "grantor"].includes(c.role) && c.doc.has(/\bpay(?:ment|able)?\b|disburse|instal?ments?|tranches?|fees/i),
    recommendation: "Tie each payment to accepted deliverables or milestones (for grants, to reports and utilisation), and keep advances small.",
    evaluate: (c) => {
      const advance = c.doc.find(ADVANCE);
      const pct = advance ? Number(advance.match[1] ?? advance.match[2]) : 0;
      if (advance && pct >= 50 && pct <= 100) return warn(`${pct}% is paid in advance, before any work is accepted.`, advance);
      const tied = c.doc.find(PAY_ON_ACCEPTANCE);
      if (tied) return pass("Payment is tied to accepted work, milestones or reports.", tied);
      return warn("Payment is not tied to acceptance of deliverables, milestones or reports.", c.doc.find(/\bpay(?:ment|able)\b|disburse|instal?ments?|tranches?/i));
    },
  },
  {
    id: "risk-msme-payment",
    law: "RISK",
    title: "Payment period for a micro or small enterprise",
    reference:
      "Micro, Small and Medium Enterprises Development Act, 2006, ss.15-16: a buyer must pay a micro or small enterprise supplier within the agreed period, not exceeding 45 days from acceptance, or pay compound interest at three times the bank rate notified by the RBI",
    severity: "important",
    appliesWhen: "Contracts where we buy services or goods and the payment period exceeds 45 days, or the supplier is an MSME",
    checks: "Flags a payment period over 45 days where the supplier is a registered micro or small enterprise, and asks to confirm the supplier's status where the period exceeds 45 days.",
    applies: (c) => c.role === "service-recipient" && (c.doc.has(/\bmsme\b|udyam|micro(?:,| or) small|micro enterprise|small enterprise/i) || paymentDays(c) > 45),
    recommendation: "Pay within the agreed period, not more than 45 days from acceptance, and record the vendor's Udyam registration number.",
    evaluate: (c) => {
      const days = paymentDays(c);
      const msme = c.doc.find(/\bmsme\b|udyam|micro(?:,| or) small|micro enterprise|small enterprise/i);
      if (msme && days > 45) return issue(`The supplier is an MSME and the payment period is ${days} days, beyond the 45-day limit.`, msme);
      if (msme) return pass("The supplier is an MSME and the payment period is within 45 days.", msme);
      return warn(`The payment period is ${days} days. If the supplier is a registered micro or small enterprise, payment must be within 45 days.`, c.doc.find(/within\s+(?:a period of\s+)?(?:\d+|\w+)\s*(?:\(\d+\)\s*)?days?[^.;]{0,60}(?:invoice|receipt|acceptance)/i), "confirm");
    },
  },
  {
    id: "risk-deposit-refund",
    law: "RISK",
    title: "Refund of the security deposit",
    reference: "Legal review approach, step 5: deposit refunds, with a timeline and interest for delay",
    severity: "important",
    appliesWhen: "Leases and licences where we pay a security deposit",
    checks: "Passes when the deposit is refundable within a stated time. Flags a deposit with no refund timeline.",
    applies: (c) => c.role === "lessee" && c.doc.has(/security deposit|refundable deposit|interest[- ]free deposit/i),
    recommendation: "State that the deposit is refunded within a fixed period (e.g. 30 days) of handing back the premises, with interest for late refund, and that the lessee may stop paying rent for the last months against it if it is not refunded.",
    evaluate: (c) => {
      const timeline = c.doc.find(/(?:deposit)[^.;]{0,160}?(?:refund|return|repa)\w*[^.;]{0,120}?within\s+(?:a period of\s+)?(?:\d+|\w+)\s*(?:\(\d+\)\s*)?(?:days?|weeks?|months?)|(?:refund|return|repa)\w*[^.;]{0,80}?deposit[^.;]{0,120}?within\s+(?:\d+|\w+)/i);
      if (timeline) return pass("The deposit is refunded within a stated time.", timeline);
      return warn("The security deposit has no refund timeline.", c.doc.find(/security deposit|refundable deposit|interest[- ]free deposit/i));
    },
  },
  {
    id: "risk-one-way-confidentiality",
    law: "RISK",
    title: "Confidentiality binding only us",
    reference: "Legal review approach, step 5: who confidentiality favours",
    severity: "important",
    appliesWhen: "Contracts other than NDAs where we only receive information, when our side is known",
    checks: "Flags confidentiality duties that bind only us when we also share information (programme, beneficiary or donor information).",
    applies: (c) => !!sides(c) && c.role !== "receiving" && c.doc.has(CONFIDENTIAL_DUTY),
    recommendation: "Make the confidentiality obligations mutual.",
    evaluate: (c) => {
      const g = bySide(c, CONFIDENTIAL_DUTY, sides(c)!);
      if (g.both.length || (g.us.length && g.them.length)) return pass("Confidentiality is mutual.", g.both[0] ?? g.us[0]);
      if (g.us.length) return issue("Only we are bound to keep information confidential; the counterparty is not.", g.us[0]);
      if (g.them.length) return pass("The counterparty is bound to keep our information confidential.", g.them[0]);
      return pass("Confidentiality duties were not tied to one party.");
    },
  },
  {
    id: "risk-outcome-promise",
    law: "RISK",
    title: "Promises of outcomes we do not control",
    reference: "Legal review approach, step 5: representations we give should be ones we can verify and deliver",
    severity: "important",
    appliesWhen: "Contracts where we do the work or receive the funds",
    checks: "Flags wording in which we guarantee or warrant results, outcomes, impact or targets.",
    applies: (c) => !!sides(c) && !!c.role && ["service-provider", "grantee", "partner"].includes(c.role) && c.doc.has(OUTCOME_PROMISE),
    recommendation: "Commit to activities and best efforts, and treat outcomes and targets as indicative, reported on rather than guaranteed.",
    evaluate: (c) => {
      const g = bySide(c, OUTCOME_PROMISE, sides(c)!);
      const ours = g.us[0];
      if (!ours || /best efforts|reasonable efforts|endeavou?r|indicative|estimated|expected/i.test(ours.quote)) return pass("We do not guarantee outcomes.", ours);
      return warn("We guarantee results or outcomes that depend on others (participants, partners, government).", ours);
    },
  },

  // ───────────── Step 6: the not-for-profit lens ─────────────
  {
    id: "nfp-donor-flow-down",
    law: "NONPROFIT",
    title: "Donor conditions and funding contingency",
    reference: "Legal review approach, step 6: donor flow-down (reporting, audit, use of funds, branding, data, refunds), and payment conditional on our own funding",
    severity: "important",
    appliesWhen: "Contracts in which we pass on or spend donor money",
    checks: "When the contract says it is funded by a donor, looks for the donor's conditions flowing down to the counterparty and for our payments being conditional on receiving the donor's funds.",
    applies: (c) => !!c.role && ["grantor", "service-recipient"].includes(c.role) && c.doc.has(DONOR_FUNDED),
    recommendation: "Add that the donor's conditions in an annexure bind the counterparty as if set out in full (including audit and reporting rights for the donor), and that our payments depend on receiving the donor's funds.",
    evaluate: (c) => {
      const flow = c.doc.find(/(?:and\/or|and|or) (?:its|our|their) (?:donors?|funders?)|donor (?:conditions|requirements|terms|policies)|conditions of the (?:donor|funder|grant agreement|principal agreement)|as if (?:they were|set out)|flow[- ]?down|back[- ]to[- ]back|comply with (?:the )?(?:terms|requirements|conditions|policies|guidelines) of (?:the )?(?:donor|funder)/i);
      const contingent = c.doc.find(/subject to (?:the )?(?:receipt|availability) of (?:the )?(?:funds|funding|grant)|conditional (?:up)?on (?:the )?receipt|(?:donor|funder)[^.;]{0,80}(?:withdraw|suspend|reduce|terminat|discontinu)|funding (?:is|being|has been) (?:withdrawn|suspended|reduced|discontinued)/i);
      const missing = [!flow && "the donor's conditions flowing down to the counterparty", !contingent && "payments conditional on receiving the donor's funds"].filter(Boolean);
      if (!missing.length) return pass("Donor conditions flow down and our payments depend on our funding.", flow);
      // an intermediary without a funding contingency may owe payments after its donor withdraws
      return warn(`The contract is donor-funded but does not provide for ${missing.join(" or ")}.`, c.doc.find(DONOR_FUNDED), contingent ? "drafting" : "important");
    },
  },
  {
    id: "nfp-reporting-not-blocked",
    law: "NONPROFIT",
    title: "Impact reporting and publicity not blocked",
    reference: "Legal review approach, step 6: impact reporting and publicity must not be blocked; we report our grants and partnerships in statutory filings and to donors",
    severity: "important",
    appliesWhen: "Contracts that restrict us from using the counterparty's name or disclosing the agreement",
    checks: "Flags a restriction on naming the counterparty or disclosing the agreement that binds us and has no exception for disclosures required by law or for statutory and donor reporting.",
    applies: (c) => c.doc.has(PUBLICITY_BAN),
    recommendation: "Add an exception for disclosures required by law and for statutory and donor reporting (annual report, website, FCRA and CSR filings, reports to funders).",
    evaluate: (c) => {
      const s = sides(c);
      for (const m of c.doc.findAll(PUBLICITY_BAN, 10)) {
        const who = s ? obligor(c, m, s) : "both";
        if (who === "them") continue;
        // the exception sits in the same sentence or one that starts "provided", "except", …
        const after = c.doc.flat.slice(m.match.index + m.match[0].length, m.match.index + m.match[0].length + 400);
        const next = /^[^.]*\.\s+((?:provided|however|except|save|this (?:clause|restriction|obligation) shall not|nothing in)[^.]{0,300})/i.exec(after)?.[1] ?? "";
        const sentence = m.quote + " " + (after.split(/\.\s/)[0] ?? "");
        if (/required (?:by|under) (?:applicable )?law|statutory|regulators?|regulatory|annual report|donors?|funders?|reporting (?:obligations|requirements)|fc-4|csr-2/i.test(sentence + " " + next)) return pass("The restriction allows disclosures required by law and for reporting.", m);
        return warn("We may not name the counterparty or disclose the agreement without consent, with no exception for statutory or donor reporting.", m);
      }
      return pass("No restriction on our reporting or publicity.");
    },
  },
  {
    id: "nfp-neutrality-wording",
    law: "NONPROFIT",
    title: "Political and religious neutrality wording",
    reference:
      "Legal review approach, step 6: neutrality should restrict use of the funds, not ban affiliation. Foreign Contribution (Regulation) Act, 2010, s.3 (political parties and others may not accept foreign contribution); Companies (CSR Policy) Rules, 2014, rule 2(1)(d) (contributions to political parties are not CSR)",
    severity: "drafting",
    appliesWhen: "Contracts with political or religious neutrality wording",
    checks: "Flags wording that bans political or religious affiliation or association rather than restricting the use of funds and services for political or religious activity.",
    applies: (c) => !!affiliationBan(c),
    recommendation: "Reword as: no part of the funds or services shall be used for political activity, election campaigns, contributions to a political party or candidate, or religious conversion or propagation.",
    evaluate: (c) => warn("The neutrality wording bans affiliation or association, which may be impossible to give for every staff member or trustee. It should restrict how the funds and services are used.", affiliationBan(c)),
  },
  {
    id: "nfp-safeguarding-reporting",
    law: "SAFEGUARDING",
    title: "Reporting of child safeguarding incidents",
    reference: "Protection of Children from Sexual Offences Act, 2012, ss.19-21: anyone who knows of an offence must report it to the Special Juvenile Police Unit or local police, and failure to report is an offence",
    severity: "important",
    appliesWhen: "Programmes with children that have safeguarding terms",
    checks: "Passes when the safeguarding terms require reporting to the police or Special Juvenile Police Unit (and to us). Flags safeguarding terms without a reporting duty.",
    applies: (c) => !!c.children && c.doc.has(/safeguard|child protection|pocso|protection of children/i),
    recommendation: "Add: report any safeguarding concern to the police or Special Juvenile Police Unit as the POCSO Act requires, and to us within 24 hours; carry out background checks on personnel working with children.",
    evaluate: (c) => {
      const report = c.doc.find(/special juvenile police|\bsjpu\b|(?:report|inform|notify)[^.;]{0,100}(?:police|authorities|pocso)|pocso[^.;]{0,80}report|mandatory reporting|child ?line|\b1098\b/i);
      if (report) return pass("Safeguarding concerns must be reported to the authorities.", report);
      return warn("The safeguarding terms do not require reporting concerns to the police or Special Juvenile Police Unit.", c.doc.find(/safeguard|child protection|pocso|protection of children/i));
    },
  },
  {
    id: "nfp-beneficiary-data-return",
    law: "DPDP",
    title: "Return or deletion of beneficiary data",
    reference: "Digital Personal Data Protection Act, 2023, s.8(7): personal data must be erased, and processors made to erase it, once the purpose is served, unless the law requires it to be kept",
    severity: "important",
    appliesWhen: "Contracts involving beneficiaries' or participants' personal data",
    checks: "Passes when the contract provides for return or deletion of personal data at the end. Flags beneficiary data with no return or deletion terms.",
    applies: (c) => !!c.personalData && c.doc.has(/beneficiar|participants?|students?|learners?|households?|farmers?|youth|fellows?|applicants?/i),
    recommendation: "Add: at the end of the agreement (or on request) the counterparty returns all personal data to us and deletes its copies, and confirms the deletion in writing.",
    evaluate: (c) => {
      const back = c.doc.find(/(?:return|delete|destroy|erase)[^.;]{0,100}?(?:personal data|data|information|records)|(?:personal data|data)[^.;]{0,80}?(?:returned|deleted|destroyed|erased)/i);
      if (back) return pass("Personal data is returned or deleted at the end.", back);
      return warn("Beneficiaries' personal data is involved, but nothing says it is returned or deleted at the end.", c.personalData);
    },
  },
  {
    id: "nfp-record-retention",
    law: "NONPROFIT",
    title: "Record-keeping period for grants we give",
    reference: "Companies Act, 2013, s.128(5): books of account and supporting papers are kept for at least eight financial years; donors and regulators may audit within that time",
    severity: "drafting",
    appliesWhen: "Grants we give, when they set a period for keeping records or allowing audit",
    checks: "Flags a record-keeping or audit period shorter than our own eight-year period.",
    applies: (c) => c.role === "grantor" && c.doc.has(RETENTION),
    recommendation: "Ask the grantee to keep grant records, and allow audit by us, our auditors, donors and regulators, for eight years.",
    evaluate: (c) => {
      const m = c.doc.find(RETENTION)!;
      const years = toNumber(m.match[1]);
      if (years >= 8) return pass(`Records are kept for ${years} years.`, m);
      return warn(`The grantee keeps records (or allows audit) for ${years} year${years === 1 ? "" : "s"}, shorter than the eight years we must keep our own.`, m);
    },
  },
  {
    id: "nfp-conflict-of-interest",
    law: "ETHICS",
    title: "Conflict of interest",
    reference: "Legal review approach, step 6: sanctions, anti-bribery and conflict-of-interest checks in proportion to the deal; Companies Act, 2013, s.188 for dealings with related parties",
    severity: "drafting",
    appliesWhen: "Grants, partnerships, service and consultancy contracts above ₹5 lakh (or of unknown value)",
    checks: "Looks for a declaration of conflicts of interest.",
    applies: (c) => ["grant", "csr", "partnership", "service", "consultancy"].includes(c.contractType) && (c.value === undefined || c.value >= 500000),
    recommendation: "Add a declaration that no director, officer or employee of either party (or their relative) has an interest in the agreement except as disclosed, and a duty to disclose conflicts that arise.",
    evaluate: (c) => {
      const coi = c.doc.find(/conflicts? of interest|conflicting interest|related part(?:y|ies)|personal interest|financial interest in/i);
      if (coi) return pass("Conflicts of interest are covered.", coi);
      return warn("There is no conflict-of-interest declaration.");
    },
  },

  // ───────────── Drafting errors the legal review found ─────────────
  {
    id: "drafting-act-names",
    law: "DRAFTING",
    title: "Wrong name of an Act or authority",
    reference: "Names as enacted: the Foreign Contribution (Regulation) Act, 2010; the Income-tax Act, 1961 and 2025; the Office of Foreign Assets Control (US Treasury)",
    severity: "drafting",
    appliesWhen: "Contracts that misname an Act or authority",
    checks: "Flags names the legal review found wrong in our templates: \"Income Tax Act, 2013\", \"Foreign Contribution Regulation Act\" without \"(Regulation)\", and \"Officer of Foreign Assets Control\".",
    applies: (c) => WRONG_NAMES.some(([re]) => c.doc.has(re)),
    recommendation: "Correct the name, with its year.",
    evaluate: (c) => {
      const found = WRONG_NAMES.filter(([re]) => c.doc.has(re));
      return warn(found.map(([, fix]) => fix).join(" "), c.doc.find(found[0][0]));
    },
  },
  {
    id: "drafting-severability",
    law: "DRAFTING",
    title: "Severability wording",
    reference: "Legal review of our templates: the recurring severability clause says \"rendered only to\" where it means \"limited to\"",
    severity: "drafting",
    appliesWhen: "Contracts with the recurring severability wording error",
    checks: "Flags \"shall be rendered only to such clause\" in the severability clause.",
    applies: (c) => c.doc.has(/rendered only to/i),
    recommendation: "Reword as: \"the invalidity shall be limited to such clause, and the rest of this Agreement shall remain in full force\".",
    evaluate: (c) => warn("The severability clause says \"rendered only to\", which does not make sense; it should say the invalidity is limited to that clause.", c.doc.find(/rendered only to/i)),
  },
];

// wording that shows the money comes from a third-party donor (not that we are the donor)
const DONOR_FUNDED =
  /principal (?:grant|donor|agreement|funder)|sub-?grant(?:ee|ing|s)?\b|(?:its|our|nlf'?s|aic'?s|the grantor'?s|the client'?s|the company'?s) (?:donors?|funders?|funding partners?)|(?:project|programme|program|services?) (?:is |are )?(?:funded|financed|sponsored) by|(?:grant|funds?|funding) (?:received|obtained|sanctioned) (?:by [^.;]{0,30})?from (?:the )?(?:donor|funder)/i;
// we may not use their name or logo, or make the agreement public, without consent
const PUBLICITY_BAN =
  /(?:shall not|will not|may not|cannot|must not)[^.;]{0,40}?(?:(?:use|display|reproduce)[^.;]{0,60}?(?:name|logo|trade ?marks?|brand)|(?:disclose|publish|publici[sz]e|announce|make public|issue any (?:press release|public statement))[^.;]{0,100}?(?:this agreement|the terms|existence of|relationship|grant|association|collaboration|partnership))[^.;]{0,160}?(?:without|unless|except with)[^.;]{0,30}?(?:prior )?(?:written )?(?:consent|approval|permission)/i;
const AFFILIATION_BAN =
  /(?:political|religious)[^.;]{0,30}?(?:affiliations?|associations?)|(?:not|no|nor)\b[^.;]{0,60}?(?:affiliated|associated|aligned|connected) (?:with|to) (?:any )?(?:political|religious)/i;
// not the same words in an anti-discrimination list ("political affiliation, caste, …")
const affiliationBan = (c: RuleContext) => c.doc.findAll(AFFILIATION_BAN, 10).find((m) => !/discriminat|harass|regardless|irrespective|grounds? of/i.test(m.quote)) ?? null;
const RETENTION = /(?:retain|maintain|preserve|keep)[^.;]{0,80}?(?:records|books|accounts|documents)[^.;]{0,100}?(?:for|of)\s+(?:a (?:minimum )?period of\s+)?(?:at least\s+)?(\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten)\s*(?:\(\d+\)\s*)?years?/i;
const WORDS: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 };
const toNumber = (s: string) => (/^\d+$/.test(s) ? Number(s) : WORDS[s.toLowerCase()] ?? 0);

const WRONG_NAMES: [RegExp, string][] = [
  [/income[- ]tax act,?\s*(?:of\s*)?2013/i, "There is no Income-tax Act of 2013: refer to the Income-tax Act, 2025."],
  [/foreign contribution regulation act/i, "The Act is the Foreign Contribution (Regulation) Act, 2010."],
  [/officer of foreign assets control/i, "The US sanctions authority is the Office of Foreign Assets Control."],
];

// The payment period in days ("within 60 days of receipt of invoice"), 0 when none.
function paymentDays(c: RuleContext): number {
  const m = c.doc.find(/within\s+(?:a period of\s+)?(\d{1,3}|thirty|forty[- ]five|sixty|ninety|fifteen|seven)\s*(?:\(\d+\)\s*)?(?:calendar |working |business )?days?[^.;]{0,80}?(?:invoice|receipt|acceptance|submission of (?:the )?(?:invoice|bill))/i);
  if (!m) return 0;
  const n = m.match[1].toLowerCase();
  return /^\d+$/.test(n) ? Number(n) : ({ thirty: 30, "forty-five": 45, "forty five": 45, sixty: 60, ninety: 90, fifteen: 15, seven: 7 } as Record<string, number>)[n] ?? 0;
}
