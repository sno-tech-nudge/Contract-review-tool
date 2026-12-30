import { CONTRACT_TYPES, CLAUSE_TYPES, CLAUSE_CATEGORIES, BASELINE_EXPECTED } from "../contracts/types";
import { TITLE_PHRASES, GENERIC_CAP, TITLE_WEIGHT } from "../contracts/classify";
import { MIN_UNTITLED } from "../contracts/segment";
import { ENTITIES } from "../contracts/entities";
import { ENTITY_PROFILES } from "../contracts/entity-profiles";
import { LAWS, LEGAL_RULES } from "../checks/legal/rules";
import { BUSINESS_RULE_KINDS } from "../checks/business-kinds";
import { STARTER_RULES } from "../checks/business";
import { FACT_FIELDS } from "../checks/facts";
import { REGISTER_CHECKS } from "../checks/register";
import { NAME_GENERIC_WORDS, NAME_STOP_WORDS, NATURES, STATUSES } from "../register/match";
import { CONTRACT_STATUSES } from "../contracts/status";
import { EXPIRY_SOON_DAYS } from "../contracts/expiry";
import { SLACK_COMMAND, SLACK_FINDINGS_PER_LENS, SLACK_LENSES, SLACK_MAX_FILES } from "../slack/messages";
import { SURE_SCORE } from "../register/type";
import { MODEL_CLAUSES, MODEL_CLAUSE_SOURCE } from "../checks/model-clauses";
import { ALIGNED, DIFFERENT, LIBRARY_MATCH, REUSED } from "../checks/boilerplate";
import { ROLE_NAMES, WE_ARE_PAID, WE_PAY } from "../checks/legal/position";
import { CHECKLISTS } from "../checks/legal/checklists";
import { LENS_HOUSEKEEPING, LENS_LIMITS } from "../library/lens";
import { CONTRACT_SCORE, OTHER_PAPER } from "../intake/recognise";
import { INTAKE_LIMITS, READABLE } from "../intake/unpack";
import { CLAUSE_VIEW_LABEL, LIBRARY_STATUS_LABEL, LIBRARY_STATUS_MEANING, MASK, MASKS } from "../library/review-text";
import { FILL_SLACK, MAX_CELLS, MIN_CHANGED_WORDS, TURNING_WORDS } from "../text/variable";
import { DIFFERENT as CUSTOM_DIFFERENT, PRESENT as CUSTOM_PRESENT, SEVERITIES } from "../library/custom";
import { THRESHOLDS as CALIBRATION } from "../learning/calibration";
import { CONTRACT_MATCH, CLAUSE_MATCH } from "../learning";
import { SAME_MEANING, SAME_CLAUSE } from "../review/semantic";
import { EMBEDDING_MODEL, QUERY_PREFIX } from "../embeddings";
import { REVIEW_STAGES } from "../review/engine";
import { IMPORTANCE_SEVERITY, LEGACY_SEVERITY, PICKABLE_SEVERITIES, RISK_WEIGHT, SEVERITY_LADDER, SEVERITY_LABEL, SEVERITY_MEANING, SEVERITY_ORDER } from "../review/types";
import { ESCALATION_TRIGGERS, PAPER_EDITED, PAPER_OURS } from "../review/deal";
import { DOCUMENT_CHECKS } from "../checks/document";
import { ROLE_LABEL, ROLE_TERMS } from "../contracts/role";
import { FULL_CONTRACT_LIMIT, HOW_REVIEWS_WORK, SOURCES, INSTRUCTIONS as ASK_INSTRUCTIONS } from "../ai/ask";
import { SYSTEM as AI_REVIEW_SYSTEM, TYPE_CHECKLIST } from "../ai/review";
import { ANTHROPIC_DEFAULT_MODEL, GEMINI_DEFAULT_MODEL } from "../ai/provider";
import { MIN_PASSWORD, ROLES, SETUP_DAYS } from "../users";
import { SESSION_MAX_AGE, TEAM_SESSION_MAX_AGE } from "../auth";

// Everything the tool knows that lives in code rather than in the database:
// the lists, rules, thresholds and prompts a rebuild must carry over. Exported
// as JSON in every data export (knowledge.json) and to docs/rebuild/knowledge.json
// by `npm run knowledge`. Rule logic itself (when a rule applies, what wording
// satisfies it) is in the source and described in docs/rebuild/review-engine.md.

export const KNOWLEDGE_VERSION = 1;

export function knowledgeCatalogue() {
  return {
    knowledgeVersion: KNOWLEDGE_VERSION,
    contractTypes: Object.entries(CONTRACT_TYPES).map(([key, t]) => ({
      key,
      label: t.label,
      signals: t.signals,
      titlePhrases: TITLE_PHRASES[key as keyof typeof TITLE_PHRASES] ?? [],
      titleWeight: key === "other" ? 0 : TITLE_WEIGHT(key as Parameters<typeof TITLE_WEIGHT>[0]),
      baselineExpectedClauses: BASELINE_EXPECTED[key as keyof typeof BASELINE_EXPECTED],
    })),
    contractTypeDetection: { genericSignalCap: GENERIC_CAP, minimumScore: 4, csrOverrideMentions: 2, csrOverrideBonus: 35, headCharacters: 6000 },
    clauseTypes: Object.entries(CLAUSE_TYPES).map(([key, t]) => ({ key, ...t })),
    clauseCategories: CLAUSE_CATEGORIES,
    segmentation: { minUntitledClauseCharacters: MIN_UNTITLED },
    entities: Object.entries(ENTITIES).map(([key, e]) => ({ key, label: e.label, signals: e.signals, profile: ENTITY_PROFILES[key as keyof typeof ENTITY_PROFILES] ?? null })),
    laws: Object.entries(LAWS).map(([key, l]) => ({ key, ...l })),
    legalRules: LEGAL_RULES.map((r) => ({
      id: r.id,
      ruleKey: `legal:${r.id}`,
      law: r.law,
      title: r.title,
      reference: r.reference,
      severity: r.severity,
      appliesWhen: r.appliesWhen,
      entity: r.entity ?? null,
      checks: r.checks ?? null,
      recommendation: r.recommendation,
    })),
    contractStatus: {
      statuses: CONTRACT_STATUSES,
      notYetSigned: ["draft", "review", "signing"],
      repositoryDefault: "signed for contracts, none for approved templates (the repository holds signed contracts and templates)",
      parsing: "draft or drafting → draft; yet to / to be signed / not signed / unsigned / signing / signature / pending / awaiting / sent for → signing; review / negotiat / under / in progress / discussion → review; anything else given (active, signed, ended, closed) → signed; blank → not given",
      migrated: "register active and ended → signed (ended rows keep \"Ended\" in their remarks), yet to be signed → signing; existing repository contracts that are not templates → signed",
    },
    expiry: {
      storedAs: "YYYY-MM-DD, a calendar day",
      order: [
        "from <date> to|till|until|up to|through <date>, in a sentence about the agreement's term, the end later than the start → stated",
        "valid until|in force until|until|till|up to|ending on|ends on|expires on|expiry date|end date|terminates on <date>, in a sentence about the agreement's term → stated",
        "a start date (commences / effective / starting / with effect from / w.e.f., else dated / made on / entered into on / executed on / signed on) plus a term (period|term|duration|tenure|validity of N months|years|days) → term",
      ],
      termSentenceWords: "agreement, mou, memorandum, contract, term, tenure, period, duration, valid, validity, in force, in effect, effect from, expire, expiry, commenc (checked in the sentence up to the date, so a report deadline does not count)",
      termArithmetic: "the day before the same date N months later (12 months from 1 April 2025 end on 31 March 2026); N days end on start + N - 1",
      dateFormats: "31st March, 2026; the 1st day of April 2025; March 31, 2026; 31-Mar-26; 31/03/2026 (day first; month first only when the first number cannot be a month); 2026-03-31; years 1990 to 2100",
      sources: { stated: "end date in the contract", term: "worked out from start date and term", person: "set by the team (wins)", none: "the contract gives none" },
      soonDays: EXPIRY_SOON_DAYS,
      register: "a register row's own expiry date wins; otherwise the linked repository contract's",
    },
    contractSpecificData: {
      rule: "Wording is compared without contract-specific data (src/lib/text/variable.ts): dates, amounts, numbers in figures or words, e-mail and web addresses, phone and account numbers, ids mixing letters and digits (PAN, GSTIN, CIN, IFSC, UTR), currency words, and the 'only' after an amount. Template blanks ([...], <<...>>, {{...}}, runs of _ or ., ●) become slots.",
      slotFill: `Clause and template are lined up word by word (longest common subsequence). Between two matched words, the clause's extra words are a filled-in blank when the template has a slot there and at most ${FILL_SLACK} other words; otherwise they are added wording and the template's unmatched words are removed wording.`,
      maxAlignmentCells: MAX_CELLS,
      templateChanges: `When a clause's closest standard wording is an approved template clause, every word counts (stopwords too, numbering and single letters not). A change is reported when at least ${MIN_CHANGED_WORDS} words were added or removed, or any turning word was; runs shorter than that without a turning word are not listed.`,
      turningWords: TURNING_WORDS,
      finding: "bp:wording:<clause type>, warning, severity one step below the clause type's importance, title '<label> changed from the template' when the clause is otherwise similar (>= aligned) or means the same; the change list is added to the 'differs' detail otherwise.",
    },
    slackReviewer: {
      command: SLACK_COMMAND,
      lenses: SLACK_LENSES,
      maxFiles: SLACK_MAX_FILES,
      maxFileBytes: 25 * 1024 * 1024,
      findingsShownPerLens: SLACK_FINDINGS_PER_LENS,
      risk: "riskScore over the legal, business and AI findings, muted ones left out",
      learning: "same inputs as a web review (rules, register, calibration, learned types); the AI review runs too when a key is set, with calibration applied to its points",
      access: "the Slack profile email must match an active User",
      reply: "direct message to the person; the review is saved like a web review",
    },
    entityAbbreviations: { nudge: "NLF (in capitals, as a word; only when no entity signal matched)", ntpl: "NTPL (in capitals, as a word)" },
    entityDetectionOrder: ["delta", "spark", "nudge (with the USA foundation's names removed first)", "NLF", "ntpl", "usa"],
    reviewApproach: {
      order: ["understand the deal", "parties and signing", "the document as a whole", "current law", "risk from our side", "the not-for-profit lens"],
      deal: {
        roles: ROLE_LABEL,
        roleFromDefinedNames: ROLE_TERMS,
        roleHow: "our entity's names (and NLF, and AIC NCore for delta) in the first 9000 characters; the defined name given within 450 characters of a mention decides the role; when our defined name is our own name, the opposite of the other party's role; a mutual NDA is 'mutual'. The AI review may fill the role (with a quote) when the wording does not show it",
        paper: { ours: PAPER_OURS, edited: PAPER_EDITED, how: "similarity of the closest template in the repository: ours at or above 'ours', our template with substantial changes at or above 'edited', otherwise likely the counterparty's draft" },
        funds: ["fcra (foreign contribution)", "csr", "restricted (for grant, csr, donation, partnership, mou)", "donation (domestic, not FCRA or CSR)", "donor (from the contract register)"],
        escalation: ESCALATION_TRIGGERS,
      },
      documentChecks: DOCUMENT_CHECKS,
      topPoints: "up to 6 unmuted critical or important findings, critical first, issues before points to check at the same severity, then in review order; shown first on the review, the report and Slack",
      wordComments: {
        what: "GET /api/reviews/:id/word: the contract as a Word file (the original .docx, or a plain copy of a PDF or text file's text) with the review as margin comments under the signed-in person's name",
        comments: "a summary on the first paragraph (summary, our side, whose paper, escalation, start here); then one comment per finding that is not a pass, not muted and not marked not relevant, by severity; then each flagged miss that is not dismissed",
        commentText: "<Severity>[, to check]: <title>; detail; What to do; Suggested wording (source) and the reviewer's note; Reference; check and category",
        anchoring: "the finding's quote, matched on letters and digits as in the viewer (whole quote, prefixes of 160/90/50/28, a 40-character middle slice); no quote or not found: the first paragraph, saying which wording it was about",
        neverNamed: "other contracts' titles become 'our template' or 'another of our contracts'; wording from a signed contract is left on the review page",
      },
      aiChecklistByType: TYPE_CHECKLIST,
      riskFromOurSide: {
        partyNames: ROLE_NAMES,
        alsoOurs: "our entity's names (NLF for nudge, AIC for delta) and the defined name the contract gives us",
        alsoTheirs: "the other party names defined in the first 9000 characters (not 'Agreement', 'Project', 'Representatives' and the like)",
        weArePaid: WE_ARE_PAID,
        wePay: WE_PAY,
        whoseObligation:
          "a passive 'by the X' inside the matched wording names the party; otherwise the party named last between the start of the sentence (or a ';') and the verb; 'each/either/both/neither party' and 'the parties' mean both; a party name followed by something it owns ('NLF IP', 'the Client's data') does not count",
      },
      checklists: CHECKLISTS.map((l) => ({
        rule: l.id,
        title: l.title,
        appliesWhen: l.appliesWhen,
        items: l.items.map((i) => ({ label: i.label, essential: !!i.core, pattern: i.re?.source, customTest: !!i.covered, onlyWhenRelevant: !!i.when })),
        severity: "important when an essential item is missing, otherwise drafting",
      })),
    },
    clauseLibraryReview: {
      statuses: LIBRARY_STATUS_LABEL,
      statusMeaning: LIBRARY_STATUS_MEANING,
      defaultStatus: "reference: imported clause packs are not approved until a legal reviewer or an admin or legal account approves them",
      reviewerViews: CLAUSE_VIEW_LABEL,
      importFormat:
        "the clause library download (.xlsx or .csv), with or without a view column ('Use as is', 'Use with changes', 'Not for … use', 'Update if reused') and a comments column whose header names the reviewer in brackets; only 'Full text' is required; a sheet with 'Clause' and 'Suggested starter wording' columns adds draft clauses",
      newClauses: "library rows (Kind 'Library: …', or no Kind column) whose wording is not known are added, with the status of the reviewer's view, else of the Status column, else draft; a row naming a version the library has with new wording replaces it and goes back to draft unless it has a view; wording from contracts, starter wording and team clauses is never added; every added clause trains the clause classifier",
      corrections: "a changed Clause type or Applies to on a row with a view or comment is taken as the reviewer's correction, unless someone corrected that clause in the tool",
      reviewLens: {
        source: "the comments of reviewed wording that has a view, grouped by clause type (not 'other'), sentences about keeping the library tidy left out",
        housekeeping: LENS_HOUSEKEEPING.source,
        order: "points on wording to change first, then wording fine as it is, then wording we do not use; most often said first",
        limits: LENS_LIMITS,
        usedBy: ["the reused-wording finding (word matching against the reviewed wording itself)", "the AI review message, for the clause types the contract has", "the Learning page"],
      },
      viewToStatus: { "Use as is": "approved", "Use with changes": "reference (note kept)", "Not for our use": "not_for_use", "Update if reused": "reference (note kept)" },
      textKey: "FNV-style 64-bit hash of the wording's lower-case letters and digits after masking, so the same wording matches across the library, downloads and stored contracts",
      mask: { replacement: MASK, patterns: MASKS.map((m) => m.source) },
      maskedWhere: ["clauses from past contracts on the clause library page", "the clause library download", "wording suggested from past contracts in reviews"],
      suggestionOrder: ["approved template in the repository", "approved library version (one for this kind of contract first)", "our past drafting", "a legal reviewer's draft", "starter wording"],
      reusedWording: { threshold: REUSED, rule: "a contract clause this close in words to a library version marked not for our use (important) or needing changes, or to a past contract's clause the reviewer commented on (drafting; recognised from the list even when that contract is not in the repository), gets a finding with the reviewer's note; rule keys lib:review:not_for_use | change | update" },
    },
    folderIntake: {
      limits: INTAKE_LIMITS,
      readable: READABLE.source,
      sorting: ["clause spreadsheet: clause library (admin and legal accounts)", "clause library PDF: clause library", "contract: repository, type and entity detected and not learned from", "already in the repository (same name and size, or same text): left out", "anything else: left out with the reason, and a person can add it anyway"],
      contractScore: { needed: CONTRACT_SCORE, points: "2 for a contract title in the opening (1 for a mention), 2 for parties, 1 for signature wording, 1 for five uses of 'shall', 2 for four kinds of clause (1 for two)" },
      otherPapers: OTHER_PAPER.map(([re, what, extra]) => ({ what, opening: re.source, extraPointsNeeded: extra, unless: "a heading naming a contract comes first" })),
      addedByHand: "a file picked with Add contracts is held back, with an Add anyway button, only when it looks like one of otherPapers and falls short of the score; a low score alone does not stop it",
      kept: "the innermost folder's name becomes a tag; 'draft' in the path sets the draft status",
    },
    contractRegister: {
      natures: NATURES,
      statuses: STATUSES,
      checks: REGISTER_CHECKS,
      nameMatching: {
        stopWords: NAME_STOP_WORDS,
        genericWords: NAME_GENERIC_WORDS,
        oneSlipMinimumLength: 6,
        oneWordNameNeedsGenericAfterBelowLength: 5,
        capitalisedOnly: true,
        repositoryLinkScanCharacters: 8000,
        order: "the contract's counterparty (read or set) first, else the register name found earliest in the text; among a counterparty's rows, the one for the contract's entity, else the first active row",
      },
      factsAdded: ["donor", "programme", "counterparty (only when the contract gives none)"],
      typeGuidance: {
        sureScore: SURE_SCORE,
        when: "nobody has confirmed the contract's type, detection is not a learned match, and no type scores sureScore or more (no title phrase, no CSR override)",
        choice: "the type the register row's nature allows (natures[nature].types) that scores highest; ties go to the earlier type in that list. Not a training example; re-decided on every run",
      },
    },
    businessRuleKinds: BUSINESS_RULE_KINDS,
    starterBusinessRules: STARTER_RULES,
    factFields: FACT_FIELDS,
    modelClauses: { source: MODEL_CLAUSE_SOURCE, clauses: MODEL_CLAUSES },
    severities: {
      order: SEVERITY_ORDER,
      labels: SEVERITY_LABEL,
      meaning: SEVERITY_MEANING,
      pickable: PICKABLE_SEVERITIES,
      feedbackLadder: SEVERITY_LADDER,
      fromClauseImportance: IMPORTANCE_SEVERITY,
      legacy: LEGACY_SEVERITY,
      legacyNote: "reviews, rules and settings saved before December 2026 used high, medium and low; they are mapped on read and by migration 0014",
      customClauseSeverities: SEVERITIES,
    },
    risk: {
      weights: RISK_WEIGHT,
      formula: "points = sum over unmuted findings of weight (issue) or weight/2 (warning); score = round(100 * (1 - exp(-points / 80)))",
      bands: [
        { min: 50, label: "High risk", tone: "clay" },
        { min: 20, label: "Needs attention", tone: "gold" },
        { min: 0, label: "Low risk", tone: "moss" },
      ],
    },
    thresholds: {
      boilerplate: { aligned: ALIGNED, different: DIFFERENT, libraryMatch: LIBRARY_MATCH, reusedReviewedWording: REUSED },
      customClauses: { different: CUSTOM_DIFFERENT, present: CUSTOM_PRESENT },
      meaning: { sameMeaning: SAME_MEANING, sameClause: SAME_CLAUSE },
      learnedTypes: { contractMatch: CONTRACT_MATCH, clauseMatch: CLAUSE_MATCH },
      calibration: CALIBRATION,
    },
    embeddings: { model: EMBEDDING_MODEL, pooling: "cls", normalised: true, dimensions: 384, queryPrefix: QUERY_PREFIX },
    reviewStages: REVIEW_STAGES,
    ai: {
      provider: "Google Gemini when GOOGLE_API_KEY or GEMINI_API_KEY is set; Claude when only ANTHROPIC_API_KEY is set; off otherwise",
      defaultModel: GEMINI_DEFAULT_MODEL,
      anthropicDefaultModel: ANTHROPIC_DEFAULT_MODEL,
      quoteCheck: "an AI key term or risk is kept only when its quote is found word for word in the contract (letters and digits compared; each part of a quote shortened with ... must be found, in order, with at least 12 letters or digits)",
      reviewSystemPrompt: AI_REVIEW_SYSTEM,
      askInstructions: ASK_INSTRUCTIONS,
      askHowReviewsWork: HOW_REVIEWS_WORK,
      askFullContractLimitCharacters: FULL_CONTRACT_LIMIT,
      askSourceCount: SOURCES,
    },
    auth: {
      roles: ROLES,
      minPasswordLength: MIN_PASSWORD,
      setupLinkDays: SETUP_DAYS,
      personSessionSeconds: SESSION_MAX_AGE,
      teamSessionSeconds: TEAM_SESSION_MAX_AGE,
      passwordHash: "scrypt, 16-byte salt, 64-byte key, stored as scrypt:<salt base64>:<key base64>",
    },
  };
}
