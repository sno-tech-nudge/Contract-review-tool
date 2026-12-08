import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { AiReview, type AiReviewOutput } from "./review";
import { aiModel } from "./provider";

// Claude, used only when no Gemini key is set and an Anthropic key is.

export async function claudeReview(system: string, message: string): Promise<AiReviewOutput> {
  const client = new Anthropic();
  const response = await client.beta.messages.parse({
    model: aiModel(),
    max_tokens: 16000,
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    output_config: { effort: "high", format: zodOutputFormat(AiReview) },
    system,
    messages: [{ role: "user", content: message }],
  });
  if (response.stop_reason === "refusal") throw new Error("The model declined to review this document.");
  if (!response.parsed_output) throw new Error("The AI review returned an unexpected format.");
  return response.parsed_output;
}

// Ask answers from Claude, streamed. The contract material stays the same
// across questions, so it is cached.
export async function* claudeAskStream(
  instructions: string,
  material: string,
  turns: { role: "user" | "assistant"; content: string }[],
  model: string
): AsyncGenerator<{ text?: string; problem?: string }> {
  const client = new Anthropic();
  try {
    const stream = client.beta.messages.stream({
      model,
      max_tokens: 64000,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      output_config: { effort: "medium" },
      system: [
        { type: "text", text: instructions },
        { type: "text", text: material, cache_control: { type: "ephemeral" } },
      ],
      messages: turns.map((t) => ({ role: t.role, content: t.content })),
    });
    for await (const event of stream) {
      if (event.type === "content_block_delta" && event.delta.type === "text_delta") yield { text: event.delta.text };
    }
    const final = await stream.finalMessage();
    if (final.stop_reason === "refusal") yield { problem: "The model declined to answer this question." };
    else if (final.stop_reason === "max_tokens") yield { problem: "The answer was cut short." };
  } catch (err) {
    if (err instanceof Anthropic.AuthenticationError) throw new Error("The AI service turned the request down. An admin can find the reason in the server logs.");
    throw err;
  }
}

export function claudeErrorMessage(err: unknown): string | null {
  if (err instanceof Anthropic.AuthenticationError) { console.error(`Anthropic ${err.status}: ${err.message}`); return "The AI service turned the request down. An admin can find the reason in the server logs."; }
  if (err instanceof Anthropic.RateLimitError) return "The AI service is busy. Try again in a minute.";
  if (err instanceof Anthropic.APIError) return `The AI service returned an error (${err.status}).`;
  return null;
}
