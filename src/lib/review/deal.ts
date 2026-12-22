import type { ContractFacts } from "../checks/facts";
import { buildContext } from "../checks/legal/rules";
import { entityLabel } from "../contracts/entities";
import { detectRole, ROLE_LABEL, type OurRole } from "../contracts/role";
import type { ContractType } from "../contracts/types";
import type { DocText, Located } from "../text/locate";
import { isMuted, type Finding, type ReviewResult } from "./types";

// Step 1 of the legal review approach: understand the deal before reviewing
// clauses (our role, whose paper it is, the source of funds, value and term),
// and step 8's escalation list. Pure: works from the text and the findings.

export type DealSummary = {
  entity: string; // as on the review
  role: { key: OurRole; label: string; term: string; quote?: string; page?: number; source: "contract" | "ai" } | null;
  paper: { kind: "ours" | "edited" | "theirs"; label: string; templateId?: string; templateTitle?: string; similarity?: number };
  funds: { key: "fcra" | "csr" | "restricted" | "donation" | "donor"; label: string; quote?: string; page?: number }[];
  escalate: { key: string; reason: string; quote?: string; page?: number }[];
};

// Template similarity (whole document, filled-in details left out) above
// which the contract is on our paper, or our paper with real changes.
export const PAPER_OURS = 0.6;
export const PAPER_EDITED = 0.35;

// The escalation list (section 8): any of these goes to the CS, senior
// management or external counsel.
export const ESCALATION_TRIGGERS: { key: string; when: string }[] = [
  { key: "liability", when: "Unlimited or high liability for us" },
  { key: "restraint", when: "Exclusivity or a non-compete that binds us" },
  { key: "our-ip", when: "We assign our own intellectual property" },
  { key: "foreign", when: "Foreign governing law, a foreign forum or a foreign counterparty" },
  { key: "fcra-transfer", when: "FCRA funds passing to a third party" },
  { key: "guarantee", when: "Guarantees, security or advances (check against the delegated limit)" },
  { key: "property", when: "A property transaction" },
  { key: "related-party", when: "A contract with a related party (another group entity)" },
  { key: "litigation", when: "Litigation or regulatory exposure" },
];

const open = (findings: Finding[], ruleKey: string | RegExp) =>
  findings.find((f) => !isMuted(f) && f.status !== "pass" && (typeof ruleKey === "string" ? f.ruleKey === ruleKey : ruleKey.test(f.ruleKey ?? "")));

export function understandDeal(input: {
  doc: DocText;
  contractType: ContractType;
  entity: string;
  facts: ContractFacts;
  comparedWith: ReviewResult["comparedWith"];
  findings: Finding[];
}): DealSummary {
  const { doc, contractType, entity, facts, findings } = input;
  const ctx = buildContext(doc, contractType, entity, { months: facts.months, value: facts.value });

  const found = detectRole(doc, contractType, entity);
  const role = found ? { key: found.role, label: ROLE_LABEL[found.role], term: found.term, quote: found.quote, page: found.page, source: "contract" as const } : null;

  const template = input.comparedWith.filter((c) => c.isTemplate).sort((a, b) => b.similarity - a.similarity)[0];
  const paper: DealSummary["paper"] =
    template && template.similarity >= PAPER_OURS
      ? { kind: "ours", label: `Our template "${template.title}" (${Math.round(template.similarity * 100)}% similar). Review for consistency and gaps.`, templateId: template.id, templateTitle: template.title, similarity: template.similarity }
      : template && template.similarity >= PAPER_EDITED
        ? { kind: "edited", label: `Based on our template "${template.title}", with substantial changes (${Math.round(template.similarity * 100)}% similar). Review every change.`, templateId: template.id, templateTitle: template.title, similarity: template.similarity }
        : { kind: "theirs", label: "Not one of our templates: likely the counterparty's draft. Review for risk and push back." };

  const funds: DealSummary["funds"] = [];
  const put = (key: DealSummary["funds"][number]["key"], label: string, at?: Located | null) => funds.push({ key, label, ...(at?.quote ? { quote: at.quote, page: at.page } : {}) });
  if (ctx.foreign) put("fcra", "Foreign contribution (FCRA): it cannot be passed on to another person or entity, and administrative costs are capped", ctx.foreign);
  if (ctx.csr) put("csr", "CSR funds: CSR-1 registration, utilisation certificates, unspent amounts and reporting apply", ctx.csr.quote ? ctx.csr : null);
  const restricted = doc.find(/restricted (?:grant|funds?)|earmarked|(?:shall|will|may) be (?:used|utili[sz]ed) (?:only|solely|exclusively) for|solely for the purpose of the (?:project|programme|grant)/i);
  if (restricted && ["grant", "csr", "donation", "partnership", "mou"].includes(contractType)) put("restricted", "Restricted funds: they may be used only for the stated purpose", restricted);
  if (ctx.donation && !ctx.foreign && !ctx.csr) put("donation", "Domestic donation", doc.find(/\bdonation\b/i));
  if (facts.donor) put("donor", `Donor in the contract register: ${facts.donor}. Pass the donor's terms on to whoever spends the money.`);

  // ── escalation ──
  const escalate: DealSummary["escalate"] = [];
  const add = (key: string, reason: string, at?: { quote?: string; page?: number } | null) => {
    if (!escalate.some((e) => e.key === key)) escalate.push({ key, reason, ...(at?.quote ? { quote: at.quote, page: at.page } : {}) });
  };
  const unlimited = open(findings, /^bp:one-sided:unlimited-liability$/);
  if (unlimited) add("liability", "Liability may be unlimited.", unlimited);
  const restraint = open(findings, "legal:contract-restraint");
  if (restraint) add("restraint", "Exclusivity or a non-compete: check whether it binds us.", restraint);
  const ipAssign = doc.find(/hereby (?:irrevocably )?assigns?|shall (?:vest|belong) (?:exclusively |solely )?(?:in|to) the (?:client|company|grantor|donor|funder|customer)|assign(?:s|ment of)?[^.]{0,60}(?:intellectual property|copyright)/i);
  if (ipAssign && role && ["service-provider", "grantee", "partner"].includes(role.key)) add("our-ip", "We may be assigning our own intellectual property.", ipAssign);
  const foreignLaw = findings.find((f) => !isMuted(f) && (f.ruleKey === "legal:law-governing" || f.ruleKey === "legal:law-dispute-forum") && f.status === "issue" && f.quote);
  const foreignParty = entity === "usa" ? null : doc.find(/incorporated (?:in|under the laws of) (?:the )?(?:state of )?(?!india\b)(?:[A-Z][a-z]+)(?: [A-Z][a-z]+)?|\b(?:Inc\.|LLC|GmbH|Pte\.? Ltd|B\.V\.|S\.A\.|PLC)\b/);
  if (foreignLaw) add("foreign", "Foreign governing law or a forum outside India.", foreignLaw);
  else if (foreignParty && (foreignParty.match.index ?? 0) < 6000) add("foreign", "The counterparty appears to be a foreign entity.", foreignParty);
  else if (entity === "usa") add("foreign", "The contracting entity is The Nudge Foundation USA, so US law and tax rules come into play.");
  const fcra = open(findings, "legal:fcra-no-transfer");
  if (fcra) add("fcra-transfer", "FCRA funds may pass to a third party.", fcra);
  const guarantee = doc.find(/bank guarantee|corporate guarantee|performance (?:bank )?guarantee|(?:shall|will|hereby) guarantees?|advance payment|mobili[sz]ation advance|\bpledge\b|hypothecat|letter of comfort/i);
  if (guarantee) add("guarantee", "A guarantee, security or advance: check it against the delegated limit.", guarantee);
  if (contractType === "lease" || doc.has(/\blease deed\b|\bsale deed\b|\bconveyance\b/i)) add("property", "A property transaction.", doc.find(/\blease\b|\blicen[cs]e\b|\bpremises\b|\bsale deed\b/i));
  const related = open(findings, "legal:related-party") ?? open(findings, "legal:nudge-related-party");
  if (related) add("related-party", "A possible related-party contract.", related);
  const litigation = doc.find(/pending (?:litigation|proceedings|disputes?)|show[- ]cause notice|regulatory (?:action|proceedings|investigation|inquiry)|under investigation|criminal proceedings|enforcement directorate|(?:income[- ]tax )?(?:search|survey) (?:and seizure|operation)/i);
  // a representation that there is none ("there are no actions … pending") is not exposure
  const denied = litigation && /there (?:are|is) no\b|\bno (?:actions?|suits?|claims?|proceedings|litigation)\b|not (?:subject|a party|aware)|\bnone\b|\bnor\b/i.test(litigation.quote);
  if (litigation && !denied) add("litigation", "Litigation or regulatory exposure is mentioned.", litigation);

  return { entity: entity ? entityLabel(entity) : "Not set", role, paper, funds, escalate };
}
