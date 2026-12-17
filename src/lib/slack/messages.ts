// What the Slack reviewer shows: the upload form and the review message.
// Pure (Block Kit JSON only), so it can be checked without Slack.

import { CONTRACT_TYPES, CONTRACT_TYPE_KEYS, contractTypeLabel } from "../contracts/types";
import { ENTITIES, ENTITY_KEYS, entityLabel } from "../contracts/entities";
import { sortFindings } from "../review/engine";
import { isMuted, riskBand, riskScore, SEVERITY_LABEL, type Finding, type ReviewResult } from "../review/types";

export const SLACK_COMMAND = "/review-contract";
export const SLACK_CALLBACK = "contract_review";
export const SLACK_MAX_FILES = 3;
export const SLACK_FINDINGS_PER_LENS = 8;
// the two lenses the Slack reviewer reports on
export const SLACK_LENSES = [
  { check: "legal", label: "Legal" },
  { check: "business", label: "Business" },
] as const;

type Block = Record<string, unknown>;
const text = (t: string) => ({ type: "plain_text", text: t, emoji: false });
const md = (t: string) => ({ type: "mrkdwn", text: t });
const cut = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);
// Slack reads <, > and & as markup
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

export type FormMeta = { origin: string };

export function uploadForm(meta: FormMeta) {
  return {
    type: "modal",
    callback_id: SLACK_CALLBACK,
    private_metadata: JSON.stringify(meta),
    title: text("Review a contract"),
    submit: text("Review"),
    close: text("Cancel"),
    blocks: [
      {
        type: "input",
        block_id: "file",
        label: text("Contract"),
        hint: text(`PDF, Word (.docx) or text. Up to ${SLACK_MAX_FILES} files.`),
        element: { type: "file_input", action_id: "file", filetypes: ["pdf", "docx", "txt"], max_files: SLACK_MAX_FILES },
      },
      {
        type: "input",
        block_id: "type",
        optional: true,
        label: text("Contract type"),
        hint: text("Leave empty to detect it from the contract."),
        element: {
          type: "static_select",
          action_id: "type",
          placeholder: text("Detect it"),
          options: CONTRACT_TYPE_KEYS.map((k) => ({ text: text(CONTRACT_TYPES[k].label), value: k })),
        },
      },
      {
        type: "input",
        block_id: "entity",
        optional: true,
        label: text("Our signing entity"),
        hint: text("Leave empty to detect it from the contract."),
        element: {
          type: "static_select",
          action_id: "entity",
          placeholder: text("Detect it"),
          options: ENTITY_KEYS.map((k) => ({ text: text(ENTITIES[k].label), value: k })),
        },
      },
      { type: "context", elements: [md("Checked from a legal and business lens. The review is also saved in the contract review tool, with a link to the full report.")] },
    ],
  };
}

export function noticeView(title: string, body: string) {
  return { type: "modal", title: text(cut(title, 24)), close: text("Close"), blocks: [{ type: "section", text: md(body) }] };
}

// The form's answers, from a view_submission payload's view.state.values.
export function readForm(values: Record<string, Record<string, { files?: { id: string; name?: string }[]; selected_option?: { value: string } | null }>>) {
  return {
    files: (values.file?.file?.files ?? []).slice(0, SLACK_MAX_FILES).map((f) => ({ id: f.id, name: f.name ?? "contract" })),
    contractType: values.type?.type?.selected_option?.value ?? "",
    entity: values.entity?.entity?.selected_option?.value ?? "",
  };
}

function lensBlocks(label: string, findings: Finding[]): Block[] {
  const open = findings.filter((f) => f.status !== "pass");
  const issues = open.filter((f) => f.status === "issue").length;
  const toCheck = open.length - issues;
  const passed = findings.length - open.length;
  const head = `*${label}*  ${[issues && `${issues} issue${issues === 1 ? "" : "s"}`, toCheck && `${toCheck} to check`, `${passed} passed`].filter(Boolean).join(" · ")}`;
  if (!open.length) return [{ type: "section", text: md(`${head}\nNo ${label.toLowerCase()} problems found.`) }];
  const shown = open.slice(0, SLACK_FINDINGS_PER_LENS);
  const lines = shown.map((f) => {
    const tag = `${SEVERITY_LABEL[f.severity]}${f.status === "warning" ? ", to check" : ""}`;
    const quote = f.quote ? `\n> ${esc(cut(f.quote.replace(/\s+/g, " "), 160))}${f.page ? ` (p.${f.page})` : ""}` : "";
    const fix = f.recommendation ? `\n_${esc(cut(f.recommendation, 200))}_` : "";
    return `• *${esc(f.title)}* (${tag})\n${esc(cut(f.detail, 240))}${quote}${fix}`;
  });
  const blocks: Block[] = [{ type: "section", text: md(head) }];
  // a section holds at most 3,000 characters
  let chunk = "";
  for (const line of lines) {
    if (chunk && chunk.length + line.length > 2800) {
      blocks.push({ type: "section", text: md(chunk) });
      chunk = "";
    }
    chunk += (chunk ? "\n\n" : "") + line;
  }
  if (chunk) blocks.push({ type: "section", text: md(chunk) });
  if (open.length > shown.length) blocks.push({ type: "context", elements: [md(`${open.length - shown.length} more in the full review.`)] });
  return blocks;
}

export function reviewMessage(input: { title: string; reviewId: string; result: ReviewResult; origin: string; expiresOn?: string }) {
  const { result } = input;
  const lensFindings = SLACK_LENSES.map((l) => ({ ...l, findings: sortFindings(result.findings.filter((f) => f.check === l.check && !isMuted(f))) }));
  const score = riskScore(lensFindings.flatMap((l) => l.findings));
  const band = riskBand(score);
  const url = `${input.origin}/review/${input.reviewId}`;
  const facts = [
    `*Type*\n${contractTypeLabel(result.contractType)}`,
    `*Entity*\n${result.entity ? entityLabel(result.entity) : "Not detected"}`,
    `*Legal and business risk*\n${score}/100, ${band.label.toLowerCase()}`,
    input.expiresOn ? `*Expires*\n${new Date(input.expiresOn).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })}` : "",
  ].filter(Boolean);
  const blocks: Block[] = [
    { type: "header", text: text(cut(`Review: ${input.title}`, 150)) },
    { type: "section", fields: facts.map(md) },
    ...(result.register ? [{ type: "context", elements: [md(`In the contract register: ${esc(result.register.record.counterparty)}${result.register.record.programme ? `, ${esc(result.register.record.programme)}` : ""}.`)] }] : []),
    { type: "divider" },
    ...lensFindings.flatMap((l) => lensBlocks(l.label, l.findings)),
    { type: "divider" },
    { type: "actions", elements: [{ type: "button", text: text("Open the full review"), url, action_id: "open_review" }] },
    { type: "context", elements: [md("Legal and business checks only. The full review also compares the wording with our repository and clause library.")] },
  ];
  return { text: `Review of ${input.title}: ${score}/100, ${band.label.toLowerCase()}. ${url}`, blocks };
}
