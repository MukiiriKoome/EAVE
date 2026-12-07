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
  "talk me through",
  "share an example",
  "share a time",
  "how would you",
  "how did you",
  "what would you",
  "why do you",
  "why did you",
  "give me",
  "write",
  "implement",
  "design",
  "define",
  "what's",
  "how's",
  "i'd like to know",
  "i would like to know",
  "let me know",
  "please explain",
  "can you explain",
  "could you explain",
  "what do you think",
  "what are your thoughts",
  "any thoughts",
  "thoughts?",
];

const BACKCHANNEL_ONLY_RE =
  /^(?:yeah|yes|yep|ok|okay|right|sure|thanks|thank you|got it|makes sense|uh huh|mm hmm|cool|alright|i see)[.!,]*$/i;

/** Cheap heuristic: does this utterance look like a question or a prompt to answer? */
export function looksLikeQuestion(text: string): boolean {
  const t = text.trim().toLowerCase();
  if (!t) return false;
  if (t.includes("?")) return true;
  if (BACKCHANNEL_ONLY_RE.test(t)) return false;
  return STARTERS.some((s) => t.startsWith(s + " ") || t === s);
}
