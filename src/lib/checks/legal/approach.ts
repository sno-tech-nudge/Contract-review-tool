import type { Located } from "../../text/locate";
import { namedEntities, entityLabel } from "../../contracts/entities";
import type { LegalRule, RuleContext, RuleOutcome } from "./rules";

// Rules from the team's legal review approach (the "blueprint"): execution
// formalities (step 2) and current Indian law (step 4). Each names the Act and
// section it rests on; where the law has moved, the rule says so rather than
// guessing new section numbers.

const pass = (detail: string, evidence?: Located | null): RuleOutcome => ({ status: "pass", detail, evidence });
const issue = (detail: string, evidence?: Located | null, severity?: RuleOutcome["severity"]): RuleOutcome => ({ status: "issue", detail, evidence, severity });
const warn = (detail: string, evidence?: Located | null, severity?: RuleOutcome["severity"]): RuleOutcome => ({ status: "warning", detail, evidence, severity });

// Words that show the document deals with an interest in immovable property.
const PROPERTY_DOC = /\blease deed\b|\blessor\b|\blessee\b|\bsale deed\b|\bconveyance\b|\bmortgage deed\b|\bgift deed\b/i;
// Documents the IT Act's First Schedule keeps out of electronic signing.
const SCHEDULED_DOC = /\bpower of attorney\b|\btrust deed\b|\blast will\b|\bpromissory note\b|\bbill of exchange\b/i;
const E_SIGN =
  /electronic(?:ally)? sign|e-?sign(?:ature|ed|ing)?\b|digital(?:ly)? sign|signed (?:electronically|digitally)|docusign|adobe sign|aadhaar[- ]based (?:e-?sign|signature)|electronic signature|executed (?:electronically|by electronic means)|in electronic form/i;

const isLease = (c: RuleContext) => c.contractType === "lease" || PROPERTY_DOC.test(c.doc.flat.slice(0, 6000));

// Personnel a vendor supplies to do the work.
const PERSONNEL = /personnel|manpower|staff (?:deployed|engaged|employed|provided)|employees of the (?:service provider|vendor|contractor|agency|consultant)|drivers?|security guards?|housekeeping|deployed (?:staff|persons|resources)/i;

const OLD_LABOUR_ACTS =
  /minimum wages act|payment of wages act|payment of bonus act|equal remuneration act|employees'? provident funds? (?:and miscellaneous provisions )?act|\bepf (?:and|&) mp act|employees'? state insurance act|\besi act\b|payment of gratuity act|maternity benefit act|contract labour \(regulation and abolition\) act|contract labour act|industrial disputes act|trade unions act|industrial employment \(standing orders\) act|factories act,? 1948|inter-state migrant workmen act|building and other construction workers/i;

const IP_WORDING = /intellectual property|copyright|work product|deliverables? (?:shall|will) (?:vest|belong|be the (?:sole |exclusive )?property)|ownership of (?:the )?(?:deliverables|work|materials|outputs)/i;

export const APPROACH_RULES: LegalRule[] = [
  // ───────────── Execution formalities ─────────────
  {
    id: "exec-esign-property",
    law: "PROPERTY",
    title: "Electronic signing of a property or scheduled document",
    reference:
      "Information Technology Act, 2000, s.1(4) and First Schedule: the Act does not apply to negotiable instruments (other than cheques), powers of attorney, trusts, wills, or contracts for the sale or conveyance of immovable property or any interest in it",
    severity: "critical",
    appliesWhen: "Leases and other property documents, powers of attorney, trusts, wills and negotiable instruments that provide for electronic signing",
    applies: (c) => (isLease(c) || SCHEDULED_DOC.test(c.doc.flat.slice(0, 6000))) && c.doc.has(E_SIGN),
    recommendation: "Provide for execution with wet-ink signatures on stamp paper (and registration where required), and remove the electronic signing clause.",
    evaluate: (c) =>
      issue(
        "The document provides for electronic signing, but electronic signatures are not valid for leases and other contracts creating an interest in immovable property, powers of attorney, trusts, wills or negotiable instruments other than cheques.",
        c.doc.find(E_SIGN)
      ),
  },
  {
    id: "property-registration",
    law: "PROPERTY",
    title: "Registration of the lease",
    reference:
      "Registration Act, 1908, s.17(1)(d) and Transfer of Property Act, 1882, s.107: a lease from year to year, for a term exceeding one year or reserving a yearly rent must be made by a registered instrument; leases are usually kept to 11 months to stay outside this, and some states require registration of shorter leave and licence agreements too",
    severity: "important",
    appliesWhen: "Leases and licences of premises",
    applies: isLease,
    recommendation: "For a term over 11 months, register the lease with the Sub-Registrar and say who bears the stamp duty and registration charges; otherwise keep the term to 11 months.",
    evaluate: (c) => {
      const registered = c.doc.find(/sub-?registrar|duly registered|registration (?:charges|fees|of (?:this|the) (?:lease|agreement|deed))|(?:get|be|have (?:this|the) (?:lease|agreement|deed)) registered|register (?:this|the) (?:lease|agreement|deed)/i);
      if (registered) return pass("Registration of the lease is provided for.", registered);
      const months = c.months;
      if (months === undefined) return warn("The term could not be read, so the tool cannot tell whether the lease must be registered. A lease for more than 11 months needs registration.", null, "confirm");
      if (months > 12) return issue(`The term is ${months} months, so the lease must be registered, but registration is not mentioned. An unregistered lease that must be registered cannot be relied on as evidence of the lease.`);
      if (months > 11) return warn(`The term is ${months} months. A lease for more than 11 months should be registered; confirm the state's rules.`, null, "confirm");
      return pass(`The term is ${months} months, within the 11 months that avoids compulsory registration.`);
    },
  },
  {
    id: "exec-place-stamp",
    law: "STAMP",
    title: "Place of execution and stamp duty",
    reference: "Stamp duty is payable under the stamp law of the state where the agreement is executed (Karnataka Stamp Act, 1957 for Bengaluru)",
    severity: "important",
    appliesWhen: "Contracts that name both a place of execution and a state's stamp law",
    applies: (c) => !!executedAt(c) && !!stampState(c),
    recommendation: "Make the place of execution, the stamp paper and the stamp law named in the contract match.",
    evaluate: (c) => {
      const place = executedAt(c)!;
      const state = stampState(c)!;
      const want = STATE_OF_CITY.find(([re]) => re.test(place.match[1]))?.[1];
      const named = (state.match[0].match(new RegExp(STATES, "i"))?.[0] ?? "").replace(/\b\w/g, (l) => l.toUpperCase());
      const where = place.match[1].trim();
      if (!want) return warn(`The contract is executed at ${where} and is stamped for ${named}. Confirm the stamp law matches the place of execution.`, place, "confirm");
      if (new RegExp(want, "i").test(named)) return pass(`Executed at ${where} and stamped for ${named}.`, state);
      return issue(`The contract is executed at ${where} but is stamped for ${named}. Stamp duty is payable under the law of the state where the contract is executed.`, state);
    },
  },

  // ───────────── Current law ─────────────
  {
    id: "law-service-tax",
    law: "GST",
    title: "Outdated reference to service tax",
    reference: "Central Goods and Services Tax Act, 2017: GST replaced service tax from 1 July 2017",
    severity: "important",
    appliesWhen: "Contracts that mention service tax",
    applies: (c) => c.doc.has(/\bservice tax\b/i),
    recommendation: "Replace references to service tax with GST, and say whether amounts are inclusive or exclusive of GST.",
    evaluate: (c) => issue("The contract refers to service tax, which GST replaced in 2017.", c.doc.find(/\bservice tax\b/i)),
  },
  {
    id: "law-income-tax-1961",
    law: "INCOME_TAX",
    title: "Reference to the Income-tax Act, 1961",
    reference: "Income-tax Act, 2025: replaced the Income-tax Act, 1961 from 1 April 2026",
    severity: "important",
    appliesWhen: "Contracts that cite the Income-tax Act, 1961",
    applies: (c) => c.doc.has(/income[- ]tax act,?\s*(?:of\s*)?1961/i),
    recommendation: "Refer to the Income-tax Act, 2025 (or \"the Income-tax Act, 2025 or any law that replaces it\"), and confirm the new section numbers for TDS and registrations before citing them.",
    evaluate: (c) => issue("The contract cites the Income-tax Act, 1961, which the Income-tax Act, 2025 replaced from 1 April 2026.", c.doc.find(/income[- ]tax act,?\s*(?:of\s*)?1961/i)),
  },
  {
    id: "labour-old-acts",
    law: "LABOUR",
    title: "Labour laws the Labour Codes replaced",
    reference:
      "Code on Wages, 2019; Industrial Relations Code, 2020; Code on Social Security, 2020; Occupational Safety, Health and Working Conditions Code, 2020: in force from 21 November 2025, replacing the earlier labour Acts",
    severity: "important",
    appliesWhen: "Contracts that cite a labour Act the Codes replaced",
    applies: (c) => c.doc.has(OLD_LABOUR_ACTS),
    recommendation: "Refer to the four Labour Codes (wages, social security, industrial relations, occupational safety) instead of the Acts they replaced.",
    evaluate: (c) => issue("The contract cites a labour Act that the Labour Codes replaced from 21 November 2025.", c.doc.find(OLD_LABOUR_ACTS)),
  },
  {
    id: "labour-codes-vendor",
    law: "LABOUR",
    title: "Labour Code compliance for the vendor's staff",
    reference: "The four Labour Codes, in force from 21 November 2025: wages, social security (PF, ESI, gratuity), and working conditions of the vendor's personnel",
    severity: "important",
    appliesWhen: "Service and consultancy contracts where the vendor supplies personnel",
    applies: (c) => (c.contractType === "service" || c.contractType === "consultancy") && c.doc.has(PERSONNEL) && !c.doc.has(OLD_LABOUR_ACTS),
    recommendation: "Make the vendor responsible for its personnel's wages, PF, ESI and other dues under the Labour Codes, with records available to us on request.",
    evaluate: (c) => {
      const codes = c.doc.find(/labour codes?|code on wages|code on social security|industrial relations code|occupational safety,? health/i);
      if (codes) return pass("The Labour Codes are referred to.", codes);
      const general = c.doc.find(/(?:applicable|all) labour laws?|statutory (?:dues|compliances?|obligations) (?:in respect of|for|towards) (?:its|the) (?:personnel|employees|staff)/i);
      if (general) return warn("The vendor must follow labour laws in general terms only. Name the Labour Codes now in force.", general);
      return warn("The vendor supplies personnel, but the contract does not make it responsible for their wages and statutory dues under the Labour Codes.", c.doc.find(PERSONNEL));
    },
  },
  {
    id: "dpdp-roles",
    law: "DPDP",
    title: "Data Fiduciary and Data Processor",
    reference:
      "Digital Personal Data Protection Act, 2023, s.2(i), s.2(k) and s.8(2): the Data Fiduciary decides why and how data is processed and may engage a Data Processor only under a valid contract; DPDP Rules, 2025",
    severity: "important",
    appliesWhen: "Contracts that involve personal data",
    applies: (c) => !!c.personalData,
    recommendation:
      "Say who is the Data Fiduciary and who is the Data Processor. The processor should act only on the fiduciary's instructions, report breaches promptly, and return and then delete the data at the end.",
    evaluate: (c) => {
      const roles = c.doc.find(/data fiduciary|data processor/i);
      const missing = [
        !c.doc.has(/(?:only|solely|strictly) (?:in accordance with|on|as per) (?:the )?(?:written )?instructions|documented instructions/i) && "acting only on instructions",
        !c.doc.has(/breach|unauthori[sz]ed access|security incident/i) && "breach reporting",
        !c.doc.has(/(?:return|delete|destroy|erase)[^.]{0,80}(?:personal )?data|data[^.]{0,80}(?:returned|deleted|destroyed|erased)/i) && "return and deletion of data",
      ].filter(Boolean) as string[];
      if (roles && !missing.length) return pass("The data roles are named and the processor's duties are set out.", roles);
      if (roles) return warn(`The data roles are named, but the contract does not cover ${missing.join(", ")}.`, roles);
      return warn(`The contract involves personal data but does not say who is the Data Fiduciary and who is the Data Processor${missing.length ? `, and does not cover ${missing.join(", ")}` : ""}.`, c.personalData);
    },
  },
  {
    id: "dpdp-spdi",
    law: "DPDP",
    title: "\"Sensitive personal data\" is an older concept",
    reference: "Information Technology (Reasonable Security Practices and Procedures and Sensitive Personal Data or Information) Rules, 2011, giving way to the Digital Personal Data Protection Act, 2023 as its provisions come into force",
    severity: "drafting",
    appliesWhen: "Contracts that use the IT Act's \"sensitive personal data\" terms",
    applies: (c) => c.doc.has(/sensitive personal data|\bspdi\b|reasonable security practices and procedures/i),
    recommendation: "Use the DPDP Act's terms (personal data, Data Fiduciary, Data Processor, personal data breach) alongside or instead of the older ones.",
    evaluate: (c) => warn("The contract uses the IT Act's \"sensitive personal data\" terms. The DPDP Act, 2023 is replacing that framework.", c.doc.find(/sensitive personal data|\bspdi\b|reasonable security practices and procedures/i)),
  },
  {
    id: "dpdp-foreign-privacy",
    law: "DPDP",
    title: "Data clause written for foreign privacy law",
    reference:
      "Digital Personal Data Protection Act, 2023 and DPDP Rules, 2025: personal data processed in India is governed by the Data Fiduciary and Data Processor roles, processing on instructions, reasonable security safeguards and notice of a personal data breach; HIPAA, the GDPR and US state privacy laws do not apply to it as such",
    severity: "important",
    appliesWhen: "Contracts whose data terms rely on HIPAA, the GDPR or US privacy-law concepts",
    checks: "Flags HIPAA, \"protected health information\", the GDPR, the CCPA and similar foreign privacy terms.",
    applies: (c) => c.doc.has(FOREIGN_PRIVACY),
    recommendation:
      "Align the data clause with the DPDP Act, 2023 and DPDP Rules, 2025: who is the Data Fiduciary and who the Data Processor, processing only on instructions, safeguards, notice of a breach within a fixed time, and return or deletion at the end. Keep GDPR terms only where EU personal data is really processed.",
    evaluate: (c) => {
      const at = c.doc.find(FOREIGN_PRIVACY)!;
      return warn(`The data terms rely on foreign privacy law ("${at.match[0]}") rather than the DPDP Act, 2023.`, at);
    },
  },
  {
    id: "risk-indemnity-wrong-party",
    law: "RISK",
    title: "Indemnity that protects the party giving it",
    reference: "Indian Contract Act, 1872, s.124: an indemnity is a promise to save the other party from loss; one that covers the indemnifier's own losses protects nobody",
    severity: "important",
    appliesWhen: "Contracts where a party indemnifies against losses incurred by that same party",
    checks: "Flags wording such as \"the Incubatee shall indemnify ... against losses incurred by the Incubatee\", where the party protected is the party giving the indemnity.",
    applies: (c) => !!c.doc.find(SELF_INDEMNITY),
    recommendation: "Name the right party: the indemnity should cover losses incurred by the party being protected (for example us), not by the party giving it. Check other contracts signed on the same template.",
    evaluate: (c) => {
      const at = c.doc.find(SELF_INDEMNITY)!;
      return issue(`The indemnity given by "${at.match[1]}" covers losses incurred by "${at.match[1]}" itself, so it may not protect the other party at all.`, at);
    },
  },
  {
    id: "contract-remedies",
    law: "CONTRACT",
    title: "Clause restricting legal remedies or time limits",
    reference:
      "Indian Contract Act, 1872, s.28: an agreement that absolutely restricts a party from enforcing its rights through the usual legal proceedings, limits the time to do so, or extinguishes rights after a set period is void (arbitration agreements are an exception)",
    severity: "important",
    appliesWhen: "Contracts with wording that bars or time-limits claims",
    applies: (c) => !!remedyLimit(c),
    recommendation: "Remove the bar or the shortened period for claims. Disputes can be sent to arbitration, but rights cannot be waived or cut short by contract.",
    evaluate: (c) => warn("This clause bars claims or shortens the time to bring them, which section 28 makes void. Check whether it binds us.", remedyLimit(c)),
  },
  {
    id: "arbitration-details",
    law: "DISPUTES",
    title: "Arbitration clause details",
    reference:
      "Arbitration and Conciliation Act, 1996: s.10 (number of arbitrators), s.11 (appointment by the court when parties do not agree), s.20 (seat), s.22 (language) and s.9 (interim measures by the court)",
    severity: "important",
    appliesWhen: "Contracts that provide for arbitration",
    applies: (c) => c.doc.has(/\barbitrat/i),
    recommendation:
      "Provide for a sole arbitrator appointed by agreement (failing which under section 11), the seat, the language, and a carve-out for urgent interim relief from the courts.",
    evaluate: (c) => {
      const missing = [
        !c.doc.has(/sole arbitrator|three arbitrators|arbitral tribunal (?:of|consisting of|comprising)|panel of (?:three )?arbitrators|(?:one|single) arbitrator/i) && "the number of arbitrators",
        !c.doc.has(/section 11\b|appointed (?:under|in accordance with) the arbitration|appoint(?:ed|ment)[^.]{0,120}(?:failing|absence of|not agree|unable to agree|cannot agree)|(?:failing|absence of) (?:such )?agreement[^.]{0,120}appoint/i) && "how the arbitrator is appointed if the parties do not agree",
        !c.doc.has(/\bseat\b/i) && "the seat",
        !c.doc.has(/\blanguage\b|(?:conducted|proceedings|held) in (?:the )?(?:english|hindi|kannada)\b/i) && "the language",
        !c.doc.has(/interim|injunct|urgent relief|section 9\b|equitable relief/i) && "a carve-out for urgent interim relief",
      ].filter(Boolean) as string[];
      const at = c.doc.find(/\barbitrat/i);
      if (!missing.length) return pass("The arbitration clause gives the arbitrators, appointment, seat, language and interim relief.", at);
      return warn(`The arbitration clause does not set out ${missing.join(", ")}.`, at);
    },
  },
  {
    id: "arbitration-rent-control",
    law: "DISPUTES",
    title: "Arbitration of a tenancy covered by rent control",
    reference:
      "Vidya Drolia v. Durga Trading Corporation (Supreme Court, 2020): landlord-tenant disputes under the Transfer of Property Act can go to arbitration, but those covered by a state rent control law cannot",
    severity: "confirm",
    appliesWhen: "Leases that send disputes to arbitration",
    applies: (c) => isLease(c) && c.doc.has(/\barbitrat/i),
    recommendation: "Confirm whether a state rent control law covers the premises; if it does, provide for the forum that law sets for those disputes.",
    evaluate: (c) => {
      const rc = c.doc.find(/rent control/i);
      if (rc) return pass("Rent control is addressed.", rc);
      return warn("Disputes go to arbitration. If a rent control law covers the premises, those disputes cannot be arbitrated.", c.doc.find(/\barbitrat/i));
    },
  },
  {
    id: "ip-assignment",
    law: "IP",
    title: "Assignment of copyright and other IP",
    reference:
      "Copyright Act, 1957, s.18 and s.19: an assignment must be in writing and should identify the work, the rights, the duration and the territory; if no duration is stated it is five years (s.19(5)) and if no territory is stated it is India (s.19(6))",
    severity: "important",
    appliesWhen: "Contracts that deal with ownership of work product or intellectual property",
    applies: (c) => c.doc.has(IP_WORDING),
    recommendation:
      "Use a present assignment (\"hereby assigns\") of all rights in the work, worldwide and for the full term of protection, rather than only saying the work \"shall vest\".",
    evaluate: (c) => {
      const assigns = c.doc.find(/hereby (?:irrevocably )?assigns?|hereby (?:irrevocably )?transfers?|shall (?:and hereby does )?assign|agrees? to assign|assign(?:s|ment of)?[^.]{0,60}(?:intellectual property|copyright|rights)/i);
      const vests = c.doc.find(/(?:shall|will) (?:vest|belong|be the (?:sole |exclusive )?property|be owned)/i);
      if (!assigns) return warn("The contract only says the work will vest in or belong to a party. A present written assignment is stronger.", vests ?? c.doc.find(IP_WORDING));
      const missing = [
        !c.doc.has(/worldwide|throughout the world|all (?:countries|territories)|territory/i) && "the territory (without it, India only)",
        !c.doc.has(/perpetu|full term|duration of (?:the )?(?:copyright|protection|rights)|for the (?:entire|full) (?:term|period)|in perpetuity/i) && "the duration (without it, five years)",
      ].filter(Boolean) as string[];
      if (missing.length) return warn(`The assignment does not state ${missing.join(" or ")}.`, assigns);
      return pass("The assignment is in present terms and gives the territory and duration.", assigns);
    },
  },
  {
    id: "related-party",
    law: "COMPANIES",
    title: "Contract between group entities",
    reference:
      "Companies Act, 2013, s.188: a contract with a related party needs the Board's approval (and the members' above the prescribed limits) unless it is in the ordinary course of business and at arm's length",
    severity: "important",
    appliesWhen: "Contracts that name more than one group entity (NLF, NTPL, AIC, The Nudge Foundation USA)",
    applies: (c) => namedEntities(c.doc.flat.slice(0, 8000)).length > 1,
    recommendation: "Treat it as a possible related-party transaction: record the Board approval or why it is exempt, and show the pricing is at arm's length.",
    evaluate: (c) => {
      const names = namedEntities(c.doc.flat.slice(0, 8000));
      return warn(`The contract names ${names.map(entityLabel).join(" and ")}. A contract between group entities may be a related-party transaction.`, null);
    },
  },
  {
    id: "us-expressions",
    law: "FOREIGN",
    title: "US-law expressions",
    reference: "Drafting for Indian law: US terms such as certified mail or nationally recognised couriers have no settled meaning in India, and notice by facsimile is outdated (FCPA or OFAC references are fine where intended)",
    severity: "drafting",
    appliesWhen: "Contracts that use US drafting expressions",
    applies: (c) => c.doc.has(US_EXPRESSIONS),
    recommendation: "Use Indian equivalents, e.g. \"registered post acknowledgement due, speed post or courier\", and Indian-law warranty and costs wording.",
    evaluate: (c) => warn(`The contract uses US drafting ("${c.doc.find(US_EXPRESSIONS)!.match[0]}").`, c.doc.find(US_EXPRESSIONS)),
  },
];

const US_EXPRESSIONS = /nationally recogni[sz]ed (?:overnight )?courier|certified mail|return receipt requested|first[- ]class mail|merchantability|fitness for a particular purpose|attorneys'? fees|reasonable outside counsel fees|\bpunitive damages\b|\b(?:by|via|through) (?:facsimile|telecop(?:y|ier))|facsimile (?:transmission|number)|\btelecopier\b/i;

const FOREIGN_PRIVACY = /\bhipaa\b|health insurance portability and accountability act|protected health information|\bgdpr\b|general data protection regulation|\bccpa\b|california consumer privacy act|privacy shield|standard contractual clauses/i;

// A party (a capitalised name) indemnifying against losses incurred by the same
// party. Case-sensitive so the names are real party names; the wording between
// must not name another sufferer or carve the party's own losses out.
const SELF_INDEMNITY =
  /\b((?:[A-Z][A-Za-z&]+ ){0,3}[A-Z][A-Za-z&]+) (?:shall|will|hereby agrees to|agrees to|undertakes to) (?:(?:defend|keep|hold)[^.;]{0,40})?indemnif[a-z]*(?:(?!(?:incurred|suffered|sustained) by|except|save|other than|excluding|caused by)[^.;]){0,300}(?:incurred|suffered|sustained) by (?:the )?\1\b(?!'s)/;

// Wording that bars claims or cuts the time to bring them (not arbitration).
function remedyLimit(c: RuleContext): Located | null {
  return c.doc.find(
    /waives? (?:all|any|its|their) (?:rights?|claims?|remed(?:y|ies)) to (?:sue|approach|file|institute|initiate)|shall not (?:approach|file|institute|initiate|bring) (?:any )?(?:suit|claim|legal proceedings|proceedings|action) (?:in|before) any court|(?:claims?|suits?|proceedings|actions?) (?:shall|must) be (?:made|brought|filed|instituted|commenced) within (?:\d+|[a-z]+) (?:\(\w+\) )?(?:days|months|weeks)|shall be (?:deemed to have been )?(?:waived|extinguished|barred) (?:if|unless) (?:not|no)[^.]{0,60}within/i
  );
}

// "executed at Bengaluru"
function executedAt(c: RuleContext) {
  return c.doc.find(/(?:executed|signed|made) (?:at|in) ([A-Z][a-z]+(?: [A-Z][a-z]+)?)/);
}

// "Karnataka Stamp Act, 1957"
const STATES = "karnataka|maharashtra|bombay|tamil nadu|kerala|gujarat|rajasthan|haryana|punjab|uttar pradesh|west bengal|telangana|andhra pradesh|delhi|madhya pradesh|odisha|goa";

// "Karnataka Stamp Act, 1957", "stamp paper purchased in Maharashtra", an
// e-stamp certificate's "Certificate State Karnataka"
function stampState(c: RuleContext) {
  return (
    c.doc.find(new RegExp(`(?:${STATES})[a-z ]{0,10} stamp act`, "i")) ??
    c.doc.find(new RegExp(`stamp paper[^.]{0,40}\\b(?:${STATES})\\b|certificate state (?:${STATES})\\b`, "i"))
  );
}

const STATE_OF_CITY: [RegExp, string][] = [
  [/bengaluru|bangalore|mysuru|mysore|mangaluru|hubballi/i, "karnataka"],
  [/mumbai|pune|nagpur|nashik|thane/i, "maharashtra|bombay"],
  [/chennai|coimbatore|madurai/i, "tamil nadu"],
  [/new delhi|delhi/i, "delhi"],
  [/gurugram|gurgaon|faridabad|panchkula/i, "haryana"],
  [/hyderabad|secunderabad/i, "telangana"],
  [/kolkata/i, "west bengal"],
  [/ahmedabad|surat|vadodara/i, "gujarat"],
  [/jaipur|udaipur/i, "rajasthan"],
  [/kochi|thiruvananthapuram/i, "kerala"],
  [/lucknow|noida|ghaziabad/i, "uttar pradesh"],
];
