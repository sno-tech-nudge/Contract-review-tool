// The name shown for the AI that wrote a review's summary and extra risks,
// from the model stored with that review. Safe to use in the browser.
export function aiNameFor(model?: string): string {
  if (model?.startsWith("gemini")) return "Gemini";
  if (model?.startsWith("claude")) return "Claude";
  return "AI";
}
