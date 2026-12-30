# Screens, interactions and design system

This is the frontend specification for rebuilding the contract review tool in React inside another system. It describes every page, every component, every control and what it does, and the design system the screens are built on. It was written from the source code; each section cites the files it comes from. Where the code does something odd or inconsistent, it is described as it is and listed again in "Known inconsistencies" at the end, so the rebuild can choose to keep or fix it deliberately.

Paths are relative to the repository root. "Toast" means the small dark notice in the bottom-right corner (see 5.1). "Confirm dialog" means the browser's native `window.confirm`.

Contents

1. Navigation structure and app shell
2. Sign-in, sessions and roles
3. Pages
   - 3.1 Sign in (`/login`)
   - 3.2 Set your password (`/setup`)
   - 3.3 Team (`/team`)
   - 3.4 Home and upload (`/`)
   - 3.5 Review in progress (`/review/[id]` while running)
   - 3.6 Review workspace (`/review/[id]`)
   - 3.7 Printable report (`/review/[id]/report`)
   - 3.8 Repository (`/repository`)
   - 3.9 Repository contract (`/repository/[id]`)
   - 3.10 Clause library (`/library`)
   - 3.11 Rules (`/rules`)
   - 3.12 Learning (`/learning`)
   - 3.13 Pages that do not exist
4. Document viewers (PDF, Word, text) and quote highlighting
5. Shared components
6. Upload pipeline and OCR of scanned PDFs
7. Keyboard shortcuts
8. Browser storage
9. Confirmations and toasts catalogue
10. Responsive behaviour and print
11. Design system
12. Copy conventions
13. Reference lists used by the screens
14. Known inconsistencies and likely bugs

---

## 1. Navigation structure and app shell

Source: `src/app/layout.tsx`, `src/components/NavLinks.tsx`, `src/components/Toast.tsx`, `src/middleware.ts`.

### 1.1 Routes

| Route | Page file | Component | Who sees it |
|---|---|---|---|
| `/` | `src/app/page.tsx` | server page + `ReviewUpload` | everyone signed in |
| `/review/[id]` | `src/app/review/[id]/page.tsx` | `ReviewProgress` or `ReviewWorkspace` | everyone |
| `/review/[id]/report` | `src/app/review/[id]/report/page.tsx` | server page + `PrintButton` | everyone (opens in a new tab) |
| `/repository` | `src/app/repository/page.tsx` | `RepositoryBrowser` | everyone |
| `/repository/[id]` | `src/app/repository/[id]/page.tsx` | `RepositoryDocument` | everyone |
| `/register` | `src/app/register/page.tsx` | `RegisterManager` | everyone signed in (editing admin and legal) |
| `/library` | `src/app/library/page.tsx` | `ClauseLibrary` | everyone (editing partly role-gated) |
| `/rules` | `src/app/rules/page.tsx` | `RulesManager` | everyone. Query `?tab=business`, `?fromMissed=<id>` |
| `/learning` | `src/app/learning/page.tsx` | `LearningDashboard` | everyone |
| `/team` | `src/app/team/page.tsx` | `TeamManager` | everyone signed in; editing is admin only |
| `/login` | `src/app/login/page.tsx` | server form | public |
| `/setup?token=…` | `src/app/setup/page.tsx` | server form | public |

Browser tab titles: root "Contract review · The/Nudge"; pages use "<Name> · Contract review" (for example "Rules · Contract review", "Sign in · Contract review", "Set your password · Contract review"); a review uses "<contract title> · Contract review" ("Review not found" if missing); a repository contract uses "<title> · Repository" ("Not found" if missing). The home page and report page set no title of their own. The favicon is `/brand/thenudge-slash-brown.png`. Page language is `en-GB`.

### 1.2 Top navigation bar (every page)

A sticky bar, 60 px high (`--nav-h`), warm paper background with a hairline bottom rule (`.nav`). Left to right:

1. **Brand** (`.nav__brand`): The/Nudge wordmark image (`/brand/thenudge-wordmark-brown.png`, 20 px high, alt "The/Nudge"), then a hairline divider and the product name "Contract review" (`.nav__product`). The whole block links to `/` (aria-label "Contract review home").
2. **Main links** (`NavLinks`, `.nav__links`), each an icon (lucide, 16 px, stroke 1.75) plus label:
   - Review (`FileSearch`) → `/`. Active on `/` and any path starting `/review`.
   - Repository (`FolderOpen`) → `/repository`. Active on `/repository…`.
   - Register (`BookText`) → `/register`. Active on `/register…`.
   - Clause library (`Library`) → `/library`.
   - Rules (`ListChecks`) → `/rules`.
   - Learning (`GraduationCap`) → `/learning`.
   The active link is darker and has a 2 px brown underline sitting on the bar's bottom edge; it also gets `aria-current="page"`.
3. **Right-hand end** (`.nav__end`, pushed right):
   - **AI status badge**: "AI review on" (moss badge with a dot) when the server has an AI key (a Gemini key, or an Anthropic key as the fallback), tooltip "<name> adds a summary and extra risks to every review", where `<name>` is "Gemini", "Claude" or "AI" from the configured model id (`aiNameFor` in `src/lib/ai/names.ts`); otherwise "Rule checks only" (neutral badge), tooltip "AI review is off". No page names the settings or keys that switch AI on.
   - **Team icon button** (`Users` icon, ghost icon button, tooltip "Team and sign-in") → `/team`. Only when the current user's role is admin (this includes the team-password session and local mode).
   - **First name** of the signed-in person (`.nav__user`, tooltip shows their email). Only for personal accounts, not for the team-password session or local mode.
   - **Sign out** (`LogOut` icon, ghost icon button, tooltip "Sign out"). Only when sign-in is switched on and someone is signed in. It is a form that POSTs to `/api/auth/logout`, which deletes the cookie and redirects to `/login`.

**Narrower windows.** The bar never pushes the page sideways; it gives way in steps (window width):

| At or below | What changes |
|---|---|
| 1480 px | The product name "Contract review" is hidden (the wordmark stays). |
| 1400 px | Tighter gaps between the brand, links and end; the AI status badge shows only its dot (`.nav__badge-text` hidden, tooltip unchanged). |
| 1280 px | The signed-in person's first name is hidden. |
| 1180 px | Main links show icons only. Each link has `title` set to its label, so the name appears on hover. |
| 720 px | Phone layout: smaller padding, the AI badge is hidden. |

### 1.2a Footer and the how-to-use note (every signed-in page)

Source: `src/components/help/SiteFooter.tsx`, `src/components/help/SopContent.tsx`. Rendered by the layout after the page on every page except `/login` and `/setup`.

- **Footer** (`.foot`, 40 px high, `--foot-h`; hairline top rule, small faint text): "The/Nudge · Contract review", an italic note "Prepares contracts for legal review; a person signs off." (hidden under 720 px), and on the right an underlined text button with a `BookOpen` icon, **How to use this tool** (`aria-haspopup="dialog"`). Full-height pages subtract the footer: `.workspace` and `.docdetail` are `100vh - --nav-h - --foot-h` high, `.page` and `.progress-page` have that as their minimum height, so the footer sits at the bottom of the window on short pages and under the review workspace without scrolling.
- **The note** (opened by the button, or on load and on `hashchange` when the URL hash is `#how-to-use`): the standard modal backdrop and a wide modal (`.modal--sop`, 880 px, full height less 48 px, `role="dialog"`, `aria-modal`, labelled by its title). Head: kicker "Standard operating procedure", title "How to use the contract review tool", close button (X, aria-label "Close", focused on open). Under it a contents strip (`.sop__toc`) of buttons that scroll the body to each section: Purpose, How a review works, Roles, How to use it, Guardrails, Keeping it accurate, Troubleshooting, Glossary. The body scrolls on its own; the page behind does not scroll while the note is open. Escape, the X or a click on the backdrop closes it, clears a `#how-to-use` hash and returns focus to the button that opened it.
- **Content** (static text in `SopContent.tsx`, numbered `/01` to `/08`): purpose and scope; how a review works (seven `/01` steps in the `.steps` style: upload, read and split, type and entity, facts and register, four checks, findings and risk score, sign-off); roles and access (table of admin, legal reviewer, member); how to use it (procedures A to H: review a contract, correct the facts, give feedback, flag a miss, Ask, file a signed contract, keep the register up to date, rules and the clause library); guardrails (human sign-off, confidentiality, AI and outside services, known limits, feedback discipline); keeping it accurate (table of task, how often, owner); troubleshooting (problem and what to do); glossary (including Severity, with the meaning of each level, and Escalate, with the kinds of point that go to the CS, senior management or external counsel). Procedure A tells the reader to read the Overview in its order (risk score, summary, Start here, anything to escalate, the deal, key terms, register card, contract facts) and to check our role first. It names no contract, counterparty or register row.

### 1.3 Notice bar

Directly under the nav, a gold-tinted strip (`.notice-bar`, `role="status"`) shown only when someone is signed in with the shared team password, on every page except `/team`: "You are signed in with the team password. Create your own admin account so everyone can sign in as themselves." The words "Create your own admin account" link to `/team`.

### 1.4 Global wrappers

- `ToastProvider` wraps every page, so any page can raise toasts (see 5.1).
- `IntakeProvider` (`src/components/intake/IntakeProvider.tsx`) wraps every page inside it, so a folder being added carries on across pages (see 5.15).
- The layout decides whether the page needs a user. If sign-in is on, the page is not `/login` or `/setup`, and there is no valid user, it redirects to `/login?next=<path>` (no `next` for `/`).
- `/login` and `/setup` pages are full-screen overlays (`.login`, fixed, z-index 50) that cover the nav bar, so in practice they show no navigation.

### 1.5 No sideways scrolling

No page scrolls horizontally at any window width, down to 375 px. Tables (and the review tab strip) scroll inside their own box, never the page.

- `body` has `overflow-x: clip` as a safety net.
- The review panel body (`.side__body`) wraps long words (`overflow-wrap: break-word`). In the register card, values and file names wrap anywhere.
- Under 720 px, button labels may wrap (`.btn` `white-space: normal`) instead of running off the edge.
- Header button groups (for example on the register) wrap onto a second line.
- The figure strips (`.repo-stats`) give each figure its own equal column, however many there are. Under 720 px they stack.

---

## 2. Sign-in, sessions and roles

Source: `src/middleware.ts`, `src/lib/auth.ts`, `src/lib/users.ts`, `src/app/api/auth/*`, `src/app/api/team/*`.

### 2.1 Modes

| Mode | When | What the user experiences |
|---|---|---|
| **Local mode** | No `APP_PASSWORD` and not running on Vercel | App is fully open. The user is treated as "Local", role admin. No sign-out button, no name in the nav, Team icon visible. `/login` redirects to `/`. |
| **Not configured (hosted)** | No `APP_PASSWORD` on Vercel | Every page returns a standalone 503 page: kicker "Contract review", heading "Sign-in is not set up yet", text explaining that the app holds confidential contracts and an admin must add `APP_PASSWORD` in Vercel and redeploy. White card, brown hairline border with a stronger top rule, on paper background. API calls return 503 JSON "Sign-in is not set up. Set APP_PASSWORD." |
| **Team-password session** | `APP_PASSWORD` set and no personal account exists yet | The login page asks only for the team password. Signing in lands on `/team` to create the first admin account. Session lasts 12 hours. Role is admin. Notice bar shows on every page. Once any account exists, this session stops working (the layout redirects to login). |
| **Personal session** | At least one active account exists | Email and password login. Session lasts 30 days. Role comes from the account. |

Unauthenticated page requests are redirected to `/login?next=<path and query>`; unauthenticated API calls get 401 "Sign in to continue." The session cookie is `cr_session` (HTTP-only, SameSite Lax, secure in production).

### 2.2 Roles

Defined in `src/lib/users.ts` (`ROLES`), shown on the Team page:

| Role key | Label | Help text shown |
|---|---|---|
| `admin` | Admin | Manages the team, rules and settings |
| `legal` | Legal reviewer | Their votes count double when the tool tunes its checks |
| `member` | Member | Reviews contracts and gives feedback |

### 2.3 Role-dependent UI (complete list)

| Place | Admin | Legal | Member | Team-password session | Local |
|---|---|---|---|---|---|
| Nav Team icon | yes | no | no | yes | yes |
| Nav first name | yes | yes | yes | no | no |
| Nav sign-out | yes | yes | yes | yes | no |
| Notice bar | no | no | no | yes (not on `/team`) | no |
| `/team` add-person form, role pickers, New link, Switch off/on, Export card | yes | no (read-only list) | no (read-only list) | first-account form only | yes (as admin) |
| `/register` "Add a contract", "Import a register", row edit and remove | yes | yes | no | yes | yes |
| `/library` "Add a clause" button | yes | yes | no | yes | yes |
| `/library` custom clause Edit / Switch on-off / Remove | yes | yes | no | yes | yes |
| `/library` library version Approve button and Status select | yes | yes | no | yes | yes |
| `/library` import a legal review (.xlsx) | yes | yes | button shown, server refuses (403) | refused (403: no account) | yes |
| `/library` import PDFs, library version type correction and remove | everyone (not gated) | | | | |
| Feedback votes | weight 1 | weight 2 (no visible difference) | weight 1 | weight 1 | weight 1 |
| Flagged misses and team events | credited to the person | | | not credited | not credited |
| Everything else (upload, re-run, delete review, repository edits, rules, learning controls) | open to all roles | | | | |

The server enforces only: team changes and export (admin), custom clauses, the contract register, legal review imports and library status changes (admin or legal), first-account creation (team-password or local session). The page's `canEdit` is `role !== "member"`, so it is also true for a team-password session, whose status changes and review imports the server then refuses.

---

## 3. Pages

### 3.1 Sign in (`/login`)

Source: `src/app/login/page.tsx`, `src/app/api/auth/login/route.ts`.

- If sign-in is switched off, redirects to `/`.
- Centred white card (`.login__card`) on paper, with a hairline border and a stronger top rule. Contents top to bottom: wordmark image; kicker "Contract review"; heading "Sign in"; caption:
  - when accounts exist: "This tool holds confidential contracts. Sign in with your own account."
  - before any account: "Use the team password once to create the first admin account. After that, everyone signs in with their own."
- Fields (each an input with a leading icon inside `.search`):
  - **Email** (envelope icon, `type=email`, autofocus, required). Only when accounts exist.
  - **Password** labelled "Password" (or "Team password" before any account), lock icon, required, autofocus when it is the only field.
- Hidden field `next` (defaults to `/`).
- Error row (clay tinted, alert icon, `role="alert"`) when the URL has `?error=…`: "That email and password do not match an active account. Try again." or, for the team password, "That password is not right. Try again."
- **Sign in** button (primary, full width of the card's flow). Native form POST to `/api/auth/login`.
- Caption under the button when accounts exist: "Forgot your password? Ask an admin for a new setup link."
- Behaviour: a wrong attempt waits 0.8 s, then redirects back to `/login?error=1&next=…`. A correct personal login redirects to `next` (only same-site paths are honoured). A correct team password redirects to `/team`.

### 3.2 Set your password (`/setup?token=…`)

Source: `src/app/setup/page.tsx`, `src/app/api/auth/setup/route.ts`.

Same card layout as login.

- **Valid link**: heading "Welcome, <first name>"; caption "Choose a password for <email>. Only you will know it." Fields "New password" (help "At least 10 characters") and "Type it again", both lock-icon inputs with `minLength` 10. Button "Set password and sign in". On success the person is signed in and sent to `/`.
- **Errors** shown in the clay error row: `short` "Use at least 10 characters.", `match` "The two passwords are different.", `link` "This link has expired or was already used.", anything else "Something went wrong. Try again."
- **Invalid or expired link**: heading "This link no longer works"; caption "Setup links last seven days and work once. Ask an admin for a new one, or sign in if you already set your password." ("sign in" links to `/login`).

### 3.3 Team (`/team`)

Source: `src/app/team/page.tsx`, `src/components/team/TeamManager.tsx`, `src/app/api/team/route.ts`, `src/app/api/team/[id]/route.ts`, `src/app/api/admin/export/route.ts`.

Two states.

**A. First account (no account exists yet).** Shown to the team-password session (and in local mode before accounts exist).

- Kicker "Team", title "Create the first admin account", lead paragraph explaining that everyone will sign in with their own account so votes, corrections and flagged misses show who made them, that this person becomes the first admin, and that the team password stops working once the account exists.
- Card form (`.card.team-form`, max 440 px): "Your name" (autocomplete name), "Work email" (email), "Your password" (minLength 10, help "At least 10 characters. Only you will know it.").
- Button "Create my admin account" with a shield icon; shows "Creating…" and is disabled while saving.
- POST `/api/team` `{name, email, password}`. On success: toast "Your account is ready. Add the rest of the team below", the person is signed in to their new account, the page refreshes into state B. On error: error toast with the server message ("Enter a name.", "Enter a valid email address.", "Someone with that email is already on the team.", "Use a password of at least 10 characters.", "Sign in with the team password first.").

**B. Team list.**

- Kicker "Team", title "Who can sign in", lead "Each person has their own account. Their votes, corrections and flagged misses are credited to them, and votes from legal reviewers count double when the tool tunes its checks."
- **Setup link panel** (`.setup-link`, moss-tinted, `role="status"`), shown after adding a person or making a new link: caption "Send this link to <name>. It works once and lasts seven days; they choose their own password with it. It will not be shown again." Then a read-only monospace input with the URL (selects all on focus), a **Copy** button (copies to clipboard, toast "Link copied") and a ghost **Done** button that hides the panel.
- **Add form** (admins only), a single row card (`.team-form--row`): Name, Email, Role select (Admin / Legal reviewer / Member, default Member), button "Add and get setup link" with a user-plus icon ("Adding…" while busy). POST `/api/team`. Success: setup link panel appears, toast "<name> added", list refreshes, form clears. Error: error toast ("Only admins can add people." and the validation messages above).
- **People table** (inside `.table-wrap`), sorted active first then by name. Columns:
  - Person: name, " · you" in faint text for the current user, email underneath in caption style.
  - Role: admins see a compact select (`.select.cm-type-pick`, tooltip is that role's help text) that PATCHes `/api/team/<id>` `{role}` immediately, toast "Role updated". Others see the role label as text.
  - Status badge: Active (moss), Invited (gold, setup link still valid), Link expired (neutral), Switched off (neutral). Switched-off rows are dimmed to 60 %.
  - Last signed in: date or "–".
  - Actions (admins only, right-aligned):
    - **New link** (ghost small button, link icon), only for active accounts; tooltip "Make a new one-time setup link, for a new person or a forgotten password". PATCH `{newLink: true}`; shows the setup link panel; toast "New setup link made".
    - **Switch off / Switch on** (ghost small button, power icon; clay text when switching off). Not shown on your own row. PATCH `{active}`; toast "<name> can no longer sign in" or "<name> can sign in again".
  - Server refusals appear as error toasts: "The team needs at least one admin. Make someone else an admin first.", "You cannot switch off your own account.", "Only admins can change the team.", "Person not found."
- **Role legend** under the table (caption list): "**Admin**: Manages the team, rules and settings", and so on for each role.
- **Export everything** card (admins only): kicker "Export everything", paragraph explaining the zip contains every contract file, every review, repository, clause library, rules, feedback and learning, team accounts (passwords hashed), built-in checks and thresholds, schema and rebuild guide, and that it is confidential. Ghost small link-button "Download full export" (download icon) → GET `/api/admin/export` (downloads `contract-review-export-YYYY-MM-DD.zip`; non-admins get 403 JSON).

Every team change is also written to the Learning timeline.

### 3.4 Home and upload (`/`)

Source: `src/app/page.tsx`, `src/components/ReviewUpload.tsx`, `src/components/ContractLoader.tsx`, `src/lib/ocr-client.ts`, `src/lib/upload-client.ts`.

Layout: `.page` container (max 1320 px). Top to bottom:

**1. Setup steps strip** (`.setup-steps`, three columns separated by hairlines, strong top rule; one column under 900 px). Each step shows an index marker (`/01`, `/02`, `/03`) or, when done, a moss check-circle icon, then a title, a line of text and an optional link "… →".

| Step | Done when | Text when done | Text when not done | Link |
|---|---|---|---|---|
| Build the repository | repository has at least one contract | "<n> contract(s) across <entity> (<count>), …." | "Add signed contracts and approved templates, sorted by type and by The/Nudge, the*delta, the*spark or AIC NCore." | "Open the repository →" / "Add contracts →" to `/repository` |
| Set the clause library | library clauses + enabled custom clauses > 0 | "<n> library clause(s) (<k> approved) and <m> of your own that every review is checked against." (<n> counts every `LibraryClause`, <k> those with `status = approved`; the "and … of your own" part only when <m> > 0) | "Define the standard wording for each clause, including your own operational clauses." | "Open the library →" / "Set up the library →" to `/library` |
| Review contracts | at least one review exists | "Upload a contract below. Each one is checked against the repository, the clause library, the law and your business rules." (same either way) | | none |

**2. Two-column grid** (`.home-grid`, 1.6 : 1; one column under 1100 px).

Left column: kicker "Contract review", title "Upload a contract to review", lead "Each contract is checked three ways: against the wording in our repository, against the laws that govern Indian non-profits, and against our own business rules." Then the **upload drop zone** (below).

Right column (`.steps`, numbered list with a strong top rule and hairlines between):
- `/01` **Boilerplate**: "Finds missing clauses and wording that departs from <link: n contracts in the repository>, and suggests standard wording." With an empty repository the link is replaced by "standard practice. Add contracts to the repository to compare against your own".
- `/02` **Legal**: "<number of legal rules> checks across FCRA, CSR rules, income tax, GST, the DPDP Act, stamp duty, governing law and safeguarding, plus AIC NCore's own Memorandum and Articles."
- `/03` **Business**: "Our own rules for payment terms, renewals, approvals and more." plus link "Add or edit rules" → `/rules?tab=business`.
- Caption: "Click any finding to jump to the exact passage in the contract."

**Upload drop zone** (`ReviewUpload`):

- A large dashed box (`.dropzone`, min 300 px high), keyboard-focusable (`role="button"`, aria-label "Upload a contract to review"). Click, Enter or Space opens the file picker (accept `.pdf,.docx,.txt`, single file). Dragging a file over it switches to the active style (solid brown border, lighter background, icon lifts 4 px) and the title becomes "Drop to start the review". Dropping uploads the first file.
- Idle contents: file-up icon in a taupe tile; title "Drop a contract here"; hint "or choose a file from your computer" ("choose a file" underlined); meta "PDF, Word or text · up to 25 MB · scanned PDFs are read automatically".
- **Client-side validation** (shown as a clay error row inside the box, `role="alert"`): "Please upload a PDF, Word (.docx) or text file." and "Files must be 25 MB or smaller."
- Under the box: label "Contract type" and a select (max 260 px): "Detect automatically" (default) plus every contract type (see 13.1); caption "You can change it after the review too." The select is disabled while uploading. A chosen type is sent with the upload.
- **Busy state** (box becomes solid-bordered, not clickable): the large `ContractLoader` (see 5.4) whose highlighted icon follows the stage, title "Reviewing <file name>", and a progress list (`.progress-steps`):
  1. Optional OCR line (see section 6): "Checking for scanned pages", then if any page has no text "Scanned pages found: getting text recognition ready", then "Recognising text on scanned page <i> of <n>" with a thin progress bar (`.ocr-bar`), then "Recognised text on <n> scanned page(s)". The line disappears after the check if no scanned pages were found. Its marker spins while active and becomes a moss check when done.
  2. Four timed steps: "Reading the document"; "Comparing with <n> contract(s) in the repository" (or "Checking standard clauses" with an empty repository); "Running <n> legal checks (FCRA, CSR, tax and more)"; "Applying business rules". These advance every 0.9 s once the file is being sent; they are cosmetic (the server answers as soon as the file is stored). Markers: empty ring (to do), spinning ring (active), moss filled circle with a white check (done).
- On success the browser navigates to `/review/<id>`, which shows the real server progress (3.5).
- On failure the box returns to idle and shows the server's error (for example "Attach a file.", "Files must be 25 MB or smaller.", "Something went wrong while processing the file. Please try again.", or "Upload failed.").

**3. Recent reviews** (`.sechead` "Recent reviews" with "<n> shown" on the right, up to 25, newest first).
- Empty state (`.empty`): file-search icon tile, "No reviews yet", "Reviews you run will appear here, so you can come back to them later."
- Table (scrolls horizontally on narrow screens): Contract (title, links to `/review/<id>`), Type, Entity ("–" if none), Risk (the `RiskPill` for complete reviews; otherwise a badge "Failed" in clay or "In progress" in neutral), Issues (count of findings with status issue, "–" if not complete), Reviewed (date, for example "3 Dec 2026").

### 3.5 Review in progress (`/review/[id]` while running or failed)

Source: `src/app/review/[id]/page.tsx`, `src/components/review/ReviewProgress.tsx`.

Shown whenever the review's status is not COMPLETE. A centred card (`.progress-card`, max 560 px, shadow) in the middle of the viewport:

- Kicker "Reviewing", the contract title as a heading.
- While running: the large `ContractLoader` cycling its four icons, labelled with the current server stage for screen readers.
- When failed: a clay line with an alert icon and the stored error (default "The checks could not finish on this contract.").
- The six real stages (`.progress-steps` with `is-done` / `is-active` classes): "Reading the contract", "Splitting it into clauses", "Comparing wording with the repository and clause library", "Checking the law", "Checking business rules", "Scoring the risk". Done stages show a moss check-circle; the active one has a pulsing brown dot; later ones a small hollow dot. The active item has `aria-current="step"`.
- **Polling**: every 1.2 s while PROCESSING, GET `/api/reviews/<id>` (returns status, stage, error, createdAt). When it becomes COMPLETE, the page refreshes and the workspace replaces this card. Network errors are ignored and polling continues.
- **Stalled**: if still processing 3 minutes after the review was created, caption "This is taking longer than usual. You can run the checks again." and the action buttons appear.
- **Actions** (only when failed or stalled):
  - **Run the checks again** (primary, refresh icon): immediately shows the first stage as active, POSTs `/api/reviews/<id>/rerun` (runs synchronously), then refreshes. On failure shows the failed state with "The checks could not finish on this contract. If it keeps failing, the file may be damaged." and the error toast "The checks could not finish".
  - **Delete** (ghost, clay text, bin icon): confirm dialog `Delete the review of "<title>"?`, then DELETE `/api/reviews/<id>` and go to `/`.
  - Both are disabled while the re-run is in flight.
- A non-existent id shows the framework's default 404 page.

### 3.6 Review workspace (`/review/[id]` when complete)

Source: `src/components/review/ReviewWorkspace.tsx`, `FindingCard.tsx`, `AskPanel.tsx`, `ContractFacts.tsx`, `EntityProfileCard.tsx`, `src/components/SplitPane.tsx`, `src/components/viewer/*`.

The page fills the viewport under the nav (`.workspace`, height `100vh - 60px`, min 520 px). It is a resizable two-pane split (`SplitPane`, storage key `contract-review.split`, default 56 % for the contract): the **document viewer** on the left (section 4) and the **review panel** on the right (`.side`, white, minimum 360 px). Muted findings (those the team's feedback has muted) are excluded from all counts and lists but kept in a collapsible section on each tab.

#### 3.6.1 Panel header (`.side__head`)

- Kicker "Review · <date>" and the contract title (light, clamped to two lines, full title in the tooltip).
- **Risk chip** (`.riskchip`, top right): score in large light numerals with "/100", band label in uppercase coloured by band (clay "High risk" at 50 and above, gold "Needs attention" at 20 to 49, moss "Low risk" below 20), and a small bar filled to the score (minimum 4 %). Clicking opens the Overview tab. Tooltip "Risk score. Open Overview for the breakdown".
- **Meta row** (small, wraps), items separated by "·":
  - **Contract type picker** (`.typepick`: borderless select with a dashed underline). Changing it re-runs the checks with that type: POST `/api/reviews/<id>/rerun` `{contractType}`; toast "Re-checked as <type in lower case>"; page refreshes. Tooltip "Change the contract type to re-run the checks".
  - Provenance note in faint text: "from the contract register" (when `result.typeFromRegister` is set and its type is the review's type; tooltip "The contract's title does not say what kind of contract it is, so the contract register decided: it lists this contract with <counterparty> as “<nature label>”. Detection alone would have said <detected type>. Pick a type to override."), else "set manually" (type differs from what was detected), "learned from your corrections" (detected by the learned model; tooltip "Detected by the model trained on your team's corrections") or "detected".
  - **Entity picker** (same style): "Entity not set" plus the five entities (The/Nudge, AIC delta, the*spark, NTPL, The Nudge Foundation USA). Changing it re-runs: POST rerun `{entity}`; toast "Re-checked as <entity>" or "Re-checked as no entity". Tooltip "Which of our organisations this contract is for. Changing it re-runs the checks".
  - "<n> page(s)", "<n> clauses".
  - **"Scanned · OCR"** gold badge when the text was recognised from images; tooltip "Text was recognised from a scanned image, so quotes may contain small errors. Clicking a finding opens its page rather than highlighting the words."
  - Both pickers are disabled while any panel action is busy.

#### 3.6.2 Tabs (`.side__tabs`, `.tabs`, `role="tablist"`)

In order: **Overview**, **Boilerplate**, **Legal**, **Business**, **AI** (only when AI is configured or the review already has AI findings), **Ask**. The check tabs and AI show a count badge of open (non-pass, non-muted) findings when above zero; the badge is clay-tinted when at least one is an issue. Switching tabs scrolls the panel body back to the top. Tab state is not kept in the URL or storage; a reload returns to Overview.

#### 3.6.3 Overview tab

Blocks top to bottom (each `.block`, with a small uppercase kicker heading):

1. **Risk summary** (`.risk`): big score "/100"; band badge; a gradient meter (moss to 20 %, gold to 50 %, clay to 100 %) with a dark marker at the score; counts row with coloured dots: "<n> issues" (clay, a button that switches to the Legal tab with the Issues filter), "<n> to check" (dark gold `--tone-warning`), "<n> passed" (moss).
2. **AI banner** (only while AI is running or after it failed; see 3.6.9).
3. **Summary**: kicker "Summary", right-hand tag "Written by <name>" with a sparkles icon (AI summary) or "From the automated checks". `<name>` comes from the model id stored with the review (`result.ai.model`, through `aiNameFor`): "Gemini", "Claude" or "AI". Reviews keep the model id they were written with, so older ones still say "Written by Claude". The summary paragraph.
3a. **Start here** (only when there are open points; `topPoints(active)`, review-engine.md 17.7): caption "The points that matter most, most severe first"; up to six findings (unmuted issues, plus warnings that are critical or confirm) as `FindingCard`s with the check name badge shown.
3b. **Escalate before signing** and **The deal** (when the result has a `deal`; reviews from before December 2026 have none until re-run): see `DealCard` in 5.13.
4. **Key terms** (if any): kicker "Key terms", caption "Click a value to find it". A two-column grid of label/value pairs (`.terms`, one column under 720 px). Values that carry a quote are underlined buttons that highlight the passage in the viewer.
5. **Signing entity** (only when the entity has a constitution profile; AIC delta and The/Nudge): see `EntityProfileCard` in 5.9.
6. **Contract register** (only when `result.register` is set): see `RegisterCard` in 5.12.
6a. **Contract facts** (when the result carries facts): see `ContractFacts` in 5.10.
7. **Checks**: three tiles (`.checktile`, three columns, one under 720 px): "/01 Boilerplate", "/02 Legal", "/03 Business", each showing "<n> issues" (clay) and "<n> to check". Clicking a tile opens that tab.
9. **Flagged by your team** (only if misses were flagged on this review): right-hand link "Turn into rules" → `/learning`. Each miss (`.missed-item`, brown left rule) shows a severity badge (`SeverityBadge`, the stored value read with `normSeverity`) and the note; if it has a quote, a gold quote button that locates the passage.
10. **Closest repository contracts** (if any): list of links to `/repository/<id>` with the title, a brown "Template" badge for approved templates, and a "<n>% similar" label with a small bar.
11. Disclaimer (italic caption): "Automated checks look for wording, so a pass means the contract addresses a point, not that it is legally sufficient. Use this to prepare for legal review, not to replace it."

#### 3.6.4 Boilerplate tab

1. **Clause coverage** block: "**<present> of <expected>** expected clauses are present." then, muted: "Expected clauses are learned from <n> <type>s in the repository." or "Based on a standard checklist" plus ". Add contracts to the repository and this check will learn from them" when the repository is empty.
2. **Filter bar** (shared with the other check tabs, see 3.6.7).
3. Findings grouped by category (see 3.6.8), or caption "Nothing to show for this filter."
4. Muted findings section.
5. **Clause map** block: kicker "Clause map", caption "Similarity to the closest repository or library clause". One row per clause the contract was split into (`.clausemap`): a section heading in small caps whenever the article or part changes; then a button row with the index number, the clause heading (ellipsis), "<clause type> · p.<page>", an optional library line ("Library: <label>" in moss when the closest clause library version fits, "Check: <label>" in clay when it does not; tooltip "Closest clause library version: <topic>, "<label>" (<n>% similar)"), and on the right either "<n>%" with a bar or faint "No reference". Clicking a row highlights that clause in the viewer (tooltip "Show in contract").

#### 3.6.5 Legal tab

Filter bar; findings grouped by law (each group header shows the law's description on the right, for example "Foreign Contribution (Regulation) Act, 2010, as amended in 2020"); empty text "Nothing to show for this filter. <n> legal checks applied to this contract."; muted section; disclaimer "Legal checks reflect the law as understood in October 2026, including the Income-tax Act, 2025 and DPDP Rules, 2025. They flag points to confirm with counsel and are not legal advice."

#### 3.6.6 Business tab

- If no business rule applied: empty state "No business rules apply" with "Add rules for your payment terms, approval limits or anything else you check by hand." and link "Manage rules" → `/rules?tab=business`.
- Otherwise: filter bar, grouped findings (or "Nothing to show for this filter."), muted section, caption "<n> rule(s) applied. Manage business rules" (link).

#### 3.6.7 Filter bar (check tabs)

A segmented control (`.seg`, `role="group"`, aria-label "Filter findings") with three buttons, the pressed one filled brown:
- **To review <n>**: issues and checks (default).
- **Issues <n>**: issues only.
- **All <n>**: including passes.
Right of it, caption "Tip: press j / k to step through". The chosen filter is one shared state for all check tabs (it carries over when switching tabs) and resets on reload.

#### 3.6.8 Finding groups and cards

Findings are grouped by category in the order they arrive (already sorted issues first, then checks, then passes, each by severity). Each group header (`.group__head`): category name in small caps, a neutral count badge, and an optional description on the right. Each finding is a `FindingCard` (5.8). Only cards the user opened stay open; opening a card with a quote also highlights it in the viewer. The clicked or stepped-to card gets an "active" brown outline.

**Muted section** (`.muted-group`, collapsible `<details>`): summary "<n> check(s) muted by your team's feedback" with a graduation-cap icon; inside, the muted findings as cards (dimmed, grey left bar).

#### 3.6.9 AI tab and AI banner

- On first opening a review whose AI status is "pending", the page automatically POSTs `/api/reviews/<id>/ai` once (it runs synchronously, up to about a minute), then refreshes.
- **Busy banner** (dashed box, spinning refresh icon): "<name> is reading the contract for a summary and any risks the rules missed. This can take a minute." (`<name>` from the review's stored model, as for "Written by" in 3.6.3). Shown on Overview and AI tabs.
- **Failed banner**: sparkles icon, "AI review did not complete: <error>" and a secondary small button **Try again** that re-POSTs. A failed call also raises an error toast with the error (or "AI review failed").
- AI tab content: if AI is not configured and there are no AI findings, caption "Set GEMINI_API_KEY on the server to add an AI review." When AI is done: caption "Risks <name> found that the rule checks did not cover. Each one quotes the contract; points whose quote could not be found in the contract are left out."; when `result.ai.discarded` is above zero, a second caption "<n> AI point was left out because the quoted wording is not in the contract." ("<n> AI points were left out ..." for more than one); then grouped findings or "No additional risks found.", then the muted section.
- Re-running the checks keeps a completed AI result.

#### 3.6.10 Ask tab

See `AskPanel` in 5.11. Citations in answers highlight passages in the viewer.

#### 3.6.11 Panel footer (`.side__foot`)

Left to right; under 520 px panel width the text labels hide and only icons remain:
- **Export report** (primary small link-button, file-down icon) → opens `/review/<id>/report` in a new tab. Tooltip "Open a printable report".
- **Word with comments** (secondary small link-button, file-text icon) → downloads `/api/reviews/<id>/word`: the contract as a Word file with one margin comment per open point under the signed-in person's name. Tooltip "Download the contract as a Word file with the review as margin comments under your name, to edit before sending it on".
- **Flag a miss** (secondary, flag icon). Tooltip "Flag something the checks missed. Select a passage in the contract first to quote it". Opens the flag modal (below), taking any text currently selected on the page (whitespace collapsed, first 2,000 characters) as the quote.
- **Add to repository** (secondary, folder-plus icon). Tooltip "File this contract in the repository". POST `/api/reviews/<id>/to-repository` `{}`. Success toast "Added to the repository. Open" ("Open" links to the new repository contract). Error toast with the server message. It can be clicked again and will file another copy.
- Spacer.
- **Re-run** (ghost icon button, refresh icon; aria-label "Re-run the checks", tooltip "Re-run the checks with the latest repository, rules and learning"). POST rerun with no body; while running the icon is replaced by the small loader; toast "Checks re-run with the latest repository and rules"; page refreshes.
- **Delete** (ghost icon button, clay bin). Confirm "Delete this review and the uploaded file? This cannot be undone." then DELETE `/api/reviews/<id>` and go to `/`.
- All three action buttons (add, re-run, delete) are disabled while any of them is running. Failures show "Something went wrong" (or the server message) as an error toast.

#### 3.6.12 Flag a miss modal

Backdrop (`.modal-back`, dark brown at 45 %, fades in). Clicking the backdrop or the X closes it. There is no Escape handler.
- Head: "Flag something the checks missed" and an X button (aria-label "Close").
- Caption: "The tool learns from this: recurring misses show up on the Learning page as suggested business rules."
- **What's the problem?** text input, autofocus, placeholder "e.g. Funder can use our beneficiary data for its own marketing".
- **Passage from the contract** textarea, prefilled with the selection, placeholder "Select text in the contract before clicking Flag a miss, or paste it here".
- **How serious?** select (max 220 px): Critical, Important (default), Drafting, Confirm (`PICKABLE_SEVERITIES`).
- Foot: **Cancel** (ghost) and **Save** (primary, disabled until the problem text is not blank).
- Save POSTs `/api/reviews/<id>/missed` `{quote, note, severity}`. Success: the miss appears at once in "Flagged by your team" on Overview, the modal closes, toast "Thanks. It's on the Learning page, ready to become a rule." ("Learning page" is a link). Error toast with the server message (for example "Describe what was missed.").

### 3.7 Printable report (`/review/[id]/report`)

Source: `src/app/review/[id]/report/page.tsx`, `src/components/review/PrintButton.tsx`.

A white, single-column page (`.report`, max 860 px), with the normal nav on screen (hidden in print).
- Top right (screen only, `.no-print`): **Print or save as PDF** button (printer icon) → `window.print()`.
- Wordmark image (18 px), kicker "Contract review report", contract title, muted line "<contract type> · <n> pages · reviewed <date>".
- Risk box: score "/100", band badge, counts "<n> issues", "<n> to check", "<n> passed".
- "Summary" heading and the summary paragraph.
- When the deal has escalation points: a boxed block (`.escalate`) with the kicker "Escalate before signing" and the reasons as a list.
- When there are open points: "Start here" heading and a numbered list of `topPoints(result.findings)`: title, severity badge, "p.<n>". (Unlike the Overview, this list does not leave out muted findings.)
- When the result has a deal: a terms grid of Our role (the role label, or "Not clear: confirm"), Whose paper ("Not one of our templates", or the template's title when based on our template) and Source of funds (each fund's label up to its colon, joined by "; ", or "Not stated").
- Key terms grid (label and value, no click).
- One section per check that has open findings, titled "Boilerplate", "Legal", "Business rules", "Additional risks (AI)" with "(<n>)". Each finding: status icon, title, severity badge, "p.<n>"; detail; the quote in curly quotes with a gold left rule (Georgia); "**Recommendation:** …"; the legal reference in small caps. Findings never split across printed pages.
- Disclaimer: "Generated by The/Nudge contract review tool. Automated checks flag points to confirm and are not legal advice. Passed checks are omitted from this report."
- Print styles: nav and button hidden, white background, no padding, 18 mm page margins.

### 3.8 Repository (`/repository`)

Source: `src/app/repository/page.tsx`, `src/components/repository/RepositoryBrowser.tsx`, `src/app/api/repository/*`.

On load the server also detects and saves an entity for older contracts that have none.

**Header row**: kicker "Repository", title "Contract repository", lead "The knowledge base behind every review. New contracts are compared with the clauses stored here, and approved templates count the most." Right: primary button **Add contracts** (upload icon) that opens a multi-file picker (`.pdf,.docx,.txt,.zip,.xlsx,.csv`), and secondary **Add a folder** (`FolderButton`, folder picker). Under the lead, a caption: "Add a folder and the tool sorts it: contracts to the repository, clause lists to the clause library. From Google Drive, right-click the folder, choose Download, and drop the .zip here, or pick the folder in Drive for desktop." While uploads run it shows the small loader and "Adding contracts…" (`aria-busy`). The input is reset after each pick so the same file can be chosen again.

**Stats strip** (`.repo-stats`, three columns with a strong top rule): "Contracts stored", "Approved templates", "Clauses indexed for comparison" (Indian number grouping).

**Two-column body** (`.repo`, 250 px sidebar + content; stacks under 1100 px):

- **Folder sidebar** (`.folders`, sticky under the nav, at most the window's height and scrolling on its own, so a long list scrolls without moving the main column; below 1100px wide it becomes a wrapping row with no scroll of its own): "All contracts" (folder-open icon), "Approved templates" (badge-check icon), a rule, small caps "By type", then one folder per contract type (folder icon). Each shows its count on the right; the selected folder has a taupe fill. Selecting a folder filters the list and also decides where new uploads go (see below).
- **Entity chips** (`.entity-filter`, toggle chips with `aria-pressed`): "All entities", "The/Nudge", "AIC delta", "the*spark", and "Not set" only if some contract has no entity. Each shows its count. Single selection.
- **Toolbar**: search box (search icon, placeholder "Search titles, parties and contract text"; matches every word typed against title, counterparty, tags, file name and the first 12,000 characters of the text, case-insensitive); sort select "Recently added" (default) or "Title A to Z"; view toggle (segmented, grid icon and list icon; default grid).
- **Content**:
  - Empty repository: a full-width dashed drop zone button "Start your repository", hint "Drop signed contracts, approved templates or whole folders anywhere on this page, or choose files.", meta "Folders and .zip files too · PDF, Word or text · up to 25 MB each · scanned PDFs are read automatically". Clicking opens the picker.
  - No matches: empty state "No matches" / "Try another search or folder."
  - **Grid view** (`.doc-grid`, cards at least 230 px): each card links to `/repository/<id>`. A thumbnail with a stylised white sheet of grey lines, a dark badge with the file extension (PDF, DOCX, TXT) bottom-left, and a brown "Template" badge with a star top-right for templates. Body: small caps contract type, plus the entity after a hairline divider; the title (two lines max); counterparty (if any); meta "<n> pp · <n> clauses · <date>" plus "· Scanned" (tooltip "Text recognised from a scanned copy"). Cards lift 2 px with a shadow on hover.
  - **List view** (table): Title (link, plus "Template" badge), Type, Entity, Counterparty, Status, Expires, Clauses, Size (KB or MB), Added. Status is a badge (`StatusBadge` in `src/components/ContractStatus.tsx`): Draft neutral, Under review gold, Signing gold, Signed & approved moss, "–" when not given. Expires (`ExpiryDate`) shows the date ("31 Mar 2026") with a clay "Expired" badge once it has passed or a gold "Ends in <n> days" / "Ends today" badge within 60 days, "–" when not known; its tooltip says where the date came from ("End date stated in the contract", "Worked out from the start date and the term in the contract", "Set by the team"). Opening the page first reads the expiry of up to 40 stored contracts that have none yet (`fillMissingExpiry`).

**Drag and drop**: dragging files anywhere over the window shows a full-screen dark overlay (`.drop-overlay`, pointer events off) with an upload icon, "Drop to add to the repository" and a caption naming the destination: the selected folder ("approved templates" or the type name) and entity, joined by " · ", or "Contract types and entities are detected automatically" when "All" is selected. A drag counter avoids flicker when moving over child elements. Dropping loose contracts starts the upload queue below; a folder, a `.zip` or a spreadsheet goes to the folder intake (5.15), whatever folder is selected.

**Folder-aware upload**: files are sent one at a time, in order. Each upload sends the selected type folder as `contractType` (an explicit choice the classifier learns from), `isTemplate=true` when "Approved templates" is selected, and the selected entity (unless "All" or "Not set"). Scanned PDFs are OCR'd in the browser first (section 6). Unsupported files are listed straight away as errors and skipped. A file that is plainly another paper (a receipt, a utilisation certificate, an invoice) is held back with a gold alert, the reason and an **Add anyway** button; the header then reads "<n> added, <n> left out".

**Upload tray** (`.uploads`, fixed bottom right, 380 px, brown header): header "Adding <n> file(s)…" while active, otherwise "<n> added", with an X that clears the tray (disabled while active). One row per file, newest batch on top:
- Icon: small loader (fixed on the reading icon during OCR, cycling while queued or uploading), moss check when done, clay alert on error.
- Name (links to the new contract when done).
- Status line: "Waiting"; during OCR the OCR progress text (default "Checking for scanned pages"); "Reading and indexing clauses…" while uploading, "Trying again…" during an automatic retry; the error in clay ("Only PDF, Word or text files", or a plain-words message from `submitContract`, see architecture "Upload client").
- When done, inline correction controls: contract type select, entity select ("Entity not set" plus entities) and a "Template" checkbox. Each change PATCHes `/api/repository/<id>` and refreshes the list (no toast, no error handling).
- After the whole batch the page data refreshes.

### 3.9 Repository contract (`/repository/[id]`)

Source: `src/app/repository/[id]/page.tsx`, `src/components/repository/RepositoryDocument.tsx`, `src/app/api/clauses/[id]/route.ts`.

Same split layout as the review (`.docdetail`, shared storage key `contract-review.split`): viewer on the left, a white side panel on the right (no header or footer bars; everything scrolls in the body).

- Back link "← Repository" (small caps) to `/repository`.
- Title; meta "<n> pages · <size> · Added <date>"; gold "Scanned · text by OCR" badge with the same tooltip as the review page.
- **Details** block (`.sechead` "Details", two-column form grid, one column under 720 px):
  - Title (full width), Contract type select, Entity select ("Not set" plus entities), Counterparty (placeholder "e.g. Horizon Foundation"), Status select ("Not given" plus the four statuses), Expires date input (full width) with help text: "The end date stated in the contract.", "Worked out from the start date and the term in the contract.", "Set by the team.", or "The contract does not state an end date. Add one if you know it."; after an edit, "Set by the team once you save.". When the date came from the contract a **Show where** link scrolls the viewer to the sentence and highlights it. Saving an invalid date toasts the server's error. Tags (full width, placeholder "e.g. livelihoods, 2025, signed", help "Separate with commas."), Notes textarea (full width, placeholder "Context for colleagues, e.g. negotiated positions"), checkbox "Approved template: preferred as the standard when comparing and suggesting wording".
  - **Save changes** (primary small, save icon): disabled until something changed or while saving ("Saving…"). PATCH `/api/repository/<id>`; toast "Changes saved" or error "Could not save changes".
  - **Remove** (danger small button, right-aligned): confirm `Remove "<title>" from the repository? Future reviews will no longer compare against it.`; DELETE; toast "Removed from the repository" and go to `/repository`; error toast "Could not remove this contract".
- **Indexed clauses** block (`.sechead` "Indexed clauses" with the count): caption "These are what new contracts are compared against. Click one to see it in the document; fix a wrong type with its picker, and the tool learns from it." A list where each row has a button (index, heading, "p.<n>") that highlights the first 200 characters of the clause in the viewer and marks the row with a taupe background, and a compact clause type select. Changing the type PATCHes `/api/clauses/<id>` `{clauseType}` optimistically; toast "Clause type corrected. The tool learns from this for future contracts."; on failure the old type is restored and error toast "Could not save the clause type".
- Unknown id: default 404.

### 3.10 Clause library (`/library`)

Source: `src/app/library/page.tsx`, `src/components/library/ClauseLibrary.tsx`, `src/components/library/CustomClauses.tsx`, `src/app/api/library/*`, `src/app/api/custom-clauses/*`.

The page shows three kinds of clause: **library wording** imported from clause library PDFs (each topic has a standard version and alternatives) or proposed by a legal reviewer, each with its review status, **clauses from our contracts** (repository clauses, templates first, excluding preambles, signature blocks and "other"), and **your clauses** (custom clauses the team defines). For some clause types it also shows **starter wording**.

**Header row** (`.pagehead-row`): kicker "Clause library", title "Standard wording, by clause". Right: **Add a clause** (primary, plus icon; only admins and legal reviewers), **Import clauses or a review** (secondary, upload icon; everyone), **Add a folder** (secondary; as on the repository, with the same caption under the lead) and **Download CSV** (secondary link, download icon; everyone; tooltip "Every clause with its full wording, where it applies, its exceptions, status and legal review, as a spreadsheet. A reviewer can add a view and comments and import it back."; `GET /api/library/export`, the whole library regardless of the selected type or search). During import the secondary button shows the small loader and "Importing <i> of <n>…" and is disabled. Lead: "The standard wording for every clause, grouped into operational, financial, legal and compliance clauses: library versions with their approval status and the kinds of contract each is meant for, how we have drafted them in past contracts (personal and bank details masked), and clauses you add yourselves. Reviews check every contract against them. A spreadsheet in the format of the download adds any clause that is not here yet, and a reviewer's view and comments on it teach reviews what to look for."

**Import**: through the picker (`.pdf`, `.xlsx`, `.csv`, `.zip`, multiple) or by dropping files anywhere on the page (dark overlay "Drop clause files or a whole folder"). A folder, a `.zip` or a contract (`.docx`, `.txt`) goes to the folder intake (5.15). Other files are ignored; if none is left, error toast "Clause libraries are imported from PDF files, and clause lists from a spreadsheet (.xlsx or .csv) in the format of the download". Files are sent one at a time to `/api/library` (no OCR). An `.xlsx` or `.csv` is a clause list or legal review (api.md 4.6): for each one read, a toast "Legal review read: <reviewed> wordings, <approved> library versions approved, <reference> to change, <not_for_use> not for our use[; <n> clauses added, <n> reworded, <n> new drafts to approve, <n> corrections learned]. The review lens holds <n> points", or without views "Clause list read: …" / "Every clause in this file is already in the library", at once, and it is not counted in the added and updated totals. At the end: toast "<n> clause(s) added, <m> updated. Reviews use them from now on" when any PDF changed anything, and an error toast "Could not import <file name>: <reason>" (several joined by "; ") for any that failed, with the server's or upload client's reason. Then the page refreshes.

**Two-column body** (`.library`, 260 px sidebar; stacks under 1100 px):

- **Sidebar** (`.folders`, sticky and scrolling on its own like the repository's; the search box stays pinned at its top):
  - Search box "Search all clauses" at the top. Typing searches all three kinds across every type; the results title becomes `Results for "<query>"`.
  - Four groups with small caps labels: **Operational** (Scope & deliverables, Term & duration, Reporting & monitoring, Audit & records, Branding & publicity, Notices, Insurance, Assignment & subcontracting), **Financial** (Payment & disbursement, Use of funds, Unspent funds & refund, Taxes), **Legal & boilerplate** (Parties & recitals, Definitions, Confidentiality, Intellectual property, Indemnity, Limitation of liability, Remedies & equitable relief, Representations & warranties, Termination, Survival, Force majeure, Dispute resolution, Governing law & jurisdiction, Amendment, Entire agreement, Severability, Waiver, Relationship of parties, Non-solicitation & non-compete, Execution & signatures), **Compliance** (Compliance with laws, Anti-bribery & ethics, Data protection, Safeguarding, Conflict of interest). Each entry shows a count (approved + contract clauses of that type).
  - Custom clauses appear under their group with the count text "yours" in italic, tooltip "A clause your team added"; switched-off ones are faded.
  - An "Other" group appears only when some approved clause has type "other".
  - The selected entry is filled taupe (not highlighted while searching or editing). Selecting an entry clears the search and closes any editor.
  - Initial selection: Termination if any clause of that type exists, otherwise the first contract clause's type, otherwise Termination.
- **Content** for a selected clause type:
  - Section head with the type name and "<n> standard · <m> from contracts".
  - Empty library prompt (when no library versions exist at all, and not searching or on a custom clause): dashed drop zone button with a scales icon, "Import your clause library", "Drop clause library PDFs anywhere on this page, or choose files", meta "PDF exports with a standard clause and alternatives per topic · several files at once".
  - **Library wording** (kicker; "Approved clauses" before the legal review) grouped by topic; each topic heading shows "<n> version(s)". Each version is a `StandardCard`:
    - Header: label; a status badge first: "Approved" (moss), "Draft: to approve" (gold), "Reference: not approved" (outline), "Not for our use" (clay), tooltip the status meaning (`LIBRARY_STATUS_MEANING`, e.g. "Approved by the legal reviewer. Offered first as suggested wording."); then "Standard" (brown) or "Alternative" (outline); "US law" (clay, tooltip "Written for US law. Adapt it before using it in an Indian contract; reviews flag it if it appears in one.") when relevant; italic "For <contract types>" or "For any contract", followed by " · approved by <name>[ on <YYYY-MM-DD>]" when approved and `approvedBy` is set.
    - **Approve** (ghost small, check icon, tooltip "Approve this wording: reviews then offer it as standard wording"): only for admins and legal reviewers (`canEdit`), and only on `draft` and `reference` versions. PATCHes `/api/library/<id>` `{status: "approved"}`; toast "Approved. Reviews offer this wording from now on"; error toast the server's message or "Could not change the status"; then the page refreshes.
    - Pencil icon button (tooltip "Correct its clause type or where it applies") toggles an inline editor; **Copy** button copies the text (toast "Clause copied to clipboard").
    - Inline editor (`.std-edit`): Clause type select; "Use in" chips ("Any contract" plus each contract type except Other; multi-select, "Any contract" clears the others); for admins and legal reviewers a **Status** select (Approved, Draft: to approve, Reference: not approved, Not for our use) that PATCHes `{status}` as soon as it changes (not on Save), toast "Approved. Reviews offer this wording from now on" or "Status changed"; **Save** ("Saving…"), **Cancel**, and on the right a clay **Remove** (bin). Caption "Corrections train the clause classifier and are kept if the file is imported again. Source: <source>". Save PATCHes `/api/library/<id>` `{clauseType, validFor}`, toast "Saved. Reviews use the corrected reading from now on". Remove asks `Remove "<topic>: <label>" from the clause library?`, DELETEs, toast "Removed from the clause library". Errors: "Could not save the change", "Could not remove the clause".
    - Text in Georgia, clamped to about five lines with a fade; if longer than 360 characters a ghost button "Show full clause" / "Show less".
    - Review note (`.review-note`, under the text, taupe background, italic small text) when the version has a `reviewNote`: a bold small-caps lead "Legal review: <status label lower-cased>" (just "Legal review" for a draft), then the note.
  - **From our contracts** (kicker): one card per repository clause. Header: the contract title (link), underneath "<heading> · <contract type> · p.<n>" (plus the clause type when searching); brown "Template" badge for templates; **Copy**. Clamped text as above, with e-mail addresses, phone and account numbers, IFSC, PAN, GSTIN and amounts shown as `[●]` (the copy button copies the masked text). Under it, the review note when the legal review has a view or note on that wording: "Legal review: <view label lower-cased, e.g. use with changes>" then the note.
  - **Starter wording** card (taupe background) when the type has model wording and nothing is being searched: title "Starter wording", subtitle "Starter clause library (review with legal before use)", **Copy**, full text, and the review note as above when the legal review covered that wording.
  - Empty state when nothing at all is shown: book icon, "Nothing here yet", "Clauses appear once clause library PDFs are imported, or contracts containing them are added to the repository." (link).
- **Content for a selected custom clause**: section head with its name and "your clause", then its `CustomClauseCard`.
- **Search results**: "Your clauses" (kicker) with matching custom clauses, then library versions and contract clauses that match.

**Custom clause card** (`CustomClauseCard`, faded when switched off):
- Header: name; badges "Your clause" (brown), "Required · <severity> if missing" (clay) or "Optional" (outline), "Switched off" (neutral) when off; italic "<group> · <contract types or "Every contract type"> · <entities>".
- Admin and legal only: icon buttons Edit (pencil), Switch on/off (power; tooltip "Switch off" / "Switch on"), Remove (clay bin). Toggle PATCHes `{enabled}`, toasts "Switched off: reviews no longer check for it" or "Switched on". Remove asks `Remove "<name>" from the clause library?`, toast "Removed from the clause library". Errors "Could not change the clause", "Could not remove the clause".
- **Copy** when it has standard wording.
- Body: the description; caption `Recognised by "<phrase>", "<phrase>", or a heading named "<name>", or wording close to the standard below. Added by <name>.` (parts appear only when relevant); the standard wording in Georgia.

**Custom clause editor** (`CustomClauseEditor`, replaces the content area; heading "Add a clause to the library" or "Edit <name>"; caption "Define a clause your contracts should contain, such as an operational term. Every review of a matching contract checks for it, flags it when it is missing and offers your standard wording."). A card form, two-column grid:
- Clause name (required, autofocus, placeholder "e.g. Utilisation certificate").
- Group select (Operational, Financial, Legal & boilerplate, Compliance; default Operational).
- What it must cover (textarea, help "Shown to reviewers when the clause is missing.").
- How to recognise it (textarea, one phrase per line; help "Words or phrases that only appear when the clause is there, one per line. A heading with the clause name also counts.").
- Standard wording (textarea, five rows).
- Check it in: chips "Every contract type" plus each type except Other (multi-select).
- For: chips "Every entity" plus each entity.
- Checkbox "Required: flag contracts that leave it out" (default on). When on, "When missing" severity select (Critical, Important default, Drafting, Confirm).
- Buttons: primary "Add to the clause library" or "Save changes" ("Saving…"), ghost "Cancel".
- Save POSTs `/api/custom-clauses` or PATCHes `/api/custom-clauses/<id>`; toast "Clause added. Reviews of matching contracts now check for it" or "Clause updated. Reviews use it from now on"; the sidebar then selects the saved clause. Errors appear as error toasts, for example "Only admins and legal reviewers can change the clause library." or "Give the clause a name."

### 3.11 Rules (`/rules`)

Source: `src/app/rules/page.tsx`, `src/components/rules/RulesManager.tsx`, `src/app/api/rules/*`.

Narrow page (`.page--narrow`, max 1120 px). Kicker "Rules", title "What every review checks", lead "Legal checks are built in and cover the main laws for Indian non-profits. Business rules are yours to define, so the tool checks what your team usually checks by hand."

The server creates three starter business rules the first time the page loads if none exist.

**Tabs**: "Legal <enabled count>" and "Business <enabled count>". Opens on Business when the URL has `?tab=business` or `?fromMissed=…`, otherwise Legal.

**Tab counts**: Legal counts enabled general legal rules (not entity rules); Business counts enabled business rules plus enabled entity constitution rules.

**Legal tab**: caption "Switch off a check if it does not apply to your work, or edit it to change its severity or add exceptions. Changes apply to new reviews and re-runs. Checks from each entity's own MoA and AoA are under Business." ("Business" is an underlined text button, `.link-button`, that switches tab.) Then one section per law (`.law-head`: law name and its description; see 13.6), without the Entity constitution law, whose rules are on the Business tab. Each rule row (`BuiltinRow`, `.rule-row`): title with the effective severity badge and, when the team changed it, an outline badge "changed from <built-in severity>"; the plain-words "what it checks" text (`.rule-row__checks`) when the rule has one; reference line; italic "Applies to: <when>"; italic "Except when <conditions>" when the team set exceptions; on the right an edit (pencil) button and a toggle switch. Toggling updates immediately (optimistic) and PATCHes `/api/rules/legal/<id>` `{enabled}`; failure shows "Could not update the rule" but does not revert the switch. Switched-off rows are dimmed.

**Built-in rule editor** (pencil on a legal or entity rule; same modal style): title = the rule's title; caption "What the rule looks for is built in. You can change how serious a failure is, and when the rule should not apply."; **Severity when it fails** select (Critical, Important, Drafting, Confirm; the rule's own marked "(built in)"); the exceptions editor (`ExceptionsEditor`, shared with the business rule editor, below); server error inline; Cancel and "Save rule" ("Saving…"). Saving PATCHes `{severity, exceptions}`, updates the row and toasts "Rule updated. It applies to the next review, or re-run an existing one."

**Business tab**:
- Toolbar: caption "The three starter rules are examples. Edit them to match your policies, or delete them." and **New rule** (primary small, plus icon) which opens the editor empty.
- Empty state: "No business rules yet" / "Add rules for payment terms, approval limits, required wording or anything else you check by hand."
- Rule rows: name, severity badge, outline badge with the kind label; a plain-English description (for example `Must mention: "a" or "b"`, `Must not mention: …`, `Must include a <clause type> clause`, `No more than <n> days where the sentence mentions …`, `Flag amounts above ₹<n>`); the description if any; "Applies to: <types or "all contract types"> · for <entities>"; "Except when <condition>, or when <condition>". Right side: Edit (pencil), Delete (bin; confirm `Delete the rule "<name>"?`, toast "Rule deleted", silent on failure) and an on/off switch (PATCH `{enabled}` then refresh; error toast "Could not update the rule").

- After the business rules, one section per entity with constitution rules (AIC delta, then The/Nudge): `.law-head.law-head--stacked` with "<entity label>: rules from its constitution" and "Built in from the MoA and AoA of <legal name>[ (formerly <former names>)]. They run on every <label> contract, so reviews look at it through the limits of its own constitution. Edit one to change its severity or add exceptions."; its rules as `BuiltinRow` (see Legal tab), then a caption "Source: <profile sources>." These rules come from code: they can be switched off and edited, not deleted.

**Rule editor modal** (same modal style as 3.6.12; backdrop click or X closes, no Escape):
- Title "New business rule" or "Edit rule".
- Name (autofocus, placeholder "e.g. Indemnity must be mutual").
- Two-column row: **Check** select (Must mention, Must not mention, Must include clause, Maximum days, Amount above) and **Severity when it fails** (Critical, Important, Drafting, Confirm; new rules default to Important). Under it, the kind's help text (see 13.7). Changing the kind resets the pattern (to Termination for "Must include clause", blank for "Amount above" or when leaving "Must include clause").
- Pattern field, depending on kind: "Clause type" select (all clause types except Other); "Phrases" input (placeholder "mutually indemnify; each party shall indemnify"); for Maximum days, "Only count sentences that mention" (placeholder "payment; invoice; disburse"); none for Amount above.
- For Maximum days and Amount above: number input "Maximum days" or "Amount limit (₹)", with the formatted amount shown as help for amounts.
- **Applies to** chips: "All types" plus every contract type.
- **For** chips: "Every entity" plus every entity.
- **Exceptions: the rule does not apply when**: rows of [fact select] [comparison] [value] [unit] [X]. Facts: Contract value, Duration, Counterparty employees, Counterparty, Contract wording. Numeric facts get "is below" / "is above"; Counterparty shows the fixed text "name includes"; Contract wording shows "includes". Placeholders: "200000", "6", "10", "e.g. Government of", "e.g. as per the funder's standard terms". The unit or formatted rupee amount appears after a valid number. Changing the fact resets the comparison and value. Ghost "Add an exception" adds a row (Contract value, is below). Help: "Value, duration and counterparty are read from each contract. Counterparty employees is entered by a reviewer; until then the rule still runs and says what to confirm."
- **Why it matters** (placeholder "Shown with the finding") and **What to do when it fails** (placeholder "e.g. Ask the funder to make the indemnity mutual").
- Validation error from the server shown inline in a clay row, for example "Add at least one phrase.", "Pick a clause type.", "Set a limit.", or the first schema error.
- Foot: Cancel and primary "Add rule" / "Save rule" ("Saving…").
- Success toast "Rule updated" or "Rule added. It applies to the next review, or re-run an existing one."

**Create a rule from a flagged miss** (`/rules?tab=business&fromMissed=<id>`): the editor opens pre-filled: name = the miss note (first 120 characters), description `From a miss flagged in "<review title>".`, kind "Must not mention", pattern = a phrase suggested from the quote, severity and contract type from the miss. Saving a new rule also marks that miss as "rule created" so it leaves the Learning page.

### 3.12 Learning (`/learning`)

Source: `src/app/learning/page.tsx`, `src/components/learning/LearningDashboard.tsx`, `src/app/api/learning/*`.

Kicker "Learning", title "What the tool has learned", lead "Every review teaches it something. Votes on findings tune which checks matter for each kind of contract, corrections train type and clause detection, and flagged misses become new rules. Every change is listed here and can be undone."

1. **Stats strip** (four tiles intended; see 14): "Votes on findings · <n>% useful"; "Checks adjusted · <n> muted, <n> lowered, <n> raised"; "Corrections learned · <n> contract type(s), <n> clause(s)"; "Flagged misses waiting".
2. Caption (when there are recent reviews): "Contract type was detected correctly in <kept> of the last <n> reviews · learning from <n> grant agreements, …".
3. **How accurate it is** (`.sechead`, right "measured on your team's own labels"): three cards (`.acc-card`): "Contract type" (percentage; detail "Right on <n> of <n> contracts people confirmed, each tested against all the others. Rules alone: <n>%." or "Measured once people have confirmed the type of at least two contracts."), "Clause type" (similar, "Keyword rules alone"), "Findings marked useful" (overall percentage; detail per check "Legal 80% of 10 · …" or "Measured from the useful and not relevant votes on findings."). "–" when not measurable. Caption about the separate offline evaluation (npm run eval).
   **What the legal reviewer asks for** (right "<n> points"): the review lens, one `<details>` per clause type (`.lens`) listing each point with its view and ", said <n> times". Empty: how to start one, with a link to the clause library.
4. **Suggested rules from flagged misses** (count on the right). Empty: "Nothing waiting. When a reviewer uses "Flag a miss" on a review, it appears here as a possible new business rule." Each open miss is a card: lightbulb icon; the note; a line "<severity> · <contract type> · <review title link> · <date>" plus bold "· seen in <n> flagged contracts" when the suggested phrase recurs; buttons **Create rule** (primary small, link to `/rules?tab=business&fromMissed=<id>`) and **Dismiss** (ghost; PATCH `{status: "dismissed"}`, toast "Dismissed", silent on failure); the quote in Georgia; caption `Suggested rule: flag <type>s that mention "<phrase>".`
5. **Check track record** (right "By contract type"). Empty state: graduation-cap icon, "No feedback yet", "Open a review, expand a finding and choose Useful or Not relevant. After a few votes, checks start adjusting to your team." Table columns: Check (title, check name in small caps underneath), Contract type ("All types" for `*`), Useful, Not relevant, Usefulness (percentage with a bar, "—" with no votes), Now (badge Muted neutral / Lowered gold / Raised clay, or faint "Normal"), Control (select: "Learn from feedback", "Always keep on", "Switch off"; disabled while saving that row). Changing the control PATCHes `/api/learning/rules` `{ruleKey, contractType, mode, title}`; toasts "Back to learning from feedback", "Kept on, whatever the feedback", "Switched off for this contract type"; error "Could not update the check". Rows are sorted by total votes. Caption explaining thresholds: lowered after 2 not-relevant votes, muted after 3, raised after 3 useful, falls back to all types when a type has few votes, muted checks still appear collapsed at the bottom of each review.
6. **Recent learning**: timeline (`.timeline`, 110 px date column) of the latest 40 events, each "<date>  <summary> · <user name>". Empty: "Changes in behaviour will be listed here as the team uses the tool."

### 3.12a Contract register (`/register`)

Source: `src/app/register/page.tsx`, `src/components/register/RegisterManager.tsx`, `src/app/api/register/*`.

Kicker "Register", title "Contract register", lead "The team's record of each programme's contracts: who they are with, what for, which entity signs and who funds them. Reviews recognise these counterparties and check the contract against this record." Admins and legal reviewers see **Add a contract** (ghost) and **Import a register** (primary).

1. **Stats strip** (`.repo-stats`): "Contracts in the register"; "Signed & approved · <n> not signed yet" (not signed yet = draft, under review or signing); "Signed with no signed copy on record" (rows not on file and not still being signed); "Stored in the repository".
2. Empty: "No register yet" with how to export a CSV from Excel or Google Sheets.
3. **Entity chips** (All, each entity, Not set, with counts), **search** (counterparty, aliases, programme, purpose, donor, file, remarks), **programme** select, **show** select (Every contract, No signed copy on record, Not in the repository, Not signed yet, Expired or ending within 60 days (<n>)).
4. **Table** (`.register-table`): Counterparty (aliases underneath as "Also …"), Programme (purpose underneath when different), Nature, Entity, Donor, Status badge (as on the Repository list), Expires (the row's own date, else the linked repository contract's with "From the contract" underneath; same Expired / Ends in <n> days badges and tooltips), Contract: "In the repository" link to the stored contract, else "On record, not stored here" (file name as tooltip), "Not signed yet" (draft, under review or signing), or a clay "No signed copy" badge; a "Reviewed" link when a review document matches; remarks other than `*` and `missing`. Edit (pencil) and remove (bin, confirm "Remove <name> (<entity>) from the register?") for admins and legal.
5. Caption "From <source, as of>; …".

Rows are linked to documents on the server with `documentMatches` (review-engine.md 14.4), only where the entities agree or one is empty.

**Import dialog**: choose a `.csv` file (others: toast "Choose a CSV file. …"); register name (defaults to the file name) and as-of; a live preview from the same parser ("<n> contracts found", counterparties and entity split, columns read, columns not used, and "This replaces the rows imported earlier as …" when the name is already used). **Import** posts `{csv, source, asOf}`; toast "Imported <n> contracts[, replacing <n>]".

**Edit dialog** (`.form-grid`): Counterparty, Other names (semicolons), Programme, Purpose, Nature, Status (Not given plus the four statuses), Expires (date input), Entity, Donor, Signed contract, Remarks, Register, As of. Save disabled without a counterparty; toasts "Saved" / "Added to the register".

### 3.12b Slack reviewer (in Slack, not a page)

`/review-contract` opens a modal "Review a contract": Contract (file input, hint "PDF, Word (.docx) or text. Up to 3 files."), Contract type and Our signing entity (optional selects, placeholder "Detect it", hint "Leave empty to detect it from the contract."), and the note "Checked from a legal and business lens. The review is also saved in the contract review tool, with a link to the full report." Buttons Review and Cancel. Submitting replaces it with "Reviewing …, I will send you a direct message …". The result arrives as a direct message from the app (its Messages tab is read-only); content and wording in api.md 4.10. People without an account see "No account" instead of the form.

### 3.13 Pages that do not exist

There is no custom 404 page, no error boundary page and no loading page. Unknown reviews and repository contracts use the framework default 404. Page loads are server-rendered with no skeletons; client navigation shows nothing until the next page is ready.

---

## 4. Document viewers and quote highlighting

Source: `src/components/viewer/DocumentViewer.tsx`, `PdfViewer.tsx`, `HtmlViewer.tsx`, `match.ts`.

### 4.1 Viewer frame (`DocumentViewer`)

Taupe background (`.viewer`). A 48 px white toolbar (`.viewer__bar`): the file name (ellipsis, tooltip shows it in full), then tools on the right:

- **Pager (PDF only, once the page count is known)** (`.pager`): previous page (chevron left, disabled on page 1), a small numeric input showing the current page, "of <n>", next page (disabled on the last page), divider.
  - The input shows the current page while scrolling. Focus selects its content. Typing accepts digits only (max four). Enter jumps to that page (clamped to 1 to n) with a smooth scroll. Escape or leaving the field discards what was typed. Aria-label "Page <current> of <n>. Type a page number and press Enter".
- **Zoom (PDF only)**: zoom out (minus), percentage label, zoom in (plus), "Fit to width" (scan icon) which resets to 100 %, divider. Zoom range 60 % to 200 % in steps of 15 %.
- **Download original** (download icon, all formats) → `/api/files/<id>?download=1` (attachment).

The scroll area (`.viewer__scroll`) scrolls smoothly and has thin taupe scrollbars.

### 4.2 PDF (`PdfViewer`, react-pdf / pdf.js, loaded only in the browser)

- While loading: "Loading document…". If the file cannot be shown: "This PDF could not be displayed. Use download to open it."
- Every page is rendered in a vertical column with a gap, each a white sheet with a shadow and its page number in small faint digits to the right of the sheet. Pages that have not painted yet reserve an A4-ratio height. The text layer is on (selectable text) and the annotation layer is off.
- Page width fits the scroll area: `min(area width − 96, 900) × zoom`, never below 320 px. It re-fits 120 ms after the panel stops resizing (so dragging the split stays smooth).
- **Current page** for the pager is the last page whose top has passed the upper third of the scroll area.
- Pages are fetched inline from `/api/files/<id>` (streamed, never a public URL).

### 4.3 Word and text (`HtmlViewer`)

- Word (.docx): the HTML is fetched from `/api/files/<id>/html` and shown as a single white page (`.viewer__html`, max 820 px, 56 × 64 px padding, Georgia 15 px, dark brown ink, simple table borders). If the conversion fails: "Could not display this document."
- Plain text: split into paragraphs on blank lines and shown the same way, preserving line breaks (`.viewer__text`).
- No pager or zoom for these formats.

### 4.4 Highlighting a quote (`match.ts`)

Whenever something calls "locate" (a finding header when opening, a finding's quote button, a key term, a clause map row, a flagged miss, an Ask citation, a repository clause row), the viewer receives `{quote, page, nonce}`; the nonce makes repeated clicks on the same item work.

Matching (`matchItems`):
1. Every rendered text piece (PDF text item or HTML text node) and the quote are reduced to lower-case letters and digits only, so spacing, hyphenation, line breaks and punctuation do not matter.
2. The pieces are joined. The tool looks for the whole quote; if not found, the first 160, 90, 50 and 28 characters (when the quote is longer than those); then a 40-character slice from the middle (quotes over 60 characters). The first probe that matches wins.
3. Every piece overlapping the matched span (extended to the full quote length) is highlighted. Quotes under 6 characters never match.

PDF behaviour: the page named by the finding is searched first, then every other page whose text has loaded. Matching items are wrapped in `<mark>` (gold wash at 38 %, transparent text so the PDF canvas shows through, a one-off pulse animation from a stronger gold). The viewer then polls every 80 ms for up to about a second; once the mark is in the DOM it scrolls it to the centre; if no mark appears it scrolls to the top of the named page instead.

Word and text behaviour: previous marks are removed, matching text nodes are wrapped in `<mark class="hl">` (gold wash, text stays visible) and the first one is scrolled to the centre. If nothing matches, nothing happens (there are no pages to fall back to).

**Scanned documents**: the PDF has no text layer, so a quote can never match on the page. The viewer falls back to scrolling to the finding's page. This is why the "Scanned · OCR" badge tooltip says clicking a finding opens its page rather than highlighting the words.

---

## 5. Shared components

### 5.1 Toasts (`src/components/Toast.tsx`)

`useToast()(message, tone)` where tone is `"ok"` (default) or `"error"`. Toasts stack in the bottom-right corner (24 px from the edges, `role="status"`, `aria-live="polite"`), each a dark brown box (max 420 px) with light text, a check-circle icon (ok) or alert-circle icon (error), sliding up as it appears. Each disappears after 4.5 seconds; there is no close button. Messages may contain links (white). Both tones share the same colours; only the icon differs.

### 5.2 Badges, status and risk helpers (`src/components/ui.tsx`)

- `SeverityBadge`: uppercase wide-tracked badge. Critical = solid clay, Important = clay tint, Drafting = outline, Confirm = gold tint, Note (info) = neutral.
- `StatusIcon`: issue = alert circle (clay), warning ("Check") = alert triangle (dark gold), pass ("Passed") = check circle (moss). Labels: Issue, Check, Passed.
- `RiskPill` (home table): a 48 px bar filled to the score in the band colour, the number, and the band badge.
- Formatters: dates as "3 Dec 2026" (en-GB); sizes as "<n> KB" (minimum 1) or "<n.n> MB"; file extension in capitals.

### 5.3 SplitPane (`src/components/SplitPane.tsx`)

Three-column grid: left pane at `--split` (default 56 %), a 10 px handle, right pane at least 360 px. The handle shows a small double-line grip that lengthens and turns brown on hover or focus.
- Drag with the primary mouse button or touch (pointer events). While dragging, the body gets `is-resizing` (column-resize cursor, no text selection, pointer events off on the viewer so the PDF does not swallow the drag).
- Keyboard (handle is focusable, `role="separator"`, aria values 30 to 75): Left arrow −2 %, Right arrow +2 %, Home resets to the default.
- Double-click resets to the default.
- Range clamped to 30 % to 75 %. Saved to localStorage (see section 8) and restored on load. Tooltip "Drag to resize · double-click to reset".
- Under 1100 px the split is replaced by a stacked layout (section 10).

### 5.4 ContractLoader (`src/components/ContractLoader.tsx`)

A themed loading indicator standing for the four review stages: magnifier (Reading), pen (Clauses), scales (Legal), rupee sign (Business).
- Large size: a 64 px taupe tile showing one icon at a time (cross-fade and slight rise), a soft light sweep passing across it, and below it a strip of the four icons with labels; the current one is brown and bold, earlier ones moss when a fixed stage is given.
- Small size: a 20 px transparent tile with just the icon, no sweep or strip; used inside buttons (inherits the button's text colour) and in the upload tray.
- With a `stage` prop it shows that stage; without it, it cycles (every 1.1 s large, 0.8 s small).
- `role="status"`, aria-label "<label>: <stage>". With reduced motion the animations are off.

### 5.5 PrintButton

"Print or save as PDF" with a printer icon; calls `window.print()`.

### 5.6 NavLinks

See 1.2.

### 5.7 ReviewUpload, ReviewProgress

See 3.4 and 3.5.

### 5.8 FindingCard (`src/components/review/FindingCard.tsx`)

A card with a 3 px coloured left bar by status (clay issue, gold check, moss pass, grey when muted) and a hover border. `id="finding-<id>"` for scrolling. Muted cards are at 72 % opacity.

**Header button** (`aria-expanded`): status icon; title; a row of: severity badge (or "Passed" moss badge for passes); the check name as an outline badge (only in "Start here"); a learned badge with a graduation cap "Muted by feedback" / "Lowered by feedback" / "Raised by feedback" (tooltip: the reason); "Marked useful" / "Marked not relevant" in small caps once voted; "p.<n>". A chevron rotates when open. Clicking toggles; opening a card that has a quote also locates it.

**Body** (when open):
- Learned note (dashed box, graduation cap): "Muted for this kind of contract." or "Lowered from <severity>." / "Raised from <severity>." then the reason and a link "Change on the Learning page".
- Detail paragraph.
- Quote button (gold left rule, Georgia 13 px, in curly quotes) with "Show in contract · page <n>" underneath; locates the passage.
- Recommendation box (lightbulb icon in moss).
- Suggested wording box: "Standard wording from <source>" (a link to the repository contract when it came from one; a draft library version's source ends ", draft to approve") and a ghost **Copy** button that copies the text, shows "Copied" for 1.5 s and toasts "Clause copied to clipboard"; the wording in Georgia, scrolls inside after 220 px. Wording from a past contract arrives with personal and bank details masked as `[●]`. When the suggestion has a `note` (the legal reviewer's note on that wording, e.g. "Legal review (use with changes): …" or "Draft: to approve: …"), it is shown under the wording (`.suggest__note`: a hairline above, italic, extra-small, brown 700).
- Reference line (small caps, faint).
- **Feedback** (non-pass findings only): "Was this useful?" then two pill toggles **Useful** (thumbs up) and **Not relevant** (thumbs down); the chosen one is filled brown (`aria-pressed`). Clicking the chosen one again clears the vote. When "Not relevant" is chosen, a small select appears: "Why? (optional)", "Doesn't apply to this kind of contract", "Already handled elsewhere", "The check misread the contract", "Too minor to matter", "Another reason". Changing it re-sends the vote with that reason.

Voting updates the UI first, then POSTs `/api/reviews/<id>/feedback` `{findingId, verdict | null, reason}`. Toasts:
- If the vote changes how the check behaves for this contract type: `Learned: "<title>" will be muted in future <type> reviews.` / `… will be lower priority …` / `… will be higher priority …` / `"<title>" is back to normal for <type>s.`
- Otherwise, for a new vote without a reason: "Thanks. This feedback trains future reviews."
- On failure: "Could not save your feedback" (the optimistic state is not reverted).

### 5.9 EntityProfileCard (`src/components/review/EntityProfileCard.tsx`)

Kicker "Signing entity", caption "From its constitution (MoA and AoA)". A terms grid: Registered name (followed by a caption "(formerly <names>)" when the profile has former names), Legal form, CIN (only when the profile has one), Registered office. A purpose paragraph. A collapsible "What its MoA and AoA allow and forbid" (chevron rotates when open) listing "Objects" and "Limits" (bold title, text, source in caption) and "Read from: <sources>." If any legal findings are in the "Entity constitution" group, a ghost button "<n> checks against its constitution · <n> to fix, <n> to check" opens the Legal tab with the "All" filter.

### 5.10 ContractFacts (`src/components/review/ContractFacts.tsx`)

Kicker "Contract facts" and a ghost **Edit** button (pencil; tooltip "Correct a fact or add one the contract does not state").
- Read mode: terms grid of Contract value (formatted as ₹, lakh or crore), Duration ("<n> months"), Counterparty employees ("<n> people"), Counterparty; "Not known" in faint text when missing; " · set by a reviewer" in italic when a reviewer set it, " · from the contract register" when the register supplied it. Programme and Donor follow when the register supplied them (read-only; changed on the Register page).
- Edit mode (two columns, one when the panel is under 520 px): an input per fact labelled with its unit ("Contract value (₹)", "Duration (months)", "Counterparty employees (people)", "Counterparty"); numeric keyboards for numbers; the box holds only reviewer values; placeholder "From the contract: <value>" or "Not known". Caption "Leave a box empty to use what the contract says. Business rules with exceptions use these facts." Buttons **Save and re-run** ("Re-running the checks…") and **Cancel** (both disabled while saving).
- Save POSTs `/api/reviews/<id>/facts` with each fact or null (empty box), which re-runs the checks; toast "Facts saved and the checks run again" then refresh; error toast with the server message (for example "Duration must be a number.") or "Could not save the facts".

### 5.12 RegisterCard (`src/components/review/RegisterCard.tsx`)

Kicker "Contract register" with the source and date in italic on the right. Caption "The contract names <name>, who is in the register." (or "The counterparty, <name>, is in the register."), the name a button that highlights it in the viewer. Rows (`.register-card__row`, label left, value right): Counterparty, Programme ("programme · purpose"), Nature, Entity, Donor, Status, Expires (the row's own date, when it has one), Signed copy (file name, or "None on record"). Then "The register also has this contract with them:" listing the counterparty's other rows ("AIC delta, sub-grant, Incubator: signed & approved, no signed copy on record"), "Stored in the repository:" with links, and "<n> contracts in <programme>" linking to `/register`.

### 5.15 Folder intake panel (`src/components/intake/`)

The upload tray (`.uploads`) for whole folders, bottom right on every page. Header: "Opening the folder…", "Sorting files: <done> of <n> done", then "<n> files sorted", with an X (disabled while working). Summary row (`.uploads__sum`): "<n> to the repository · <n> to the clause library · <n> already there · <n> left out · <n> failed" (zero parts hidden, except the first), with **Stop** while files wait (what is waiting is dropped; toast says to add the folder again to carry on) or, at the end, **Copy what was left out** (path and reason per line). Rows, at most 150 drawn, in the order working, failed, placed, left out, already there, waiting; the tooltip is the full path. A placed or known contract links to its page; a clause list links to the library. A failed file has "Try again"; a file not taken for a contract has "Add anyway". While working, leaving the site asks for confirmation. When a sign-in has ended, the rest of the queue is marked as not sent. The page behind refreshes every ten placed files and at the end.

### 5.13 DealCard (`src/components/review/DealCard.tsx`)

Step 1 of the review approach, shown on the Overview before key terms and any clause. Built from `result.deal` (review-engine.md 17.6).
- **Escalate before signing** (only when `deal.escalate` has entries; `.block.escalate`, a clay left rule): kicker in clay with a warning triangle icon, caption "To the CS, senior management or external counsel", then a list (`.escalate__list`) of the reasons. A reason with a quote is an underlined button that highlights the passage (tooltip shows the quote).
- **The deal**: kicker "The deal", caption "Read before the clauses", and label/value rows in the register card style:
  - Signing entity: the entity's label, or "Not set".
  - Our role: the role label (a button locating the quote when there is one), then ` as "<defined name>"` in a caption when the defined name is known and "(read by AI)" when the AI review supplied it; otherwise "Not clear from the wording: confirm whose side we are on".
  - Whose paper: `deal.paper.label` (for example `Our template "<title>" (<n>% similar). Review for consistency and gaps.` or "Not one of our templates: likely the counterparty's draft. Review for risk and push back.").
  - Source of funds: each kind of funds on its own line (`.deal-funds`), each locating its quote; or "Not stated".

### 5.11 AskPanel (`src/components/review/AskPanel.tsx`)

A chat about the contract under review.
- **Intro** (no conversation yet): sparkles tile; text "Ask anything about this contract: whether a clause is there, what a flag means, whether it meets your business rules and required clauses. Answers cite the clause or finding they come from."; when AI is off, caption "AI answers are off until an admin adds a Gemini API key. Questions still show the most relevant clauses and findings."; suggestion chips that ask immediately: "Summarise this contract", "Summarise the flags and what to do about them", "Is there a termination clause? What does it say?", "Does this contract meet our business rules and required clauses?", "Explain the most serious flag", "What are the payment terms?". For AIC NCore contracts an extra first chip: "Does this fit AIC's objects and the limits in its MoA and AoA?"
- **Thread**: the user's questions as brown right-aligned bubbles; answers left-aligned. While waiting: italic "Reading the contract…". Answers stream in as they are written. Errors appear in a clay row under the answer.
- **Answer formatting**: paragraphs, bullet lists (lines starting "-", "*", "•", "1." or "1)"), **bold**, leading "#" removed. Citations like `[C3]`, `[F2]`, `[R1]` or `[C1, F2]` become small taupe chips: clause (C) and finding (F) chips locate the passage (tooltip "<title> · p.<n>. Show in contract"); rule (R) chips link to `/rules?tab=business`; unknown ids are shown faded and inert. When an answer cites an id that is not in the material, the server appends a note: "(Check: [<id>] does not match anything in this contract's material, so do not rely on that reference.)" (plural wording for several).
- After each answer, "Most related clauses" with chips "<id> <title> · p.<n>" that locate the clause (tooltip shows the excerpt).
- **Input** (sticky at the bottom of the panel): two-row textarea, placeholder "Ask about this contract, e.g. Is there a refund clause?". Enter sends, Shift+Enter adds a new line. Disabled while an answer streams. Buttons: **Start a new conversation** (ghost, rotate icon; only when there is a conversation) clears the thread; **Ask** (primary icon button, up arrow; disabled when empty or busy).
- Request: POST `/api/reviews/<id>/ask` `{question, history}` where history is every earlier successful turn (the server uses the last eight). The response is newline-delimited JSON events: `refs` (citation targets and related clause ids), `text` (chunks), `error`, `done`. Without an API key the server returns a fallback answer listing the most related clauses and findings.
- The conversation is kept in sessionStorage (section 8).
- The auto-scroll keeps the latest message in view.

---

## 6. Upload pipeline and OCR of scanned PDFs

Source: `src/lib/ocr-client.ts`, `src/lib/upload-client.ts`, `src/app/api/upload/route.ts`, `src/lib/api.ts`.

### 6.1 OCR before upload (review, repository and folder uploads)

1. Only for files ending `.pdf`. Progress "Checking for scanned pages": pdf.js is loaded on demand and every page's text layer is read. A page with fewer than 30 non-space characters counts as scanned.
2. If no page is scanned, OCR stops (nothing is sent).
3. Otherwise "Scanned pages found: getting text recognition ready" while tesseract.js (English) loads on demand.
4. For each scanned page: "Recognising text on scanned page <i> of <n>" with a progress bar. The page is rendered to a canvas 1,700 px wide using pdf.js print intent (so it keeps going in a background tab), recognised, and the canvas freed.
5. "Recognised text on <n> scanned page(s)".
6. The result is a per-page array (text for scanned pages, null elsewhere) sent with the upload as `ocrPages`. If OCR throws, the error is logged and the upload continues without it.

The clause library import does not run OCR.

### 6.2 Sending the file

- **Direct upload** (when the server has Vercel Blob configured): the browser asks `/api/upload` for a short-lived token, uploads the file straight to private Blob storage under `uploads/<safe name>` (only .pdf, .docx, .txt, .xlsx, .csv, max 25 MB, random suffix added), then POSTs JSON `{blobPathname, fileName, …fields, ocrPages}` to the ingest route. This avoids the 4.5 MB request limit.
- **Form upload** (local): multipart form with `file`, the fields, and `ocrPages` as JSON.
- Ingest routes: `/api/reviews` (returns `{id}` at once; checks run afterwards), `/api/repository` (returns `{id, title, contractType, entity, pageCount}`), `/api/intake` (one file of a folder, with its `path`; api.md), `/api/library` (returns `{added, updated}` for a PDF, or `{kind: "review", reviewed, approved, reference, not_for_use, added, …}` for a legal review).
- The rebuild must keep the browser → storage → pathname path for large files.

---

## 7. Keyboard shortcuts

| Where | Key | Effect |
|---|---|---|
| Review workspace, check tabs (Boilerplate, Legal, Business, AI) | `j` | Next finding in the current filtered list: opens it alone, highlights it in the contract, scrolls its card into view. From no selection it goes to the first. Stops at the last. |
| same | `k` | Previous finding (stops at the first). |
| | | Ignored on Overview and Ask, and while focus is in an input, textarea or select. |
| Split handle (focused) | Left / Right arrow | Move the divider 2 % |
| same | Home | Reset the divider to the default |
| PDF page box | Enter | Jump to the typed page |
| same | Escape | Discard the typed page |
| Ask input | Enter | Send |
| same | Shift + Enter | New line |
| Home drop zone (focused) | Enter or Space | Open the file picker |
| Modals | none | Escape does not close the flag or rule modals |

---

## 8. Browser storage

| Storage | Key | Holds | Written by | Lifetime |
|---|---|---|---|---|
| localStorage | `contract-review.split` | The split position as a percentage, one decimal (30 to 75). Shared by the review workspace and repository contract pages. Invalid or missing values fall back to 56. | `SplitPane` | Until cleared; per browser |
| sessionStorage | `ask:<reviewId>` | JSON array of Ask turns: `{role: "user" or "assistant", content, refs?, sources?, error?}` (in-flight turns excluded). Restored when the Ask tab mounts. "Start a new conversation" stores an empty array. | `AskPanel` | Per browser tab; survives reload and switching tabs |

Both reads and writes are wrapped so a blocked storage (private window) just falls back to defaults. Nothing else is stored in the browser apart from the HTTP-only session cookie `cr_session`.

---

## 9. Confirmations and toasts catalogue

### 9.1 Confirm dialogs (native `window.confirm`)

| Where | Text |
|---|---|
| Review footer delete | Delete this review and the uploaded file? This cannot be undone. |
| Review in progress delete | Delete the review of "<title>"? |
| Repository contract remove | Remove "<title>" from the repository? Future reviews will no longer compare against it. |
| Library version remove | Remove "<topic>: <label>" from the clause library? |
| Custom clause remove | Remove "<name>" from the clause library? |
| Business rule delete | Delete the rule "<name>"? |

### 9.2 Success toasts

Link copied · <name> added · Your account is ready. Add the rest of the team below · Role updated · New setup link made · <name> can no longer sign in · <name> can sign in again · Re-checked as <type> · Re-checked as <entity> / no entity · Checks re-run with the latest repository and rules · Added to the repository. Open · Thanks. It's on the Learning page, ready to become a rule. · Thanks. This feedback trains future reviews. · Learned: "<title>" will be muted / lower priority / higher priority in future <type> reviews. · "<title>" is back to normal for <type>s. · Clause copied to clipboard · Facts saved and the checks run again · Changes saved · Removed from the repository · Clause type corrected. The tool learns from this for future contracts. · Saved. Reviews use the corrected reading from now on · Removed from the clause library · <n> clauses added, <m> updated. Reviews use them from now on · Legal review read: <n> wordings, <a> library versions approved, <r> to change, <x> not for our use[, <d> new drafts to approve] · Approved. Reviews offer this wording from now on · Status changed · Clause added. Reviews of matching contracts now check for it · Clause updated. Reviews use it from now on · Switched off: reviews no longer check for it · Switched on · Rule updated · Rule added. It applies to the next review, or re-run an existing one. · Rule deleted · Back to learning from feedback · Kept on, whatever the feedback · Switched off for this contract type · Dismissed

### 9.3 Error toasts

Server message or "Something went wrong" (review actions) · AI review failed / <AI error> · The checks could not finish · Could not save your feedback · Could not save the facts · Could not save changes · Could not remove this contract · Could not save the clause type · Could not save the change · Could not remove the clause · Could not change the clause · Clause libraries are imported from PDF files, and legal reviews from the reviewed download (.xlsx) · Could not change the status · Could not import <file>: <reason> · Could not update the rule · Could not update the check · team and clause messages from the server.

---

## 10. Responsive behaviour and print

Source: media queries at the end of `src/app/globals.css`, plus container queries on `.side`.

| Width | Changes |
|---|---|
| ≤ 1200 px | The product name "Contract review" next to the wordmark is hidden. |
| ≤ 1100 px | The nav AI badge is hidden. The review and repository contract pages stop being a split: the viewer sits on top at 62 % of the viewport height with a bottom rule, and the side panel follows below at full viewport height (minus the nav); the drag handle is hidden. Home, repository and library grids become one column. Folder sidebars stop being sticky and turn into a wrapping row of folder chips; the sidebar rule and "By type" label are hidden; the library search box takes the full width. |
| ≤ 900 px | Home setup steps stack into one column with rules between. |
| ≤ 720 px | Nav padding and gaps shrink; nav links show icons only and move to the right. Page padding shrinks. Overview check tiles, repository stats and form grids become one column (stats get top rules instead of side rules). Key-term grids become one column. Learning accuracy cards become one column. |
| Side panel ≤ 520 px (container query) | Footer buttons show icons only. Contract facts form becomes one column. |
| Any | Tables sit in a horizontally scrolling wrapper with a 560 px minimum width. Modals are at most 640 px wide and scroll inside when taller than the viewport. The upload tray is fixed at 380 px. |
| Reduced motion | The loader's cross-fade and sweep are switched off. (Other animations, such as the spinning markers and highlight pulse, are not.) |
| Print | Nav and anything `.no-print` hidden; white background; report has no padding; 18 mm page margins; report findings never split across pages. |

There are no explicit touch gestures beyond pointer-event dragging of the split handle (which has `touch-action: none`).

---

## 11. Design system

Source: `CLAUDE.md` ("Design"), `src/styles/*.css` (tokens copied from The/Nudge design system), `src/app/globals.css` (app styles), `public/fonts`, `public/brand`.

### 11.1 Brand rules ("Proof System")

- Brown text `#693d30` on warm paper `#f6f2ec`. The logo brown is the darkest text colour used on light surfaces; hierarchy comes from weight and lighter steps, never near-black ink.
- Montserrat Light (300) is the default for body and headings; Lato Light Italic for captions, footnotes and help text. Montserrat has no true italic: `em` and `i` render upright in medium weight instead of a fake slant.
- Hairline rules (brown at 20 % opacity) as a designed feature; section heads use a stronger 1.5 px brown top rule.
- Small radii (2 to 6 px); corners gently rounded, never pill-soft (see 14 for the exceptions in the code).
- Wide-tracked uppercase kickers and micro labels; `/01`-style index markers for numbered steps; tabular numerals for numbers.
- Status colours are the brand accents only, used at badge or marker scale: **clay for issues, gold for checks, moss for passes**.
- Restrained motion (120 to 320 ms, standard easing, no bounce); flat, warm-tinted shadows used sparingly.
- Use the existing classes (`btn`, `badge`, `card`, `field`, `tabs`, `finding`, …) rather than one-off styles.

### 11.2 Colour tokens (`src/styles/colors.css`)

Brand primaries:

| Token | Value | Use |
|---|---|---|
| `--tn-brown` | `#693d30` | primary brand brown |
| `--tn-taupe` | `#ddd0cc` | secondary brand taupe |
| `--tn-white` | `#ffffff` | white |

Brown scale:

| Token | Value |
|---|---|
| `--brown-900` | `#36201a` (near-black brown; toasts, overlays) |
| `--brown-800` | `#4d2c23` (hover on brown; quote text) |
| `--brown-700` | `#693d30` (brand brown) |
| `--brown-600` | `#7d4c3d` |
| `--brown-500` | `#9a6655` (muted text) |
| `--brown-400` | `#b88e7f` (faint text) |
| `--brown-300` | `#cda99c` |

Paper and taupe scale:

| Token | Value |
|---|---|
| `--paper` | `#f6f2ec` (page ground) |
| `--taupe-50` | `#faf7f4` |
| `--taupe-100` | `#f4efe9` |
| `--taupe-200` | `#ece3dc` |
| `--taupe-300` | `#ddd0cc` (brand taupe) |
| `--taupe-400` | `#c9b8b1` (hairline borders, dashed boxes) |
| `--taupe-500` | `#b3a099` |

Functional accents:

| Token | Value | Meaning |
|---|---|---|
| `--moss` | `#6b7257` | pass, positive, done |
| `--clay` | `#b4623f` | issue, attention, destructive |
| `--gold` | `#c79a4e` | check, highlight |

Semantic aliases:

| Token | Resolves to |
|---|---|
| `--surface`, `--surface-paper` | `--paper` |
| `--surface-card` | white |
| `--surface-sunken` | `--taupe-200` |
| `--surface-taupe` | `--taupe-300` |
| `--surface-dark` | `--brown-700` |
| `--surface-hot`, `--surface-darkest` | `--brown-900` |
| `--ink`, `--text` | `--brown-700` |
| `--text-muted` | `--brown-500` |
| `--text-faint` | `--brown-400` |
| `--text-on-dark` | `--taupe-200` |
| `--text-on-dark-muted` | `--brown-300` |
| `--text-inverse` | white |
| `--rule`, `--border` | brown-700 at 20 % (color-mix) |
| `--rule-strong`, `--border-strong` | `--brown-700` |
| `--rule-on-dark`, `--border-on-dark` | taupe-200 at 22 % |
| `--action` | `--brown-700` |
| `--action-hover` | `--brown-800` |
| `--action-active` | `--brown-900` |
| `--action-text` | white |
| `--focus-ring` | brown-500 at 55 % |
| `--chart-1` … `--chart-6` | brown-700, brown-600, brown-500, brown-400, taupe-300, taupe-200 |

App-level tokens added in `globals.css`:

| Token | Value |
|---|---|
| `--nav-h` | `60px` |
| `--foot-h` | `40px` |
| `--tone-issue` | `--clay` |
| `--tone-warning` | `#87651f` (gold darkened so text is legible on paper, 4.8:1) |
| `--tone-pass` | `--moss` |
| `--hl` | gold at 38 % (quote highlight) |
| `--hl-strong` | gold at 60 % (highlight pulse start) |

**Readability overrides** (`:root` in `globals.css`, after the token files, so they win). The design system's muted (`--brown-500`, 4.3:1 on paper) and faint (`--brown-400`, 2.6:1) steps were too light to read comfortably. The app makes them slightly darker, still lighter than the main text. Status words get darker text versions; the accent colours themselves (dots, bars, badge tints) are unchanged.

| Token | App value | Contrast on paper |
|---|---|---|
| `--text-muted` | `#865646` | 5.5:1 |
| `--text-faint` | `#8f6152` | 4.7:1 |
| `--text-issue` | `#9c5233` (darker clay, for clay words: clay badges, error lines, the "High risk" label, the tab count when there are issues) | 5.1:1 |
| `--text-pass` | `#5a6047` (darker moss, for moss words: moss badges, the "Low risk" label) | 5.9:1 |
| `--rule`, `--border` | brown-700 at 26 % (from 20 %), so hairlines read on paper | n/a |

Other raw colours in `globals.css`: gold badge text `#7a5c1d`; contract text in the Word viewer `#2b1b16`, table borders `#ccc`; white for sheets and inverse text.

### 11.3 Typography tokens (`src/styles/typography.css`)

Families: `--font-sans` "Montserrat", "Helvetica Neue", Arial, sans-serif; `--font-serif-alt` and `--font-italic` "Lato", Georgia, serif; `--font-mono` ui-monospace, "SFMono-Regular", Menlo, Consolas, monospace. Roles: `--font-display`, `--font-heading`, `--font-body` = sans; `--font-caption` = italic.

Weights: `--weight-light` 300 (default), `--weight-regular` 400, `--weight-medium` 500, `--weight-semibold` 600, `--weight-bold` 700 (wordmark only).

Scale (1.25 ratio, 16 px root):

| Token | Size |
|---|---|
| `--text-2xs` | 0.694rem (11.1 px) |
| `--text-xs` | 0.8rem (12.8 px) |
| `--text-sm` | 0.9rem (14.4 px) |
| `--text-base` | 1rem (16 px) |
| `--text-md` | 1.25rem (20 px) |
| `--text-lg` | 1.563rem (25 px) |
| `--text-xl` | 1.953rem (31 px) |
| `--text-2xl` | 2.441rem (39 px) |
| `--text-3xl` | 3.052rem (49 px) |
| `--text-4xl` | 3.815rem (61 px) |
| `--text-5xl` | 4.768rem (76 px) |

Line heights: `--leading-tight` 1.1, `--leading-snug` 1.25, `--leading-normal` 1.55, `--leading-relaxed` 1.7. Letter spacing: `--tracking-tight` −0.02em, `--tracking-normal` 0, `--tracking-wide` 0.04em, `--tracking-wider` 0.12em.

Contract text (viewer, quotes, clause cards, suggested wording) uses Georgia, 13 to 15 px, dark brown, to read like a document rather than UI.

### 11.4 Spacing, radius, shadow, layout, motion (`src/styles/spacing.css`)

Spacing (4 px base): `--space-0` 0, `-1` 0.25rem (4), `-2` 0.5rem (8), `-3` 0.75rem (12), `-4` 1rem (16), `-5` 1.5rem (24), `-6` 2rem (32), `-7` 3rem (48), `-8` 4rem (64), `-9` 6rem (96), `-10` 8rem (128).

Radius: `--radius-none` 0, `--radius-xs` 2px, `--radius-sm` 4px (default for buttons, inputs, cards), `--radius-md` 6px (drop zones, modals), `--radius-lg` 10px, `--radius-xl` 16px, `--radius-pill` 999px.

Borders: `--border-width` 1px, `--border-width-strong` 2px.

Shadows (warm brown tint): `--shadow-xs` 0 1px 2px rgba(54,32,26,.06); `--shadow-sm` 0 1px 3px rgba(54,32,26,.08), 0 1px 2px rgba(54,32,26,.06); `--shadow-md` 0 4px 12px rgba(54,32,26,.10); `--shadow-lg` 0 12px 32px rgba(54,32,26,.14); `--shadow-focus` 0 0 0 3px var(--focus-ring).

Layout: `--container-sm` 640px, `--container-md` 880px, `--container-lg` 1120px, `--container-xl` 1320px, `--gutter` = `--space-5`, `--logo-clearspace` 1em.

Motion: `--ease-standard` cubic-bezier(0.4, 0, 0.2, 1), `--ease-out` cubic-bezier(0, 0, 0.2, 1), `--duration-fast` 120ms, `--duration-base` 200ms, `--duration-slow` 320ms.

### 11.5 Fonts and brand assets

Self-hosted woff2 files in `public/fonts`, declared in `src/styles/fonts.css` with `font-display: swap`: Montserrat 300, 400, 500, 600, 700 (normal) and Lato 300, 400 (normal) and 300 italic.

Brand images in `public/brand`: `thenudge-wordmark-brown.png` (nav 20 px, login and setup 20 px, report 18 px), `thenudge-slash-brown.png` (favicon); cream versions of both exist but are unused.

Icons: lucide-react throughout, usually 16 to 18 px with stroke 1.5 to 1.75; inside buttons they are sized to 1.15em.

### 11.6 Base element styles (`src/styles/base.css`)

Border-box everywhere; body Montserrat Light 16 px, line height 1.55, brown on paper, antialiased. Headings light, tight leading, −0.02em tracking, balanced wrapping; h1 to h6 use `--text-3xl` down to `--text-base` (h6 uppercase, wide). Paragraphs max 68ch with pretty wrapping. Links brown with a 1 px underline offset 0.18em, darker on hover. Focus-visible: no outline, a 3 px brown focus ring shadow, 4 px radius. Text selection is brown with white text. `hr` is a hairline. Images are block and max 100 % wide. Utility classes defined there but unused by the app: `.tn-caption`, `.tn-eyebrow`, `.tn-num`, `.tn-micro`, `.tn-rule`, `.tn-rule--strong`, `.tn-source`, `.tn-index`.

### 11.7 Reusable classes in `src/app/globals.css`

**Layout and type**

| Class | Looks like | Used for |
|---|---|---|
| `.page` | centred container, max 1320 px, 48/32/96 px padding | every normal page |
| `.page--narrow` | max 1120 px | Rules |
| `.kicker` | 11 px medium uppercase, 0.2em tracking, muted brown | eyebrow above titles and block heads |
| `.micro` | 11 px medium uppercase, 0.16em tracking, faint | small labels, page numbers, counts |
| `.page-title` | 39 px light, tight tracking | page titles |
| `.lead` | 20 px muted, max 60ch | page intros |
| `.caption` | Lato light italic 14.4 px, faint | hints, explanations |
| `.muted`, `.faint` | muted or faint text colour | secondary table cells, notes |
| `.num` | tabular numerals | every number |
| `.sechead` | 1.5 px strong top rule, title left (25 px), meta right | section headings |
| `.summary` | 14.4 px, line height 1.65, no max width | summaries and paragraphs in panels |
| `.disclaimer` | italic 12.8 px faint | legal disclaimers |
| `.block`, `.block__head` | 32 px bottom margin; kicker left, caption or action right | blocks in the review panel |
| `.pagehead-row` | title left, buttons right, wraps | library header |

**Buttons**

| Class | Looks like | Used for |
|---|---|---|
| `.btn` | solid brown, white 14.4 px medium text, 4 px radius, 1.5 px border, icon gap; darker on hover, presses down 1 px, 45 % opacity when disabled | primary actions |
| `.btn--secondary` | transparent with a 45 % brown border; fills brown on hover | secondary actions (Flag a miss, Import, Try again) |
| `.btn--ghost` | no border or fill; faint brown wash on hover | tertiary and icon actions |
| `.btn--danger` | transparent with clay text and border; fills clay on hover | Remove on the repository contract |
| `.btn--sm` | 12.8 px, tighter padding | dense panels |
| `.btn--icon` | square padding | icon-only buttons (always with aria-label) |
| `.btn__label` | the text inside footer buttons, hidden in narrow panels | review footer |

**Badges and markers**

| Class | Looks like | Used for |
|---|---|---|
| `.badge` | 11.5 px medium, 2 px radius, small padding | all status labels |
| `.badge--label` | uppercase, 0.14em tracking, 10.4 px | severity and pass labels |
| `.badge--brown` | taupe fill, brown text | Template, Standard, Your clause |
| `.badge--neutral` | light taupe fill, hairline border, muted text | counts, Switched off, In progress, Note |
| `.badge--outline` | border only | Drafting severity, Alternative, check name, learned effect |
| `.badge--moss` | moss tint | Active, Passed, AI on, Low risk |
| `.badge--gold` | gold tint, dark gold text | Confirm severity, Invited, Needs attention, Scanned |
| `.badge--clay` | clay tint | Important severity, Failed, High risk, US law, Required |
| `.badge--clay-solid` | solid clay, white | Critical |
| `.badge--dark` | solid brown, white | file extension on repository cards |
| `.dot` | 8 px circle in the current colour | AI badge, risk counts |
| `.tab__count`, `.tab__count--alert` | small taupe count, clay-tinted when issues | tab counts |
| `.risk-pill` | 48 px bar, number and band badge | home table |
| `.riskchip`, `.riskchip--clay/gold/moss` | compact bordered box: big score, coloured uppercase band, 64 px bar | review header |
| `.simbar` | right-aligned percentage over a 92 px bar in mid brown | similarity and usefulness |

**Surfaces and forms**

| Class | Looks like | Used for |
|---|---|---|
| `.card` | white, hairline border, 4 px radius, no padding | form containers, export card |
| `.card--pad`, `.panel-sunken` | padded card; sunken taupe panel | defined, unused |
| `.field`, `.field__label`, `.field__help` | stacked label (12.8 px medium), control, italic help | every form field |
| `.input`, `.select`, `.textarea` | white, hairline border, 4 px radius, light 14.4 px text; darker border on hover; brown border and focus ring on focus. Select has a custom brown chevron. Textarea min 84 px, vertical resize | all inputs |
| `.search` | input with a 16 px icon inside on the left | search boxes and login fields |
| `.check` | inline checkbox with brown accent | Template, Required checkboxes |
| `.switch` | 34 × 20 px track, white knob, brown when on | rule on/off |
| `.form-grid`, `.full` | two-column grid, full-width cells | detail and rule forms |
| `.typepick` | borderless select with dashed underline | type and entity pickers in the review header |
| `.chips`, `.chip` (with `aria-pressed`) | wrapping rounded toggles, brown fill when pressed | multi-select filters and options, Ask suggestions, entity filter |
| `.chipbtn`, `.chipbtn--on` | rounded toggle with icon | Useful / Not relevant |
| `.seg` | joined buttons with hairline dividers, pressed one filled brown | finding filter, grid/list view |
| `.tabs`, `.tab`, `.tab--active` | text tabs with a 2 px brown underline on the active one, horizontal scroll if they overflow | review tabs, rules tabs |
| `.toolbar` | flex row, space between, wraps | filter and search rows |

**Tables, lists and states**

| Class | Looks like | Used for |
|---|---|---|
| `.table`, `.table-wrap`, `.rowlink` | uppercase faint headers on a strong rule, hairline rows, hover wash; wrapper scrolls horizontally | lists of reviews, contracts, people, checks |
| `.empty`, `.empty__icon` | centred icon tile, heading and text | empty states |
| `.dropzone` and modifiers `--active`, `--busy`, parts `__icon`, `__title`, `__hint`, `__meta`, `__error` | large dashed white box; solid brown when dragging; clay error row | upload areas; `__error` is reused for all inline errors |
| `.progress-steps` | vertical step list (two variants, see 14) | upload and review progress |
| `.ocr-bar` | 220 × 4 px progress bar | OCR progress |
| `.cloader` family | see 5.4 | loaders |
| `.toast-wrap`, `.toast` | dark brown notices, bottom right | toasts |
| `.modal-back`, `.modal`, `__head`, `__body`, `__foot` | dark backdrop; white 640 px dialog, 6 px radius, ruled head and taupe foot | flag a miss, rule editor |
| `.drop-overlay`, `__box` | full-screen dark overlay with a dashed box | page-wide drag and drop |
| `.uploads`, `.upload`, `__name`, `__row`, `__err` | fixed tray with brown header | repository upload queue |
| `.notice-bar` | gold-tinted strip | team-password notice |
| `.setup-link`, `__row` | moss-tinted panel with monospace input | setup links |
| `.login`, `__card`, `__logo`, `__title` | full-screen centred card with strong top rule | login and setup |
| `.timeline` | two-column list with hairlines | learning events |

**Review-specific**

| Class | Looks like | Used for |
|---|---|---|
| `.workspace`, `.docdetail` | full height under the nav | split pages |
| `.split`, `.split__handle` | see 5.3 | resizable panes |
| `.viewer`, `__bar`, `__name`, `__tools`, `__scroll`, `__pages`, `__page`, `__pageno`, `__loading`, `__html`, `__text`, `.pager`, `__input` | see section 4 | document viewer |
| `mark` in the PDF text layer, `mark.hl` | gold wash with a pulse | quote highlight |
| `.side`, `__head`, `__titlebar`, `__titles`, `__title`, `__meta`, `__tabs`, `__body`, `__foot`, `__foot-gap` | white panel with fixed head and foot, scrolling body with stable scrollbar gutter | review and repository side panels |
| `.risk`, `__score`, `__meter`, `__marker`, `__counts` | taupe box with big score and gradient meter | overview risk |
| `.terms`, `.term`, `__label`, `__value` (button variant underlined) | two-column label/value grid with hairlines | key terms, facts, entity |
| `.checks`, `.checktile`, `__idx`, `__name`, `__nums` | three bordered tiles | overview checks |
| `.group`, `__head`, `__name`, `__desc` | ruled group heading | finding groups |
| `.finding` and `--open`, `--active`, `--muted`, `data-status`, parts `__head`, `__icon`, `__main`, `__title`, `__sub`, `__chev`, `__body`, `__detail`, `__ref` | card with coloured left bar | findings |
| `.quote`, `__go` | gold left rule, Georgia, gold wash; "Show in contract" small caps | clickable quotes |
| `.reco` | taupe box with moss lightbulb | recommendations |
| `.suggest`, `__head`, `__text` | bordered box with taupe header and Georgia text | suggested wording |
| `.learned` | dashed taupe note | learned effect explanation |
| `.feedback`, `__q`, `__why` | ruled row with toggles and select | votes |
| `.muted-group` | dashed top rule and collapsible summary | muted findings |
| `.missed-item` | brown left rule on taupe | flagged misses |
| `.clausemap`, `--wide`, `.cm-row`, `.cm-idx`, `.cm-name`, `.cm-type`, `.cm-section`, `.cm-lib`, `--off`, `.cm-type-pick` | ruled list of clause rows | clause map, indexed clauses, compact selects |
| `.ai-banner`, `--busy` | dashed taupe box; spinning icon when busy | AI status |
| `.source-tag` | inline icon and text | summary source |
| `.facts-form`, `.fact-source` | two-column form; italic note | contract facts |
| `.entity-purpose`, `.entity-limits` | paragraph and collapsible lists | signing entity |
| `.ask` family (`-intro`, `-suggestions`, `-thread`, `-q`, `-a`, `-answer`, `-typing`, `-sources`, `-source`, `-input`, `-input__actions`), `.cite`, `--missing` | chat layout, brown question bubbles, taupe citation chips, sticky input | Ask tab |

**Other pages**

| Class | Used for |
|---|---|
| `.home-grid`, `.steps`, `.setup-steps`, `__link` | home layout and numbered steps |
| `.repo`, `.folders`, `.folder`, `--active`, `__count`, `.repo-stats`, `.repo-stat`, `__value`, `__label`, `.doc-grid`, `.doc`, `__thumb`, `__sheet`, `__ext`, `__star`, `__body`, `__title`, `__meta`, `.entity-filter`, `.entity-tag` | repository |
| `.library`, `.folder-group`, `__label`, `.folder--custom`, `.folder--off`, `.clause-card`, `__head`, `__title`, `__heading`, `__text`, `__text--clamp`, `.std-group`, `.std-topic`, `__name`, `.std-card__label`, `__meta`, `__for`, `.std-card--off`, `.std-edit`, `__actions`, `.custom-editor`, `.custom-card__body` | clause library and learning suggestion cards |
| `.rule-row`, `--off`, `__title`, `__ref`, `__when`, `.law-head`, `.exception-row`, `__op`, `__unit` | rules |
| `.learn-stats`, `.acc-grid`, `.acc-card`, `__value` | learning |
| `.progress-page`, `.progress-card`, `__title`, `__error`, `__actions` | review in progress |
| `.team-form`, `--row`, `.team-actions`, `.team-row--off`, `.team-roles`, `.export-card`, `.nav__user` | team |
| `.report`, `.r-finding`, `.r-quote`, `.no-print` | printable report |
| `.spinner` | defined, unused |

---

## 12. Copy conventions

- UK spelling (organisation, recognise, licence, utilisation, colour).
- Sentence case for every heading, button and label ("Add to repository", "Clause library"). Uppercase only through CSS for kickers, micro labels and badges.
- Write "The/Nudge" with the slash. Other entities are written "AIC delta" (the*delta, run by AIC NCore) and "the*spark".
- No emoji anywhere.
- Plain, friendly sentences that say what happens next ("It works once and lasts seven days"). Toasts are short and often explain the effect ("Reviews use it from now on").
- Em dashes are avoided in prose; the code uses a colon or full stop instead. Missing values show an en dash "–" (one table uses an em dash, see 14).
- Ellipsis character "…" for in-progress labels ("Saving…", "Adding contracts…").
- Money in rupees with Indian grouping (₹2,00,000), "lakh" and "crore" for large values.
- Dates as "3 Dec 2026".

---

## 13. Reference lists used by the screens

### 13.1 Contract types (`src/lib/contracts/types.ts`)

Grant agreement · CSR agreement · MoU · Partnership / collaboration · Service / vendor agreement · Consultancy agreement · NDA · Employment / fellowship · Donation / gift · Incubation agreement · Lease / licence · Other. (Keys: grant, csr, mou, partnership, service, consultancy, nda, employment, donation, incubation, lease, other.) "Other" is left out of the library "Use in" chips and the custom clause "Check it in" chips.

### 13.2 Entities (`src/lib/contracts/entities.ts`)

The/Nudge (`nudge`), AIC delta (`delta`), the*spark (`spark`), NTPL (`ntpl`, Nudge Technologies), The Nudge Foundation USA (`usa`), in that order in every picker and filter. the*delta is run by AIC NCore Developmental Impact Foundation. AIC delta and The/Nudge (The Nudge Institute, formerly Nudge LifeSkills Foundation) have constitution profiles and rules; the*spark, NTPL and The Nudge Foundation USA have neither and get the general rules only.

### 13.3 Clause types and groups

See the sidebar list in 3.10. "Other" exists as a type but has no group.

### 13.4 Severities

Critical, Important, Drafting, Confirm, Note (`info`), with the meanings in review-engine.md 17.4 (`SEVERITY_MEANING`). Flag-a-miss, custom clauses, business rules and the built-in rule editor offer the first four (`PICKABLE_SEVERITIES`); Note is only for passes and notes. Before December 2026 the scale was Critical, High, Medium, Low, Note; old values are read as Important (High, Medium) and Drafting (Low).

### 13.5 Risk bands

0 to 19 Low risk (moss) · 20 to 49 Needs attention (gold) · 50 to 100 High risk (clay).

### 13.6 Law groups (legal tab and legal finding groups)

FCRA · CSR · Income tax · GST · Data protection · Stamp duty & execution · Property & e-signing · Contract Act · Governing law & disputes · Labour Codes · Intellectual property · Related parties · Foreign-law drafting · Anti-corruption & sanctions · Safeguarding & workplace · Entity constitution · Risk from our side · Not-for-profit lens · Drafting accuracy · Contract type checklist (`LawKey` order; the Rules page's Legal tab shows one section per law in this order, except Entity constitution, and the review's legal findings are grouped by the same labels). Each has a one-line description (`src/lib/checks/legal/rules.ts`, `LAWS`).

### 13.7 Business rule kinds (`src/lib/checks/business-kinds.ts`)

| Label | Help |
|---|---|
| Must mention | Flags the contract if none of these phrases appear. Separate phrases with ; |
| Must not mention | Flags the contract if any of these phrases appear. Separate phrases with ; |
| Must include clause | Flags the contract if it has no clause of this type. |
| Maximum days | Finds "N days" in sentences mentioning these words (separate with ;) and flags any above the limit. |
| Amount above | Flags rupee amounts above the limit, e.g. to route large contracts for sign-off. |

### 13.8 Facts (`src/lib/checks/facts.ts`)

Contract value (₹), Duration (months), Counterparty employees (people), Counterparty, Donor and Programme (from the contract register), Contract wording (exceptions only).

### 13.9 Not-relevant reasons

Doesn't apply to this kind of contract · Already handled elsewhere · The check misread the contract · Too minor to matter · Another reason.

---

## 14. Known inconsistencies and likely bugs

These are behaviours in the current UI code that look unintended. The rebuild should decide whether to reproduce or fix each.

1. **Learning stats render in three columns, not four.** `.learn-stats` (four columns, `globals.css` line 431) is declared before `.repo-stats` (three columns, line 470) with equal specificity, so the later rule wins and the fourth tile wraps onto a second row.
2. **Overview "issues" count is an unstyled button.** `ReviewWorkspace.tsx` uses `className="risk__count"`, which has no CSS, so it renders with the browser's default button border and background next to plain-text siblings. It also always opens the Legal tab, even when the issues are in Boilerplate or Business.
3. **Export card has no padding.** The Team page uses `card export-card`; neither class adds padding, so the content touches the card border.
4. **Report crashes for unfinished reviews.** `/review/[id]/report` does not check status; a processing or failed review has `resultJson = "{}"`, so `result.findings.filter` throws a server error.
5. **Muted findings are counted outside the workspace.** The workspace excludes muted findings from counts and lists, but the home page "Issues" column and the printable report (counts and findings) include them, so numbers disagree between screens.
6. **Two conflicting `.progress-steps` definitions** (lines 212 and 546). The second overrides margin, gap and alignment for the upload drop zone list too; the two variants also use different state conventions (`data-state` with `.ps-mark` versus `is-done` / `is-active` with `.progress-steps__mark`).
7. **Role gating is partial.** In the clause library, members cannot add or edit custom clauses, approve wording or change a version's status, but anyone can import clause PDFs and correct or remove library versions (neither the UI nor the API checks the role). Members see the import button for a legal review too; only the server refuses the `.xlsx`. Rules, learning controls and repository edits are open to every role although the Admin role help says "Manages the team, rules and settings".
8. **Add to repository can create duplicates.** Each click files another copy; there is no "already in the repository" state.
9. **Ask answers are lost when switching tabs mid-answer.** The Ask panel unmounts on tab switch; the in-flight answer keeps streaming into an unmounted component and pending turns are not saved, so the question is kept but its answer disappears.
10. **Home upload cannot retry the same file.** The hidden file input is not reset after a pick, so choosing the same file again after an error does nothing (the repository page does reset it).
11. **No Escape to close modals**, and no focus trap, in the flag-a-miss and rule editor modals.
12. **Silent failures.** Business rule delete, learning "Dismiss", and the inline type/entity/template corrections in the repository upload tray ignore failed requests. Legal rule toggles show an error toast but leave the switch in the new position. Feedback votes are not reverted on failure.
13. **Flagged misses have no page.** The flag modal never sends a page number, so locating a flagged miss's quote relies on text matching alone (and fails on scanned PDFs).
14. **"1 pages" in the report.** The report meta line always says "pages"; the workspace handles the singular.
15. **Pill and circle shapes** (`.chip`, `.chipbtn`, `.switch`, `.dot`, progress markers) use 999 px or 50 % radii, against the brand rule of small 2 to 6 px radii and the token file's "never pill-soft" note.
16. **Raw hex colours outside the token files**: `#87651f` (`--tone-warning`), the readability overrides `#865646`, `#8f6152`, `#9c5233`, `#5a6047` (`--text-muted`, `--text-faint`, `--text-issue`, `--text-pass`), `#7a5c1d` (gold badge text), `#2b1b16` and `#ccc` (Word viewer), and the inline styles of the "not configured" page in `src/middleware.ts`.
17. **Mixed dashes for missing values**: "–" (en dash) in most tables, "—" (em dash) in the Learning usefulness column.
18. **Two different upload progress lists.** The home drop zone shows four cosmetic timed steps; the review page then shows six real stages with different wording.
19. **Unused styles**: `.spinner`, `.card--pad`, `.panel-sunken` and all `.tn-*` utility classes; `.std-card` is used as a class name but has no rule.
20. **Retries can duplicate in rare cases.** The upload client retries once after a time-out or server error. If the first attempt had already saved the document before timing out, the retry adds a second copy, which has to be removed by hand.
21. **Team page in local mode** offers "Create the first admin account" with a password even though sign-in is off, and lists "Switch off" on every row because the local user is never "you".
