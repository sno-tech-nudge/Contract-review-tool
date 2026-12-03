import type { Entity } from "./entities";

// What the tool knows about an entity's own constitution, so a review can
// check a contract against it: who the entity legally is, what it may do, and
// the limits its Memorandum (MoA) and Articles (AoA) put on it. Identifiers
// here are public: the CIN is on the MCA register and a company's PAN is
// printed on its invoices and inside its GSTIN.

export type EntityLimit = { title: string; text: string; source: string };

export type EntityProfile = {
  legalName: string;
  kind: string;
  incorporated: string;
  cin: string;
  pan?: string;
  tan?: string;
  registeredOffice: string;
  registeredState: string;
  pincode: string;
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

export const entityProfile = (key: string | undefined | null): EntityProfile | undefined => (key ? ENTITY_PROFILES[key as Entity] : undefined);

// Plain text of a profile, for the Ask assistant's context.
export function profileText(p: EntityProfile): string {
  return [
    `${p.legalName}: ${p.kind}, incorporated ${p.incorporated}. CIN ${p.cin}. Registered office: ${p.registeredOffice}.`,
    `Purpose: ${p.purpose}`,
    `Objects (MoA cl. 3A): ${p.objects.join("; ")}.`,
    `Matters furthering the objects (MoA cl. 3B): ${p.ancillary.join("; ")}.`,
    `Limits: ${p.limits.map((l) => `${l.title} (${l.source}): ${l.text}`).join(" ")}`,
    `Directors: ${p.directors.join(", ")}.`,
    `Read from: ${p.sources}.`,
  ].join("\n");
}
