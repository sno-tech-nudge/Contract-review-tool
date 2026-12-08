import { z } from "zod";
import { AiReview, type AiReviewOutput } from "./review";
import { aiModel, geminiKey } from "./provider";

// Google Gemini over its REST API (generateContent and streamGenerateContent,
// https://ai.google.dev/api/generate-content). The key travels in a header,
// never in the URL, so it cannot end up in logs.

const BASE = "https://generativelanguage.googleapis.com/v1beta/models";

export class GeminiError extends Error {
  constructor(
    message: string,
    readonly status: number
  ) {
    super(message);
  }
}

type Content = { role: "user" | "model"; parts: { text: string }[] };
type Part = { text?: string; thought?: boolean };
type Candidate = { content?: { parts?: Part[] }; finishReason?: string };
type GenerateResponse = { candidates?: Candidate[]; promptFeedback?: { blockReason?: string } };

export type GeminiRequest = {
  system: string;
  contents: Content[];
  json?: Record<string, unknown>; // JSON Schema for a JSON answer
  thinking?: "low" | "medium" | "high";
  maxOutputTokens?: number;
};

function body(r: GeminiRequest, model: string) {
  return {
    systemInstruction: { parts: [{ text: r.system }] },
    contents: r.contents,
    generationConfig: {
      maxOutputTokens: r.maxOutputTokens ?? 32768,
      ...(r.json ? { responseMimeType: "application/json", responseJsonSchema: r.json } : {}),
      // thinking levels exist from Gemini 3; older models reject the field
      ...(r.thinking && /^gemini-[3-9]/.test(model) ? { thinkingConfig: { thinkingLevel: r.thinking.toUpperCase() } } : {}),
    },
  };
}

// Used when the main model stays overloaded. Another stable model in Google's
// list; GEMINI_FALLBACK_MODEL="" switches the fallback off.
export const GEMINI_FALLBACK_MODEL = "gemini-3.6-flash";
const fallbackModel = () => process.env.GEMINI_FALLBACK_MODEL ?? GEMINI_FALLBACK_MODEL;

// Gemini answers 503 ("high demand") or 429 in busy spells, and an overloaded
// model can also hang. So the main model gets two tries (the second after a
// short wait, and only if the first failed quickly) and at most 45% of the
// time allowed each; then the fallback model gets what is left.
const BUSY = new Set([429, 500, 503]);

async function call(path: string, r: GeminiRequest, timeoutMs: number): Promise<{ res: Response; model: string }> {
  const deadline = Date.now() + timeoutMs;
  const primary = aiModel();
  const fallback = fallbackModel() && fallbackModel() !== primary ? fallbackModel() : "";
  const attempts = [
    { model: primary, wait: 0, share: fallback ? 0.45 : 1 },
    { model: primary, wait: 4_000, share: fallback ? 0.45 : 1 },
    ...(fallback ? [{ model: fallback, wait: 1_000, share: 1 }] : []),
  ];
  let last: GeminiError | null = null;
  let timedOut = false;
  for (const { model, wait, share } of attempts) {
    if (model === primary && timedOut) continue; // a hung model is not tried again
    if (wait) await new Promise((done) => setTimeout(done, wait));
    const left = deadline - Date.now();
    if (left < 5_000) break;
    // the cap covers waiting for the answer to start; once it has, only the
    // overall deadline applies (a streamed answer keeps arriving after that)
    const cap = new AbortController();
    const timer = setTimeout(() => cap.abort(), Math.min(left, timeoutMs * share));
    try {
      const res = await fetch(`${BASE}/${encodeURIComponent(model)}:${path}`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": geminiKey() },
        body: JSON.stringify(body(r, model)),
        signal: AbortSignal.any([AbortSignal.timeout(left), cap.signal]),
      });
      if (res.ok) return { res, model };
      last = await errorFrom(res, model);
      if (!BUSY.has(res.status)) throw last;
    } catch (err) {
      if (err instanceof GeminiError) throw err;
      if (!(err instanceof Error) || (err.name !== "AbortError" && err.name !== "TimeoutError")) throw err;
      console.error(`Gemini ${model} did not answer in time`);
      timedOut = model === primary;
      last = new GeminiError("The Gemini service took too long to answer. Try again in a minute.", 504);
    } finally {
      clearTimeout(timer);
    }
  }
  throw last ?? new GeminiError("The Gemini service is busy or unavailable. Try again in a minute.", 503);
}

async function errorFrom(res: Response, model: string): Promise<GeminiError> {
  const text = await res.text().catch(() => "");
  let detail = "";
  try {
    detail = (JSON.parse(text) as { error?: { message?: string } }).error?.message ?? "";
  } catch {
    detail = "";
  }
  console.error(`Gemini ${res.status}: ${detail || text.slice(0, 300)}`);
  if (res.status === 401 || res.status === 403 || /api key/i.test(detail)) return new GeminiError("The Gemini API key was rejected. Check GEMINI_API_KEY (or GOOGLE_API_KEY, which wins when both are set).", res.status);
  if (res.status === 404) return new GeminiError(`The model "${model}" is not available to this key. Check GEMINI_MODEL.`, res.status);
  if (res.status === 429) return new GeminiError("The Gemini API's usage limit was reached. Try again in a minute, or check the project's quota.", res.status);
  if (res.status >= 500) return new GeminiError("The Gemini service is busy or unavailable. Try again in a minute.", res.status);
  return new GeminiError(`The Gemini API returned an error (${res.status})${detail ? `: ${detail}` : ""}.`, res.status);
}

const textOf = (c?: Candidate) => (c?.content?.parts ?? []).filter((p) => !p.thought && p.text).map((p) => p.text).join("");

// Reasons Gemini gives for stopping that mean the answer is not complete or not usable.
function stopProblem(r: GenerateResponse): string | null {
  if (r.promptFeedback?.blockReason) return `Gemini declined to read this contract (${r.promptFeedback.blockReason.toLowerCase()}).`;
  const reason = r.candidates?.[0]?.finishReason;
  if (!reason || reason === "STOP") return null;
  if (reason === "MAX_TOKENS") return "The AI answer was cut short.";
  return `Gemini stopped without a usable answer (${reason.toLowerCase()}).`;
}

// The answer's text and the model that wrote it (the fallback when the main one was busy).
export async function geminiGenerate(r: GeminiRequest, timeoutMs = 280_000): Promise<{ text: string; model: string }> {
  const { res, model } = await call("generateContent", r, timeoutMs);
  const json = (await res.json()) as GenerateResponse;
  const problem = stopProblem(json);
  if (problem) throw new GeminiError(problem, 200);
  return { text: textOf(json.candidates?.[0]), model };
}

// Streams the answer's text as it is written. The last item is a problem
// message when Gemini stopped early, else nothing more.
export async function* geminiStream(r: GeminiRequest, timeoutMs = 120_000): AsyncGenerator<{ text?: string; problem?: string }> {
  const { res } = await call("streamGenerateContent?alt=sse", r, timeoutMs);
  if (!res.body) throw new GeminiError("The Gemini API sent no answer.", 200);
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = "";
  let last: GenerateResponse = {};
  for (;;) {
    const { value, done } = await reader.read();
    if (value) buffer += value;
    const lines = buffer.split(/\r?\n/);
    buffer = done ? "" : (lines.pop() ?? "");
    for (const line of lines) {
      if (!line.startsWith("data:")) continue;
      const data = line.slice(5).trim();
      if (!data || data === "[DONE]") continue;
      const event = JSON.parse(data) as GenerateResponse;
      last = { ...last, ...event };
      const text = textOf(event.candidates?.[0]);
      if (text) yield { text };
    }
    if (done) break;
  }
  const problem = stopProblem(last);
  if (problem) yield { problem };
}

const reviewSchema = (() => {
  const schema = z.toJSONSchema(AiReview) as Record<string, unknown>;
  delete schema.$schema;
  return schema;
})();

export async function geminiReview(system: string, message: string): Promise<{ out: AiReviewOutput; model: string }> {
  const { text, model } = await geminiGenerate({ system, contents: [{ role: "user", parts: [{ text: message }] }], json: reviewSchema, thinking: "high" });
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new Error("The AI review returned an unexpected format.");
  }
  const parsed = AiReview.safeParse(raw);
  if (!parsed.success) throw new Error("The AI review returned an unexpected format.");
  return { out: parsed.data, model };
}
