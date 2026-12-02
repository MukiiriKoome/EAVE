const STARTERS = [
  "what",
  "why",
  "how",
  "when",
  "where",
  "who",
  "which",
  "whose",
  "can you",
  "could you",
  "would you",
  "will you",
  "do you",
  "did you",
  "are you",
  "have you",
  "tell me",
  "describe",
  "explain",
  "walk me",
  "give me",
  "write",
  "implement",
  "design",
  "define",
  "what's",
  "how's",
];

/** Cheap heuristic: does this utterance look like a question or a prompt to answer? */
export function looksLikeQuestion(text: string): boolean {
  const t = text.trim().toLowerCase();
  if (!t) return false;
  if (t.includes("?")) return true;
  return STARTERS.some((s) => t.startsWith(s + " ") || t === s);
}
