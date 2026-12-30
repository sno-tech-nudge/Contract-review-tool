# Review engine: rebuild specification

This document describes, in pipeline order, everything the contract review engine computes, precisely enough to reimplement it in another system and get the same findings, scores and wording. It describes the code as it stands; where the code does something odd, that is described too (and collected in [section 20](#20-quirks-a-rebuild-must-copy-or-consciously-fix)) so that a rebuild can either copy it or change it on purpose.

Built-in lists and numbers (contract types, clause types and their keyword signals, baseline clause lists, entity signals and profiles, legal rule metadata, model clauses, thresholds, risk weights) are exported to [`knowledge.json`](knowledge.json), generated from `src/lib/portability/knowledge.ts` by `npm run knowledge` (`npm run knowledge -- --check` fails if the committed copy is stale). This document refers to it as `K` (for example `K.clauseTypes`) and explains how each value is used rather than repeating the lists. Rule logic (which regexes, in which order) is only here.

## Contents

1. [Conventions](#1-conventions)
2. [Pipeline overview](#2-pipeline-overview)
3. [Text extraction](#3-text-extraction)
4. [DocText: flat text, sentences, find](#4-doctext-flat-text-sentences-find)
5. [Contract type detection](#5-contract-type-detection)
6. [Entity detection and profiles](#6-entity-detection-and-profiles)
7. [Clause segmentation](#7-clause-segmentation)
8. [Clause typing](#8-clause-typing)
9. [Word matching: TF-IDF](#9-word-matching-tf-idf)
10. [Learned types and the meaning layer](#10-learned-types-and-the-meaning-layer)
11. [Boilerplate check](#11-boilerplate-check)
12. [Custom clauses](#12-custom-clauses)
13. [Legal checks](#13-legal-checks)
14. [Key terms, amounts and contract facts](#14-key-terms-amounts-and-contract-facts)
15. [Business rules](#15-business-rules)
16. [Calibration from feedback](#16-calibration-from-feedback)
17. [Assembling the result](#17-assembling-the-result)
18. [Clause library import and interpretation](#18-clause-library-import-and-interpretation)
19. [Finding catalogue](#19-finding-catalogue)
20. [Quirks a rebuild must copy or consciously fix](#20-quirks-a-rebuild-must-copy-or-consciously-fix)
21. [Checking a rebuild against this engine](#21-checking-a-rebuild-against-this-engine)

---

## 1. Conventions

- **Regexes are JavaScript (ECMAScript 2018+).** They rely on: variable-length lookbehind (`(?<!non[\s-]*)`), lookahead, lazy quantifiers, `\b` meaning an ASCII word boundary (`\w` = `[A-Za-z0-9_]`), and the `i` flag folding ASCII case. A rebuild in .NET can use them almost verbatim (use `RegexOptions.ECMAScript` only where it does not break lookbehind; otherwise check `\w`/`\b` stay ASCII). Python `re` cannot do variable-length lookbehind: use the `regex` package. Java needs bounded lookbehind rewrites.
- **Flags matter.** Most patterns are case-insensitive (`/i`). A few are deliberately case-sensitive; this is called out each time. Note the helper semantics in section 4: `find` keeps the pattern's own flags, `findAll` always uses `gi`, `has` always uses `i`.
- **"Lower-cased" means `String.prototype.toLowerCase()`; "collapsed" means every run of whitespace (`\s+`) replaced by one space.**
- **Rounding**: `Math.round(x * 100) / 100` is "rounded to 2 decimals"; percentages shown to people are `Math.round(x * 100)`.
- **Sorting is stable** (JavaScript `Array.prototype.sort` is stable). Where two items tie, the earlier one in input order wins. "Best" searches use strict `>`, so the first maximum wins.
- `lowerLabel(label)` lower-cases every word that is one capital followed by lower-case letters, keeping acronyms: "Grant agreement" → "grant agreement", "CSR agreement" stays, "MoU" stays, "Partnership / collaboration" → "partnership / collaboration". Used whenever a label sits mid-sentence. Plurals are formed by appending `s` to the lowered label (so "MoUs", "service / vendor agreements"), except where `pluralTypeName` is used (section 18).

## 2. Pipeline overview

Entry point: `computeReview(input: ReviewInputs): Promise<ReviewResult>` in `src/lib/review/engine.ts`. It does no database reads itself except the embedding cache (section 10). `runReview` in `src/lib/review/run.ts` loads the inputs and stores the result.

### 2.1 Inputs (`ReviewInputs`) and how `run.ts` fills them

| Input | Source in `runReview` |
| --- | --- |
| `pages: string[]` | `Document.pagesJson` (one string per page, stored at ingest, section 3) |
| `contractType` | `opts.contractType` if it is a valid key; else `Document.contractType` if non-empty; else `detected.type`. Then, when nobody has confirmed the type, the contract register may decide it (section 14.5) |
| `detected` | `guessContractType(pages.join("\n\n"), models)` (section 5), plus `fromRegister` when the register decided the type (section 14.5) |
| `entity` | `normaliseEntity(Document.entity)`: `nudge`, `delta`, `spark`, `ntpl`, `usa` or empty, set at ingest; a legacy `aic` becomes `delta` (section 6) |
| `factsJson`, `counterparty` | `Document.factsJson`, `Document.counterparty` (reviewer-entered) |
| `repository` | every `Document` with `kind = "REPOSITORY"`: `id, title, fileName, contractType, entity, isTemplate, text, clauses[{heading, text, clauseType}]`. No `orderBy` (see section 20) |
| `library` | `LibraryClause` rows ordered by `position` ascending, every status (`id, topic, clauseType, variant, label, title, text, validFor, jurisdiction, status, reviewNote`) |
| `clauseReviews` (optional) | `ClauseReview` rows with a `view` other than `use` and a non-empty `note`, ordered by `textKey`: `textKey, view, note, reviewer, clauseType, text`. Omitted in the parity fixtures unless the fixture brings its own (`clause-review-lens`) |
| `customClauses` | `CustomClause` rows ordered by `category`, then `name` |
| `businessRules` | `BusinessRule` rows ordered by `createdAt` ascending (starter rules are seeded once first, section 15) |
| `register` (optional) | every `RegisterEntry` row (without timestamps), ordered by `programme`, `counterparty`, `entity` (`loadRegister`, section 14.4); a parity fixture may carry its own invented `register` |
| `disabledLegalRules` | ids of `LegalRuleSetting` rows with `enabled = false` |
| `legalOverrides` (optional) | per rule id, the team's `severity` (when set) and `exceptions` from `LegalRuleSetting` (`loadLegalSettings`); omitted in the parity fixtures |
| `calibration` | section 16 |
| `models` | TF-IDF nearest-neighbour models from `TrainingExample` rows (section 10) |
| `clauseExamples` | every `TrainingExample` with `kind = "clause_type"`, `fromPerson = !sourceId.startsWith("library:")` |
| `useMeaning` | always `true` in `run.ts` |
| `previous` | the review's earlier result if the review exists and is `COMPLETE`, read with `readResult` (severities saved under the old scale are mapped on read, section 17.4) |
| `ai` | `{status: "pending", model}` if an AI key is configured (`aiEnabled()` and `aiModel()` in `src/lib/ai/provider.ts`: a Gemini key, or an Anthropic key when there is no Gemini key), else `{status: "off"}` |

If `opts.contractType` was given and accepted, `run.ts` also records it as a training example (`learnContractType`), before computing. If the chosen type differs from the stored one, the document's type is updated.

### 2.2 Steps

`REVIEW_STAGES` (`K.reviewStages`) are progress labels only. The computation is:

1. `doc = new DocText(pages)` (section 4).
2. `segments = segment(doc)` (section 7).
3. If `useMeaning`: `semantic = embedReview(...)` (section 10). If it returned vectors, `segments = applyLearnedTypes(segments, semantic.segments, clauseExamples)`; otherwise (model unavailable) `segments = segment(doc, learnedClauseType)` i.e. re-segment with the word-matching override.
4. `boilerplate = runBoilerplateCheck(...)` (section 11).
5. Custom clauses (section 12): `custom = runCustomClauseCheck(...)`; its findings are appended to the boilerplate findings; coverage becomes `expected += custom.expected`, `present += min(custom.present, custom.expected)`.
6. `keyTerms = extractKeyTerms(doc)`; `facts = contractFacts(doc, keyTerms, factsJson, counterparty)` (section 14). First, because exceptions on legal and business rules depend on the facts.
6a. `register = runRegisterCheck({doc, contractType, entity, counterparty: facts.counterparty, register, repository})` (section 14.4). When it matched: the counterparty fact is set from it if the contract gave none (source `register`), and `donor` and `programme` facts are added (source `register`), before the legal and business checks.
6b. `whole = runDocumentCheck({doc, segments, counterparty: facts.counterparty, donor: facts.donor, register, matchedRecord: register.context?.record ?? null})` (section 14.6). Its findings are appended to the boilerplate findings (after the custom clause findings).
7. `legal = runLegalCheck(doc, contractType, disabledLegalRules, entity, {overrides: legalOverrides, facts})` (section 13).
8. `business = runBusinessCheck(doc, segments, contractType, businessRules, {entity, facts})` (section 15).
9. `findings = sortFindings(applyCalibration([...boilerplate, ...legal, ...business, ...register], contractType, calibration))` (sections 16, 17). `boilerplate` here already holds the custom clause and whole-document findings.
10. Keep earlier AI findings and summary (section 17.2).
11. `deal = understandDeal({doc, contractType, entity, facts, comparedWith: boilerplate.comparedWith, findings})` (section 17.6), from the calibrated findings of step 9 (earlier AI findings are not included). If it found no role and the previous result's `deal.role.source` is `"ai"`, the earlier AI-read role is kept.
12. Build the result (section 17). `run.ts` then stores `riskScore(result.findings)`.

### 2.3 Output (`ReviewResult`, `src/lib/review/types.ts`)

`contractType`, `entity`, `facts {values, source}`, `detectedType`, `detectedConfidence`, `detectedLearned`, `summary`, `summarySource ("rules" | "ai")`, `keyTerms[]`, `findings[]`, `clauses[]` (one `ClauseMatch` per segment), `comparedWith[]` (top 5 repository documents), `coverage {expected, present, basis, basisCount}`, `checksRun {legalRules, businessRules, repositoryDocs, libraryClauses}`, `ai {status, model?, error?}`, `register` (only when the counterparty is in the contract register; section 14.4), `typeFromRegister` (only when the register decided the type; section 14.5), and `deal` (section 17.6; reviews saved before December 2026 have none).

A `Finding` has `id`, `check` (`boilerplate | legal | business | ai`), `category`, `title`, `detail`, `severity` (`critical | important | drafting | confirm | info`, section 17.4), `status` (`issue | warning | pass`), optional `quote`, `page`, `recommendation`, `reference`, `suggestion {text, source, documentId?, note?}` (`note`: the legal reviewer's note on that wording, section 11.1), `ruleKey`, and `learning {effect, reason, originalSeverity}` when calibration changed it.

---

## 3. Text extraction

`src/lib/extract.ts`, called from `ingest` in `src/lib/contracts/ingest.ts`. Accepted extensions (`ACCEPTED_TYPES`, chosen by the file name's last extension, lower-cased): `.pdf`, `.docx`, `.txt`. Anything else is rejected.

### 3.1 Raw text per type

- **PDF** (`extractPdf`, via `unpdf`'s pdf.js `getDocumentProxy` then `page.getTextContent()` for each page). `pageItemsToText` rebuilds lines from the text items in their given order:
  - skip items whose `str` is not a string;
  - `y = item.transform[5]` (baseline); if there was a previous `y`, this item has a `y`, `|y - lastY| > 2`, and the output does not already end in `\n`, append `\n` first;
  - append `item.str`; if `item.hasEOL`, append `\n`; remember `y` as `lastY` (only when the item has one).
  - Then: `[ \t]+` → one space; ` *\n *` → `\n`; `\n{3,}` → `\n\n`; trim.
  - `pageCount = numPages`; one string per page.
- **Word .docx**: `mammoth.extractRawText`, `\n{3,}` → `\n\n`, trimmed; returned as **one page** (`pageCount = 1`).
- **Text**: the buffer decoded as UTF-8, trimmed, one page.

### 3.2 Cleaning (`cleanPage(page, fromOcr)`)

Applied to every extracted page with `fromOcr = false`, and to OCR text with `fromOcr = true`:

1. Remove NUL characters (`\u0000`): Postgres rejects them.
2. Split into lines; drop any line matching the e-stamp fine print
   `/authenticity of this stamp|onus of checking the legitimacy|in case of any discrepancy please inform|^\s*statutory alert/i`.
3. If `fromOcr`, also drop lines that do not `looksLikeText`:
   - an empty (after trim) line is kept (paragraph break);
   - a bare clause number `/^\(?[0-9ivxIVX]{1,4}[.)]?$/` is kept;
   - otherwise keep only if `words >= 1` and `letters / length >= 0.5` and (`words >= 2` or `length <= 40`), where `letters` = count of `[A-Za-z]`, `words` = count of `[A-Za-z]{3,}`, `length` = trimmed length.
4. Re-join with `\n`, `\n{3,}` → `\n\n`, trim.

### 3.3 OCR merge (`mergeOcr(pages, ocrPages)`)

Scanned PDFs are OCR'd in the browser (`src/lib/ocr-client.ts`: pdf.js renders each page whose text items hold fewer than 30 non-space characters at 1700 px wide with `intent: "print"`, tesseract.js `eng` recognises it; the array has `null` for pages with a text layer). The server merges:

- If `ocrPages` is not an array, or its length differs from `pages.length`, nothing is merged (`usedOcr = false`).
- If the total length of the string entries exceeds `MAX_OCR_CHARS = 2_000_000`, nothing is merged.
- For each page: if the OCR entry is not a string, or the extracted page has `>= SCANNED_PAGE_CHARS (30)` non-whitespace characters, keep the extracted page. Otherwise `cleaned = cleanPage(ocr, true)`; if empty keep the extracted page, else use `cleaned` and set `usedOcr = true`.
- `Document.textSource = usedOcr ? "ocr" : "pdf"` (also `"pdf"` for .docx and .txt).

Anything that re-ingests a stored file (filing a review into the repository) passes the stored `pagesJson` as `ocrPages`, so scanned pages keep their text.

### 3.4 Ingest checks and stored values

After merging, `doc = new DocText(pages)`; if `doc.full` has fewer than 50 non-whitespace characters the upload is rejected. The document stores `text = doc.full`, `pagesJson = JSON(pages)`, `pageCount` (from extraction), the detected or given contract type and entity, and its clauses from segmentation (heading cut to 200 characters, `clauseType = segment.type`, page, position). At ingest the segmentation uses **both** learned-type mechanisms: `segment(doc, learnedClauseType)` and then, if embeddings load, `applyLearnedTypes` (section 10). Stored clause types can later be corrected by people; the boilerplate check trusts the stored type first.

---

## 4. DocText: flat text, sentences, find

`src/lib/text/locate.ts`, class `DocText`. Every check works on one of these.

- `pages`: as given. Page `i` (0-based) starts at offset `starts[i] = sum over earlier pages of (length + 2)`.
- `full = pages.join("\n\n")`.
- `flat = full.replace(/([^\n])\n(?!\n)/g, "$1 ")`: every single line break (one not followed by another `\n` and not preceded by one) becomes a space. Same length as `full`, so offsets line up. Double breaks (paragraphs and page joins) stay.
- `lower = flat.toLowerCase()`.
- `pageAt(offset)`: the last page whose start is `<= offset`, 1-based (1 for offsets before the first start).

### 4.1 Sentence boundaries (`isBoundary(i)`, on `flat`)

Position `i` is a boundary when:
- `flat[i]` is `;`, or
- `flat[i]` is `\n` and `flat[i+1]` is `\n`, or
- `flat[i]` is `.` and the next character is whitespace (or the end of text, treated as a space), and the five characters before `i` (`flat.slice(max(0, i-5), i)`) do **not** match `ABBREVIATIONS`:
  `/(?:\b(?:rs|no|nos|co|ltd|pvt|inc|viz|sr|mr|ms|mrs|dr|st|cl|sec|art|vs|etc|e\.g|i\.e))$/i`.

A full stop not followed by whitespace ("3.1", "Rs.500") is never a boundary.

### 4.2 `sentenceAt(index, max = 280): {quote, page}`

1. `start = index`; while `start > 0`, `!isBoundary(start - 1)` and `index - start < max * 0.6` (168): `start--`.
2. `end = index`; while `end < flat.length`, `!isBoundary(end)` and `end - start < max`: `end++`.
3. If `end - start < 50` and `end < flat.length - 1` (a match on a bare heading): `end++`; skip whitespace; then extend again while not a boundary and `end - start < max`.
4. `quote = flat.slice(start, min(end + 1, flat.length))`, collapsed, leading `[\s,;:)\]]+` removed, trimmed. The boundary character itself (`.` or `;`) is included.
5. `page = pageAt(index)` (the page of the match, not of the sentence start).

### 4.3 Searching

- `find(pattern)`: `new RegExp(pattern.source, pattern.flags without "g")`, executed once on `flat`. Returns `{...sentenceAt(match.index), match}` or `null`. **Keeps the pattern's own flags**, so a pattern without `i` is case-sensitive.
- `findAll(pattern, limit = 20)`: `new RegExp(pattern.source, "gi")` on `flat`, collecting up to `limit` matches, each with `sentenceAt`; on an empty match advance `lastIndex` by one. **Always case-insensitive**, whatever the pattern's flags.
- `has(pattern)`: `new RegExp(pattern.source, "i").test(flat)`. Always case-insensitive.
- `unwrapLines(text)`: `([^\n])\n(?!\n)` → `"$1 "`, `[ \t]{2,}` → one space, trim. Used for suggestion text from repository clauses.
- `excerpt(text, max = 280)`: collapse and trim; if longer than `max`, cut to `max`, drop the trailing partial word (`/\s\S*$/`), append `…`.

Quotes in findings are what the viewer searches for to highlight; reproduce them exactly.

---

## 5. Contract type detection

### 5.1 The phrase counter (`count(text, phrase, cap)`, `src/lib/contracts/classify.ts`)

Used for contract types and clause types. For a phrase:
- prefix `\b` if the phrase starts with a word character, else nothing;
- suffix, if the phrase ends with a word character: when the phrase's **last word** has 5 or more characters, `(?:\w{0,12})\b` (stems take any ending: "indemn" matches "indemnifies"); when shorter, `(?:\w{0,4})\b` (so "term" matches "terms" but not "termination"); if the phrase ends with a non-word character (e.g. `rs.`, `₹`), no suffix;
- the phrase itself is regex-escaped; flags `gi`.
- The count is the number of matches, stopping at `cap` (default 5).

### 5.2 Keyword and title scoring (`detectContractType(fullText)`)

- `all` = `fullText` collapsed and lower-cased; `head = all.slice(0, 6000)` (`K.contractTypeDetection.headCharacters`): signed copies often start with stamp paper, so titles are searched in the opening pages.
- For each type except `other`:
  - `generic = Σ over K.contractTypes[t].signals of (count(head, s, 2) * 2 + count(all, s, 5))`;
  - `score = min(12, generic)` (`genericSignalCap`);
  - if **any** of `K.contractTypes[t].titlePhrases` occurs in `head` (`count(head, p, 1) > 0`), add `titleWeight` once (40; 20 for `mou`, because CSR projects are often called MoUs).
- **CSR override**: `csrMentions = count(all, "corporate social responsibility", 5) + count(all, "csr", 5) + 2 * count(all, "section 135", 2) + 2 * count(all, "schedule vii", 2)`. If `csrMentions >= 2` (`csrOverrideMentions`), add 35 (`csrOverrideBonus`) to `csr`. Money given under a company's CSR obligation is a CSR agreement whatever it calls itself.
- Sort descending by score (stable, in `K.contractTypes` order for ties). If the top score is below 4 (`minimumScore`): `{type: "other", confidence: 0.3}`. Else `confidence = min(0.98, first / (first + second + 1))` rounded to 2 decimals.

### 5.3 Learned override (`guessContractType`, `src/lib/learning/index.ts`)

- `models.contractType` is a `NearestExamples` built from `TrainingExample` rows with `kind = "contract_type"` (one per document a person typed; `text = contractSample(fullText)` = collapsed text, first 6000 characters). See section 9 for the vectors.
- `match = nearest(contractSample(fullText))`. If `match.similarity >= 0.5` (`K.thresholds.learnedTypes.contractMatch`) **and** `match.label !== rules.type`, return `{type: match.label, confidence: round2(similarity), learned: true}`. Otherwise `{...rules, learned: false}`.
- Only a person's explicit choice becomes an example (type picker, folder upload, repository edit). Carried-over guesses pass `learnType: false`.

---

## 6. Entity detection and profiles

`src/lib/contracts/entities.ts`. Entities, in key order: `nudge` (The/Nudge), `delta` (label "AIC delta": the*delta is run by AIC NCore Developmental Impact Foundation, so AIC's names and CIN are among its signals), `spark` (the*spark), `ntpl` (label "NTPL": Nudge Technologies) and `usa` (label "The Nudge Foundation USA"). Signals: `K.entities[].signals`. "nudge technologies" is a signal of `ntpl` only; it no longer detects `nudge`. The `usa` signals are `nudge foundation usa`, `nudge foundation, usa`, `nudge foundation (usa)`, `nudge foundation inc`, `nudge foundation, inc`.

`detectEntity(text)` (`K.entityDetectionOrder`):
1. `flat` = text collapsed and lower-cased. `rest` = `flat` with every `usa` signal replaced by a space (so "Nudge Foundation USA" cannot match The/Nudge's own "nudge foundation" signal).
2. Check `delta`, then `spark`, against `flat` (plain substring); the first with any signal wins (the programmes' own names beat The/Nudge, which may also be named in their agreements; a contract naming AIC NCore is a delta contract).
3. Otherwise, `nudge` if any `nudge` signal is in `rest`.
4. Otherwise, `nudge` if the original text contains `NLF` in capitals as a whole word (`/\bNLF\b/`), the abbreviation The/Nudge's own registers and file names use for Nudge LifeSkills Foundation ("MoU between NLF and ...").
5. Otherwise, `ntpl` if an `ntpl` signal is in `flat` or the original text contains `/\bNTPL\b/` (case-sensitive).
6. Otherwise, `usa` if a `usa` signal is in `flat`.
7. Otherwise empty.

So NLF wins over NTPL and the US foundation when a contract names both (the related-party rule, section 13.7, flags such contracts).

`namedEntities(text)` lists every group legal entity a contract names, for the related-party rule. With `flat` and `rest` as above, it returns, in this order and without duplicates: `delta` if `flat` matches `/aic[\s-]*n[\s-]?core|ncore develop|<AIC's CIN, lower-cased>/` (only AIC NCore's own names: programme names such as the*delta prize do not count); `nudge` if a `nudge` signal is in `rest` or the original text has `/\bNLF\b/`; `ntpl` as in step 5; `usa` as in step 6. `spark` is never returned (the*spark is a programme, not a legal entity).

`ntpl` and `usa` have no constitution profile: they get the general legal rules only (sections 13.3 and 13.7). The AI review's prompt names all five entities ([learning-and-ai.md](learning-and-ai.md), section 2.1.3).

Legacy value: contracts filed while AIC NCore was a separate entity carried `aic`. Migration `0010_aic_is_delta` rewrites stored values, and `normaliseEntity` maps `aic` to `delta` wherever an entity is read (`run.ts` passes `normaliseEntity(Document.entity)` to the engine). A rebuild importing old data should apply the same mapping.

Detection runs at ingest when no entity is given; reviewers can change it. In a review the entity:
- ranks repository suggestions (section 11.6),
- scopes custom clauses and business rules (sections 12, 15),
- switches on the AIC NCore constitution rules for `delta` (section 13.5),
- is used to tell our own party from the counterparty (section 14.3) and to find our role (section 6.1),
- adds a foreign escalation for `usa` (section 17.6).

**Entity profiles** (`src/lib/contracts/entity-profiles.ts`, `K.entities[].profile`; `delta` has AIC NCore's, `nudge` The Nudge Institute's, section 13.6) hold the legal name and, where the documents give them, CIN, PAN, TAN, registered office, directors, objects and limits read from the MoA and AoA. The AIC rules (section 13.5) read `legalName`, `cin`, `pan`, `tan`, `registeredOffice` and `directors` (each director's name is the text before `" ("`).

### 6.1 Our role (`src/lib/contracts/role.ts`)

Every judgement of whether a clause favours us depends on which side we are on, so the review works out our role before anything else (step 1 of the team's legal review approach). `OurRole` is one of `service-recipient`, `service-provider`, `lessee`, `lessor`, `grantor`, `grantee`, `disclosing`, `receiving`, `mutual`, `employer`, `partner`; `ROLE_LABEL` (`K.reviewApproach.deal.roles`) gives the wording shown, e.g. "Service recipient (we pay for the work)".

`TERM_ROLES` maps the defined name a contract gives a party to our role when that party is us (`K.reviewApproach.deal.roleFromDefinedNames`, from `ROLE_TERMS`). Each pattern is anchored (`^…$`, case-insensitive) and the first that matches the whole term decides:

| Defined name | Role |
| --- | --- |
| lessee, licensee, tenant (optional plural `s`) | `lessee` |
| lessor, licensor, landlord, owner (optional plural `s`) | `lessor` |
| service provider, vendor, consultant, contractor, supplier, agency, service agency, implementing partner, implementation partner | `grantee` when the contract type is `grant` or `csr`, else `service-provider` |
| client, customer, service recipient, purchaser, buyer | `service-recipient` |
| grantor, donor, funder, sponsor, funding partner | `grantor` |
| grantee, donee, awardee, beneficiary, beneficiary organisation (or organization), implementing agency, ngo, ngo partner, any words followed by "incubatee" | `grantee` |
| disclosing party, discloser | `disclosing` |
| receiving party, recipient | `receiving` for `nda`; `grantee` for `grant` or `csr`; otherwise none |
| employer, host, host organisation (or organization) | `employer` |
| partner, collaborator, knowledge partner | `partner` |
| company, institute, foundation, organisation (or organization) | `disclosing` for `nda` (our own templates call us "the Company"); `service-recipient` for `service` or `consultancy`; otherwise none |

`DEFINED_NAME` finds a defined name after a party's description:

```
/(?:hereinafter|herein|henceforth)?[\s,]*(?:jointly |individually |collectively )?(?:referred to as|referred as|called|known as)\s+(?:the\s+)?["“'‘]?\s*([A-Z][A-Za-z ]{1,40}?)\s*["”'’)]|\(\s*["“'‘]\s*([A-Z][A-Za-z ]{1,40}?)\s*["”'’]\s*\)/
```

(case-sensitive; the term is group 1 or group 2, trimmed).

`detectRole(doc, contractType, entity): {role, term, quote, page} | null`:
1. `head` = the first 9,000 characters of `doc.flat` (the parties are named there, after any e-stamp certificate); `lower` = `head` lower-cased.
2. Mutual NDA: if the type is `nda` and `head` matches `/\bmutual\b|each party (?:may|shall|will) (?:disclose|receive)|either party (?:may )?disclos|both parties (?:may|wish to|intend to) (?:disclose|exchange)/i`, return `mutual` with an empty term, quoting `sentenceAt(max(0, lower.search(/mutual|each party|either party|both parties/)))`.
3. Our names: the entity's signals when the entity is a known key (none when it is empty, so no role is found), plus `aic ncore` and `aic n core` for `delta`. Every occurrence of each in `lower` is a mention; for `nudge`, every case-sensitive `/\bNLF\b/` in `head` is one too. Mentions are sorted by position.
4. For each mention `at`, in order: run `DEFINED_NAME` on `head.slice(at, at + 600)`. No match, or the match starts more than 450 characters in: next mention. Otherwise:
   - if `TERM_ROLES` gives a role for the term, return it, quoting `sentenceAt(at + match.index)`;
   - else (our defined name is our own name, e.g. "AIC NCore"): run `DEFINED_NAME` on the 1,500 characters after the match; if that term has a role with an opposite (`service-recipient` / `service-provider`, `lessee` / `lessor`, `grantor` / `grantee`, `disclosing` / `receiving`), return the opposite, with our own term and the same quote;
   - else return `null` (only the first mention with a defined name nearby is tried).
5. No mention gave one: `null`.

The legal rule context carries the result as `role`, with the term as `ourTerm` and the other defined party names as `theirTerms` (section 13.2), which the rules of 13.8 use to tell whose obligation a sentence is; the deal summary shows it (section 17.6), and the AI review can supply it when this finds none.

---

## 7. Clause segmentation

`segment(doc, learned?)` in `src/lib/contracts/segment.ts`. Works on `doc.full` (real line breaks).

### 7.1 Lines

Split `full` on `\n`; each line is trimmed; empty lines are dropped; each kept line records `start` = its offset in `full` (offset of the raw line plus the index of the trimmed text within it).

### 7.2 Patterns

```js
ARTICLE        = /^\W{0,2}(?:article|part)\s*[-–—:.]*\s*([ivxlc]{1,5}|[1Il|]{1,3}|\d{1,2})\b\s*[-–—:.]*\s*(.*)$/i
LETTER_SECTION = /^([A-H])[.)]\s+([A-Z][^.]{2,70})$/            // case-sensitive
SPECIAL        = /^\W{0,2}(schedule|annexure|annex|appendix|exhibit)\b\s*([A-Z0-9IVX]{0,4})\b\s*[-–—:.]?\s*(.*)$/i
WITNESS        = /^(?:in witness whereof|agreed and accepted|signed and delivered|signed,? sealed and delivered|for and on behalf of)/i
TOP            = /^(?:(?:clause|section)\s+)?(\d{1,2})(?:\.0)?(?:[.),]\s*|\s+(?=[A-Z]{2}))(?=[A-Za-z(“"])(.*)$/i
SUB            = /^(\d{1,2})\.(\d{1,2})\.?\s+(?=[A-Za-z(“"])(.*)$/
MIN_UNTITLED   = 160   // K.segmentation.minUntitledClauseCharacters
```

`TOP` accepts "3.", "3)", "12," (OCR for "12."), "Clause 3", "3.0", and "3 TERMINATION". Because of the `i` flag the `(?=[A-Z]{2})` lookahead accepts any two letters, so "3 months" also matches (section 20).

Helpers:
- `isCaps(line)`: length 4 to 80, at least 4 letters, all letters upper-case, and not ending in `,` or `;`.
- `readsLikeText(line)`: `letters` = `[A-Za-z]` count, `words` = `[A-Za-z]{3,}` count, `chars` = non-whitespace count; true when (`words >= 2` or (`words == 1` and `line.length <= 40`)) and `letters / max(1, chars) >= 0.55`.
- `endsSentence(line)`: true if there is no such line, or it ends with one of `.:;)]"”`, or its length is `<= 40`, or `isCaps(line)`.
- `titleOf(rest)` (the title written at the start of a point):
  1. `t` = `rest` with leading `[-–—:.\s]+` removed, trimmed.
  2. `m = /^(.{3,70}?)(?::\s|:$|\s[-–—]\s|\.\s+(?=[A-Z])|\.$)/.exec(t)`. If it matches and `m[1]` has no `,` or `;`, has at most 9 space-separated words and starts with `[A-Z(“"]`: title = `m[1]` without a trailing `.` or `:`, **titled**.
  3. Else if `t.length <= 70`, `t` starts with `[A-Z]`, does not end in `.`, `;` or `,`, has at most 9 words, and (`isCaps(t)` or at least 60% of its words start with `[A-Z(&]`): title = `t`, **titled**.
  4. Else: `first` = `t` up to the first whitespace preceded by `.` (`t.split(/(?<=\.)\s/)[0]`); title = `first` without trailing `.`/`:` if `first.length <= 70`, otherwise the first 8 words of `t` + `…`; **not titled**.

### 7.3 Finding boundaries (`findBoundaries`)

Pre-pass:
- `articles` = number of lines where `ARTICLE` matches, group 2 does **not** start with `[a-z(]` (case-sensitive test), and the previous line `endsSentence`.
- `letters` = number of lines matching `LETTER_SECTION`.
- `sectioned = articles >= 2 || letters >= 2`.

State: `section` (undefined), `inAnnex = false`, `last = 0` (last top-level number), `lastSub = 0`, `started = !sectioned` (in a sectioned contract, numbered points before the first section are recitals and ignored).

For each line `i` (`text`, `prev` = previous line's text), the first rule that fires wins:

1. **Witness**: `WITNESS` matches → boundary `{heading: "Execution", titled, kind: "witness"}`. State unchanged.
2. **Special** (schedule, annexure, annex, appendix, exhibit): `SPECIAL` matches, and group 3 does **not** match `/^\(?[a-z]/` (case-sensitive), and (`text.length <= 70` or `text` matches `/^\W{0,2}\w+\s*[A-Z0-9IVX]{0,4}\s*[-–—:]/`, case-sensitive), and `endsSentence(prev)` → `section = text` without a trailing `:` or `.`; boundary `{heading: section, titled, kind: "special"}`; `inAnnex = true` (never reset); `last = 0`.
3. **Section** (only when `sectioned && !inAnnex`):
   - `ARTICLE` matches with the same two conditions as the pre-pass → title = group 2 without leading `[-–—:.\s]+`, trimmed. If that is empty and the next line exists, is `<= 80` characters, matches neither `TOP` nor `SUB`, and `readsLikeText`, the next line is the title ("ARTICLE IV" / "Undertakings"). `section` = title without trailing `.`/`:`, or the whole line if there is no title. Boundary `kind: "section"`; `started = true`; `last = lastSub = 0`.
   - else `LETTER_SECTION` matches (and `letters >= 2`) → `section` = group 2 trimmed; boundary `kind: "section"`; `started = true`; `last = lastSub = 0`.
4. If `!started` or `!readsLikeText(text)`: skip the line.
5. **Sub-point**: `SUB` matches and `!inAnnex`; `n`, `m` = the two numbers. Accept when (`n == last` or `last == 0` or `sectioned`) and `lastSub < m <= lastSub + 3`. Boundary `{heading: titleOf(group 3).title, section, titled, kind: "point"}`; `lastSub = m` (`last` is not changed).
6. **Top-level point**: `TOP` matches; `n` = group 1. Accept when `last < n <= last + 3` (numbering gaps from OCR) or `n == 1` (a restart begins a new list). Then `{title, titled} = titleOf(group 2)`. In an annex, an untitled point is skipped (table rows and list items; `last` is not updated). If `!sectioned && !inAnnex`, `section = titled ? title : undefined` (so following sub-points sit in it). Boundary `{heading: title, section: (sectioned || inAnnex) ? section : undefined, titled, kind: "point"}`; `last = n`; `lastSub = 0`.

**Fallback** (`capsBoundaries`): if fewer than 3 boundaries are of kind `point` or `section`, discard them and use, for every line `i > 0` that is (`isCaps` or matches `SPECIAL`) and `readsLikeText`, a boundary `{heading: line without trailing . or :, titled, kind: "caps"}`.

### 7.4 From boundaries to pieces

If there are at least 3 boundaries:
1. If the first boundary is not on the first line: a `Preamble` piece from offset 0 to that line's start.
2. For each boundary `b` (index `i`): `end` = start of the next boundary's line, or `full.length` for the last. The piece starts at `pendingStart` if set (then cleared), else at `b`'s line start. `body = full.slice(b.lineStart, end).trim()`.
   - **Heading with nothing under it**: if `b` is not the last boundary, `body.length <= b.line.length + 30`, and `b.kind !== "point"`: set `pendingStart` to this piece's start and drop it; the next piece absorbs it (its heading is the next boundary's).
   - **Short untitled point**: if `b.kind == "point"`, `!b.titled`, `body.length < 160`, a previous piece exists and its heading is not `Preamble`: extend the previous piece's `end` to `end` (merge up).
   - otherwise push `{heading, section, start, end}`.

If there are fewer than 3 boundaries (unstructured text): split `full` on `/\n\s*\n/` into paragraphs. Walk them accumulating `chunkLen += p.length` and `offset += p.length + 2`; when `chunkLen >= 600` or at the last paragraph, push a piece `full.slice(chunkStart, offset)` with heading `titleOf(first line of the trimmed chunk).title`, then start a new chunk at `offset`.

### 7.5 Segments

For each piece (index `i` among pieces):
- `text = full.slice(start, end).trim()`; `heading = piece.heading || text.slice(0, 60)`.
- `isPreamble = heading == "Preamble" || (i <= 1 && pageAt(start) == 1)` (the parties are sometimes in a numbered recital).
- `section` kept only if different from the heading.
- `page = pageAt(start)`; `start` kept.
- Classification: `classifyClause(heading, text, isPreamble)` (section 8), then `withLearned` with `learned?.(heading, text)`: if a learned type is given, differs from the keyword type, and the keyword type is not `parties`, it becomes the primary type: `types = [learned, ...types without learned]`.

Then drop segments whose `text.length <= 20` and number the rest `position = 0, 1, 2…`.

---

## 8. Clause typing

`classifyClause(heading, text, isPreamble = false)` in `src/lib/contracts/classify.ts`. Clause type definitions: `K.clauseTypes[]` with `heading`, `body`, optional `strong`, and `importance`.

- `h` = heading collapsed and lower-cased; `body` = first 1500 characters of `text`, collapsed and lower-cased (the body includes the heading line, because segment text starts at the boundary line).
- For each type except `other`:
  - `headingHits = Σ count(h, k, 1)` over `heading` phrases (each phrase at most 1);
  - `bodyHits = Σ count(body, k, 3)` over `body` phrases;
  - `strongHits = Σ count(body, k, 1)` over `strong` phrases;
  - `score = 5 * headingHits + bodyHits + 3 * min(2, strongHits)`;
  - if `score > 0`, record `{type, score, headingHit: headingHits > 0 || strongHits > 0}`.
- If `isPreamble` and `body` matches `/between|hereinafter|whereas/i`: add `{type: "parties", score: 50, headingHit: true}`.
- Sort by score descending (stable; ties in `K.clauseTypes` order).
- If nothing scored or the top score is below 2: `{type: "other", types: [], score: 0}`.
- Else `type` = top; `types` = unique list of top, then (in score order) every recorded type with `headingHit` or `score >= max(4, 0.6 * top.score)`; `score` = top score.

`types` matters: a clause counts as present for every type in it (coverage, business `REQUIRE_CLAUSE`), and repository clauses are compared against any segment of a type they carry.

---

## 9. Word matching: TF-IDF

`src/lib/text/similarity.ts`. Used for learned-type nearest neighbours, repository and library comparison, whole-document similarity and custom clauses.

- `normalise(text)`: lower-case; `“”` → `"`; `‘’` → `'`; collapse whitespace; trim.
- `tokenize(text)`: `normalise`, replace every `[^a-z0-9\s]` with a space, split on single spaces, keep tokens with length > 2 that are not stopwords and not all digits, then `stem` each.
- Stopwords: the fixed list in `STOPWORDS` (a, an, the, and, or, of, to, in, on, for, by, with, at, from, as, is, are, be, been, being, shall, will, may, must, this, that, these, those, such, any, all, each, other, its, it, his, her, their, them, they, he, she, we, our, us, you, your, not, no, nor, than, then, there, here, herein, hereof, hereto, hereunder, thereof, thereto, under, upon, into, onto, over, within, without, between, per, via, so, if, but, also, which, who, whom, whose, what, when, where, while, do, does, did, done, has, have, had, having, can, could, would, should).
- `stem(word)`: remove one trailing match of `/(ations?|ing|ed|es|s|ly|ment|ments)$/` (alternation order matters: `ments` is never reached because `s` matches first), then cut to 12 characters.
- `TfIdf(corpus)`: `docs` = number of token lists; `df[t]` = number of lists containing `t`.
- `vector(tokens)`: for each distinct token with count `f`: `(1 + ln f) * (ln((1 + docs) / (1 + df[t])) + 1)`. Tokens unseen in the corpus get `df = 0`.
- `cosine(a, b)`: dot product over shared tokens divided by `sqrt(|a|² |b|²)`; 0 if either is empty.

`NearestExamples` (`src/lib/learning/classifier.ts`): builds one `TfIdf` over all example token lists; `nearest(text)` returns the example with the highest cosine (first wins ties) as `{label, similarity}`, or null with no examples. Nearest neighbour rather than naive Bayes, because NB was confidently wrong on our contracts; only close matches are followed.

---

## 10. Learned types and the meaning layer

### 10.1 Word-matching learned types

`loadLearnedModels()` builds `contractType` and `clauseType` `NearestExamples` from all `TrainingExample` rows (`kind = "contract_type"` / `"clause_type"`). Clause examples include both people's corrections and the clause library's typed versions (`sourceId` starting `library:`). Example text: `clauseSample(heading, text)` = `${heading} ${text.slice(0, 1500)}`, collapsed.

`learnedClauseType(heading, text, models)`: nearest clause example; return its label if `similarity >= 0.6` (`K.thresholds.learnedTypes.clauseMatch`), else null. Used as the `learned` override in `segment` (section 7.5) when the meaning layer is not available, and always at ingest.

### 10.2 Embeddings (`src/lib/embeddings/index.ts`)

- Model `Xenova/bge-small-en-v1.5` (`K.embeddings.model`), run in-process with `@huggingface/transformers` `pipeline("feature-extraction", model, {dtype: "q8"})` (the 8-bit quantised ONNX weights). Output: CLS pooling, normalised, 384 dimensions. A rebuild should use the same quantised weights; full-precision weights give slightly different scores near thresholds.
- Passages are embedded as-is. Queries (only used by the Ask feature, not the review) get the prefix `K.embeddings.queryPrefix`.
- `windows(text)`: collapse whitespace and trim. If the result is at most 1400 characters, one window (`" "` if empty). Otherwise windows `flat.slice(i, i + 1400)` for `i = 0, 1100, 2200, 3300` (at most 4, so text beyond 4700 characters is not read).
- Windows are run in batches of 16. A text with several windows gets the element-wise sum of its window vectors, re-normalised to unit length.
- Similarity is the dot product (vectors are unit length, so it is the cosine).
- Cache: key `sha256("${model}|${kind}|${collapsed, trimmed text}")` where `kind` is `passage` or `query` and the text already carries any query prefix; vectors stored as raw little-endian float32 bytes in the `Embedding` table, inserted in batches of 50 with duplicates skipped.
- `tryEmbedPassages(texts)` returns null instead of throwing if the model cannot load; every caller then falls back to word matching.

### 10.3 The review's meaning layer (`src/lib/review/semantic.ts`)

Thresholds (`K.thresholds.meaning`): `SAME_MEANING = 0.85` (same thing in different words), `SAME_CLAUSE = 0.9` (the same clause, lightly edited). Measured: copied library wording 0.93 to 0.98; our clauses meaning the same as a library clause 0.85 to 0.87; wrong-topic pairs 0.82 and below.

`embedReview({segments, repositoryClauses, libraryClauses})` embeds, in one call:
- each segment as `${heading} ${text}`,
- each repository clause (all documents' clauses, in document then clause order) as `${heading} ${text}`,
- each library entry as `${title} ${text}`,

and returns `{segments, repository, library}` vector arrays aligned with those inputs, or null.

`applyLearnedTypes(segments, segmentVectors, examples)`:
- If there are no examples, or their embedding fails, return the segments unchanged. Example texts are the stored `clauseSample` strings.
- For each segment whose type is not `parties`: find the single example with the highest similarity. If it is below 0.9, leave the segment. Otherwise:
  - example from a person and its label differs from the segment's type → the label becomes the primary type (`types = [label, ...others]`);
  - example from the library and its label is not yet in `types` → append it as a secondary type;
  - otherwise unchanged.

`bestMatch(target, candidates, allow)`: the highest-similarity allowed candidate `{index, score}`, or null.

---

## 11. Boilerplate check

`runBoilerplateCheck({doc, segments, contractType, repository, library, entity, semantic, clauseReviews})` in `src/lib/checks/boilerplate.ts`.

Constants (`K.thresholds.boilerplate`): `ALIGNED = 0.55`, `DIFFERENT = 0.25`, `LIBRARY_MATCH = 0.45`, `REUSED = 0.8` (`reusedReviewedWording`). Hard-coded in the code and not in `knowledge.json`: template bonus `0.03`, repository-learned coverage `>= 2` documents and `>= 60%` share, unfamiliar clause word cut-off `0.2`, meaning cut-off `0.72`, minimum length `200`, minimum repository size `3`.

`slug(t)` = lower-case, runs of `[^a-z0-9]` → `-`, trim leading and trailing `-`.

### 11.1 Shared vocabulary

Contract-specific data is left out of every comparison in this section and in section 12 (`src/lib/text/variable.ts`, `K.contractSpecificData`): what was agreed is compared, not who, when or how much.

- `maskData(text)`: template blanks become the slot token `xslotx`: `\[[^\]]{0,400}\]` (also across a line break), `<<…>>`, `{{…}}`, three or more `_`, five or more `.` or two or more `…`, and `●`. Then removed: e-mail addresses, web addresses, digit runs of 10 or more (phone and account numbers), words of 5 or more characters mixing letters and digits (PAN, GSTIN, CIN, IFSC, UTR), ordinals (`31st`), month names and their short forms, amounts in figures after `₹`, `Rs`/`Rs.` or `INR` (with a trailing `/-`), a bracket holding only number words with optional `Rupees`/`INR`/`Rs` and `only` (`(Rupees Five Lakh only)`, `(thirty)`), any number word (zero to twenty, the tens, hundred, thousand, lakh, crore, million, billion), a currency word left over, and `only` just before `)`.
- `dataTokens(text) = tokenize(maskData(text))`; `withoutSlots` drops `xslotx`.
- Repository clause tokens: `dataTokens(clause.text)` (slots kept for alignment); segment tokens: `withoutSlots(dataTokens(segment.text))`; library tokens: `dataTokens(`${title} ${text}`)`.
- One `TfIdf` over all three, slots left out: `[...repository clauses, ...library, ...segments]`.
- `wordScore(i, v, standard)`: when the standard's tokens contain a slot, `cosine(idf.vector(withoutSlotFill(segTokens[i], standard.tokens)), standard.vector)`; else `cosine(v, standard.vector)`.
- `alignWithTemplate(clause, template)`: longest common subsequence of the two token lists (the clause without slots); walking it, ties go to skipping a template word. Between two matched words, the clause's unmatched words are `fill` when the template's unmatched words there include a slot and at most `FILL_SLACK = 2` other words; otherwise they are `added` and the template's non-slot words `removed`. Skipped (null) when `clause.length × template.length > 400000`. `withoutSlotFill` keeps the `same` and `added` words (all words when null or the template has no slot).
- Library entries become `LibraryClause`s: `types = [clauseType]`, `validTypes = validFor.split(";")` (non-empty), `us = (jurisdiction == "us")`, `vector`.
- Repository clauses become `RepoClause`s with doc id, entity, title, `isTemplate`, doc type, heading, text, vector, and `types = [stored clauseType, ...classifyClause(heading, text).types without it]` (the stored type first: people may have corrected it; `isPreamble` is not passed).

Library helpers:
- `meantFor(l, type)`: `l.validTypes` empty or contains `type`.
- `offerable(status)`: `status` is `approved` or `draft`.
- `fits(l, type)`: `offerable(l.status) && !l.us && meantFor(l, type)`. So a `reference` or `not_for_use` version is never offered as wording anywhere (missing-clause suggestions, US-law and wrong-context alternatives), but every version, whatever its status, is still compared with the contract's clauses (11.5 steps 2, 3 and 8).
- `libraryChoice(entries, type)`: among entries that `fit`, the first whose `validTypes` contains `type`; else the first with `variant == "standard"`; else the first.
- `librarySource(l)` = `Clause library: ${topic} (${label}${variant == "standard" ? ", standard" : ""}${status == "draft" ? ", draft to approve" : ""})`.
- `libraryNote(l)` = `${LIBRARY_STATUS_LABEL[status] ?? "Legal review"}: ${reviewNote}` when `reviewNote` is non-empty, else none (labels: approved "Approved", draft "Draft: to approve", reference "Reference: not approved", not_for_use "Not for our use"; `K.clauseLibraryReview.statuses`).

**Legal review of wording** (`src/lib/library/review-text.ts`, pure; `K.clauseLibraryReview`). A legal reviewer's views arrive as `ClauseReview` rows (data-model.md) keyed by `clauseTextKey(text)` (data-model.md, "Other keys"); the engine gets those with a note and a view other than `use` as `clauseReviews` and puts them in a map by `textKey`. Those that also carry a `text` and a `clauseType` (not `other`) are kept as a second list, `commented`, tokenised with the same IDF weights but not added to the vocabulary.
- `reviewNote(reviews, text)`: the row for `clauseTextKey(text)` when it has a `view`, the view is not `use` and its `note` is non-empty; else null.
- `noteLine(r)` = `Legal review (${CLAUSE_VIEW_LABEL[r.view] lower-cased}): ${r.note}` (view labels: use "Use as is", change "Use with changes", not_for_use "Not for our use", update "Update if reused"), or none for null.
- `maskPersonalData(text)`: personal and bank details copied from signed contracts are replaced by `[●]` (`MASK`) wherever repository wording is suggested (11.5, 11.6), shown on the clause library page or downloaded. The contracts themselves keep them. The patterns run in this order, each globally (`K.clauseLibraryReview.mask.patterns`):

  ```js
  /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g                         // e-mail
  /\b[A-Z]{4}0[A-Z0-9]{6}\b/g                                               // IFSC (case-sensitive)
  /\b\d{2}[A-Z]{5}\d{4}[A-Z][A-Z\d]Z[A-Z\d]\b/g                             // GSTIN (case-sensitive)
  /\b[A-Z]{5}\d{4}[A-Z]\b/g                                                 // PAN (case-sensitive)
  /(?:\+91[\s-]?)?\b[6-9]\d{4}[\s-]?\d{5}\b/g                               // mobile
  /\b0\d{2,4}[\s-]\d{6,8}\b/g                                               // landline
  /\b\d{9,18}\b/g                                                           // account numbers
  /(?:INR|Rs\.?|₹|USD|US\$|\$)\s?\d[\d,]*(?:\.\d+)?(?:\s?(?:\/-|lakhs?|crores?|million|thousand))?/gi  // amounts with a currency
  /\b\d[\d,]*(?:\.\d+)?\s?(?:lakhs?|crores?)\b/gi                           // amounts in lakhs or crores
  /\b(?:INR|Rupees|Rs\.?)\s+(?:[A-Za-z]+[\s,-]+){1,14}only\b/gi             // amounts in words ("Rupees five lakh only")
  ```

  Masking is idempotent (`[●]` matches none of the patterns). `maskData` (above) reads `[●]` as a template blank, so masked wording still compares as a filled-in detail.
- A suggestion's `note` comes from `libraryNote` for a library version and from `noteLine(reviewNote(...))` for repository and starter wording (keyed on the masked text). The finding card shows it under the wording.

### 11.2 Whole-document similarity (`comparedWith`)

A separate `TfIdf` over `[...repository docs' withoutSlots(dataTokens(text)), withoutSlots(dataTokens(doc.full))]`. Cosine of this contract against each repository document; sort descending; keep the top 5; round to 2 decimals. `docScores` maps those 5 ids to their rounded similarity (others count as 0 in ranking).

### 11.3 Expected clauses and coverage

- `sameType` = repository documents with `contractType` equal to the review's type.
- If `sameType.length >= 2` (basis `repository`): for each such document, the **set** of all types across its clauses' `types` lists (secondary types included); `typeCounts[t]` = number of documents containing `t`. `learned` = types other than `other` with `count >= 2` and `count / sameType.length >= 0.6`. `expected` = unique `[...learned, ...baseline types for this contract type whose importance is high]` (`K.contractTypes[].baselineExpectedClauses`, importance from `K.clauseTypes`).
- Otherwise (basis `baseline`): `expected` = the full baseline list for the contract type.

A type is **present** if any segment's `types` contains it, or `presentInText(doc, type)`:
1. For each heading phrase `w` of the type (regex-escaped):
   - own line, on `doc.full`, flags `gi`: `(^|\n)\s*(?:\d{1,2}(?:\.\d{1,2})*\.?\s*)?(${w}[a-z]*)\b[^\n]{0,40}(\n|[.:])`. Present if any match's group 2 starts with a capital letter (headings start with a capital; "transfer to the bank account" is a wrapped sentence);
   - inline, on `doc.flat`, flag `i`: `\b\d{1,2}\.\d{1,2}\.?\s+${w}[a-z]*\s*[:.\-–]` ("18.2 Amendment: …").
2. Any `strong` phrase occurs as a substring of lower-cased `flat`.
3. At least 2 different `body` phrases occur as substrings of `doc.lower`.

`coverage = {expected: expected.length, present: number present, basis, basisCount: sameType.length}`.

### 11.4 Missing clauses

For each expected type not present:

- `id: bp-missing-${type}`, `ruleKey: bp:missing:${type}`, `check: boilerplate`, `category: "Missing clause"`, `status: issue`, `severity` = `IMPORTANCE_SEVERITY[importance]` of the clause type (`K.severities.fromClauseImportance`: critical → `critical`, high → `important`, medium → `important`, low → `drafting`, info → `info`). Clause types keep their own five-level `Importance` scale (`critical | high | medium | low | info`, `K.clauseTypes[].importance`); only findings use the severity scale of section 17.4.
- `title`: `No ${lowerLabel(clause label)} clause`.
- `detail`: if basis is `repository` and `typeCounts[type]` is non-zero: `Found in ${count} of ${sameType.length} ${lowerLabel(contract label)}s in the repository, but not in this contract.` Otherwise: `A standard ${lowerLabel(contract label)} usually includes ${a|an} ${lowerLabel(clause label)} clause.` (`an` when the clause label starts with a vowel).
- `recommendation`: "Add the clause, or confirm with the counterparty why it has been left out."
- `suggestion`: `pickSuggestion` (11.6). No quote.

### 11.5 Clause-by-clause comparison

For each segment `s` (index `i`, TF-IDF vector `v`):

1. **Repository reference**: candidates = repository clauses whose `types` include `s.type` (none when `s.type == "other"`). `best` = the one with the highest `wordScore(i, v, c) + (c.isTemplate ? 0.03 : 0)`; `bestScore` starts at `-1`.
2. **Library version (words)**: consider library entries whose type is in `s.types` (when `s.type == "other"`: only entries of type `other`). `lib` = highest `wordScore` above 0 (strict `>`); if `libScore < 0.45` then `lib = null`.
3. **Library version (meaning)**: if there is no `lib`, meaning is available and `s.type != "other"`: the best library vector among entries whose type is in `s.types`; if its score `>= 0.9`, it becomes `lib` and `libScore` is the meaning score.
4. `repoScore = bestScore` (kept before the library can replace it; it includes the template bonus, and is `-1` when there is no candidate). `libraryIsReference = lib && libScore > bestScore`; if so `bestScore = libScore`.
5. `similarity = (best || libraryIsReference) ? min(1, round2(bestScore)) : null`.
6. `quote = excerpt(s.text, 200)`; `label` = clause type label; `importance` = clause type importance.
7. `reference` = `librarySource(lib)` if the library is the reference, else `best.docTitle`. `bestText = maskPersonalData(unwrapLines(best.text))` when there is a `best`. `referenceSuggestion` = when the library is the reference: `{text: displayClauseText(lib.text) (section 18), source: librarySource(lib), note: libraryNote(lib)}` if `offerable(lib.status)`, otherwise **none** (a library version that is not approved or a draft is compared with but never offered); else when there is a `best`: `{text: bestText, source: doc title + " (approved template)" if a template, documentId, note: noteLine(reviewNote(reviews, bestText))}`.
7a. **Wording a legal reviewer has already looked at.**
   - `libFlag` = `lib` when `libScore >= REUSED` (0.8) and (`lib.status == "not_for_use"`, or `lib.status == "reference"` with a non-empty `reviewNote`); else none. `libScore` here is whichever score found `lib` (TF-IDF, or the meaning score of step 3).
   - `repoFlag` = `reviewNote(reviews, bestText)` when there is a `best` and `repoScore >= REUSED`; else none.
   - `listFlag`, only when both are none and the library does not hold the wording (`lib` with `libScore >= REUSED`: its status there decides, since someone may have approved it after the review): the best word match among `commented` rows whose `clauseType` is one of the segment's types, when it is `>= REUSED`; else none. This recognises reviewed wording whose own contract is not in the repository. Its `where` is `wording from the legal reviewer's list, ${round(score*100)}% the same`.
   - If any is set and `s.type` is neither `parties` nor `signatures`, one finding. The library flag takes precedence: `view` = `not_for_use` if `libFlag.status == "not_for_use"`, `change` for any other `libFlag`, else the view of `repoFlag`, else of `listFlag` (`change`, `not_for_use` or `update`). `notForUse` = `view == "not_for_use"`. `where` = `the clause library's "${libFlag.topic}" (${libFlag.label}), ${round(libScore*100)}% the same`, or `the clause in "${best.docTitle}", ${round(repoScore*100)}% the same`; `note` = `libFlag.reviewNote`, or the `note` of `repoFlag` or `listFlag`.
   - Finding: `id: lib-review-${s.position}`, `ruleKey: lib:review:${view}`, `check: boilerplate`, `category: "Clause library"`, `status: warning`, `severity: notForUse ? "important" : "drafting"`, title `${label} follows wording marked not for our use` (notForUse) or `${label}: legal review note on this wording`, detail `This clause reuses ${where}, which the legal review marked "${CLAUSE_VIEW_LABEL[view] lower-cased}"` + (`: ${note}` when there is a note, else `.`), `quote`, `page: s.page`, recommendation "Replace it with approved wording, or take it out if it does not apply to this contract." (notForUse) or "Apply the reviewer's note before this goes out.", suggestion (notForUse only) `pickSuggestion(s.type, repository clauses except best, …)` (11.6), else none.
   - The library and the repository are each only compared with their own best match: a reviewed library version that is not this clause's `lib`, or reviewed repository wording that is not `best`, does not flag it.
8. **Same meaning**: if meaning is available, `similarity !== null`, `similarity < 0.55` and `s.type != "other"`: best repository vector among clauses whose `types` include `s.type`, and best library vector among non-US entries whose type equals `s.type`; take the higher of the two (source = repository doc title, or `librarySource`). If it is `>= 0.85`, `sameMeaning` is that.
9. **Template changes**: when `best` is a template clause and the library is not the reference, `change = templateChanges(s.text, best.text)`. Both texts become reading words: `maskData`, lower-cased, apostrophes dropped, `[a-z]+` words, single letters and roman numerals up to xiii dropped (stopwords kept, so `not` and `may` count). `alignWithTemplate` on those; `added`/`removed` runs. Null when fewer than 3 words changed and none is a turning word (`K.contractSpecificData.turningWords`: not, no, never, nor, shall, may, must, will, without, unless, except, only, solely, sole, exclusive, exclusively, any, all, either, neither, both, each, mutual, mutually, irrevocable, unconditional, unlimited, waive, waives, indemnify, liable, liability); runs listed are those of 3 or more words or holding a turning word; null if none is listed.
10. **Wording finding**, when `reference`, `similarity !== null`, and `s.type` is neither `parties` nor `signatures`. Common: `id: bp-wording-${s.position}`, `ruleKey: bp:wording:${s.type}`, `category: label`, `quote`, `page: s.page`.
   - `change` and (`sameMeaning` or `similarity >= 0.55`) → `warning`, severity `downgrade[importance]` (below), title `${label} changed from the template`, detail `describeChanges(best.docTitle, change)`: `Compared with "${title}", with names, dates, amounts and other filled-in details left out, it adds "…" and "…" and N more; and leaves out "…"…` (up to 2 runs each, each cut to 140 characters with `…`; either part omitted when empty). Quote: the contract's own sentence (split after `.`, `;`, `:` or at a blank line) whose reading words contain the first 4 words of the first added run, cut to 300 characters; else `quote`. Recommendation "Check each change against the template and keep only the ones that were agreed on purpose." Suggestion `referenceSuggestion`.
   - `sameMeaning` → `pass`, `info`, title `${label} means the same as standard wording`, detail `Worded differently, but it says the same as "${source}" (${pct(score)}% match in meaning).`
   - else `similarity >= 0.55` → `pass`, `info`, title `${label} follows standard wording`, detail `${pct}% similar to "${reference}".` (`${pct}% similar to "${reference}", with filled-in details left out.` when the reference is a template clause)
   - else → `warning`, severity `downgrade[importance]`: a wording departure is one step less serious than missing the clause, so critical → `important`, high → `important`, medium → `drafting`, low → `drafting`, info → `info` (the code's special case giving `drafting` for `info` importance below 0.25 similarity cannot arise because `other` has no reference). Title `${label} differs from standard wording` when `similarity >= 0.25`, else `${label} is drafted unlike anything in the repository`. Detail `Closest standard wording is "${reference}" at ${pct}% similarity. Compare the two before accepting this wording.` (the last sentence is replaced by `describeChanges(...)` when there is a template `change`) Recommendation "Read this clause against the standard version and keep any departures deliberate." Suggestion `referenceSuggestion`.
10. **US law** (any segment, any type): `usRef = usLawReference(s.text)` (section 18.3). If found: `id: lib-us-law-${position}`, `ruleKey: lib:us-law:${s.type}`, `category: "Clause library"`, `warning`, `important`, title `${label} clause relies on US law`, detail `It refers to "${usRef}", which only has meaning under US law` + (if `lib`: `, like the clause library's "${lib.topic}" (${lib.label}) it closely follows`) + `. In a contract under Indian law it may have no effect or the wrong one.` Recommendation "Replace it with an Indian-law equivalent, or delete it if it does not apply to this contract." Suggestion: if `lib`, `libraryChoice(entries with the same topic)`, shown with `displayClauseText` and `librarySource`.
11. **Wrong context**: if `lib` and `!meantFor(lib, contractType)`: `alt = libraryChoice(other entries with the same topic, excluding lib)`. `id: lib-context-${position}`, `ruleKey: lib:context:${s.type}`, `category: "Clause library"`, `warning`, severity `important` if the clause type's importance is high else `drafting`. Title `${lib.topic}: version meant for ${validForPhrase(lib.validTypes)}`. Detail `This clause follows the clause library's "${lib.label}" version (${pct(libScore)}% similar), which is meant for ${validForPhrase(...)}, not ${pluralTypeName(contractType)}.` + (alt ? ` For this kind of contract the library uses "${alt.label}".` : ` The library has no version for this kind of contract.`). Recommendation depends on `alt`; suggestion `alt`.
12. **Unfamiliar clause**: if `s.type == "other"`, there is at least one repository clause, at least 3 repository documents, and `s.text.length > 200`: `top` = highest TF-IDF cosine against every repository clause and every library entry; `meaning` = highest meaning score against every repository clause and library entry (0 without meaning). If `top < 0.2` and `meaning < 0.72`: `id: bp-unfamiliar-${position}`, `ruleKey: bp:unfamiliar`, `category: "Unfamiliar clause"`, `warning`, `drafting`, title `Unfamiliar clause: ${s.heading}`, fixed detail, quote and page.
13. The `ClauseMatch` row: `heading`, `section`, `clauseType`, `page`, `quote`, `similarity`, `matchedDocument` (`best` doc, only when the library is not the reference), `library` (when `lib`: topic, label, variant, `round2(libScore)`, `validFor`, `fits = meantFor(lib) && !usRef && lib.status != "not_for_use"`; a `reference` or `draft` version can still "fit" here, which only drives the clause map's moss or clay label).

### 11.6 Suggested wording for a missing clause (`pickSuggestion`)

1. `candidates` = repository clauses whose **primary** type (`types[0]`) is the missing type, sorted by rank descending (stable): `rank = (isTemplate ? 2 : 0) + (docType == contractType ? 1 : 0) + (entity && docEntity == entity ? 1 : 0) + docScores[docId] (0 if not in the top 5)`. This puts our own entity's wording first.
2. `whole` = library entries of that type whose topic (lower-cased) contains one of the type's heading phrases (the clause itself, not one aspect of it).
   `approved = libraryChoice(whole with status "approved", contractType)`, `draft = libraryChoice(whole with status "draft", contractType)` (both through `fits`, so never US law and always meant for this contract type or any).
3. In order (`K.clauseLibraryReview.suggestionOrder`): the top candidate if it is a template; `approved`; the top candidate; `draft`; the starter wording `K.modelClauses.clauses[type]` with source `K.modelClauses.source` and `note: noteLine(reviewNote(reviews, starter text))`; nothing. An approved library version meant for any contract now beats our own past drafting (before the legal review, only a version written for this contract type did, and the library's general version came last, after the starter wording).
4. Shapes: a repository candidate gives `{text: maskPersonalData(unwrapLines(text)), source: doc title + " (approved template)" if a template, documentId, note: noteLine(reviewNote(reviews, masked text))}`; a library version `{text: displayClauseText(text), source: librarySource(l), note: libraryNote(l)}`. `note` is left out when there is none.

### 11.7 One-sided terms

Each pattern is searched with `doc.find` (first match). On a hit: `id: bp-onesided-${slug(title)}`, `ruleKey: bp:one-sided:${slug(title)}`, `category: "One-sided term"`, `status: issue`, the quote and page of the hit, and the fixed title, detail, severity and recommendation in `RISKY_TERMS`:

| Title (slug) | Pattern | Severity |
| --- | --- | --- |
| Unlimited liability (`unlimited-liability`) | `/unlimited liability\|liability (?:shall be \|is )?unlimited\|liable (?:to [^.]{0,40})?for (?:any and )?all (?:losses\|loss\|damages\|claims)[^.]{0,80}(?:howsoever\|however\|whatsoever) (?:arising\|caused)\|without (?:any )?limit(?:ation)? (?:of\|on\|to) (?:its \|their )?liability/i` | critical |
| Indemnity extends to indirect or consequential losses | `/indemnif[^.]{0,200}(?:indirect\|consequential\|loss of profits?\|special damages)/i` | important |
| Termination at will or without notice | `/terminat[^.]{0,120}(?:at any time\|without (?:any )?(?:prior )?notice\|without (?:assigning\|giving\|stating) (?:any )?reasons?)/i` | important |
| One party can change the terms alone | `/(?:may\|reserves? the right to)\s+(?:amend\|modify\|vary\|change)[^.]{0,100}(?:at any time\|unilaterally\|(?:its\|their) sole discretion)/i` | important |
| Pre-existing intellectual property may be transferred | `/(?:assign\|vest\|belong)[^.]{0,140}(?:pre-?existing\|background) (?:intellectual property\|ip)/i` | important |
| Full refund of funds, including spent amounts | `/refund (?:the )?(?:entire\|full\|whole\|total\|all(?: of the)?) (?:grant\|amount\|funds?\|contribution)/i` | important |
| Clawback right (`clawback-right`) | `/claw-?back/i` | important |

(`\|` in the table is a literal `|` in the regex.)

### 11.8 Output

`{findings, clauses, comparedWith, coverage}`; findings in the order: missing clauses (expected order), then per segment (reviewed wording, wording, US law, context, unfamiliar), then one-sided terms.

---

## 12. Custom clauses

`src/lib/library/custom.ts`. Clauses the team defines in the clause library (operational terms, programme requirements). Stored fields: `name`, `category` (one of `K.clauseCategories` keys), `description`, `phrases` (`;`-separated, each at least 3 characters, at most 20, cleaned by `cleanCustomClause`), `standardText` (up to 8000 characters), `contractTypes` and `entities` (`;`-separated keys), `required` (default true), `severity` (`critical | important | drafting | confirm`, `PICKABLE_SEVERITIES`; on save anything else becomes `important`, and on load `normSeverity` maps old `high`/`medium` to `important` and `low` to `drafting`), `enabled`.

Constants (`K.thresholds.customClauses`): `DIFFERENT = 0.3`, `PRESENT = 0.45`.

1. **Applies** when `enabled` and (no contract types or includes the review's type) and (no entities or (the review has an entity and it is listed)).
2. Segment tokens `withoutSlots(dataTokens(text))`, standard tokens `dataTokens(standardText)` (section 11.1: data left out, blanks as slots). A `TfIdf` over `[...segment tokens, ...standard tokens without slots for every applicable clause]` (clauses without wording contribute empty documents, which still count in `docs`).
3. Meaning: only when the review's meaning layer worked; the engine embeds the `standardText` of every custom clause that has one (applicable or not) as passages; `meaning(s)` = dot product of the segment vector and the clause's vector, else 0.
4. `similarityOf(s)` = null if there is no standard wording; else `words` = `cosine(idf.vector(withoutSlotFill(segment tokens, standard tokens)), standard vector)` when the standard wording has a blank, otherwise `cosine(segment vector, standard vector)`; if `meaning(s) >= 0.85` return `max(words, meaning)`, else `words`.
5. **Where is it?** For each `p` in `[...phrases, name]` in order:
   - for a phrase: `escape(p)` with whitespace runs → `\s+`, flag `i` (substring anywhere, no word boundaries);
   - for the name: `(?:^|\n)\s*(?:\d{1,2}(?:\.\d{1,2})*[.)]?\s*)?${escaped name}\b`, flag `i`.
   - `doc.find`; on the first hit: `where = {quote, page, phrase: p, segment: first segment whose collapsed lower-cased text contains p lower-cased}`.
   - If no phrase hit and there is standard wording: the segment with the highest `similarityOf` (strictly above 0); if `>= 0.45`, `where = {quote: excerpt(text, 200), page, segment, phrase: ""}`.
6. Findings (common: `id: custom-${id}`, `ruleKey: custom:${id}`, `check: boilerplate`, `category: "Your clauses"`, suggestion source `Your clause library: ${name}`):
   - **Found** (`present++` if required). `sim = where.segment ? similarityOf(segment) : null`.
     - `sim !== null && sim < 0.3` → `warning`, `drafting`, title `${name} differs from your standard wording`, detail `The clause is there, but only ${pct}% similar to the wording in your clause library.` + (` It should cover: ${description}` if any), quote `excerpt(segment.text, 200)`, suggestion the standard wording.
     - otherwise → `pass`, `info`, title `${name} is included`, detail `${pct}% similar to your standard wording.` if `sim` is known, else `Found "${phrase}".` when found by a phrase other than the name, else `Found a clause with this heading.`; quote and page from `where`.
   - **Not found** → `status: required ? issue : warning`, `severity: required ? clause severity : drafting`, title `No ${name} clause` or `Optional clause not found: ${name}`, detail `${description} ` (if any) + `Your clause library ${requires|suggests} it in ${scopePhrase} (${category label lower-cased}).`, recommendation "Add it using your standard wording." (with wording) or "Add the clause, or confirm with the counterparty why it is left out.", suggestion the standard wording if any. No quote.
   - `scopePhrase` = `validForPhrase(contractTypes)` or `every contract`, then `, for ${entity labels joined by " and "}` if entities are set.
7. Returns `{findings, expected: number of applicable required clauses, present}`.

---

## 13. Legal checks

`src/lib/checks/legal/index.ts`, `rules.ts`, `aic.ts`, `nudge.ts`, `approach.ts`, `position.ts`, `checklists.ts`. Rule metadata (id, law, title, reference, severity, `appliesWhen`, recommendation, and for entity rules `entity` and the plain-words `checks`) is in `K.legalRules`; law labels in `K.laws`. Rules look for wording: a pass means the contract addresses the point, not that it is legally sufficient. Income-tax references cite 1961 Act section numbers with a note that the Income-tax Act, 2025 replaced it from 1 April 2026.

### 13.1 Framework

`runLegalCheck(doc, contractType, disabled, entity, {overrides, facts} = {})`:
1. `ctx = buildContext(doc, contractType, entity, {months: facts?.months, value: facts?.value})` (13.2).
2. For each rule in `LEGAL_RULES` order (FCRA, CSR, income tax, GST, DPDP, stamp, Contract Act, disputes, ethics, safeguarding, then the AIC rules, then The Nudge Institute rules, then the review approach rules of section 13.7, then the risk, not-for-profit and drafting rules of section 13.8, then the seven checklists of section 13.9; 106 rules in all): skip if its id is disabled or `applies(ctx)` is false; otherwise `rulesRun++`.
3. If the team set exceptions on the rule (`overrides[id].exceptions`, the same conditions as business rules, section 15) and `evaluateExceptions(exceptions, facts, doc.full).excused` is set: the finding is a pass, severity `info`, detail `Not applied: <excused>, an exception the team set for this rule.`, no quote, page or recommendation; `evaluate` is not called. A condition on an unknown fact does not excuse the rule.
4. Otherwise `outcome = evaluate(ctx)`. Finding: `id: legal-${rule.id}`, `ruleKey: legal:${rule.id}`, `check: legal`, `category: K.laws[law].label`, `title`, `detail: outcome.detail`, `severity: outcome.status == "pass" ? "info" : (overrides[id].severity ?? outcome.severity ?? rule.severity)` (an outcome may carry its own severity when it is more or less serious than the rule's usual one, e.g. `confirm` when the tool cannot tell; the team's setting still wins), `status: outcome.status`, `quote: outcome.evidence?.quote` (omitted if empty), `page` only when there is a quote, `reference`, `recommendation` only when not a pass.

The team's severity comes from `LegalRuleSetting.severity` through `legalOverride`: empty means none; any other value is read with `normSeverity` (section 17.4), so a setting saved under the old scale still works.

Evaluation helpers:
- `requireWording(re, found, missing, missingStatus = "issue")`: `doc.find(re)`; a hit → pass with that evidence; none → `missingStatus` (`issue` or `warning`) with no evidence.
- `percentagesNear(ctx, words)`: `doc.findAll(new RegExp(`(?:${words.source})[^.%]{0,100}?(\d{1,2}(?:\.\d+)?)\s?(?:%|per ?cent)`, "gi"), 10)`; values are `Number(group 1)` with their location. `words` for both overhead rules is `/administrative|admin|overheads?|indirect cost/`.
- `GRANTISH = ["grant", "csr", "partnership", "donation", "mou"]`.
- `INDIAN_PLACES = /india|andhra|arunachal|assam|bihar|chhattisgarh|goa|gujarat|haryana|himachal|jharkhand|karnataka|kerala|madhya|maharashtra|manipur|meghalaya|mizoram|nagaland|odisha|punjab|rajasthan|sikkim|tamil|telangana|tripura|uttar|uttarakhand|bengal|delhi|jammu|ladakh|puducherry|chandigarh/i`.

### 13.2 Context signals (`buildContext`)

All found with `doc.find` (first match, with location) unless noted.

| Signal | Value |
| --- | --- |
| `foreign` (the money itself is foreign) | `FOREIGN_MONEY` below |
| `foreignLink` (any foreign connection) | `foreign` if set, else `/united states of america\|\busa\b\|u\.s\.a\|united kingdom\|switzerland\|netherlands\|germany\|singapore\|overseas\|subsidiary of\|parent company\|foreign (?:holding\|shareholding)/i` |
| `csr` | if the contract type is `csr`: `/corporate social responsibility\|\bcsr\b\|section 135/i`, or a placeholder `{quote: "", page: 1}` when nothing matches (so it is always set); otherwise `/corporate social responsibility\|section 135\|schedule vii/i` |
| `personalData` | `/personal data\|personal information\|beneficiar(?:y\|ies)'? (?:data\|details\|information\|records)\|aadhaar\|phone numbers?\|mobile numbers?\|household (?:survey\|data)\|health (?:data\|records)\|biometric\|personally identifiable\|\bpii\b\|data principal/i` |
| `children` | `/\bchild(?:ren)?\b\|\bminors?\b\|adolescents?\|students?\|school ?children\|\bgirls?\b\|anganwadi/i` |
| `donation` (boolean) | type is `donation`, or `doc.has(/\bdonation\b\|\bdonor\b/i)` |
| `services` (boolean) | type is `service` or `consultancy`, or `doc.has(/professional fees\|service fees\|consultancy fees\|invoice/i)` |
| `branding` | `/logo\|branding\|publicity\|acknowledg(?:e\|ement)\|press release\|use of (?:the )?name/i` |
| `role` | `detectRole(doc, contractType, entity)?.role ?? null` (section 6.1); read by the four FCRA rules gated on `wePay` (13.3) and the rules of 13.8 and 13.9 |
| `ourTerm` | `detectRole(...).term` when non-empty (the defined name the contract gives us, e.g. "Client"), else undefined |
| `theirTerms` | only when `ourTerm` is set: `definedNames(doc)` (section 13.8) without `ourTerm` (case-insensitive) and without any name containing one of our own entity's signals (lower-cased; the entity's `signals` plus `nlf` for `nudge` and `aic` for `delta`), so a defined name like "<our name> Donors" is not taken for the counterparty; else undefined |
| `months` | the `months` fact (section 14.3), when known; read by `property-registration` |
| `value` | the `value` fact (the largest rupee amount, section 14.3), when known; read by `nfp-conflict-of-interest` (13.8) |

```js
FOREIGN_MONEY = /(?<!non[\s-]*)foreign contribution|(?<!non[\s–—-]*)\bfcra\b|(?:\b(?:usd|eur|gbp|chf)|us\$)\s?\d|[$€£]\s?\d[\d,.]{2,}|\d[\d,.]*\s?(?:usd|eur|gbp|chf|dollars|euros?|pounds sterling)\b|incorporated (?:in|under the laws of) (?:the )?(?:state of )?(?!india)[a-z]+|delaware|501\(c\)\(3\)/i
```
A currency counts only next to an amount (scanned stamps produce stray `£` and `€`), and "non-FCRA" means domestic money.

### 13.3 Rule table (general rules)

"Pass", "Fails" give the outcome; "Wording" names the pattern listed in 13.4. Severity applies to issues and warnings; passes are always `info`.

| Id | Law | Applies when | Pass | Fails (status) | Severity |
| --- | --- | --- | --- | --- | --- |
| `fcra-registration` | FCRA | `foreign` and not `wePay` | FCRA registration wording found | not found (issue) | important |
| `fcra-account` | FCRA | `foreign` and not `wePay` | designated FCRA account / SBI New Delhi Main Branch wording found | not found (issue) | critical |
| `fcra-no-transfer` | FCRA | `foreign` | no onward-transfer wording | sub-grant / re-grant / pass-through / transfer to partners found (issue, quoted) | critical |
| `fcra-admin-cap` | FCRA | `foreign` and not `wePay` | a percentage near admin/overhead words, first one `<= 20` (quoted) | any such percentage `> 20` (issue, quoted); none stated (warning) | important |
| `fcra-utilisation` | FCRA | `foreign` and not `wePay` | "use solely/only/exclusively for" or "purpose for which received" wording | not found (warning) | important |
| `fcra-foreign-source-csr` | FCRA | `csr` set or type `csr` | no foreign-parent wording and no `foreignLink` | foreign-parent wording found, else `foreignLink` (warning, quoted) | important |
| `csr-registration` | CSR | `csr` | CSR-1 / CSR registration wording | not found (issue) | important |
| `csr-schedule-vii` | CSR | `csr` | "Schedule VII" | not found (warning) | important |
| `csr-12a-80g` | CSR | `csr` | 12A / 12AB / 80G | not found (issue) | important |
| `csr-utilisation-certificate` | CSR | `csr` | utilisation certificate wording | not found (issue) | important |
| `csr-unspent` | CSR | `csr` | unspent / unutilised / balance returned wording | not found (warning) | important |
| `csr-admin-overheads` | CSR | `csr` | percentage near admin/overhead words, first `<= 5` | any `> 5` (issue, quoted); none stated (warning) | important |
| `csr-impact-assessment` | CSR | `csr` | impact assessment wording | not found (warning) | important |
| `csr-capital-assets` | CSR | `csr` and `doc.has(ASSETS)` | asset ownership wording | not found (warning) | important |
| `csr-excluded-activities` | CSR | `csr` | no excluded-activity wording | employees-only / political / marketing wording found (issue, quoted) | important |
| `it-pan` | Income tax | type is not `nda` | PAN wording | not found (warning) | important |
| `it-registration` | Income tax | type in `GRANTISH`, or `donation` | 12A / 80G / 10BE / tax-exempt wording | not found (warning) | important |
| `it-tds` | Income tax | `services` | TDS wording | not found (warning) | important |
| `gst-services` | GST | `services` | GST wording; for type `service` or `consultancy` also both "inclusive or exclusive" wording and tax invoice wording (quoting the GST hit) | no GST wording (warning, no quote); for `service` or `consultancy`, GST wording without one or both of the others (warning, quoting the GST hit, naming what is missing) | important |
| `gst-sponsorship` | GST | type in `GRANTISH` and `branding` | no sponsorship wording (evidence: the `branding` hit) | sponsorship / prominent funder branding wording (warning, quoted) | important |
| `dpdp-clause` | Data protection | `personalData` | data protection wording | not found (issue) | important |
| `dpdp-consent` | Data protection | `personalData` | `/consent/i` | not found (warning) | important |
| `dpdp-breach` | Data protection | `personalData` | breach notification wording | not found (warning) | important |
| `dpdp-transfer` | Data protection | `personalData` and `foreignLink` | data location / transfer wording | not found (warning) | important |
| `stamp-duty` | Stamp duty & execution | always | stamp wording and "who bears it" wording (quoting the latter) | no stamp wording (warning, no quote); stamp wording but nobody named to bear the duty (warning, quoting the stamp wording) | important |
| `execution-authority` | Stamp duty & execution | always | signing authority wording | not found (warning) | important |
| `contract-restraint` | Contract Act | `doc.has(RESTRAINT)` | never | always a warning, quoting `RESTRAINT` | important |
| `contract-penalty` | Contract Act | `doc.has(/penalt(?:y\|ies)\|liquidated damages/i)` | never | always a warning, quoting the same pattern | important |
| `law-governing` | Governing law & disputes | always | Indian law wording; or a "governed by the laws of X" where X contains an Indian place | foreign governing law (issue, quoted); none stated (issue) | important |
| `law-dispute-forum` | Governing law & disputes | always | arbitration or courts wording (if no foreign seat) | foreign seat or foreign courts (issue, quoted); no forum (warning) | important |
| `ethics-anti-bribery` | Anti-corruption & sanctions | type is not `nda` | `/brib\|corrupt\|kickback\|fcpa\|improper payment/i` | not found (warning) | important |
| `ethics-sanctions` | Anti-corruption & sanctions | `doc.has(SANCTIONS)` | never | always a warning, quoting `SANCTIONS` | important |
| `safeguarding-children` | Safeguarding & workplace | `children` | `/safeguard\|child protection\|pocso\|protection of children/i` | not found (warning) | important |
| `posh` | Safeguarding & workplace | type `employment` or `consultancy` | `/sexual harassment\|\bposh\b\|internal (?:complaints )?committee/i` | not found (warning) | important |

`wePay(ctx)` = `role` is one of `WE_PAY` (`service-recipient`, `grantor`, `lessee`; `K.reviewApproach.riskFromOurSide.wePay`, section 13.8): FCRA registration, the designated account, the 20% administrative cap and utilisation are duties of the organisation that receives the foreign contribution, so these four rules do not run when we are the paying side. An unknown role does not stop them. `fcra-no-transfer` and `fcra-foreign-source-csr` are unchanged and run whatever our role.

Pass and fail detail texts are fixed strings in `rules.ts`, except where a value is interpolated: `fcra-admin-cap` ("An administrative or overhead share of ${v}% is mentioned, above the 20% limit." / "Administrative share of ${v}% is within the limit."), `csr-admin-overheads` (same with 5%).

`gst-services` in full: no `GST` hit → warning "The contract does not say how GST applies to the fees."; the type is neither `service` nor `consultancy` (the rule applied through the fee wording) → pass "GST treatment is stated."; else `missing` = "whether the fees include GST" when `INCLUSIVE` is absent and "a valid tax invoice as a condition of payment" when `INVOICE` is absent; none missing → pass "GST treatment is stated, with a valid tax invoice."; otherwise warning `GST is mentioned, but the contract does not say ${missing.join(" or ")}.` All but the first quote the `GST` hit.

`stamp-duty` in full: no `STAMP` hit → warning "Stamp duty is not mentioned."; a `BEARS` hit → pass "Stamping is addressed, including who bears the duty." (quoting it); otherwise warning "Stamping is mentioned, but the contract does not say which party bears the stamp duty." (quoting the `STAMP` hit).

### 13.4 Exact patterns (general rules)

All are case-insensitive. For `requireWording` rules the pattern is the pass condition.

```js
// fcra-registration
/fcra (?:registration|reg\.?|no\.?|number)|registration (?:number|no\.?) under (?:the )?(?:fcra|foreign contribution)|prior permission under|registered under (?:the )?foreign contribution/i
// fcra-account
/new delhi main branch|\bndmb\b|fcra (?:designated )?(?:bank )?account|designated fcra account|state bank of india[^.]{0,60}(?:new delhi|fcra)/i
// fcra-no-transfer (a hit is the issue)
/sub-?grant|re-?grant|on-?grant|pass[- ]through|transfer (?:any (?:part|portion) of )?(?:the )?(?:grant|funds?|contribution)[^.]{0,40}to (?:any )?(?:other|third|partner|implementing)|disburse[^.]{0,60}to (?:its )?(?:implementing )?partners?/i
// fcra-utilisation
/(?:utili[sz]e|use|apply|spend)[^.]{0,80}(?:solely|only|exclusively)[^.]{0,40}(?:for|towards)|purpose for which[^.]{0,40}(?:received|granted|registered)/i
// fcra-foreign-source-csr (a hit, or else ctx.foreignLink, is the warning)
/subsidiary of|parent company|foreign (?:holding|shareholding|company)|incorporated (?:in|under the laws of) (?!india)[a-z]+|group compan(?:y|ies) (?:outside|abroad)/i
// csr-registration
/csr-?1|csr0\d{6,}|csr registration|registration number[^.]{0,40}(?:csr|ministry of corporate affairs)|registered with the (?:ministry of corporate affairs|central government)[^.]{0,40}csr/i
// csr-schedule-vii
/schedule vii|schedule 7|schedule seven/i
// csr-12a-80g
/12a|12ab|80g/i
// csr-utilisation-certificate
/utili[sz]ation certificate|\buc\b|certificate of utili[sz]ation|certified by (?:a |the )?(?:chartered accountant|statutory auditor|chief financial officer|cfo)/i
// csr-unspent
/unspent|unutili[sz]ed|balance (?:funds|amount)[^.]{0,40}(?:return|refund|carr)/i
// csr-impact-assessment
/impact assessment|impact evaluation|third[- ]party evaluation/i
// csr-capital-assets: applies when doc.has(ASSETS); passes on OWNERSHIP
ASSETS    = /capital asset|equipment|construction|building|infrastructure|vehicle|furniture|computers?\b/i
OWNERSHIP = /(?:ownership|title|vest|held by|belong)[^.]{0,120}assets?|assets?[^.]{0,120}(?:ownership|title|vest|held by|belong)/i
// csr-excluded-activities (a hit is the issue)
/(?:only|exclusively|solely) (?:for|benefit(?:ing)?) (?:the )?(?:company'?s? )?employees|political (?:party|contribution|campaign)|(?:marketing|promotion) of (?:the )?company'?s? (?:products|services|brand)/i
// it-pan
/\bpan\b|permanent account number/i
// it-registration
/12a|12ab|80g|10be|tax[- ]exempt|exempt under section/i
// it-tds
/\btds\b|tax deducted at source|deduct(?:ion of)? tax|withholding tax|194j|194c/i
// gst-services: GST, then (service and consultancy only) INCLUSIVE and INVOICE
GST       = /\bgst\b|goods and services tax|\bigst\b|\bcgst\b|gstin/i
INCLUSIVE = /inclusive of|exclusive of|(?:plus|over and above|in addition to)[^.]{0,30}(?:gst|goods and services tax|taxes)|(?:gst|taxes)[^.]{0,40}(?:extra|additional|included)/i
INVOICE   = /tax invoice|gst[- ]compliant invoice|valid invoice|invoice[^.]{0,80}gstin/i
// gst-sponsorship (a hit is the warning)
/(?:display|prominent|feature|promot|advertis)[^.]{0,80}(?:logo|brand|name)[^.]{0,40}(?:funder|donor|company|grantor)|sponsor(?:ship)?/i
// dpdp-clause
/data protection|digital personal data protection|\bdpdp\b|privacy polic|protect(?:ion of)? (?:the )?personal data/i
// dpdp-breach
/breach[^.]{0,40}(?:data|personal|security)|(?:data|security) breach|unauthori[sz]ed (?:access|disclosure)|security incident/i
// dpdp-transfer
/(?:outside|out of) india|cross-?border|stored in india|locali[sz]ation|anonymi[sz]ed|aggregate(?:d)? data/i
// stamp-duty: STAMP, then BEARS
STAMP = /stamp duty|stamp paper|e-?stamp|duly stamped|non-judicial/i
BEARS = /stamp duty[^.]{0,160}(?:borne|bear|paid|payable|pay|shared|account of|cost of)|(?:borne|bear|pay|paid|shared)[^.]{0,80}stamp duty/i
// execution-authority
/authori[sz]ed signator|duly authori[sz]ed|board resolution|in witness whereof|signed (?:for and )?on behalf of/i
// contract-restraint
RESTRAINT = /non-?compete|shall not (?:engage|work|be employed|provide (?:similar )?services) (?:with|for) any|on an exclusive basis|exclusivity|exclusive (?:partner|funding|arrangement|engagement|rights)/i
// ethics-sanctions
SANCTIONS = /terroris|sanction(?:s|ed) list|\bofac\b|\bsdn\b|designated person/i
```

`law-governing`:
1. `india = find(/(?:governed by|construed in accordance with|subject to)[^.]{0,60}laws? of (?:the republic of )?india|indian law/i)` → pass.
2. `foreign = find(/(?:governed by|construed in accordance with)[^.]{0,60}laws? of (?:the )?(?:state of )?([a-z ]{3,40})/i)`; if group 1 matches `INDIAN_PLACES` → pass (quoting it); else issue (quoting it).
3. Neither → issue "No governing law is stated."

`law-dispute-forum`:
1. `foreignSeat = find(/(?:seat|venue|place) of (?:the )?arbitration[^.]{0,60}(?:london|singapore|new york|geneva|paris|hong kong|washington|stockholm|dubai)|(?:courts?|tribunals?) (?:of|at|in) (?:london|singapore|new york|england|geneva|washington|the united states)|american arbitration association|\bjams\b/i)` → issue.
2. `forum = find(/arbitrat|jurisdiction of (?:the )?courts?|courts? (?:at|of|in) [a-z]+/i)` → pass.
3. Else warning.

### 13.5 AIC NCore rules (`aic.ts`)

All apply only when the review's entity is `delta` (the*delta is run by AIC NCore, so its constitution applies to every delta contract), plus the extra condition shown. They read the `delta` profile (section 6).

Shared machinery:
- `NAME_RE = /\baic[\s-]*n[\s-]?core(?:\s+(?:developmental|development|dev\.?)(?:\s+impact)?)?(?:\s+impact)?(?:\s+foundation)?(?:\s*(?:private|pvt\.?)?\s*(?:limited|ltd\.?)\b)?/gi`. `mentions(doc)` = every match in `flat` (up to 200) with start, end and text.
- `normalise(s)` = lower-case, `-` → space, collapse spaces, first `\bn core\b` → `ncore`, drop one trailing `.`, trim. The correct name is the profile's legal name lower-cased.
- `OTHER_ORG` (case-sensitive: names are capitalised, AIC's own description is not):
  `/\b(?:[A-Z][A-Za-z&.'-]*\s+){1,6}(?:Private Limited|PRIVATE LIMITED|Pvt\.? Ltd\.?|Limited|LIMITED|Ltd\.?|LLP|Trust|TRUST|Society|SOCIETY|Foundation|FOUNDATION|Institute|INSTITUTE|University|UNIVERSITY|Bank|BANK)\b|\b(?:and|AND)\s+[A-Z]/`
- `belongsToAic(index, reach = 600)`: the last mention ending at or before `index` with `index - end <= 600`; null if none or if `OTHER_ORG` matches the text between that mention's end and `index`.
- Identifier patterns (run through `findAll`, so effectively case-insensitive; values upper-cased): `CIN_RE = /\b[UL]\d{5}[A-Z]{2}\d{4}[A-Z]{3}\d{6}\b/`, `PAN_RE = /\b[A-Z]{3}[CPHFATBLJG][A-Z]\d{4}[A-Z]\b/`, `TAN_RE = /\b[A-Z]{4}\d{5}[A-Z]\b/`, up to 30 each.
- `IN_OBJECTS = /incubat|\bstart-?ups?\b|innovat|entrepreneur|atal innovation mission|niti aayog|mentor|accelerat|capacity building|intellectual property|lab(?:oratory)? facilit|co-?working|founders?\b/i`
- `OUTSIDE_OBJECTS = /\btrading (?:in|of) (?:goods|commodities|securities)|\bsale of goods\b|real estate development|money[- ]?lending|\blend(?:ing)? (?:money|funds) to\b|political (?:party|campaign|activit)|election campaign|chit fund|accept(?:ing|ance of)? (?:public )?deposits from (?:the )?public/i`
- `OUTSIDE_INDIA = /\boutside (?:the territory of )?india\b|\boverseas (?:operations|programmes?|programs?|offices?|entit(?:y|ies)|activit(?:y|ies))|\b(?:operations|activities|programmes?|programs?|office) (?:abroad|outside india)/i`
- `RESTRICTED = /(?:only|exclusively|restricted to|limited to)[^.;]{0,60}\b(?:hindus?|muslims?|christians?|sikhs?|jains?|buddhists?|parsis?|caste|religio|creed)/i`
- `OTHER_STATE = /andhra|arunachal|assam|bihar|chhattisgarh|goa|gujarat|haryana|himachal|jharkhand|kerala|madhya|maharashtra|mumbai|manipur|meghalaya|mizoram|nagaland|odisha|punjab|rajasthan|sikkim|tamil|chennai|telangana|hyderabad|tripura|uttar|uttarakhand|bengal|kolkata|delhi|gurugram|gurgaon|noida|jammu|ladakh|puducherry|chandigarh/i`

`describedAs(ctx)`: for each mention, `window = flat.slice(end, end + 300)`, cut at the first `/\b(?:and|between)\b\s+[A-Z]/` if its index is above 0. If the window matches `/section\s*8|not[- ]for[- ]profit company/i` → `{ok: true}`; else if it matches `/(?:a )?(?:society|trust)\s+registered|companies act,?\s*1956|private limited company|public limited company/i` → `{ok: false, as: '"<match>"'}`, located at the match. First mention that gives either result wins; otherwise null.

`aicIdentifiers(ctx)`: for CIN, PAN, TAN (each only if the profile has it): every match equal to the profile value is `ok`; any other match that `belongsToAic` is wrong.

`officeStated(ctx)`: for each mention, `window = flat.slice(end, end + 400)`; find `/registered (?:office|address)|having its (?:registered )?office|office at|address(?:ed)? at/i`; skip if `OTHER_ORG` matches the window before it; return `rest = window.slice(officeIndex, officeIndex + 220)` with the sentence at that point. First qualifying mention.

`affirmative(doc, re)`: of `doc.findAll(re, 50)`, the first whose sentence does not match `NEGATED = /\b(?:shall|will|must|may|does|do|is|are|should) not\b|\bnot to\b|\bnothing\b|\bneither\b|\bnor\b|\bprohibit|\brefrain|\bin no event\b|["“”'‘’][^"“”'‘’]{1,60}["“”'‘’]\s*(?:means|shall mean|includes|refers to)/i`, else null. A sentence that rules something out ("shall not", "nothing in this agreement shall be construed as a joint venture") or defines a term ("Government official" means ... political party official) is not the contract doing that thing. `aic-objects` uses `affirmative(doc, OUTSIDE_OBJECTS)` and `aic-territory` `affirmative(doc, OUTSIDE_INDIA)` (both to apply and as evidence).

`equityTaken(doc)`: among `findAll(/(?:subscri(?:be|ption)|acquir(?:e|ing)|acquisition|invest(?:ment)?|allot(?:ment)?|issue)[^.]{0,120}(?:equity shares|equity stake|preference shares|\bccps\b|\bccds?\b|compulsorily convertible|convertible notes?|\bsafe\b|debentures)|equity (?:stake|holding)|in (?:exchange|lieu) (?:for|of)[^.]{0,60}(?:equity|shares)/i, 20)`, the first whose sentence quote matches `/\baic\b|incubator|n-?core|the foundation/i`.

| Id | Applies when (entity `delta` and…) | Pass | Fails (status) | Severity |
| --- | --- | --- | --- | --- |
| `aic-legal-name` | always | every "full" mention (one containing impact, foundation, limited or ltd) normalises to the legal name | a full mention that does not (issue; reason: adds Limited/Private if `/limited\|ltd\|pvt\|private/i`, else says "Development" if `/development\s+impact/i`, else "differs"); only short mentions (warning); no mention (warning) | important |
| `aic-description` | `describedAs` found something | described as Section 8 / not-for-profit company | described as society, trust, 1956 Act company, private or public limited company (issue) | important |
| `aic-identifiers` | `aicIdentifiers` non-empty | all match the profile ("AIC's CIN and PAN match its records") | any wrong value (issue listing each) | important |
| `aic-registered-office` | `officeStated` found | `rest` matches `/560\s?099\|anekal\|narayanaghatta\|bellezea/i` | `OTHER_STATE` matches and no `/karnataka\|bengaluru\|bangalore/i` (issue); otherwise (warning) | confirm |
| `aic-objects` | always | no affirmative `OUTSIDE_OBJECTS` and `IN_OBJECTS` found (quoted); or the type is `employment`, `lease`, `service`, `consultancy` or `nda` | affirmative `OUTSIDE_OBJECTS` (warning, checked first); nothing in scope for other types (warning) | important |
| `aic-territory` | affirmative `OUTSIDE_INDIA` | never | always a warning | important |
| `aic-no-profit-to-members` | always | neither condition below | among `findAll(/dividend\|distribut(?:e\|ion) of (?:its \|the )?(?:profits?\|surplus)\|share (?:in\|of) (?:the )?profits?\|profit[- ]shar/i, 20)` one whose quote matches `/member\|shareholder\|director\|promoter/i` and not `/investee\|start-?up\|incubatee\|portfolio/i` (warning); else among `findAll(<directors' names joined by \|>, 20)` one whose quote matches `/remunerat\|fees?\b\|honorari\|salary\|consideration\|payable\|paid\|compensation\|rent\b\|interest\b/i` (warning) | important |
| `aic-equity` | `equityTaken` found | never | always a warning | important |
| `aic-common-seal` | `doc.has(/common seal\|seal of (?:the )?(?:aic\|company\|foundation)\|under (?:its\|the) seal/i)` | `/resolution (?:of\|passed by) (?:the\|its) board\|board resolution\|in the presence of (?:two\|2) directors/i` | not found (warning, quoting the seal wording) | important |
| `aic-signatory` | always | `/authori[sz]ed signatory\|duly authori[sz]ed\|board resolution\|resolution (?:of\|passed by) (?:the\|its) board\|power of attorney\|authority to (?:sign\|execute)/i` | not found (warning) | confirm |
| `aic-aim-grant` | `doc.has(/(?:atal innovation mission\|niti aayog\|\baim\b)[^.]{0,120}(?:grant\|fund\|sanction\|support)\|(?:grant\|fund\|sanction)[^.]{0,120}(?:atal innovation mission\|niti aayog)/i)` | `/utili[sz]ation certificate\|gfr\|general financial rules\|audited statement of (?:accounts\|expenditure)\|statement of expenditure/i` | not found (warning) | important |
| `aic-open-to-all` | `doc.has(RESTRICTED)` | never | always an issue | important |

Evidence for name, description, identifier and office findings is `sentenceAt` the relevant mention or match.

### 13.6 The Nudge Institute rules (`nudge.ts`)

Read from the Memorandum (MoA) and Articles (AoA) of Nudge LifeSkills Foundation as amended at the EGM of 11 April 2019; the company has since been renamed The Nudge Institute (confirmed by the team). Neither document gives its CIN, PAN or full registered address, so no rule checks them and the profile leaves them out. All apply only when the review's entity is `nudge`, plus the extra condition shown. Every rule carries `entity: "nudge"` and a plain-words `checks` text (in `K.legalRules`), shown on the Rules page and given to Ask. The first directors (`FIRST_DIRECTORS`) are the profile's directors without their bracketed role: Atul Satija and Gagandeep (AoA art. 24 and 27(iii)).

Shared machinery:
- `NAME_RE = /\b(?:the\s+)?nudge\s+(?:life\s*skills\s+foundation|institute|foundation)\b(?:\s*,?\s*(?:a\s+)?(?:private|pvt\.?)?\s*(?:limited|ltd\.?)\b)?/gi`; `mentions(doc)` = every match in `flat` (up to 200).
- `normalise(s)` = lower-case, `life\s*skills` → `lifeskills`, collapse spaces, drop one trailing `.`, trim. Accepted names: `the nudge institute`, `nudge institute`, `nudge lifeskills foundation`, `the nudge lifeskills foundation`.
- `SELF = /(?:the nudge institute|nudge lifeskills foundation|nudge life skills foundation|\bnudge\b|\btni\b|the institute|the foundation)/i.source` (the company as subject, including the defined short names).
- `describedAs`: for each mention, `window = flat.slice(end, end + 300)`, cut at the first `/\b(?:and|between)\b\s+[A-Z]/` above index 0. `/section\s*8|not[- ]for[- ]profit company|limited by guarantee/i` → ok; else `/(?:a )?(?:society|trust)\s+registered|companies act,?\s*1956|public limited company|limited by shares|having (?:a )?share capital/i` → wrong. ("Private company" is correct: AoA art. 4.)
- `officeStated`: for each mention, `window = flat.slice(end, end + 400)`, find `/registered (?:office|address)|having its (?:registered )?office/i`; skip if `OTHER_ORG` (13.5) matches before it; `window` = the 220 characters from there.
- `IN_OBJECTS = /povert|livelihood|\bskill|vocational|employability|job (?:placement|linkage)|educat|literacy|\bwomen\b|gender|empower|human rights|malnutrition|hunger|child labour|affordable housing|medical relief|healthcare|incubat|accelerator|capacity building|entrepreneur|social impact|impact (?:assessment|monitoring|evaluation|investing|measurement)|monitoring and evaluation|social (?:enterprise|sector|business)|development sector|sustainab|environmental|climate|natural resource|water (?:conservation|security|management)|renewable energy|disaster|calamit|\brural\b|tribal|farmer|weaker sections|low-income|underserved|marginali[sz]ed|social[- ]sector research/i` (words for MoA cl. 3A; generic contract words such as "grant", "award", "impact" or "evaluate" deliberately do not count).
- `PROFIT_SHARE = /revenue[- ]shar|profit[- ]shar|share (?:of|in) (?:the )?(?:net |gross )?(?:profits?|revenues?|surplus)|\d+(?:\.\d+)?\s?(?:%|per ?cent) (?:commission|margin|mark-?up)|(?:commission|margin|mark-?up) of \d/i`
- `ISSUE_SECURITIES` = `SELF` + `[^.]{0,80}(?:shall|will|agrees? to|undertakes? to)\s+(?:issue|allot)[^.]{0,80}(?:shares|equity|securities|debentures|convertible)`, flag `i`.
- `INVESTS = /(?:subscri(?:be|ption)|acquir(?:e|ing)|acquisition|invest(?:ment)?)[^.]{0,120}(?:equity shares|equity stake|preference shares|\bccps\b|\bccds?\b|compulsorily convertible|convertible notes?|debentures)|joint venture|\bsubsidiary\b|special purpose vehicle/i`
- `BORROWS = /\b(?:loan|borrow(?:ing|s)?)\b[^.]{0,80}(?:to|by|from) (?:the nudge institute|\bnudge\b|tni|the institute|the foundation)|(?:the nudge institute|\bnudge\b|tni|the institute|the foundation)[^.]{0,80}\b(?:borrow|take a loan|avail (?:a )?loan)|\b(?:bank|corporate) guarantee\b|\b(?:create|creation of) (?:a |any )?(?:charge|mortgage|pledge|hypothecation|security interest)\b|\bhypothecat/i`
- `BRAND_USE = /(?:use|usage|licen[cs]e|display|reproduce|depict)[^.]{0,80}(?:name|logo|brand|trade ?marks?|\bmarks\b|images?|photographs?)[^.]{0,60}(?:nudge|the institute|tni|the foundation)|(?:nudge|the institute|tni|the foundation)[^.]{0,40}(?:'s|s')?\s*(?:name|logo|brand|trade ?marks?|marks)[^.]{0,80}(?:use|usage|licen[cs]e|display|reproduce)/i`; `BRAND_APPROVAL = /prior (?:written )?(?:consent|approval)|written (?:consent|approval) of (?:the nudge institute|tni|the institute|the foundation)/i`
- `GIVES_MONEY` = `SELF` + `[^.]{0,60}(?:shall|will|agrees? to)\s+(?:disburse|donate|release|transfer|provide (?:a )?(?:grant|funding|financial support|donation))`, flag `i`.
- `affirmative(doc, re)` and `NEGATED`: see 13.5. `OUTSIDE_OBJECTS`, `OUTSIDE_INDIA`, `OTHER_STATE` are shared with 13.5.

| Id | Applies when (entity `nudge` and…) | Pass | Fails (status) | Severity | Source |
| --- | --- | --- | --- | --- | --- |
| `nudge-legal-name` | always | a mention containing "institute" and no wrong mention | a mention that normalises to none of the accepted names (issue; reason "adds Limited or Private" if `/limited\|ltd\|pvt\|private/i`, else "neither the current nor the former name"); only the former name (warning); no mention but `/the\/nudge\|\bnudge\b/i` (warning, brand name only); nothing (warning) | important | MoA cl. 1; rename |
| `nudge-description` | `describedAs` found something | ok | wrong (issue, quoting it) | important | MoA heading; AoA art. 4 |
| `nudge-registered-office` | `officeStated` found | `/haryana\|gurugram\|gurgaon\|panchkula\|faridabad\|sonipat\|karnal\|ambala\|hisar\|rohtak/i` | else `OTHER_STATE` (issue); else (warning, state unclear) | confirm | MoA cl. 2 |
| `nudge-objects` | always | no affirmative `OUTSIDE_OBJECTS` and an `IN_OBJECTS` hit (quoting, of the first 20 hits, the first whose sentence matches `/purpose\|scope\|objective\|programme\|\bprogram\b\|project\|activit/i` and not ` between `, else the first hit); or the type is `employment`, `lease`, `service`, `consultancy` or `nda` | affirmative `OUTSIDE_OBJECTS` (warning, checked first); nothing in scope (warning) | important | MoA cl. 3A, 3B; s.8(1) |
| `nudge-territory` | affirmative `OUTSIDE_INDIA` | never | always a warning | important | MoA cl. 4, 3B(15) |
| `nudge-not-commercial` | always | no affirmative `PROFIT_SHARE` | found (warning) | important | MoA cl. 3A, 3B(13) |
| `nudge-no-profit-to-members` | always | neither condition | a `findAll(/dividend\|distribut(?:e\|ion) of (?:its \|the )?(?:profits?\|surplus)\|share (?:in\|of) (?:the )?profits?\|profit[- ]shar/i, 20)` hit whose quote matches `/member\|shareholder\|director\|promoter/i` (warning); else a first director's name in a sentence matching `/remunerat\|fees?\b\|honorari\|salary\|consideration\|payable\|paid\|compensation\|rent\b\|interest\b/i` (warning) | important | MoA cl. 5 |
| `nudge-no-share-capital` | affirmative `ISSUE_SECURITIES` | never | always an issue | important | MoA heading, cl. 7 to 8; AoA art. 4(ii), 27(iii)(e) |
| `nudge-investments` | affirmative `INVESTS` | never | always a warning | important | MoA cl. 3B(16), 3B(12); AoA art. 27(iii)(f), (i) |
| `nudge-borrowing` | affirmative `BORROWS` | never | always a warning | important | AoA art. 27(iii)(f), (m) |
| `nudge-brand-use` | `doc.has(BRAND_USE)` | the first `BRAND_USE` sentence matches `BRAND_APPROVAL` | otherwise (warning) | important | AoA art. 27(iii)(p) |
| `nudge-related-party` | `/related part(?:y\|ies)/i` found, else a first director's name among the first 10 matches, before character 3000, in a sentence that matches neither `SELF` nor `/sign\|director of\|chair/i` | never | always a warning | important | AoA art. 27(iii)(h); s.188 |
| `nudge-grants-given` | `doc.has(GIVES_MONEY)` | `IN_OBJECTS` in the giving sentence, else in any sentence not containing ` between ` | none (warning, quoting the giving sentence) | important | MoA cl. 3B(18) |
| `nudge-common-seal` | `doc.has(/common seal\|seal of (?:the )?(?:company\|institute\|foundation)\|under (?:its\|the) seal/i)` | as `aic-common-seal` | as `aic-common-seal` | important | AoA art. 37 |
| `nudge-signatory` | always | as `aic-signatory` | as `aic-signatory` | confirm | s.179; AoA art. 30, 35 |

the*spark, NTPL (`ntpl`) and The Nudge Foundation USA (`usa`) have no constitution rules: they get the general rules (13.3) and the review approach rules (13.7) only.

### 13.7 Review approach rules (`approach.ts`)

`APPROACH_RULES`, appended to `LEGAL_RULES` after the entity rules: execution formalities (step 2 of the team's legal review approach) and current Indian law (step 4). They apply to every entity, so they are the only constitution-independent additions for `ntpl` and `usa`. Laws added for them (`K.laws`): `PROPERTY` "Property & e-signing", `LABOUR` "Labour Codes", `IP` "Intellectual property", `COMPANIES` "Related parties", `FOREIGN` "Foreign-law drafting" (the law order in `LawKey` is FCRA, CSR, INCOME_TAX, GST, DPDP, STAMP, PROPERTY, CONTRACT, DISPUTES, LABOUR, IP, COMPANIES, FOREIGN, ETHICS, SAFEGUARDING, ENTITY). References, `appliesWhen` and recommendations are in `K.legalRules`.

Shared patterns (case-insensitive unless noted):

```js
PROPERTY_DOC = /\blease deed\b|\blessor\b|\blessee\b|\bsale deed\b|\bconveyance\b|\bmortgage deed\b|\bgift deed\b/i
SCHEDULED_DOC = /\bpower of attorney\b|\btrust deed\b|\blast will\b|\bpromissory note\b|\bbill of exchange\b/i
E_SIGN = /electronic(?:ally)? sign|e-?sign(?:ature|ed|ing)?\b|digital(?:ly)? sign|signed (?:electronically|digitally)|docusign|adobe sign|aadhaar[- ]based (?:e-?sign|signature)|electronic signature|executed (?:electronically|by electronic means)|in electronic form/i
isLease(c) = contractType == "lease" || PROPERTY_DOC.test(doc.flat.slice(0, 6000))
PERSONNEL = /personnel|manpower|staff (?:deployed|engaged|employed|provided)|employees of the (?:service provider|vendor|contractor|agency|consultant)|drivers?|security guards?|housekeeping|deployed (?:staff|persons|resources)/i
OLD_LABOUR_ACTS = /minimum wages act|payment of wages act|payment of bonus act|equal remuneration act|employees'? provident funds? (?:and miscellaneous provisions )?act|\bepf (?:and|&) mp act|employees'? state insurance act|\besi act\b|payment of gratuity act|maternity benefit act|contract labour \(regulation and abolition\) act|contract labour act|industrial disputes act|trade unions act|industrial employment \(standing orders\) act|factories act,? 1948|inter-state migrant workmen act|building and other construction workers/i
IP_WORDING = /intellectual property|copyright|work product|deliverables? (?:shall|will) (?:vest|belong|be the (?:sole |exclusive )?property)|ownership of (?:the )?(?:deliverables|work|materials|outputs)/i
US_EXPRESSIONS = /nationally recogni[sz]ed (?:overnight )?courier|certified mail|return receipt requested|first[- ]class mail|merchantability|fitness for a particular purpose|attorneys'? fees|reasonable outside counsel fees|\bpunitive damages\b|\b(?:by|via|through) (?:facsimile|telecop(?:y|ier))|facsimile (?:transmission|number)|\btelecopier\b/i
FOREIGN_PRIVACY = /\bhipaa\b|health insurance portability and accountability act|protected health information|\bgdpr\b|general data protection regulation|\bccpa\b|california consumer privacy act|privacy shield|standard contractual clauses/i
SELF_INDEMNITY = /\b((?:[A-Z][A-Za-z&]+ ){0,3}[A-Z][A-Za-z&]+) (?:shall|will|hereby agrees to|agrees to|undertakes to) (?:(?:defend|keep|hold)[^.;]{0,40})?indemnif[a-z]*(?:(?!(?:incurred|suffered|sustained) by|except|save|other than|excluding|caused by)[^.;]){0,300}(?:incurred|suffered|sustained) by (?:the )?\1\b(?!'s)/   (case-sensitive: the party is a capitalised name, and group 1 must name the sufferer too)
// claims barred or time-limited (not arbitration)
REMEDY_LIMIT = /waives? (?:all|any|its|their) (?:rights?|claims?|remed(?:y|ies)) to (?:sue|approach|file|institute|initiate)|shall not (?:approach|file|institute|initiate|bring) (?:any )?(?:suit|claim|legal proceedings|proceedings|action) (?:in|before) any court|(?:claims?|suits?|proceedings|actions?) (?:shall|must) be (?:made|brought|filed|instituted|commenced) within (?:\d+|[a-z]+) (?:\(\w+\) )?(?:days|months|weeks)|shall be (?:deemed to have been )?(?:waived|extinguished|barred) (?:if|unless) (?:not|no)[^.]{0,60}within/i
// place of execution: case-sensitive, group 1 is the place ("executed at Bengaluru")
EXECUTED_AT = /(?:executed|signed|made) (?:at|in) ([A-Z][a-z]+(?: [A-Z][a-z]+)?)/
STATES = "karnataka|maharashtra|bombay|tamil nadu|kerala|gujarat|rajasthan|haryana|punjab|uttar pradesh|west bengal|telangana|andhra pradesh|delhi|madhya pradesh|odisha|goa"
// the state a contract is stamped for: first pattern, else the second
STAMP_STATE_1 = new RegExp(`(?:${STATES})[a-z ]{0,10} stamp act`, "i")          // "Karnataka Stamp Act, 1957"
STAMP_STATE_2 = new RegExp(`stamp paper[^.]{0,40}\\b(?:${STATES})\\b|certificate state (?:${STATES})\\b`, "i")  // "stamp paper purchased in Maharashtra", an e-stamp's "Certificate State Karnataka"
```

`STATE_OF_CITY` (first matching row wins; the place is tested case-insensitively, and the state value is itself a pattern):

| Place matches | State pattern |
| --- | --- |
| `bengaluru\|bangalore\|mysuru\|mysore\|mangaluru\|hubballi` | `karnataka` |
| `mumbai\|pune\|nagpur\|nashik\|thane` | `maharashtra\|bombay` |
| `chennai\|coimbatore\|madurai` | `tamil nadu` |
| `new delhi\|delhi` | `delhi` |
| `gurugram\|gurgaon\|faridabad\|panchkula` | `haryana` |
| `hyderabad\|secunderabad` | `telangana` |
| `kolkata` | `west bengal` |
| `ahmedabad\|surat\|vadodara` | `gujarat` |
| `jaipur\|udaipur` | `rajasthan` |
| `kochi\|thiruvananthapuram` | `kerala` |
| `lucknow\|noida\|ghaziabad` | `uttar pradesh` |

Rules, in order. "Severity" is the rule's own; an outcome marked "(confirm)" carries severity `confirm` instead (section 13.1).

| Id | Law | Applies when | Pass | Fails (status) | Severity |
| --- | --- | --- | --- | --- | --- |
| `exec-esign-property` | Property & e-signing | (`isLease` or `SCHEDULED_DOC` in the first 6,000 characters of `flat`) and `doc.has(E_SIGN)` | never | always an issue, quoting `E_SIGN` | critical |
| `property-registration` | Property & e-signing | `isLease` | registration wording (below), quoted; or `months <= 11` (no quote) | no registration wording and: `months` unknown (warning, confirm); `months > 12` (issue); `11 < months <= 12` (warning, confirm). No quote | important |
| `exec-place-stamp` | Stamp duty & execution | an `EXECUTED_AT` hit and a stamp state (`STAMP_STATE_1`, else `STAMP_STATE_2`) | the place's state pattern matches the named state (quoting the stamp state) | place not in `STATE_OF_CITY` (warning, confirm, quoting the place); another state (issue, quoting the stamp state) | important |
| `law-service-tax` | GST | `doc.has(/\bservice tax\b/i)` | never | always an issue, quoting it | important |
| `law-income-tax-1961` | Income tax | `doc.has(/income[- ]tax act,?\s*(?:of\s*)?1961/i)` | never | always an issue, quoting it | important |
| `labour-old-acts` | Labour Codes | `doc.has(OLD_LABOUR_ACTS)` | never | always an issue, quoting it | important |
| `labour-codes-vendor` | Labour Codes | type `service` or `consultancy`, `doc.has(PERSONNEL)` and not `doc.has(OLD_LABOUR_ACTS)` | Labour Codes named (below), quoted | general labour-law wording only (warning, quoting it); neither (warning, quoting `PERSONNEL`) | important |
| `dpdp-roles` | Data protection | `personalData` (13.2) | `/data fiduciary\|data processor/i` found and nothing missing (quoting the roles) | roles named but duties missing (warning, quoting the roles); roles not named (warning, quoting the `personalData` evidence) | important |
| `dpdp-spdi` | Data protection | `doc.has(/sensitive personal data\|\bspdi\b\|reasonable security practices and procedures/i)` | never | always a warning, quoting it | drafting |
| `dpdp-foreign-privacy` | Data protection | `doc.has(FOREIGN_PRIVACY)` | never | always a warning, quoting it | important |
| `risk-indemnity-wrong-party` | Risk from our side | `find(SELF_INDEMNITY)` | never | always an issue, quoting it | important |
| `contract-remedies` | Contract Act | `REMEDY_LIMIT` found | never | always a warning, quoting it | important |
| `arbitration-details` | Governing law & disputes | `doc.has(/\barbitrat/i)` | all five details present | any missing (warning, naming them) | important |
| `arbitration-rent-control` | Governing law & disputes | `isLease` and `doc.has(/\barbitrat/i)` | `/rent control/i` found (quoted) | not found (warning, quoting `/\barbitrat/i`) | confirm |
| `ip-assignment` | Intellectual property | `doc.has(IP_WORDING)` | a present assignment that states territory and duration (quoting the assignment) | no assignment wording (warning, quoting the vesting wording, else `IP_WORDING`); territory or duration missing (warning, quoting the assignment) | important |
| `related-party` | Related parties | `namedEntities(flat.slice(0, 8000))` (section 6) has more than one entity | never | always a warning, no quote | important |
| `us-expressions` | Foreign-law drafting | `doc.has(US_EXPRESSIONS)` | never | always a warning, quoting it | drafting |

Detail of each evaluation (quotes are `doc.find` hits of the pattern named):

- `exec-esign-property`: "The document provides for electronic signing, but electronic signatures are not valid for leases and other contracts creating an interest in immovable property, powers of attorney, trusts, wills or negotiable instruments other than cheques."
- `property-registration`: registration wording is `/sub-?registrar|duly registered|registration (?:charges|fees|of (?:this|the) (?:lease|agreement|deed))|(?:get|be|have (?:this|the) (?:lease|agreement|deed)) registered|register (?:this|the) (?:lease|agreement|deed)/i` → pass "Registration of the lease is provided for." Otherwise by `ctx.months` (the `months` fact): unknown → warning (confirm) "The term could not be read, so the tool cannot tell whether the lease must be registered. A lease for more than 11 months needs registration."; `> 12` → issue `The term is ${months} months, so the lease must be registered, but registration is not mentioned. An unregistered lease that must be registered cannot be relied on as evidence of the lease.`; `> 11` → warning (confirm) `The term is ${months} months. A lease for more than 11 months should be registered; confirm the state's rules.`; else pass `The term is ${months} months, within the 11 months that avoids compulsory registration.`
- `exec-place-stamp`: `where` = the place (group 1, trimmed); `named` = the first `STATES` match inside the stamp-state hit, each word's first letter capitalised. Unknown place → warning (confirm) `The contract is executed at ${where} and is stamped for ${named}. Confirm the stamp law matches the place of execution.`; match → pass `Executed at ${where} and stamped for ${named}.`; otherwise issue `The contract is executed at ${where} but is stamped for ${named}. Stamp duty is payable under the law of the state where the contract is executed.`
- `law-service-tax`: "The contract refers to service tax, which GST replaced in 2017."
- `law-income-tax-1961`: "The contract cites the Income-tax Act, 1961, which the Income-tax Act, 2025 replaced from 1 April 2026."
- `labour-old-acts`: "The contract cites a labour Act that the Labour Codes replaced from 21 November 2025."
- `labour-codes-vendor`: Labour Codes named = `/labour codes?|code on wages|code on social security|industrial relations code|occupational safety,? health/i` → pass "The Labour Codes are referred to."; else general wording `/(?:applicable|all) labour laws?|statutory (?:dues|compliances?|obligations) (?:in respect of|for|towards) (?:its|the) (?:personnel|employees|staff)/i` → warning "The vendor must follow labour laws in general terms only. Name the Labour Codes now in force."; else warning "The vendor supplies personnel, but the contract does not make it responsible for their wages and statutory dues under the Labour Codes."
- `dpdp-roles`: `missing`, in this order: "acting only on instructions" when not `doc.has(/(?:only|solely|strictly) (?:in accordance with|on|as per) (?:the )?(?:written )?instructions|documented instructions/i)`; "breach reporting" when not `doc.has(/breach|unauthori[sz]ed access|security incident/i)`; "return and deletion of data" when not `doc.has(/(?:return|delete|destroy|erase)[^.]{0,80}(?:personal )?data|data[^.]{0,80}(?:returned|deleted|destroyed|erased)/i)`. Pass "The data roles are named and the processor's duties are set out."; roles but missing → `The data roles are named, but the contract does not cover ${missing.join(", ")}.`; no roles → `The contract involves personal data but does not say who is the Data Fiduciary and who is the Data Processor` + (`, and does not cover ${missing.join(", ")}` when any) + `.`
- `dpdp-spdi`: "The contract uses the IT Act's \"sensitive personal data\" terms. The DPDP Act, 2023 is replacing that framework."
- `dpdp-foreign-privacy`: `The data terms rely on foreign privacy law ("${first FOREIGN_PRIVACY match}") rather than the DPDP Act, 2023.` (from the clause library's legal review: data clauses built on HIPAA, GDPR or US privacy-policy concepts).
- `risk-indemnity-wrong-party`: `The indemnity given by "${group 1}" covers losses incurred by "${group 1}" itself, so it may not protect the other party at all.` (from the clause library's legal review: an incubation template whose indemnity covered the incubatee's own losses).
- `contract-remedies`: "This clause bars claims or shortens the time to bring them, which section 28 makes void. Check whether it binds us."
- `arbitration-details`: `missing`, in this order, each when its pattern is absent (`doc.has`): "the number of arbitrators" `/sole arbitrator|three arbitrators|arbitral tribunal (?:of|consisting of|comprising)|panel of (?:three )?arbitrators|(?:one|single) arbitrator/i`; "how the arbitrator is appointed if the parties do not agree" `/section 11\b|appointed (?:under|in accordance with) the arbitration|appoint(?:ed|ment)[^.]{0,120}(?:failing|absence of|not agree|unable to agree|cannot agree)|(?:failing|absence of) (?:such )?agreement[^.]{0,120}appoint/i`; "the seat" `/\bseat\b/i`; "the language" `/\blanguage\b|(?:conducted|proceedings|held) in (?:the )?(?:english|hindi|kannada)\b/i`; "a carve-out for urgent interim relief" `/interim|injunct|urgent relief|section 9\b|equitable relief/i`. Pass "The arbitration clause gives the arbitrators, appointment, seat, language and interim relief."; else `The arbitration clause does not set out ${missing.join(", ")}.` Both quote the first `/\barbitrat/i` hit.
- `arbitration-rent-control`: pass "Rent control is addressed."; warning "Disputes go to arbitration. If a rent control law covers the premises, those disputes cannot be arbitrated."
- `ip-assignment`: `assigns` = `/hereby (?:irrevocably )?assigns?|hereby (?:irrevocably )?transfers?|shall (?:and hereby does )?assign|agrees? to assign|assign(?:s|ment of)?[^.]{0,60}(?:intellectual property|copyright|rights)/i`; `vests` = `/(?:shall|will) (?:vest|belong|be the (?:sole |exclusive )?property|be owned)/i`. No `assigns` → warning "The contract only says the work will vest in or belong to a party. A present written assignment is stronger." Else `missing`: "the territory (without it, India only)" unless `doc.has(/worldwide|throughout the world|all (?:countries|territories)|territory/i)`; "the duration (without it, five years)" unless `doc.has(/perpetu|full term|duration of (?:the )?(?:copyright|protection|rights)|for the (?:entire|full) (?:term|period)|in perpetuity/i)`. Any missing → warning `The assignment does not state ${missing.join(" or ")}.`; else pass "The assignment is in present terms and gives the territory and duration."
- `related-party`: `The contract names ${labels joined by " and "}. A contract between group entities may be a related-party transaction.` with each entity's label (`entityLabel`), in `namedEntities` order. It runs for every entity, alongside `nudge-related-party` (13.6) for The/Nudge contracts.
- `us-expressions`: `The contract uses US drafting ("${first US_EXPRESSIONS match}").`

### 13.8 Risk from our side and the not-for-profit lens (`position.ts`)

`POSITION_RULES`, appended to `LEGAL_RULES` after the review approach rules: round 2 of the team's legal review approach. Step 5 (risk from our side: who each key term favours, read from our role in the deal), step 6 (the not-for-profit lens) and drafting errors the legal review found in our own templates. They apply to every entity. Laws added (`K.laws`): `RISK` "Risk from our side", `NONPROFIT` "Not-for-profit lens", `DRAFTING` "Drafting accuracy" (and `CHECKLIST` for 13.9); the `LawKey` order continues ENTITY, RISK, NONPROFIT, DRAFTING, CHECKLIST. Three rules sit under existing laws: `nfp-safeguarding-reporting` (SAFEGUARDING), `nfp-beneficiary-data-return` (DPDP) and `nfp-conflict-of-interest` (ETHICS). References, `appliesWhen`, `checks` and recommendations are in `K.legalRules`; the side-detection constants in `K.reviewApproach.riskFromOurSide`.

A rule that needs our side does not apply when the side cannot be read (no role, or a role with no opposite: `mutual`, `employer`, `partner`), so an unknown role gives no finding rather than a guess.

#### Whose obligation is it?

`ROLE_NAMES[role]` (case-insensitive alternatives; `K.reviewApproach.riskFromOurSide.partyNames`):

| Role | Names |
| --- | --- |
| `service-recipient` | client, customer, service recipient, purchaser, buyer |
| `service-provider` | service provider, vendor, consultant, contractor, supplier, agency |
| `lessee` | lessee, licensee, tenant |
| `lessor` | lessor, licensor, landlord, owner |
| `grantor` | grantor, donor, funder, sponsor, funding partner |
| `grantee` | grantee, donee, awardee, implementing agency / partner / organisation (or organization), ngo partner, incubatee ("beneficiary" is left out: it usually means programme participants) |
| `disclosing` | disclosing party, discloser |
| `receiving` | receiving party, recipient |
| `mutual`, `partner` | none |
| `employer` | employer, host, host organisation (or organization) |

`OPPOSITE` pairs `service-recipient` / `service-provider`, `lessee` / `lessor`, `grantor` / `grantee`, `disclosing` / `receiving`. `WE_ARE_PAID = [service-provider, grantee, lessor]`; `WE_PAY = [service-recipient, grantor, lessee]`.

`sides(ctx)`: null unless `role` is set and has an opposite. Otherwise two regexes, each `\b(?:…)\b` with flags `gi`:
- `us`: `ROLE_NAMES[role]`, plus our entity's `signals` (regex-escaped) when the entity is a known key, plus `nlf` for `nudge` and `aic` for `delta`, plus `ourTerm` (escaped) unless it is, as a whole and case-insensitively, one of the opposite role's names.
- `them`: `ROLE_NAMES[opposite]` plus each of `theirTerms` (escaped).

```js
BOTH  = /\b(?:each|either|neither|both|all) (?:of the )?part(?:y|ies)(?:'s|’s)?\b|\bthe parties\b|\beach of (?:them|us)\b|\bmutual(?:ly)?\b/gi
OWNED = /^(?:'s|’s)?\s*(?:ip|intellectual property|information|data|materials?|documents?|property|premises|funds?|logo|name|brand|personnel|staff|employees|representatives)\b/i
```

- `lastNamed(text, sides)`: every match of `us`, `them` and `BOTH` in `text` (tried in that order); the one starting last wins (`>=`, so at the same start `BOTH` beats `them` beats `us`). If `OWNED` matches the text right after it ("NLF IP shall …", "the Client's data …"), the sentence binds someone else: null. No match: null. Result `us`, `them` or `both`.
- `lead(ctx, index, max = 220)`: the text of `flat` from the start of the sentence or clause up to `index`. Walk back from `index` at most 220 characters, stopping after a `;`, or after a `.` that is followed by whitespace and not preceded by a digit (so "1. " numbering does not stop it).
- `obligor(ctx, match, sides)`: if the matched text contains a passive `/\bby (?:the )?([A-Za-z][\w ]{1,40})/` (case-sensitive) and `lastNamed(group 1)` gives a side, that side. Otherwise `lastNamed(lead(ctx, match.index) + the match up to its first \b(?:shall|will|may|agrees?|undertakes?)\b)`; with no such verb in the match only the lead is used.
- `bySide(ctx, re, sides, limit = 30, keep = all)`: `doc.findAll(re, limit)` (flags `gi`), keep the matches `keep` accepts, group by `obligor`; matches with no side are dropped. Returns `{us, them, both}` lists in document order.

`definedNames(doc)` (`src/lib/contracts/role.ts`): every `DEFINED_NAME` match (section 6.1) in the first 9,000 characters of `flat`, term = group 1 or 2 trimmed, de-duplicated in order, without terms matching

```js
NOT_PARTY = /^(?:agreement|mou|memorandum(?: of understanding)?|contract|deed|lease deed|effective date|execution date|commencement date|start date|project|programme|program|grant|grant amount|services?|term|part(?:y|ies)|premises|property|confidential information|deliverables?|purpose|fees?|budget|schedule|annexure|act|rules|amount|contribution|work|scope|representatives?|affiliates?|csr)$|(?:activities|matrix|budget|manager|coordinator|committee|officer|team)$/i
```

`buildContext` turns these into `theirTerms` (13.2).

#### Patterns

```js
INDEMNITY = /(?:shall|will|agrees? to|undertakes? to|hereby agrees? to)\s+(?:at (?:its|their) (?:own )?(?:cost|expense)[,\s]+)?(?:(?:fully|defend|and|,)\s+){0,3}(?:indemnify|keep [^.;]{1,40}?indemnified|hold [^.;]{1,30}?harmless)/i
CAP = /(?:(?:aggregate|total|maximum|entire|cumulative) )?liability[^.;]{0,140}?(?:shall not (?:in (?:the )?aggregate )?exceed|(?:shall be |is )?limited to|(?:shall be |is )?capped at|shall in no event exceed|not exceeding)/i
CARVE_OUT = /\bexcept\b|\bsave (?:for|in)\b|\bother than\b|shall not (?:apply|limit)|does not (?:apply|limit)|nothing in this[^.]{0,60}(?:limit|exclude)/i
CARVED = /fraud|wil(?:l)?ful (?:misconduct|default)|gross negligence|death|personal injury|bodily injury|breach of (?:confidentiality|data protection|clause[^.]{0,20}confidential)/i
DEATH_EXCLUSION = /(?:not (?:be )?(?:liable|responsible)|no (?:liability|responsibility)|exclud\w*[^.;]{0,40}liabilit\w*|waives?[^.;]{0,40}claims?|releases?[^.;]{0,40}from (?:any|all) (?:liability|claims?))[^.;]{0,180}?(?:\bdeath\b|personal injur|bodily injur|loss of (?:life|limbs?)|injur(?:y|ies) to (?:any )?persons?)/i
// termination for convenience: "for convenience", "without (assigning any) reason/cause", "at any time … by giving N days' notice",
// "at any time" not followed within 60 characters by a condition, or "by giving … days'/months' (prior) (written) notice"
CONVENIENCE = /terminat\w*[^.;]{0,140}?(?:for convenience|without (?:(?:assigning|giving|stating|providing|any) )?(?:any )?(?:reasons?|cause)|at any time[^.;]{0,40}?(?:by|upon|on|with) (?:giving|providing|serving)?[^.;]{0,20}?(?:\d+|thirty|sixty|ninety|fifteen|seven)[^.;]{0,10}days?'? (?:prior )?(?:written )?notice|at any time(?![^.;]{0,60}\b(?:if|in the event|for (?:any )?(?:material )?breach|upon (?:the )?breach|in case))|(?:by|upon|on|with) (?:giving|providing|serving) [^.;]{0,30}?(?:days?|months?)(?:'s?|’s?)? (?:prior )?(?:written )?notice)/i
FOR_CAUSE = /breach|default|fails?\b|failure|\bif\b|in the event|insolven|bankrupt|winding up|misconduct|non-?complian/i
CURE = /(?:cure|remedy|rectify|make good)[^.;]{0,80}?within\s+(?:a period of\s+)?(?:\d+|\w+)\s*(?:\(\d+\)\s*)?(?:business |working |calendar )?days|(?:\d+|\w+)\s*(?:\(\d+\)\s*)?days?[^.;]{0,60}?to (?:cure|remedy|rectify)/i
EXIT_PAYMENT = /(?:payment|pay|paid|compensat\w+|fees?)[^.;]{0,80}?(?:for|towards)[^.;]{0,40}?(?:services?|work|deliverables?|expenses?)[^.;]{0,40}?(?:rendered|performed|completed|done|delivered|incurred|provided)|pro[- ]?rata|unspent|unutili[sz]ed|refund/i
EXIT_RETURN = /(?:return|hand over|handover|deliver up|surrender)[^.;]{0,100}?(?:data|information|materials?|documents?|property|records|equipment|premises)|(?:delete|destroy|erase)[^.;]{0,60}?(?:data|information|materials?|copies|records)/i
EXIT_TRANSITION = /transition|hand ?over|handover|successor|replacement (?:service provider|vendor)|orderly (?:wind|transfer)/i
SET_OFF = /(?:right to|entitled to|may|shall be entitled to)\s+(?:set[- ]?off|deduct|withhold|adjust|recover)[^.;]{0,100}?(?:from|against)[^.;]{0,80}?(?:amounts?|sums?|payments?|fees|invoices?|monies|grant|deposit)/i
PAY_ON_ACCEPTANCE = /accept(?:ance|ed|able)|approv(?:al|ed) (?:of|by)|(?:to the )?satisf(?:actory|action)|(?:upon|on|after) (?:the )?(?:completion|delivery|submission|receipt) of|milestones?|deliverables? (?:are|is|have been|being) (?:accepted|approved|delivered)|utili[sz]ation certificate|tranches?|undisputed invoice|verification of/i
ADVANCE = /(?:advance|upfront|up-front|in advance|on signing)[^.;]{0,60}?(\d{2,3})\s?(?:%|per ?cent)|(\d{2,3})\s?(?:%|per ?cent)[^.;]{0,40}?(?:advance|upfront|up-front|in advance|on signing)/i
CONFIDENTIAL_DUTY = /(?:shall|will|agrees? to|undertakes? to)\s+(?:\w+\s+){0,3}?(?:keep|maintain|hold|treat|preserve)[^.;]{0,40}?(?:confidential|in (?:strict )?confidence|secret)/i
OUTCOME_PROMISE = /(?:guarantees?|warrants?|ensures?|undertakes? to (?:achieve|deliver|ensure)|commits? to (?:achieve|deliver))[^.;]{0,60}?(?:results?|outcomes?|impact|targets?|success|placements?|enrol?ments?|improvements?|increase in|reduction in)\b/i
MSME = /\bmsme\b|udyam|micro(?:,| or) small|micro enterprise|small enterprise/i
// the payment period: group 1 is digits or a number word (thirty 30, forty-five / forty five 45, sixty 60, ninety 90, fifteen 15, seven 7); 0 when no match
PAYMENT_DAYS = /within\s+(?:a period of\s+)?(\d{1,3}|thirty|forty[- ]five|sixty|ninety|fifteen|seven)\s*(?:\(\d+\)\s*)?(?:calendar |working |business )?days?[^.;]{0,80}?(?:invoice|receipt|acceptance|submission of (?:the )?(?:invoice|bill))/i
DEPOSIT = /security deposit|refundable deposit|interest[- ]free deposit/i
DEPOSIT_TIMELINE = /(?:deposit)[^.;]{0,160}?(?:refund|return|repa)\w*[^.;]{0,120}?within\s+(?:a period of\s+)?(?:\d+|\w+)\s*(?:\(\d+\)\s*)?(?:days?|weeks?|months?)|(?:refund|return|repa)\w*[^.;]{0,80}?deposit[^.;]{0,120}?within\s+(?:\d+|\w+)/i
// money from a third-party donor (not that we are the donor)
DONOR_FUNDED = /principal (?:grant|donor|agreement|funder)|sub-?grant(?:ee|ing|s)?\b|(?:its|our|nlf'?s|aic'?s|the grantor'?s|the client'?s|the company'?s) (?:donors?|funders?|funding partners?)|(?:project|programme|program|services?) (?:is |are )?(?:funded|financed|sponsored) by|(?:grant|funds?|funding) (?:received|obtained|sanctioned) (?:by [^.;]{0,30})?from (?:the )?(?:donor|funder)/i
FLOW_DOWN = /(?:and\/or|and|or) (?:its|our|their) (?:donors?|funders?)|donor (?:conditions|requirements|terms|policies)|conditions of the (?:donor|funder|grant agreement|principal agreement)|as if (?:they were|set out)|flow[- ]?down|back[- ]to[- ]back|comply with (?:the )?(?:terms|requirements|conditions|policies|guidelines) of (?:the )?(?:donor|funder)/i
CONTINGENT = /subject to (?:the )?(?:receipt|availability) of (?:the )?(?:funds|funding|grant)|conditional (?:up)?on (?:the )?receipt|(?:donor|funder)[^.;]{0,80}(?:withdraw|suspend|reduce|terminat|discontinu)|funding (?:is|being|has been) (?:withdrawn|suspended|reduced|discontinued)/i
// we may not use their name or logo, or make the agreement public, without consent
PUBLICITY_BAN = /(?:shall not|will not|may not|cannot|must not)[^.;]{0,40}?(?:(?:use|display|reproduce)[^.;]{0,60}?(?:name|logo|trade ?marks?|brand)|(?:disclose|publish|publici[sz]e|announce|make public|issue any (?:press release|public statement))[^.;]{0,100}?(?:this agreement|the terms|existence of|relationship|grant|association|collaboration|partnership))[^.;]{0,160}?(?:without|unless|except with)[^.;]{0,30}?(?:prior )?(?:written )?(?:consent|approval|permission)/i
REPORTING_EXCEPTION = /required (?:by|under) (?:applicable )?law|statutory|regulators?|regulatory|annual report|donors?|funders?|reporting (?:obligations|requirements)|fc-4|csr-2/i
AFFILIATION_BAN = /(?:political|religious)[^.;]{0,30}?(?:affiliations?|associations?)|(?:not|no|nor)\b[^.;]{0,60}?(?:affiliated|associated|aligned|connected) (?:with|to) (?:any )?(?:political|religious)/i
SAFEGUARDING = /safeguard|child protection|pocso|protection of children/i
SAFEGUARDING_REPORT = /special juvenile police|\bsjpu\b|(?:report|inform|notify)[^.;]{0,100}(?:police|authorities|pocso)|pocso[^.;]{0,80}report|mandatory reporting|child ?line|\b1098\b/i
BENEFICIARIES = /beneficiar|participants?|students?|learners?|households?|farmers?|youth|fellows?|applicants?/i
DATA_BACK = /(?:return|delete|destroy|erase)[^.;]{0,100}?(?:personal data|data|information|records)|(?:personal data|data)[^.;]{0,80}?(?:returned|deleted|destroyed|erased)/i
// group 1: years as digits (1 or 2) or a word one to ten
RETENTION = /(?:retain|maintain|preserve|keep)[^.;]{0,80}?(?:records|books|accounts|documents)[^.;]{0,100}?(?:for|of)\s+(?:a (?:minimum )?period of\s+)?(?:at least\s+)?(\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten)\s*(?:\(\d+\)\s*)?years?/i
COI = /conflicts? of interest|conflicting interest|related part(?:y|ies)|personal interest|financial interest in/i
WRONG_NAMES = [
  [/income[- ]tax act,?\s*(?:of\s*)?2013/i, "There is no Income-tax Act of 2013: refer to the Income-tax Act, 2025."],
  [/foreign contribution regulation act/i, "The Act is the Foreign Contribution (Regulation) Act, 2010."],
  [/officer of foreign assets control/i, "The US sanctions authority is the Office of Foreign Assets Control."],
]
```

#### Rules

In order. "Severity" is the rule's own; an outcome marked "(confirm)", "(drafting)", "(critical)" or "(important)" carries that severity instead (section 13.1). "Sides" means `sides(ctx)` is not null. Quotes are the match named.

| Id | Law | Applies when | Pass | Flags (status) | Severity |
| --- | --- | --- | --- | --- | --- |
| `risk-indemnity-side` | Risk from our side | sides and `INDEMNITY` found | mutual (a `both` match); or only they indemnify; or both sides give one | only we give one (issue; critical when it is broad and `CAP` is nowhere in the contract); no side read (warning, confirm) | important |
| `risk-liability-cap` | Risk from our side | sides and `/liabilit\|indemnif/i` | `CAP` binds both, or ours (with or without theirs); or no cap where that does not leave us exposed | `CAP` binds only them (issue); a cap with no side read (warning, confirm); no cap, we are paid or `receiving`, and `INDEMNITY` found (warning) | important |
| `risk-cap-carve-outs` | Risk from our side | sides, role in `WE_PAY` or `disclosing`, and `CAP` found | no cap binding them or both; or the carve-outs are there | a cap protecting them without carve-outs (warning) | drafting |
| `risk-death-injury-exclusion` | Risk from our side | `DEATH_EXCLUSION` found (no role needed) | every hit has a carve-out (`CARVE_OUT`) in its sentence up to the end of the hit | an exclusion (issue) | important |
| `risk-termination-exit` | Risk from our side | sides and `/terminat/i` | both can terminate for convenience; or only we can; in either case only with a cure period where it matters | only they can (issue); a missing cure period (warning, drafting); neither can (warning, confirm) | important |
| `risk-exit-consequences` | Risk from our side | role set, `/terminat/i`, type not `nda` (sides not needed) | payment, return and (where relevant) handover all covered | any missing (warning; important when we are paid and the payment term is missing, else drafting). No quote | drafting |
| `risk-set-off` | Risk from our side | sides, role in `WE_ARE_PAID`, `SET_OFF` found | only we may set off; or theirs is limited to agreed or due amounts | they may set off without that limit (issue) | important |
| `risk-pay-for-acceptance` | Risk from our side | role `service-recipient` or `grantor` and `/\bpay(?:ment\|able)?\b\|disburse\|instal?ments?\|tranches?\|fees/i` | `PAY_ON_ACCEPTANCE` found | an advance of 50 to 100% (warning); payment not tied to acceptance (warning) | important |
| `risk-msme-payment` | Risk from our side | role `service-recipient` and (`MSME` found or payment days > 45) | `MSME` found and days not over 45 | `MSME` and days > 45 (issue); no `MSME` wording and days > 45 (warning, confirm) | important |
| `risk-deposit-refund` | Risk from our side | role `lessee` and `DEPOSIT` found | `DEPOSIT_TIMELINE` found | no timeline (warning, quoting `DEPOSIT`) | important |
| `risk-one-way-confidentiality` | Risk from our side | sides, role not `receiving`, `CONFIDENTIAL_DUTY` found | mutual; or only they are bound; or no side read | only we are bound (issue) | important |
| `risk-outcome-promise` | Risk from our side | sides, role `service-provider`, `grantee` or `partner`, `OUTCOME_PROMISE` found | no promise of ours, or ours is hedged | we guarantee outcomes (warning) | important |
| `nfp-donor-flow-down` | Not-for-profit lens | role `grantor` or `service-recipient` and `DONOR_FUNDED` found | both `FLOW_DOWN` and `CONTINGENT` found (quoting `FLOW_DOWN`) | either missing (warning, quoting `DONOR_FUNDED`; important when `CONTINGENT` is missing, drafting when only `FLOW_DOWN` is) | important |
| `nfp-reporting-not-blocked` | Not-for-profit lens | `PUBLICITY_BAN` found (no role needed) | the first ban binding us or both has a reporting exception; or every ban binds only them | a ban on us without an exception (warning) | important |
| `nfp-neutrality-wording` | Not-for-profit lens | an `AFFILIATION_BAN` hit that is not an anti-discrimination list | never | always a warning, quoting it | drafting |
| `nfp-safeguarding-reporting` | Safeguarding & workplace | `children` (13.2) and `SAFEGUARDING` found | `SAFEGUARDING_REPORT` found | not found (warning, quoting `SAFEGUARDING`) | important |
| `nfp-beneficiary-data-return` | Data protection | `personalData` (13.2) and `BENEFICIARIES` found | `DATA_BACK` found | not found (warning, quoting the `personalData` evidence) | important |
| `nfp-record-retention` | Not-for-profit lens | role `grantor` and `RETENTION` found | 8 years or more | fewer (warning) | drafting |
| `nfp-conflict-of-interest` | Anti-corruption & sanctions | type `grant`, `csr`, `partnership`, `service` or `consultancy`, and `value` unknown or `>= 500000` | `COI` found | not found (warning, no quote) | drafting |
| `drafting-act-names` | Drafting accuracy | any `WRONG_NAMES` pattern found | never | always a warning, quoting the first found | drafting |
| `drafting-severability` | Drafting accuracy | `/rendered only to/i` | never | always a warning, quoting it | drafting |

(`\|` in the table is a literal `|` in the regex.)

Detail of each evaluation:

- `risk-indemnity-side`: `g = bySide(INDEMNITY)`, `ours = g.us[0]`. `g.both` non-empty → pass "The indemnity is mutual: each party indemnifies the other." (quoting `g.both[0]`). `ours` and no `g.them` → issue `Only we give an indemnity; the counterparty gives none.` + (when broad) ` It covers any loss in connection with the agreement, not just losses we cause.`, quoting `ours`; broad = `ours.quote` matches `/(?:any and all|all) (?:losses|claims|damages|liabilit)[^.;]{0,120}(?:howsoever|however|whatsoever) (?:arising|caused)|(?:arising out of|in connection with|relating to) this agreement/i` and not `/breach|neglig|wil(?:l)?ful|misconduct|fraud/i`; severity `critical` when broad and `doc.has(CAP)` is false, else `important`. `g.them` and no `ours` → pass "The counterparty indemnifies us and we give no indemnity: this favours us." Both → pass "Both parties give an indemnity." (quoting `ours`). Otherwise warning (confirm) "The contract has an indemnity, but the tool could not tell who gives it. Check that it runs from the party that controls the risk." quoting the first `INDEMNITY` hit.
- `risk-liability-cap`: `g = bySide(CAP)`. `g.both` → pass "Both parties' liability is capped."; `g.them` and no `g.us` → issue "The cap protects only the counterparty: their liability is capped while ours is not." (quoting `g.them[0]`); `g.us` → pass "Both parties' liability is capped." when `g.them` too, else "Our liability is capped and the counterparty's is not: this favours us." (quoting `g.us[0]`); any `CAP` hit → warning (confirm) "The contract caps liability, but the tool could not tell whose. Check the cap covers our liability too."; role in `WE_ARE_PAID` or `receiving` and `INDEMNITY` found → warning "There is no cap on liability, and we are the party doing the work or receiving the funds, so our exposure is unlimited." (quoting `INDEMNITY`); else pass "No liability cap, which does not work against us here." (no quote).
- `risk-cap-carve-outs`: `theirs = [...g.them, ...g.both]` of `bySide(CAP)`. Empty → pass "The cap does not protect the counterparty." Else `around` = `flat` from 300 characters before `theirs[0]` to 700 after its start; `CARVE_OUT` and `CARVED` both match `around` → pass "The cap carves out the serious cases."; else warning "The cap protecting the counterparty has no carve-out for fraud, wilful misconduct, death or personal injury, or confidentiality and data breaches." Both quote `theirs[0]`.
- `risk-death-injury-exclusion`: `hit` = the first of `findAll(DEATH_EXCLUSION, 10)` for which `CARVE_OUT` does not match `lead(hit.index) + hit text`. None → pass "Liability for death or personal injury is carved out, not excluded." (quoting the first `DEATH_EXCLUSION` hit). Else issue `The contract excludes liability for death or personal injury` + (` on our side` / ` on the counterparty's side` when sides can be read and `obligor` gives `us` / `them`) + `. Such an exclusion may not be enforceable and puts participants' safety second.`
- `risk-termination-exit`: `g = bySide(CONVENIENCE, limit 12, keep: FOR_CAUSE does not match the matched text)`. `exposed` = role `service-provider`, `grantee` or `lessee`; `noCure = exposed && !doc.find(CURE)`; `cureNote` = ` There is no cure period before termination for breach.` when `noCure`. `mutual = g.both[0]`, else `g.us[0]` when both `g.us` and `g.them` are non-empty. `mutual` → `noCure` ? warning (drafting) `Both parties can terminate on notice.${cureNote}` : pass "Both parties can terminate on notice."; `g.them` → issue `Only the counterparty can terminate on notice without cause; we cannot.${cureNote}`; `g.us` → `noCure` ? warning (drafting) `We can terminate on notice without cause.${cureNote}` : pass "We can terminate on notice without cause: this favours us."; else warning (confirm) `Neither party can terminate for convenience, so we can only leave for breach.${cureNote}` quoting `/terminat/i`.
- `risk-exit-consequences`: `missing`, in order: "refund or settlement of funds" (role `grantor` or `grantee`) or "payment for work done to the date of termination" (other roles) when `EXIT_PAYMENT` is absent; "handing back the premises" (role `lessee` or `lessor`) or "return or deletion of data and materials" when `EXIT_RETURN` is absent; "handover to us or a new provider" when role `service-recipient`, type `service` and `EXIT_TRANSITION` is absent. None → pass "Exit terms cover payment, return of materials and handover."; else warning `On termination the contract does not say: ${missing.join("; ")}.` with severity `important` when role is in `WE_ARE_PAID` and `missing[0]` starts with "payment", else `drafting`.
- `risk-set-off`: `theirs = g.them[0] ?? g.both[0]` of `bySide(SET_OFF)`. None → pass "Only we may set off amounts." (quoting `g.us[0]`); `theirs` quote matches `/agreed|undisputed|finally determined|admitted|due and payable/i` → pass "The counterparty may set off only amounts that are agreed or due."; else issue "The counterparty may set off or withhold amounts from what it owes us, not limited to amounts that are agreed or due."
- `risk-pay-for-acceptance`: an `ADVANCE` hit with percentage (group 1, else group 2) from 50 to 100 → warning `${pct}% is paid in advance, before any work is accepted.`; else a `PAY_ON_ACCEPTANCE` hit → pass "Payment is tied to accepted work, milestones or reports."; else warning "Payment is not tied to acceptance of deliverables, milestones or reports." quoting `/\bpay(?:ment|able)\b|disburse|instal?ments?|tranches?/i`.
- `risk-msme-payment`: `days` = `PAYMENT_DAYS` (0 when not found). `MSME` and `days > 45` → issue `The supplier is an MSME and the payment period is ${days} days, beyond the 45-day limit.`; `MSME` → pass "The supplier is an MSME and the payment period is within 45 days." (also when no period was found); else warning (confirm) `The payment period is ${days} days. If the supplier is a registered micro or small enterprise, payment must be within 45 days.` quoting `/within\s+(?:a period of\s+)?(?:\d+|\w+)\s*(?:\(\d+\)\s*)?days?[^.;]{0,60}(?:invoice|receipt|acceptance)/i`. Quotes are the `MSME` hit otherwise.
- `risk-deposit-refund`: pass "The deposit is refunded within a stated time."; warning "The security deposit has no refund timeline."
- `risk-one-way-confidentiality`: `g = bySide(CONFIDENTIAL_DUTY)`. `g.both`, or both `g.us` and `g.them` → pass "Confidentiality is mutual."; `g.us` only → issue "Only we are bound to keep information confidential; the counterparty is not."; `g.them` only → pass "The counterparty is bound to keep our information confidential."; nothing → pass "Confidentiality duties were not tied to one party." It applies to NDAs too when we are the disclosing party (`appliesWhen` says otherwise).
- `risk-outcome-promise`: `ours = bySide(OUTCOME_PROMISE).us[0]`. None, or its quote matches `/best efforts|reasonable efforts|endeavou?r|indicative|estimated|expected/i` → pass "We do not guarantee outcomes."; else warning "We guarantee results or outcomes that depend on others (participants, partners, government)." `partner` has no opposite, so for a partner the rule never applies.
- `nfp-donor-flow-down`: `missing` = "the donor's conditions flowing down to the counterparty" (no `FLOW_DOWN`) and "payments conditional on receiving the donor's funds" (no `CONTINGENT`). None → pass "Donor conditions flow down and our payments depend on our funding."; else warning `The contract is donor-funded but does not provide for ${missing.join(" or ")}.`
- `nfp-reporting-not-blocked`: for each `findAll(PUBLICITY_BAN, 10)` hit in order: `who` = `obligor` when sides can be read, else `both`; skip `them` (a hit with no side read is not skipped). `after` = the 400 characters after the hit; `next` = group 1 of `/^[^.]*\.\s+((?:provided|however|except|save|this (?:clause|restriction|obligation) shall not|nothing in)[^.]{0,300})/i` on `after` (the following sentence when it starts with an exception), else ""; `sentence` = hit quote + " " + `after` up to the first ". ". `REPORTING_EXCEPTION` matches `sentence + " " + next` → pass "The restriction allows disclosures required by law and for reporting."; else warning "We may not name the counterparty or disclose the agreement without consent, with no exception for statutory or donor reporting." The first hit not skipped decides; none left → pass "No restriction on our reporting or publicity."
- `nfp-neutrality-wording`: the first of `findAll(AFFILIATION_BAN, 10)` whose quote does not match `/discriminat|harass|regardless|irrespective|grounds? of/i`. Warning "The neutrality wording bans affiliation or association, which may be impossible to give for every staff member or trustee. It should restrict how the funds and services are used."
- `nfp-safeguarding-reporting`: pass "Safeguarding concerns must be reported to the authorities."; warning "The safeguarding terms do not require reporting concerns to the police or Special Juvenile Police Unit."
- `nfp-beneficiary-data-return`: pass "Personal data is returned or deleted at the end." (quoting `DATA_BACK`); warning "Beneficiaries' personal data is involved, but nothing says it is returned or deleted at the end."
- `nfp-record-retention`: `years` = group 1 as a number (words one to ten; anything else 0). `>= 8` → pass `Records are kept for ${years} years.`; else warning `The grantee keeps records (or allows audit) for ${years} year${years == 1 ? "" : "s"}, shorter than the eight years we must keep our own.` Both quote the `RETENTION` hit.
- `nfp-conflict-of-interest`: pass "Conflicts of interest are covered." (quoting `COI`); warning "There is no conflict-of-interest declaration."
- `drafting-act-names`: the fixes of every `WRONG_NAMES` pattern found, joined by a space, as the detail.
- `drafting-severability`: "The severability clause says \"rendered only to\", which does not make sense; it should say the invalidity is limited to that clause."

### 13.9 Contract type checklists (`checklists.ts`)

`CHECKLIST_RULES`, appended last: section 10 of the legal review approach, what each kind of contract should cover, checked as wording. One rule per checklist, law `CHECKLIST` "Contract type checklist", rule severity `important`, reference "Legal review approach, section 10: what each kind of contract should cover", recommendation "Add the missing terms, or confirm they are covered elsewhere (an annexure or a master agreement).", `checks` = `Looks for: ${labels joined by "; "}. Important when an essential item is missing, drafting otherwise.` Items, essential flags and exact patterns are in `K.reviewApproach.checklists` (`items[].pattern` is the regex source, flag `i`; `customTest` marks an item tested as below; `onlyWhenRelevant` an item with a condition).

Evaluation: `missing` = the items whose condition (if any) holds and that are not covered. An item is covered when its custom test passes, else when `doc.has(pattern)`; an item with neither counts as covered. None missing → pass `Covers everything on the ${title with / checklist.*$/ removed, lower-cased} checklist.` (so "nda", "service, vendor or consultancy", "lease", "grant or csr", "grant or partnership", "mou", "employment or fellowship"). Otherwise warning `Not found: ${missing labels joined by "; "}.` + (` Essential: ${missing essential labels joined by "; "}.` when any), severity `important` when an essential item is missing, else `drafting`. No quote.

| Rule | Applies when | Items (* = essential; [condition]) |
| --- | --- | --- |
| `checklist-nda` "NDA checklist" | type `nda` | one-way or mutual*; the recipient itself bound, not only its representatives*; the standard exclusions*; a process for compelled disclosure; return or destruction of information; survival after termination*; a carve-out for interim relief |
| `checklist-service` "Service, vendor or consultancy checklist" | type `service` or `consultancy` | the scope in an annexure we control*; acceptance of deliverables*; a GST invoice and TDS (custom); KPIs with stated deductions; sub-contracting; personnel and Labour Code compliance [personnel wording]; data processing terms [`personalData`]; assignment of IP in the work*; insurance; a right of set-off |
| `checklist-lease` "Lease checklist (we are the lessee)" | type `lease` and role `lessee` or unknown | registration and stamp duty*; the lessor's title*; a mortgage NOC or no encumbrance; the permitted use; a lock-in that binds the lessor too*; quiet enjoyment; interest on a late deposit refund; repairs, with our right to repair and deduct; GST (reverse charge) and TDS on rent (custom); rent abatement if the premises cannot be used; a schedule of fixtures |
| `checklist-grant-receiving` "Grant or CSR checklist (we receive the funds)" | type `grant`, `csr` or `donation` and role `grantee` or unknown | the use of funds*; flexibility to move budget between heads; FCRA compliance* [`foreign`]; CSR compliance* [`csr`]; reporting and utilisation certificates*; refund of unspent funds*; audit rights; branding; termination and wind-down; IP and data in programme outputs |
| `checklist-grant-giving` "Grant or partnership checklist (we give the funds)" | (role `grantor` and type `grant`, `csr`, `mou`, `donation`, `incubation` or `partnership`) or type `partnership` whatever the role | due diligence of the partner*; FCRA transfer restrictions (or domestic funds); flow-down of donor terms; tranches tied to milestones*; reporting*; recovery of misused funds*; safeguarding [`children`] |
| `checklist-mou` "MoU checklist" | type `mou` | whether it is intended to be binding*; which clauses bind even if the rest does not* [`NON_BINDING`]; no financial commitments hidden in a non-binding MoU* (custom) |
| `checklist-employment` "Employment or fellowship checklist" | type `employment` | consistency with our HR policy; no post-employment non-compete* (custom); IP and confidentiality* (custom); Labour Code compliance; the notice period*; benefits |

Conditions and custom tests:

```js
NON_BINDING = /non-?binding|not (?:be )?legally binding|does not create (?:any )?(?:legally binding|legal) (?:obligations|relationship|rights)|not intended to (?:create|be) (?:a )?legally/i
// checklist-service
"personnel and Labour Code compliance" only when doc.has(/personnel|manpower|staff (?:deployed|engaged)|drivers?|security guards?|housekeeping|deployed/i)
"data processing terms" only when ctx.personalData
"a GST invoice and TDS": doc.has(/\bgst\b|goods and services tax|tax invoice/i) && doc.has(/\btds\b|deduct\w* (?:tax )?at source|tax deducted at source|withholding tax/i)
// checklist-lease
"GST (reverse charge) and TDS on rent": doc.has(/\bgst\b|goods and services tax|reverse charge|\brcm\b/i) && doc.has(/\btds\b|tax deducted at source|deduct\w* (?:tax )?at source/i)
// checklist-grant-receiving
"FCRA compliance" only when ctx.foreign; "CSR compliance" only when ctx.csr (always set for type csr, 13.2)
// checklist-grant-giving
"safeguarding" only when ctx.children
// checklist-mou
"which clauses bind …" only when doc.has(NON_BINDING)
"no financial commitments hidden …": !(doc.has(NON_BINDING) && doc.has(/(?:shall|will|agrees? to|undertakes? to) (?:pay|disburse|contribute|fund|reimburse|bear (?:the )?(?:costs?|expenses?) of)/i))
// checklist-employment
"no post-employment non-compete": !doc.has(/non-?compete|shall not[^.;]{0,80}(?:join|work (?:for|with)|be employed|engage)[^.;]{0,120}(?:after|following|post)[^.;]{0,40}(?:termination|cessation|leaving|employment|engagement)/i)
"IP and confidentiality": doc.has(/intellectual property|copyright|work product|inventions?/i) && doc.has(/confidential/i)
```

---

## 14. Key terms, amounts and contract facts

This section also covers the contract register (14.4, 14.5) and the whole-document checks (14.6), which run after the facts.

### 14.1 Amounts (`src/lib/text/amounts.ts`)

```js
CURRENCY = /(₹|rs\.?|inr|rupees|usd|us\$|\$|eur|€|gbp|£)\s*([\d,]+(?:\.\d+)?)\s*(lakhs?|lacs?|crores?|cr\.?|million|mn|thousand)?|([\d,]+(?:\.\d+)?)\s*(lakhs?|lacs?|crores?|million)?\s*(?:indian )?(rupees|inr|usd|dollars|euros?)/gi
MULT = { lakh: 1e5, lac: 1e5, crore: 1e7, cr: 1e7, million: 1e6, mn: 1e6, thousand: 1e3 }
```

`findAmounts(doc)`: `doc.findAll(CURRENCY, 200)`. For each match: symbol = group 1 or 6; number = group 2 or 4 with commas removed; unit = group 3 or 5, lower-cased, one trailing `s` or `.` removed. Skip if there is no symbol, the number is not finite, or it is 0. `value = number * (MULT[unit] ?? 1)`; skip if `value < 100` (section numbers, percentages). Currency: `₹ rs inr rupees` → INR; `usd us$ $ dollars` → USD; `eur € euro euros` → EUR; anything else (`gbp`, `£`) → GBP (the symbol is lower-cased with the first `.` removed first). `display` = `formatInr(value)` for INR, else `${currency} ${value.toLocaleString("en-US")}`.

`formatInr(v)`: `>= 1e7` → `₹${(v/1e7).toFixed(v % 1e7 ? 2 : 0)} crore`; `>= 1e5` → `₹${(v/1e5).toFixed(v % 1e5 ? 2 : 0)} lakh`; else `₹` + `v.toLocaleString("en-IN")` (Indian digit grouping).

### 14.2 Key terms (`extractKeyTerms`, `src/lib/checks/keyterms.ts`)

In this order, each with the quote and page of its match:

1. **Parties** (`findParties`): `doc.findAll(/hereinafter (?:jointly |collectively )?(?:referred to as|called)\s*(?:the\s+)?["“'‘]?([A-Za-z/&.\- ]{2,40})["”'’]?/gi, 8)`. For each: `role` = group 1 cleaned (`clean` = collapse, strip leading `[\s,:;"“”'(]+` and trailing `[\s,:;"“”')]+`) with a leading `the ` removed. Skip if `role` matches `NOT_A_PARTY = /\b(date|project|programme|program|agreement|mou|moa|term|period|grant|fund|funds|budget|purpose|events?|default|services?|deliverables?|work|scheme|amount|contribution|assets?|premises|parties)\b/i` unless it contains `first` or `second`. Look at the 500 characters of `full` before the match; cut from the last of: "between" (case-insensitive), "AND" (case-sensitive), "\nand", " and\n", "\nand\n" (case-insensitive); strip a leading `between`/`and` with an optional colon. `organisationIn(window)`: collapse whitespace, run `ORG` and `ORG_CAPS` (below), take the earlier match, strip leading debris `/^(?:(?:[A-Za-z]{1,2}|the|and|of)\s+)+/i`. Skip if none or already listed. Label: `role` in title case if shorter than 30 characters, else `Party`. At most 4 parties.
   ```js
   ORG      = /\b((?:[A-Z][A-Za-z&.'’-]*|of|for|and|the|de)(?:\s+(?:[A-Z][A-Za-z&.'’-]*|of|for|and|the|de)){0,9}\s+(?:Private\s+Limited|Pvt\.?\s+Ltd\.?|Limited|Ltd\.?|LLP|Foundation|Trust|Society|Bank(?:\s+of\s+[A-Z][A-Za-z]+)*|Company|Corporation|Institute|University|Association|Council|Authority|Ministry(?:\s+of\s+[A-Z][A-Za-z ]+)?|Mission|Federation|Fund|Inc\.?))\b/
   ORG_CAPS = /\b([A-Z][A-Z&.'’-]+(?:\s+(?:[A-Z][A-Z&.'’-]+|OF|FOR|AND|THE)){0,9}\s+(?:PRIVATE\s+LIMITED|LIMITED|LTD\.?|LLP|FOUNDATION|TRUST|SOCIETY|BANK(?:\s+OF\s+[A-Z]+)*|COMPANY|CORPORATION|INSTITUTE|UNIVERSITY|ASSOCIATION|COUNCIL|AUTHORITY|FUND))\b/
   ```
   (Both case-sensitive.)
2. **Date**: `DATE` (below) after `(?:dated|made (?:on|this)|entered into (?:on|this)|executed (?:on|this)|effective (?:date|from|as of)[^.\d]{0,30}|commenc\w* (?:on|from))[^.\d]{0,25}`, flag `i`; value = cleaned date.
   ```js
   MONTH = (?:January|February|March|April|May|June|July|August|September|October|November|December|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sept?|Oct|Nov|Dec)\.?
   DATE  = (\d{1,2}(?:st|nd|rd|th)?\s+(?:day of\s+)?MONTH,?\s+\d{4}|MONTH\s+\d{1,2}(?:st|nd|rd|th)?,?\s+\d{4}|\d{1,2}[./-]\d{1,2}[./-]\d{2,4})
   ```
3. **Term**: `/(?:period|term|duration|tenure) of\s+((?:\w+\s+)?\(?\d{0,3}\)?\s*(?:calendar )?(?:months?|years?|days))/i`; value cleaned with the first `\s*\(\d+\)` removed ("twelve (12) months" → "twelve months"). If there is no term: **Ends** from `(?:until|till|up to|ending on|expire on)\s+` + `DATE` (flag `i`).
4. **Value**: the largest INR amount → label `Value`. The largest non-INR amount → `Foreign value` if there is an INR value, else `Value`.
5. **Payments**: `In tranches` (no quote) if `findAll(/\b(?:tranche|instal+ment)s?\b/i, 50)` finds 2 or more.
6. **Notice period**: `/(\w+(?:\s*\(\d+\))?)\s+(?:calendar\s+)?days['’]?\s+(?:prior\s+|advance\s+)?(?:written\s+)?notice/i`; value `${digits} days` where digits = the number in brackets, else group 1 if all digits, else group 1 lower-cased.
7. **Governing law**: `/(?:governed by|construed in accordance with)[^.]{0,40}laws? of (?:the )?(?:republic of )?([A-Za-z ]{3,30}?)(?:[.,;]| and )/i`; value cleaned and title-cased.
8. **Disputes**: `/(?:seat|venue) of (?:the )?arbitration (?:shall be|is|will be)\s+(?:at |in )?([A-Z][A-Za-z ]{2,25})|courts? (?:at|of|in) ([A-Z][a-z]+(?: [A-Z][a-z]+)?)/` (**case-sensitive**, no `i`); value = group 1 or 2, cleaned.

### 14.3 Contract facts (`src/lib/checks/facts.ts`, `facts-detect.ts`)

Fields (`K.factFields`): `value` (rupees), `months`, `employees`, `counterparty`, plus `wording` for exception conditions.

`contractFacts(doc, keyTerms, reviewerJson, storedCounterparty)`:
- `value` = the largest INR amount (source `contract`).
- `months = monthsFrom(Term key term value)` if the Term key term exists and gives a truthy number. `monthsFrom(text)`: `/(\d{1,3}|[a-z-]+)\s*(?:\(\d+\))?\s*[- ]?(months?|years?|days?)/i`; the number is the digits or a word from {one 1, two 2, three 3, four 4, five 5, six 6, seven 7, eight 8, nine 9, ten 10, eleven 11, twelve 12, eighteen 18, twenty 20, twenty-four 24, thirty 30, thirty-six 36}; years × 12; days → `round((n / 30) * 10) / 10`.
- `counterparty` = `storedCounterparty` if set, else the first party from `findParties` whose name has no entity signal (`detectEntity(name)` is empty).
- Then every non-empty (`!== undefined`, `null`, `""`) value in the reviewer's JSON for `value`, `months`, `employees`, `counterparty` overrides, with source `reviewer`. Invalid JSON counts as none.
- `donor` and `programme` are never read from the contract or the reviewer: they come from the contract register (section 14.4), source `register`.

### 14.4 Contract register (`src/lib/register/match.ts`, `src/lib/checks/register.ts`)

The register is the team's record of a programme's contracts (`RegisterEntry`, see `data-model.md`). Constants: `K.contractRegister`. Entity values in the CSV are read by `parseEntity` (lower-cased, trimmed): a key as it is (a legacy `aic` → `delta`); else `ntpl` for `/\bntpl\b|nudge technologies/`; else `usa` for `/nudge foundation,? \(?(?:usa|inc)/`; else `nudge` for `/\bnlf\b|nudge/`; else `delta` for `/\baic\b|ncore|delta/`; else `spark` for `/spark/`; else empty.

**Names.** `tokens(text)`: words matching `/[A-Za-z0-9]+(?:['’][A-Za-z]+)?/` with their offsets, lower-cased, apostrophes removed (`Kestrel's` → `kestrels`); a full stop followed by whitespace or the end, and any of `; : ! ? ( ) [ ] " “ ”`, insert a break so a name never spans two sentences. A word is *generic* if it is a stop word (`K.contractRegister.nameMatching.stopWords`) or the same word as one of the generic words (`foundation`, `trust`, `private`, `limited`, ...). `sameWord(a, b)`: equal, or both at least 6 letters and at most one edit apart (insert, delete, substitute, or swap of neighbouring letters), so slips such as `Foundaion` and `Lerning` still match. `nameCore(name)`: the non-generic words. A record's names: the counterparty with any bracketed part removed, each bracketed part, and each alias. Rows for the same counterparty share `groupKey` = the core of the first name, joined by spaces.

**Finding a name** (`locateName`): the first position where the core words occur in order, generic words between them skipped, no break between them; the match then takes in following generic words other than stop words (`Foundation`, `Pvt`). It counts in running text only if it *looks like a name*: every word of the matched text longer than two letters, other than stop words, starts with a capital or digit; and a one-word core shorter than 5 letters needs a generic word after it (`MOSS FOUNDATION`, not `Moss`). For a donor (below) the one-word rule is waived.

**Matching** (`matchRegister(doc.flat, records, {counterparty, entity})`): for each record and each of its names: if the counterparty fact is the same name (same core length, `sameWord` word by word), it wins outright (`how: "counterparty"`); otherwise the earliest name found in the text that looks like a name wins (`how: "text"`). The rows are every record with the winner's `groupKey`; the record is the row whose entity equals the contract's, else the first `active` row, else the first row. No match: no register output and no findings.

**Checks** (all `confirm` when they do not pass: the register is a fact the tool cannot verify; `check: "business"`, `category: "Contract register"`, `reference` = `"<source>, <asOf>"`, quote and page = the matched name when found in the text):

| id / ruleKey | When | Status / severity |
| --- | --- | --- |
| `register-entity` / `register:entity` | the record has an entity, the contract has an entity, and no row for the counterparty has the contract's entity | warning / confirm |
| `register-nature` / `register:nature` | the record's nature lists contract types (`K.contractRegister.natures[nature].types`) and the review's type is not among them | warning / confirm |
| `register-donor` / `register:donor` | the record has a donor and its nature is `subgrant` or `grant`: pass ("Names the donor, X", quoting the sentence) when the donor's name is found and looks like a name, else warning | pass / info, or warning / confirm |

**Context** (`ReviewResult.register`): the record, the matched name, `how`, quote and page, all rows for the counterparty, the number of rows with the same `programme`, and `inRepository`: repository documents for which `documentMatches(row, doc)` holds for any of the rows. `documentMatches`: the row's `contractFile` ends in a 3 or 4 letter extension and equals the document's file name (case-insensitive, a ` (1)` before the extension ignored); or the document's counterparty is the same name; or a name is found, looking like a name, in the document's title plus its first 8,000 characters.

The Register page links each row to stored documents the same way, using only documents whose entity is empty, the row's entity is empty, or both are equal.

### 14.5 Contract type from the register (`typeFromRegister`, `src/lib/register/type.ts`)

Runs in `run.ts` (and in `scripts/spec.ts` for fixtures without a `contractType`) after the type is chosen as in section 2.1 and before the engine. It applies only when nobody has confirmed the type: no `opts.contractType`, and no `TrainingExample` with `kind = "contract_type"` and `sourceId` = the document's id (for a fixture: no `contractType`). Then, with `scores = contractTypeScores(fullText)` (the per-type scores of section 5.2, before sorting):

1. Skip if `detected.learned`, the register is empty, or the highest score is at least 20 (`K.contractRegister.typeGuidance.sureScore`): a title phrase (20 or 40) or the CSR override (35) means detection is sure; keyword counts alone never exceed the generic cap of 12.
2. `match = matchRegister(DocText(pages).flat, register, {counterparty, entity})` (section 14.4), where `counterparty` is the reviewer's `factsJson.counterparty` if a non-empty string, else `Document.counterparty`. Skip if no match.
3. `allowed = K.contractRegister.natures[match.record.nature].types`. Skip if empty or it already contains the current type.
4. The new type is the allowed type with the highest score; ties go to the earlier type in `allowed` (the nature's most usual form first: a sub-grant becomes a grant, a service row a service contract).

The result `{type, nature, natureLabel, counterparty, detected}` (`detected` = detection's type) is set as `detected.fromRegister`, and the review uses `type`; `run.ts` stores it on the document like any other change of type. It is not a training example. Because the decision is re-taken on every run, editing the register row's nature changes the type on the next re-run, and picking a type by hand (a training example) stops it for good.

### 14.6 Whole-document checks (`runDocumentCheck`, `src/lib/checks/document.ts`)

Step 3 of the team's legal review approach: many problems sit not in one clause but in how clauses fit together. Runs after the register check (section 2.2, step 6b) with `{doc, segments, counterparty, donor, register, matchedRecord}`; its findings join the boilerplate findings. Every finding has `check: "boilerplate"`, `category: "Document as a whole"` and an id `doc-<key>`. Rule keys are `doc:<check>`: for the repeatable checks the id carries a suffix (the term, clause number or annexure) but the rule key does not, so feedback on one counts for all. The list with titles, severities and plain-words conditions is `K.reviewApproach.documentChecks` (`DOCUMENT_CHECKS`).

| Check | Id | Rule key | Status / severity |
| --- | --- | --- | --- |
| Term defined twice | `doc-defined-twice-<slug(term)>` | `doc:defined-twice` | warning / important |
| Defined term used but never defined | `doc-undefined-<slug(term)>` | `doc:undefined` | warning / important |
| One party called by two names | `doc-mixed-names-<slug(names joined by -)>` | `doc:mixed-names` | warning / drafting |
| Reference to a clause that does not exist | `doc-cross-reference-<ref with . as ->` | `doc:cross-reference` | issue / important |
| Conflicting termination rights | `doc-conflict-termination` | `doc:conflict-termination` | warning / important |
| Conflicting publicity terms | `doc-conflict-publicity` | `doc:conflict-publicity` | warning / important |
| Same clause in two places | `doc-duplicate-<slug(heading)>` | `doc:duplicate` | warning / important |
| Annexure numbered two ways | `doc-annexure-numbering-<slug(key)>` | `doc:annexure-numbering` | warning / drafting |
| Annexure referred to but not attached | `doc-annexure-missing-<slug(key)>` | `doc:annexure-missing` | warning / important |
| Annexure attached but never referred to | `doc-annexure-unreferred-<slug(key)>` | `doc:annexure-unreferred` | warning / drafting |
| Annexure prevails over the agreement | `doc-precedence` | `doc:precedence` | warning / critical |
| Blanks left to fill | `doc-placeholders` | `doc:placeholders` | issue / important |
| Nothing survives termination | `doc-survival` | `doc:survival` | issue / important |
| Some lasting terms do not survive | `doc-survival` | `doc:survival` | warning / drafting |
| "and" or "or" on the wrong item of a list | `doc-list-connectors` | `doc:list-connectors` | warning / drafting |
| Name from another agreement | `doc-carried-over-<slug(groupKey), first 40 characters>` | `doc:carried-over` | warning / critical |

`slug(t)` = lower-cased, runs of characters other than `a-z0-9` → `-`, leading and trailing `-` removed. `cap(t)` upper-cases the first character. `at(i)` = `doc.sentenceAt(i)` (quote and page). Findings come out in the order of the sections below.

**Defined terms.** `definedTerms(doc.flat)` collects definitions, case-insensitively merged under the first spelling seen (term whitespace collapsed, kept only if 2 to 50 characters long). First every "means" definition, then every inline one (so the list is not in document order):

```js
// "X" means …: body = group 2, lower-cased, non-alphanumerics → space, trimmed, first 80 characters
MEANS  = /["“]([A-Z][A-Za-z0-9 '’&/-]{1,50})["”]\s*(?:shall\s+)?(?:means?|has the meaning|shall have the meaning|refers to|includes?)\b([^;\n."“]{0,160})/g
// hereinafter referred to as "X", ("X"): body = the 120 characters before the match, normalised the same way, last 60 characters
INLINE = /(?:referred to as|called)\s+(?:the\s+)?["“]([A-Z][A-Za-z0-9 '’&/-]{1,50})["”]|\(\s*(?:the\s+)?["“]([A-Z][A-Za-z0-9 '’&/-]{1,50})["”]\s*\)/g
```

- *Defined twice*: a term with more than one definition, at least one of them a "means" definition, and more than one distinct body. Quote: `at` the second definition in the list. Title `"${term}" is defined twice`; detail `"${term}" is defined in ${n} places. Check that they say the same thing, and keep one definition.`
- *Never defined*: for each of `COMMON_TERMS` (Services, Fees, Deliverables, Confidential Information, Effective Date, Execution Date, Commencement Date, Project, Programme, Premises, Purpose, Representatives, Applicable Law, Budget, Grant, Scope of Work, Intellectual Property, Personal Data, Affiliates, Work Product, Licence Fee, Security Deposit, Lock-in Period), in that order: skip if defined (case-insensitive) or if `flat` matches `\b${term}\s+(?:shall\s+)?(?:means?|has the meaning|includes?|refers to)\b` (case-sensitive: defined without quotes). `uses` = case-sensitive matches of `\b(?:the|such|any|all|of|said|these|those)\s+${term}\b`; flag when there are at least 2, quoting `at` the first. Title `"${term}" is used as a defined term but never defined`; detail `"${term}" is capitalised ${n} times as if defined, but the contract does not say what it means.`
- *Two names for one party*: groups `ROLE_SYNONYMS` = [Vendor, Service Provider, Supplier, Contractor, Consultant], [Client, Customer, Service Recipient], [Lessor, Licensor, Landlord], [Lessee, Licensee, Tenant], [Grantor, Donor, Funder], [Grantee, Implementing Agency, Implementation Partner]. `used` = the group's names with at least 2 case-sensitive matches of `\bthe\s+${name}\b`. Flag when `used` has 2 or more names and at most one of them is a defined term. Quote: `at` the first `the ${used[1]}`. Title `"${used[0]}" and "${used[1]}" both used`; detail names every used name joined by " and ".

**Cross-references.** `numbers` = every clause number that starts a line of `doc.full`: `/(?:^|\n)[ \t]*(?:clause[ \t]+|article[ \t]+)?(\d{1,2}(?:\.\d{1,2}){0,3})[.)]?[ \t]+(?=\S)/gi`. For each reference in `flat`, `/\b(?:clause|clauses|article|para(?:graph)?|section|sub-clause)\s+(\d{1,2}(?:\.\d{1,2}){0,3})(?![\d.]*\d)(?![A-Za-z])/gi`, skip it when the 90 characters after it:
- match `/^\s*(?:\([^)]{1,6}\)\s*)*(?:of|under|read with)\s+(?!this\b|these\b|the (?:agreement|contract|deed|mou|memorandum of understanding)\b)/i` (a statute: "section 11 of the Arbitration Act"), or
- match `/^\s*(?:\([^)]{1,6}\)\s*)*compan/i` ("section 8 company").

Also skip it when fewer than 3 numbers in `numbers` have the same depth (the contract does not number at that level), or when its parent (all but the last part) is not in `numbers`. A reference not in `numbers` is recorded once, at its first position. The first 5 recorded each give an issue: title `Reference to clause ${ref}, which does not exist`, detail `The contract refers to clause ${ref}, but its numbering has no clause ${ref}.`

**Conflicting clauses.**
- Termination: `either = find(/\b(?:either|each|both)\s+part(?:y|ies)\s+(?:may|shall be entitled to|can|shall have the right to)\s+terminate/i)` and `none = find(/(?:shall|will) (?:have|has) no right to terminate|(?:shall|will) not be entitled to terminate|only (?:the )?[A-Z][A-Za-z]+(?: [A-Z][A-Za-z]+)? (?:may|shall be entitled to|has the right to|shall have the right to) terminate/)` (case-sensitive). Both found → quote `either`; detail `One clause lets either party terminate, but another says: "${excerpt(none.quote, 160)}"`.
- Publicity: `consent = find(/(?:publicity|publici[sz]e|press release|announcement|use (?:of )?(?:the|its|their|each other'?s?) (?:name|logo|trade ?marks?))[^.]{0,160}prior (?:written )?(?:consent|approval) of (?:both|each|the other|all)|prior (?:written )?(?:consent|approval) of (?:both|each|the other|all) part(?:y|ies)[^.]{0,160}(?:publicity|publici[sz]e|press|announcement|name|logo)/i)` and `free = find(/may (?:publish|publici[sz]e|use|disclose|share)[^.]{0,160}without (?:the )?(?:need for |requiring )?(?:any )?(?:prior )?(?:written )?(?:consent|approval|permission)/i)`. Both → quote `consent`; detail `One clause needs consent before publicity, but another lets a party publish without it: "${excerpt(free.quote, 160)}"`.

**Same clause twice.** For each segment (section 7): `h` = the heading lower-cased, a leading number or list marker removed (`/^(?:\d+(?:\.\d+)*\.?|\(?[a-z]\)|[ivx]+[.)])\s+/`), characters other than `a-z` and space → space, collapsed, trimmed. Left out: headings ending in `…` or `...` or longer than 8 words (an untitled clause's first words), `h` shorter than 5 characters, `h` starting with definition(s), general, miscellaneous, recital(s), whereas, parties, schedule, annexure or note(s) (as a word), and `signatures` segments. Segments are grouped by `h`; a group of 2 or more whose texts (whitespace collapsed, trimmed) are not all the same is flagged, quoting `excerpt(second.text, 200)` on the second's page. Title `"${second.heading}" appears twice`; detail `Two clauses headed "${second.heading}" say different things (pages ${pages joined by " and "}).`

**Annexures.** Keys are `<word> <ID>`: the word lower-cased (`annex` → `annexure`), the id upper-cased.
- *Attached*: headings in `doc.full`, `/(?:^|\n)[ \t]*(annexure|annex|schedule|appendix|exhibit|attachment)[ \t:.\-–—]*([A-Z]|[IVX]{1,4}|\d{1,2})\b[^\n]{0,80}(?=\n|$)/gi`, first position of each key (the offset of the word, in `full`).
- *Referred*: every `/\b(annexure|annex|schedule|appendix|exhibit|attachment)[\s:\-–—]*([A-Z]|[IVX]{1,4}|\d{1,2})\b/gi` in `flat`, first position of each key, except: the next 80 characters match `/^\s*(?:to|of|under)\s+(?:the\s+)?[A-Z][^.]{0,60}?\b(?:Act|Rules|Code)\b/` (case-sensitive: "Schedule VII to the Companies Act"); the id is a single lower-case letter ("schedule a meeting"); the key is `schedule VII` and `doc.has(/companies act|\bcsr\b/i)`; or the position equals the key's attached position (its own heading).
- *Numbered two ways*: the twin of `annexure 1` is `annexure I` and back (`ROMAN` = "", I, II … X; digits 1 to 10 only; letters have none).
- For each referred key not attached, in order: if its twin is attached → numbering finding `at` the reference (title `${cap(key)} is attached as ${cap(twin)}`; detail `The contract refers to ${cap(key)}, but the annexure is headed ${cap(twin)}. Use one numbering style throughout.`), and the twin counts as referred. Otherwise, if nothing is attached at all and more than 4 keys are referred, stop (the annexures are kept as separate files); else a missing finding `at` the reference: title `${cap(key)} is referred to but not attached`, detail `The contract refers to ${cap(key)}, but it is not in this document.`
- For each attached key neither referred nor a twin: an unreferred finding quoting `sentenceAt(min(flat.length - 1, max(0, position)))`: title `${cap(key)} is attached but never referred to`, detail `${cap(key)} is attached, but the agreement never says what it is for.`
- *Precedence*: `p = find(/(?:conflict|inconsisten|discrepanc|repugnan)[^.]{0,240}?\b(?:the (?:terms|provisions) of (?:the |any )?)?(annexures?|schedules?|appendi(?:x|ces)|exhibits?|statement of work|sow|proposal|purchase order|work order|quotation|terms and conditions of the [a-z ]{3,30})\b[^.;]{0,80}?(?:shall|will) (?:prevail|take precedence|govern|override)/i)`. `winner` = the last match, within `p`'s matched text, of `/\b(agreement|contract|annexures?|schedules?|appendi(?:x|ces)|exhibits?|statement of work|sow|proposal|purchase order|work order|quotation|terms and conditions of the [a-z ]{3,30})\b/gi`. Flagged when `winner` is neither "agreement" nor "contract", quoting `p`. Title `The ${winner lower-cased} prevails over the agreement`; detail `If they conflict, the ${winner lower-cased} wins over the main agreement. If the counterparty drafted it, it can override our protections.`

**Blanks.** Every match in `flat` of

```js
BLANK = /\[\s*(?:●|•|\.{2,}|…|_+|x{2,}|tbd|tbc|insert[^\]]{0,60}|add[^\]]{0,60}|[A-Z][A-Z0-9 ,.\/&'’()-]{2,60}|●[^\]]{0,60})\s*\]|<<[^>]{1,60}>>|\{\{[^}]{1,60}\}\}|_{4,}|\bX{2,}\b|\bTB[DC]\b|\.{8,}/g
```

except, when `flat` has a roman clause number `/\b(?:XI|XII|XIII|XIV|XV|XVI|XVII|XVIII|XIX)\b/` (case-sensitive), a match that is `XX` or `XXX` (clause twenty). Any left → one issue `at` the first: title `${n} blank(s) left to fill`; detail `Blanks found: ` + up to 10 distinct blanks (each trimmed and cut to 40 characters, quoted, joined by ", ") + (` (${n} in all)` when the total count, duplicates included, exceeds the number shown) + `. Fill each one before signing, and check it measures the right thing.`

**Survival.** `lasting` = which of confidentiality (segment type `confidentiality`), intellectual property (`ip`), indemnity (`indemnity`) and data protection (`data_protection`) the contract has a segment for (a passing mention is not enough). Nothing if `lasting` is empty. Otherwise `survival = doc.findAll(/surviv(?:e|es|al|ing)|notwithstanding (?:the )?(?:expiry|termination)|(?:continue|remain) (?:in (?:full )?force|binding|to apply|in effect|to bind)[^.]{0,60}(?:after|beyond|following|notwithstanding) (?:the )?(?:expiry|termination|end)/i, 6)`.
- None → issue, no quote: title "Nothing is said to survive termination"; detail `The contract has ${labels joined by ", "} terms, but does not say any of them continue after it ends.`
- Else `text` = the hits' quotes joined; clause numbers listed in it (`/\b(?:[Cc]lauses?|[Aa]rticles?|[Ss]ections?|CLAUSES?|ARTICLES?)\s+((?:(?:\d{1,2}(?:\.\d{1,2})*|[IVX]{1,5})\b(?:\s*(?:,|and|&|to)\s*)?)+)/g`, each list split on `,`, `and`, `&`, `to`) are turned into their headings (`headingOf`: the rest of the line after that number at the start of a line of `full`, 2 to 80 characters). A topic is covered when `text` plus those headings matches its pattern: confidentiality `/confidential/i`, intellectual property `/intellectual property|\bip\b|ownership/i`, indemnity `/indemn/i`, data protection `/data|privacy/i`. If `text` holds a digit or a roman numeral but no heading could be read, every topic counts as covered (benefit of the doubt). Topics not covered → warning quoting the first survival hit: title `${cap(labels joined by ", ")} not said to survive`; detail `The survival clause does not cover ${labels}, which the contract contains.`

**List connectors.** `doc.full` is read line by line: a line matching `/^\s*\(?(?:[a-z]|[ivx]{1,4})\)\s+\S/` (case-sensitive) starts a list item; a blank line ends the list; any other line continues the last item. In a list of 3 or more items, every item other than the second last that ends with `/;\s*(?:and|or)\s*$/i` is a slip. Any slip → one warning: title `"and" or "or" on the wrong item of a list`; detail `In ${a list | N lists}, "; and" or "; or" ends an item that is not the second last, e.g. "${excerpt(first slip, 120)}".` (N counts slips, not lists). Quote: `sentenceAt` the position in `flat` of the first slip's first 40 characters (whitespace collapsed), when found.

**Names from another agreement.** For each register row in order, once per `groupKey`, skipping the matched record's group (section 14.4): skip the row if any of its names is `mentions`-found in the counterparty fact or the donor fact, or if the row's donor occurs (lower-cased substring) in the contract. Otherwise take the first of its names that `mentions` finds in `flat` (capitalised, as for a donor). It counts only where a party or signatory is named: in the first 9,000 characters or the last 3,000; and not in a sentence that gives examples (`/such as|including|e\.g\.|for example/i`) or has 4 or more commas. Each counts as a warning quoting `sentenceAt` the name: title `Names ${row.counterparty}, the counterparty of another agreement`; detail `The contract names ${row.counterparty}, who the register lists for another agreement` + (` (${programme})` when set) + `. If the name is left over from an earlier agreement, replace it. If it belongs here, ignore this point.`; recommendation "Check every party name, signatory, amount and date against this deal before signing." At most 3.

Recommendations are fixed strings in `document.ts`, interpolating the term, names or annexure where relevant.

---

## 15. Business rules

`src/lib/checks/business.ts`, `business-kinds.ts` (`K.businessRuleKinds`). Rules are data (`BusinessRule` table): `name`, `description`, `kind`, `pattern`, `threshold`, `severity`, `guidance`, `appliesTo` (`;`-separated contract types), `entities` (`;`-separated), `exceptions` (JSON conditions), `enabled`.

Starter rules (`K.starterBusinessRules`) are inserted once, the first time any review runs (`ensureStarterRules`, guarded by a `Meta` row `starter-business-rules`).

For each rule in order:
1. Skip if not `enabled` or not applicable: `appliesTo` empty or includes the type, **and** `entities` empty or (the review has an entity and it is listed). Otherwise `rulesRun++` (even for an unknown `kind`).
2. **Exceptions** (`evaluateExceptions(parseConditions(exceptions), facts, doc.full)`). Conditions are `{field, op, value}`; `cleanConditions` keeps at most 10 valid ones, forces `op` to `lt`/`gt` (default `lt`) for numeric fields and `contains` for `counterparty`/`wording`, and strips `,`, `₹` and spaces from numbers. Evaluated in order; the first that holds excuses the rule:
   - `wording`: the contract text (collapsed, lower-cased) contains the value (lower-cased, collapsed).
   - `counterparty`: if the fact is unknown, the condition is noted as unknown; else excused when the counterparty name contains the value (case-insensitive).
   - numeric (`value`, `months`, `employees`): unknown fact → noted; else excused when `actual < limit` (`lt`) or `actual > limit` (`gt`).
   - Excused → one `pass` finding, detail `Not applied: ${reason}.` where the reason is e.g. "contract value is ₹1.50 lakh, below ₹2 lakh", "the counterparty has 8 employees, fewer than 10", or "the contract says "…"".
3. Common finding fields: `id: biz-${rule.id}`, `ruleKey: biz:${rule.id}`, `check: business`, `category: "Business rule"`, `title: rule.name`. A **pass** has `info` severity and no recommendation. A **flag** is an `issue` with the rule's severity (read with `normSeverity`, section 17.4, so a rule saved under the old scale still works) and `recommendation = guidance` (if any). If some exception could not be checked, a flag's detail gets a full stop if it has none, then ` This rule does not apply when ${unknown conditions joined by ", or when "}: add that under Contract facts on the Overview to check.`
4. By kind (phrases are `pattern` split on `;`, trimmed, lower-cased, empties dropped; each is regex-escaped and searched with `doc.find(..., "i")`, a plain substring match):
   - `REQUIRE_PHRASE`: the first phrase found → pass "Required wording is present." with its quote; none → flag with `description` or `None of these appear: ${pattern}`.
   - `FORBID_PHRASE`: the first phrase found → flag with `description` or `Contains "${matched text}".`, quoted; none → pass "None of the restricted wording appears."
   - `REQUIRE_CLAUSE`: `pattern` is a clause type key; the first segment whose `types` include it → pass `${clause label} clause found.` with quote `segment.text.slice(0, 200)` (raw, not collapsed) and page; none → flag with `description` or `No ${lowerLabel(clause label)} clause.`
   - `MAX_DAYS`: `limit = threshold ?? 0`; `doc.findAll(/(\d{1,3})\s*(?:\([a-z\s-]+\)\s*)?(?:calendar |working |business )?days/i, 100)` keeping matches whose number is `> limit` and (no phrases, or the match's sentence quote, lower-cased, contains any phrase). First such → flag `${n} days, above the ${limit}-day limit.` + ` ${description}` if any; none → pass `No timelines above ${limit} days.`
   - `MAX_AMOUNT`: `limit = threshold ?? 0`; INR amounts `> limit`, largest first → flag `${display} is above ${formatInr(limit)}.` + ` ${description}`; none → pass `No amounts above ${formatInr(limit)}.`

---

## 16. Calibration from feedback

`src/lib/learning/calibration.ts`. Thresholds: `K.thresholds.calibration`.

### 16.1 Votes and overrides

- Each `FindingFeedback` row has `ruleKey`, `contractType` (the review's type), `verdict` (`useful` or `not_relevant`; anything other than `useful` counts as not relevant) and `weight` (2 when the voter's role is `legal`, else 1).
- `votes[ruleKey|type]` and `votes[ruleKey|*]` = sums of weights per verdict.
- `RuleOverride` rows give `mode` `on`/`off` per `ruleKey|type` (type may be `*`).

### 16.2 Decision (`decide(cal, ruleKey, type)`)

1. `override` = the override for `ruleKey|type`, else for `ruleKey|*`.
2. `useType` = (type votes total `>= 2`) or (all-type votes total `< 5`). `votes` = type votes if `useType`, else all-type votes; `scope` accordingly.
3. `override == off` → muted. `override == on` → no effect.
4. `p = (useful + 1) / (useful + notRelevant + 2)` (Laplace).
5. In order: `notRelevant >= 3 && p <= 0.25` → muted; else `notRelevant >= 2 && p <= 0.45` → downgraded; else `useful >= 3 && p >= 0.8` → promoted; else none.

### 16.3 Applying it (`applyCalibration(findings, type, cal)`)

- `pass` findings are never changed.
- The rule key is `finding.ruleKey`, or for old findings `ruleKeyOf`: `legal-x` → `legal:x`, `biz-x` → `biz:x`, else `${check}:${slug(category + " " + title)}` cut to 80 characters.
- `muted` → `learning = {effect: "muted", reason, originalSeverity}`; severity unchanged. Muted findings stay in the list (never deleted) but are excluded from the risk score and from the rule summary's counts.
- Calibration moves severities only along `SEVERITY_LADDER` = `critical > important > drafting` (`K.severities.feedbackLadder`); `confirm` and `info` never move.
- `downgraded` → one step down the ladder (`critical` → `important`, `important` → `drafting`); no change, and no `learning`, if it is already `drafting`, `confirm` or `info`.
- `promoted` → only a `drafting` finding moves, one step up to `important`, with `learning`; every other severity is unchanged (only a rule can call something critical).
- `reason` (`explain`): `where` = `for ${lowerLabel(type label)}s` when the scope is the type (and type is not `*`), else `across all contract types`. Off override: `Switched off by your team ${where}.` (where only for type scope). Promoted: `${useful} of ${total} reviews marked this useful ${where}.` Otherwise: `${notRelevant} of ${total} reviews marked this not relevant ${where}.`

---

## 17. Assembling the result

### 17.1 Sorting (`sortFindings`)

Stable sort by status (`issue` 0, `warning` 1, `pass` 2), then by severity in `K.severities.order` (`critical, important, drafting, confirm, info`). Ties keep insertion order: boilerplate (missing, per clause, one-sided), custom, whole-document (section 14.6), legal (rule order), business (rule order), register. Muted findings are sorted like any other.

### 17.2 Earlier AI findings and summary

AI findings come from a separate step (`POST /api/reviews/[id]/ai`, `src/lib/ai/review.ts`; Gemini, or Claude as fallback): `id: ai-${n}`, `ruleKey: ai:${slug(category)}`, `check: ai`, `status: issue`, uncalibrated when first added. Only risks and key terms whose quote is found word for word in the contract are kept (`groundAiReview`); the number dropped is stored in `ai.discarded`. The step also replaces the summary and key terms (`summarySource = "ai"`) and sets `ai.status = "done"`. On a re-run of the same review:

- `previousAi` = the earlier result's `ai` findings, each with `learning` removed and severity restored to `learning.originalSeverity` if present, then re-calibrated.
- If the earlier `summarySource` was `ai`: keep its `summary` and `summarySource`, and its `keyTerms` if non-empty (else the new rule-based ones). Otherwise `summary = ruleSummary(...)`, `summarySource = "rules"`, fresh key terms.
- `findings = sortFindings([...calibrated rule findings, ...previousAi])`.
- `ai` = the earlier `ai` block if its status was `done`, else the input's.

### 17.3 Rule summary (`ruleSummary(type, keyTerms, unmutedFindings)`)

Only the fresh rule findings that are not muted are passed in.
1. `contractTypeLabel(type)`; if 2 or more party key terms (labels other than Date, Term, Ends, Value, Foreign value, Payments, Notice period, Governing law, Disputes): ` between ${first} and ${second}`; if a `Value` term: `, worth ${value}`; if a `Term`: `, for ${term}`, else if `Ends`: `, until ${ends}`; then `.`.
2. `issues` = findings with status `issue`; `critical` = those with severity `critical`. No issues: ` No issues were found by the automated checks; warnings are worth a read before signing.` Otherwise ` ${n} issue(s) found` + either `, ${k} of them critical (to fix before signing).` or `, none of them critical.`; then, if `topPoints(findings, 3)` (section 17.7) is not empty, ` Start with: ${their titles, each with its first letter lower-cased if it is a capital followed by a lower-case letter, joined by "; "}.` (these can include warnings, and need not be issues).

### 17.4 Risk score and band (`src/lib/review/types.ts`)

Severities (`Severity`, `src/lib/contracts/types.ts`; `K.severities`) follow the team's legal review approach. In order (`SEVERITY_ORDER`), with label (`SEVERITY_LABEL`) and meaning (`SEVERITY_MEANING`, given to the AI review):

| Severity | Label | Meaning |
| --- | --- | --- |
| `critical` | Critical | Could make the contract invalid, unenforceable or non-compliant, or expose us to significant loss. Must be fixed before signing. |
| `important` | Important | Weakens our position or creates ambiguity likely to cause a dispute. Should be fixed. |
| `drafting` | Drafting | Grammar, consistency or formatting. Fix if time permits. |
| `confirm` | Confirm | A fact the tool cannot verify. The reviewer must confirm it. |
| `info` | Note | A passed check or a note. |

`PICKABLE_SEVERITIES` = `critical, important, drafting, confirm`: what a person can choose for a business rule, a built-in rule's setting, a custom clause or a flagged miss.

**The old scale.** Until December 2026 severities were `critical, high, medium, low, info`. `LEGACY_SEVERITY` maps `high` → `important`, `medium` → `important`, `low` → `drafting`. `normSeverity(value, fallback = "important")` returns a current severity as it is, a legacy one mapped, and anything else as `fallback`. `readResult(json)` parses a stored `Review.resultJson` and normalises every finding's `severity` and `learning.originalSeverity` this way; every reader of a stored result (`run.ts`, the review and report pages, the home page, the AI step, feedback, Ask, the Learning page, Slack) goes through it. Stored rows were rewritten by migration `0014_review_severities` (see `data-model.md`).

- Weights `K.risk.weights` (`RISK_WEIGHT`): critical 25, important 8, confirm 2, drafting 1, info 0.
- `points` = Σ over findings that are not muted: the weight for an `issue`, half the weight for a `warning`, nothing for a `pass`. AI findings count.
- `score = round(100 * (1 - e^(-points / 80)))`.
- Band: `>= 50` "High risk" (clay); `>= 20` "Needs attention" (gold); else "Low risk" (moss).

### 17.5 Other fields

`checksRun = {legalRules: legal.rulesRun, businessRules: business.rulesRun, repositoryDocs: repository.length, libraryClauses: library.length}`. `detectedType`, `detectedConfidence`, `detectedLearned` come from `input.detected` (`detectedType` stays what detection said, even when the register decided the type); `typeFromRegister` is `input.detected.fromRegister` when set. `facts = {values, source}` from section 14.3. `deal` from section 17.6. `run.ts` stores `riskScore(result.findings)` and the JSON result.

### 17.6 The deal (`understandDeal`, `src/lib/review/deal.ts`)

Step 1 of the team's legal review approach (understand the deal before any clause) and its escalation list. Pure: it reads the text, the facts and the calibrated rule findings (section 2.2, step 11). `ReviewResult.deal` (`DealSummary`):

```ts
{
  entity: string;   // entityLabel(entity), or "Not set"
  role: { key: OurRole; label: string; term: string; quote?: string; page?: number; source: "contract" | "ai" } | null;
  paper: { kind: "ours" | "edited" | "theirs"; label: string; templateId?: string; templateTitle?: string; similarity?: number };
  funds: { key: "fcra" | "csr" | "restricted" | "donation" | "donor"; label: string; quote?: string; page?: number }[];
  escalate: { key: string; reason: string; quote?: string; page?: number }[];
}
```

`ctx = buildContext(doc, contractType, entity, {months, value})` (section 13.2).

**Role.** `detectRole` (section 6.1); when found, `{key, label: ROLE_LABEL[key], term, quote, page, source: "contract"}`, else `null`. When it is `null` and the review's previous result had a role with `source: "ai"`, that role is kept (section 2.2). The AI review fills it when the rules found none ([learning-and-ai.md](learning-and-ai.md), section 2.1.5).

**Whose paper.** The template with the highest similarity among `comparedWith` (section 11.2; only the top 5 repository documents are there) with `isTemplate` set. Thresholds `PAPER_OURS = 0.6`, `PAPER_EDITED = 0.35` (`K.reviewApproach.deal.paper`), `pct` = `round(similarity * 100)`:
- `>= 0.6` → `ours`, label `Our template "${title}" (${pct}% similar). Review for consistency and gaps.`
- `>= 0.35` → `edited`, label `Based on our template "${title}", with substantial changes (${pct}% similar). Review every change.`
- otherwise, or no template → `theirs`, label "Not one of our templates: likely the counterparty's draft. Review for risk and push back."
`templateId`, `templateTitle` and `similarity` are set for `ours` and `edited`.

**Source of funds**, in this order (quote and page only when the evidence has a non-empty quote):
1. `fcra` when `ctx.foreign`: "Foreign contribution (FCRA): it cannot be passed on to another person or entity, and administrative costs are capped", quoting it.
2. `csr` when `ctx.csr` (always set for type `csr`): "CSR funds: CSR-1 registration, utilisation certificates, unspent amounts and reporting apply".
3. `restricted` when the type is `grant`, `csr`, `donation`, `partnership` or `mou` and `find(/restricted (?:grant|funds?)|earmarked|(?:shall|will|may) be (?:used|utili[sz]ed) (?:only|solely|exclusively) for|solely for the purpose of the (?:project|programme|grant)/i)`: "Restricted funds: they may be used only for the stated purpose".
4. `donation` when `ctx.donation` and neither `fcra` nor `csr` applies: "Domestic donation", quoting `find(/\bdonation\b/i)` if any.
5. `donor` when the `donor` fact is set (from the register, section 14.4): `Donor in the contract register: ${donor}. Pass the donor's terms on to whoever spends the money.`, no quote.

**Escalation** (`ESCALATION_TRIGGERS`, `K.reviewApproach.deal.escalation`: points that go to the CS, senior management or external counsel). "Open" means a finding that is not muted and not a pass. Each key is added at most once, in this order:

| Key | When | Reason | Quote |
| --- | --- | --- | --- |
| `liability` | an open finding with rule key `bp:one-sided:unlimited-liability` (section 11.7) | "Liability may be unlimited." | the finding's |
| `restraint` | an open `legal:contract-restraint` finding | "Exclusivity or a non-compete: check whether it binds us." | the finding's |
| `our-ip` | the role is `service-provider`, `grantee` or `partner` and `find(/hereby (?:irrevocably )?assigns?\|shall (?:vest\|belong) (?:exclusively \|solely )?(?:in\|to) the (?:client\|company\|grantor\|donor\|funder\|customer)\|assign(?:s\|ment of)?[^.]{0,60}(?:intellectual property\|copyright)/i)` | "We may be assigning our own intellectual property." | the hit |
| `foreign` | an unmuted `legal:law-governing` or `legal:law-dispute-forum` finding with status `issue` and a quote | "Foreign governing law or a forum outside India." | the finding's |
| `foreign` | else, when the entity is not `usa`: `find(/incorporated (?:in\|under the laws of) (?:the )?(?:state of )?(?!india\b)(?:[A-Z][a-z]+)(?: [A-Z][a-z]+)?\|\b(?:Inc\.\|LLC\|GmbH\|Pte\.? Ltd\|B\.V\.\|S\.A\.\|PLC)\b/)` (case-sensitive), matched before character 6,000 of `flat` | "The counterparty appears to be a foreign entity." | the hit |
| `foreign` | else, when the entity is `usa` | "The contracting entity is The Nudge Foundation USA, so US law and tax rules come into play." | none |
| `fcra-transfer` | an open `legal:fcra-no-transfer` finding | "FCRA funds may pass to a third party." | the finding's |
| `guarantee` | `find(/bank guarantee\|corporate guarantee\|performance (?:bank )?guarantee\|(?:shall\|will\|hereby) guarantees?\|advance payment\|mobili[sz]ation advance\|\bpledge\b\|hypothecat\|letter of comfort/i)` | "A guarantee, security or advance: check it against the delegated limit." | the hit |
| `property` | the type is `lease`, or `doc.has(/\blease deed\b\|\bsale deed\b\|\bconveyance\b/i)` | "A property transaction." | `find(/\blease\b\|\blicen[cs]e\b\|\bpremises\b\|\bsale deed\b/i)` |
| `related-party` | an open `legal:related-party` finding (section 13.7), else an open `legal:nudge-related-party` | "A possible related-party contract." | the finding's |
| `litigation` | `find(/pending (?:litigation\|proceedings\|disputes?)\|show[- ]cause notice\|regulatory (?:action\|proceedings\|investigation\|inquiry)\|under investigation\|criminal proceedings\|enforcement directorate\|(?:income[- ]tax )?(?:search\|survey) (?:and seizure\|operation)/i)` whose quote does not deny it (`/there (?:are\|is) no\b\|\bno (?:actions?\|suits?\|claims?\|proceedings\|litigation)\b\|not (?:subject\|a party\|aware)\|\bnone\b\|\bnor\b/i`) | "Litigation or regulatory exposure is mentioned." | the hit |

(`\|` in the table is a literal `|` in the regex.)

### 17.7 The points that matter most (`topPoints(findings, max = 6)`, `src/lib/review/types.ts`)

The 3 to 6 points shown first on the review, the report and in Slack, and named in the rule summary. Keep findings that are not muted, not passes, and of severity `critical` or `important`; rank = `SEVERITY_ORDER.indexOf(severity) * 2 + (status == "issue" ? 0 : 1)` (so: critical issues, critical warnings, important issues, important warnings); stable sort by rank, ties in input order; the first `max`. Callers: the Overview tab (`max` 6, over the unmuted findings), the printable report (6, over all findings), the Slack message (6, over the findings it reports), `ruleSummary` (3).

---

### 17.8 The Word copy with margin comments (`src/lib/word/`)

Section 9 of the legal review approach: one comment per issue, anchored to the clause, stating the problem, why it matters and suggested wording, delivered as Word margin comments the reviewer can edit or delete, under their own name, not the tool's.

Which comments (`wordComments`):
1. A summary on the document's first paragraph, headed "Review summary: risk <score>/100 (<band>)": the review summary; our side (`deal.role.label`); whose paper (ours: "our template. Review for consistency and gaps."; edited: "our template with substantial changes. Review every change."; theirs: "not one of our templates, likely the counterparty's draft. Review for risk and push back."); "Escalate before signing:" with the escalation reasons; "Start here:" with `topPoints` (less any the team marked not relevant); the number of comments that follow; for a copy made from text, that its layout and numbering may differ; and "These comments are yours to edit or delete. Delete this summary before sending the file to the other side."
2. One comment per finding that is not a pass, not muted and not voted `not_relevant` on this review, sorted by `SEVERITY_ORDER` then review order. Heading "<Severity>[, to check]: <title>" (", to check" for warnings); then the detail; "What to do: <recommendation>"; suggested wording as "Suggested wording (<source>): <text>" and the reviewer's note on it; "Reference: <reference>"; and "<check> · <category>" (Boilerplate check, Legal check, Business rule, AI review).
3. One comment per issue the team flagged as missed (not dismissed): "<Severity>: flagged by <name>" and the note.

Nothing in the comments names another contract, because the file may be sent to the other side: titles of the compared contracts, matched clauses' contracts and the template (`otherContracts`) are replaced, quoted or not, longest first, by "our template" or "another of our contracts"; suggested wording taken from a signed contract (a `documentId` whose source is not an approved template) is not copied in, the comment says "Suggested wording: on the review page (one of our signed contracts, so it may name its parties)." Library and starter wording is copied (library wording is already masked, 18.6).

Placing them (`addComments`): every visible `w:t` of `word/document.xml` in order (skipping `w:del`, `w:delText`, `w:instrText`, `mc:Fallback`, `w:txbxContent`) is reduced to letters and digits, each mapped back to its text node and offset. A quote is found as in the viewer (`findQuote`, same probes as `matchItems`: the whole squashed quote, prefixes of 160, 90, 50 and 28, then 40 characters from the middle; under 6 characters is not searched). `commentRangeStart` goes before the first matched character and `commentRangeEnd` plus a run holding `commentReference` after the last, splitting runs where needed (the second half copies the run's `w:rPr`). Marks are inserted from the end of the document backwards. A comment with no quote, or whose quote is not found, covers the first paragraph with text; a quote not found adds the line `Could not place this comment on its wording in this copy: "<quote, at most 160 characters>"`. Existing comments are kept, and new ids follow the highest existing one; `word/comments.xml`, its relationship and content type are added when missing. Characters XML does not allow are removed.

## 18. Clause library import and interpretation

### 18.1 Parsing the library PDF (`parseClauseLibrary`, `src/lib/library/parse.ts`)

Structure is read from font and size, because plain text loses where one version ends and the next begins.

1. **Lines**: for every page, walk text items (`str` present). `y = round(transform[5])`. An item whose `y` is within 2 of the current line's `y` is appended to it; otherwise the current line is closed and a new one starts with `font = item.fontName`, `size = round(|transform[0]|)`, `x = round(transform[4])`. Lines whose text is blank are dropped.
2. `topicSize` = the largest size. If no line's trimmed text matches `SECTION = /^(Standard Clause|Alternative Clauses)$/i`, the file is not a library (empty result).
3. `labelStyles` = the set of `font|size` of every line directly after a section marker. `headingFont` = the font of the first line at `topicSize`. `margin` = the smallest `x`.
4. Walk the lines (`t` = trimmed text):
   - size equals `topicSize` → new topic named `t`; section and current version reset.
   - matches `SECTION` → section = `standard` or `alternative`; current version reset.
   - no topic or no section yet → ignore.
   - style in `labelStyles` → if there is a current version with no title and no body yet, append ` ${t}` to its label (a wrapped label); else start a new version `{variant: section, label: t, title: "", body: []}`.
   - no current version → ignore.
   - size 14 and the version has no title and no body yet → it is the title.
   - otherwise body text: `isSubheading = font == headingFont && 11 < size < topicSize`; `startsItem = /^(?:\d{1,2}[.)]|\([a-z0-9]{1,4}\)|[a-z][.)])\s/i`. If neither, and there is a previous body line not starting with `\n`, append ` ${t}` to it (a wrapped line). Else push `\n${t}` for a subheading, or `"  ".repeat(max(0, round((x - margin) / 18))) + t`.
5. Each version: label collapsed and trimmed; `text = body.join("\n")` with `\n{3,}` → `\n\n`, trimmed. Versions with empty text and topics with no versions are dropped.

`displayClauseText(text)` replaces placeholders `#NAME#` (1 to 60 characters, no `#` or newline) with `[Name]` in title case: lower-cased, then the first character of each space-separated word upper-cased. Used whenever library wording is shown or suggested.

### 18.2 Interpretation (`interpretClause`, `src/lib/library/interpret.ts`)

For each version (`topic`, `label`, `title`, `text`):

- **Clause type**: the first `TOPIC_TYPES` entry whose regex matches the topic; otherwise `classifyClause(`${topic} ${title}`, text).type`. Anything not a known clause type becomes `other`.

  | Topic regex (case-insensitive) | Type |
  | --- | --- |
  | `registration\|rule 144\|stock\|shares\|capitali[sz]ation\|eligibility for plan\|participation\|administration\|offering period\|restrictions on transfer\|covenants of the company\|security interest\|erisa\|release of claims\|cooperation\|older workers\|further assurances` | other |
  | `survival` | survival |
  | `equitable relief\|remedies\|duty to mitigate` | remedies |
  | `arbitration` | dispute_resolution |
  | `definitions\|headings` | definitions |
  | `no reliance` | entire_agreement |
  | `limited warranty` | warranties |
  | `securities law\|export control\|government end user` | compliance |
  | `code of business conduct\|ethics` | anti_bribery |
  | `data privacy\|data protection\|description of data\|standard of care\|back-up data` | data_protection |
  | `intellectual property\|escrow of source\|customer restrictions\|licen[cs]e grant\|infringement\|independent development` | ip |
  | `confidential\|leftovers\|exchange of information\|reverse engineering\|use of information\|required disclosure\|permitted disclosure\|marking\|notification of disclosure\|non-disclosure` | confidentiality |
  | `non-competition\|non-solicitation\|non-disparagement` | non_solicitation |
  | `effect of termination\|suspension of\|cancellation or termination` | termination |
  | `insurance` | insurance |
  | `liability for` | liability |
  | `non-exclusivity` | relationship |
  | `publications` | branding |
  | `section 409a` | taxes |
  | `fringe benefits\|severance benefits\|paid vacation\|medical benefits\|payroll deductions` | payment |
  | `at-will employment` | term |
  | `purpose\|support services\|software updates\|obligations\|facilities and equipment\|equipment and materials\|improvement opportunities\|changes to products\|product materials\|rights and duties\|terms of services\|free trial\|event\|menu\|dishes\|catering\|alcohol` | scope |

- **validFor** (which contract types the version is meant for): every `CONTEXTS` entry whose regex matches the **label** contributes its types; only if none does, entries matching the **topic** are used. De-duplicated, in order.

  | Regex (case-insensitive) | Types |
  | --- | --- |
  | `independent contractor\|consult` | consultancy |
  | `employment\|executive\|severance\|retirement\|at-will\|fringe\|vacation\|medical benefit\|payroll\|employee cooperation\|stock purchase plan` | employment |
  | `non-disclosure agreement\|\bnda\b\|confidentiality agreement` | nda |
  | `data sharing` | partnership, mou |
  | `services agreement\|\bsaas\b\|software as a service\|subscription\|software licen\|end user licen\|product sales\|product resale\|reseller\|distribution\|supply\|catering\|event\|menu\|guests\|dishes\|alcohol` | service |
  | `lease\|licen[cs]e of premises` | lease |
  | `grant agreement` | grant, csr |
  | `incubat\|startup support` | incubation |

  An empty list means "any contract".
- **US law**: `jurisdiction = "us"` if `usLawReference(`${topic} ${label} ${title} ${text}`)` finds anything, else empty.

### 18.3 US-law references

```js
US_LAW = /\bERISA\b|older workers benefit|\bOWBPA\b|section 409a|section 280g|rule 144|securities act of 1933|securities exchange act|exchange act of 1934|internal revenue code|\bHIPAA\b|employee stock purchase plan|registration rights|\bat-will\b|\bCOBRA\b|\bFLSA\b|federal (?:law|securities)|federal and state securities|state securities laws|united states securities|american arbitration association|\d+ U\.S\.C\.|united states (?:government|patent)|outside (?:of )?the united states|new york, new york|federal information security|federal, state,? (?:and|or) (?:local|other)/i
```
`usLawReference(text)` returns the first match in the collapsed text, or null. Used on library versions at import and on every contract segment during review (section 11.5).

### 18.4 Phrases for findings

`pluralTypeName(type)`: grant → "grant agreements", csr → "CSR agreements", mou → "MoUs", partnership → "partnership and collaboration agreements", service → "service and vendor agreements", consultancy → "consultancy agreements", nda → "NDAs", employment → "employment and fellowship agreements", donation → "donation agreements", incubation → "incubation agreements", lease → "leases and licences", other → "other contracts". `validForPhrase(types)`: empty → "any contract"; one → its plural; several → all but the last joined by ", ", then " or " and the last.

### 18.5 Storing (`importLibrary`, `src/lib/library/index.ts`)

- Key per version: `${slug(topic)}|${variant}|${slug(label)}` (slug: lower-case, non-alphanumeric runs → `-`, trimmed, at most 80 characters); a repeat within the same import gets `-2`, `-3`… on the label part.
- Existing key: wording, source and jurisdiction are updated; clause type and validFor are updated only if a person has not edited the entry (`edited = false`). New key: created with the interpretation and the next `position`.
- Each saved version is also a clause-type training example `library:${id}` with `clauseSample(title || topic, text)` and its clause type, except versions typed `other`, whose example is deleted (they would teach the classifier to drop real clauses into `other`). People's corrections to clause type or validFor set `edited = true` and resync the example.
- New versions start with `status = "reference"` (the column default) and a re-import never changes a version's status, approval or review note: imported wording is compared with but not offered until it is approved (section 11.1).

### 18.6 Importing a legal review (`src/lib/library/review-import.ts`)

A legal reviewer downloads the clause library CSV (`GET /api/library/export`), opens it in a spreadsheet, adds a view and comments per row (and optionally a sheet of clauses to add) and saves it as .xlsx (or saves one sheet as .csv). The same import takes the plain download or any clause list with a "Full text" column, with no views at all: it then only adds the clauses the library does not have. `POST /api/library` (and `POST /api/intake`) with an `.xlsx` or `.csv` file name runs `importClauseReview(parseReviewWorkbook(buffer), fileName, person's name)`. The workbook itself is not stored (the upload is deleted afterwards like a PDF import).

**Reading the workbook** (`parseReviewWorkbook`, with `jszip`; no spreadsheet library):
0. A file that does not start with the zip signature (`PK\x03\x04`) is a CSV: decoded as UTF-8 (Windows-1252 if that fails), read with `parseCsv` (`src/lib/register/csv.ts`, RFC 4180, byte order mark dropped) and treated as one sheet named "CSV"; steps 2 to 5 apply to it.
1. Open the zip; failure → `IngestError("This is not an Excel workbook (.xlsx) or a CSV file.")`. Read `xl/sharedStrings.xml` (each `<si>`'s `<t>` runs joined), `xl/workbook.xml` (each `<sheet name=… r:id=…>`, in order) and `xl/_rels/workbook.xml.rels` (relationship id → target, prefixed `xl/` when relative). For each sheet, every `<row>`'s cells `<c r="<column letters><row>" …>`: column index from the letters (A = 0); value = the shared string when `t="s"`, the `<t>` runs when `t="inlineStr"`, else the `<v>` text (formulas give their cached value; dates stay serial numbers). Text is XML-decoded (`&lt; &gt; &quot; &apos; &#n; &amp;`). Missing cells are `""`.
2. `table(sheet, wanted)`: the first row in which every pattern in `wanted` matches some trimmed cell is the header (cells trimmed); the rows after it become records keyed by header text; all-empty rows are dropped. `column(header, re)` = the first header cell matching `re`; `nameIn(h)` = the text inside the first `(…)` of a header, trimmed.
3. A sheet is a **clause list** when `table(sheet, [/^(full text|clause text|full clause text|clause wording|wording)$/i])` finds a header. Columns: view = `column(/\bview\b/i)`, falling back cell by cell to the download's own "Legal review" column; note = `column(/^cs comments|^legal comments|^comments/i)`, else `column(/comment/i)`, falling back to "Legal review note"; issues = `column(/^review comments/i)`; severity = `column(/severity/i)`; and the download's Kind, Clause type (label or key), Topic or name (also `topic`, `clause name`, `clause`, `name`), Version, Title, Applies to, Notes, Source, Status and Approved by. `reviewer = nameIn(note header) || nameIn(view header) || nameIn(issues header)` (the reviewer is named in brackets in a header, e.g. "Comments (Reviewer name)"). Each row with a non-empty text cell gives one `SheetClause`; the apostrophe a spreadsheet puts before text that looks like a formula is dropped; the note is empty when the note column is the issues column.
   `readView(cell)`: trimmed and lower-cased; empty → `""`; starts with `not for` → `not_for_use` (so "Not for <our name> use" works); `use with change` → `change`; `use as is` → `use`; `update` → `update`; anything else `""`.
4. Otherwise a sheet is a **clauses to add** sheet when `table(sheet, [/^clause$/i, /starter wording|suggested wording/i])` finds a header. Each row with both a name (`column(/^clause$/i)`) and wording (`column(/wording/i)`) gives `{name, text, useIn: column(/^use in/i), why: column(/^why/i), priority: column(/priority/i)}`.
5. Other sheets are ignored.

**Storing** (`importClauseReview`):
1. Nothing found in either kind of sheet → `IngestError('This spreadsheet has no clauses: it needs a sheet with a "Full text" column (as in the clause library download, with or without a reviewer\'s view and comments), or a "Clauses to add" sheet.')`.
2. One review per wording: rows grouped by `clauseTextKey(text)`; a later row replaces an earlier one only when its rank is strictly higher, rank = (view ? 4 : 0) + (note ? 2 : 0) + (issues ? 1 : 0). Rows of rank 0 are not stored, so importing the plain download never clears an earlier review. The rest are upserted into `ClauseReview` by `textKey`, 500 rows per SQL statement (`INSERT ... SELECT FROM unnest(...) ON CONFLICT ("textKey") DO UPDATE`; a full review has a couple of thousand rows, and one round trip per row ran past the 300-second function limit on the hosted database) with `view, severity, note, issues, reviewer, clauseType, text (masked), reviewedOn = now, source = file name`.
3. Every `LibraryClause` whose `clauseTextKey(displayClauseText(text))` has a review **with a view** takes it as its status: `use` → `approved`, `not_for_use` → `not_for_use`, `change` and `update` → `reference`. `reviewNote` = the review's note (empty clears it); `approvedBy` = the reviewer, else the importing person's name, when approved, else `""`; `approvedOn` = now when approved, else null. When the review's `issues` match `/US-law wording|US law|United States/i` and the version is not already `us`, `jurisdiction` becomes `us` (it is then never offered, section 11.1). This applies to draft versions too. Versions whose status, note and approver would not change (and that need no US flag) are left alone, so they keep their approval date; the rest are written in one `UPDATE ... FROM unnest(...)` statement per 500.
   **Corrections**: on the same pass, a library row (Kind `Library: …` or `Approved: …`, or no Kind column) of rank above 0 whose Clause type or Applies to (`readValidFor`: the contract types named in the phrase) differs from the stored version is taken as the reviewer's correction and sets `edited`, unless a person already corrected that version in the tool.
   **New clauses** (`addSheetClauses`): a library row whose `textKey` is not that of a library version, a starter wording or a team clause, and with at least 40 characters, is added: masked text, topic (else title, clause type, first eight words), variant from the Kind, label from the Version (else "Standard" / "Alternative"), clause type and contract types from the sheet (else `interpretClause`), `jurisdiction = "us"` when Notes or the review comments say so, the row's Source (else the file name). Status: from the view, else the Status column, else `draft`. Key as in 18.5. When that key exists with other wording that is not itself in the sheet, the version is reworded in place, and without a view it goes back to `draft`; when both wordings are in the sheet the new one gets `-2`, `-3`…. Rows of kind "From a contract", "Starter wording" and "Team clause" are never added. Added, reworded and corrected versions are synced to their `library:<id>` training examples in bulk (`syncTrainingExamples`).
4. Each addition: key `review|${slug(name)}` (slug as in 18.5, at most 80 characters); `interpretClause({topic: name, label: useIn, title: name, text})` (18.2); `reviewNote` = `Why: <why>` and `Priority: <priority>` joined by a space (each only when present); wording fields `topic: name, variant: "standard", label: useIn || "Any contract", title: name, text, source: file name`. An existing key is updated with the wording and note, plus the interpreted clause type and validFor unless a person edited it; its status, approval and jurisdiction are kept (an approved draft stays approved). A new key is created with the interpreted type, validFor and jurisdiction, `status = "draft"` and the next `position`. Each is synced to its `library:<id>` training example.
5. When clauses were added, reworded or corrected, a `library` learning event `From "<file>": added <n> clause(s) to the library, updated the wording of <n>, took <n> correction(s) to what a clause is or where it applies. Contract clauses worded like them are now recognised.` (the parts that apply). When there were reviews or additions, another: `Read a legal review of <n> clause wording(s) from "<file>" (<v> with a view). Library versions: <a> approved, <r> need changes, <x> not for our use[, <u> newly flagged as US law]. [<d> new draft clause(s) to approve. ]Only approved and draft versions are offered as wording now, and reviews show the reviewer's note when a contract reuses reviewed wording.` (the "new draft" sentence only when the workbook had additions), ending `The review lens now holds <p> point(s) across <t> clause type(s).` when it has any.
6. Returns `{reviewed: n, viewed: v, approved, reference, not_for_use, usLaw, added: new drafts, additions: additions read, clausesAdded, clausesUpdated, corrected, lens: points}` (the status counts include added clauses).

**The review lens** (`src/lib/library/lens.ts`, pure; `loadLens` in `lens-load.ts` reads the rows; `K.clauseLibraryReview.reviewLens`). What the reviewer keeps asking for, by clause type. `buildLens`: every `ClauseReview` with a view, a note and a clause type other than `other`; the note loses its housekeeping sentences (`LENS_HOUSEKEEPING`: "approved library", "reference only", "Suitable", …), is masked, and is dropped under 25 characters; equal notes are counted together. Within a type: wording to change or update first, then fine as it is, then not for our use; then by count. `lensLines(lens, types)` gives the AI review its lines: at most 5 points per type and 8,000 characters, every type's first point before any type's second, no note twice. Nothing is stored: a new or corrected list changes the lens at once.

**Approving on the page** (`setLibraryStatus(id, status, name)`, `PATCH /api/library/[id]` with `status`): sets the status; `approvedBy` = the person's name and `approvedOn` = now when the status is `approved`, else `""` and null. It does not touch `edited`, the review note or the training example. When the status actually changes it writes a `library` learning event naming the version, the old and new status, and whether reviews now offer the wording.

---

## 19. Finding catalogue

| Source | `id` | `ruleKey` | Status / severity |
| --- | --- | --- | --- |
| Missing clause | `bp-missing-<clauseType>` | `bp:missing:<clauseType>` | issue / `IMPORTANCE_SEVERITY` of the clause importance |
| Wording | `bp-wording-<position>` | `bp:wording:<clauseType>` | pass info, or warning / `downgrade` of the importance (section 11.5) |
| US law | `lib-us-law-<position>` | `lib:us-law:<clauseType>` | warning / important |
| Wrong context | `lib-context-<position>` | `lib:context:<clauseType>` | warning / important (high-importance types) or drafting |
| Reviewed wording reused | `lib-review-<position>` | `lib:review:<view>` (`not_for_use`, `change` or `update`) | warning / important (not for our use) or drafting (section 11.5, step 7a) |
| Unfamiliar | `bp-unfamiliar-<position>` | `bp:unfamiliar` | warning / drafting |
| One-sided term | `bp-onesided-<slug(title)>` | `bp:one-sided:<slug(title)>` | issue / per term |
| Custom clause | `custom-<clauseId>` | `custom:<clauseId>` | pass info; warning drafting (differs or optional missing); issue / clause severity (required missing) |
| Legal | `legal-<ruleId>` | `legal:<ruleId>` | pass info, or the rule's outcome / team setting, else outcome severity, else rule severity |
| Business | `biz-<ruleId>` | `biz:<ruleId>` | pass info, or issue / rule severity |
| Contract register | `register-entity`, `register-nature`, `register-donor` | `register:entity`, `register:nature`, `register:donor` | warning / confirm; the donor check is a pass (info) when the donor is named |
| Whole document | `doc-<check>[-<suffix>]` (section 14.6) | `doc:<check>` | per check (section 14.6) |
| AI | `ai-<n>` | `ai:<slug(category)>` | issue / model's severity (`critical`, `important`, `drafting` or `confirm`) |

Rule keys must never change: feedback, overrides and calibration are keyed on them. Ids must be stable across re-runs because feedback is stored per review and finding id; `position`-based ids are stable as long as segmentation of the same text is unchanged.

---

## 20. Quirks a rebuild must copy or consciously fix

These are behaviours of the current code that look unintended. A rebuild that must match results exactly should copy them; fixing them changes results.

1. **`TOP` treats any line starting "N word" as a numbered point.** The `(?=[A-Z]{2})` lookahead is meant to accept "3 TERMINATION" but the `i` flag makes it accept any two letters. A wrapped line such as "1 month's notice…" (any `n == 1`, or a number within 3 of the last) starts a bogus clause headed with its first words, and resets `last`. Short ones are merged back (under 160 characters), longer ones are not.
2. **Rupee amounts inside words.** `CURRENCY` has no word boundary before `rs`, so "years 2025" reads as ₹2,025 and "members 150" as ₹150. A false amount changes the Value key term and the `value` fact (and so value exceptions) when it is the largest rupee amount found, and trips a `MAX_AMOUNT` rule whenever it is above the limit.
3. **Custom clause headings are matched on flat text.** The name pattern starts with `(?:^|\n)`, but `find` searches `flat`, where single line breaks are spaces. A heading on its own line is found only at the very start of the document or after a blank line or page break; otherwise the check falls back to phrases and wording similarity.
4. **Three-digit percentages.** `percentagesNear` captures `\d{1,2}`, so "100%" is read as 0% (the lazy gap absorbs the first digit) and passes the FCRA 20% and CSR 5% caps.
5. **Unstructured chunk offsets drift.** The paragraph splitter uses `/\n\s*\n/` but advances offsets by `p.length + 2`, so a separator like `"\n \n"` shifts every later chunk's start by the extra characters.
6. **Mixed similarity scales.** When a library version is recognised only by meaning (score `>= 0.9`), that embedding score is compared with, and reported as, the TF-IDF similarity of the clause (`similarity` and the "% similar" text).
7. **Different learned-type rules with and without the model.** With embeddings, only a person's example (`>= 0.9`) can change a clause's primary type; library examples only add a secondary type. Without embeddings (and always at ingest), the TF-IDF nearest example (`>= 0.6`) changes the primary type whether it came from a person or from the library.
8. **AIC identifier patterns become case-insensitive** because they are run through `findAll` (forced `gi`), so lower-case strings of the right shape count as CIN, PAN or TAN.
9. **Row order is unspecified for repository documents and their clauses** (no `orderBy`). Ties in "best match" and in the stable ranking of suggestions are resolved by that order, so a rebuild should order them deterministically (for example by creation time) and accept that ties may resolve differently.
10. **`textSource` is `"pdf"` for Word and text files** as well as text-layer PDFs.
11. **Business rules with an unknown `kind`** are counted in `rulesRun` but produce no finding.
12. **`REQUIRE_CLAUSE` pass quotes** use the raw first 200 characters of the segment (line breaks included, not collapsed), unlike other quotes.
13. **Explain text for overrides**: an "off" override found at `*` level still says "for <type>s" when the vote scope happens to be the type.
14. **The CSR override counts `schedule vii` with the short-word suffix**, so "schedule viii" also counts; likewise `csr` matches "csrs".
15. **The list-connector detail counts slips, not lists** ("In 2 lists" may be two slips in one list).
16. **`risk-msme-payment` passes an MSME with no payment period found.** `paymentDays` returns 0 when it finds no period, so MSME wording alone gives the pass "within 45 days".
17. **`risk-outcome-promise` never runs for `partner`.** Its `applies` lists `partner`, but `sides` is null for a role with no opposite.
18. **Checklist pass details lower-case acronyms**: "Covers everything on the nda checklist.", "… grant or csr checklist."
19. (Fixed.) A reviewed-wording finding used to mix the library's key with the repository's severity; the key, title, severity and note now all come from the same source.
20. **The legal review import matches every header case-insensitively**, both when finding the header row and when reading cells, so a sheet headed "FULL TEXT" imports like the download.

## 21. Checking a rebuild against this engine

`npm run spec` (`scripts/spec.ts`) runs `computeReview` on the invented contracts in `spec/fixtures` and compares each result with `spec/expected`. Its inputs are fixed so the output is deterministic: no repository (except an invented one a fixture brings, segmented with `segment(doc)` as ingest would, e.g. `template-filled-nda.json`), no clause library, custom clauses, feedback or learned models; the three starter business rules with ids `starter-1` to `starter-3`; `useMeaning: false` (word matching only). Fixtures supply page text directly, so extraction (section 3) is not covered. Among them, `clause-review-lens` exercises reviewed wording recognised from an imported list (section 11.5, step 7a), `lease-esign` exercises the signing, property and current-law rules (13.7) and the property escalation, `ntpl-related-party` the `ntpl` entity, the related-party rule and escalation and reading our role (6.1), and `vendor-document-checks` the whole-document checks (14.6) and further current-law rules. Round 2 (13.8, 13.9): `nudge-donor-subgrant` (we give a donor-funded grant: donor flow-down and funding contingency, a publicity ban on us, affiliation-style neutrality, safeguarding without reporting, a short record period, an exclusion of liability for death, beneficiary data, misnamed Acts and the severability error), `lease-lessee-deposit` (we are the licensee: a deposit with no refund timeline, a lock-in binding only us, a licensor who may terminate at any time) and `mou-nonbinding-money` (a non-binding MoU that still commits money). The fixtures run with no `clauseReviews` and no library, so the legal review of the clause library (11.1, 11.5 step 7a, 11.6) is not covered by them. The rest exercises sections 4 to 9 and 11 to 17 without the meaning layer, the repository comparison or calibration; those parts need their own tests in a rebuild, built from the formulas above. `npm run eval` scores segmentation and typing against a confidential set of real contracts that is not in the repository.
