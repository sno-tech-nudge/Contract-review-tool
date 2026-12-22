import type { DocText, Located } from "../../text/locate";
import { ENTITY_PROFILES } from "../../contracts/entity-profiles";
import type { LegalRule, RuleContext, RuleOutcome } from "./rules";

// Checks for contracts signed by AIC NCore Developmental Impact Foundation,
// read from its Certificate of Incorporation, Memorandum (MoA) and Articles
// (AoA). They apply to every AIC delta contract (the*delta is run by AIC NCore). Income-tax
// sections are cited from the 1961 Act, which the Income-tax Act, 2025
// replaced from 1 April 2026; confirm the matching section of the new Act.

const AIC = ENTITY_PROFILES.delta!;
const TAX_NOTE = " (Income-tax Act, 1961 numbering; the Income-tax Act, 2025 applies from 1 April 2026)";

const pass = (detail: string, evidence?: Located | null): RuleOutcome => ({ status: "pass", detail, evidence });
const issue = (detail: string, evidence?: Located | null): RuleOutcome => ({ status: "issue", detail, evidence });
const warn = (detail: string, evidence?: Located | null): RuleOutcome => ({ status: "warning", detail, evidence });

// the*delta is run by AIC NCore, so these apply to every delta contract
const isAic = (c: RuleContext) => c.entity === "delta";

// "AIC NCore", optionally followed by the rest of a full name.
const NAME_RE =
  /\baic[\s-]*n[\s-]?core(?:\s+(?:developmental|development|dev\.?)(?:\s+impact)?)?(?:\s+impact)?(?:\s+foundation)?(?:\s*(?:private|pvt\.?)?\s*(?:limited|ltd\.?)\b)?/gi;
const CORRECT_NAME = AIC.legalName.toLowerCase();

type Mention = { start: number; end: number; text: string };

function mentions(doc: DocText): Mention[] {
  const out: Mention[] = [];
  const re = new RegExp(NAME_RE.source, "gi");
  let m: RegExpExecArray | null;
  while ((m = re.exec(doc.flat)) && out.length < 200) out.push({ start: m.index, end: m.index + m[0].length, text: m[0] });
  return out;
}

// Spacing and hyphens ("AIC-NCore", "N Core") are styling, not a different name.
const normalise = (s: string) =>
  s.toLowerCase().replace(/-/g, " ").replace(/\s+/g, " ").replace(/\bn core\b/, "ncore").replace(/\.$/, "").trim();

// Another organisation named between AIC and the value ("... and Greenleaf
// Agritech Private Limited, PAN ...") means the value is probably that
// organisation's. Case matters: names are capitalised, while AIC's own
// description ("a society registered under ...") is not a name.
export const OTHER_ORG =
  /\b(?:[A-Z][A-Za-z&.'-]*\s+){1,6}(?:Private Limited|PRIVATE LIMITED|Pvt\.? Ltd\.?|Limited|LIMITED|Ltd\.?|LLP|Trust|TRUST|Society|SOCIETY|Foundation|FOUNDATION|Institute|INSTITUTE|University|UNIVERSITY|Bank|BANK)\b|\b(?:and|AND)\s+[A-Z]/;

// The AIC mention a value at `index` belongs to: the nearest one before it,
// within `reach` characters, with no other organisation named in between.
function belongsToAic(doc: DocText, all: Mention[], index: number, reach = 600): Mention | null {
  let best: Mention | null = null;
  for (const m of all) if (m.end <= index && index - m.end <= reach) best = m;
  if (!best) return null;
  return OTHER_ORG.test(doc.flat.slice(best.end, index)) ? null : best;
}

function idsIn(doc: DocText, re: RegExp): { value: string; index: number; at: Located }[] {
  return doc.findAll(re, 30).map((m) => ({ value: m.match[0].toUpperCase(), index: m.match.index, at: m }));
}

const CIN_RE = /\b[UL]\d{5}[A-Z]{2}\d{4}[A-Z]{3}\d{6}\b/;
const PAN_RE = /\b[A-Z]{3}[CPHFATBLJG][A-Z]\d{4}[A-Z]\b/;
const TAN_RE = /\b[A-Z]{4}\d{5}[A-Z]\b/;

export const AIC_RULES: LegalRule[] = [
  {
    id: "aic-legal-name",
    law: "ENTITY",
    entity: "delta",
    title: "AIC's registered name",
    reference: `Certificate of Incorporation (CIN ${AIC.cin}); MoA cl. 1`,
    severity: "important",
    appliesWhen: "AIC delta contracts",
    checks:
      "Finds every way the contract names AIC. Passes when the full name matches the registered name exactly. Flags a full name that differs (for example \"Development\" for \"Developmental\", or \"Limited\" or \"Private\" added). Warns when only a short name such as \"AIC\" is used, or AIC is not named.",
    applies: isAic,
    recommendation: `Use the exact registered name, "${AIC.legalName}", with its CIN ${AIC.cin}, in the parties clause and signature block.`,
    evaluate: (c) => {
      const all = mentions(c.doc);
      const full = all.filter((m) => /impact|foundation|limited|ltd/i.test(m.text));
      const wrong = full.find((m) => normalise(m.text) !== CORRECT_NAME);
      if (wrong) {
        const why = /limited|ltd|pvt|private/i.test(wrong.text)
          ? `it adds "Limited" or "Private", which the registered name does not have`
          : /development\s+impact/i.test(wrong.text)
            ? `it says "Development" where the registered name says "Developmental"`
            : "it differs from the registered name";
        return issue(`AIC is named "${wrong.text.replace(/\s+/g, " ").trim()}": ${why}. The registered name is "${AIC.legalName}".`, c.doc.sentenceAt(wrong.start));
      }
      if (full.length) return pass("AIC is named by its exact registered name.", c.doc.sentenceAt(full[0].start));
      if (all.length) return warn("AIC is only referred to by a short name. State its full registered name and CIN in the parties clause.", c.doc.sentenceAt(all[0].start));
      return warn(`The contract does not name ${AIC.legalName}. Check that the right entity is a party.`);
    },
  },
  {
    id: "aic-description",
    law: "ENTITY",
    entity: "delta",
    title: "AIC described as a Section 8 company",
    reference: "Certificate of Incorporation; MoA (Form INC-13): incorporated under s.8 of the Companies Act, 2013",
    severity: "important",
    appliesWhen: "AIC delta contracts that describe its legal form",
    checks:
      "Looks at how the contract describes AIC right after its name. Passes for a Section 8 or not-for-profit company. Flags a trust, society, private limited company or a company under the 1956 Act.",
    applies: (c) => isAic(c) && !!describedAs(c),
    recommendation: "Describe AIC as a company incorporated under section 8 of the Companies Act, 2013 (a not-for-profit company), not as a trust, society or private limited company.",
    evaluate: (c) => {
      const d = describedAs(c)!;
      return d.ok
        ? pass("AIC is described as a Section 8 company under the Companies Act, 2013.", d.at)
        : issue(`AIC is described as ${d.as}, but it is a Section 8 company incorporated under the Companies Act, 2013.`, d.at);
    },
  },
  {
    id: "aic-identifiers",
    law: "ENTITY",
    entity: "delta",
    title: "AIC's CIN, PAN and TAN",
    reference: `Certificate of Incorporation: CIN ${AIC.cin}, with PAN and TAN as issued by the Income Tax Department`,
    severity: "important",
    appliesWhen: "AIC delta contracts that quote a CIN, PAN or TAN for it",
    checks:
      "When the contract quotes a CIN, PAN or TAN next to AIC's name, compares each with AIC's records. Passes when they match and flags any that does not.",
    applies: (c) => isAic(c) && aicIdentifiers(c).length > 0,
    recommendation: "Correct AIC's identifiers to the ones on its Certificate of Incorporation. A wrong PAN or TAN causes TDS credits and receipts to go astray.",
    evaluate: (c) => {
      const ids = aicIdentifiers(c);
      const wrong = ids.filter((i) => !i.ok);
      if (wrong.length)
        return issue(`${wrong.map((w) => `The ${w.kind} given for AIC (${w.value}) does not match its records (${w.expected}).`).join(" ")}`, wrong[0].at);
      return pass(`AIC's ${[...new Set(ids.map((i) => i.kind))].join(" and ")} match${ids.length === 1 ? "es" : ""} its records.`, ids[0].at);
    },
  },
  {
    id: "aic-registered-office",
    law: "ENTITY",
    entity: "delta",
    title: "AIC's registered office",
    reference: "MoA cl. 2 (registered office in Karnataka); Certificate of Incorporation (address on record)",
    severity: "confirm",
    appliesWhen: "AIC delta contracts that give its registered office",
    checks:
      "When the contract gives AIC's registered office, passes if it matches the address on record, flags it if it is outside Karnataka, and warns if it is another Karnataka address.",
    applies: (c) => isAic(c) && !!officeStated(c),
    recommendation: `Give AIC's registered office as on record (${AIC.registeredOffice}), or label any other address as an operating or correspondence address.`,
    evaluate: (c) => {
      const o = officeStated(c)!;
      if (/560\s?099|anekal|narayanaghatta|bellezea/i.test(o.window)) return pass("AIC's registered office matches the address on record.", o.at);
      if (OTHER_STATE.test(o.window) && !/karnataka|bengaluru|bangalore/i.test(o.window))
        return issue("AIC's registered office is given outside Karnataka. Its MoA places the registered office in Karnataka.", o.at);
      return warn(`The address given for AIC differs from the registered office on its incorporation record (${AIC.registeredOffice}). Confirm whether it has moved, or call it an operating address.`, o.at);
    },
  },
  {
    id: "aic-objects",
    law: "ENTITY",
    entity: "delta",
    title: "Purpose within AIC's objects",
    reference: "MoA cl. 3A and 3B (objects: setting up and running the Atal Incubation Centre for technology startups); Companies Act, 2013 s.8(1)",
    severity: "important",
    appliesWhen: "AIC delta contracts",
    checks:
      "Flags wording outside a Section 8 company's purpose (trading in goods or securities, real estate, money-lending, political activity, public deposits). Otherwise passes when the contract concerns startups, incubation, innovation or mentoring, or is an operating contract (staff, premises, services, confidentiality). Warns when it finds none of these.",
    applies: isAic,
    recommendation:
      "Make sure the contract furthers AIC's objects: incubating and supporting innovative startups in India, with Atal Innovation Mission. Anything else needs a clear link to those objects, or should sit with another entity.",
    evaluate: (c) => {
      const outside = affirmative(c.doc, OUTSIDE_OBJECTS);
      if (outside) return warn("Part of this contract may fall outside AIC's objects. A Section 8 company may act only to further the objects in its MoA.", outside);
      const inScope = c.doc.find(IN_OBJECTS);
      if (inScope) return pass("The contract concerns startups, incubation or innovation, which are AIC's objects.", inScope);
      if (["employment", "lease", "service", "consultancy", "nda"].includes(c.contractType))
        return pass("An operating contract (staff, premises, services or confidentiality). MoA cl. 3B lets AIC hire staff, keep offices and engage services to further its objects.");
      return warn("The contract does not mention startups, incubation or innovation. Confirm how it furthers AIC's objects before signing.");
    },
  },
  {
    id: "aic-territory",
    law: "ENTITY",
    entity: "delta",
    title: "Activities within India",
    reference: "MoA cl. 4: the objects of the company extend to the territory of India",
    severity: "important",
    appliesWhen: "AIC delta contracts with activities outside India",
    checks:
      "Runs when the contract mentions operations, programmes or offices outside India, and warns: AIC's objects extend to India only.",
    applies: (c) => isAic(c) && !!affirmative(c.doc, OUTSIDE_INDIA),
    recommendation: "Keep AIC's activities under this contract within India, or have them carried out by an entity whose objects allow it.",
    evaluate: (c) => warn("The contract mentions activities outside India. AIC's objects extend to the territory of India only.", affirmative(c.doc, OUTSIDE_INDIA)),
  },
  {
    id: "aic-no-profit-to-members",
    law: "ENTITY",
    entity: "delta",
    title: "No profit or benefit to AIC's members",
    reference: "MoA cl. 5: income applied only to the objects; no dividend, bonus or profit to members; members paid only expenses, reasonable interest or rent, or for services actually rendered. Companies Act, 2013 s.8(1)(c)",
    severity: "important",
    appliesWhen: "AIC delta contracts",
    checks:
      "Warns when the contract distributes profit or surplus to members, shareholders or directors (not to startups or investees), or pays one of AIC's directors. Passes when it finds neither.",
    applies: isAic,
    recommendation:
      "Remove any dividend, profit share or benefit to AIC's members or directors. A payment to a member is allowed only as out-of-pocket expenses, reasonable interest or rent, or pay for services actually rendered, and should be approved by the Board.",
    evaluate: (c) => {
      const distribution = c.doc
        .findAll(/dividend|distribut(?:e|ion) of (?:its |the )?(?:profits?|surplus)|share (?:in|of) (?:the )?profits?|profit[- ]shar/i, 20)
        .find((m) => /member|shareholder|director|promoter/i.test(m.quote) && !/investee|start-?up|incubatee|portfolio/i.test(m.quote));
      if (distribution) return warn("The contract mentions distributing profit or surplus to members or directors, which AIC's MoA forbids.", distribution);
      const toDirector = c.doc
        .findAll(new RegExp(AIC.directors.map((d) => d.split(" (")[0]).join("|"), "i"), 20)
        .find((m) => /remunerat|fees?\b|honorari|salary|consideration|payable|paid|compensation|rent\b|interest\b/i.test(m.quote));
      if (toDirector)
        return warn("The contract pays one of AIC's directors and members. MoA cl. 5 allows this only for expenses, reasonable interest or rent, or services actually rendered.", toDirector);
      return pass("No dividend, profit share or payment to AIC's members or directors was found.");
    },
  },
  {
    id: "aic-equity",
    law: "ENTITY",
    entity: "delta",
    title: "Shares or convertibles taken by AIC",
    reference: `MoA cl. 3B(v): surplus funds may be invested only as listed in s.11(5) of the Income-tax Act${TAX_NOTE}; see also s.13(1)(d)`,
    severity: "important",
    appliesWhen: "AIC delta contracts where it takes shares, convertibles or other securities",
    checks:
      "Runs when AIC would take shares, convertibles or other securities in another company, and warns: surplus funds may be invested only in the forms in s.11(5) of the Income-tax Act.",
    applies: (c) => isAic(c) && !!equityTaken(c.doc),
    recommendation:
      "Before signing, confirm with finance and the tax adviser how AIC can hold these securities: which funds pay for them (e.g. a grant whose terms allow equity), whether they are taken as consideration for incubation services, and how they affect AIC's income-tax exemption.",
    evaluate: (c) =>
      warn(
        "AIC would take shares or convertible instruments in another company. Its MoA requires surplus funds to be invested only in the forms listed in s.11(5) of the Income-tax Act, which do not include shares of a private company.",
        equityTaken(c.doc)
      ),
  },
  {
    id: "aic-common-seal",
    law: "ENTITY",
    entity: "delta",
    title: "Use of AIC's common seal",
    reference: "AoA art. 37: seal affixed only under a Board (or authorised committee) resolution, in the presence of two directors and the secretary or a Board-appointed person, who all sign",
    severity: "important",
    appliesWhen: "AIC delta contracts executed under its common seal",
    checks:
      "Runs when the contract is executed under AIC's seal. Passes when it refers to a Board resolution or two directors being present; warns otherwise.",
    applies: (c) => isAic(c) && c.doc.has(/common seal|seal of (?:the )?(?:aic|company|foundation)|under (?:its|the) seal/i),
    recommendation: "Record the Board resolution authorising the seal, and have two directors and the secretary (or the Board's appointee) sign where it is affixed.",
    evaluate: (c) => {
      const auth = c.doc.find(/resolution (?:of|passed by) (?:the|its) board|board resolution|in the presence of (?:two|2) directors/i);
      return auth
        ? pass("Execution under seal refers to the Board's authority.", auth)
        : warn("The contract is to be executed under AIC's common seal without referring to a Board resolution. AoA art. 37 requires one, with two directors and the secretary present and signing.", c.doc.find(/common seal|seal of (?:the )?(?:aic|company|foundation)|under (?:its|the) seal/i));
    },
  },
  {
    id: "aic-signatory",
    law: "ENTITY",
    entity: "delta",
    title: "Authority of AIC's signatory",
    reference: "Companies Act, 2013 s.179 (powers of the Board); AoA art. 30 (delegation to committees) and art. 35 (CEO, manager and other officers appointed by the Board)",
    severity: "confirm",
    appliesWhen: "AIC delta contracts",
    checks:
      "Passes when the contract names an authorised signatory, a Board resolution, a power of attorney or other authority to sign; warns when it does not.",
    applies: isAic,
    recommendation: "Name AIC's signatory and their authority (Board resolution or delegation of powers), and keep a copy of the resolution with the signed contract.",
    evaluate: (c) => {
      const auth = c.doc.find(/authori[sz]ed signatory|duly authori[sz]ed|board resolution|resolution (?:of|passed by) (?:the|its) board|power of attorney|authority to (?:sign|execute)/i);
      return auth
        ? pass("The signatory's authority is stated.", auth)
        : warn("The contract does not say who signs for AIC or under what authority. Its Board acts or delegates (AoA art. 30 and 35), so cite the resolution or delegation.");
    },
  },
  {
    id: "aic-aim-grant",
    law: "ENTITY",
    entity: "delta",
    title: "Atal Innovation Mission grant funds",
    reference: "MoA cl. 3A and 3B(i) (AIC as Atal Innovation Mission's SPV); General Financial Rules, 2017 r.238 (utilisation certificates for grants-in-aid, Form GFR 12-A)",
    severity: "important",
    appliesWhen: "AIC delta contracts that spend or report on Atal Innovation Mission grant funds",
    checks:
      "Runs when Atal Innovation Mission or NITI Aayog grant funds are involved. Passes when the contract provides for utilisation certificates or expenditure statements; warns when it does not.",
    applies: (c) => isAic(c) && c.doc.has(/(?:atal innovation mission|niti aayog|\baim\b)[^.]{0,120}(?:grant|fund|sanction|support)|(?:grant|fund|sanction)[^.]{0,120}(?:atal innovation mission|niti aayog)/i),
    recommendation:
      "Link spending to the Atal Innovation Mission sanction and budget heads, and require the records AIC needs for its utilisation certificate and audited statement of expenditure.",
    evaluate: (c) => {
      const hit = c.doc.find(/utili[sz]ation certificate|gfr|general financial rules|audited statement of (?:accounts|expenditure)|statement of expenditure/i);
      return hit
        ? pass("The contract provides for utilisation or expenditure reporting.", hit)
        : warn("Atal Innovation Mission funds are involved but the contract does not provide for the utilisation and expenditure records AIC must give the Mission.");
    },
  },
  {
    id: "aic-open-to-all",
    law: "ENTITY",
    entity: "delta",
    title: "Benefits open to all",
    reference: "AoA art. 39: programmes and projects benefit all persons irrespective of caste, creed or religion",
    severity: "important",
    appliesWhen: "AIC delta contracts that restrict who can benefit by caste, creed or religion",
    checks:
      "Runs when the contract limits who can benefit by caste, creed or religion, and flags it.",
    applies: (c) => isAic(c) && c.doc.has(RESTRICTED),
    recommendation: "Remove eligibility conditions based on caste, creed or religion.",
    evaluate: (c) => issue("Eligibility is limited by caste, creed or religion. AIC's Articles require its programmes to be open to all.", c.doc.find(RESTRICTED)),
  },
];

// A sentence that rules something out ("shall not", "nothing in this
// agreement shall be construed as a joint venture") or defines a term
// ("Government official" means ... political party official) is not the
// contract doing that thing.
const NEGATED = /\b(?:shall|will|must|may|does|do|is|are|should) not\b|\bnot to\b|\bnothing\b|\bneither\b|\bnor\b|\bprohibit|\brefrain|\bin no event\b|["“”'‘’][^"“”'‘’]{1,60}["“”'‘’]\s*(?:means|shall mean|includes|refers to)/i;

// First passage that says the contract does something, skipping negations
// and definitions.
export function affirmative(doc: DocText, pattern: RegExp): Located | null {
  return doc.findAll(pattern, 50).find((m) => !NEGATED.test(m.quote)) ?? null;
}

export const IN_OBJECTS =
  /incubat|\bstart-?ups?\b|innovat|entrepreneur|atal innovation mission|niti aayog|mentor|accelerat|capacity building|intellectual property|lab(?:oratory)? facilit|co-?working|founders?\b/i;
export const OUTSIDE_OBJECTS =
  /\btrading (?:in|of) (?:goods|commodities|securities)|\bsale of goods\b|real estate development|money[- ]?lending|\blend(?:ing)? (?:money|funds) to\b|political (?:party|campaign|activit)|election campaign|chit fund|accept(?:ing|ance of)? (?:public )?deposits from (?:the )?public/i;
export const OUTSIDE_INDIA =
  /\boutside (?:the territory of )?india\b|\boverseas (?:operations|programmes?|programs?|offices?|entit(?:y|ies)|activit(?:y|ies))|\b(?:operations|activities|programmes?|programs?|office) (?:abroad|outside india)/i;
export const RESTRICTED = /(?:only|exclusively|restricted to|limited to)[^.;]{0,60}\b(?:hindus?|muslims?|christians?|sikhs?|jains?|buddhists?|parsis?|caste|religio|creed)/i;
export const OTHER_STATE =
  /andhra|arunachal|assam|bihar|chhattisgarh|goa|gujarat|haryana|himachal|jharkhand|kerala|madhya|maharashtra|mumbai|manipur|meghalaya|mizoram|nagaland|odisha|punjab|rajasthan|sikkim|tamil|chennai|telangana|hyderabad|tripura|uttar|uttarakhand|bengal|kolkata|delhi|gurugram|gurgaon|noida|jammu|ladakh|puducherry|chandigarh/i;

function describedAs(c: RuleContext): { ok: boolean; as: string; at: Located } | null {
  const all = mentions(c.doc);
  for (const m of all) {
    const window = c.doc.flat.slice(m.end, m.end + 300);
    const cut = window.search(/\b(?:and|between)\b\s+[A-Z]/);
    const near = cut > 0 ? window.slice(0, cut) : window;
    if (/section\s*8|not[- ]for[- ]profit company/i.test(near)) return { ok: true, as: "a Section 8 company", at: c.doc.sentenceAt(m.start) };
    const wrong = /(?:a )?(?:society|trust)\s+registered|companies act,?\s*1956|private limited company|public limited company/i.exec(near);
    if (wrong) return { ok: false, as: `"${wrong[0].trim()}"`, at: c.doc.sentenceAt(m.end + wrong.index) };
  }
  return null;
}

type IdCheck = { kind: "CIN" | "PAN" | "TAN"; value: string; expected: string; ok: boolean; at: Located };

function aicIdentifiers(c: RuleContext): IdCheck[] {
  const all = mentions(c.doc);
  const out: IdCheck[] = [];
  const kinds: [IdCheck["kind"], RegExp, string | undefined][] = [
    ["CIN", CIN_RE, AIC.cin],
    ["PAN", PAN_RE, AIC.pan],
    ["TAN", TAN_RE, AIC.tan],
  ];
  for (const [kind, re, expected] of kinds) {
    if (!expected) continue;
    for (const id of idsIn(c.doc, re)) {
      if (id.value === expected) out.push({ kind, value: id.value, expected, ok: true, at: id.at });
      else if (belongsToAic(c.doc, all, id.index)) out.push({ kind, value: id.value, expected, ok: false, at: id.at });
    }
  }
  return out;
}

function officeStated(c: RuleContext): { window: string; at: Located } | null {
  for (const m of mentions(c.doc)) {
    const window = c.doc.flat.slice(m.end, m.end + 400);
    const office = /registered (?:office|address)|having its (?:registered )?office|office at|address(?:ed)? at/i.exec(window);
    if (!office) continue;
    const rest = window.slice(office.index, office.index + 220);
    if (OTHER_ORG.test(window.slice(0, office.index))) continue;
    return { window: rest, at: c.doc.sentenceAt(m.end + office.index) };
  }
  return null;
}

function equityTaken(doc: DocText): Located | null {
  return (
    doc
      .findAll(
        /(?:subscri(?:be|ption)|acquir(?:e|ing)|acquisition|invest(?:ment)?|allot(?:ment)?|issue)[^.]{0,120}(?:equity shares|equity stake|preference shares|\bccps\b|\bccds?\b|compulsorily convertible|convertible notes?|\bsafe\b|debentures)|equity (?:stake|holding)|in (?:exchange|lieu) (?:for|of)[^.]{0,60}(?:equity|shares)/i,
        20
      )
      .find((m) => /\baic\b|incubator|n-?core|the foundation/i.test(m.quote)) ?? null
  );
}
