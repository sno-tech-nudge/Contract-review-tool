# Contract review tool: project notes

This project is the contract review tool, not the^delta prize admin tool described in the parent folder's CLAUDE.md. None of that file's database, Vercel or roster details apply here.

- Repo: https://github.com/sno-tech-nudge/Contract-review-tool, branch `main`. Commit and push only when asked.
- Stack: Next.js 15 App Router, TypeScript, React 19, Prisma 6 on Postgres, files in a private Vercel Blob store (or `storage/` on disk locally). pdf.js (react-pdf in the browser, unpdf on the server), mammoth for .docx, optional Google Gemini over its REST API (`src/lib/ai/gemini.ts`), with Claude via `@anthropic-ai/sdk` as a fallback when no Gemini key is set (`src/lib/ai/provider.ts`).
- Deploys to Vercel (see README "Deploying to Vercel"). `vercel-build` runs `scripts/vercel-build.mjs`: it resolves the database URLs from whichever names the Neon/Supabase integration set (`scripts/database-env.mjs`, also used by `src/lib/db.ts`), then `prisma generate`, `prisma migrate deploy`, `next build`. Functions are pinned to Mumbai (`vercel.json`). On Vercel without `APP_PASSWORD` the middleware returns 503 for everything (fail closed).
- Local database: `npm run db:local` (Prisma's local Postgres). Its URLs need `&connection_limit=1&pgbouncer=true`, otherwise restarts hit "prepared statement already exists".
- Dev server runs on Turbopack (`npm run dev`). Webpack dev mode breaks pdfjs-dist v5 ("Object.defineProperty called on non-object"); the production webpack build (`npm run build`) is fine.
- `npm run lint` is `tsc --noEmit` and must pass before a change is done. For UI changes, check them in the browser preview (`.claude/launch.json` has dev and prod configs).
- Schema changes: edit `prisma/schema.prisma`, run `npm run db:migrate` to create a migration, commit it. On Windows, stop the dev server before `prisma generate` (the engine DLL is locked) and restart it after.

## Hosting constraints (Vercel)

- Request and response bodies over 4.5 MB fail in functions, so uploads go browser → Blob directly (`src/lib/upload-client.ts` + `/api/upload`); ingest routes then receive only the blob pathname (`readContractUpload` in `src/lib/api.ts`). Keep this path for any new upload.
- Files are streamed to the browser through `/api/files/[id]` (never buffered, never public URLs).
- The filesystem is read-only on Vercel: anything written must go through `src/lib/storage.ts`.
- Sign-in: `APP_PASSWORD` turns sign-in on (`src/middleware.ts`). People have their own accounts (`User`, roles admin, legal, member); the team password works only until the first account exists. The session cookie is an HMAC-signed token naming the person, keyed by `AUTH_SECRET`. Every new page and API route is protected automatically by the middleware matcher, but the middleware only checks the signature: a route that needs an active account or a role must call `currentUser()` itself.
- Postgres rejects NUL bytes in text; `extract.ts` strips them.
- Scanned PDFs are OCR'd in the browser (`src/lib/ocr-client.ts`, tesseract.js, loaded on demand) and the per-page text travels with the upload as `ocrPages`; the server only uses it for pages with no text layer (`mergeOcr`) and sets `Document.textSource = "ocr"`. Render pages with pdf.js `intent: "print"`: the default display intent waits on animation frames and stalls in background tabs. Anything that re-ingests a stored file (e.g. `to-repository`) must pass the stored `pagesJson` as `ocrPages`, or scanned contracts lose their text.

## Learning (src/lib/learning/)

- Findings carry a stable `ruleKey` (e.g. `legal:fcra-account`, `bp:missing:indemnity`, `biz:<id>`); feedback, overrides and calibration key on it, so never change existing keys. Finding ids must also be stable across re-runs (feedback is stored per review + finding id).
- `calibration.ts` applies votes per contract type in `runReview`; thresholds live in `THRESHOLDS`. Muted findings get `learning.effect = "muted"` and are excluded from the risk score and counts, never deleted.
- Learned types use nearest neighbour (`NearestExamples`), not naive Bayes: NB scored 5/8 leave-one-out on our real contracts with ~100% stated confidence when wrong. Only follow a confirmed label above `CONTRACT_MATCH` / `CLAUSE_MATCH` similarity.
- Only a person's explicit choice is a training example (type picker, folder upload, repository edit, clause picker). Carried-over guesses (e.g. filing a review into the repository) pass `learnType: false`.
- Every behaviour change goes through `logLearning` so the Learning page can explain it.

## Design

Follows The/Nudge design system ("Proof System"): brown `#693d30` text on warm paper `#f6f2ec`, Montserrat Light with Lato italic captions, hairline rules, small radii (2 to 6px), wide-tracked uppercase kickers, `/01` index markers. Status colours are the brand accents only: clay for issues, gold for checks, moss for passes, at badge or marker scale. Tokens live in `src/styles/` (copied from the design system zip) and the app styles in `src/app/globals.css`. Use the existing classes (`btn`, `badge`, `card`, `field`, `tabs`, `finding`, …) rather than new one-off styles. UK spelling, sentence case, "The/Nudge" with the slash, no emoji.

## Where things are

- `src/lib/contracts/`: clause segmentation, clause and contract-type classification, ingestion. Contract type is driven by title phrases (`TITLE_PHRASES` in `classify.ts`) plus a CSR override; generic keywords are capped. Matching runs on whitespace-flattened text because PDF line breaks split phrases.
- `src/lib/checks/`: `boilerplate.ts` (repository comparison, one-sided terms), `legal/rules.ts` (all legal rules with references), `business.ts` + `business-kinds.ts` (configurable rules), `keyterms.ts`, `model-clauses.ts` (starter wording used before the repository has examples).
- Entities (`src/lib/contracts/entities.ts`) are The/Nudge (`nudge`), AIC delta (`delta`) and the*spark (`spark`). the*delta is run by AIC NCore Developmental Impact Foundation, a Section 8 company: there is no separate AIC entity, and AIC's names and CIN detect `delta`. Its constitution (read from its incorporation certificate, MoA and AoA) is in `src/lib/contracts/entity-profiles.ts`; its checks are legal rules under "Entity constitution" in `src/lib/checks/legal/aic.ts`, applied to every `delta` contract. Their ids keep the `aic-` prefix (rule keys never change). Stored `aic` values from before were migrated to `delta` (migration 0010, `LEGACY_ENTITIES`).
- The/Nudge's constitution (MoA and AoA of Nudge LifeSkills Foundation as amended 11 April 2019, since renamed The Nudge Institute) is the `nudge` profile; its checks are in `src/lib/checks/legal/nudge.ts`. Neither document gives a CIN, PAN or address: never add them unless the team supplies them. the*spark has no profile and gets the general rules. Entity rules carry `entity` and a plain-words `checks` text, are shown under Business on the Rules page, and feed Ask's criteria answers. Constitution checks use `affirmative()` so negated sentences and definitions do not trigger them.
- Built-in rules can be switched off and given a different severity or exceptions (`LegalRuleSetting`, applied in `runLegalCheck`); the rule logic itself stays in code.
- The contract register (`RegisterEntry`, `/register`, `src/lib/register/`, `src/lib/checks/register.ts`) is the team's record of each programme's contracts, imported from CSV. Reviews match the counterparty by its distinctive, capitalised name words (one slip allowed in long words), add donor and programme to the facts, show the record and the counterparty's other contracts, and check entity, contract type and donor against it (`register:*` rule keys). When nobody has confirmed a contract's type and its title names none, the register row's nature decides the type (`src/lib/register/type.ts`, called from `run.ts` and `scripts/spec.ts`; not a training example). The register's rows are real company data: they live only in the database, never in code, fixtures or docs (fixtures use invented registers). "NLF" in capitals detects The/Nudge.
- `src/lib/review/`: result types and risk score (`types.ts`); `engine.ts` is the whole review as a pure function (`computeReview`, reads nothing from the database); `run.ts` only loads its inputs and saves the result. Keep that boundary.
- `src/lib/intake/` and `src/components/intake/`: adding whole folders, .zip files and Drive downloads. `unpack.ts` runs in the browser; `place.ts` decides per file (clause list, clause library PDF, contract, copy, or left out). `recognise.ts` scores whether a text is a contract (real contracts score 7 to 8, other papers 3 or less; needs 4, more when it opens like another paper in `OTHER_PAPER`). Add contracts uses the same check but only holds back those other papers. Types detected here are never training examples.
- `src/lib/library/review-import.ts` and `lens.ts`: a clause spreadsheet adds unknown clauses, sets statuses and stores each comment with its clause type and masked wording (`ClauseReview`). The review lens is worked out from those rows, never stored or written in code: its content is the team's own.
- `src/lib/portability/`: full export and import (`bundle.ts`, tables found from the Prisma schema at run time) and the code-defined knowledge catalogue (`knowledge.ts`). `docs/rebuild/` is the guide for rebuilding the tool elsewhere (e.g. an internal ERP).
- `src/components/viewer/`: PDF and HTML viewers; `match.ts` finds a quote in rendered text for highlighting.
- `src/components/review/ReviewWorkspace.tsx`: the right-hand review panel.

## Conventions

- Every finding should carry a `quote` copied from the contract where possible: the viewer uses it to scroll to and highlight the passage.
- Legal rule references must be accurate. The Income-tax Act, 2025 replaced the 1961 Act from 1 April 2026; rules cite 1961 section numbers with that note rather than guessing new numbers.
- Business rules are data (the `BusinessRule` table), not code. New rule kinds go in `business-kinds.ts` and `runBusinessCheck`.

## Keeping the tool portable

The tool must stay migratable to another system with nothing left behind. With every change:

- New knowledge defined in code (types, rules, thresholds, prompts) goes into `knowledgeCatalogue()`; then `npm run knowledge` and commit `docs/rebuild/knowledge.json` (`npm run knowledge -- --check` fails when stale).
- A change in review output: `npm run spec` shows the difference; if intended, `npm run spec -- --update` and commit `spec/expected`. A new rule gets a fixture in `spec/fixtures` (invented text only, never a real contract).
- A new table needs no export code (found from the schema), but document it in `docs/rebuild/data-model.md`. New endpoints, screens or behaviour go in the matching `docs/rebuild/*.md`.
- Browser-only state, external services and secrets are not in the export; say so in `docs/rebuild/export-format.md` if you add any.
