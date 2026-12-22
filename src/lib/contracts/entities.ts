// The organisations a contract can belong to. Each contract sits in one
// bucket; it is detected from the contract's wording and can be changed.

export const ENTITIES = {
  nudge: {
    label: "The/Nudge",
    signals: ["nudge lifeskills", "nudge life skills", "the nudge institute", "the/nudge", "nudge institute", "nudge foundation"],
  },
  // the*delta is run by AIC NCore Developmental Impact Foundation, a Section 8
  // company with its own constitution (see entity-profiles.ts), so AIC's names
  // and CIN identify it too.
  delta: {
    label: "AIC delta",
    signals: [
      "the*delta",
      "the^delta",
      "the delta prize",
      "delta prize",
      "thedelta.org",
      "the*delta prize",
      "aic ncore",
      "aic-ncore",
      "aic n core",
      "aic n-core",
      "ncore developmental impact",
      "ncore development impact",
      "u74999ka2018npl113520",
    ],
  },
  spark: {
    label: "the*spark",
    signals: ["the*spark", "the^spark", "thespark.org", "the spark programme", "the spark program", "the spark prize"],
  },
  // The legal review approach names four contracting entities: NLF, NTPL, AIC
  // and The Nudge Foundation USA. Each has its own registrations and tax status.
  // No constitution is recorded for NTPL or the US foundation, so they get the
  // general rules.
  ntpl: {
    label: "NTPL",
    signals: ["nudge technologies"],
  },
  usa: {
    label: "The Nudge Foundation USA",
    signals: ["nudge foundation usa", "nudge foundation, usa", "nudge foundation (usa)", "nudge foundation inc", "nudge foundation, inc"],
  },
} as const;

export type Entity = keyof typeof ENTITIES;
export const ENTITY_KEYS = Object.keys(ENTITIES) as Entity[];

// Contracts filed while AIC NCore was a separate entity carry "aic"; the
// 0010 migration rewrites them, and this keeps older exports readable.
export const LEGACY_ENTITIES: Record<string, Entity> = { aic: "delta" };
export const normaliseEntity = (v: string): string => LEGACY_ENTITIES[v] ?? v;

export const isEntity = (v: unknown): v is Entity => typeof v === "string" && (ENTITY_KEYS as string[]).includes(v);
export const entityLabel = (key: string) => {
  const k = normaliseEntity(key);
  return isEntity(k) ? ENTITIES[k].label : "Not set";
};

// The programmes win over The/Nudge: a delta or spark agreement may also name
// The Nudge Institute. A contract naming AIC NCore is a delta contract. NLF
// wins over NTPL and the US foundation, which a contract with NLF may also name
// (the related-party check flags that).
export function detectEntity(text: string): Entity | "" {
  const flat = text.replace(/\s+/g, " ").toLowerCase();
  // "Nudge Foundation USA" names the US foundation, not The/Nudge
  const rest = ENTITIES.usa.signals.reduce((t, s) => t.split(s).join(" "), flat);
  for (const key of ["delta", "spark"] as const) {
    if (ENTITIES[key].signals.some((s) => flat.includes(s))) return key;
  }
  if (ENTITIES.nudge.signals.some((s) => rest.includes(s))) return "nudge";
  // "NLF" is how The/Nudge's own registers and file names ("MoU between NLF
  // and …") refer to Nudge LifeSkills Foundation; only in capitals, as a word.
  if (/\bNLF\b/.test(text)) return "nudge";
  if (ENTITIES.ntpl.signals.some((s) => flat.includes(s)) || /\bNTPL\b/.test(text)) return "ntpl";
  if (ENTITIES.usa.signals.some((s) => flat.includes(s))) return "usa";
  return "";
}

// Every group legal entity a contract names, for spotting contracts between
// them. Programme names (the*delta prize, the*spark) are not legal entities,
// so only AIC NCore's own names count for delta, and the*spark never does.
export function namedEntities(text: string): Entity[] {
  const flat = text.replace(/\s+/g, " ").toLowerCase();
  const rest = ENTITIES.usa.signals.reduce((t, s) => t.split(s).join(" "), flat);
  const found = new Set<Entity>();
  if (/aic[\s-]*n[\s-]?core|ncore develop|u74999ka2018npl113520/.test(flat)) found.add("delta");
  if (ENTITIES.nudge.signals.some((s) => rest.includes(s)) || /\bNLF\b/.test(text)) found.add("nudge");
  if (ENTITIES.ntpl.signals.some((s) => flat.includes(s)) || /\bNTPL\b/.test(text)) found.add("ntpl");
  if (ENTITIES.usa.signals.some((s) => flat.includes(s))) found.add("usa");
  return [...found];
}
