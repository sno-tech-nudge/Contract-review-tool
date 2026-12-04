import type { Entity } from "./entities";

// What the tool knows about an entity's own constitution, so a review can
// check a contract against it: who the entity legally is, what it may do, and
// the limits its Memorandum (MoA) and Articles (AoA) put on it. Identifiers
// here are public: the CIN is on the MCA register and a company's PAN is
// printed on its invoices and inside its GSTIN.

export type EntityLimit = { title: string; text: string; source: string };

export type EntityProfile = {
  legalName: string;
  formerNames?: string[]; // earlier registered names, still accepted on contracts
  kind: string;
  incorporated: string;
  cin?: string; // not every entity's documents give one
  pan?: string;
  tan?: string;
  registeredOffice: string;
  registeredState: string;
  pincode?: string;
  directors: string[];
  purpose: string;
  objects: string[]; // MoA clause 3A, in short
  ancillary: string[]; // MoA clause 3B: matters that further the objects
  limits: EntityLimit[];
  sources: string; // the documents this profile was read from
};

export const ENTITY_PROFILES: Partial<Record<Entity, EntityProfile>> = {
  // the*delta runs under this company: its constitution applies to every delta contract.
  delta: {
    legalName: "AIC NCore Developmental Impact Foundation",
    kind: "Section 8 company (not for profit), limited by shares",
    incorporated: "29 May 2018, Companies Act, 2013",
    cin: "U74999KA2018NPL113520",
    pan: "AAQCA9587P",
    tan: "BLRA28426G",
    registeredOffice: "140 Bellezea, Narayanaghatta Village, Muthanallur Circle, Anekal, Bengaluru 560099, Karnataka",
    registeredState: "Karnataka",
    pincode: "560099",
    directors: ["Atul Satija (Chairman, first director)", "Sudha Srinivasan (first director)"],
    purpose:
      "Special purpose vehicle to set up and run the Atal Incubation Centre (AIC) with Atal Innovation Mission, NITI Aayog, supporting innovative technology-based startups in India.",
    objects: [
      "Run an incubation facility: physical infrastructure, operating facilities and links with sector experts",
      "Support incubated startups: mentoring, planning, events, lab facilities, regulatory guidance",
      "Prefer startups in core sectors: agriculture, healthcare, clean energy and sustainable technology, education, housing, transport, cyber security, IoT, robotics and AI, water and sanitation",
      "Encourage innovation: awareness workshops, training and capacity building, mentoring early-stage startups",
      "Encourage new technologies and intellectual property",
      "Any other activity that promotes and incubates startups in India",
    ],
    ancillary: [
      "Partner with Atal Innovation Mission and sign the agreements needed to act as its SPV",
      "Set up offices anywhere in India",
      "Hire staff and trainees and pay salaries, stipends and fees",
      "Open and run bank accounts",
      "Keep surplus funds invested only as allowed by s.11(5) of the Income-tax Act, 1961",
    ],
    limits: [
      { title: "Objects", text: "Activities must further the objects in MoA clause 3A; the objects extend to the territory of India only.", source: "MoA cl. 3A, 3B and 4" },
      { title: "No profit to members", text: "Income and property are applied only to the objects. Nothing is paid to members as dividend, bonus or profit; members get only out-of-pocket expenses, reasonable interest, reasonable rent, or pay for services actually rendered.", source: "MoA cl. 5" },
      { title: "Surplus funds", text: "Surplus funds may be invested only in the forms listed in s.11(5) of the Income-tax Act, 1961.", source: "MoA cl. 3B(v)" },
      { title: "Common seal", text: "The seal is affixed only under a Board (or authorised committee) resolution, in the presence of two directors and the secretary or a person the Board appoints, who all sign.", source: "AoA art. 37" },
      { title: "Officers", text: "A CEO, manager, company secretary or CFO is appointed by the Board; the Board may delegate powers to committees.", source: "AoA art. 30 and 35" },
      { title: "Open to all", text: "Benefits of programmes and projects go to all persons irrespective of caste, creed or religion.", source: "AoA art. 39" },
      { title: "Registered office", text: "The registered office is in Karnataka; moving it out of the state needs the MoA to be altered.", source: "MoA cl. 2" },
      { title: "Changes to MoA and AoA", text: "Need prior approval of the Registrar of Companies, Karnataka and of the Commissioner of Income Tax, and must stay consistent with ss.2(15), 11, 12, 13 and 80G of the Income-tax Act, 1961.", source: "MoA cl. 6; AoA art. 38" },
    ],
    sources: "Certificate of Incorporation (31 May 2018); Articles of Association, amended at the EGM of 5 October 2018; Memorandum of Association, objects amended on 19 February 2020",
  },
};

ENTITY_PROFILES.nudge = {
  // Read from its MoA and AoA as amended at the EGM of 11 April 2019, which
  // name it Nudge LifeSkills Foundation. The team confirmed (3 December 2026)
  // that it has since been renamed The Nudge Institute. Neither document
  // gives its CIN, PAN or full registered address, so none is assumed here.
  legalName: "The Nudge Institute",
  formerNames: ["Nudge LifeSkills Foundation"],
  kind: "Section 8 company (not for profit), limited by guarantee, with no share capital; a private company under s.2(68)",
  incorporated: "under s.8 of the Companies Act, 2013 (MoA subscribed at Chennai on 21 August 2015)",
  registeredOffice: "State of Haryana (full address not in the MoA or AoA)",
  registeredState: "Haryana",
  directors: ["Atul Satija (Chairman for life, first director)", "Gagandeep (first director)"],
  purpose:
    "Poverty alleviation: livelihoods, skills, education, women's empowerment and dignified living for socially and economically weaker sections, including incubating, accelerating and building the capacity of organisations and people in the development sector. None of its objects is carried out on a commercial basis.",
  objects: [
    "Poverty alleviation: hunger, malnutrition, child labour, affordable housing, literacy, education and medical relief; dignified living for the socially and economically weaker sections (MoA cl. 3A(a))",
    "Awareness, management and financial support for women's empowerment, human rights, employment, education, vocational, technical and life skills, social business projects, environmental sustainability and sustainable living (MoA cl. 3A(b))",
    "Incubation, acceleration and capacity building of development-sector organisations and people; direct programme implementation; consulting and impact monitoring; platforms to evaluate and recognise work; employment, technology, entrepreneurship and impact investing; natural resource, water, renewable energy and disaster work; social-sector research (MoA cl. 3A(c))",
  ],
  ancillary: [
    "Accept grants, donations, gifts and subscriptions, on conditions consistent with its objects (MoA cl. 3B(1) to 3B(3))",
    "Raise funds through fees, donations, gifts, publications and grants (MoA cl. 3B(2))",
    "Set up offices anywhere in India; hire staff and trainees (MoA cl. 3B(4) and 3B(5))",
    "Contract with Indian or foreign companies, firms or persons to carry out its objects in India (MoA cl. 3B(15))",
    "Partner, merge, invest or form joint ventures only with entities with similar objectives, subject to the Companies Act and Income-tax Act (MoA cl. 3B(16))",
    "Engage service providers, agencies and consultants to serve its beneficiaries (MoA cl. 3B(17))",
    "Donate to charitable, public, private or educational entities to further its main objects, subject to law (MoA cl. 3B(18))",
    "Keep surplus funds invested only as allowed by s.11(5) of the Income-tax Act, 1961 (MoA cl. 3B(12))",
  ],
  limits: [
    { title: "Objects", text: "Activities must further the objects in MoA clause 3A, and none is carried out on a commercial basis. The objects extend to the territory of India.", source: "MoA cl. 3A and 4" },
    { title: "Purely charitable", text: "Its activities are purely charitable and not motivated by profit.", source: "MoA cl. 3B(13)" },
    { title: "No profit to members", text: "Income and property are applied only to the objects. Nothing is paid to members as dividend, bonus or profit; members get only out-of-pocket expenses, reasonable interest or rent, or prudent pay for services actually rendered.", source: "MoA cl. 5" },
    { title: "No share capital", text: "It is limited by guarantee and has no share capital; its Articles prohibit inviting the public to subscribe for its securities.", source: "MoA heading and cl. 7 to 8; AoA art. 4" },
    { title: "First directors' consent", text: "These need the affirmative vote or written consent of the first directors (Atul Satija and Gagandeep): issuing securities; borrowing, creating a charge or investing; related party contracts; forming or incubating a subsidiary, joint venture or associate; litigation of ₹10 lakh or more; indebtedness of ₹10 lakh or more outside the budget; starting, suspending or abandoning major projects; licensing or use of its brands, logo, marks, patents or images; and changes to the MoA and AoA, budgets, auditors and key appointments.", source: "AoA art. 27(iii)" },
    { title: "Common seal", text: "The seal is affixed only under a Board (or authorised committee) resolution, in the presence of two directors and the secretary or a person the Board appoints, who all sign.", source: "AoA art. 37" },
    { title: "Officers", text: "A CEO, manager, company secretary or CFO is appointed by the Board; the Board may delegate powers to committees.", source: "AoA art. 30 and 35" },
    { title: "Surplus funds", text: "Surplus funds may be invested only in the forms listed in s.11(5) of the Income-tax Act, 1961.", source: "MoA cl. 3B(12)" },
    { title: "Registered office", text: "The registered office is in Haryana.", source: "MoA cl. 2" },
    { title: "Changes to MoA and AoA", text: "Need prior approval of the Registrar of Companies.", source: "MoA cl. 6" },
  ],
  sources: "Memorandum and Articles of Association of Nudge LifeSkills Foundation, as amended by special resolution at the EGM of 11 April 2019; renamed The Nudge Institute since (confirmed by the team)",
};

export const entityProfile = (key: string | undefined | null): EntityProfile | undefined => (key ? ENTITY_PROFILES[key as Entity] : undefined);

// Plain text of a profile, for the Ask assistant's context.
export function profileText(p: EntityProfile): string {
  return [
    `${p.legalName}${p.formerNames?.length ? ` (formerly ${p.formerNames.join(", ")})` : ""}: ${p.kind}, incorporated ${p.incorporated}.${p.cin ? ` CIN ${p.cin}.` : ""} Registered office: ${p.registeredOffice}.`,
    `Purpose: ${p.purpose}`,
    `Objects (MoA cl. 3A): ${p.objects.join("; ")}.`,
    `Matters furthering the objects (MoA cl. 3B): ${p.ancillary.join("; ")}.`,
    `Limits: ${p.limits.map((l) => `${l.title} (${l.source}): ${l.text}`).join(" ")}`,
    `Directors: ${p.directors.join(", ")}.`,
    `Read from: ${p.sources}.`,
  ].join("\n");
}
