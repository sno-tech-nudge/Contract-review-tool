# Configuration, hosting and security

How the current build is configured and hosted, and what each piece becomes in a rebuild. For endpoints and their access checks see `api.md`; for the request flows see `architecture.md`.

## Environment variables

Annotated in `.env.example`. None of their values are in the repository or in exports.

| Variable | Required | Used by | Meaning |
| --- | --- | --- | --- |
| `DATABASE_URL` | yes | `src/lib/db.ts` | Pooled Postgres connection for the app. On Vercel it may instead come from `POSTGRES_PRISMA_URL` or `POSTGRES_URL` (with or without a prefix): `scripts/database-env.mjs` resolves whichever name the Neon or Supabase integration set. |
| `DIRECT_URL` | yes | Prisma migrations | Direct (non-pooled) connection used by `prisma migrate deploy`. Resolved the same way (`DATABASE_URL_UNPOOLED`, `POSTGRES_URL_NON_POOLING`, ...). |
| `BLOB_READ_WRITE_TOKEN` | on Vercel | `src/lib/storage.ts`, `/api/upload` | Private Vercel Blob store for contract files. Empty: files go to `STORAGE_DIR` on disk, which only works where the filesystem is writable (not on Vercel). |
| `STORAGE_DIR` | no | `src/lib/storage.ts` | Disk folder for files when there is no Blob store. Default `storage`. |
| `APP_PASSWORD` | on Vercel | `src/middleware.ts`, `src/lib/auth.ts` | Turns sign-in on, and is the team password until the first personal account exists. On Vercel without it, every request gets 503 (fail closed). Locally, empty means no sign-in. |
| `AUTH_SECRET` | recommended | `src/lib/auth.ts` | Mixed into session tokens. Changing it, or `APP_PASSWORD`, signs everyone out. |
| `GEMINI_API_KEY` | no | `src/lib/ai/provider.ts`, `src/lib/ai/gemini.ts` | Turns on the AI review and written Ask answers with Google Gemini. Without any AI key every rule-based check still runs and Ask returns the most relevant clauses and findings. Use a key from a Google Cloud project with billing switched on (see "Security model"). |
| `GOOGLE_API_KEY` | no | `src/lib/ai/provider.ts` | Same as `GEMINI_API_KEY`; wins when both are set. |
| `GEMINI_MODEL` | no | `src/lib/ai/provider.ts` | Gemini model id. Default `gemini-3.8-flash`. |
| `ANTHROPIC_API_KEY` | no | `src/lib/ai/provider.ts`, `src/lib/ai/claude.ts` | Fallback: Claude writes the AI review and Ask answers only when no Gemini key is set. |
| `ANTHROPIC_MODEL` | no | `src/lib/ai/provider.ts` | Claude model id for the fallback. Default `claude-opus-5-5`. |
| `SLACK_SIGNING_SECRET`, `SLACK_BOT_TOKEN` | no | `src/lib/slack/client.ts` | Switch on the Slack reviewer (`/review-contract`, api.md 4.10). The signing secret checks that requests come from the Slack app; the bot token (`xoxb-`) opens the form, reads attached files and sends direct messages. Without both, the Slack routes answer 404. |
| `APP_URL` | no | `src/lib/slack/client.ts` | The site's public address for links in Slack messages. Empty: the address Slack called. |
| `VERCEL`, `VERCEL_ENV`, `VERCEL_GIT_COMMIT_SHA` | set by Vercel | storage, export | Detect the read-only filesystem; label exports with the environment and commit. |

## Hosting today

- **Vercel**, project `contractreviewtool`, functions pinned to Mumbai (`vercel.json`, region `bom1`) next to the database.
- **Build**: `npm run vercel-build` runs `scripts/vercel-build.mjs`: resolve the database URLs, `prisma generate`, `prisma migrate deploy` (retried three times, since serverless Postgres can be asleep), `next build`. Missing configuration is explained in the build log.
- **Postgres** (Neon or Supabase) in `ap-south-1`. Schema changes are Prisma migrations in `prisma/migrations`, applied on every deploy.
- **Files**: private Vercel Blob. Never public URLs: files reach the browser only through `/api/files/[id]`, which checks the session and streams.
- **Node 24** (pinned in `package.json`; the PDF library needs it).

Constraints that shaped the design, and what a rebuild may relax:

| Constraint | Effect in this build | In an ERP |
| --- | --- | --- |
| 4.5 MB request and response limit | Browsers upload straight to Blob (`src/lib/upload-client.ts` + `/api/upload`); ingest routes receive only the Blob pathname. | Can accept uploads directly if the ERP has no such limit; keep the 25 MB file cap or set your own. |
| Read-only filesystem | All writes go through `src/lib/storage.ts`. | Use the ERP's document store; keep one module that owns file access. |
| Hobby plan: 12 functions | Related routes share a function where possible. | No effect. |
| Function time (300 s) | Reviews run in the background with `after()` and the browser polls `Review.stage`. Large exports use the command line. | Use the ERP's job queue for reviews, AI reviews and exports. |
| Cold starts | The embedding model downloads on first use per instance and is cached on disk; if it fails, word matching takes over. | Run the model once in a long-lived service, or swap it (see `learning-and-ai.md`). |

## Security model

- **Two ways to sign in** (`src/lib/auth.ts`, `src/lib/users.ts`, `src/middleware.ts`):
  - **Personal accounts** (`User` table) with roles `admin`, `legal`, `member`. Passwords are scrypt hashes; new people get a one-time setup link valid for 7 days. Person sessions last 30 days.
  - **Team password** (`APP_PASSWORD`): works only until the first personal account exists, so the team can create it. Sessions last 12 hours.
  - The session cookie is `cr_session`: `<base64url JSON payload>.<base64url HMAC-SHA256>`, keyed by `AUTH_SECRET` (or `contract-review:<APP_PASSWORD>` when `AUTH_SECRET` is empty). The payload is `{ userId, name, role, expires }`. The middleware checks the signature on every page and API route except `/login`, `/api/auth/login`, `/setup` and `/api/auth/setup` (static assets are outside its matcher), so a new route is protected automatically. Whether the account is still active is checked on the server, which can reach the database.
- **Roles**: admins manage people, export everything and change settings; legal reviewers' feedback votes count double in calibration; members review. `api.md` lists the check on each endpoint.
- **Contract data** goes to an AI service only when an AI key is set (AI review and Ask): to Google when `GOOGLE_API_KEY` or `GEMINI_API_KEY` is set, otherwise to Anthropic when `ANTHROPIC_API_KEY` is set. Google's Gemini API terms treat the two tiers differently. On the free tier ("Unpaid Services") Google may use prompts and responses to improve its products and human reviewers may read them, and the terms say not to send confidential information. With a Google Cloud project that has an active billing account ("Paid Services") prompts are not used to improve Google's products and are logged only for a limited time for policy enforcement. Use a key from a billed project. The embedding model runs inside the app; contract text is not sent to Hugging Face (only the model files are downloaded from it).
- **Untrusted text**: contract text is data. The AI prompts say so explicitly. Word files are shown as HTML converted by mammoth (`/api/files/[id]/html`); a rebuild should sanitise that HTML before display.
- **Text hygiene**: Postgres rejects NUL bytes, so `extract.ts` strips them.

### In an ERP

- Replace both sign-in methods with the ERP's single sign-on. Map ERP groups to the three roles; keep "legal counts double" as a property of the role, since calibration depends on it (`FindingFeedback.weight` stores the weight per vote, so past votes keep theirs).
- Keep the rule that files are served only after an access check, never from public URLs.
- If the ERP has row-level permissions, the natural unit is the `Document` (and its reviews); today every signed-in person can see every contract.

## Local development

See the README: `npm run db:local` (Prisma's local Postgres; add `&connection_limit=1&pgbouncer=true` to its URLs), `npx prisma migrate deploy`, `npm run dev` (Turbopack; webpack dev mode breaks pdf.js v5). `npm run lint` is `tsc --noEmit`.

## Commands that matter for a migration

| Command | What it does |
| --- | --- |
| `npm run export -- [out.zip] [--no-files]` | Full export (see `export-format.md`) |
| `npm run import -- <zip> [--replace]` | Load an export into an empty (or wiped) database |
| `npm run knowledge [-- --check]` | Regenerate `docs/rebuild/knowledge.json` / fail if it is stale |
| `npm run spec [-- --update]` | Parity check of the review engine against `spec/` |
| `npm run eval [-- --words-only]` | Accuracy against the private gold set in `eval/gold` (real contracts, never committed) |
