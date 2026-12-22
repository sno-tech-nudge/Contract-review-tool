// The contract register: the team's own record of the contracts a programme
// has or expects (counterparty, programme, nature, entity, donor, status).
// This file is pure (no database or server imports): the review engine, the
// Register page and the import all use it.

import { ENTITY_KEYS, normaliseEntity, type Entity } from "../contracts/entities";
import type { ContractType } from "../contracts/types";
import { CONTRACT_STATUSES, contractStatusLabel, parseContractStatus, type ContractStatus } from "../contracts/status";

export type RegisterRecord = {
  id: string;
  source: string; // the register it came from, e.g. "Incubator contract database"
  asOf: string; // the register's date, as written ("June 2026")
  programme: string;
  counterparty: string;
  aliases: string; // semicolon-joined other names
  purpose: string;
  nature: string; // see NATURES
  status: string; // see STATUSES (draft | review | signing | signed)
  expiresOn: string; // the contract's last day, "YYYY-MM-DD"; empty when not given
  entity: string; // nudge | delta | spark | ntpl | usa, empty when not given
  donor: string;
  contractFile: string; // file name or link text of the signed contract
  remarks: string;
};

// What kind of contract a register row records, and the contract types a
// contract of that nature can reasonably be reviewed as. Sub-grants are often
// signed as an MoU or under an incubation programme, so those count too.
export const NATURES = {
  subgrant: { label: "Sub-grant", types: ["grant", "partnership", "mou", "incubation", "csr"] },
  grant: { label: "Grant", types: ["grant", "partnership", "mou", "csr", "donation"] },
  service: { label: "Service contract (vendor)", types: ["service", "consultancy"] },
  mou: { label: "MoU", types: ["mou", "partnership", "grant", "incubation"] },
  other: { label: "Other", types: [] as string[] },
} as const satisfies Record<string, { label: string; types: readonly string[] }>;
export type Nature = keyof typeof NATURES;

// the same statuses as contracts in the repository
export const STATUSES = CONTRACT_STATUSES;
export type Status = ContractStatus;

export const natureLabel = (n: string) => (NATURES as Record<string, { label: string }>)[n]?.label ?? (n || "Not given");
export const statusLabel = contractStatusLabel;
export const natureFits = (nature: string, type: ContractType | string) => {
  const n = (NATURES as Record<string, { types: readonly string[] }>)[nature];
  return !n || !n.types.length || n.types.includes(type);
};

// "subgrant", "Sub-grant", "service contract (vendor)", "MoU" → a nature key
export function parseNature(raw: string): Nature {
  const s = raw.toLowerCase();
  if (/sub[\s-]?grant/.test(s)) return "subgrant";
  if (/service|vendor|consult/.test(s)) return "service";
  if (/\bmou\b|memorandum/.test(s)) return "mou";
  if (/grant/.test(s)) return "grant";
  return "other";
}

// "active", "yet to be signed", "closed" → a status key ("" when not given)
export const parseStatus = parseContractStatus;

// "NLF", "The/Nudge", "AIC NCore", "AIC", "delta" → an entity key
export function parseEntity(raw: string): Entity | "" {
  const s = raw.toLowerCase().trim();
  if (!s) return "";
  const k = normaliseEntity(s);
  if ((ENTITY_KEYS as string[]).includes(k)) return k as Entity;
  if (/\bntpl\b|nudge technologies/.test(s)) return "ntpl";
  if (/nudge foundation,? \(?(?:usa|inc)/.test(s)) return "usa";
  if (/\bnlf\b|nudge/.test(s)) return "nudge";
  if (/\baic\b|ncore|delta/.test(s)) return "delta";
  if (/spark/.test(s)) return "spark";
  return "";
}

// A file name or link text that points at a signed copy; "missing" or a
// blank cell means there is none on record.
export const hasContractOnFile = (r: Pick<RegisterRecord, "contractFile" | "remarks">) =>
  !!r.contractFile.trim() && !/^(missing|none|na|n\/a|-)$/i.test(r.contractFile.trim()) && !/missing/i.test(r.remarks);

// ---- name matching -------------------------------------------------------
// Organisation names are compared on their distinctive words: "Moss
// Foundation" and "MOSS FOUNDATION, a Section 8 company" both come down to
// "moss". Small spelling slips ("Foundaion", "Lerning") still match.

export const NAME_STOP_WORDS = ["the", "for", "of", "and", "a", "an", "in", "to", "by", "&"];
const STOP = new Set(NAME_STOP_WORDS);
export const NAME_GENERIC_WORDS = ["foundation", "trust", "society", "association", "private", "limited", "pvt", "ltd", "llp", "inc", "india", "company", "organisation", "organization", "ngo", "section", "registered"];

// Edits between two words, a swap of neighbouring letters counting as one
// ("Lerning" and "Learning").
function distance(a: string, b: string): number {
  if (Math.abs(a.length - b.length) > 1) return 2;
  const d: number[][] = Array.from({ length: a.length + 1 }, (_, i) => Array.from({ length: b.length + 1 }, (_, j) => (i === 0 ? j : j === 0 ? i : 0)));
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
    }
  }
  return d[a.length][b.length];
}

// Same word, allowing one slip in words of six letters or more.
export const sameWord = (a: string, b: string) => a === b || (a.length >= 6 && b.length >= 6 && distance(a, b) <= 1);

const genericCache = new Map<string, boolean>();
function isGeneric(t: string): boolean {
  if (STOP.has(t)) return true;
  let g = genericCache.get(t);
  if (g === undefined) {
    g = NAME_GENERIC_WORDS.some((w) => sameWord(w, t));
    genericCache.set(t, g);
  }
  return g;
}

type Token = { t: string; start: number; end: number } | null; // null marks a break between sentences

// Words of a text with their offsets, generic words dropped, and breaks where
// a sentence or bracket ends so a name never spans two sentences.
function tokens(text: string): Token[] {
  const out: Token[] = [];
  const re = /[A-Za-z0-9]+(?:['’][A-Za-z]+)?|\.(?=\s|$)|[;:!?()[\]"“”]/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    const raw = m[0];
    if (!/[A-Za-z0-9]/.test(raw)) {
      if (out.length && out[out.length - 1] !== null) out.push(null);
      continue;
    }
    const t = raw.toLowerCase().replace(/['’]/g, "");
    out.push({ t, start: m.index, end: m.index + raw.length });
  }
  return out;
}

// The distinctive words of a name: "Kestrel for Lerning Foundaion" → kestrel lerning
export function nameCore(name: string): string[] {
  return (tokens(name).filter(Boolean) as { t: string }[]).map((x) => x.t).filter((t) => !isGeneric(t));
}

// A record's names: the counterparty, a bracketed other name in it
// ("KLF Foundation (The Kestrel Learning Collective)") and its aliases.
export function recordNames(r: Pick<RegisterRecord, "counterparty" | "aliases">): string[] {
  const names = new Set<string>();
  const main = r.counterparty.replace(/\(([^)]*)\)/g, (_, inner: string) => {
    if (inner.trim()) names.add(inner.trim());
    return " ";
  });
  if (main.trim()) names.add(main.trim());
  for (const a of r.aliases.split(";")) if (a.trim()) names.add(a.trim());
  return [...names].filter((n) => nameCore(n).length > 0);
}

// Same organisation, judged on distinctive words.
export function sameName(a: string, b: string): boolean {
  const x = nameCore(a);
  const y = nameCore(b);
  return x.length > 0 && x.length === y.length && x.every((t, i) => sameWord(t, y[i]));
}

// Where in a text a name's distinctive words occur together, in order.
// Single short words ("Moss") must match exactly; longer ones allow a slip.
function findName(stream: Token[], core: string[]): { start: number; end: number } | null {
  if (!core.length) return null;
  for (let i = 0; i < stream.length; i++) {
    const a = stream[i];
    if (!a || isGeneric(a.t) || !sameWord(a.t, core[0])) continue;
    let j = i;
    let k = 0;
    let end = a.end;
    while (k < core.length && j < stream.length) {
      const tok = stream[j];
      if (!tok) break;
      if (isGeneric(tok.t) && k > 0) {
        j++;
        continue;
      }
      if (!sameWord(tok.t, core[k])) break;
      end = tok.end;
      k++;
      j++;
    }
    if (k < core.length) continue;
    // take in the generic words that finish the name ("Foundation", "Pvt. Ltd.")
    while (j < stream.length && stream[j] && isGeneric(stream[j]!.t) && !STOP.has(stream[j]!.t)) end = stream[j++]!.end;
    return { start: a.start, end };
  }
  return null;
}

export type NameHit = { start: number; end: number; quote: string };

export function locateName(text: string, name: string, stream = tokens(text)): NameHit | null {
  const hit = findName(stream, nameCore(name));
  return hit ? { ...hit, quote: text.slice(hit.start, hit.end) } : null;
}

// A name found in running text counts only when written as a name: its words
// capitalised ("Orchard Labs Foundation", not "visit orchard labs"). A short
// one-word counterparty ("Moss") also needs "Foundation", "Trust" or the like
// after it; a donor named in a grant ("Pinecrest") does not.
function looksLikeName(hit: NameHit, core: string[], allowShort = false): boolean {
  const words = hit.quote.split(/[^A-Za-z0-9'’]+/).filter((w) => w.length > 2 && !STOP.has(w.toLowerCase()));
  if (!words.length || !words.every((w) => /^[A-Z0-9]/.test(w))) return false;
  return allowShort || core.length > 1 || core[0].length >= 5 || /\s/.test(hit.quote.trim());
}

export type RegisterMatch = {
  record: RegisterRecord; // the row for this contract (same entity when there is one)
  matchedName: string; // the name found in the contract
  how: "counterparty" | "text"; // matched the contract's counterparty, or found in its text
  hit: NameHit | null; // where in the contract text, when found there
  rows: RegisterRecord[]; // every row for this counterparty, the record included
};

// The register row a contract belongs to. The contract's counterparty (as
// read from it or set by a reviewer) decides first; otherwise the register
// name that appears earliest in the contract, which is usually in the parties.
// With rows for more than one entity (a programme contracting through both
// The/Nudge and AIC delta), the row for the contract's entity is the record.
export function matchRegister(text: string, records: RegisterRecord[], opts: { counterparty?: string; entity?: string } = {}): RegisterMatch | null {
  if (!records.length) return null;
  const stream = tokens(text);
  let best: { key: string; name: string; how: RegisterMatch["how"]; hit: NameHit | null; at: number } | null = null;

  for (const r of records) {
    for (const name of recordNames(r)) {
      const key = nameCore(name).join(" ");
      if (opts.counterparty && sameName(opts.counterparty, name)) {
        const hit = locateName(text, name, stream);
        const at = -1; // the counterparty wins over any mention
        if (!best || at < best.at) best = { key: groupKey(r), name, how: "counterparty", hit, at };
        continue;
      }
      const hit = locateName(text, name, stream);
      if (hit && !looksLikeName(hit, key.split(" "))) continue;
      if (hit && (!best || hit.start < best.at)) best = { key: groupKey(r), name, how: "text", hit, at: hit.start };
    }
  }
  if (!best) return null;
  const rows = records.filter((r) => groupKey(r) === best!.key);
  const entity = normaliseEntity(opts.entity ?? "");
  const record = rows.find((r) => entity && r.entity === entity) ?? rows.find((r) => r.status === "signed") ?? rows[0];
  return { record, matchedName: best.name, how: best.how, hit: best.hit, rows };
}

// Rows for the same counterparty share its distinctive name.
export function groupKey(r: Pick<RegisterRecord, "counterparty" | "aliases">): string {
  return nameCore(recordNames(r)[0] ?? r.counterparty).join(" ");
}

// Whether a text names an organisation (a donor, say) anywhere.
export function mentions(text: string, name: string): NameHit | null {
  const core = nameCore(name);
  const hit = core.length ? locateName(text, name) : null;
  return hit && looksLikeName(hit, core, true) ? hit : null;
}

// Whether a stored document belongs to a register row: by file name first,
// then by the counterparty named in its opening pages.
export function documentMatches(r: RegisterRecord, doc: { fileName?: string; title?: string; counterparty?: string; text?: string }): boolean {
  const file = r.contractFile.trim().toLowerCase();
  const stem = (s: string) => s.toLowerCase().replace(/\s*\(\d+\)(?=\.\w+$)/, "").trim();
  if (file && /\.\w{3,4}$/.test(file) && doc.fileName && stem(doc.fileName) === stem(file)) return true;
  const names = recordNames(r);
  if (doc.counterparty && names.some((n) => sameName(doc.counterparty!, n))) return true;
  const head = `${doc.title ?? ""}\n${(doc.text ?? "").slice(0, 8000)}`;
  return names.some((n) => {
    const hit = locateName(head, n);
    return !!hit && looksLikeName(hit, nameCore(n));
  });
}
