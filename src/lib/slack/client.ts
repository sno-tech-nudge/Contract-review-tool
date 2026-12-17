import { createHmac, timingSafeEqual } from "node:crypto";
import { prisma } from "../db";

// Talking to Slack: checking that a request really came from our Slack app,
// calling the Web API with the bot token, and fetching uploaded files.
// Secrets (SLACK_SIGNING_SECRET, SLACK_BOT_TOKEN) live only in the environment.

export const SLACK_MAX_BYTES = 25 * 1024 * 1024;

export const slackEnabled = () => !!process.env.SLACK_SIGNING_SECRET && !!process.env.SLACK_BOT_TOKEN;

// Slack signs every request: v0=HMAC-SHA256(secret, "v0:<timestamp>:<body>").
// Requests older than five minutes are refused so they cannot be replayed.
export function verifySlackRequest(headers: Headers, rawBody: string, now = Date.now()): boolean {
  const secret = process.env.SLACK_SIGNING_SECRET;
  const ts = headers.get("x-slack-request-timestamp") ?? "";
  const sig = headers.get("x-slack-signature") ?? "";
  if (!secret || !/^\d+$/.test(ts) || Math.abs(now / 1000 - Number(ts)) > 300) return false;
  const expected = `v0=${createHmac("sha256", secret).update(`v0:${ts}:${rawBody}`).digest("hex")}`;
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

export class SlackError extends Error {}

// Every Web API method accepts form fields; objects (views, blocks) go as JSON text.
export async function slack<T = Record<string, unknown>>(method: string, args: Record<string, unknown>): Promise<T> {
  const body = new URLSearchParams();
  for (const [k, v] of Object.entries(args)) if (v !== undefined) body.set(k, typeof v === "string" ? v : JSON.stringify(v));
  const res = await fetch(`https://slack.com/api/${method}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${process.env.SLACK_BOT_TOKEN}`, "Content-Type": "application/x-www-form-urlencoded" },
    body,
  });
  const json = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
  if (!json.ok) throw new SlackError(`Slack ${method} failed: ${json.error ?? res.status}`);
  return json as T;
}

// The tool account of the person in Slack, matched by the email on their
// Slack profile. Only active accounts may use the reviewer.
export async function accountForSlackUser(slackUserId: string) {
  const info = await slack<{ user?: { profile?: { email?: string } } }>("users.info", { user: slackUserId });
  const email = info.user?.profile?.email?.trim().toLowerCase();
  if (!email) return null;
  return prisma.user.findFirst({ where: { email, active: true }, select: { id: true, name: true, email: true } });
}

export async function downloadSlackFile(fileId: string): Promise<{ name: string; buffer: Buffer }> {
  const { file } = await slack<{ file: { name?: string; size?: number; url_private_download?: string } }>("files.info", { file: fileId });
  if (!file.url_private_download) throw new SlackError("Slack did not give a download link for the file.");
  if ((file.size ?? 0) > SLACK_MAX_BYTES) throw new SlackError("The file is larger than 25 MB.");
  const res = await fetch(file.url_private_download, { headers: { Authorization: `Bearer ${process.env.SLACK_BOT_TOKEN}` } });
  if (!res.ok) throw new SlackError(`Could not download the file from Slack (${res.status}).`);
  return { name: file.name ?? "contract.pdf", buffer: Buffer.from(await res.arrayBuffer()) };
}

// The site's address for links back to the tool: APP_URL when set, else the
// address Slack called.
export function siteOrigin(request: Request): string {
  const fixed = process.env.APP_URL?.trim().replace(/\/+$/, "");
  if (fixed) return fixed;
  const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host") ?? new URL(request.url).host;
  const proto = request.headers.get("x-forwarded-proto") ?? (host.startsWith("localhost") ? "http" : "https");
  return `${proto}://${host}`;
}
