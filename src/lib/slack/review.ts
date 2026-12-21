import { prisma } from "../db";
import { ingestFile, IngestError } from "../contracts/ingest";
import { CONTRACT_TYPE_KEYS, type ContractType } from "../contracts/types";
import { isEntity } from "../contracts/entities";
import { runReview } from "../review/run";
import { addAiReview } from "../ai/add";
import { aiEnabled } from "../ai/provider";
import type { ReviewResult } from "../review/types";
import { accountForSlackUser, downloadSlackFile, slack, SlackError } from "./client";
import { reviewMessage } from "./messages";

// Reviews the files someone attached in Slack and sends them the result as a
// direct message. Runs after Slack has been answered (it allows 3 seconds).
export async function reviewForSlackUser(input: { slackUserId: string; files: { id: string; name: string }[]; contractType: string; entity: string; origin: string }) {
  const dm = (args: Record<string, unknown>) => slack("chat.postMessage", { channel: input.slackUserId, unfurl_links: false, ...args });
  const account = await accountForSlackUser(input.slackUserId).catch(() => null);
  if (!account) {
    await dm({ text: "You need an account in the contract review tool to use this. Ask an admin to add you with the same email address as your Slack profile." });
    return;
  }
  const contractType = CONTRACT_TYPE_KEYS.includes(input.contractType as ContractType) ? (input.contractType as ContractType) : undefined;
  const entity = isEntity(input.entity) ? input.entity : undefined;

  for (const f of input.files) {
    await dm({ text: `Reviewing ${f.name}. This usually takes a minute or two.` }).catch(() => undefined);
    try {
      const file = await downloadSlackFile(f.id);
      const doc = await ingestFile(file.buffer, file.name, { kind: "REVIEW", contractType, entity });
      const review = await prisma.review.create({
        data: { documentId: doc.id, contractType: doc.contractType || "other", status: "PROCESSING", stage: "Reading the contract" },
      });
      const saved = await runReview(doc.id, { reviewId: review.id, onStage: (stage) => prisma.review.update({ where: { id: review.id }, data: { stage } }) });
      // the AI review runs here too, so the message and the saved review are complete
      const result = aiEnabled() ? await addAiReview(review.id) : (JSON.parse(saved.resultJson) as ReviewResult);
      await dm(reviewMessage({ title: doc.title, reviewId: review.id, result, origin: input.origin, expiresOn: doc.expiresOn }));
    } catch (err) {
      console.error("Slack review failed:", err);
      const scanned = err instanceof IngestError && /no readable text/i.test(err.message);
      const reason = scanned
        ? `It looks like a scanned PDF, which only the web tool can read. Upload it there: ${input.origin}`
        : err instanceof IngestError || err instanceof SlackError
          ? err.message
          : "The checks could not finish on this contract. Try again, or upload it in the web tool.";
      await dm({ text: `Could not review ${f.name}. ${reason}` }).catch(() => undefined);
    }
  }
}
