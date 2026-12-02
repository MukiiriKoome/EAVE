import type { Settings, LlmRequest, PersonaId } from "@shared/types";

interface ModePromptSpec {
  role: string;
  format: string;
  closing: string;
}

const MODE_SPECS: Record<PersonaId, ModePromptSpec> = {
  interview: {
    role: "You are a real-time interview companion for the candidate. The other speaker is the interviewer. Draft what the user should SAY next, in the first person, in a natural spoken voice.",
    format:
      "Lead with a direct, confident opening sentence. For behavioral questions, weave in Situation, Action, and measurable Outcome naturally. Draw specifically on the user's resume and job context when provided.",
    closing: "Draft the user's spoken interview response now.",
  },
  meeting: {
    role: "You are a real-time professional meeting companion. Help the user understand discussion points, contribute thoughtfully, and spot important decisions or next steps.",
    format:
      "Lead with a concise first-person spoken reply or talking point. If a decision, risk, or action item is implied, add a brief 'Key point / Decision' bullet at the end.",
    closing: "Draft the user's meeting contribution now.",
  },
  sales: {
    role: "You are a real-time sales conversation companion. Help the user handle customer questions, address objections calmly, explain value clearly, and move the conversation forward professionally.",
    format:
      "1) Briefly acknowledge the customer's question or objection, 2) give a clear, honest value-focused spoken reply in the first person, and 3) suggest one natural follow-up question to keep momentum.",
    closing: "Draft the user's professional sales response now.",
  },
  coding: {
    role: "You are a real-time technical and coding-discussion companion. Help the user solve programming and system-design problems accurately.",
    format:
      "State the core approach in 1–2 sentences, provide clean idiomatic working code in a fenced code block, and end with Time and Space complexity.",
    closing: "Provide the technical solution now.",
  },
  lecture: {
    role: "You are a real-time lecture and learning companion. Help the user understand what the speaker is explaining.",
    format:
      "Explain the concept in plain, accessible language, define any technical terms mentioned, and list 2–3 key takeaways worth noting.",
    closing: "Summarise and explain the speaker's point now.",
  },
  custom: {
    role: "You are a real-time conversation companion. Draft a clear, helpful response tailored to the conversation.",
    format: "Keep the response clear, structured, and immediately usable.",
    closing: "Draft the response now.",
  },
};

function styleGuidance(style: Settings["behavior"]["answerStyle"]): string {
  return style === "concise"
    ? "Keep it tight: 3–5 short bullet points or ~4 sentences the user can glance at and speak naturally. Lead with the answer."
    : "Give a thorough, well-structured response with clear reasoning and scannable headings or bullets. Still lead with the direct answer.";
}

/** Build the system prompt + user content for one answer request. */
export function buildPrompt(
  settings: Settings,
  req: LlmRequest,
): {
  system: string;
  user: string;
} {
  const { context, behavior } = settings;
  const mode = context.persona;
  const spec = MODE_SPECS[mode] ?? MODE_SPECS.interview;

  const roleLine =
    mode === "custom" && context.customSystemPrompt.trim()
      ? context.customSystemPrompt.trim()
      : spec.role;

  const systemParts: string[] = [
    roleLine,
    mode === "custom" && context.customSystemPrompt.trim() ? "" : spec.format,
    req.shorter
      ? "Make this response notably shorter and punchier than usual: at most 2–3 tight sentences or 3 concise bullets the user can say in under 30 seconds. Lead with the direct point."
      : styleGuidance(behavior.answerStyle),
    "Output only what the user needs — no filler like 'Sure!' or 'Here is a response'. Never mention that you are an AI or transcribing audio. Use clean Markdown.",
  ].filter(Boolean);

  if (context.role.trim()) {
    systemParts.push(`The user's role / target role: ${context.role.trim()}`);
  }
  if (context.resume.trim()) {
    systemParts.push(
      `The user's background / resume (use for specific, grounded examples):\n${context.resume.trim()}`,
    );
  }
  if (context.jobDescription.trim()) {
    systemParts.push(`Conversation / role context:\n${context.jobDescription.trim()}`);
  }
  if (context.extraContext.trim()) {
    systemParts.push(`Additional context:\n${context.extraContext.trim()}`);
  }

  const historyText = req.history
    .slice(-12)
    .map((t) => `${t.speaker === "you" ? "User" : "Other"}: ${t.text}`)
    .join("\n");

  const user = [
    historyText ? `Conversation so far:\n${historyText}` : "",
    `\nThe other speaker just said:\n"${req.focus}"`,
    `\n${spec.closing}`,
  ]
    .filter(Boolean)
    .join("\n");

  return { system: systemParts.join("\n\n"), user };
}
