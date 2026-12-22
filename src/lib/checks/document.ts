import type { Segment } from "../contracts/segment";
import type { DocText, Located } from "../text/locate";
import { excerpt } from "../text/locate";
import { groupKey, mentions, recordNames, type RegisterRecord } from "../register/match";
import type { Finding, Severity } from "../review/types";

// Checks across the whole document (the legal review approach, step 3): many
// problems sit not in one clause but in how clauses fit together. Rule keys
// are "doc:<check>" and never change.

const CATEGORY = "Document as a whole";

type Out = Omit<Finding, "id" | "ruleKey" | "check" | "category">;
const finding = (key: string, f: Out): Finding => ({ id: `doc-${key}`, ruleKey: `doc:${key}`, check: "boilerplate", category: CATEGORY, ...f });

export const DOCUMENT_CHECKS: { key: string; title: string; severity: Severity; when: string }[] = [
  { key: "defined-twice", title: "Term defined twice", severity: "important", when: "A term is defined in two places with different wording" },
  { key: "undefined", title: "Defined term used but never defined", severity: "important", when: "A term that is normally defined (Services, Fees, Effective Date, Premises …) is used capitalised at least twice and never defined" },
  { key: "mixed-names", title: "One party called by two names", severity: "drafting", when: "Two names for the same role (e.g. Vendor and Service Provider) are both used capitalised" },
  { key: "cross-reference", title: "Reference to a clause that does not exist", severity: "important", when: "\"Clause 15.12\" when the numbering has no 15.12 (only when the contract numbers that level)" },
  { key: "conflict-termination", title: "Conflicting termination rights", severity: "important", when: "One clause lets either party terminate and another denies a party that right" },
  { key: "conflict-publicity", title: "Conflicting publicity terms", severity: "important", when: "One clause needs both parties' consent for publicity and another lets a party publish without it" },
  { key: "duplicate", title: "Same clause in two places", severity: "important", when: "Two clauses share a heading and say different things" },
  { key: "annexure-missing", title: "Annexure referred to but not attached", severity: "important", when: "An annexure, schedule, appendix or exhibit is referred to but has no heading of its own in the document" },
  { key: "annexure-numbering", title: "Annexure numbered two ways", severity: "drafting", when: "The body refers to Annexure 1 where the annexure is headed Annexure I, or the other way round" },
  { key: "annexure-unreferred", title: "Annexure attached but never referred to", severity: "drafting", when: "An attached annexure is never referred to in the body" },
  { key: "precedence", title: "Annexure prevails over the agreement", severity: "critical", when: "The order-of-precedence clause lets an annexure, proposal, statement of work or purchase order prevail over the main agreement" },
  { key: "placeholders", title: "Blanks left to fill", severity: "important", when: "Any [●], [TBD], XX, ____ or other blank is left in the document" },
  { key: "survival", title: "Clauses that should survive termination", severity: "important", when: "Confidentiality, IP, indemnity or data protection clauses are in the contract but not said to survive" },
  { key: "list-connectors", title: "\"and\" or \"or\" on the wrong item of a list", severity: "drafting", when: "In a lettered or numbered list, \"; and\" or \"; or\" ends an item other than the second last" },
  { key: "carried-over", title: "Name from another agreement", severity: "critical", when: "The contract names an organisation that is the counterparty of another contract in the register, not this one" },
];

export function runDocumentCheck(input: {
  doc: DocText;
  segments: Segment[];
  counterparty?: string;
  donor?: string;
  register: RegisterRecord[];
  matchedRecord?: RegisterRecord | null;
}): Finding[] {
  const { doc, segments } = input;
  const out: Finding[] = [];
  const at = (index: number): Located => doc.sentenceAt(index);

  // ── Defined terms ──
  const defs = definedTerms(doc.flat);
  for (const [term, list] of defs) {
    const means = list.filter((d) => d.kind === "means");
    const distinct = new Set(list.map((d) => d.body));
    if (list.length > 1 && means.length >= 1 && distinct.size > 1) {
      out.push(
        finding(`defined-twice-${slug(term)}`, {
          title: `"${term}" is defined twice`,
          detail: `"${term}" is defined in ${list.length} places. Check that they say the same thing, and keep one definition.`,
          severity: "important",
          status: "warning",
          ...at(list[1].index),
          recommendation: `Define "${term}" once and refer to that definition elsewhere.`,
        })
      );
    }
  }
  const definedLower = new Set([...defs.keys()].map((t) => t.toLowerCase()));
  for (const term of COMMON_TERMS) {
    if (definedLower.has(term.toLowerCase())) continue;
    // defined without quotes: "Confidential Information means …"
    if (new RegExp(`\\b${term}\\s+(?:shall\\s+)?(?:means?|has the meaning|includes?|refers to)\\b`).test(doc.flat)) continue;
    const uses = [...doc.flat.matchAll(new RegExp(`\\b(?:the|such|any|all|of|said|these|those)\\s+${term}\\b`, "g"))];
    if (uses.length < 2) continue;
    out.push(
      finding(`undefined-${slug(term)}`, {
        title: `"${term}" is used as a defined term but never defined`,
        detail: `"${term}" is capitalised ${uses.length} times as if defined, but the contract does not say what it means.`,
        severity: "important",
        status: "warning",
        ...at(uses[0].index!),
        recommendation: `Add a definition of "${term}", or describe it in plain words where it is used.`,
      })
    );
  }
  for (const group of ROLE_SYNONYMS) {
    const used = group.filter((t) => [...doc.flat.matchAll(new RegExp(`\\bthe\\s+${t}\\b`, "g"))].length >= 2);
    if (used.length < 2 || used.filter((t) => definedLower.has(t.toLowerCase())).length > 1) continue;
    const first = doc.flat.search(new RegExp(`\\bthe\\s+${used[1]}\\b`));
    out.push(
      finding(`mixed-names-${slug(used.join("-"))}`, {
        title: `"${used[0]}" and "${used[1]}" both used`,
        detail: `The contract uses ${used.map((u) => `"${u}"`).join(" and ")} for what looks like one party. Use the defined name throughout.`,
        severity: "drafting",
        status: "warning",
        ...at(first),
        recommendation: "Use one defined name for each party throughout.",
      })
    );
  }

  // ── Cross-references ──
  const numbers = clauseNumbers(doc.full);
  const depthCount = (d: number) => [...numbers].filter((n) => n.split(".").length === d).length;
  const badRefs = new Map<string, number>();
  for (const m of doc.flat.matchAll(/\b(?:clause|clauses|article|para(?:graph)?|section|sub-clause)\s+(\d{1,2}(?:\.\d{1,2}){0,3})(?![\d.]*\d)(?![A-Za-z])/gi)) {
    const ref = m[1];
    const after = doc.flat.slice(m.index! + m[0].length, m.index! + m[0].length + 90);
    // "section 11 of the Arbitration and Conciliation Act" is a statute, not this contract
    // "section 11 of the Arbitration Act", "section 8 company": statutes, not this contract
    if (/^\s*(?:\([^)]{1,6}\)\s*)*(?:of|under|read with)\s+(?!this\b|these\b|the (?:agreement|contract|deed|mou|memorandum of understanding)\b)/i.test(after)) continue;
    if (/^\s*(?:\([^)]{1,6}\)\s*)*compan/i.test(after)) continue;
    const depth = ref.split(".").length;
    const parent = ref.split(".").slice(0, -1).join(".");
    if (depthCount(depth) < 3) continue; // the contract does not number at this level
    if (parent && !numbers.has(parent)) continue;
    if (!numbers.has(ref) && !badRefs.has(ref)) badRefs.set(ref, m.index!);
  }
  for (const [ref, index] of [...badRefs].slice(0, 5)) {
    out.push(
      finding(`cross-reference-${ref.replace(/\./g, "-")}`, {
        title: `Reference to clause ${ref}, which does not exist`,
        detail: `The contract refers to clause ${ref}, but its numbering has no clause ${ref}.`,
        severity: "important",
        status: "issue",
        ...at(index),
        recommendation: "Correct the reference to the clause it is meant to point to.",
      })
    );
  }

  // ── Conflicting clauses ──
  const anyTerminate = doc.find(/\b(?:either|each|both)\s+part(?:y|ies)\s+(?:may|shall be entitled to|can|shall have the right to)\s+terminate/i);
  const noTerminate = doc.find(/(?:shall|will) (?:have|has) no right to terminate|(?:shall|will) not be entitled to terminate|only (?:the )?[A-Z][A-Za-z]+(?: [A-Z][A-Za-z]+)? (?:may|shall be entitled to|has the right to|shall have the right to) terminate/);
  if (anyTerminate && noTerminate)
    out.push(
      finding("conflict-termination", {
        title: "Termination rights conflict",
        detail: `One clause lets either party terminate, but another says: "${excerpt(noTerminate.quote, 160)}"`,
        severity: "important",
        status: "warning",
        quote: anyTerminate.quote,
        page: anyTerminate.page,
        recommendation: "Decide who may terminate and on what notice, and make both clauses say the same.",
      })
    );
  const publicityConsent = doc.find(
    /(?:publicity|publici[sz]e|press release|announcement|use (?:of )?(?:the|its|their|each other'?s?) (?:name|logo|trade ?marks?))[^.]{0,160}prior (?:written )?(?:consent|approval) of (?:both|each|the other|all)|prior (?:written )?(?:consent|approval) of (?:both|each|the other|all) part(?:y|ies)[^.]{0,160}(?:publicity|publici[sz]e|press|announcement|name|logo)/i
  );
  const publicityFree = doc.find(/may (?:publish|publici[sz]e|use|disclose|share)[^.]{0,160}without (?:the )?(?:need for |requiring )?(?:any )?(?:prior )?(?:written )?(?:consent|approval|permission)/i);
  if (publicityConsent && publicityFree)
    out.push(
      finding("conflict-publicity", {
        title: "Publicity terms conflict",
        detail: `One clause needs consent before publicity, but another lets a party publish without it: "${excerpt(publicityFree.quote, 160)}"`,
        severity: "important",
        status: "warning",
        quote: publicityConsent.quote,
        page: publicityConsent.page,
        recommendation: "Make the publicity terms consistent. Keep our right to use outputs for donor reporting and impact communications.",
      })
    );

  // ── Duplicates ──
  const byHeading = new Map<string, Segment[]>();
  for (const s of segments) {
    const h = s.heading.toLowerCase().replace(/^(?:\d+(?:\.\d+)*\.?|\(?[a-z]\)|[ivx]+[.)])\s+/, "").replace(/[^a-z ]+/g, " ").replace(/\s+/g, " ").trim();
    // only real headings: an untitled clause's "heading" is its first words
    if (/…$|\.\.\.$/.test(s.heading) || s.heading.split(/\s+/).length > 8) continue;
    if (h.length < 5 || /^(?:definitions?|general|miscellaneous|recitals?|whereas|parties|schedule|annexure|notes?)\b/.test(h) || s.type === "signatures") continue;
    byHeading.set(h, [...(byHeading.get(h) ?? []), s]);
  }
  for (const [h, list] of byHeading) {
    if (list.length < 2) continue;
    const texts = new Set(list.map((s) => s.text.replace(/\s+/g, " ").trim()));
    if (texts.size < 2) continue;
    out.push(
      finding(`duplicate-${slug(h)}`, {
        title: `"${list[1].heading}" appears twice`,
        detail: `Two clauses headed "${list[1].heading}" say different things (pages ${list.map((s) => s.page).join(" and ")}).`,
        severity: "important",
        status: "warning",
        quote: excerpt(list[1].text, 200),
        page: list[1].page,
        recommendation: "Keep one version of the clause and delete the other, so the two cannot be read against each other.",
      })
    );
  }

  // ── Annexures and precedence ──
  const attached = new Map<string, number>();
  for (const m of doc.full.matchAll(/(?:^|\n)[ \t]*(annexure|annex|schedule|appendix|exhibit|attachment)[ \t:.\-–—]*([A-Z]|[IVX]{1,4}|\d{1,2})\b[^\n]{0,80}(?=\n|$)/gi)) {
    const key = `${norm(m[1])} ${m[2].toUpperCase()}`;
    if (!attached.has(key)) attached.set(key, m.index! + m[0].indexOf(m[1]));
  }
  const referred = new Map<string, number>();
  for (const m of doc.flat.matchAll(/\b(annexure|annex|schedule|appendix|exhibit|attachment)[\s:\-–—]*([A-Z]|[IVX]{1,4}|\d{1,2})\b/gi)) {
    const after = doc.flat.slice(m.index! + m[0].length, m.index! + m[0].length + 80);
    if (/^\s*(?:to|of|under)\s+(?:the\s+)?[A-Z][^.]{0,60}?\b(?:Act|Rules|Code)\b/.test(after)) continue; // "Schedule VII to the Companies Act"
    if (/^[a-z]/.test(m[2]) && m[2].length === 1) continue; // "schedule a meeting"
    const key = `${norm(m[1])} ${m[2].toUpperCase()}`;
    if (key === "schedule VII" && doc.has(/companies act|\bcsr\b/i)) continue; // Schedule VII of the Companies Act
    // a reference is any mention that is not the annexure's own heading
    if (attached.get(key) === m.index) continue;
    if (!referred.has(key)) referred.set(key, m.index!);
  }
  const hasAnnexures = attached.size > 0;
  // "Annexure 1" referred to where "Annexure I" is attached: the same annexure, numbered two ways
  const twin = (key: string) => {
    const [word, n] = key.split(" ");
    const other = /^\d+$/.test(n) ? ROMAN[Number(n)] : String(ROMAN.indexOf(n));
    return other && other !== "-1" ? `${word} ${other}` : "";
  };
  const renumbered = new Set<string>();
  for (const [key, index] of referred) {
    if (attached.has(key)) continue;
    const same = twin(key);
    if (same && attached.has(same)) {
      renumbered.add(same);
      out.push(
        finding(`annexure-numbering-${slug(key)}`, {
          title: `${cap(key)} is attached as ${cap(same)}`,
          detail: `The contract refers to ${cap(key)}, but the annexure is headed ${cap(same)}. Use one numbering style throughout.`,
          severity: "drafting",
          status: "warning",
          ...at(index),
          recommendation: `Refer to it as ${cap(same)} everywhere, or renumber the annexures.`,
        })
      );
      continue;
    }
    if (!hasAnnexures && referred.size > 4) break; // annexures kept as separate files
    out.push(
      finding(`annexure-missing-${slug(key)}`, {
        title: `${cap(key)} is referred to but not attached`,
        detail: `The contract refers to ${cap(key)}, but it is not in this document.`,
        severity: "important",
        status: "warning",
        ...at(index),
        recommendation: `Attach ${cap(key)} before signing, or remove the reference.`,
      })
    );
  }
  for (const [key, index] of attached) {
    if (referred.has(key) || renumbered.has(key)) continue;
    out.push(
      finding(`annexure-unreferred-${slug(key)}`, {
        title: `${cap(key)} is attached but never referred to`,
        detail: `${cap(key)} is attached, but the agreement never says what it is for.`,
        severity: "drafting",
        status: "warning",
        ...doc.sentenceAt(Math.min(doc.flat.length - 1, Math.max(0, index))),
        recommendation: `Refer to ${cap(key)} in the clause it supports, or remove it.`,
      })
    );
  }
  const precedence = doc.find(
    /(?:conflict|inconsisten|discrepanc|repugnan)[^.]{0,240}?\b(?:the (?:terms|provisions) of (?:the |any )?)?(annexures?|schedules?|appendi(?:x|ces)|exhibits?|statement of work|sow|proposal|purchase order|work order|quotation|terms and conditions of the [a-z ]{3,30})\b[^.;]{0,80}?(?:shall|will) (?:prevail|take precedence|govern|override)/i
  );
  const winner = precedence
    ? [...precedence.match[0].matchAll(/\b(agreement|contract|annexures?|schedules?|appendi(?:x|ces)|exhibits?|statement of work|sow|proposal|purchase order|work order|quotation|terms and conditions of the [a-z ]{3,30})\b/gi)].pop()?.[1] ?? ""
    : "";
  if (precedence && winner && !/^(?:agreement|contract)$/i.test(winner))
    out.push(
      finding("precedence", {
        title: `The ${winner.toLowerCase()} prevails over the agreement`,
        detail: `If they conflict, the ${winner.toLowerCase()} wins over the main agreement. If the counterparty drafted it, it can override our protections.`,
        severity: "critical",
        status: "warning",
        quote: precedence.quote,
        page: precedence.page,
        recommendation: "Make the main agreement prevail over its annexures, or check who drafted the annexure and that it takes nothing away from the agreement.",
      })
    );

  // ── Blanks ──
  // "XX" is clause twenty where clauses are numbered in roman numerals
  const roman = /\b(?:XI|XII|XIII|XIV|XV|XVI|XVII|XVIII|XIX)\b/.test(doc.flat);
  const blanks = [...doc.flat.matchAll(BLANK)].filter((m) => !(roman && /^X{2,3}$/.test(m[0]))).map((m) => ({ text: m[0].trim(), index: m.index! }));
  if (blanks.length) {
    const shown = [...new Set(blanks.map((b) => excerpt(b.text, 40)))].slice(0, 10);
    out.push(
      finding("placeholders", {
        title: `${blanks.length} blank${blanks.length === 1 ? "" : "s"} left to fill`,
        detail: `Blanks found: ${shown.map((s) => `"${s}"`).join(", ")}${blanks.length > shown.length ? ` (${blanks.length} in all)` : ""}. Fill each one before signing, and check it measures the right thing.`,
        severity: "important",
        status: "issue",
        ...at(blanks[0].index),
        recommendation: "Fill every blank, or delete the wording around it, so nothing is signed incomplete.",
      })
    );
  }

  // ── Survival ──
  // topics the contract has a clause for (a passing mention is not enough)
  const topics = SURVIVAL_TOPICS.filter((t) => segments.some((s) => t.types.includes(s.type)));
  const lasting = topics.filter((t) => ["confidentiality", "intellectual property", "indemnity", "data protection"].includes(t.label));
  if (lasting.length) {
    const survival = doc.findAll(/surviv(?:e|es|al|ing)|notwithstanding (?:the )?(?:expiry|termination)|(?:continue|remain) (?:in (?:full )?force|binding|to apply|in effect|to bind)[^.]{0,60}(?:after|beyond|following|notwithstanding) (?:the )?(?:expiry|termination|end)/i, 6);
    if (!survival.length) {
      out.push(
        finding("survival", {
          title: "Nothing is said to survive termination",
          detail: `The contract has ${lasting.map((t) => t.label).join(", ")} terms, but does not say any of them continue after it ends.`,
          severity: "important",
          status: "issue",
          recommendation: `Add a survival clause covering ${lasting.map((t) => t.label).join(", ")}.`,
        })
      );
    } else {
      const text = survival.map((s) => s.quote).join(" ");
      const headings = [...text.matchAll(/\b(?:[Cc]lauses?|[Aa]rticles?|[Ss]ections?|CLAUSES?|ARTICLES?)\s+((?:(?:\d{1,2}(?:\.\d{1,2})*|[IVX]{1,5})\b(?:\s*(?:,|and|&|to)\s*)?)+)/g)]
        .flatMap((m) => m[1].split(/\s*(?:,|and|&|to)\s*/))
        .map((n) => headingOf(doc.full, n.trim()))
        .join(" ");
      const said = `${text} ${headings}`;
      // a survival clause that lists clause numbers we could not read is given the benefit of the doubt
      const unread = /\d|\b[IVX]{1,5}\b/.test(text) && !headings.trim();
      const missing = unread ? [] : lasting.filter((t) => !t.survives.test(said));
      if (missing.length)
        out.push(
          finding("survival", {
            title: `${cap(missing.map((t) => t.label).join(", "))} not said to survive`,
            detail: `The survival clause does not cover ${missing.map((t) => t.label).join(", ")}, which the contract contains.`,
            severity: "drafting",
            status: "warning",
            quote: survival[0].quote,
            page: survival[0].page,
            recommendation: `Add ${missing.map((t) => t.label).join(", ")} to the clauses that survive termination.`,
          })
        );
    }
  }

  // ── List connectors ──
  const wrong = listConnectorSlips(doc.full);
  if (wrong.length) {
    const first = doc.flat.indexOf(wrong[0].slice(0, 40));
    out.push(
      finding("list-connectors", {
        title: `"and" or "or" on the wrong item of a list`,
        detail: `In ${wrong.length === 1 ? "a list" : `${wrong.length} lists`}, "; and" or "; or" ends an item that is not the second last, e.g. "${excerpt(wrong[0], 120)}".`,
        severity: "drafting",
        status: "warning",
        ...(first >= 0 ? doc.sentenceAt(first) : {}),
        recommendation: "Put \"and\" or \"or\" after the second-last item of each list only.",
      })
    );
  }

  // ── Names carried over from another agreement ──
  const own = input.matchedRecord ? groupKey(input.matchedRecord) : "";
  const seen = new Set<string>();
  for (const r of input.register) {
    const key = groupKey(r);
    if (!key || key === own || seen.has(key)) continue;
    seen.add(key);
    if (input.counterparty && recordNames(r).some((n) => mentions(input.counterparty!, n))) continue;
    if (input.donor && recordNames(r).some((n) => mentions(input.donor!, n))) continue;
    if (r.donor && doc.lower.includes(r.donor.toLowerCase())) continue;
    const hit = recordNames(r).map((n) => mentions(doc.flat, n)).find(Boolean);
    if (!hit) continue;
    // a party or signatory: in the opening (after any e-stamp page) or the signature block,
    // and not one of a list of examples ("organisations such as …")
    if (hit.start > 9000 && hit.start < doc.flat.length - 3000) continue;
    const sentence = doc.sentenceAt(hit.start).quote;
    if (/such as|including|e\.g\.|for example/i.test(sentence) || (sentence.match(/,/g) ?? []).length >= 4) continue;
    out.push(
      finding(`carried-over-${slug(key).slice(0, 40)}`, {
        title: `Names ${r.counterparty}, the counterparty of another agreement`,
        detail: `The contract names ${r.counterparty}, who the register lists for another agreement${r.programme ? ` (${r.programme})` : ""}. If the name is left over from an earlier agreement, replace it. If it belongs here, ignore this point.`,
        severity: "critical",
        status: "warning",
        ...doc.sentenceAt(hit.start),
        recommendation: "Check every party name, signatory, amount and date against this deal before signing.",
      })
    );
    if (out.filter((f) => f.ruleKey?.startsWith("doc:carried-over")).length >= 3) break;
  }

  // rule keys of repeatable checks share one key per check
  return out.map((f) => ({ ...f, ruleKey: `doc:${f.id.slice(4).replace(/^(defined-twice|undefined|mixed-names|cross-reference|duplicate|annexure-missing|annexure-numbering|annexure-unreferred|carried-over)-.*$/, "$1")}` }));
}

// ── helpers ──

const slug = (t: string) => t.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
const cap = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);
const ROMAN = ["", "I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX", "X"];
const norm = (w: string) => (w.toLowerCase() === "annex" ? "annexure" : w.toLowerCase());

// Terms contracts normally define; used capitalised without a definition they are ambiguous.
const COMMON_TERMS = [
  "Services",
  "Fees",
  "Deliverables",
  "Confidential Information",
  "Effective Date",
  "Execution Date",
  "Commencement Date",
  "Project",
  "Programme",
  "Premises",
  "Purpose",
  "Representatives",
  "Applicable Law",
  "Budget",
  "Grant",
  "Scope of Work",
  "Intellectual Property",
  "Personal Data",
  "Affiliates",
  "Work Product",
  "Licence Fee",
  "Security Deposit",
  "Lock-in Period",
];

// Names for one role that should not be mixed in one contract.
const ROLE_SYNONYMS = [
  ["Vendor", "Service Provider", "Supplier", "Contractor", "Consultant"],
  ["Client", "Customer", "Service Recipient"],
  ["Lessor", "Licensor", "Landlord"],
  ["Lessee", "Licensee", "Tenant"],
  ["Grantor", "Donor", "Funder"],
  ["Grantee", "Implementing Agency", "Implementation Partner"],
];

type Definition = { kind: "means" | "inline"; body: string; index: number };

// "X" means … / ("X") / hereinafter referred to as "X"
export function definedTerms(text: string): Map<string, Definition[]> {
  const out = new Map<string, Definition[]>();
  const add = (term: string, d: Definition) => {
    const t = term.replace(/\s+/g, " ").trim();
    if (t.length < 2 || t.length > 50) return;
    const key = [...out.keys()].find((k) => k.toLowerCase() === t.toLowerCase()) ?? t;
    out.set(key, [...(out.get(key) ?? []), d]);
  };
  for (const m of text.matchAll(/["“]([A-Z][A-Za-z0-9 '’&/-]{1,50})["”]\s*(?:shall\s+)?(?:means?|has the meaning|shall have the meaning|refers to|includes?)\b([^;\n."“]{0,160})/g))
    add(m[1], { kind: "means", body: m[2].toLowerCase().replace(/[^a-z0-9]+/g, " ").trim().slice(0, 80), index: m.index! });
  for (const m of text.matchAll(/(?:referred to as|called)\s+(?:the\s+)?["“]([A-Z][A-Za-z0-9 '’&/-]{1,50})["”]|\(\s*(?:the\s+)?["“]([A-Z][A-Za-z0-9 '’&/-]{1,50})["”]\s*\)/g))
    add(m[1] ?? m[2], { kind: "inline", body: text.slice(Math.max(0, m.index! - 120), m.index!).toLowerCase().replace(/[^a-z0-9]+/g, " ").trim().slice(-60), index: m.index! });
  return out;
}

// Clause numbers that start a line: "1.", "4.2", "15.11 ".
function clauseNumbers(full: string): Set<string> {
  const set = new Set<string>();
  for (const m of full.matchAll(/(?:^|\n)[ \t]*(?:clause[ \t]+|article[ \t]+)?(\d{1,2}(?:\.\d{1,2}){0,3})[.)]?[ \t]+(?=\S)/gi)) set.add(m[1]);
  return set;
}

// The heading of clause "7", "4.2" or "XV", so a survival clause that lists
// numbers can be read for its topics.
function headingOf(full: string, n: string): string {
  if (!/^(?:\d|[IVX]+$)/.test(n)) return "";
  const m = new RegExp(`(?:^|\\n)[ \\t]*(?:clause |article )?${n.replace(/\./g, "\\.")}[.):]?[ \\t]+([^\\n]{2,80})`, "i").exec(full);
  return m ? m[1] : "";
}

const SURVIVAL_TOPICS = [
  { label: "confidentiality", types: ["confidentiality"], present: /confidential information|keep (?:it )?confidential/i, survives: /confidential/i },
  { label: "intellectual property", types: ["ip"], present: /intellectual property/i, survives: /intellectual property|\bip\b|ownership/i },
  { label: "indemnity", types: ["indemnity"], present: /\bindemnif/i, survives: /indemn/i },
  { label: "data protection", types: ["data_protection"], present: /data protection|personal data/i, survives: /data|privacy/i },
  { label: "payment", types: ["payment"], present: /\bpayments?\b|\bfees\b|\binvoice/i, survives: /payment|fees|dues|amounts? (?:due|payable|owed)|accrued/i },
  { label: "audit", types: ["audit"], present: /\baudit\b|books of accounts?|inspection of records/i, survives: /audit|records|books|inspection/i },
  { label: "dispute resolution", types: ["dispute_resolution", "governing_law"], present: /arbitrat|dispute resolution|governing law/i, survives: /dispute|arbitrat|governing law|jurisdiction/i },
];

// Placeholders and blanks: [●], [TBD], [LESSOR NAME], XX, ____, <<…>>, {{…}}.
const BLANK =
  /\[\s*(?:●|•|\.{2,}|…|_+|x{2,}|tbd|tbc|insert[^\]]{0,60}|add[^\]]{0,60}|[A-Z][A-Z0-9 ,.\/&'’()-]{2,60}|●[^\]]{0,60})\s*\]|<<[^>]{1,60}>>|\{\{[^}]{1,60}\}\}|_{4,}|\bX{2,}\b|\bTB[DC]\b|\.{8,}/g;

// Items of a lettered or roman-numbered list whose "; and" / "; or" is misplaced.
function listConnectorSlips(full: string): string[] {
  const lines = full.split("\n");
  const slips: string[] = [];
  let items: string[] = [];
  const flush = () => {
    if (items.length >= 3) {
      items.forEach((it, i) => {
        if (i !== items.length - 2 && /;\s*(?:and|or)\s*$/i.test(it)) slips.push(it.replace(/\s+/g, " ").trim());
      });
    }
    items = [];
  };
  for (const line of lines) {
    if (/^\s*\(?(?:[a-z]|[ivx]{1,4})\)\s+\S/.test(line)) items.push(line);
    else if (!line.trim()) flush();
    else if (items.length) items[items.length - 1] += " " + line.trim();
    else flush();
  }
  flush();
  return slips;
}
