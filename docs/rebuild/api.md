# HTTP API and page data reference

This document describes every HTTP endpoint of the contract review tool, the sign-in middleware in front of them, and the data each server-rendered page reads straight from the database. It is written for a team rebuilding the tool inside an ERP with a React front end and any back end. Everything here was read from the code; file paths are given so each statement can be checked.

Contents:

1. Conventions
2. Sign-in and access control (middleware, sessions, accounts)
3. Shared input handling (uploads, ingestion, errors)
4. Endpoint reference
5. Learning events
6. Value lists used by the endpoints
7. Server-rendered pages and the data they load
8. Suggested endpoint list for a React SPA (suggestion only)
9. Inconsistencies and gaps found while documenting

---

## 1. Conventions

- All endpoints are Next.js 15 App Router route handlers under `src/app/api/**/route.ts`. Paths below use `:id` for the dynamic `[id]` segment. Ids are Prisma `cuid()` strings, except built-in legal rule ids (fixed strings such as `fcra-registration`, from `src/lib/checks/legal/rules.ts`).
- Request bodies are JSON unless stated otherwise. Almost every handler reads the body with `request.json().catch(() => ({}))`, so a missing or malformed body is treated as an empty object rather than an error (exceptions are noted).
- Handled errors use `jsonError(message, status)` from `src/lib/api.ts`, which always returns `{ "error": string }` with the given status (default 400).
- Errors a handler does not catch (database errors, a missing stored file, a failed re-run) fall through to Next.js, which returns a bare 500 response that is not the `{ error }` shape. Section 9 lists where this happens.
- Functions run in the Mumbai region (`vercel.json`: `"regions": ["bom1"]`). Handlers that set `export const runtime = "nodejs"` say so below; the others use the default Node.js runtime as well. `maxDuration` (seconds) is given where a handler sets it; otherwise the Vercel project default applies.
- Dates in JSON are ISO 8601 strings (Prisma `DateTime` serialised by `NextResponse.json`).
- Fields that hold lists in the database are semicolon-joined strings (for example `Document.tags`, `BusinessRule.appliesTo`). Endpoints that return raw rows return them in that form.

Environment variables mentioned in this document (names only): `APP_PASSWORD`, `AUTH_SECRET`, `VERCEL`, `NODE_ENV`, `BLOB_READ_WRITE_TOKEN`, `STORAGE_DIR`, `GEMINI_API_KEY`, `GOOGLE_API_KEY`, `GEMINI_MODEL`, `ANTHROPIC_API_KEY`, `ANTHROPIC_MODEL`, `VERCEL_GIT_COMMIT_SHA`, `VERCEL_ENV`.

---

## 2. Sign-in and access control

### 2.1 Three operating modes

Decided by `authEnabled()` in `src/lib/auth.ts` (true when `APP_PASSWORD` is set) and by `VERCEL` in `src/middleware.ts`:

| Mode | Condition | Behaviour |
|---|---|---|
| Open (local development) | no `APP_PASSWORD`, not on Vercel | Middleware lets every request through. `currentUser()` returns a built-in admin `{ id: "local", name: "Local", email: "", role: "admin", kind: "local" }`, so every role check passes. |
| Closed (misconfigured hosting) | no `APP_PASSWORD`, `VERCEL` set | Fail closed. Every `/api/*` request gets `503 { "error": "Sign-in is not set up. Set APP_PASSWORD." }`; every page gets a 503 HTML notice explaining that `APP_PASSWORD` must be set. |
| Signed-in | `APP_PASSWORD` set | Every request except the public paths needs a valid session cookie. |

### 2.2 Middleware (`src/middleware.ts`)

- Matcher: every path except `_next/static`, `_next/image`, `brand/`, `fonts/` and `favicon.ico` (the `public/brand` and `public/fonts` folders are served without sign-in).
- Public paths (exact match, no cookie needed): `/login`, `/api/auth/login`, `/setup`, `/api/auth/setup`, `/api/slack/commands`, `/api/slack/interactions` (the Slack routes check Slack's request signature instead, section 4.10).
- For every request it passes through, it adds a request header `x-pathname` with the path. The root layout reads it to decide whether the page is public.
- It checks only the cookie's HMAC signature and expiry (`verifySessionToken`). It does not touch the database, so it cannot tell whether the account was switched off or whether a team-password session is still allowed. That second check happens in `currentUser()` (section 2.4), which pages always call (through the root layout) but most API routes do not.
- Without a valid cookie: `/api/*` returns `401 { "error": "Sign in to continue." }`; pages redirect (307) to `/login`, with `?next=<path and query>` unless the path is `/`.

### 2.3 Session cookie (`src/lib/auth.ts`, `src/lib/users.ts`)

- Name: `cr_session`. Set by `signIn()` with `httpOnly`, `secure` when `NODE_ENV` is `production`, `sameSite: lax`, `path: /`.
- Lifetime: 30 days (`SESSION_MAX_AGE`) for a person; 12 hours (`TEAM_SESSION_MAX_AGE`) for the team-password session.
- Format: `<payload>.<signature>`, both base64url. Payload is JSON `{ userId, name, role, expires }` where `expires` is milliseconds since the epoch. Signature is HMAC-SHA256 of the payload string with the key `AUTH_SECRET`, or, when that is unset, `contract-review:` followed by `APP_PASSWORD`. Comparison is constant-time.
- The team-password session has `userId: "team"`, `name: "Team"`, `role: "admin"`.
- `signIn()` also sets `User.lastSeenAt` to now for a person (not for the team session). `lastSeenAt` is only updated at sign-in.
- Sessions are stateless: there is no server-side session table and no revocation. Signing out only deletes the cookie in that browser.

### 2.4 Who is calling: `currentUser()` (`src/lib/users.ts`)

Returns `CurrentUser = { id, name, email, role: "admin" | "legal" | "member", kind: "person" | "team" | "local" }` or `null`. Cached per request with React `cache()`.

- Auth off: the local admin above.
- No cookie, bad signature or expired: `null`.
- Team session: a team admin `{ id: "team", name: "Team", email: "", role: "admin", kind: "team" }` only while there are no active accounts (`accountCount()` counts `User` rows with `active: true`); once any account exists it returns `null`.
- Person session: loads the `User` row; returns `null` if it no longer exists, is switched off (`active: false`) or has no password yet; otherwise the user with `kind: "person"`.

`actingUser()` is the same but never throws (used by `logLearning` so that background work can still log).

Roles (`ROLES` in `src/lib/users.ts`):

| Key | Label | Meaning in code |
|---|---|---|
| `admin` | Admin | May add people, change roles, switch accounts off or on, make setup links, download the full export, edit custom clauses. |
| `legal` | Legal reviewer | Feedback votes count double (`FindingFeedback.weight = 2`); may edit custom clauses. |
| `member` | Member | Cannot create, edit or delete custom clauses; otherwise the same as the others. |

### 2.5 Passwords and setup links (`src/lib/users.ts`, `src/lib/setup-link.ts`, `src/lib/auth.ts`)

- `MIN_PASSWORD = 10` characters. No other password rules.
- Password hash: scrypt with a random 16-byte salt and 64-byte key, stored as `scrypt:<salt base64>:<key base64>` in `User.passwordHash`. Verified with `timingSafeEqual`.
- Team password check: SHA-256 of the candidate compared, constant-time, with SHA-256 of `APP_PASSWORD`.
- Setup links: `createSetupLink(userId, origin)` makes a random 32-byte token (base64url), stores only its SHA-256 in `User.setupHash` and sets `User.setupExpires` to now plus 7 days (`SETUP_DAYS`). A new link replaces any earlier one. The link is `<origin>/setup?token=<token>`, where origin comes from `originOf(request)`: `x-forwarded-proto` and `x-forwarded-host` headers if present, else the request URL.
- Recovery without an admin: `npm run setup-link -- <email> <site address>` (`scripts/setup-link.ts`) calls the same `createSetupLink` with the given site's origin, for an active account found by lower-cased email, and logs a `team` learning event "A new setup link for `<name>` was made from the command line." It refuses unknown emails, switched-off accounts and anything that is not a web address. It talks to whichever database `DATABASE_URL` names, so it needs the live database address (README "Locked out").
- `userForSetupToken(token)` finds an active user whose `setupHash` equals the token's SHA-256 and whose `setupExpires` is in the future.
- Accounts are never deleted through the API; they are switched off (`active: false`).

### 2.6 Access summary

"Any signed-in user" below means the middleware let the request through: in signed-in mode, any request carrying a validly signed, unexpired cookie, including the cookie of an account that has since been switched off and a team-password cookie after accounts exist (see section 9). Only routes marked "checks `currentUser()`" re-check the account.

| Endpoint | Who may call it |
|---|---|
| `POST /api/auth/login` | Anyone (public) |
| `POST /api/auth/setup` | Anyone holding a valid setup token (public) |
| `POST /api/auth/logout` | Any signed-in user (not in the public list; a signed-out call gets the 401) |
| `POST /api/team` | Before any account exists: team-password session (or local mode). Afterwards: admins only. Checks `currentUser()`. |
| `PATCH /api/team/:id` | Admins only. Checks `currentUser()`. |
| `GET /api/admin/export` | Admins only (includes team-password session while no accounts exist, and local mode). Checks `currentUser()`. |
| `POST /api/custom-clauses`, `PATCH`/`DELETE /api/custom-clauses/:id` | Anyone whose `currentUser()` role is not `member` (a `null` user passes this check) |
| `POST /api/register`, `PATCH`/`DELETE /api/register/:id` | Signed-in admins and legal reviewers: `null` user → `401 "Sign in again."`, `member` → `403` |
| `POST /api/library` with an `.xlsx` file (a legal review), `PATCH /api/library/:id` with `status` | Admins and legal reviewers: a `null` user or a `member` → `403`. Checks `currentUser()`. PDF imports and type corrections stay open to any signed-in user |
| Every other endpoint | Any signed-in user, no further check |

---

## 3. Shared input handling

### 3.1 Contract uploads: `readContractUpload(request)` (`src/lib/api.ts`)

Used by `POST /api/reviews`, `POST /api/repository`, `POST /api/intake` and `POST /api/library`. Accepts two request formats.

**A. JSON (used when Vercel Blob is configured; the browser has already uploaded the file, see `POST /api/upload` and `src/lib/upload-client.ts`).** Chosen when `Content-Type` contains `application/json`.

| Field | Type | Rules |
|---|---|---|
| `blobPathname` | string | Required. Must start with `uploads/`, must not contain `..`, and Blob must be configured (`BLOB_READ_WRITE_TOKEN`), otherwise `keyForUploadedBlob` throws (reported as a 500, see 3.3). The stored key becomes `blob:<pathname>`. |
| `fileName` | string | Required. Truncated to 255 characters. Its extension decides the file type. |
| `ocrPages` | `(string \| null)[]` | Optional. Text recognised in the browser for each page of a scanned PDF (see 3.2). |
| any other field | string or boolean | Passed on as a string in `fields` (for example `contractType`, `entity`, `isTemplate`). Other value types are dropped. |

The file is read back from Blob storage; if it is over 25 MB the request fails with `IngestError("Files must be 25 MB or smaller.")`.

**B. Multipart form (local development, or whenever Blob is not configured).**

| Part | Type | Rules |
|---|---|---|
| `file` | file | Required; `size` at most 25 MB (`MAX_UPLOAD_BYTES = 25 * 1024 * 1024`). |
| `ocrPages` | string | Optional JSON array as above; ignored if it is not valid JSON. |
| any other text part | string | Passed on in `fields`. |

Missing file in either form: `IngestError("Attach a file.")`.

Note that on Vercel a request body over 4.5 MB fails before reaching the function, which is why the JSON form exists.

### 3.2 Ingestion: `ingestFile(buffer, fileName, opts)` (`src/lib/contracts/ingest.ts`)

Used by `POST /api/reviews`, `POST /api/repository` and `POST /api/reviews/:id/to-repository`.

1. File type from the extension (`mimeFor` in `src/lib/extract.ts`): `.pdf` (`application/pdf`), `.docx` (`application/vnd.openxmlformats-officedocument.wordprocessingml.document`), `.txt` (`text/plain`). Anything else: `IngestError("Only PDF, Word (.docx) and plain text files are supported.")`.
2. Text extraction: PDF per page with unpdf; Word and text as a single page. If extraction throws, the error is logged and becomes an `IngestError` naming the likely cause:
   - A password or encryption error: "This PDF is password-protected. Save a copy without the password and upload that."
   - Another PDF error: "This PDF could not be opened. It may be damaged: save a fresh copy (for example with Print to PDF) and upload it again."
   - Word: "This Word file could not be opened. It may be damaged, or an old .doc file renamed to .docx: open it in Word, save it as .docx and upload it again."
   - Otherwise: "This file could not be read. Check that it opens on your computer and upload it again."
3. OCR merge (`mergeOcr`): `ocrPages` is used only if it is an array with exactly one entry per page and at most 2,000,000 characters in total; an entry replaces a page only when that page has fewer than 30 non-space characters (`SCANNED_PAGE_CHARS`). If any page was replaced, `Document.textSource = "ocr"`, otherwise `"pdf"` (also for Word and text files).
4. Fewer than 50 non-space characters in total: for a PDF `IngestError("No readable text found. If this is a scanned PDF, upload it again here and let the text recognition finish.")`; for Word or text `IngestError("This file has almost no text in it, so there is nothing to read. Check it is the full contract.")`.
5. Contract type guess (keyword rules plus learned nearest-neighbour examples), clause segmentation, clause type learning, and clause meaning vectors. Computing vectors writes new rows to the `Embedding` table (a cache keyed by a hash of model and text). Vectors have a 40-second budget (`EMBED_BUDGET_MS`): if the model is slow to load or the contract is very long, the file is stored without them (clause types from word matching only) instead of the upload timing out.
6. File storage: if the file is not already in storage (multipart upload, or `to-repository`), `saveFile` stores it at `blob:contracts/<YYYY-MM>/<uuid><ext>` in the private Blob store, or at `<YYYY-MM>/<uuid><ext>` under `STORAGE_DIR` (default `storage/`) on disk. On Vercel without Blob, it throws "File storage is not configured. Connect a Vercel Blob store to this project (BLOB_READ_WRITE_TOKEN)."
7. Writes one `Document` row (`kind`, `title` from `opts.title` or the file name with the extension removed and `_`/`-` turned into spaces, `fileName`, `mimeType`, `size`, `storageKey`, `contractType` = the given type or the guess, `entity` = the given entity if valid else detected from the text, `counterparty`, `tags`, `isTemplate`, `pageCount`, `textSource`, `text`, `pagesJson`) and one `Clause` row per segment (`position`, `heading` up to 200 characters, `text`, `clauseType`, `page`).
8. Training example: if a contract type was given and `opts.learnType !== false`, `learnContractType` upserts a `TrainingExample` (`kind: "contract_type"`, `sourceId` = the new document id, `label` = the type, `text` = first 6,000 characters of flattened text) and logs a `contract_type` learning event if the type differs from the guess.
9. On any failure, if the file had been uploaded directly to Blob (`opts.storageKey` set), that blob is deleted.

### 3.3 Error mapping: `handleError(err)` (`src/lib/api.ts`)

Used by the three upload routes and `to-repository`.

- `IngestError` becomes `422 { error: <message> }`.
- An error whose message mentions "storage is not configured" becomes `500 { error: <that message> }`.
- Anything else is logged and becomes `500 { error: "Something went wrong while processing the file. Please try again." }`. This includes an invalid `blobPathname` ("invalid upload") and a blob that cannot be read ("File not found in storage.").

---

## 4. Endpoint reference

### 4.1 Authentication

#### POST /api/auth/login

Source: `src/app/api/auth/login/route.ts`. Public. Called by the HTML form on `/login` (not by `fetch`), so it answers with redirects.

Request: form data (`application/x-www-form-urlencoded` or multipart).

| Field | Type | Rules |
|---|---|---|
| `email` | string | Trimmed and lower-cased. If empty, the request is treated as a team-password sign-in. |
| `password` | string | Account password, or the team password. |
| `next` | string | Where to go afterwards. Accepted only if it starts with `/` and not with `//`; otherwise `/`. |

Behaviour and responses (all `303 See Other`):

- Auth off: redirect to `next`.
- With `email`: finds the user by email; succeeds only if the account is active, has a password and the password matches.
- Without `email`: succeeds only if there are no active accounts and the password equals `APP_PASSWORD`.
- Failure: waits 800 ms, then redirects to `/login?error=1` (plus `&next=<next>` when `next` is not `/`).
- Success as a person: sets the `cr_session` cookie (30 days), updates `User.lastSeenAt`, redirects to `next`.
- Success with the team password: sets a 12-hour team cookie and redirects to `/team` (where the first admin account is created).

#### POST /api/auth/logout

Source: `src/app/api/auth/logout/route.ts`. Any signed-in user. No body. Deletes the `cr_session` cookie and redirects `303` to `/login`. The token itself is not revoked.

#### POST /api/auth/setup

Source: `src/app/api/auth/setup/route.ts`. Public. Called by the HTML form on `/setup`.

Request: form data.

| Field | Type | Rules |
|---|---|---|
| `token` | string | The one-time token from the setup link. |
| `password` | string | At least 10 characters. |
| `confirm` | string | Must equal `password`. |

Responses (all `303`):

- Invalid, used or expired token (or a switched-off account): redirect to `/setup?token=<token>&error=link`.
- Password too short: `/setup?token=<token>&error=short`.
- Passwords differ: `/setup?token=<token>&error=match`.
- Success: sets `User.passwordHash`, clears `setupHash` and `setupExpires` (the link stops working), logs a `team` learning event "`<name>` set up their account.", sets a 30-day session cookie and redirects to `/`.

### 4.2 Team

#### POST /api/team

Source: `src/app/api/team/route.ts`. Two uses: creating the first admin account (team-password session) and adding a person (admin).

Request JSON:

| Field | Type | Rules |
|---|---|---|
| `name` | string | Trimmed, cut to 80 characters; required. |
| `email` | string | Trimmed, lower-cased; must match `^[^\s@]+@[^\s@]+\.[^\s@]+$`; must not already exist (active or not). |
| `role` | `"admin" \| "legal" \| "member"` | Second use only. Anything else becomes `member`. |
| `password` | string | First use only; at least 10 characters. |

Validation order and errors (all `{ error }`):

1. `400 "Enter a name."`
2. `400 "Enter a valid email address."`
3. `400 "Someone with that email is already on the team."`
4. If there are no active accounts: `403 "Sign in with the team password first."` unless the caller is the team session or local mode; then `400 "Use a password of at least 10 characters."`.
5. Otherwise: `403 "Only admins can add people."` unless the caller's role is `admin`.

Success, first account: creates `User` (`role: "admin"`, hashed password), logs a `team` event ("... created the first admin account. From now on everyone signs in with their own account."), sets a 30-day session cookie for the new user, returns `200 { "ok": true, "first": true }`. From then on the team password no longer works.

Success, adding a person: creates `User` (no password), creates a setup link (section 2.5), logs a `team` event ("`<admin>` added `<name>` to the team."), returns `200 { "id": string, "setupUrl": string }`. The UI shows the link once; it is not stored in plain text.

#### PATCH /api/team/:id

Source: `src/app/api/team/[id]/route.ts`. Admins only.

Request JSON (all optional):

| Field | Type | Rules |
|---|---|---|
| `role` | string | Applied only if it is a valid role key; otherwise ignored. |
| `active` | boolean | `false` switches the account off, `true` back on. |
| `newLink` | boolean | `true` makes a new setup link (for a forgotten password), replacing any earlier link. The current password keeps working until a new one is set. |

Errors:

- `403 "Only admins can change the team."`
- `404 "Person not found."`
- `400 "The team needs at least one admin. Make someone else an admin first."` when the target is an admin, there is no other active admin, and the request either sends any `role` other than `"admin"` (even an invalid one) or `active: false`.
- `400 "You cannot switch off your own account."`

Side effects: updates `User.role` and/or `User.active`; logs `team` events for a role change ("`<admin>` made `<name>` `<role label>`."), switching off and switching back on.

Response: `200 { "ok": true, "setupUrl"?: string }` (`setupUrl` present only when `newLink` was true).

### 4.3 Uploads and stored files

#### POST /api/upload

Source: `src/app/api/upload/route.ts`. Any signed-in user. Issues a short-lived client token so the browser can upload straight to the private Vercel Blob store (the `upload()` helper from `@vercel/blob/client`, version 2.8.2, calls this with `handleUploadUrl: "/api/upload"`).

- If Blob is not configured: `400 { error: "Direct uploads are not configured." }`.
- Request body: the `@vercel/blob` `HandleUploadBody`. The browser sends `{ "type": "blob.generate-client-token", "payload": { "pathname": string, "clientPayload": string | null, "multipart": boolean } }`. The body is read with `request.json()` without a fallback, so malformed JSON gives an unhandled 500.
- Rules applied in `onBeforeGenerateToken`: `pathname` must start with `uploads/` and end in `.pdf`, `.docx`, `.txt`, `.xlsx` or `.csv` (case-insensitive), else `400 { error: "Only PDF, Word, text or reviewed clause library (.xlsx or .csv) files can be uploaded." }`. `.xlsx` and `.csv` are there only for the clause library's legal review import; `POST /api/library` checks the role, and the contract ingest routes refuse it as an unsupported file. The token allows only the MIME types above plus `application/vnd.openxmlformats-officedocument.spreadsheetml.sheet`, `text/csv` and `application/vnd.ms-excel`, at most 25 MB, and adds a random suffix to the pathname. The token is valid for one hour (library default).
- Response: `200 { "type": "blob.generate-client-token", "clientToken": string }`.
- No `onUploadCompleted` callback is registered, so Vercel never calls back. A `blob.upload-completed` body would require a valid `x-vercel-signature` and would anyway be blocked by the middleware (no cookie).
- Any other error: `400 { error: <message> }` or `"Upload failed."`.

The browser (`src/lib/upload-client.ts`) uploads to `uploads/<file name with characters outside [\w.\- ()] replaced by _>`, then posts `{ blobPathname, fileName, ...fields, ocrPages? }` as JSON to the ingest route.

#### GET /api/files/:id

Source: `src/app/api/files/[id]/route.ts`. Any signed-in user. `runtime = "nodejs"`. `:id` is a `Document` id (a review or a repository contract).

Query: `download` (presence only, any value). When present the file is sent as an attachment, otherwise inline (the PDF viewer loads it this way).

Response: `200`, body is the stored file streamed without buffering (Blob stream, or the disk file). Headers:

- `Content-Type`: `Document.mimeType`
- `Content-Length`: `Document.size`
- `Content-Disposition`: `inline` or `attachment`, with `filename*=UTF-8''<url-encoded Document.fileName>`
- `Cache-Control`: `private, max-age=3600`

Errors: `404 { error: "File not found." }` if no such document. A document whose file is missing from storage throws and gives an unhandled 500.

#### GET /api/files/:id/html

Source: `src/app/api/files/[id]/html/route.ts`. Any signed-in user. `runtime = "nodejs"`.

Converts a stored Word document to HTML with mammoth (`docxToHtml` in `src/lib/extract.ts`) for the viewer. Despite the name, it returns JSON, not an HTML page:

- `200 { "html": string }` (the HTML fragment; mammoth output, not sanitised on the server; the viewer inserts it with `dangerouslySetInnerHTML` in `src/components/viewer/HtmlViewer.tsx`).
- `404 { error: "File not found." }`
- `400 { error: "Not a Word document." }` when `mimeType` is not the `.docx` type.

PDFs are rendered in the browser with pdf.js from `GET /api/files/:id`; plain-text documents are rendered from `Document.text`, which the review and repository pages pass in for `text/plain` files only.

### 4.4 Reviews

#### POST /api/reviews

Source: `src/app/api/reviews/route.ts`. Any signed-in user. `runtime = "nodejs"`, `maxDuration = 300`.

Request: contract upload (section 3.1). Fields used:

| Field | Rules |
|---|---|
| `contractType` | Used only if it is a valid contract type key (section 6); otherwise the type is detected. A valid value is a person's choice and records a training example (section 3.2, step 8). |
| `entity` | Used if it is a valid entity key, otherwise detected from the text. (The current upload screen sends only `contractType`.) |

Side effects:

1. `ingestFile` with `kind: "REVIEW"` (writes `Document`, `Clause`, maybe `TrainingExample`, `Embedding`, a learning event; stores the file).
2. Creates a `Review` row: `status: "PROCESSING"`, `stage: "Reading the contract"`, `contractType` = the document's type (or `other`), `resultJson: "{}"`.
3. Starts background work with `after()`: `runReviewInBackground(documentId, reviewId)` (`src/lib/review/background.ts`) runs all checks after the response has been sent. As it moves through the stages it writes `Review.stage`: "Reading the contract", "Splitting it into clauses", "Comparing wording with the repository and clause library", "Checking the law", "Checking business rules", "Scoring the risk" (`REVIEW_STAGES` in `src/lib/review/engine.ts`). On success it writes `status: "COMPLETE"`, `stage: ""`, `error: ""`, `riskScore`, `contractType` and `resultJson` (a `ReviewResult`, see `src/lib/review/types.ts`). On failure it writes `status: "FAILED"`, `stage: ""`, `error: "The checks could not finish on this contract. Try running them again; if it keeps failing, the file may be damaged."`. The run also seeds the starter business rules the first time (`ensureStarterRules`, writes `BusinessRule` and `Meta`), may update `Document.contractType`, and writes `Embedding` cache rows. If AI is configured the stored result has `ai.status = "pending"`; the review page then calls `POST /api/reviews/:id/ai`.

Response: `200 { "id": string }` (the review id) as soon as the file is stored and read. Errors: as in section 3.3 (422 for unreadable or unsupported files, 500 otherwise).

#### GET /api/reviews/:id

Source: `src/app/api/reviews/[id]/route.ts`. Any signed-in user. Progress of a review; the progress screen polls it every 1.2 seconds while `status` is `PROCESSING`.

Response: `200 { "status": "PROCESSING" | "COMPLETE" | "FAILED", "stage": string, "error": string, "createdAt": string }`. Error: `404 { error: "Review not found." }`.

#### DELETE /api/reviews/:id

Same file. Any signed-in user.

Side effects: deletes the review's `Document` row, which cascades to its `Clause` rows and every `Review` of that document; `FindingFeedback.reviewId` and `MissedIssue.reviewId` are set to null (the lessons are kept); then deletes the stored file. `TrainingExample` and `Embedding` rows are left in place. No learning event.

Response: `200 { "ok": true }`. Error: `404 { error: "Review not found." }`.

#### POST /api/reviews/:id/ai

Source: `src/app/api/reviews/[id]/ai/route.ts`, which calls `addAiReview` (`src/lib/ai/add.ts`, also used by the Slack reviewer). Any signed-in user. `runtime = "nodejs"`, `maxDuration = 300`. No body.

Adds the AI's summary, key terms and extra risks to a finished review. Calls `aiReview` (`src/lib/ai/review.ts`) with the title, contract type, signing entity, the whole contract text, the existing non-pass findings and what the checks understood of the deal (`result.deal`: our role, whose paper, source of funds, escalation). The provider comes from `aiProvider()` (`src/lib/ai/provider.ts`): Google Gemini (`generateContent` over REST, JSON output, model `GEMINI_MODEL` or `gemini-3.8-flash`) when `GOOGLE_API_KEY` or `GEMINI_API_KEY` is set, else Claude (Anthropic Messages API with structured output, model `ANTHROPIC_MODEL` or `claude-opus-5-5`) when `ANTHROPIC_API_KEY` is set. The answer is then checked against the contract: a key term or risk whose quote is not found word for word in the contract is dropped (see `learning-and-ai.md` 2.1.4).

Errors before the call: `400 { error: "AI review is not configured." }` (no AI key), `404 { error: "Review not found." }`.

Side effects: rewrites `Review.resultJson`: `summary` (AI), `summarySource: "ai"`, `keyTerms` (each with a `page` found by matching the first 50 characters of its quote), `findings` (previous `check: "ai"` findings replaced by the new ones with the team's calibration applied by rule key and contract type, as on a re-run, then re-sorted), `ai: { status: "done", model, discarded }` (`discarded` = how many AI key terms and risks were dropped by the quote check), and `deal.role` (`source: "ai"`) when the checks found no role and the AI quoted one that is in the contract. If the AI call fails, only `ai` changes, to `{ status: "failed", model, error }`. `error` is a plain-words message:

- Gemini: "The AI service turned the request down. An admin can find the reason in the server logs." (401, 403, or an error about the API key); "The AI model is not available. An admin can find the reason in the server logs." (404); "The AI service's usage limit was reached. Try again in a minute." (429); "The Gemini service is busy or unavailable. Try again in a minute." (5xx); "The AI service returned an error (`<status>`)." (other; Google's own message goes only to the server log); "Gemini declined to read this contract (`<reason>`)."; "The AI answer was cut short."; "Gemini stopped without a usable answer (`<reason>`)."
- Claude: "The AI service turned the request down. An admin can find the reason in the server logs.", "The AI service is busy. Try again in a minute.", "The AI service returned an error (`<status>`).", "The model declined to review this document."
- Either: "The AI review returned an unexpected format.", "The AI service took too long to answer. Try again." (the Gemini call is cut off after 280 seconds), or the error's own message.

`Review.riskScore` is recalculated either way.

Response: always `200 { "status": "done" | "failed", "error"?: string }` once the review exists.

#### POST /api/reviews/:id/ask

Source: `src/app/api/reviews/[id]/ask/route.ts`, logic in `src/lib/ai/ask.ts`. Any signed-in user. `runtime = "nodejs"`, `maxDuration = 120`.

Request JSON:

| Field | Type | Rules |
|---|---|---|
| `question` | string | Trimmed, cut to 2,000 characters; required. |
| `history` | `{ role: "user" \| "assistant", content: string }[]` | Optional. Entries with another role or empty content are dropped; each `content` is cut to 8,000 characters. Only the last 8 turns are sent to the model. |

Errors before streaming: `400 { error: "Ask a question." }`; `404 { error: "This review is not ready yet." }` if the review does not exist or its status is not `COMPLETE`.

Context building (`buildContext`): re-segments the stored page text into clauses; ranks clauses by meaning against the question (embeddings, falling back to TF-IDF word overlap); the top 5 clause ids are the "sources". If the total clause text (each clause capped at 4,000 characters) is at most 180,000 characters every clause is given to the model, otherwise the 40 best ranked. Also included: the result summary, key terms, entity profile, contract facts, all findings (non-pass first) and the business rules and required custom clauses that apply to this contract type and entity. Side effect: `Embedding` cache rows for the question and clauses. Nothing else is written.

Response: `200`, `Content-Type: application/x-ndjson; charset=utf-8`, `Cache-Control: no-store`. The body is a stream of JSON objects, one per line (`\n`-terminated). Event types (`AskEvent` in `src/lib/ai/ask.ts`):

| Event | Shape | When |
|---|---|---|
| `refs` | `{ "type": "refs", "refs": Ref[], "sources": string[] }` | Always first, exactly once. |
| `text` | `{ "type": "text", "text": string }` | Zero or more. Append each `text` to the answer in order. |
| `error` | `{ "type": "error", "message": string }` | At most once, after the streamed answer text (a citation check `text` can still follow it). |
| `done` | `{ "type": "done" }` | Always last. |

`Ref` is `{ "id": string, "kind": "clause" | "finding" | "rule", "title": string, "quote"?: string, "page"?: number }`:

- Clauses: ids `C1`, `C2`, … in document order; `title` is `<section>: <heading>` or the heading; `quote` is a 200-character excerpt; `page` is set.
- Findings: ids `F1`, `F2`, … in the order given to the model (issues and warnings before passes); `title`, `quote` and `page` from the finding.
- Rules: ids `R1`, `R2`, …, business rules first then required custom clauses; `title` is the rule or clause name; no quote or page.

`sources` lists the ids of the 5 clauses most related to the question (for example `["C4","C12","C3","C7","C1"]`).

The answer text cites these ids in square brackets, for example `[C4]`, `[F2]`, `[R1]`; the client turns them into links using `refs`.

Paths through the stream:

- No AI key: `refs`, one `text` (a fallback that starts "AI answers are switched off. Here is what the checks found." and lists the most related clauses and findings, or a summary and the top open findings when the question asks for a summary or overview), `done`.
- AI configured: `refs`, then one `text` per streamed piece of the answer from Gemini (`streamGenerateContent`, server-sent events; thinking parts are not forwarded) or, as the fallback, Claude. If the model stopped early, an extra `text` "\n\n(`<problem>`)": for Gemini "The AI answer was cut short.", "Gemini declined to read this contract (`<reason>`)." or "Gemini stopped without a usable answer (`<reason>`)."; for Claude "The answer was cut short." or "The model declined to answer this question.". If the call failed: `error` with the provider's message when it is about the key, the usage limit, the model not being available to the key, or the service being busy (the Gemini and Claude messages listed under `POST /api/reviews/:id/ai`), otherwise "Could not get an answer just now. Try again." (also when the Gemini stream is cut off after 120 seconds). Then, if the answer written so far cites a `[C…]`, `[F…]`, `[R…]` or `[G…]` id that is not in `refs`, one more `text`: "\n\n(Check: [`<id>`], ... does (or do) not match anything in this contract's material, so do not rely on that reference (or those references).)". Then `done`.

The HTTP status is 200 even when an `error` event is sent.

#### POST /api/reviews/:id/facts

Source: `src/app/api/reviews/[id]/facts/route.ts`. Any signed-in user. `maxDuration = 300`.

A reviewer corrects or adds facts that business rule exceptions depend on. Request JSON; every key is optional and only keys present are changed:

| Field | Type | Rules |
|---|---|---|
| `value` | number or numeric string, or `null`/`""` | Contract value in rupees. Commas, `₹` and spaces are removed before parsing. Must be a finite number at least 0. `null` or `""` clears it. |
| `months` | as above | Duration in months. |
| `employees` | as above | Counterparty headcount. |
| `counterparty` | string or `null` | Trimmed, cut to 200 characters; empty clears it. |

Errors: `404 { error: "Review not found." }`; `400 { error: "<label> must be a number." }` where label is "Contract value", "Duration" or "Counterparty employees" (nothing is saved in that case).

Side effects: writes `Document.factsJson` (JSON of the reviewer-supplied facts); logs a `facts` learning event ("Set the `<fields>` for "`<title>`"; its checks were run again.") if any key was present; then re-runs the review synchronously (`runReview` with the review id: rewrites `Review.resultJson`, `riskScore`, `contractType`, `status: "COMPLETE"`; keeps earlier AI findings and AI summary).

Response: `200 { "ok": true }`. A failing re-run is not caught (unhandled 500).

#### POST /api/reviews/:id/feedback

Source: `src/app/api/reviews/[id]/feedback/route.ts`. Any signed-in user.

A "useful" or "not relevant" vote on one finding. Request JSON:

| Field | Type | Rules |
|---|---|---|
| `findingId` | string | Must be the `id` of a finding in this review's stored result. |
| `verdict` | `"useful"`, `"not_relevant"` or `null` | `null` removes this review's vote on the finding. Anything else, including a missing field, is rejected. |
| `reason` | string | Kept only with `not_relevant` and only if one of `not_applicable`, `handled_elsewhere`, `misread`, `too_minor`, `other`; otherwise stored as `""`. |

Errors, in order: `404 "Review not found."`, `404 "Finding not found."`, `400 "Unknown verdict."`.

Side effects:

- Upserts `FindingFeedback` (unique on `reviewId` + `findingId`) with `verdict`, `reason`, `ruleKey` (the finding's `ruleKey`, or one derived from its id for older results, see `ruleKeyOf`), `check`, `title`, `contractType` (the review's), `userId`/`userName` (only for a person session) and `weight` (2 for a `legal` user, else 1). Or deletes it when `verdict` is `null`.
- Recomputes the calibration decision for that rule key and contract type; if the effect changed, logs a `rule` learning event (muted, lowered, raised or back to normal; thresholds in `THRESHOLDS`, `src/lib/learning/calibration.ts`). Reviews are not re-run; the change applies to the next run.

Response: `200 { "ok": true, "effect": "muted" | "downgraded" | "promoted" | null, "changed": boolean, "votes": { "useful": number, "notRelevant": number } }`. `votes` are weighted sums for that rule and contract type.

#### POST /api/reviews/:id/missed

Source: `src/app/api/reviews/[id]/missed/route.ts`. Any signed-in user.

Something a reviewer spotted that the checks did not. Request JSON:

| Field | Type | Rules |
|---|---|---|
| `note` | string | Trimmed, cut to 1,000 characters; required. |
| `quote` | string | Whitespace collapsed, trimmed, cut to 2,000 characters; optional. |
| `severity` | string | `critical`, `important`, `drafting` or `confirm` (`PICKABLE_SEVERITIES`); anything else, including an old `high`, `medium` or `low`, becomes `important`. |
| `page` | integer | Optional; non-integers become `null`. |

Errors: `404 "Review not found."`, `400 "Describe what was missed."`.

Side effects: creates a `MissedIssue` (`status: "open"`, the review's `contractType`, `userId`/`userName` for a person session); logs a `missed` learning event.

Response: `200`, the created `MissedIssue` row: `{ id, reviewId, contractType, quote, note, severity, page, status, userId, userName, createdAt }`.

#### POST /api/reviews/:id/rerun

Source: `src/app/api/reviews/[id]/rerun/route.ts`. Any signed-in user. `maxDuration = 300`.

Re-runs the checks, optionally as a different contract type or for a different entity. Also used to retry a failed review (the progress screen posts with no body). Request JSON (optional):

| Field | Type | Rules |
|---|---|---|
| `contractType` | string | Used only if a valid contract type key; otherwise the document's current type is kept. |
| `entity` | string | A valid entity key, or `""` to clear; anything else is ignored. |

Side effects: updates `Document.entity` if given; runs `runReview` synchronously with the review id (rewrites the `Review` row as in `facts`; updates `Document.contractType` if it changed). When a valid `contractType` is sent, it counts as a person's choice: `TrainingExample` upserted for the document, and a `contract_type` learning event if it differs from what detection guesses.

Response: `200 { "ok": true }`. Errors: `404 { error: "Review not found." }`; a failing run is not caught (unhandled 500, and a failed review keeps `status: "FAILED"`).

#### POST /api/reviews/:id/to-repository

Source: `src/app/api/reviews/[id]/to-repository/route.ts`. Any signed-in user. `maxDuration = 300`.

Files a reviewed contract into the repository so later reviews learn from it. Request JSON: `{ "isTemplate"?: boolean }` (the UI sends `{}`).

Side effects: reads the review's stored file and ingests it again as a new `Document` with `kind: "REPOSITORY"`, the same title, the review's contract type, entity and counterparty, `learnType: false` (the type is a carried-over guess, so no training example), and the stored `pagesJson` passed as `ocrPages` so scanned contracts keep their text. The file is copied to a new storage key (the review keeps its own copy). New `Clause` rows are created. Calling it twice creates two repository entries.

Response: `200 { "id": string }` (the new repository document id). Errors: `404 { error: "Review not found." }`; section 3.3 for ingestion errors.

#### GET /api/reviews/:id/word

Source: `src/app/api/reviews/[id]/word/route.ts`. Any signed-in user (`currentUser()`, else `401 { error: "Sign in to download this." }`). `maxDuration = 120`.

The contract as a Word file with the review as margin comments (the legal review approach, section 9). A Word upload keeps its own file and formatting; a PDF or text upload becomes a plain Word copy of its stored page text (`docxFromPages`, `src/lib/word/docx.ts`: lines joined back into paragraphs, a page break between pages, headings in capitals in bold). The comments are built by `wordComments` (`src/lib/word/review-comments.ts`) and added by `addComments` (`src/lib/word/docx.ts`); see review-engine 17.8.

Comment author: the signed-in person's name and initials; "Reviewer" for the team password or local mode. Response `200`, streamed in 256 KB pieces, `Content-Type` the Word type, `Content-Disposition: attachment` with `<original name> - review comments.docx`, `Cache-Control: no-store`, and headers `X-Comments-Placed` and `X-Comments-Not-Found` (comments whose wording was not found and went on the first paragraph). Errors: `404 { error: "Review not found." }`; `409 { error: "The review has not finished yet." }`; section 3.3 for a stored Word file that cannot be read.

### 4.5 Repository

#### POST /api/repository

Source: `src/app/api/repository/route.ts`. Any signed-in user. `runtime = "nodejs"`, `maxDuration = 300`. One file per request (the client uploads files one by one).

Request: contract upload (section 3.1). Fields used:

| Field | Rules |
|---|---|
| `contractType` | Valid contract type key, or ignored (detected). A valid value records a training example. The UI sends the folder the person is in. |
| `isTemplate` | The string `"true"` marks an approved template; anything else is `false`. |
| `entity` | Valid entity key, or detected. |
| `force` | The string `"true"` adds a file that was held back (below). |

Before anything is stored, `recogniseContract` looks at the text. A file that looks like another paper (`other` is set: a receipt, a utilisation certificate or accountant's report, an invoice, …) and falls short of the score is held back: `200 { "skipped": <reason> }`, and the upload is deleted. A low score alone does not hold a file back here, since a person picked it.

Side effects: `ingestFile` with `kind: "REPOSITORY"` (section 3.2).

Response: `200 { "id": string, "title": string, "contractType": string, "entity": string, "pageCount": number }`. Errors: section 3.3.

#### POST /api/intake

Source: `src/app/api/intake/route.ts`, `src/lib/intake/place.ts` (`placeFile`), `src/lib/intake/recognise.ts` (`recogniseContract`, pure). Any signed-in user (`401 { error: "Your sign-in has ended. Sign in again." }` without one). `runtime = "nodejs"`, `maxDuration = 300`. One file of a folder: the tool decides where it belongs.

Request: contract upload (section 3.1), with `path` (the file's path in the folder) and `force = "true"` to add a file the tool did not take for a contract.

In order:

1. `.xlsx` / `.csv`: read as a clause list. No clauses → left out. A `member` → left out. Otherwise `importClauseReview`, as in `POST /api/library`.
2. A `.pdf` with "Standard Clause" / "Alternative Clauses" sections: `importLibrary`.
3. Anything else: `ingestFile` with `kind: "REPOSITORY"`, no contract type (detected, so no training example), `tags` = the innermost folder's name (none when the file sits at the top), `status = "draft"` when the path has the word "draft". Its `before` hook looks at the text before anything is stored: the same text already in the repository → a copy; `recogniseContract` below 4 points (`OTHER_PAPER`: 6 for a file that opens like an invoice, CV, minutes or financial record; never for a receipt, utilisation certificate or accountant's report; ignored when a heading naming a contract comes first) and no `force` → left out.

Response: `200` with one of
- `{ "placed": "repository", "id", "title", "contractType", "entity", "detail": "" }`
- `{ "placed": "library", "detail" }`
- `{ "placed": "duplicate", "id", "title", "detail" }`
- `{ "placed": "skipped", "detail": <reason>, "canForce": boolean }`

The stored upload is deleted unless the file became a repository contract. Errors (unreadable, password-protected, no text): section 3.3.

#### POST /api/intake/check

Source: `src/app/api/intake/check/route.ts`. Any signed-in user (same 401). Body `{ "files": { "name", "size" }[] }` (first 5,000). Response `{ "known": { "<index>": "<document id>" } }`: files whose name and size match a repository contract, so adding a folder again only sends what is new. Reads only.

#### PATCH /api/repository/:id

Source: `src/app/api/repository/[id]/route.ts`. Any signed-in user. Only documents with `kind: "REPOSITORY"`.

Request JSON (all optional; invalid values are silently ignored):

| Field | Type | Rules |
|---|---|---|
| `title` | string | Trimmed; ignored if empty; cut to 200 characters. |
| `contractType` | string | Valid contract type key. |
| `entity` | string | Valid entity key, or `""` to clear. |
| `counterparty` | string | Trimmed, cut to 200 characters. |
| `tags` | string | Split on `;` or `,`, trimmed, empties dropped, stored `;`-joined. |
| `isTemplate` | boolean | |
| `notes` | string | Cut to 5,000 characters. |
| `status` | string | `draft`, `review`, `signing`, `signed`, or `""` to clear. |
| `expiresOn` | string | A date (`YYYY-MM-DD` from the date input; other forms read by `parseContractDate`), or `""` for none. When it differs from the stored date it is saved with `expirySource: "person"` and the quote cleared. A non-empty value that is not a real date → `400 { error: "Give the expiry date as a real date." }` (the one value this route does not ignore silently). |

Side effects: updates the `Document`. If `contractType` was sent (valid), it trains type detection: `TrainingExample` upserted for the document, and a `contract_type` learning event if the type changed. Existing reviews are not re-run.

Response: `200 { "ok": true }`. Error: `404 { error: "Contract not found." }`.

#### DELETE /api/repository/:id

Same file. Any signed-in user. Only `kind: "REPOSITORY"`.

Side effects: deletes the `Document` (cascades to its `Clause` rows) and its stored file. Training examples and embeddings stay. No learning event.

Response: `200 { "ok": true }`. Error: `404 { error: "Contract not found." }`.

#### PATCH /api/clauses/:id

Source: `src/app/api/clauses/[id]/route.ts`. Any signed-in user. Corrects one clause's type (any `Clause`, whether in a repository or review document).

Request JSON: `{ "clauseType": string }`, which must be a valid clause type key.

Errors: `400 "Unknown clause type."`, `404 "Clause not found."`.

Side effects: updates `Clause.clauseType`; trains the clause classifier: `TrainingExample` upserted (`kind: "clause_type"`, `sourceId` = clause id, text = heading plus the first 1,500 characters); logs a `clause_type` learning event if the type changed.

Response: `200 { "ok": true }`.

### 4.6 Clause library

#### POST /api/library

Source: `src/app/api/library/route.ts`. `maxDuration = 300`. Imports one clause-library PDF export (standard and alternative wording per topic), or a clause list in the format of the library download, as `.xlsx` or `.csv`, with or without a legal reviewer's view and comment per clause (and optionally clauses to add). The file name's extension decides which.

Request: contract upload (section 3.1); no extra fields. The file name must end in `.pdf`, `.xlsx` or `.csv`.

**A PDF** (any signed-in user):

Errors:

- `422 "Clause libraries are imported from PDF exports, and legal reviews from the reviewed download (.xlsx or .csv)."` (none of the extensions).
- `422 "\"<file name>\" does not look like a clause library export: it has no \"Standard Clause\" or \"Alternative Clauses\" sections."`
- Section 3.3 for other failures.

Side effects (`importLibrary` in `src/lib/library/index.ts`): for each topic and version, upserts a `LibraryClause` keyed by `<topic slug>|<variant>|<label slug>` (with `-2`, `-3`… for duplicates within the file). New rows get an automatic clause type, `validFor` and `jurisdiction` (`"us"` when it rests on US law), the next `position` and `status = "reference"` (not offered as wording until approved). Existing rows get new wording and `source`; their type and `validFor` are only overwritten if a person has not edited them (`edited: false`); their status, approval and review note are never changed. Each saved version is synced to a `TrainingExample` (`kind: "clause_type"`, `sourceId: "library:<id>"`), except versions typed `other`, whose example is removed. Logs one `library` learning event if anything was added or updated. Whatever happens, an uploaded blob is deleted afterwards (the wording lives in the database). Nothing is written to `Document`.

Response: `200 { "added": number, "updated": number, "topics": number, "usLaw": number }`.

**An .xlsx or .csv clause list or legal review** (admins and legal reviewers only; checked with `currentUser()` after the upload is read: a `null` user or a `member` gets `403 { error: "Only admin and legal accounts can import a legal review." }`, and the uploaded blob is still deleted):

Parsing and storing are in review-engine.md 18.6 (`parseReviewWorkbook`, `importClauseReview`). Errors: `422 "This is not an Excel workbook (.xlsx) or a CSV file."` (a file starting like a zip that does not open); `422` when no sheet has a "Full text" column and none is a "Clauses to add" sheet; section 3.3 for other failures.

Side effects: upserts one `ClauseReview` per distinct wording (by `textKey`); sets `status`, `reviewNote`, `approvedBy`, `approvedOn` (and possibly `jurisdiction = "us"`) on every `LibraryClause` whose wording has a review with a view; adds the list's library clauses the library does not have, rewords versions whose wording changed and takes the reviewer's corrections of clause type and contract types; creates or updates `draft` `LibraryClause` rows (key `review|<slug>`) from a "Clauses to add" sheet; syncs training examples for all of these; logs up to two `library` learning events. The workbook is not stored.

Response: `200 { "kind": "review", "reviewed": number, "viewed": number, "approved": number, "reference": number, "not_for_use": number, "usLaw": number, "added": number, "additions": number, "clausesAdded": number, "clausesUpdated": number, "corrected": number, "lens": number }` (`reviewed`: distinct wordings; `viewed`: those with a view; `approved`, `reference`, `not_for_use`: library versions set to each status; `usLaw`: versions newly marked US law; `added`: new draft clauses; `additions`: rows read from the "Clauses to add" sheet; `clausesAdded`, `clausesUpdated`, `corrected`: library clauses added, reworded and corrected from the list; `lens`: points the review lens now holds).

#### PATCH /api/library/:id

Source: `src/app/api/library/[id]/route.ts`. Any signed-in user, except that changing `status` needs an admin or legal account.

Request JSON:

| Field | Type | Rules |
|---|---|---|
| `status` | string | One of `approved`, `draft`, `reference`, `not_for_use` (`LIBRARY_STATUSES`). When present, the request only changes the status: `clauseType` and `validFor` are ignored. |
| `clauseType` | string | Applied only if a valid clause type key. |
| `validFor` | string[] | Contract types the version is meant for; invalid keys dropped; `[]` means any type. Non-arrays are ignored. |

Errors: `404 { error: "Clause not found." }`; with `status`: `403 { error: "Only admin and legal accounts can approve library wording." }` (a `null` user or a `member`), `400 { error: "Unknown status." }`.

With `status` (`setLibraryStatus` in `src/lib/library/review-import.ts`): sets it; `approvedBy` = the caller's name and `approvedOn` = now when the status is `approved`, otherwise `""` and null. When the status changes, a `library` learning event (learning-and-ai.md 5.17); no training example change, `edited` untouched. Response: `200 { "status": string, "approvedBy": string, "approvedOn": string | null }` (ISO timestamp).

Otherwise:

Side effects: sets `edited: true` (future imports keep these choices) and the valid fields; syncs the clause's `TrainingExample`; logs `library` events when the type or the contract types changed.

Response: `200 { "clauseType": string, "validFor": string }`. Note `validFor` here is the stored `;`-joined string, not an array.

#### GET /api/library/export

Source: `src/app/api/library/export/route.ts`, `src/lib/library/export.ts` (pure: `libraryRows`, `libraryCsv`), `src/lib/library/load.ts` (`loadLibrary`, the same reads as the Clause library page). Any signed-in user. Returns the whole clause library as `text/csv; charset=utf-8` with `Content-Disposition: attachment; filename="clause-library-<YYYY-MM-DD>.csv"`, streamed in 256 KB pieces (Vercel refuses unstreamed responses over 4.5 MB).

- Format: UTF-8 with a byte-order mark (so Excel reads ₹ and curly quotes), CRLF line ends, RFC 4180 quoting. A cell starting with `=`, `+`, `@`, or `-` not followed by a space gets a leading apostrophe so spreadsheets show it as text.
- Columns: Category, Clause type, Kind, Topic or name, Version, Title, Applies to, Exceptions, Notes, Full text, Source, Status, Approved by, Approved on, Legal review, Legal review note.
- One row per clause, sorted by category, then clause type (the sidebar's order), then kind: "Library: standard", "Library: alternative", "Team clause", "Starter wording", "From a contract" (the first two were "Approved: standard" and "Approved: alternative" before the legal review of the library).
  - Library (`LibraryClause`, every status): Version is the label; Applies to is `validForPhrase(validFor)` ("Any contract" when empty); Exceptions for a standard version is "Use an alternative version instead when: <labels of the topic's alternatives>", for an alternative "Use this version [instead of the standard one] only when: <label>"; Notes flag US law and team corrections; Source is the imported file. Status is the status label ("Approved", "Draft: to approve", "Reference: not approved", "Not for our use"); Approved by and Approved on (`YYYY-MM-DD`) as stored; Legal review is empty; Legal review note is `reviewNote`.
  - Team clause (`CustomClause`, clause type "Team clause"): Applies to is `scopePhrase` (contract types and entities); Exceptions say "Optional: a contract without it is not flagged" and "Switched off: reviews do not check it" when they apply; Notes give what it must cover, the severity when required and the recognising phrases; Full text is the standard wording; Source "Added by <name>".
  - Starter wording (`MODEL_CLAUSES`): Applies to "Any contract", Source `MODEL_CLAUSE_SOURCE`.
  - From a contract (repository `Clause`, excluding other, parties and signatures): Topic is the clause heading, Applies to is the contract's type and entity, Notes "From an approved template" for templates, Source "<contract title>, p.<page>". Full text has personal and bank details masked as `[●]` (`maskPersonalData`, review-engine.md 11.1).
  - Status, Approved by and Approved on are empty for team clauses, starter wording and contract clauses. Legal review (the view label, e.g. "Use with changes") and Legal review note come from the `ClauseReview` for the row's Full text (`clauseTextKey`) for starter wording and contract clauses, when it has a view or a note; team clauses leave them empty.
- The download is the template for a legal review: a reviewer adds a view column (and comments) and imports it back as `.xlsx` through `POST /api/library`. Its "Full text" cells are what the import hashes to find each wording again.

#### DELETE /api/library/:id

Same file. Any signed-in user. Deletes the clause's `TrainingExample` and the `LibraryClause`. No learning event.

Response: `200 { "ok": true }`. Error: `404 { error: "Clause not found." }`.

#### POST /api/custom-clauses

Source: `src/app/api/custom-clauses/route.ts`. Admins and legal reviewers (a `member` gets `403 { error: "Only admins and legal reviewers can change the clause library." }`).

A clause the team defines (operational terms, programme requirements) that matching reviews check for. Request JSON, cleaned by `cleanCustomClause` (`src/lib/library/custom-input.ts`):

| Field | Type | Cleaning |
|---|---|---|
| `name` | string | Trimmed, cut to 80 characters. Required. |
| `category` | string | `operational`, `financial`, `legal` or `compliance`; anything else becomes `operational`. |
| `description` | string | Trimmed, cut to 600 characters. What the clause must cover. |
| `phrases` | string[] or string | A string is split on new lines or `;`. Each phrase has whitespace collapsed and is trimmed; phrases shorter than 3 characters are dropped; at most 20 kept; stored `;`-joined. |
| `standardText` | string | Trimmed, cut to 8,000 characters. The approved wording. |
| `contractTypes` | string[] | Valid contract type keys only (non-arrays become empty); empty means every type. Stored `;`-joined. |
| `entities` | string[] | Valid entity keys only; empty means every entity. Stored `;`-joined. |
| `required` | boolean | `true` unless exactly `false`. |
| `severity` | string | `critical`, `important`, `drafting` or `confirm`; otherwise `important`. |
| `enabled` | boolean | `true` unless exactly `false`. |

Error: `400 "Give the clause a name."`.

Side effects: creates a `CustomClause` (`createdBy` = the person's name, or `""`); logs a `library` learning event ("Added "`<name>`" to the clause library. Reviews of `<scope>` now check for it.").

Response: `200 { "id": string }`.

#### PATCH /api/custom-clauses/:id

Source: `src/app/api/custom-clauses/[id]/route.ts`. Admins and legal reviewers (same 403).

Request JSON: any of the fields above. The stored row is merged with the body (`{ ...before, ...body }`) and the result is cleaned as above, then saved in full.

Errors: `403` as above, `404 "Clause not found."`, `400 "Give the clause a name."`.

Side effects: updates the `CustomClause`; logs a `library` event, either "Switched on/off the clause library check for "`<name>`"." when `enabled` changed, or "Updated "`<name>`" in the clause library.".

Response: `200 { "ok": true }`.

Caution: because the stored `contractTypes` and `entities` are strings and the cleaner only accepts arrays, a PATCH that does not resend them (such as the on/off toggle, which sends only `{ "enabled": boolean }`) clears both, widening the clause to every contract type and entity. See section 9.

#### DELETE /api/custom-clauses/:id

Same file. Admins and legal reviewers. Deletes the row and logs a `library` event ("Removed "`<name>`" from the clause library.").

Response: `200 { "ok": true }`. Errors: `403`, `404 "Clause not found."`.

### 4.7 Rules

#### POST /api/rules/business

Source: `src/app/api/rules/business/route.ts`, validation in `src/app/api/rules/validate.ts`. Any signed-in user.

Request JSON (zod schema `Rule`):

| Field | Type | Rules |
|---|---|---|
| `name` | string | Trimmed, 2 to 120 characters ("Give the rule a name." if too short). |
| `description` | string | Trimmed, at most 500; default `""`. |
| `kind` | string | One of `REQUIRE_PHRASE`, `FORBID_PHRASE`, `REQUIRE_CLAUSE`, `MAX_DAYS`, `MAX_AMOUNT`. |
| `pattern` | string | Trimmed, at most 1,000; default `""`. Phrases separated by `;`, or a clause type key for `REQUIRE_CLAUSE`. For `MAX_DAYS`, the words that sentences must mention. |
| `threshold` | number or null | Non-negative; default `null`. Days for `MAX_DAYS`, rupees for `MAX_AMOUNT`. |
| `severity` | string | `critical`, `important`, `drafting`, `confirm` or `info`; default `important`. An old value is mapped first by `normSeverity` (`high`, `medium` → `important`, `low` → `drafting`), and any other value also becomes `important`. |
| `appliesTo` | string[] | Contract type keys; default `[]` (all types). Stored `;`-joined. |
| `entities` | string[] | Entity keys; default `[]` (all). Stored `;`-joined. |
| `exceptions` | array | Conditions under which the rule does not apply; default `[]`. Cleaned by `cleanConditions` (`src/lib/checks/facts.ts`) and stored as a JSON string. |
| `guidance` | string | Trimmed, at most 500; default `""`. |
| `enabled` | boolean | Default `true`. |

Exception conditions are `{ "field": "value" | "months" | "employees" | "counterparty" | "wording", "op": "lt" | "gt" | "contains", "value": string }`. Entries with an unknown field or an empty value are dropped. For numeric fields (`value`, `months`, `employees`) `op` becomes `gt` if sent as `gt`, otherwise `lt`, and `value` is parsed after removing commas, `₹` and spaces (non-finite numbers dropped). For `counterparty` and `wording` `op` is always `contains` and `value` is cut to 120 characters. At most 10 conditions are kept.

Extra checks after the schema: `REQUIRE_PHRASE`/`FORBID_PHRASE` need a pattern ("Add at least one phrase."); `REQUIRE_CLAUSE` needs a valid clause type key as pattern ("Pick a clause type."); `MAX_DAYS`/`MAX_AMOUNT` need a threshold ("Set a limit.").

Errors: `400 { error: <first validation message> }` (zod's own message for type errors, or "Check the rule fields."). A missing or malformed body gives a validation error, not a default.

Side effects: creates a `BusinessRule`. No learning event. Existing reviews are not re-run.

Response: `200`, the created `BusinessRule` row: `{ id, name, description, kind, pattern, threshold, severity, appliesTo, entities, exceptions, guidance, enabled, createdAt, updatedAt }` (`appliesTo`/`entities` `;`-joined strings, `exceptions` a JSON string).

#### PATCH /api/rules/business/:id

Source: `src/app/api/rules/business/[id]/route.ts`. Any signed-in user.

- If the body has exactly one key, `enabled`, and it is a boolean: only `enabled` is updated.
- Otherwise the body must be a complete rule, validated exactly as for POST (omitted fields fall back to the schema defaults, so they are reset).

Response: `200`, the updated `BusinessRule` row. Errors: `400` validation as above. An unknown id is not checked first: Prisma throws and the response is an unhandled 500. No learning event.

#### DELETE /api/rules/business/:id

Same file. Any signed-in user. Deletes the rule. Response `200 { "ok": true }`. An unknown id gives an unhandled 500. No learning event.

#### PATCH /api/rules/legal/:id

Source: `src/app/api/rules/legal/[id]/route.ts`. Any signed-in user with an active account (`currentUser()`; the team login before the first account exists). Changes a built-in legal or entity rule: on or off, its severity, its exceptions.

Request JSON, any of: `{ "enabled": boolean, "severity": "critical" | "important" | "drafting" | "confirm" | "info" | "", "exceptions": Condition[] }` (`SEVERITY_ORDER`; the screen offers the first four). A severity equal to the rule's own, or `""`, is stored as `""` (the rule's own). Exceptions are cleaned with `cleanConditions` (as business rules; `[]` removes them).

Errors: `404 "Unknown rule."` (id not in `LEGAL_RULES`), `401 "Sign in again."`, `400 "Pick a severity."`, `400 "Nothing to change."`.

Side effects: upserts `LegalRuleSetting`. When something changed, a learning event of kind `rule`: `Changed the built-in rule "<title>": switched it on|switched it off; set its severity to <s>; set its exceptions: not when <conditions>|removed its exceptions.` Applies to the next review run.

Response: `200` with the saved row `{ ruleId, enabled, severity, exceptions }` (`exceptions` as a JSON string).

### 4.8 Learning

#### PATCH /api/learning/rules

Source: `src/app/api/learning/rules/route.ts`. Any signed-in user. Keeps a check on or off for a contract type regardless of feedback, or hands it back to automatic learning.

Request JSON:

| Field | Type | Rules |
|---|---|---|
| `ruleKey` | string | Required; cut to 200 characters. Not validated against known rules. |
| `contractType` | string | A valid contract type key, or `"*"` for every type. |
| `mode` | string | `on`, `off` or `auto`. |
| `title` | string | Optional; used in the learning event (default the rule key), cut to 200. |

Errors: `400 "Missing rule or contract type."`, `400 "Mode must be on, off or auto."`.

Side effects: `on`/`off` upserts `RuleOverride { ruleKey, contractType, mode }`; `auto` deletes it. If the rule's effect changed, logs a `rule` learning event.

Response: `200 { "ok": true, "effect": "muted" | "downgraded" | "promoted" | null }`.

#### PATCH /api/learning/missed/:id

Source: `src/app/api/learning/missed/[id]/route.ts`. Any signed-in user. Closes or reopens a flagged miss.

Request JSON: `{ "status": "open" | "rule_created" | "dismissed", "ruleName"?: string }`.

Errors: `400 "Unknown status."`; `404 "Not found."` (returned for any update failure, not only a missing row).

Side effects: updates `MissedIssue.status`. With `rule_created`, logs a `rule_created` event ("Added the business rule "`<ruleName, cut to 120>`" from a flagged miss."). The rule itself is created separately with `POST /api/rules/business` (the rules page does both).

Response: `200 { "ok": true }`.

### 4.8a Contract register

#### POST /api/register

Source: `src/app/api/register/route.ts`. Admins and legal reviewers (`401 { error: "Sign in again." }` without a user, `403 { error: "Only admins and legal reviewers can change the contract register." }` for a member). Two forms of JSON body:

- **Import**: `{ csv: string, source: string, asOf?: string }`. `csv` at most 2,000,000 characters (`400 "The file is too large for a register (2 MB at most)."`); `source` required, cut to 120 characters (`400 "Name the register, ..."`); `asOf` cut to 60. Parsed by `readRegisterCsv` (`src/lib/register/csv.ts`): RFC 4180 CSV; the header is the first row with a counterparty column (`with`, `counterparty`, `organisation`, `party`, `partner`, `grantee`, `vendor`, `name`); other columns by name (programme, aliases, purpose, contract link, nature, status, expiry or end date, entity, donor, remarks; unknown columns are reported as ignored); rows with an empty counterparty or repeating the header are skipped; nature, status, expiry date and entity are normalised (`parseNature`, `parseStatus`, `parseContractDate`, `parseEntity`; a date that cannot be read is left empty). No rows → `400`. In one transaction, deletes every row with the same `source` and inserts the new rows. Logs a `register` learning event. Response `200 { imported, replaced, skipped, columns, ignored }`.
- **Add one row**: `{ entry: {...} }`, cleaned by `cleanEntry` (`src/lib/register/entry.ts`: known keys only, whitespace collapsed, lengths capped, unknown nature → `other`, unknown status or entity → empty). `400 "Give the counterparty's name."` without one. Logs a `register` event. Response: the created row.

#### PATCH /api/register/:id

Body `{ entry: {...} }`, merged over the stored row and cleaned as above. `404 "That row is no longer in the register."`. Logs a `register` event. Response: the updated row.

#### DELETE /api/register/:id

`404` as above. Deletes the row, logs a `register` event, `200 { "ok": true }`.

The register is read by `runReview` (all rows, `loadRegister`) and by the `/register` page; there is no GET endpoint.

### 4.9 Admin

#### GET /api/admin/export

Source: `src/app/api/admin/export/route.ts`, bundle built by `buildExport` in `src/lib/portability/bundle.ts`. Admins only (`403 { error: "Only admins can export the data." }`). `maxDuration = 300`, `dynamic = "force-dynamic"`.

Side effect: logs a `team` learning event ("`<name>` downloaded a full export of the tool's data.") after the zip is assembled and before streaming starts.

Response: `200`, `Content-Type: application/zip`, `Content-Disposition: attachment; filename="contract-review-export-<YYYY-MM-DD>.zip"`, `Cache-Control: no-store`. The zip is generated as a stream (DEFLATE level 6), but every table row and every stored file is read into memory first. Contents:

| Path in the zip | Content |
|---|---|
| `data/<Model>.ndjson` | One JSON object per line for every row of every Prisma model, in an order where parents come before children. Dates are ISO strings, `Bytes` (embedding vectors) base64. Read in pages of 500, ordered by primary key. |
| `files/<path>` | Every stored contract file. The path is the storage key with a leading `blob:` turned into `blob/` and any run of dots replaced by `_` (for example `files/blob/contracts/2026-11/<uuid>.pdf`). |
| `knowledge.json` | The code-defined knowledge catalogue (`src/lib/portability/knowledge.ts`). |
| `prisma/schema.prisma`, `prisma/migrations/**`, `docs/rebuild/**` | Included when present in the deployment (`outputFileTracingIncludes` in `next.config.mjs`). |
| `manifest.json` | `{ format: "contract-review-export", formatVersion: 1, exportedAt, source: { app, repository, commit, environment }, tables: [{ model, file, rows, primaryKey }], files: [{ documentId, storageKey, path, mimeType, size, sha256?, error? }], includesFiles: true, secrets: <note>, checksums: { <path>: <sha256 hex> } }`. A file that could not be read has `path: null` and an `error`. |

The export includes `User.passwordHash` and `User.setupHash` (one-way hashes); it never includes `AUTH_SECRET`, `APP_PASSWORD` or API keys. The matching import (`importExport`) is only available from the command line (`scripts/import.ts`), not over HTTP; `scripts/export.ts` produces the same zip from the command line.

---

### 4.10 Slack reviewer

Source: `src/app/api/slack/*`, `src/lib/slack/client.ts` (signature, Web API, file download, account matching), `src/lib/slack/messages.ts` (pure Block Kit: the form and the review message), `src/lib/slack/review.ts` (the review run). App manifest: `docs/slack/manifest.json`. Bot scopes: `commands`, `chat:write`, `im:write`, `files:read`, `users:read`, `users:read.email`.

Both routes answer `404 { error: "The Slack reviewer is not set up." }` unless `SLACK_SIGNING_SECRET` and `SLACK_BOT_TOKEN` are set, and `401 { error: "Not from our Slack app." }` unless `x-slack-signature` equals `v0=` + HMAC-SHA256(signing secret, `v0:<x-slack-request-timestamp>:<raw body>`) (compared in constant time) and the timestamp is within 5 minutes.

#### POST /api/slack/commands

The `/review-contract` slash command (form-encoded: `user_id`, `trigger_id`, ...). Calls `views.open` with the upload form (`uploadForm`: a `file_input` for up to 3 PDF, .docx or .txt files; optional contract type and signing entity selects, empty = detect; `private_metadata` `{ origin }`, the site address from `APP_URL` or the request's host). Answers `200` with an empty body. After answering, it looks up the person's account (`users.info` email, lower-cased, matched to an active `User`); with none, `views.update` replaces the form with "No account" and "You need an account in the contract review tool to use this. Ask an admin to add you with the same email address as your Slack profile.". If `views.open` fails: `200 { response_type: "ephemeral", text: "Could not open the review form. Try the command again in a moment." }`.

#### POST /api/slack/interactions

`maxDuration = 300`. Form field `payload` (JSON). Anything other than a `view_submission` of callback `contract_review` → `200` empty. No file → `200 { response_action: "errors", errors: { file: "Attach a contract to review." } }`. Otherwise `200 { response_action: "update", view }` ("Reviewing <names> from a legal and business lens. I will send you a direct message when it is ready, usually in a minute or two."), and after answering `reviewForSlackUser` runs:

1. Checks the account again (as above); without one, sends the same note as a direct message and stops.
2. For each file: direct message "Reviewing <name>. This usually takes a minute or two."; `files.info` and download from `url_private_download` with the bot token (over 25 MB refused); `ingestFile(..., { kind: "REVIEW", contractType, entity })` (a chosen type is a training example, as on the web); a `Review` row (`PROCESSING`); `runReview` with stage updates (the same inputs as the web: repository, legal rule settings, business rules, calibration, learned models, register); then, when an AI service is set up, `addAiReview` (`src/lib/ai/add.ts`, the same step `POST /api/reviews/:id/ai` runs). The review is saved like any other and listed on `/`.
3. Sends `reviewMessage`: header "Review: <title>"; Type, Entity, "Legal and business risk" (`riskScore` over the legal, business and AI findings, muted ones left out, with `riskBand`), Expires when known; a context line on the deal when the result has one (`Our role: <label>` or `Our role: not clear, confirm whose side we are on` · `Not one of our templates` or `Based on our template "<title>"` · `Funds: <each fund's label up to its colon, joined by "; ">` when funds are stated); "*Escalate before signing*" with the escalation reasons as bullets, when any; "*Start here*" with `topPoints` over the legal, business and AI findings as bullets `*<title>* (<severity label>[, to check])`; the register row when matched; the AI summary when there is one; a learning line ("Reviewed with the team's current rules, register and feedback.", then "Team feedback adjusted <n> points: <n> left out, <n> lowered, <n> raised." and "Contract type taken from the contract register." or "Contract type recognised from the team's past corrections." when they apply); "The AI review could not run this time: <error> The checks below are complete." when it failed; then per lens (Legal, Business, and "Also found by the AI review" when the AI review ran) a count line ("<n> issues · <n> to check · <n> passed") and up to 8 open findings (issues first, by severity): title, severity (", to check" for warnings, ", lowered by team feedback" or ", raised by team feedback"), detail (240 characters), the quote (160) with page, the recommendation (200); "<n> more in the full review."; a button "Open the full review" to `<origin>/review/<id>`. Boilerplate (repository comparison) findings are not in the message. Closing note: "Legal and business lens. The full review also compares the wording with our repository and clause library, and lets you mark points useful or not relevant so the next review learns."
4. On failure, a direct message "Could not review <name>. <reason>": for a scanned PDF (no text layer, `IngestError` "No readable text found") "It looks like a scanned PDF, which only the web tool can read. Upload it there: <origin>"; an `IngestError` or Slack error's own message; otherwise "The checks could not finish on this contract. Try again, or upload it in the web tool.".

## 5. Learning events

`logLearning(kind, summary)` (`src/lib/learning/index.ts`) writes a `LearningEvent { kind, summary, userName }`; `userName` is the person's name for a person session, otherwise `""`. The learning page shows the latest 40.

| `kind` | Written by |
|---|---|
| `team` | `POST /api/auth/setup`, `POST /api/team`, `PATCH /api/team/:id`, `GET /api/admin/export` |
| `contract_type` | `learnContractType`: ingestion with a chosen type (`POST /api/reviews`, `POST /api/repository`), `POST /api/reviews/:id/rerun` with a type, `PATCH /api/repository/:id` with a type; only when the type differs from the previous or detected one |
| `clause_type` | `PATCH /api/clauses/:id` when the type changed |
| `library` | `POST /api/library` and `POST /api/intake` (a PDF import, a clause list or a legal review), `PATCH /api/library/:id` (type or contract types; not a status change), `POST`/`PATCH`/`DELETE /api/custom-clauses` |
| `rule` | `POST /api/reviews/:id/feedback`, `PATCH /api/learning/rules`, when a rule's effect changes |
| `missed` | `POST /api/reviews/:id/missed` |
| `rule_created` | `PATCH /api/learning/missed/:id` with `status: "rule_created"` |
| `facts` | `POST /api/reviews/:id/facts` |

Training examples (`TrainingExample`, unique on `kind` + `sourceId`) are written only from a person's explicit choice: `contract_type` with `sourceId` = document id (ingestion with a chosen type, rerun with a type, repository type edit); `clause_type` with `sourceId` = clause id (`PATCH /api/clauses/:id`) or `library:<LibraryClause id>` (library import and edits).

---

## 6. Value lists used by the endpoints

These live in code (exported as `knowledge.json` too). A rebuild should serve them to the front end or bundle them.

- Contract types (`CONTRACT_TYPE_KEYS`, `src/lib/contracts/types.ts`): `grant`, `csr`, `mou`, `partnership`, `service`, `consultancy`, `nda`, `employment`, `donation`, `incubation`, `lease`, `other`.
- Clause types (`CLAUSE_TYPE_KEYS`, same file): `label`, `heading`, `body`, `importance`, `parties`, `definitions`, `scope`, `term`, `payment`, `fund_use`, `reporting`, `audit`, `refund`, `taxes`, `confidentiality`, `ip`, `data_protection`, `indemnity`, `liability`, `remedies`, `warranties`, `termination`, `survival`, `force_majeure`, `dispute_resolution`, `governing_law`, `notices`, `assignment`, `amendment`, `entire_agreement`, `severability`, `waiver`, `anti_bribery`, `compliance`, `branding`, `insurance`, `non_solicitation`, `safeguarding`, `conflict_of_interest`, `relationship`, `signatures`, `other`.
- Custom clause categories (`CLAUSE_CATEGORIES`): `operational`, `financial`, `legal`, `compliance`.
- Entities (`ENTITY_KEYS`, `src/lib/contracts/entities.ts`): `nudge`, `delta` (labelled AIC delta: the*delta is run by AIC NCore), `spark`, `ntpl` (NTPL, Nudge Technologies), `usa` (The Nudge Foundation USA). Empty string means not set. A legacy `aic` value is read as `delta` (`LEGACY_ENTITIES`).
- Severities (`SEVERITY_ORDER`): findings, business rules and legal rule settings `critical`, `important`, `drafting`, `confirm`, `info`; custom clauses and missed issues `critical`, `important`, `drafting`, `confirm` (`PICKABLE_SEVERITIES`). Values from before December 2026 (`high`, `medium`, `low`) are mapped on read by `normSeverity` and, for review results, `readResult`.
- Business rule kinds (`BUSINESS_RULE_KINDS`, `src/lib/checks/business-kinds.ts`): `REQUIRE_PHRASE`, `FORBID_PHRASE`, `REQUIRE_CLAUSE`, `MAX_DAYS`, `MAX_AMOUNT`.
- Condition fields (`FACT_FIELDS`, `src/lib/checks/facts.ts`): `value`, `months`, `employees`, `counterparty`, `wording`.
- Review statuses: `PROCESSING`, `COMPLETE`, `FAILED`. Review stages: section 4.4.
- Feedback verdicts: `useful`, `not_relevant`; reasons `not_applicable`, `handled_elsewhere`, `misread`, `too_minor`, `other`.
- Missed issue statuses: `open`, `rule_created`, `dismissed`.
- Rule override modes: `on`, `off` (and `auto` in requests, meaning delete the override). Calibration effects: `muted`, `downgraded`, `promoted`, or none.
- Roles: `admin`, `legal`, `member`.
- Library statuses (`LIBRARY_STATUSES`, `src/lib/library/review-text.ts`): `approved`, `draft`, `reference`, `not_for_use`, with labels `LIBRARY_STATUS_LABEL` and meanings `LIBRARY_STATUS_MEANING`. Reviewer views (`CLAUSE_VIEW_LABEL`): `use`, `change`, `not_for_use`, `update`.
- Laws (`LAWS`, `src/lib/checks/legal/rules.ts`): keys such as `FCRA`, `CSR`, `INCOME_TAX`, `GST`, `DPDP`, `STAMP`, `CONTRACT`, `DISPUTES`, `RISK`, `NONPROFIT`, `DRAFTING`, `CHECKLIST` (20 in all), each with `label` and `description`. Legal rules (`LEGAL_RULES`): `{ id, law, title, reference, severity, recommendation, appliesWhen, ... }`.

---

## 7. Server-rendered pages and the data they load

Every page below is a server component that queries Prisma directly (`export const dynamic = "force-dynamic"`, so nothing is cached). A React SPA has no server components, so each needs a GET endpoint returning the same data. All of them except `/login` and `/setup` require a signed-in user (section 7.1).

### 7.1 Root layout: `src/app/layout.tsx` (every page)

Reads:

- `x-pathname` request header (set by the middleware) to tell whether the page is public (`/login`, `/setup`).
- `currentUser()` for non-public pages. If auth is on and the result is `null` (no session, switched-off account, team session after accounts exist), redirects to `/login?next=<path>`.
- `aiEnabled()` (is `GOOGLE_API_KEY`, `GEMINI_API_KEY` or `ANTHROPIC_API_KEY` set, `src/lib/ai/provider.ts`) for the "AI review on" / "Rule checks only" badge, and `aiModel()` for the name in its tooltip; `authEnabled()` for the sign-out button.

Shows: the Team link only to admins; the user's first name and email (as a tooltip) for a person; a notice for a team-password session asking them to create their own admin account.

SPA needs: who am I (`id`, `name`, `email`, `role`, `kind`), whether sign-in is enabled, whether AI is enabled.

### 7.2 Home: `src/app/page.tsx` (`/`)

Reads, in parallel:

- The 25 most recent reviews (`review.findMany`, newest first) with `id`, `status`, `contractType`, `riskScore`, `createdAt`, `resultJson`, and the document's `title`, `fileName`, `entity`. For complete reviews the page counts findings with `status: "issue"` from `resultJson`.
- Number of repository documents.
- Repository document counts per entity (non-empty entities only).
- Number of `LibraryClause` rows, and of those with `status = "approved"`.
- Number of enabled `CustomClause` rows.

Also: `LEGAL_RULES.length` (static) and `blobEnabled()` (whether direct uploads are on), passed to the upload widget.

### 7.3 Sign in: `src/app/login/page.tsx` (`/login`, public)

Reads: `authEnabled()` (redirects to `/` when off); `accountCount() > 0` (decides whether to show the email field, and the wording); query `next` and `error`.

### 7.4 Set password: `src/app/setup/page.tsx` (`/setup`, public)

Reads: query `token` and `error`; `userForSetupToken(token)` to show the person's first name and email, or a "this link no longer works" message. `MIN_PASSWORD` for the form. Error codes: `short`, `match`, `link`.

### 7.5 Team: `src/app/team/page.tsx` (`/team`)

Reads: `currentUser()` (redirects to `/login` if null; any signed-in user can open the page); `accountCount()` (first-account mode when 0); every `User` (sorted active first, then by name) with `id`, `name`, `email`, `role`, `active`, and derived `status`: `off` (switched off), `active` (has a password), `invited` (setup link not yet expired), `expired`; `lastSeenAt`. Also passes `me` (`id`, `role`, `kind`), `ROLES` and `MIN_PASSWORD`. Password and setup hashes are not sent to the browser.

### 7.6 Rules: `src/app/rules/page.tsx` (`/rules`)

Query: `tab` (`business` opens the business tab), `fromMissed` (a `MissedIssue` id).

Reads:

- If `fromMissed`: the missed issue with its review's document title, and the text of every repository document (to suggest a distinctive phrase with `suggestPhrase`). Builds a prefilled `FORBID_PHRASE` rule: name = first 120 characters of the note, description naming the review, pattern = suggested phrase, severity and contract type from the miss.
- `ensureStarterRules()` (writes the starter business rules and a `Meta` row the first time; a write on a GET).
- All `LegalRuleSetting` rows (disabled rules, changed severities, exceptions), and each entity's profile (`entityProfile`) for the entity sections.
- All `BusinessRule` rows (oldest first), with `appliesTo` and `entities` split into arrays and `exceptions` parsed.
- Static: `LAWS` (key, label, description) and `LEGAL_RULES` (`id`, `law`, `title`, `reference`, `severity`, `appliesWhen`) with `enabled`.

### 7.7 Repository list: `src/app/repository/page.tsx` (`/repository`)

Reads every repository document (newest first): `id`, `title`, `fileName`, `contractType`, `entity`, `counterparty`, `tags` (split), `isTemplate`, `textSource` (as `scanned`), `pageCount`, `size`, `createdAt`, clause count, and a lower-cased search string of title, counterparty, tags, file name and the first 12,000 characters of the text (search happens in the browser). Also `blobEnabled()`.

Side effect on GET: documents with no entity get one detected from their text and saved.

### 7.8 Repository document: `src/app/repository/[id]/page.tsx` (`/repository/:id`)

Reads one repository document (404 if missing or not a repository document): `id`, `title`, `fileName`, `mimeType`, `contractType`, `entity`, `counterparty`, `tags` (comma-joined), `isTemplate`, `notes`, `pageCount`, `scanned`, `size`, `createdAt`, and `text` only for plain-text files. Its clauses in order: `id`, `heading`, `text`, `clauseType`, `page`. The page title comes from a separate title lookup. The file itself comes from `GET /api/files/:id` (or `/html`).

### 7.9 Clause library: `src/app/library/page.tsx` (`/library`)

Reads, in parallel:

- Repository clauses, excluding types `other`, `parties` and `signatures`, ordered templates first, then newest document, then position: `id`, `heading`, `text` (line breaks unwrapped), `clauseType`, `page`, and the document's `id`, `title`, `isTemplate`, `contractType`. This can be large: every clause of every repository contract.
- Every `LibraryClause` (by position): `id`, `topic`, `clauseType`, `variant`, `label`, `title`, `text` (cleaned for display), `validFor` (array), `jurisdiction`, `source`, `edited`, `status`, `approvedBy`, `approvedOn` (`YYYY-MM-DD` or `""`), `reviewNote`.
- Every `ClauseReview` (`textKey`, `view`, `note`, `reviewer`), used to attach a review tag `{view: the view label, e.g. "Use with changes" (or the raw value if unknown, "" when none), note, reviewer}` to each repository clause (as `review`, null when the review has neither view nor note) and to each starter wording that has one (`starters`: clause type → tag). Repository clause text is masked (`maskPersonalData`) before it is sent and before its key is computed.
- Every custom clause (`loadCustomClauses`, by category then name, list fields as arrays).
- `currentUser()` for `canEdit` (role is not `member`) and `blobEnabled()`.

### 7.10 Review: `src/app/review/[id]/page.tsx` (`/review/:id`)

Reads the review (404 if missing) with its whole document, its feedback (`findingId`, `verdict`, `reason`) and its missed issues that are not dismissed (`id`, `quote`, `note`, `severity` read with `normSeverity`, `page`, oldest first). The result is parsed with `readResult`, which maps old severities.

- Not complete: shows the progress view with `{ status, stage, error, createdAt }` and polls `GET /api/reviews/:id`.
- Complete: `review` (`id`, `createdAt`, `riskScore`), the parsed `ReviewResult`, `document` (`id`, `title`, `fileName`, `mimeType`, `pageCount`, `scanned`, `text` only for plain text), `aiAvailable`, a map of law label to description from `LAWS`, feedback as a map keyed by finding id, and the missed issues. The page title uses the document title.

Everything else on this screen is loaded by the client from existing endpoints: the file, Word HTML, ask, AI, feedback, missed, facts, rerun, to-repository, delete.

### 7.11 Printable report: `src/app/review/[id]/report/page.tsx` (`/review/:id/report`)

Reads the review with its document (404 if missing): `riskScore`, `createdAt`, the parsed result (`contractType`, `summary`, `keyTerms`, `findings`), the document `title` and `pageCount`. Groups non-pass findings by check (boilerplate, legal, business, AI) in the page. Same data as the review endpoint, so it can share it.

### 7.12 Learning: `src/app/learning/page.tsx` (`/learning`)

Reads, in parallel:

- The calibration (all feedback summed by rule key, contract type and verdict, plus overrides).
- Every `FindingFeedback` (`ruleKey`, `check`, `title`, `contractType`, `verdict`), newest first.
- Every `RuleOverride`.
- Open `MissedIssue` rows (newest first) with their review id and document title.
- `TrainingExample` counts grouped by kind and label.
- The 40 latest `LearningEvent` rows.
- The 50 latest reviews' `contractType` and `resultJson` (to measure how often the detected type was kept).
- The text of every repository document (to suggest phrases for misses).
- `measureAccuracy()` (leave-one-out accuracy of the learned contract and clause type matchers over all training examples, and usefulness per check). This is CPU work over every training example on each page load.

Derives: one row per (rule key, contract type) with votes or an override: `title`, `check`, `useful`, `notRelevant`, `precision`, `effect`, `mode` (`on`/`off`/`auto`); stats (votes, useful share, counts muted/lowered/raised, example counts, open misses, type accuracy); suggestions from misses (`id`, `note`, `quote`, `severity`, `contractType`, suggested `phrase`, `seenIn`, `reviewId`, `reviewTitle`, `createdAt`); events (`id`, `kind`, `summary`, `createdAt`, `userName`).

---

## 8. Suggested endpoint list for a React SPA

**This section is a suggestion, not a description of the current app.** It keeps every existing endpoint as it is and adds read endpoints for the data the server-rendered pages load today. Paths and shapes of the new endpoints are proposals for the rebuilding team to adjust to the ERP's conventions. Each new endpoint should apply the same access rules as the page it replaces, and should call the equivalent of `currentUser()` (section 9 explains why).

### 8.1 Existing endpoints, kept unchanged

| Method | Path | Purpose |
|---|---|---|
| POST | `/api/auth/login` | Sign in (form, redirects) |
| POST | `/api/auth/logout` | Sign out |
| POST | `/api/auth/setup` | Set password from a setup link |
| POST | `/api/team` | First admin account, or add a person |
| PATCH | `/api/team/:id` | Role, on/off, new setup link |
| POST | `/api/upload` | Client token for direct Blob upload |
| GET | `/api/files/:id` | Stream a stored file |
| GET | `/api/files/:id/html` | Word document as HTML (JSON) |
| POST | `/api/reviews` | Upload a contract and start a review |
| GET | `/api/reviews/:id` | Review progress |
| DELETE | `/api/reviews/:id` | Delete a review and its file |
| POST | `/api/reviews/:id/ai` | Add the AI review |
| POST | `/api/reviews/:id/ask` | Ask about the contract (NDJSON stream) |
| POST | `/api/reviews/:id/facts` | Set contract facts and re-run |
| POST | `/api/reviews/:id/feedback` | Vote on a finding |
| POST | `/api/reviews/:id/missed` | Flag a missed issue |
| POST | `/api/reviews/:id/rerun` | Re-run checks |
| POST | `/api/reviews/:id/to-repository` | File the contract into the repository |
| POST | `/api/repository` | Add a contract to the repository |
| POST | `/api/intake` | Sort one file of a folder into the repository or the clause library |
| POST | `/api/intake/check` | Which files of a folder the repository already has |
| PATCH | `/api/repository/:id` | Edit repository contract details |
| DELETE | `/api/repository/:id` | Remove a repository contract |
| PATCH | `/api/clauses/:id` | Correct a clause type |
| POST | `/api/library` | Import a clause-library PDF, or a legal review (.xlsx or .csv; admin and legal) |
| GET | `/api/library/export` | Download the clause library as CSV |
| PATCH | `/api/library/:id` | Correct a library clause, or change its status (admin and legal) |
| DELETE | `/api/library/:id` | Remove a library clause |
| POST | `/api/custom-clauses` | Add a custom clause |
| PATCH | `/api/custom-clauses/:id` | Edit a custom clause |
| DELETE | `/api/custom-clauses/:id` | Remove a custom clause |
| POST | `/api/rules/business` | Add a business rule |
| PATCH | `/api/rules/business/:id` | Edit or toggle a business rule |
| DELETE | `/api/rules/business/:id` | Remove a business rule |
| PATCH | `/api/rules/legal/:id` | Switch a built-in legal or entity rule on or off, change its severity or exceptions |
| PATCH | `/api/learning/rules` | Override a rule for a contract type |
| PATCH | `/api/learning/missed/:id` | Close or reopen a missed issue |
| GET | `/api/admin/export` | Full export (zip) |

An SPA may also want JSON variants of the three form-based auth endpoints (returning `{ ok }` or `{ error }` instead of 303 redirects); if added, keep the redirecting versions for plain HTML forms.

### 8.2 New read endpoints implied by the pages

| Method | Suggested path | Replaces data loaded by | Returns |
|---|---|---|---|
| GET | `/api/session` | Root layout, `/login` | `{ user: { id, name, email, role, kind } \| null, authEnabled, aiEnabled, directUpload, hasAccounts }`. Public, so the login screen can use `hasAccounts`. |
| GET | `/api/auth/setup?token=` | `/setup` | `{ name, email }` for a valid token, else 404. Public. |
| GET | `/api/home` | `/` | `{ recentReviews: [{ id, title, fileName, entity, contractType, status, riskScore, issueCount, createdAt }], repositoryCount, repositoryByEntity: [{ entity, count }], libraryClauseCount, customClauseCount, legalRuleCount }`. Could be split into `GET /api/reviews?limit=25` plus `GET /api/stats`. |
| GET | `/api/reviews?limit=&cursor=` | `/` (recent reviews) | Paged review list as above. |
| GET | `/api/reviews/:id/word` | (exists) | The Word copy with margin comments, unchanged. |
| GET | `/api/reviews/:id/detail` | `/review/:id`, `/review/:id/report` | `{ review: { id, status, stage, error, createdAt, riskScore }, result: ReviewResult \| null, document: { id, title, fileName, mimeType, pageCount, scanned, text? }, feedback: { [findingId]: { verdict, reason } }, missed: [{ id, quote, note, severity, page }], lawDescriptions }`. Keep `GET /api/reviews/:id` as the light progress poll. |
| GET | `/api/repository` | `/repository` | `[{ id, title, fileName, contractType, entity, counterparty, tags[], isTemplate, scanned, pageCount, size, createdAt, clauses }]`. Consider server-side search (`?q=`) instead of shipping 12,000 characters of text per contract. Move the entity backfill out of the GET. |
| GET | `/api/repository/:id` | `/repository/:id` | `{ doc: { id, title, fileName, mimeType, contractType, entity, counterparty, tags, isTemplate, notes, pageCount, scanned, size, createdAt, text? }, clauses: [{ id, heading, text, clauseType, page }] }`. |
| GET | `/api/library` | `/library` | `{ standards: LibraryClause[], customs: CustomClause[], starters: Record<clauseType, ReviewTag>, canEdit }` (section 7.9). |
| GET | `/api/library/repository-clauses?clauseType=&cursor=` | `/library` | Repository clauses grouped or filtered by clause type, paged; today every one is sent at once. |
| GET | `/api/custom-clauses` | `/library` | Custom clauses with list fields as arrays. |
| GET | `/api/rules` | `/rules` | `{ laws, legal: [{ id, law, title, reference, severity, appliesWhen, enabled }], business: BusinessRule[] }` with arrays and parsed exceptions. Seed starter rules at deployment rather than on read. |
| GET | `/api/rules/prefill?fromMissed=` | `/rules?fromMissed=` | The prefilled rule draft built from a missed issue. |
| GET | `/api/learning` | `/learning` | `{ stats, typeExamples, rules, accuracy, suggestions, events }`. Consider caching `accuracy`, and paging `events` (`GET /api/learning/events?cursor=`). |
| GET | `/api/team` | `/team` | `{ me, firstAccount, minPassword, roles, people: [{ id, name, email, role, active, status, lastSeenAt }] }`. Decide whether non-admins may read it (today they can). |
| GET | `/api/meta` | Client components that import value lists from `src/lib` | Contract types, clause types and categories, entities, severities, rule kinds and their help text, fact fields, review stages, roles, laws. Alternatively bundle `knowledge.json` with the front end. |

---

## 9. Inconsistencies and gaps found while documenting

These are observations about the current code, listed so the rebuild can decide whether to keep or fix each one. None was changed.

1. **Switched-off accounts and stale team sessions still reach most API routes.** The middleware only checks the cookie signature and expiry. `currentUser()`, which rejects switched-off accounts and team-password sessions once accounts exist, is called by the page layout but by only a few routes (team, export, custom clauses, and feedback/missed, which use it only to credit the vote). A switched-off person keeps API access for up to 30 days, and a team-password cookie for up to 12 hours after the first account is created, on every other endpoint, including deleting reviews and repository contracts, changing rules and downloading files. The rebuild should check the account on every request.
2. **Custom clause role check lets a `null` user through.** `POST`/`PATCH`/`DELETE /api/custom-clauses` reject only `role === "member"`; a request whose `currentUser()` is `null` (case 1) passes.
3. **Few role checks.** Only team management, the export, custom clauses, the contract register, legal review imports and library status changes check roles. Business rules, legal rule switches, learning overrides, missed-issue status, clause-library PDF imports and edits, repository edits and deletes, and review deletes are open to members too, although `ROLES` describes admins as the ones who manage "rules and settings". The library page's `canEdit` hides the custom clause controls and the Approve button and status select; importing PDFs and correcting or removing library versions is open to everyone in both the UI and the API.
4. **Team list visible to every signed-in user.** `/team` lists everyone's name, email, role and status; only the nav link is limited to admins.
5. **`POST /api/team` validates before checking permission**, so a non-admin can learn whether an email address belongs to an account ("Someone with that email is already on the team.").
6. **Toggling a custom clause clears its scope.** `PATCH /api/custom-clauses/:id` merges the stored row (where `contractTypes` and `entities` are `;`-joined strings) with the body and passes the result to `cleanCustomClause`, which accepts only arrays for those two fields. The on/off toggle sends only `{ enabled }`, so the clause's contract types and entities are wiped and it then applies to every contract.
7. **Uncaught errors return a bare 500 instead of `{ error }`:** `PATCH`/`DELETE /api/rules/business/:id` with an unknown id (no 404); `rerun` and `facts` when the re-run fails; `ai` and `feedback` on a review that is not complete (its `resultJson` is `"{}"`); `GET /api/files/:id` and `/html` when the stored file is missing; `POST /api/upload` with malformed JSON. The printable report page also fails on a review that is not complete.
8. **Orphaned uploads.** With direct uploads, if the blob is over 25 MB or the pathname is invalid, `readContractUpload` throws before `ingestFile` (which deletes failed uploads) runs, so the blob stays in storage. In `POST /api/library` the `finally` clean-up does not run either, because `storageKey` is set only after `readContractUpload` returns.
9. **Leftovers after deletion.** Deleting a review or repository contract leaves its `TrainingExample` rows (document and clause ids as `sourceId`) and `Embedding` rows. Keeping feedback and missed issues is deliberate (`onDelete: SetNull`); keeping training examples may be too, but it is not documented.
10. **`to-repository` is not idempotent.** Each call creates another repository document and another copy of the file.
11. **GET pages that write.** `/repository` saves detected entities and `/rules` seeds the starter rules (as does every review run). In an SPA these writes should move out of read endpoints.
12. **Unlogged configuration changes.** Creating, editing, toggling or deleting business rules, switching legal rules, and deleting standard library clauses write no learning event, while custom clause and other library changes (including a legal review import and a change of a library version's status) do.
13. **Silent validation.** `PATCH /api/repository/:id`, `POST /api/reviews/:id/rerun`, `PATCH /api/library/:id` and `PATCH /api/team/:id` ignore invalid values and still return 200. `PATCH /api/team/:id` with an invalid role on the last admin returns the "needs at least one admin" error even though nothing would change.
14. **`PATCH /api/learning/missed/:id` reports every failure as 404 "Not found."**, and `PATCH /api/learning/rules` accepts any `ruleKey` string, so overrides can be stored for keys that match no check.
15. **`/api/files/:id/html` returns JSON (`{ html }`), not an HTML page**, and the mammoth output is inserted into the page without sanitising. Word documents can carry hyperlinks; sanitising the HTML (for example removing `javascript:` links) would be safer.
16. **Responses are inconsistent in shape.** Some create endpoints return the full row (`POST /api/rules/business`, `POST /api/reviews/:id/missed`), others only `{ id }`; `PATCH /api/library/:id` returns `validFor` as a `;`-joined string while the pages use arrays.
17. **Sessions cannot be revoked.** Sign-out deletes only the browser cookie; there is no server-side session list, and changing a password (through a new setup link) does not end existing sessions. The signing key falls back to a value derived from `APP_PASSWORD` when `AUTH_SECRET` is unset, so changing the team password then signs everyone out.
18. **The export holds everything in memory.** `buildExport` reads every row and every stored file before the zip stream starts, within a 300-second limit; the code comment points large stores to `npm run export`.
19. **Any signed-in user can download any stored file** by document id, review or repository alike. This matches a single-team tool but needs a decision if the ERP has finer permissions.
20. **`.xlsx` and `.csv` go through direct upload too.** `POST /api/upload` issues tokens for `.xlsx` and `.csv` names and `src/lib/upload-client.ts` sends them as `application/vnd.openxmlformats-officedocument.spreadsheetml.sheet` and `text/csv`, so a legal review reaches `POST /api/library` on Vercel as well as locally. Only that route reads workbooks.
21. **Legal reviews cannot be removed or edited in the app.** `ClauseReview` rows are only written by an import (a later import of the same wording overwrites the row); there is no endpoint to list, change or delete them.
