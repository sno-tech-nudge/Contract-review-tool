# Rebuild guide

This folder describes the contract review tool completely enough to rebuild it on another stack (for example inside an internal ERP with a React frontend) without losing a feature, a rule or a row of data. It is written for the team doing that rebuild, who may be using tools that do not exist yet as this is written. It describes what the tool does and why, not only how this build happens to do it.

Three things together make up "everything":

1. **Data**: every table and every stored contract file. Taken with a full export (`export-format.md`).
2. **Knowledge in code**: contract types, clause types, legal rules, thresholds, prompts. Listed in `knowledge.json` (machine-readable) and explained in `review-engine.md`.
3. **Behaviour**: what each screen, endpoint and check does. Described in the documents below and pinned down by the parity fixtures in `spec/`.

## Documents

| File | What it covers |
| --- | --- |
| `architecture.md` | The parts of the system, the request flows end to end, hosting constraints, and how the parts map onto an ERP |
| `data-model.md` | Every table and column, the JSON stored in text columns, identifiers that must survive a migration |
| `api.md` | Every HTTP endpoint (method, access, input, output, side effects), the data each page loads, a suggested endpoint list for a React single-page app |
| `screens.md` | Every page and component, every control and state, keyboard shortcuts, browser storage, the design system (tokens, fonts, classes, copy rules) |
| `review-engine.md` | The review pipeline in order: extraction, detection, segmentation, the meaning layer, boilerplate, custom clauses, every legal rule, key terms, facts, business rules, calibration, risk score |
| `learning-and-ai.md` | What the tool learns from people and how, the AI review, the Ask assistant, the embedding model |
| `config-and-deployment.md` | Environment variables, hosting, the security model, commands |
| `export-format.md` | The full export zip, and how to import it |
| `knowledge.json` | Generated from the code by `npm run knowledge`: all lists, rules metadata, thresholds and prompts |

## Rebuild order

1. **Database.** Recreate the schema from `data-model.md` (or apply `prisma/migrations` directly if the ERP uses Postgres). Keep the original ids, or keep a table mapping old ids to new ones.
2. **Load the data** from a full export (`export-format.md`). Load tables in `manifest.tables` order; restore files and point each `Document` at its new storage key.
3. **Review engine** as one service with the same inputs and outputs as `computeReview` (`src/lib/review/engine.ts`). Check it against the parity fixtures (below) before anything else is built on it.
4. **Learning**: calibration from feedback, learned contract and clause types, suggested rules (`learning-and-ai.md`). These read the data loaded in step 2, so past learning carries over as long as rule keys and finding ids are unchanged.
5. **Endpoints** (`api.md`), then **screens** (`screens.md`).
6. **AI features** last: they are optional and every rule-based check works without them.
7. **Cut over**: freeze the old tool (or keep it read-only), take a final export, import it, run the checks below, then switch people over.

## Things that must not change

Past feedback, overrides and training examples point at checks and findings by key. If these keys change, the tool forgets what it learned.

- **Rule keys**: `legal:<rule id>`, `bp:missing:<clause type>`, `bp:wording:<clause type>`, `bp:one-sided:<slug of title>`, `lib:us-law:<clause type>`, `lib:context:<clause type>`, `lib:review:<view>`, `custom:<custom clause id>`, `biz:<business rule id>`, `ai:<slug of category>` (full list with sources in `data-model.md`). Never rename an existing one.
- **Finding ids**: stable across re-runs of the same review (feedback is stored per review and finding id). Some carry the clause's position in the contract (`bp-wording-<position>`), so the segmentation rules must match too: the parity fixtures check this.
- **Contract type, clause type and entity keys** (`grant`, `indemnity`, `delta`, ...): stored in many tables.
- **Password hash format** (`scrypt:<salt>:<key>`), so people keep their passwords, unless the ERP's sign-on replaces passwords altogether.

## Checking the rebuild

### Review engine parity

`spec/fixtures/*.json` are invented contracts (no real contract text). `spec/expected/*.json` are what this build's engine produces for each, with fixed inputs: no repository (unless a fixture brings its own invented one, such as a blank template), clause library, custom clauses, feedback or learned models; the three starter business rules (ids `starter-1` to `starter-3`); word matching only, no embedding model. See `scripts/spec.ts` for the exact inputs.

A rebuilt engine passes when, given the same fixture and the same fixed inputs, it produces the same `riskScore` and the same `result` (contract type, entity, every finding's id, rule key, status, severity, title, quote and page, key terms, coverage, summary). Here: `npm run spec`. After an intended change to the engine, `npm run spec -- --update` and review the diff.

The fixtures cover AIC NCore and The Nudge Institute constitution checks (a weak and a sound draft each), FCRA and grant checks, the starter business rules and one-sided terms, a type and entity given by hand, and the second round of legal rules (risk from our side, the not-for-profit lens, drafting errors and contract type checklists: `nudge-donor-subgrant`, `lease-lessee-deposit`, `mou-nonbinding-money`). They run without a clause library or legal review, so the library's approval statuses and reviewed wording are not covered. Add a fixture for each new rule.

### Accuracy on real contracts

`npm run eval` scores the engine against a private gold set of real, labelled contracts (`eval/gold`, never committed because the contracts are confidential). Ask the contracts team for access; run it on old and new builds and compare.

### Feature checklist

Tick each against the rebuilt system. Details are in `screens.md` and `api.md`.

- [ ] Sign in with a personal account; team password before the first account exists; one-time setup links; roles admin, legal, member
- [ ] Team page: add, edit, deactivate people, send setup links; admin-only full export
- [ ] Home: upload a contract (PDF, Word, text) by picking or dragging; scanned PDFs read in the browser (OCR) with progress; recent reviews list
- [ ] Review workspace: contract on the left, review on the right, resizable split remembered per browser
- [ ] Review progress stages while a review runs in the background
- [ ] Risk score and band, summary, key terms, coverage, contract facts (editable), entity and its profile card
- [ ] Findings by check (boilerplate, legal, business, AI) with status, severity, quote; clicking scrolls the viewer to the passage and highlights it; keyboard navigation between findings
- [ ] Change contract type or entity and re-run; re-run after rule changes
- [ ] Feedback on each finding (useful / not relevant, with reason); flag a missed issue
- [ ] AI review on demand (when an API key is set) and Ask about this contract with cited sources
- [ ] Printable report
- [ ] File a reviewed contract into the repository
- [ ] Repository: bulk and folder upload, folders by contract type and entity, approved templates, search, document page with its clauses and editable details
- [ ] Clause library: import library PDFs, grouped clauses by topic, copy wording, team's custom clauses with required/optional and severity; approval status per version (approved, draft, reference, not for our use) with Approve for admin and legal; import a legal reviewer's .xlsx (views, notes, clauses to add); personal and bank details masked in wording from past contracts; CSV download with status and legal review
- [ ] Rules: switch legal rules on and off, change their severity and exceptions; entity constitution rules listed per entity with what they check; create, edit, delete business rules with contract type and entity scope and exceptions
- [ ] Learning page: each check's track record per contract type, overrides, suggested rules from missed issues, history of every change, accuracy of learned types
- [ ] Full export and import

## Keeping this guide current

When the tool changes, update the matching document here in the same change. `npm run knowledge -- --check` fails when `knowledge.json` is stale, and `npm run spec` fails when the engine's output changes, so neither can drift silently.
