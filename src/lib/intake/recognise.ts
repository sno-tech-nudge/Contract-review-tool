import { DocText } from "../text/locate";
import { segment } from "../contracts/segment";

// Whether a document from a folder is a contract. A folder holds invoices,
// reports and decks too, and one of those in the repository would weaken every
// comparison. Points for what contracts have in common; a file that falls
// short is left out with the reason, and a person can add it anyway. Pure.

export const CONTRACT_SCORE = 4;

const NAMES =
  "agreement|memorandum of understanding|\\bmou\\b|contract|deed|lease|addendum|undertaking|terms and conditions|terms of (?:service|engagement|reference)|letter of (?:intent|engagement|appointment|award)|(?:work|purchase) order|offer letter|sanction letter|grant letter";
const TITLE = new RegExp(`(?:^|\\n)[^\\n.]{0,80}(?:${NAMES})[^\\n.]{0,80}(?:\\n|$)`, "i");
const MENTION = new RegExp(NAMES, "i");
const PARTIES = /hereinafter|\bthis (?:agreement|deed|contract|mou|memorandum|lease|addendum)\b[^.]{0,80}\b(?:is|are) (?:made|entered|executed)|\bby and between\b|\bbetween\b[\s\S]{0,600}\band\b[\s\S]{0,600}\(["“'‘]|(?:first|second|other) part\b|\bthe parties\b|collectively[^.]{0,40}\bparties\b/i;
const SIGNED = /in witness whereof|authori[sz]ed signator|signed (?:and delivered|for and on behalf)|for and on behalf of|accepted and agreed|duly executed/i;
// A heading that names a contract. When it comes before the words below, those
// belong to a clause (a donation agreement on receipts), not to the paper.
const HEADING = /(?:^|\n)[^\n.:]{0,80}\b(?:agreement|contract|deed|memorandum of understanding|mou|addendum)[ \t]*(?:\n|$)/i;

// What else a file can be, from how it opens, and how many points more it then
// needs. An invoice may carry terms and a contract may annex an invoice form,
// so those need 2; a receipt or an accountant's report never is a contract (5
// is out of reach), however much of the contract it repeats.
export const OTHER_PAPER: [RegExp, string, number][] = [
  [/^[\s\S]{0,600}?(?:\b(?:donation|money|cash|fee) receipt\b|(?:^|\n)[ \t]*receipt[ \t]*(?:\n|no\b|number\b|#|$)|\bdonation number\b)/i, "a receipt", 5],
  [/^[\s\S]{0,600}?\b(?:utili[sz]ation certificate|(?:certificate|statement) of utili[sz]ation|(?:independent )?(?:practitioner|auditor|accountant)(?:['’]?s|s['’])? report)\b/i, "a utilisation certificate or an accountant's report", 5],
  [/^[\s\S]{0,400}\b(?:tax invoice|proforma invoice|invoice (?:no|number|date))\b/i, "an invoice", 2],
  [/^[\s\S]{0,300}\b(?:curriculum vitae|r[ée]sum[ée])\b/i, "a CV", 2],
  [/^[\s\S]{0,300}\b(?:minutes of (?:the )?meeting|board resolution|certified true copy)\b/i, "minutes or a resolution", 2],
  [/^[\s\S]{0,400}\b(?:bank statement|statement of account|balance sheet|payment receipt|salary slip|pay ?slip)\b/i, "a financial record", 2],
];

// other: what else the file looks like. A person adding a file by hand is only
// asked to confirm when this is set; a low score alone does not stop them.
export type Recognised = { contract: boolean; score: number; other: string; reason: string };

export function recogniseContract(pages: string[], fileName = ""): Recognised {
  const doc = new DocText(pages);
  const text = doc.full;
  const opening = text.slice(0, 1500);
  let score = 0;
  if (TITLE.test(opening)) score += 2;
  else if (MENTION.test(opening) || MENTION.test(fileName.replace(/[_-]+/g, " "))) score += 1;
  if (PARTIES.test(text.slice(0, 6000))) score += 2;
  if (SIGNED.test(text)) score += 1;
  if ((text.match(/\bshall\b/gi) ?? []).length >= 5) score += 1;
  const kinds = new Set(segment(doc).map((s) => s.type).filter((t) => t !== "other" && t !== "parties" && t !== "signatures"));
  if (kinds.size >= 4) score += 2;
  else if (kinds.size >= 2) score += 1;

  const [, other, extra] = OTHER_PAPER.find(([re]) => {
    const found = re.exec(text);
    return found && !HEADING.test(found[0]);
  }) ?? [null, "", 0];
  const contract = score >= CONTRACT_SCORE + extra;
  return { contract, score, other, reason: contract ? "" : other ? `This looks like ${other}, not a contract.` : "This does not read like a contract: no parties, contract clauses or signatures were found together." };
}
