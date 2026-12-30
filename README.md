# Contract review

An internal tool for The/Nudge to review contracts before signing. Upload or drag in a contract and it is checked three ways:

1. **Boilerplate**: compared clause by clause with the contracts in our repository. Flags missing clauses, wording that departs from our standard, unfamiliar clauses and one-sided terms, and offers the standard wording to copy.
2. **Legal**: 61 built-in checks: 34 for Indian non-profits across FCRA, CSR (Companies Act s.135 and CSR Rules), income tax, GST, the DPDP Act, stamp duty and execution, the Contract Act, governing law and disputes, anti-corruption and safeguarding; 12 from the constitution of AIC NCore, which runs the*delta (applied to AIC delta contracts); and 15 from the constitution of The Nudge Institute, formerly Nudge LifeSkills Foundation (applied to The/Nudge contracts). The entity rules are listed under Business on the Rules page, each with what it checks and its source clause, and any built-in rule's severity and exceptions can be changed there.
3. **Business**: our own rules (payment terms, renewals, approval limits, required wording), configured from the Rules page. When the counterparty is in the contract register, the review also shows the register's record (programme, donor, status, the same counterparty's other contracts) and checks that the signing entity, contract type and donor agree with it.

The contract is shown as a PDF on the left and the review on the right. Clicking any finding or key term scrolls the document to the passage and highlights it.

## Parts

| Page | What it does |
| --- | --- |
| **Review** (`/`) | Drop a contract to review; list of recent reviews |
| **Review workspace** (`/review/[id]`) | Document viewer + risk score, summary, key terms, and findings by check. Change the contract type to re-check, export a printable report, or file the contract into the repository |
| **Repository** (`/repository`) | The knowledge base and document store. Drag in many files at once or a whole folder (or a Google Drive folder downloaded as .zip): the tool reads every file and sorts contracts here and clause lists into the clause library. Sort into folders by contract type, mark approved templates, search contents |
| **Clause library** (`/library`) | Every indexed clause by topic, ready to copy. A spreadsheet in the format of its download adds new clauses, and a reviewer's view and comments on it become the lens reviews read with (shown on Learning) |
| **Register** (`/register`) | The team's contract register (a programme's contract database, imported from CSV): who each contract is with, the programme, nature, signing entity, donor and status, linked to the stored contracts and reviews |
| **Rules** (`/rules`) | Switch built-in legal checks on or off and change their severity or exceptions; add and edit business rules; see each entity's constitution rules |
| **Learning** (`/learning`) | What the tool has learned from the team: each check's track record per contract type, rules suggested from flagged misses, and a history of every change |

## Running locally

Requires Node 24 (pinned in `package.json`; the PDF library needs it).

```bash
npm install
cp .env.example .env
npm run db:local
```

`db:local` starts a local Postgres and prints its TCP URL (`postgres://postgres:postgres@localhost:51214/...`). Put that URL in `.env` as both `DATABASE_URL` and `DIRECT_URL`, adding `&connection_limit=1&pgbouncer=true` to the end. Then, in a second terminal:

```bash
npx prisma migrate deploy
npm run dev
```

Open http://localhost:3000. Locally there is no sign-in (leave `APP_PASSWORD` empty) and files are stored under `storage/`.

Optional: set `GEMINI_API_KEY` in `.env` to have Google Gemini add a plain-language summary, key terms and any risks the rules missed, and write answers in Ask. Without it, every rule-based check still runs and no contract text goes to any AI service. Use a key from a Google Cloud project with billing switched on: on Google's free tier, prompts and responses may be used to improve Google's products and read by human reviewers, and Google's terms say not to send confidential information there; on a billed project prompts are not used to improve Google's products and are logged only for a limited time for policy enforcement. Claude (`ANTHROPIC_API_KEY`) is used instead only when no Gemini key is set.

## Deploying to Vercel

The app is ready for Vercel: Postgres for data, a private Vercel Blob store for the contract files, and personal sign-in accounts.

1. **Import the project.** In Vercel, choose *Add New → Project* and import `sno-tech-nudge/Contract-review-tool`. Leave the build settings as detected; the `vercel-build` script generates the Prisma client, applies database migrations and builds the app.
2. **Add a Postgres database.** Under the project's *Storage* tab, create a Neon Postgres database (or connect Supabase) in the Mumbai region (`ap-south-1`), next to the app (`vercel.json`), and connect it to the project. Nothing else to set: the build reads whichever variable names the integration creates (Neon: `DATABASE_URL` + `DATABASE_URL_UNPOOLED`; Supabase: `POSTGRES_PRISMA_URL` + `POSTGRES_URL_NON_POOLING`). To use another Postgres, set `DATABASE_URL` (pooled) and `DIRECT_URL` (direct) yourself.
3. **Add file storage.** Under *Storage*, create a **Blob** store with **private** access and connect it to the project. This sets `BLOB_READ_WRITE_TOKEN`. Contracts upload from the browser straight to the store, so files up to 25 MB work despite Vercel's 4.5 MB request limit.
4. **Set the remaining environment variables** (*Settings → Environment Variables*):
   - `APP_PASSWORD`: turns sign-in on. It is the team password until the first personal account is created on the Team page; after that people sign in with their own accounts. Until it is set, the deployed app refuses every visitor, so contracts are never exposed.
   - `AUTH_SECRET`: any long random string.
   - `GEMINI_API_KEY` (optional) for the AI review and Ask answers, from a Google Cloud project with billing switched on (see above). `GEMINI_MODEL` changes the model (default `gemini-3.8-flash`).
5. **Deploy.** Redeploy after adding variables so the build picks them up. If something is missing, the build log says what (look for lines starting with ✖ or ⚠). Every later push to `main` deploys automatically.

Changing `APP_PASSWORD` or `AUTH_SECRET` signs everyone out. To change the database schema, edit `prisma/schema.prisma`, run `npm run db:migrate` locally to create a migration, and commit it: the next deploy applies it.

### If the deployed site doesn't work

- **"Application error: a server-side exception" and `/login` gives 404:** the site is still serving an old build from before the Vercel changes. Vercel keeps the last successful build live until a newer one succeeds. Open *Deployments* and look at the deployment for the newest commit on `main`. Don't use *Redeploy* on an older deployment: that rebuilds the old commit.
- **Build failed:** open its *Build Logs* and look for lines starting with ✖ (what went wrong) or ⚠ (what is missing). The `Database:` line shows which hosts were used, without passwords.
- **"Sign-in is not set up yet":** add `APP_PASSWORD` and redeploy.
- **No deployment appears after a push:** check *Settings → Git* that the project is connected to `sno-tech-nudge/Contract-review-tool` and the production branch is `main`.

### Locked out

Normally an admin opens the Team page and clicks **New link** next to the person. When no admin can do that, someone with access to the Vercel project can make the same one-time link from their own computer:

1. In Vercel, open *Settings → Environment Variables* and copy the database address (`POSTGRES_PRISMA_URL` for Supabase, `DATABASE_URL` for Neon). Keep it out of chat, email and files.
2. In PowerShell, in the project folder, point this terminal (only this one) at the live database: `$env:DATABASE_URL = "<the address>"`
3. Run `npm run setup-link -- <their email> <the site's address>`, for example `npm run setup-link -- person@example.org https://your-site.vercel.app`. It prints a link valid for 7 days, used once.
4. Close the terminal, or run `Remove-Item Env:DATABASE_URL`, so later commands use the local database again.

The person opens the link and chooses a new password; their old password works until then. The Learning page records that a link was made from the command line.

### Adding many contracts at once

`npm run repository:import -- <list.csv>` adds a batch of signed contracts to the repository, typed by the contract register's nature: sub-grant and grant become a grant agreement, a service contract (vendor) a service / vendor agreement, an MoU an MoU. The list has the columns `file` (a path relative to the list, or a folder holding one file), `nature` and `entity`, plus optional `counterparty`, `title` and `tags`. Each type counts as the team's choice, so the tool learns from it. Files already in the repository (same name and size) are skipped, `--dry-run` shows what would happen, and scanned PDFs are reported for upload on the Repository page, which reads them in the browser.

To add them to the live site, set the live database address (as in "Locked out") and the Blob store's `BLOB_READ_WRITE_TOKEN` from Vercel in the same terminal first, then close it. Keep the files and the list outside this folder: they are real contracts.

### Slack reviewer

`/review-contract` in Slack opens a form to attach a contract (PDF, Word or text, up to three). The tool runs the same review as the web, with the team's current rules, register and feedback, and the AI review when an AI key is set. It sends the result as a direct message: the AI summary, risk, the issues under the legal and business lenses (and any extra risks the AI found) with the contract's own words, what team feedback changed, and a link to the full review, which is saved in the tool like any other. Only people whose Slack email matches an active account here can use it. Scanned PDFs need the web tool, which reads them in the browser.

To set it up (a Slack workspace admin):

1. `docs/slack/manifest.json` points at https://contractreviewtool-one.vercel.app. If the tool moves, change both URLs in it.
2. At api.slack.com/apps choose **Create New App**, **From an app manifest**, pick the workspace and paste the manifest. Install it to the workspace.
3. In Vercel, add `SLACK_SIGNING_SECRET` (Slack: **Basic Information**, **Signing Secret**) and `SLACK_BOT_TOKEN` (Slack: **OAuth & Permissions**, the `xoxb-` token), then redeploy.
4. Type `/review-contract` in any channel or direct message.

Contracts sent this way pass through Slack, so they are subject to your Slack workspace's retention settings.

## How it works

- `src/lib/extract.ts` pulls text per page from PDF (pdf.js), Word (mammoth) and text files.
- **Scanned PDFs:** pages without a text layer are read in the browser before upload (`src/lib/ocr-client.ts`: pdf.js renders the page, tesseract.js recognises it), so OCR costs nothing and isn't limited by server time. Roughly 3 seconds a page. The server keeps real text wherever a page has it (`mergeOcr` in `extract.ts`), and the contract is marked "Scanned · text by OCR": its quotes may contain small recognition errors, and clicking a finding opens the right page rather than highlighting words.
- `src/lib/contracts/` splits a contract into clauses (`segment.ts`) and classifies each clause and the contract type by keyword signals (`classify.ts`, `types.ts`).
- `src/lib/checks/boilerplate.ts` compares clauses with the repository using TF-IDF similarity. Expected clauses are learned from the repository once it holds two or more contracts of a type; until then a standard checklist is used.
- `src/lib/checks/legal/rules.ts` holds the legal rules. Each rule says when it applies and what wording satisfies it, with the statutory reference.
- `src/lib/checks/business.ts` runs the configurable business rules.
- `src/lib/review/run.ts` runs everything and stores the result. `src/lib/ai/review.ts` adds the optional AI review (Gemini in `gemini.ts`, Claude as a fallback in `claude.ts`, chosen in `provider.ts`) and drops any AI point whose quote is not in the contract.

Checks look for wording, so a pass means a contract addresses a point, not that it is legally sufficient. The tool prepares a contract for legal review; it does not replace it.

## How it learns

The tool improves from the team's everyday use, with no separate training step (`src/lib/learning/`):

- **Feedback on findings.** Every finding has *Useful* / *Not relevant*. Each check builds a track record per contract type (`calibration.ts`). After 2 "not relevant" votes a check is lowered one severity level, after 3 it is muted for that contract type, and after 3 "useful" votes it is raised (never above High). Muted checks stay visible, collapsed, at the bottom of each review, and anyone can force a check on or off from the Learning page.
- **Flagged misses.** *Flag a miss* on a review records something the checks didn't catch. The Learning page turns each one into a suggested business rule built around the passage's most distinctive phrase (`suggest.ts`), created in one click.
- **Corrections.** Changing a contract's type, or a clause's type on a repository contract, is stored as a confirmed example. A new contract or clause that closely matches a confirmed example takes the team's label (`classifier.ts`, nearest neighbour; thresholds measured on our contracts: same template scores 0.7+, unrelated contracts at most 0.33). Otherwise the keyword rules decide.
- **The repository.** Every contract filed there refines what "standard" means per type: expected clauses, usual wording and suggested text.

Every change in behaviour is logged with its reason on the Learning page, and lessons survive if the review they came from is deleted.

## Storage

Data lives in Postgres (Prisma, migrations in `prisma/migrations`). Contract files go to a private Vercel Blob store when `BLOB_READ_WRITE_TOKEN` is set, otherwise to `storage/` on disk (git-ignored). Files are always served through `/api/files/[id]`, behind the sign-in, never from a public URL.

## Exporting everything and rebuilding elsewhere

The tool is built so it can be moved, for example into an internal ERP, without losing data, rules or behaviour:

- **Full export**: admins can download everything from the Team page ("Export everything"), or run `npm run export -- out.zip`. The zip holds every table, every contract file, the code-defined knowledge (`knowledge.json`), the schema and migrations, the rebuild guide and the parity fixtures, with a checksum for each part. `npm run import -- out.zip` loads it into an empty database. Format: `docs/rebuild/export-format.md`.
- **Rebuild guide**: `docs/rebuild/` describes the architecture, data model, every endpoint, every screen and the design system, the review engine rule by rule, and the learning and AI features. Start with `docs/rebuild/README.md`.
- **Knowledge in code**: `npm run knowledge` writes `docs/rebuild/knowledge.json` (contract and clause types, legal rules, thresholds, prompts); `npm run knowledge -- --check` fails if it is out of date.
- **Engine parity**: the review engine is a pure function (`computeReview` in `src/lib/review/engine.ts`). `npm run spec` runs it on invented contracts in `spec/fixtures` and compares with `spec/expected`, so a rebuilt engine can prove it gives the same results.
