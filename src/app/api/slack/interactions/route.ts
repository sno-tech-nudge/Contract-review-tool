import { after, NextResponse } from "next/server";
import { slackEnabled, verifySlackRequest } from "@/lib/slack/client";
import { noticeView, readForm, SLACK_CALLBACK, type FormMeta } from "@/lib/slack/messages";
import { reviewForSlackUser } from "@/lib/slack/review";

export const runtime = "nodejs";
export const maxDuration = 300; // the reviews run after Slack has been answered

// Slack posts here when someone submits the review form (and when they click
// a button, which needs nothing from us).
export async function POST(request: Request) {
  if (!slackEnabled()) return NextResponse.json({ error: "The Slack reviewer is not set up." }, { status: 404 });
  const raw = await request.text();
  if (!verifySlackRequest(request.headers, raw)) return NextResponse.json({ error: "Not from our Slack app." }, { status: 401 });
  let payload: { type?: string; user?: { id: string }; view?: { callback_id?: string; private_metadata?: string; state?: { values?: Parameters<typeof readForm>[0] } } };
  try {
    payload = JSON.parse(new URLSearchParams(raw).get("payload") ?? "{}");
  } catch {
    return new Response(null, { status: 400 });
  }
  if (payload.type !== "view_submission" || payload.view?.callback_id !== SLACK_CALLBACK || !payload.user) return new Response(null, { status: 200 });

  const form = readForm(payload.view.state?.values ?? {});
  if (!form.files.length) return NextResponse.json({ response_action: "errors", errors: { file: "Attach a contract to review." } });
  let meta: FormMeta = { origin: "" };
  try {
    meta = JSON.parse(payload.view.private_metadata ?? "{}");
  } catch {}
  const slackUserId = payload.user.id;
  after(() => reviewForSlackUser({ slackUserId, files: form.files, contractType: form.contractType, entity: form.entity, origin: meta.origin }));
  const names = form.files.map((f) => f.name).join(", ");
  return NextResponse.json({
    response_action: "update",
    view: noticeView("Reviewing", `Reviewing *${names}* from a legal and business lens. I will send you a direct message when it is ready, usually in a minute or two.`),
  });
}
