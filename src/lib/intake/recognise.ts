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
const OTHER_PAPER: [RegExp, string][] = [
  [/^[\s\S]{0,400}\b(?:tax invoice|proforma invoice|invoice (?:no|number|date))\b/i, "an invoice"],
  [/^[\s\S]{0,300}\b(?:curriculum vitae|r[ée]sum[ée])\b/i, "a CV"],
  [/^[\s\S]{0,300}\b(?:minutes of (?:the )?meeting|board resolution|certified true copy)\b/i, "minutes or a resolution"],
  [/^[\s\S]{0,400}\b(?:bank statement|statement of account|balance sheet|payment receipt|salary slip|pay ?slip)\b/i, "a financial record"],
];

export type Recognised = { contract: boolean; score: number; reason: string };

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

  const other = OTHER_PAPER.find(([re]) => re.test(text))?.[1];
  // an invoice may carry terms, and a contract may annex an invoice form
  const contract = score >= CONTRACT_SCORE + (other ? 2 : 0);
  return { contract, score, reason: contract ? "" : other ? `This looks like ${other}, not a contract.` : "This does not read like a contract: no parties, contract clauses or signatures were found together." };
}
