import type { DocText, Located } from "../../text/locate";
import { ENTITY_PROFILES } from "../../contracts/entity-profiles";
import { affirmative, OTHER_ORG, OTHER_STATE, OUTSIDE_INDIA, OUTSIDE_OBJECTS } from "./aic";
import type { LegalRule, RuleContext, RuleOutcome } from "./rules";

// Checks for contracts signed by The Nudge Institute (formerly Nudge LifeSkills
// Foundation), read from its Memorandum (MoA) and Articles (AoA) as amended at
// the EGM of 11 April 2019. They apply to every The/Nudge contract. Each rule
// cites the clause it comes from; nothing here goes beyond those documents and
// the Companies Act, 2013. Income-tax sections are cited from the 1961 Act,
// which the Income-tax Act, 2025 replaced from 1 April 2026.

const NUDGE = ENTITY_PROFILES.nudge!;
const TAX_NOTE = " (Income-tax Act, 1961 numbering; the Income-tax Act, 2025 applies from 1 April 2026)";
const FIRST_DIRECTORS = NUDGE.directors.map((d) => d.split(" (")[0]); // Atul Satija, Gagandeep

const pass = (detail: string, evidence?: Located | null): RuleOutcome => ({ status: "pass", detail, evidence });
const issue = (detail: string, evidence?: Located | null): RuleOutcome => ({ status: "issue", detail, evidence });
const warn = (detail: string, evidence?: Located | null): RuleOutcome => ({ status: "warning", detail, evidence });

const isNudge = (c: RuleContext) => c.entity === "nudge";

// Every way a contract names the company: the current name, the former name,
// and versions that are neither.
const NAME_RE =
  /\b(?:the\s+)?nudge\s+(?:life\s*skills\s+foundation|institute|foundation)\b(?:\s*,?\s*(?:a\s+)?(?:private|pvt\.?)?\s*(?:limited|ltd\.?)\b)?/gi;
const CURRENT = "the nudge institute";
const FORMER = "nudge lifeskills foundation";
const normalise = (s: string) => s.toLowerCase().replace(/life\s*skills/, "lifeskills").replace(/\s+/g, " ").replace(/\.$/, "").trim();

type Mention = { start: number; end: number; text: string };

function mentions(doc: DocText): Mention[] {
  const out: Mention[] = [];
  const re = new RegExp(NAME_RE.source, "gi");
  let m: RegExpExecArray | null;
  while ((m = re.exec(doc.flat)) && out.length < 200) out.push({ start: m.index, end: m.index + m[0].length, text: m[0] });
  return out;
}

// The company as the subject of a sentence: its name, or how contracts
// usually define it.
const SELF = /(?:the nudge institute|nudge lifeskills foundation|nudge life skills foundation|\bnudge\b|\btni\b|the institute|the foundation)/i.source;

// How a contract describes the company's legal form, near its name.
function describedAs(c: RuleContext): { ok: boolean; as: string; at: Located } | null {
  for (const m of mentions(c.doc)) {
    const window = c.doc.flat.slice(m.end, m.end + 300);
    const cut = window.search(/\b(?:and|between)\b\s+[A-Z]/);
    const near = cut > 0 ? window.slice(0, cut) : window;
    if (/section\s*8|not[- ]for[- ]profit company|limited by guarantee/i.test(near)) return { ok: true, as: "a Section 8 company", at: c.doc.sentenceAt(m.start) };
    const wrong = /(?:a )?(?:society|trust)\s+registered|companies act,?\s*1956|public limited company|limited by shares|having (?:a )?share capital/i.exec(near);
    if (wrong) return { ok: false, as: `"${wrong[0].trim()}"`, at: c.doc.sentenceAt(m.end + wrong.index) };
  }
  return null;
}

function officeStated(c: RuleContext): { window: string; at: Located } | null {
  for (const m of mentions(c.doc)) {
    const window = c.doc.flat.slice(m.end, m.end + 400);
    const office = /registered (?:office|address)|having its (?:registered )?office/i.exec(window);
    if (!office) continue;
    if (OTHER_ORG.test(window.slice(0, office.index))) continue;
    return { window: window.slice(office.index, office.index + 220), at: c.doc.sentenceAt(m.end + office.index) };
  }
  return null;
}

// What The/Nudge exists to do (MoA cl. 3A), as words a contract would use.
const IN_OBJECTS =
  /povert|livelihood|\bskill|vocational|employability|job (?:placement|linkage)|educat|literacy|\bwomen\b|gender|empower|human rights|malnutrition|hunger|child labour|affordable housing|medical relief|healthcare|incubat|accelerator|capacity building|entrepreneur|social impact|impact (?:assessment|monitoring|evaluation|investing|measurement)|monitoring and evaluation|social (?:enterprise|sector|business)|development sector|sustainab|environmental|climate|natural resource|water (?:conservation|security|management)|renewable energy|disaster|calamit|\brural\b|tribal|farmer|weaker sections|low-income|underserved|marginali[sz]ed|social[- ]sector research/i;

const PROFIT_SHARE =
  /revenue[- ]shar|profit[- ]shar|share (?:of|in) (?:the )?(?:net |gross )?(?:profits?|revenues?|surplus)|\d+(?:\.\d+)?\s?(?:%|per ?cent) (?:commission|margin|mark-?up)|(?:commission|margin|mark-?up) of \d/i;
const ISSUE_SECURITIES = new RegExp(`${SELF}[^.]{0,80}(?:shall|will|agrees? to|undertakes? to)\\s+(?:issue|allot)[^.]{0,80}(?:shares|equity|securities|debentures|convertible)`, "i");
const INVESTS =
  /(?:subscri(?:be|ption)|acquir(?:e|ing)|acquisition|invest(?:ment)?)[^.]{0,120}(?:equity shares|equity stake|preference shares|\bccps\b|\bccds?\b|compulsorily convertible|convertible notes?|debentures)|joint venture|\bsubsidiary\b|special purpose vehicle/i;
const BORROWS =
  /\b(?:loan|borrow(?:ing|s)?)\b[^.]{0,80}(?:to|by|from) (?:the nudge institute|\bnudge\b|tni|the institute|the foundation)|(?:the nudge institute|\bnudge\b|tni|the institute|the foundation)[^.]{0,80}\b(?:borrow|take a loan|avail (?:a )?loan)|\b(?:bank|corporate) guarantee\b|\b(?:create|creation of) (?:a |any )?(?:charge|mortgage|pledge|hypothecation|security interest)\b|\bhypothecat/i;
const BRAND_USE =
  /(?:use|usage|licen[cs]e|display|reproduce|depict)[^.]{0,80}(?:name|logo|brand|trade ?marks?|\bmarks\b|images?|photographs?)[^.]{0,60}(?:nudge|the institute|tni|the foundation)|(?:nudge|the institute|tni|the foundation)[^.]{0,40}(?:'s|s')?\s*(?:name|logo|brand|trade ?marks?|marks)[^.]{0,80}(?:use|usage|licen[cs]e|display|reproduce)/i;
const BRAND_APPROVAL = /prior (?:written )?(?:consent|approval)|written (?:consent|approval) of (?:the nudge institute|tni|the institute|the foundation)/i;
const GIVES_MONEY = new RegExp(`${SELF}[^.]{0,60}(?:shall|will|agrees? to)\\s+(?:disburse|donate|release|transfer|provide (?:a )?(?:grant|funding|financial support|donation))`, "i");

export const NUDGE_RULES: LegalRule[] = [
  {
    id: "nudge-legal-name",
    law: "ENTITY",
    entity: "nudge",
    title: "The Nudge Institute's registered name",
    reference: "MoA cl. 1 (as Nudge LifeSkills Foundation, amended 11 April 2019); renamed The Nudge Institute",
    severity: "important",
    appliesWhen: "The/Nudge contracts",
    checks:
      'Finds every way the contract names the company. Passes when it uses "The Nudge Institute". Warns when it uses only the former name "Nudge LifeSkills Foundation", only a short or brand name, or no name at all. Flags names that are neither, such as "Nudge Foundation" or one ending "Private Limited".',
    applies: isNudge,
    recommendation: `Name the company "${NUDGE.legalName}" in the parties clause and signature block, adding "(formerly Nudge LifeSkills Foundation)" where records still carry the old name.`,
    evaluate: (c) => {
      const all = mentions(c.doc);
      const wrong = all.find((m) => {
        const n = normalise(m.text);
        return n !== CURRENT && n !== "nudge institute" && n !== FORMER && n !== "the nudge lifeskills foundation";
      });
      if (wrong) {
        const why = /limited|ltd|pvt|private/i.test(wrong.text) ? "it adds \"Limited\" or \"Private\", which the registered name does not have" : "it is neither the current nor the former registered name";
        return issue(`The company is named "${wrong.text.replace(/\s+/g, " ").trim()}": ${why}. The registered name is "${NUDGE.legalName}" (formerly Nudge LifeSkills Foundation).`, c.doc.sentenceAt(wrong.start));
      }
      const current = all.find((m) => /institute/i.test(m.text));
      if (current) return pass(`The company is named by its registered name, ${NUDGE.legalName}.`, c.doc.sentenceAt(current.start));
      if (all.length) return warn(`The contract uses only the former name, Nudge LifeSkills Foundation. Use "${NUDGE.legalName}" (formerly Nudge LifeSkills Foundation).`, c.doc.sentenceAt(all[0].start));
      const brand = c.doc.find(/the\/nudge|\bnudge\b/i);
      if (brand) return warn(`The contract refers to the company only by a short or brand name. State its registered name, ${NUDGE.legalName}, in the parties clause.`, brand);
      return warn(`The contract does not name ${NUDGE.legalName}. Check that the right entity is a party.`);
    },
  },
  {
    id: "nudge-description",
    law: "ENTITY",
    entity: "nudge",
    title: "The Nudge Institute described as a Section 8 company",
    reference: "MoA heading: incorporated under s.8 of the Companies Act, 2013, limited by guarantee and not having share capital; AoA art. 4",
    severity: "important",
    appliesWhen: "The/Nudge contracts that describe its legal form",
    checks:
      "Looks at how the contract describes the company right after its name. Passes for a Section 8, not-for-profit or guarantee company. Flags a trust, society, a company under the 1956 Act, a public limited company, or one limited by shares or with share capital.",
    applies: (c) => isNudge(c) && !!describedAs(c),
    recommendation: "Describe the company as incorporated under section 8 of the Companies Act, 2013 (not for profit, limited by guarantee), not as a trust, society or company with share capital.",
    evaluate: (c) => {
      const d = describedAs(c)!;
      return d.ok
        ? pass("The company is described as a Section 8 company under the Companies Act, 2013.", d.at)
        : issue(`The company is described as ${d.as}, but it is a Section 8 company limited by guarantee, with no share capital.`, d.at);
    },
  },
  {
    id: "nudge-registered-office",
    law: "ENTITY",
    entity: "nudge",
    title: "The Nudge Institute's registered office",
    reference: "MoA cl. 2: the registered office is in the State of Haryana",
    severity: "confirm",
    appliesWhen: "The/Nudge contracts that give its registered office",
    checks:
      "When the contract gives the company's registered office, passes if it is in Haryana and flags it if it names another state. The full address is not in the MoA, so the tool checks the state only.",
    applies: (c) => isNudge(c) && !!officeStated(c),
    recommendation: "Give the registered office in Haryana as on the company's records, or label any other address as an operating or correspondence address.",
    evaluate: (c) => {
      const o = officeStated(c)!;
      if (/haryana|gurugram|gurgaon|panchkula|faridabad|sonipat|karnal|ambala|hisar|rohtak/i.test(o.window)) return pass("The registered office is given in Haryana, as in the MoA.", o.at);
      if (OTHER_STATE.test(o.window)) return issue("The registered office is given outside Haryana. The MoA places it in Haryana; call any other address an operating address.", o.at);
      return warn("A registered office is given but the state is unclear. The MoA places it in Haryana.", o.at);
    },
  },
  {
    id: "nudge-objects",
    law: "ENTITY",
    entity: "nudge",
    title: "Purpose within The Nudge Institute's objects",
    reference: "MoA cl. 3A(a) to (c) (poverty alleviation, livelihoods and skills, development-sector capacity building) and 3B; Companies Act, 2013 s.8(1)",
    severity: "important",
    appliesWhen: "The/Nudge contracts",
    checks:
      "Flags wording outside a Section 8 company's purpose (trading in goods or securities, real estate, money-lending, political activity, public deposits). Otherwise passes when the contract concerns poverty alleviation, livelihoods, skills, education, women's empowerment, incubation, capacity building, impact monitoring, social-sector research or similar objects (words such as \"grant\" or \"impact\" alone do not count), or is an operating contract (staff, premises, services, confidentiality). Warns when it can find none of these.",
    applies: isNudge,
    recommendation:
      "Make sure the contract furthers the objects in MoA clause 3A: poverty alleviation, livelihoods, skills and education for weaker sections, and building the development sector. Anything else needs a clear link to those objects.",
    evaluate: (c) => {
      const outside = affirmative(c.doc, OUTSIDE_OBJECTS);
      if (outside) return warn("Part of this contract may fall outside the company's objects. A Section 8 company may act only to further the objects in its MoA.", outside);
      // prefer the purpose or programme clause over, say, a counterparty's name
      const hits = c.doc.findAll(IN_OBJECTS, 20);
      const inScope = hits.find((h) => /purpose|scope|objective|programme|\bprogram\b|project|activit/i.test(h.quote) && !/ between /i.test(h.quote)) ?? hits[0];
      if (inScope) return pass("The contract concerns the company's objects (MoA cl. 3A).", inScope);
      if (["employment", "lease", "service", "consultancy", "nda"].includes(c.contractType))
        return pass("An operating contract (staff, premises, services or confidentiality). MoA cl. 3B lets the company hire staff, keep offices and engage service providers to further its objects.");
      return warn("The contract does not say how it furthers the company's objects. Confirm the link to MoA clause 3A before signing.");
    },
  },
  {
    id: "nudge-territory",
    law: "ENTITY",
    entity: "nudge",
    title: "Activities within India",
    reference: "MoA cl. 4: the objects of the company extend to the territory of India; cl. 3B(15): contracts with Indian or foreign parties to carry out its objects in India",
    severity: "important",
    appliesWhen: "The/Nudge contracts with activities outside India",
    checks: "Runs when the contract mentions operations, programmes or offices outside India, and warns. A foreign counterparty alone is fine: the MoA allows contracts with foreign parties for work done in India.",
    applies: (c) => isNudge(c) && !!affirmative(c.doc, OUTSIDE_INDIA),
    recommendation: "Keep the company's activities under this contract within India, or have them carried out by an entity whose objects allow it.",
    evaluate: (c) => warn("The contract mentions activities outside India. The company's objects extend to the territory of India only.", affirmative(c.doc, OUTSIDE_INDIA)),
  },
  {
    id: "nudge-not-commercial",
    law: "ENTITY",
    entity: "nudge",
    title: "Not carried out on a commercial basis",
    reference: "MoA cl. 3A: none of the objects will be carried out on a commercial basis; cl. 3B(13): activities purely charitable, not motivated by profit",
    severity: "important",
    appliesWhen: "The/Nudge contracts",
    checks:
      "Warns when the contract gives the company a share of profits or revenue, or a percentage commission, margin or mark-up. Fees are allowed (MoA cl. 3B(2)); the warning is about profit-seeking terms. Passes when none is found.",
    applies: isNudge,
    recommendation: "Replace profit or revenue sharing, commissions and mark-ups with cost-based fees or grants, and check the income-tax position with finance before signing.",
    evaluate: (c) => {
      const hit = affirmative(c.doc, PROFIT_SHARE);
      return hit
        ? warn("The contract has a profit or revenue share, commission, margin or mark-up. The MoA says none of the company's objects is carried out on a commercial basis.", hit)
        : pass("No profit or revenue sharing, commission or mark-up was found.");
    },
  },
  {
    id: "nudge-no-profit-to-members",
    law: "ENTITY",
    entity: "nudge",
    title: "No profit or benefit to The Nudge Institute's members",
    reference: "MoA cl. 5: income applied only to the objects; no dividend, bonus or profit to members; members paid only expenses, reasonable interest or rent, or prudent pay for services actually rendered. Companies Act, 2013 s.8(1)(c)",
    severity: "important",
    appliesWhen: "The/Nudge contracts",
    checks: `Warns when the contract distributes profit or surplus to members, shareholders or directors, or pays one of the first directors (${FIRST_DIRECTORS.join(" or ")}). Passes when it finds neither.`,
    applies: isNudge,
    recommendation:
      "Remove any dividend, profit share or benefit to the company's members or directors. A payment to a member is allowed only as out-of-pocket expenses, reasonable interest or rent, or prudent pay for services actually rendered, approved by the Board.",
    evaluate: (c) => {
      const distribution = c.doc
        .findAll(/dividend|distribut(?:e|ion) of (?:its |the )?(?:profits?|surplus)|share (?:in|of) (?:the )?profits?|profit[- ]shar/i, 20)
        .find((m) => /member|shareholder|director|promoter/i.test(m.quote));
      if (distribution) return warn("The contract mentions distributing profit or surplus to members or directors, which the MoA forbids.", distribution);
      const toDirector = c.doc
        .findAll(new RegExp(FIRST_DIRECTORS.join("|"), "i"), 20)
        .find((m) => /remunerat|fees?\b|honorari|salary|consideration|payable|paid|compensation|rent\b|interest\b/i.test(m.quote));
      if (toDirector) return warn("The contract pays one of the company's first directors. MoA cl. 5 allows this only for expenses, reasonable interest or rent, or services actually rendered.", toDirector);
      return pass("No dividend, profit share or payment to the company's members or directors was found.");
    },
  },
  {
    id: "nudge-no-share-capital",
    law: "ENTITY",
    entity: "nudge",
    title: "No shares to issue",
    reference: "MoA heading and cl. 7 to 8 (limited by guarantee, no share capital); AoA art. 4(ii) (no invitation to the public to subscribe for securities) and art. 27(iii)(e) (issue of securities needs the first directors' consent)",
    severity: "important",
    appliesWhen: "The/Nudge contracts in which the company would issue or allot shares or securities",
    checks: "Runs when the contract has the company issue or allot shares, equity, securities, debentures or convertibles, and flags it: the company has no share capital.",
    applies: (c) => isNudge(c) && !!affirmative(c.doc, ISSUE_SECURITIES),
    recommendation: "Remove the obligation to issue shares or securities. The company is limited by guarantee and has no share capital; any other security needs the first directors' consent under AoA art. 27(iii)(e).",
    evaluate: (c) => issue("The contract has the company issue or allot shares or securities. It is limited by guarantee and has no share capital.", affirmative(c.doc, ISSUE_SECURITIES)),
  },
  {
    id: "nudge-investments",
    law: "ENTITY",
    entity: "nudge",
    title: "Investments, joint ventures and subsidiaries",
    reference: `MoA cl. 3B(16) (invest or form joint ventures only with entities with similar objectives) and 3B(12) (surplus funds only as in s.11(5) of the Income-tax Act${TAX_NOTE}); AoA art. 27(iii)(f) and (i) (first directors' consent)`,
    severity: "important",
    appliesWhen: "The/Nudge contracts that take shares or convertibles, or set up a joint venture, subsidiary or special purpose vehicle",
    checks: "Runs when the contract involves taking equity or convertibles, a joint venture, a subsidiary or a special purpose vehicle, and warns: these need similar objectives, the first directors' consent, and a tax check.",
    applies: (c) => isNudge(c) && !!affirmative(c.doc, INVESTS),
    recommendation:
      "Confirm the other entity has objectives similar to the company's, record the first directors' affirmative vote or written consent (AoA art. 27(iii)), and check with finance how the investment fits s.11(5) and the company's income-tax exemption.",
    evaluate: (c) =>
      warn(
        "The contract involves an investment, joint venture or subsidiary. The MoA allows these only with entities with similar objectives, and the AoA needs the first directors' consent.",
        affirmative(c.doc, INVESTS)
      ),
  },
  {
    id: "nudge-borrowing",
    law: "ENTITY",
    entity: "nudge",
    title: "Borrowing, guarantees and charges",
    reference: "AoA art. 27(iii)(f) (borrowing or creating a charge on assets) and (m) (indebtedness of ₹10 lakh or more outside the budget) need the first directors' consent",
    severity: "important",
    appliesWhen: "The/Nudge contracts where it borrows, gives a bank or corporate guarantee, or creates a charge, mortgage or pledge",
    checks: "Runs when the company borrows, gives a bank or corporate guarantee, or creates a charge, mortgage, pledge or hypothecation, and warns that the first directors must consent.",
    applies: (c) => isNudge(c) && !!affirmative(c.doc, BORROWS),
    recommendation: `Record the affirmative vote or written consent of the first directors (${FIRST_DIRECTORS.join(" and ")}) before signing, and check the amount against the approved budget.`,
    evaluate: (c) => warn("The company would borrow, give a guarantee or create a charge. AoA art. 27(iii) needs the first directors' consent for this.", affirmative(c.doc, BORROWS)),
  },
  {
    id: "nudge-brand-use",
    law: "ENTITY",
    entity: "nudge",
    title: "Use of The Nudge Institute's name and logo",
    reference: "AoA art. 27(iii)(p): licensing or use of the company's brands, images, marks, patents or logo needs the first directors' consent",
    severity: "important",
    appliesWhen: "The/Nudge contracts that let the other party use its name, logo, marks or images",
    checks:
      "Runs when the contract lets the other party use the company's name, logo, brand, marks or images. Passes when each use needs the company's prior written approval (record the first directors' consent when giving it); warns when the right is given outright.",
    applies: (c) => isNudge(c) && c.doc.has(BRAND_USE),
    recommendation: `Make any use of the company's name, logo or images subject to its prior written approval, and record the first directors' consent (${FIRST_DIRECTORS.join(" and ")}) for the licence.`,
    evaluate: (c) => {
      const use = c.doc.find(BRAND_USE)!;
      return BRAND_APPROVAL.test(use.quote)
        ? pass("Use of the company's name or logo needs its prior written approval. Record the first directors' consent when it is given (AoA art. 27(iii)(p)).", use)
        : warn("The other party may use the company's name, logo or images without case-by-case approval. AoA art. 27(iii)(p) needs the first directors' consent to license the brand.", use);
    },
  },
  {
    id: "nudge-related-party",
    law: "ENTITY",
    entity: "nudge",
    title: "Related party contracts",
    reference: "AoA art. 27(iii)(h) (related party contracts need the first directors' consent); Companies Act, 2013 s.188",
    severity: "important",
    appliesWhen: "The/Nudge contracts that mention a related party, or name a first director as or for the other party",
    checks: `Runs when the contract mentions a related party, or names a first director (${FIRST_DIRECTORS.join(" or ")}) in the opening parties section without naming the company in the same sentence, and warns.`,
    applies: (c) => isNudge(c) && !!relatedParty(c),
    recommendation: "Confirm whether this is a related party transaction. If it is, record the first directors' consent and follow s.188 of the Companies Act, 2013 (Board approval and disclosure).",
    evaluate: (c) => warn("This may be a related party contract. AoA art. 27(iii)(h) needs the first directors' consent, and s.188 of the Companies Act applies.", relatedParty(c)),
  },
  {
    id: "nudge-grants-given",
    law: "ENTITY",
    entity: "nudge",
    title: "Grants and donations given by The Nudge Institute",
    reference: "MoA cl. 3B(18): donations to charitable, public, private or educational entities only to further the company's main objects, subject to the Companies Act and other laws",
    severity: "important",
    appliesWhen: "The/Nudge contracts in which the company disburses, donates or grants money",
    checks: "Runs when the company disburses, donates or grants money. Passes when the contract ties the money to the company's objects; warns when it does not say what the money furthers.",
    applies: (c) => isNudge(c) && c.doc.has(GIVES_MONEY),
    recommendation: "State the purpose of the grant and how it furthers the company's main objects (MoA cl. 3A), and require reporting on its use.",
    evaluate: (c) => {
      const give = c.doc.find(GIVES_MONEY)!;
      const purpose = IN_OBJECTS.test(give.quote) ? give : (c.doc.findAll(IN_OBJECTS, 20).find((h) => !/ between /i.test(h.quote)) ?? null);
      return purpose
        ? pass("The money given is tied to purposes within the company's objects.", purpose)
        : warn("The company gives money under this contract, but the contract does not say how it furthers the company's objects (MoA cl. 3B(18)).", give);
    },
  },
  {
    id: "nudge-common-seal",
    law: "ENTITY",
    entity: "nudge",
    title: "Use of The Nudge Institute's common seal",
    reference: "AoA art. 37: seal affixed only under a Board (or authorised committee) resolution, in the presence of two directors and the secretary or a Board-appointed person, who all sign",
    severity: "important",
    appliesWhen: "The/Nudge contracts executed under its common seal",
    checks: "Runs when the contract is executed under the company's seal. Passes when it refers to a Board resolution or two directors being present; warns otherwise.",
    applies: (c) => isNudge(c) && c.doc.has(/common seal|seal of (?:the )?(?:company|institute|foundation)|under (?:its|the) seal/i),
    recommendation: "Record the Board resolution authorising the seal, and have two directors and the secretary (or the Board's appointee) sign where it is affixed.",
    evaluate: (c) => {
      const auth = c.doc.find(/resolution (?:of|passed by) (?:the|its) board|board resolution|in the presence of (?:two|2) directors/i);
      return auth
        ? pass("Execution under seal refers to the Board's authority.", auth)
        : warn("The contract is to be executed under the company's seal without referring to a Board resolution. AoA art. 37 requires one, with two directors and the secretary present and signing.", c.doc.find(/common seal|seal of (?:the )?(?:company|institute|foundation)|under (?:its|the) seal/i));
    },
  },
  {
    id: "nudge-signatory",
    law: "ENTITY",
    entity: "nudge",
    title: "Authority of The Nudge Institute's signatory",
    reference: "Companies Act, 2013 s.179 (powers of the Board); AoA art. 30 (delegation to committees) and art. 35 (CEO, manager and other officers appointed by the Board)",
    severity: "confirm",
    appliesWhen: "The/Nudge contracts",
    checks: "Passes when the contract names an authorised signatory, a Board resolution, a power of attorney or other authority to sign; warns when it does not.",
    applies: isNudge,
    recommendation: "Name the company's signatory and their authority (Board resolution or delegation of powers), and keep a copy with the signed contract.",
    evaluate: (c) => {
      const auth = c.doc.find(/authori[sz]ed signatory|duly authori[sz]ed|board resolution|resolution (?:of|passed by) (?:the|its) board|power of attorney|authority to (?:sign|execute)/i);
      return auth
        ? pass("The signatory's authority is stated.", auth)
        : warn("The contract does not say who signs for the company or under what authority. Its Board acts or delegates (AoA art. 30 and 35), so cite the resolution or delegation.");
    },
  },
];

// A first director named in the opening parties section, in a sentence that
// does not name the company (so not signing for it), or "related party".
function relatedParty(c: RuleContext): Located | null {
  const explicit = c.doc.find(/related part(?:y|ies)/i);
  if (explicit) return explicit;
  const director = c.doc.findAll(new RegExp(FIRST_DIRECTORS.join("|"), "i"), 10).find((m) => m.match.index < 3000 && !new RegExp(SELF, "i").test(m.quote) && !/sign|director of|chair/i.test(m.quote));
  return director ?? null;
}
