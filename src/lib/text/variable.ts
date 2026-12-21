// Contract-specific data, which changes from one contract to the next and is
// left out when wording is compared with the repository, templates and the
// clause library: what was agreed is compared, not who, when or how much.
//
// Two layers:
// 1. maskData() takes out data that looks the same in every contract: dates,
//    amounts, numbers (in figures or words), e-mail and web addresses, phone
//    numbers and registration ids (PAN, GSTIN, CIN and the like). Template
//    placeholders ("[● add name]", "[LESSOR NAME]", "<<date>>", "_____")
//    become a slot marker.
// 2. withoutSlotFill() lines a clause up word by word with a template clause
//    and drops the words that sit where the template has a slot: the names,
//    addresses and descriptions someone typed into the blanks.
// Everything else, including a changed or added sentence, is still compared.

import { tokenize } from "./similarity";

export const SLOT = "xslotx"; // survives tokenize() as a single token

const MONTHS = "january|february|march|april|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sep|sept|oct|nov|dec";
const NUMBER_WORDS =
  "zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand|lakh|lakhs|lac|lacs|crore|crores|million|billion";

const PLACEHOLDERS: RegExp[] = [
  /\[[^\]]{0,400}\]/g, // [● add name], [LESSOR NAME], [90 (ninety)], also across a line break
  /<<[^>]{0,200}>>/g,
  /\{\{[^}]{0,200}\}\}/g,
  /_{3,}/g,
  /\.{5,}|…{2,}/g,
  /●/g,
];

const DATA: RegExp[] = [
  /\b[\w.+-]+@[\w-]+(?:\.[\w-]+)+\b/g, // e-mail
  /\bhttps?:\/\/\S+|\bwww\.\S+/gi,
  /\+?\d[\d\s-]{8,}\d/g, // phone and account numbers
  /\b(?=[a-z]*\d)(?=\d*[a-z])[a-z\d]{5,}\b/gi, // ids mixing letters and digits: PAN, GSTIN, CIN, IFSC, UTR
  /\b\d+(?:st|nd|rd|th)\b/gi, // ordinals in dates
  new RegExp(`\\b(?:${MONTHS})\\b\\.?`, "gi"),
  /(?:₹|\brs\.?|\binr\b)\s*[\d,.]+(?:\s*\/-)?/gi, // amounts in figures
  new RegExp(`\\(\\s*(?:rupees|inr|rs\\.?)?(?:\\s|-|,|\\band\\b|${NUMBER_WORDS})+\\s*(?:rupees\\s*)?(?:only)?\\s*\\)`, "gi"), // (Rupees Five Lakh only), (thirty)
  new RegExp(`\\b(?:${NUMBER_WORDS})\\b`, "gi"),
  /₹|\b(?:rs\.?|inr|rupees)(?=\W|$)/gi, // a currency word left after the amount was taken out
  /\bonly(?=\s*\))/gi, // "(Rupees [AMOUNT IN WORDS] only)" in a template
];

export function maskData(text: string): string {
  let t = text;
  for (const re of PLACEHOLDERS) t = t.replace(re, ` ${SLOT} `);
  for (const re of DATA) t = t.replace(re, " ");
  return t;
}

// Tokens for comparison: data removed, slots kept (see withoutSlots).
export const dataTokens = (text: string): string[] => tokenize(maskData(text));
export const withoutSlots = (tokens: string[]): string[] => tokens.filter((t) => t !== SLOT);
export const hasSlot = (tokens: string[]): boolean => tokens.includes(SLOT);

// Above this many word pairs the alignment is skipped (long annexures; keeps
// a review fast): only the slot markers are dropped and no changes are listed.
export const MAX_CELLS = 400_000;
// a gap where the template has a blank and at most this many other words is
// the blank being filled in, not a change to the drafting
export const FILL_SLACK = 2;

export type TemplateOp = { kind: "same" | "added" | "removed" | "fill"; words: string[] };

// Lines a clause up with a template clause, word by word (longest common
// subsequence). Between two matched words, the contract's extra words are
// "fill" when the template has a blank there, otherwise "added"; the
// template's unmatched words are "removed". Returns null when too long.
export function alignWithTemplate(clause: string[], template: string[]): TemplateOp[] | null {
  const words = withoutSlots(clause);
  const n = words.length;
  const m = template.length;
  if (n * m > MAX_CELLS) return null;
  const lcs = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
  for (let i = n - 1; i >= 0; i--)
    for (let j = m - 1; j >= 0; j--)
      lcs[i][j] = words[i] === template[j] ? lcs[i + 1][j + 1] + 1 : Math.max(lcs[i + 1][j], lcs[i][j + 1]);
  const ops: TemplateOp[] = [];
  const push = (kind: TemplateOp["kind"], w: string[]) => {
    if (!w.length) return;
    const last = ops[ops.length - 1];
    if (last?.kind === kind) last.words.push(...w);
    else ops.push({ kind, words: [...w] });
  };
  let fromContract: string[] = [];
  let fromTemplate: string[] = [];
  const closeGap = () => {
    const slots = fromTemplate.filter((w) => w === SLOT).length;
    const others = withoutSlots(fromTemplate);
    if (slots && others.length <= FILL_SLACK) push("fill", fromContract);
    else {
      push("removed", others);
      push("added", fromContract);
    }
    fromContract = [];
    fromTemplate = [];
  };
  let i = 0;
  let j = 0;
  while (i < n || j < m) {
    if (i < n && j < m && words[i] === template[j]) {
      closeGap();
      push("same", [words[i]]);
      i++;
      j++;
    } else if (j < m && (i >= n || lcs[i][j + 1] >= lcs[i + 1][j])) fromTemplate.push(template[j++]);
    else fromContract.push(words[i++]);
  }
  closeGap();
  return ops;
}

// The clause's words with those filling the template's blanks taken out, for
// similarity scoring. Both are token lists; the template's may contain SLOT.
export function withoutSlotFill(clause: string[], template: string[]): string[] {
  if (!hasSlot(template)) return withoutSlots(clause);
  const ops = alignWithTemplate(clause, template);
  if (!ops) return withoutSlots(clause);
  return ops.filter((o) => o.kind === "same" || o.kind === "added").flatMap((o) => o.words);
}

// ── Listing what changed from a template, in words people read ──

// Every word counts here, "not", "may" and "shall" included; numbering,
// single letters and the data above do not.
const NUMBERING = /^(?:[a-z]|i{1,3}|iv|vi{0,3}|ix|x|xi{1,3})$/;
export function readingWords(text: string): string[] {
  return (maskData(text).toLowerCase().replace(/[‘’']/g, "").match(/[a-z]+/g) ?? []).filter((w) => w === SLOT || !NUMBERING.test(w));
}

// words that turn an obligation around: one of these alone is a real change
export const TURNING_WORDS = ["not", "no", "never", "nor", "shall", "may", "must", "will", "without", "unless", "except", "only", "solely", "sole", "exclusive", "exclusively", "any", "all", "either", "neither", "both", "each", "mutual", "mutually", "irrevocable", "unconditional", "unlimited", "waive", "waives", "indemnify", "liable", "liability"];
const TURNING = new Set(TURNING_WORDS);
// fewer changed words than this, none of them turning, is noise
export const MIN_CHANGED_WORDS = 3;

export type TemplateChange = { added: string[]; removed: string[]; changedWords: number };

// What a clause added to or took out of the template's drafting, leaving out
// filled-in blanks and data. Null when it follows the template, or when the
// clause is too long to line up.
export function templateChanges(clauseText: string, templateText: string): TemplateChange | null {
  const ops = alignWithTemplate(readingWords(clauseText), readingWords(templateText));
  if (!ops) return null;
  const added = ops.filter((o) => o.kind === "added");
  const removed = ops.filter((o) => o.kind === "removed");
  const changedWords = [...added, ...removed].reduce((n, o) => n + o.words.length, 0);
  const turning = [...added, ...removed].some((o) => o.words.some((w) => TURNING.has(w)));
  // a stray word or two (a typo, "authorized" for "authorised") is not a change
  if (changedWords < MIN_CHANGED_WORDS && !turning) return null;
  // runs of one or two plain words are usually line-break or spelling noise
  const meaningful = (o: TemplateOp) => o.words.length >= MIN_CHANGED_WORDS || o.words.some((w) => TURNING.has(w));
  const list = (os: TemplateOp[]) => os.filter(meaningful).map((o) => o.words.join(" "));
  const result = { added: list(added), removed: list(removed), changedWords };
  return result.added.length || result.removed.length ? result : null;
}
