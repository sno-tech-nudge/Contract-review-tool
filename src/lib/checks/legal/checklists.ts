import type { Located } from "../../text/locate";
import type { LegalRule, RuleContext, RuleOutcome } from "./rules";

// Section 10 of the legal review approach: what each kind of contract should
// cover, checked as wording. One rule per checklist lists what is missing;
// the more that is missing, the more serious it is. Each item is a plain
// label and the wording that shows it is covered.

// An item is covered when its wording appears (re) or its test passes
// (covered); "when" limits it to contracts it is relevant to.
type Item = { label: string; re?: RegExp; covered?: (c: RuleContext) => boolean; when?: (c: RuleContext) => boolean; core?: boolean };

const pass = (detail: string, evidence?: Located | null): RuleOutcome => ({ status: "pass", detail, evidence });
const warn = (detail: string, severity: RuleOutcome["severity"]): RuleOutcome => ({ status: "warning", detail, severity });

const NON_BINDING = /non-?binding|not (?:be )?legally binding|does not create (?:any )?(?:legally binding|legal) (?:obligations|relationship|rights)|not intended to (?:create|be) (?:a )?legally/i;
const both = (...res: RegExp[]) => (c: RuleContext) => res.every((re) => c.doc.has(re));

export const CHECKLISTS: { id: string; title: string; appliesWhen: string; applies: (c: RuleContext) => boolean; items: Item[] }[] = [
  {
    id: "checklist-nda",
    title: "NDA checklist",
    appliesWhen: "Non-disclosure agreements",
    applies: (c) => c.contractType === "nda",
    items: [
      { label: "whether it is one-way or mutual", re: /\bmutual\b|one[- ]way|each party (?:may|shall|will) (?:disclose|receive)|disclosing party|receiving party/i, core: true },
      { label: "the recipient itself bound, not only its representatives", re: /(?:receiving party|recipient)[^.;]{0,60}(?:shall|will|agrees?|undertakes?)[^.;]{0,60}(?:keep|maintain|hold|not (?:to )?disclose|treat)|(?:responsible|liable) for (?:any )?(?:breach|acts?|disclosure)[^.;]{0,80}(?:representatives|employees|advisers|advisors|agents)/i, core: true },
      { label: "the standard exclusions (public, already known, independently developed, received from a third party)", re: /public(?:ly)? (?:domain|available|known)|already (?:known|in (?:the )?possession)|independently developed|(?:received|obtained) from a third party/i, core: true },
      { label: "a process for disclosure the law compels", re: /required (?:by|under) (?:applicable )?law|court order|compelled|legal process|order of (?:a )?(?:court|governmental|regulatory)/i },
      { label: "return or destruction of information", re: /return[^.;]{0,60}(?:or|and) destroy|destr(?:oy|uction)[^.;]{0,60}(?:copies|information|materials)|return (?:all|any)[^.;]{0,60}(?:information|materials|documents)/i },
      { label: "survival after termination", re: /surviv|(?:obligations?|confidentiality)[^.;]{0,120}(?:\d+|\w+) (?:\(\d+\) )?years? (?:from|after|following)/i, core: true },
      { label: "a carve-out for interim relief", re: /injunct|interim relief|equitable relief|specific performance/i },
    ],
  },
  {
    id: "checklist-service",
    title: "Service, vendor or consultancy checklist",
    appliesWhen: "Service and consultancy contracts",
    applies: (c) => c.contractType === "service" || c.contractType === "consultancy",
    items: [
      { label: "the scope in an annexure we control", re: /annexure|schedule [a-z0-9]|statement of work|scope of (?:work|services)/i, core: true },
      { label: "acceptance of deliverables", re: /accept(?:ance|ed)|approv(?:al|ed) (?:of|by)[^.;]{0,30}deliverables|to the satisfaction/i, core: true },
      { label: "a GST invoice and TDS", covered: both(/\bgst\b|goods and services tax|tax invoice/i, /\btds\b|deduct\w* (?:tax )?at source|tax deducted at source|withholding tax/i) },
      { label: "KPIs with stated deductions", re: /\bkpis?\b|key performance|service levels?|\bsla\b|performance (?:indicators|standards|metrics)/i },
      { label: "sub-contracting", re: /sub-?contract|subcontract/i },
      { label: "personnel and Labour Code compliance", re: /labou?r (?:codes?|laws?)|code on (?:wages|social security)|provident fund|\besi\b|statutory (?:dues|compliances?|contributions)/i, when: (c) => c.doc.has(/personnel|manpower|staff (?:deployed|engaged)|drivers?|security guards?|housekeeping|deployed/i) },
      { label: "data processing terms", re: /data protection|\bdpdp\b|data processing|process(?:ing)? (?:of )?personal data/i, when: (c) => !!c.personalData },
      { label: "assignment of IP in the work", re: /intellectual property|copyright|work product|ownership of (?:the )?(?:deliverables|work)/i, core: true },
      { label: "insurance", re: /insurance/i },
      { label: "a right of set-off", re: /set[- ]?off|deduct[^.;]{0,40}from (?:any )?(?:amounts?|payments?|fees|invoices?)/i },
    ],
  },
  {
    id: "checklist-lease",
    title: "Lease checklist (we are the lessee)",
    appliesWhen: "Leases and licences where we are the lessee or licensee",
    applies: (c) => c.contractType === "lease" && (c.role === "lessee" || c.role === null),
    items: [
      { label: "registration and stamp duty", re: /regist(?:er|ration)|stamp duty|stamp paper/i, core: true },
      { label: "the lessor's title", re: /(?:absolute|lawful|sole) owner|(?:clear|marketable) title|title to the (?:premises|property)|right to (?:let|lease|licen[cs]e)/i, core: true },
      { label: "a mortgage NOC or no encumbrance", re: /\bnoc\b|no[- ]objection|mortgag|encumbrance/i },
      { label: "the permitted use", re: /permitted use|use (?:the (?:said )?premises|it) (?:only|solely|for)|purpose of (?:running|using|office)|for (?:office|residential|commercial) (?:use|purposes?)/i },
      { label: "a lock-in that binds the lessor too", re: /lock[- ]in[^.;]{0,200}(?:lessor|licensor|landlord|owner|both parties|either party|neither party)/i, core: true },
      { label: "quiet enjoyment", re: /quiet(?:ly)? (?:and peaceful(?:ly)? )?enjoy|peaceful(?:ly)? (?:enjoy|possession)|without (?:any )?(?:interruption|disturbance)/i },
      { label: "interest on a late deposit refund", re: /deposit[^.;]{0,200}interest|interest[^.;]{0,120}deposit/i },
      { label: "repairs, with our right to repair and deduct", re: /(?:lessee|licensee|tenant)[^.;]{0,80}(?:may|shall be entitled to|is entitled to)[^.;]{0,60}(?:carry out|undertake|get (?:the same )?done|make)[^.;]{0,60}repairs?[^.;]{0,120}(?:deduct|adjust|recover|set off)/i },
      { label: "GST (reverse charge) and TDS on rent", covered: both(/\bgst\b|goods and services tax|reverse charge|\brcm\b/i, /\btds\b|tax deducted at source|deduct\w* (?:tax )?at source/i) },
      { label: "rent abatement if the premises cannot be used (force majeure)", re: /(?:force majeure|untenantable|uninhabitable|unfit for (?:use|occupation))[^.;]{0,200}(?:rent|licen[cs]e fee)[^.;]{0,60}(?:abate|suspend|not (?:be )?payable|waive)|(?:rent|licen[cs]e fee)[^.;]{0,60}(?:abate|suspend|shall not (?:be )?payable)/i },
      { label: "a schedule of fixtures", re: /fixtures|fittings|inventory|list of (?:furniture|items)/i },
    ],
  },
  {
    id: "checklist-grant-receiving",
    title: "Grant or CSR checklist (we receive the funds)",
    appliesWhen: "Grants, CSR agreements and donations where we receive the funds",
    applies: (c) => ["grant", "csr", "donation"].includes(c.contractType) && (c.role === "grantee" || c.role === null),
    items: [
      { label: "the use of funds", re: /utili[sz]e[^.;]{0,40}(?:solely|only|exclusively)|use of (?:the )?(?:funds|grant|contribution)|purpose of the (?:grant|contribution|funds)/i, core: true },
      { label: "flexibility to move budget between heads", re: /(?:re-?allocat|variance|deviation|flexib|move)[^.;]{0,80}(?:budget|line items?|heads?)|budget[^.;]{0,80}(?:re-?allocat|variance|deviation|flexib)/i },
      { label: "FCRA compliance", re: /fcra|foreign contribution/i, when: (c) => !!c.foreign, core: true },
      { label: "CSR compliance", re: /\bcsr\b|section 135|schedule vii|csr rules/i, when: (c) => !!c.csr, core: true },
      { label: "reporting and utilisation certificates", re: /utili[sz]ation certificate|\breports?\b|reporting/i, core: true },
      { label: "refund of unspent funds", re: /unspent|unutili[sz]ed|refund/i, core: true },
      { label: "audit rights", re: /\baudit/i },
      { label: "branding", re: /logo|branding|acknowledg|publicity/i },
      { label: "termination and wind-down", re: /wind[- ]?(?:down|up)|winding|(?:on|upon) (?:the )?termination|consequences of termination|effect of termination/i },
      { label: "IP and data in programme outputs", re: /intellectual property|copyright|ownership of[^.;]{0,40}(?:outputs|materials|data|content|reports)/i },
    ],
  },
  {
    id: "checklist-grant-giving",
    title: "Grant or partnership checklist (we give the funds)",
    appliesWhen: "Grants and partnerships where we give the funds, and partnership agreements",
    applies: (c) => (c.role === "grantor" && ["grant", "csr", "mou", "donation", "incubation", "partnership"].includes(c.contractType)) || c.contractType === "partnership",
    items: [
      { label: "due diligence of the partner (registrations and representations)", re: /due diligence|represents? and warrants?|\b12a\b|\b80g\b|csr-?1|registered (?:under|as)|\bkyc\b/i, core: true },
      { label: "FCRA transfer restrictions (or that the funds are domestic)", re: /fcra|foreign contribution|domestic (?:funds|account|sources?|contribution)/i },
      { label: "flow-down of donor terms", re: /(?:and\/or|and|or) (?:its|our|their) (?:donors?|funders?)|donor (?:conditions|requirements|terms)|flow[- ]?down|back[- ]to[- ]back/i },
      { label: "tranches tied to milestones", re: /tranches?|instal?ments?|milestones?|subject to (?:the )?(?:receipt|submission) of/i, core: true },
      { label: "reporting", re: /\breports?\b|reporting/i, core: true },
      { label: "recovery of misused funds", re: /misus|misutili|misappropriat|diver(?:t|sion)|recover(?:y)? of/i, core: true },
      { label: "safeguarding", re: /safeguard|child protection|pocso|protection of children/i, when: (c) => !!c.children },
    ],
  },
  {
    id: "checklist-mou",
    title: "MoU checklist",
    appliesWhen: "Memoranda of understanding",
    applies: (c) => c.contractType === "mou",
    items: [
      { label: "whether it is intended to be binding", re: /(?:legally )?(?:non-?)?binding|does not create (?:any )?(?:legal(?:ly)? )?(?:binding )?(?:obligations|relationship)|not (?:intended to be|create) (?:a )?legally/i, core: true },
      {
        label: "which clauses bind (confidentiality, IP, costs) even if the rest does not",
        re: /(?:following|these|clauses?|provisions?)[^.;]{0,80}(?:shall be|are|will be|remain) (?:legally )?binding|notwithstanding[^.;]{0,80}non-?binding|binding (?:effect|nature) of (?:clauses?|provisions?)/i,
        when: (c) => c.doc.has(NON_BINDING),
        core: true,
      },
      {
        label: "no financial commitments hidden in a non-binding MoU",
        covered: (c) => !(c.doc.has(NON_BINDING) && c.doc.has(/(?:shall|will|agrees? to|undertakes? to) (?:pay|disburse|contribute|fund|reimburse|bear (?:the )?(?:costs?|expenses?) of)/i)),
        core: true,
      },
    ],
  },
  {
    id: "checklist-employment",
    title: "Employment or fellowship checklist",
    appliesWhen: "Employment and fellowship agreements",
    applies: (c) => c.contractType === "employment",
    items: [
      { label: "consistency with our HR policy", re: /hr polic|human resources? polic|policies of the (?:organi[sz]ation|company|institute|foundation)|employee handbook|code of conduct|service rules/i },
      {
        label: "no post-employment non-compete (generally unenforceable)",
        covered: (c) => !c.doc.has(/non-?compete|shall not[^.;]{0,80}(?:join|work (?:for|with)|be employed|engage)[^.;]{0,120}(?:after|following|post)[^.;]{0,40}(?:termination|cessation|leaving|employment|engagement)/i),
        core: true,
      },
      { label: "IP and confidentiality", covered: both(/intellectual property|copyright|work product|inventions?/i, /confidential/i), core: true },
      { label: "Labour Code compliance", re: /labou?r (?:codes?|laws?)|code on (?:wages|social security)|provident fund|gratuity|\besi\b/i },
      { label: "the notice period", re: /notice period|(?:\d+|\w+) (?:\(\d+\) )?(?:days?|months?)'?[’]? (?:prior )?(?:written )?notice/i, core: true },
      { label: "benefits", re: /benefits?|leave|insurance|provident fund|gratuity/i },
    ],
  },
];

export const CHECKLIST_RULES: LegalRule[] = CHECKLISTS.map((list) => ({
  id: list.id,
  law: "CHECKLIST",
  title: list.title,
  reference: "Legal review approach, section 10: what each kind of contract should cover",
  severity: "important",
  appliesWhen: list.appliesWhen,
  checks: `Looks for: ${list.items.map((i) => i.label).join("; ")}. Important when an essential item is missing, drafting otherwise.`,
  applies: list.applies,
  recommendation: "Add the missing terms, or confirm they are covered elsewhere (an annexure or a master agreement).",
  evaluate: (c) => {
    const missing = list.items.filter((i) => (!i.when || i.when(c)) && !(i.covered ? i.covered(c) : i.re ? c.doc.has(i.re) : true));
    if (!missing.length) return pass(`Covers everything on the ${list.title.replace(/ checklist.*$/, "").toLowerCase()} checklist.`);
    const core = missing.filter((i) => i.core);
    return warn(
      `Not found: ${missing.map((i) => i.label).join("; ")}.${core.length ? ` Essential: ${core.map((i) => i.label).join("; ")}.` : ""}`,
      core.length ? "important" : "drafting"
    );
  },
}));
