import { after, NextResponse } from "next/server";
import { accountForSlackUser, siteOrigin, slack, slackEnabled, verifySlackRequest } from "@/lib/slack/client";
import { noticeView, uploadForm } from "@/lib/slack/messages";

export const runtime = "nodejs";

// The /review-contract slash command. Slack waits 3 seconds and the form must
// open within that time, so the account is checked just after: someone
// without one sees the form replaced by a note.
export async function POST(request: Request) {
  if (!slackEnabled()) return NextResponse.json({ error: "The Slack reviewer is not set up." }, { status: 404 });
  const raw = await request.text();
  if (!verifySlackRequest(request.headers, raw)) return NextResponse.json({ error: "Not from our Slack app." }, { status: 401 });
  const params = new URLSearchParams(raw);
  const userId = params.get("user_id") ?? "";
  const triggerId = params.get("trigger_id") ?? "";
  try {
    const opened = await slack<{ view: { id: string } }>("views.open", { trigger_id: triggerId, view: uploadForm({ origin: siteOrigin(request) }) });
    after(async () => {
      const account = await accountForSlackUser(userId).catch(() => null);
      if (!account)
        await slack("views.update", {
          view_id: opened.view.id,
          view: noticeView("No account", "You need an account in the contract review tool to use this. Ask an admin to add you with the same email address as your Slack profile."),
        }).catch(() => undefined);
    });
    return new Response(null, { status: 200 });
  } catch (err) {
    console.error(err);
    return NextResponse.json({ response_type: "ephemeral", text: "Could not open the review form. Try the command again in a moment." });
  }
}
