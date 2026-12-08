// Which AI service writes the optional summary, extra risks and Ask answers.
// Google Gemini when a Gemini key is set (GOOGLE_API_KEY wins over
// GEMINI_API_KEY, as in Google's own libraries); Claude only when no Gemini
// key is set but an Anthropic key is. Without either, the tool runs on its
// rule checks alone and no contract text goes to any AI service.

export type AiProvider = "gemini" | "anthropic";

export const GEMINI_DEFAULT_MODEL = "gemini-3.8-flash";
export const ANTHROPIC_DEFAULT_MODEL = "claude-opus-5-5";

export function geminiKey(): string {
  return process.env.GOOGLE_API_KEY || process.env.GEMINI_API_KEY || "";
}

export function aiProvider(): AiProvider | null {
  if (geminiKey()) return "gemini";
  if (process.env.ANTHROPIC_API_KEY) return "anthropic";
  return null;
}

export function aiEnabled(): boolean {
  return aiProvider() !== null;
}

export function aiModel(): string {
  const provider = aiProvider();
  if (provider === "gemini") return process.env.GEMINI_MODEL || GEMINI_DEFAULT_MODEL;
  if (provider === "anthropic") return process.env.ANTHROPIC_MODEL || ANTHROPIC_DEFAULT_MODEL;
  return "";
}
