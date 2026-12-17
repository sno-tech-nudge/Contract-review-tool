import type { DocText } from "../text/locate";

// When a contract ends, read from its own wording. Pure, so it runs at upload,
// in backfills and in the spec. Dates are kept as "YYYY-MM-DD" strings (a
// calendar day, no time zone).

export const EXPIRY_SOON_DAYS = 60;

// how the date was found: "stated" (an end date in the text), "term" (start
// date plus the term), or set by a "person"; "none" = the contract gives none
export type ExpirySource = "stated" | "term" | "person" | "none";
export type Expiry = { date: string; quote: string; page: number; how: "stated" | "term" };

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const MONTH = String.raw`(?:January|February|March|April|May|June|July|August|September|October|November|December|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sept?|Oct|Nov|Dec)\.?`;
// one date, as a non-capturing pattern
const DATE = String.raw`(?:\d{1,2}\s?(?:st|nd|rd|th)?\s+(?:day\s+of\s+)?${MONTH},?\s+\d{4}|${MONTH}\s+\d{1,2}\s?(?:st|nd|rd|th)?,?\s+\d{4}|\d{1,2}[-\s]${MONTH}[-\s]\d{2,4}|\d{1,2}[./-]\d{1,2}[./-]\d{2,4})`;

const iso = (y: number, m: number, d: number) => `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
const daysIn = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();
const year = (y: string) => (y.length === 2 ? 2000 + Number(y) : Number(y));
const month = (name: string) => MONTHS.indexOf(name.slice(0, 3).toLowerCase()) + 1;

// "31st March, 2026", "the 1st day of April 2025", "March 31, 2026",
// "31-Mar-26", "31/03/2026" (day first, as Indian contracts write it),
// "2026-03-31" → "2026-03-31"; "" when it is not a real date.
export function parseContractDate(raw: string): string {
  const s = raw.replace(/\s+/g, " ").replace(/^the /i, "").trim();
  let d = 0;
  let m = 0;
  let y = 0;
  let x: RegExpExecArray | null;
  if ((x = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(s))) [y, m, d] = [Number(x[1]), Number(x[2]), Number(x[3])];
  else if ((x = /^(\d{1,2}) ?(?:st|nd|rd|th)?[\s-]+(?:day of )?([A-Za-z]+)\.?,?[\s-]+(\d{4}|\d{2})$/i.exec(s))) [d, m, y] = [Number(x[1]), month(x[2]), year(x[3])];
  else if ((x = /^([A-Za-z]+)\.? (\d{1,2}) ?(?:st|nd|rd|th)?,? (\d{4})$/i.exec(s))) [m, d, y] = [month(x[1]), Number(x[2]), Number(x[3])];
  else if ((x = /^(\d{1,2})[./-](\d{1,2})[./-](\d{4}|\d{2})$/.exec(s))) {
    [d, m, y] = [Number(x[1]), Number(x[2]), year(x[3])];
    // only month-first when day-first cannot be a date ("3/31/2026")
    if (m > 12 && d <= 12) [d, m] = [m, d];
  }
  if (m < 1 || m > 12 || y < 1990 || y > 2100 || d < 1 || d > daysIn(y, m)) return "";
  return iso(y, m, d);
}

const NUMBER_WORDS: Record<string, number> = {
  a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12,
  thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, eighteen: 18, twenty: 20, "twenty four": 24, thirty: 30, "thirty six": 36, "forty eight": 48, sixty: 60,
};

// "twelve (12) months", "3 years", "one year" → length in months or days
function termLength(count: string, unit: string): { months: number } | { days: number } | null {
  const digits = /\((\d{1,3})\)/.exec(count)?.[1] ?? /\b(\d{1,3})\b/.exec(count)?.[1];
  const n = digits ? Number(digits) : NUMBER_WORDS[count.toLowerCase().replace(/[()]/g, "").replace(/-/g, " ").trim()];
  if (!n) return null;
  const u = unit.toLowerCase();
  if (u.startsWith("year")) return { months: n * 12 };
  if (u.startsWith("month")) return { months: n };
  return { days: n };
}

// the last day of a term that starts on `start`: 12 months from 1 April 2025
// end on 31 March 2026
export function endOfTerm(start: string, length: { months: number } | { days: number }): string {
  const [y, m, d] = start.split("-").map(Number);
  let end: Date;
  if ("days" in length) end = new Date(Date.UTC(y, m - 1, d + length.days - 1));
  else {
    const ty = y + Math.floor((m - 1 + length.months) / 12);
    const tm = ((m - 1 + length.months) % 12) + 1;
    end = new Date(Date.UTC(ty, tm - 1, Math.min(d, daysIn(ty, tm)) - 1));
  }
  return end.toISOString().slice(0, 10);
}

// the sentence is about how long the agreement lasts, not a report deadline
const ABOUT_TERM = /\b(agreement|mou|memorandum|contract|term|tenure|period|duration|valid|validity|in force|in effect|effect from|expire|expiry|commenc)/i;
// obligations that run to a date of their own (reports, payments, records)
const NOT_TERM = /\b(report\w*|submit\w*|deliver\w*|invoice\w*|payments?|disburs\w*|utili[sz]ation|records?|retain|confidential\w*|surviv\w*|notice)\b/i;
// a term that starts after the agreement ends ("3 years post the incubation period")
const AFTER_END = /^\s*(?:post|after|following|beyond|from\s+the\s+(?:date\s+of\s+)?(?:expiry|expiration|end|termination|completion))\b/i;

// the sentence up to the end of the match (a quote may run on into the next
// one, and clause numbers like "4.4" start a new provision)
function leadUp(doc: DocText, m: { match: RegExpExecArray }): string {
  const end = m.match.index + m.match[0].length;
  const before = doc.flat.slice(Math.max(0, m.match.index - 240), m.match.index);
  let cut = Math.max(before.lastIndexOf(". "), before.lastIndexOf(";"), before.lastIndexOf("\n\n"));
  for (const n of before.matchAll(/(?:^|\s)\d+(?:\.\d+)+\s/g)) cut = Math.max(cut, n.index ?? 0);
  return before.slice(cut + 1) + doc.flat.slice(m.match.index, end);
}
const termSentence = (doc: DocText, m: { match: RegExpExecArray; quote: string }) => ABOUT_TERM.test(leadUp(doc, m)) && !NOT_TERM.test(m.quote);

const first = (doc: DocText, patterns: string[]) => {
  for (const p of patterns) {
    const m = doc.find(new RegExp(p, "i"));
    const date = m && parseContractDate(m.match[1]);
    if (date) return date;
  }
  return "";
};
// the day the contract was signed or executed
const executionDate = (doc: DocText) =>
  first(doc, [
    String.raw`(${DATE})\s*\(\s*(?:the\s+)?["“'‘]?(?:Execution|Signing)\s+Date`,
    String.raw`(?:dated|made|entered\s+into|executed|signed)\b[^.\d]{0,40}?(?:on\s+)?(?:this\s+)?(?:the\s+)?(${DATE})`,
  ]);
// the day it takes effect, when the contract names one
const effectiveDate = (doc: DocText) =>
  first(doc, [
    String.raw`(${DATE})\s*\(\s*(?:the\s+)?["“'‘]?(?:Effective|Commencement|Start)\s+Date`,
    String.raw`(?:Effective|Commencement|Start)\s+Date["”'’]?\)?\s*(?:shall\s+be|shall\s+mean|means|is|:)\s*(?:the\s+)?(${DATE})`,
    String.raw`(?:with\s+effect\s+from|w\.?e\.?f\.?|effective\s+(?:from|as\s+of))\s+(?:the\s+)?(${DATE})`,
  ]);

export function findExpiry(doc: DocText): Expiry | null {
  // 1. "from 1 April 2025 to 31 March 2026"
  for (const m of doc.findAll(new RegExp(String.raw`from\s+(?:the\s+)?(${DATE})\s*(?:to|till|until|up\s?to|through|and ending on)\s+(?:the\s+)?(${DATE})`, "i"), 10)) {
    const start = parseContractDate(m.match[1]);
    const end = parseContractDate(m.match[2]);
    if (end && (!start || end > start) && termSentence(doc, m)) return { date: end, quote: m.quote, page: m.page, how: "stated" };
  }
  // 2. "valid until 31 March 2026", "shall expire on ..."
  const until = String.raw`(?:valid\s+(?:until|till|up\s?to)|in\s+force\s+(?:until|till|up\s?to)|until|till|up\s?to|ending\s+on|end(?:s)?\s+on|expir\w*\s+on|expiry\s+date[^.\d]{0,20}|end\s+date[^.\d]{0,20}|terminat\w*\s+on)\s+(?:the\s+)?(${DATE})`;
  for (const m of doc.findAll(new RegExp(until, "i"), 10)) {
    const end = parseContractDate(m.match[1]);
    if (end && termSentence(doc, m)) return { date: end, quote: m.quote, page: m.page, how: "stated" };
  }
  // 3. the term, counted from the date its own sentence names
  const TERM = /(?:period|term|duration|tenure|validity) of\s+(?:about\s+)?((?:[a-z]+(?:[\s-][a-z]+)?\s*)?(?:\(\d{1,3}\)|\d{1,3})?)\s*(?:calendar\s+)?(months?|years?|days)\b/gi;
  for (const m of doc.findAll(TERM, 20)) {
    const length = termLength(m.match[1], m.match[2]);
    if (!length || NOT_TERM.test(m.quote) || AFTER_END.test(doc.flat.slice(m.match.index + m.match[0].length, m.match.index + m.match[0].length + 60))) continue;
    if (!/\b(agreement|mou|memorandum|contract|collaboration|arrangement|term)\b/i.test(m.quote)) continue;
    const inline = new RegExp(String.raw`(?:from|commenc\w*\s+(?:on|from)|start\w*\s+(?:on|from)|with\s+effect\s+from|w\.?e\.?f\.?)\s+(?:the\s+)?(${DATE})`, "i").exec(m.quote);
    const start = inline
      ? parseContractDate(inline[1])
      : /execut|signing|signature|signed/i.test(m.quote)
        ? executionDate(doc)
        : /effective|commencement|start date/i.test(m.quote)
          ? effectiveDate(doc)
          : executionDate(doc) || effectiveDate(doc);
    if (start) return { date: endOfTerm(start, length), quote: m.quote, page: m.page, how: "term" };
    return null; // the term is counted from a date the contract does not give
  }
  return null;
}

// "expired", "soon" (within EXPIRY_SOON_DAYS) or "" for a later or unknown date
export function expiryState(date: string, today = new Date().toISOString().slice(0, 10)): "expired" | "soon" | "" {
  if (!date) return "";
  if (date < today) return "expired";
  const days = (Date.parse(date) - Date.parse(today)) / 86_400_000;
  return days <= EXPIRY_SOON_DAYS ? "soon" : "";
}

export const daysUntil = (date: string, today = new Date().toISOString().slice(0, 10)) => Math.round((Date.parse(date) - Date.parse(today)) / 86_400_000);
