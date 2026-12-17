/**
 * Lightweight, zero-dependency LaTeX math AST parser for safe React rendering.
 * Converts common math expressions ($...$, $$...$$, \(...\), \[...\]) into
 * structured nodes (fractions, square roots, superscripts, subscripts, Greek
 * letters, operators) without HTML injection or external fonts.
 */

export type MathNode =
  | { type: "text"; value: string }
  | { type: "frac"; num: MathNode[]; den: MathNode[] }
  | { type: "sqrt"; inner: MathNode[] }
  | { type: "sup"; base: MathNode | null; exp: MathNode[] }
  | { type: "sub"; base: MathNode | null; sub: MathNode[] };

const LATEX_SYMBOLS: Record<string, string> = {
  // Greek lowercase
  "\\alpha": "α",
  "\\beta": "β",
  "\\gamma": "γ",
  "\\delta": "δ",
  "\\epsilon": "ε",
  "\\varepsilon": "ε",
  "\\zeta": "ζ",
  "\\eta": "η",
  "\\theta": "θ",
  "\\vartheta": "ϑ",
  "\\iota": "ι",
  "\\kappa": "κ",
  "\\lambda": "λ",
  "\\mu": "μ",
  "\\nu": "ν",
  "\\xi": "ξ",
  "\\pi": "π",
  "\\rho": "ρ",
  "\\sigma": "σ",
  "\\tau": "τ",
  "\\upsilon": "υ",
  "\\phi": "φ",
  "\\varphi": "ϕ",
  "\\chi": "χ",
  "\\psi": "ψ",
  "\\omega": "ω",
  // Greek uppercase
  "\\Gamma": "Γ",
  "\\Delta": "Δ",
  "\\Theta": "Θ",
  "\\Lambda": "Λ",
  "\\Xi": "Ξ",
  "\\Pi": "Π",
  "\\Sigma": "Σ",
  "\\Phi": "Φ",
  "\\Psi": "Ψ",
  "\\Omega": "Ω",
  // Operators & relations
  "\\times": "×",
  "\\cdot": "·",
  "\\div": "÷",
  "\\pm": "±",
  "\\mp": "∓",
  "\\le": "≤",
  "\\leq": "≤",
  "\\ge": "≥",
  "\\geq": "≥",
  "\\ne": "≠",
  "\\neq": "≠",
  "\\approx": "≈",
  "\\equiv": "≡",
  "\\sim": "∼",
  "\\propto": "∝",
  "\\infty": "∞",
  "\\partial": "∂",
  "\\nabla": "∇",
  "\\sum": "∑",
  "\\prod": "∏",
  "\\int": "∫",
  "\\oint": "∮",
  "\\in": "∈",
  "\\notin": "∉",
  "\\subset": "⊂",
  "\\subseteq": "⊆",
  "\\supset": "⊃",
  "\\supseteq": "⊇",
  "\\cup": "∪",
  "\\cap": "∩",
  "\\emptyset": "∅",
  "\\forall": "∀",
  "\\exists": "∃",
  "\\neg": "¬",
  "\\land": "∧",
  "\\lor": "∨",
  "\\to": "→",
  "\\rightarrow": "→",
  "\\leftarrow": "←",
  "\\leftrightarrow": "↔",
  "\\Rightarrow": "⇒",
  "\\Leftarrow": "⇐",
  "\\Leftrightarrow": "⇔",
  "\\mapsto": "↦",
  "\\dots": "…",
  "\\ldots": "…",
  "\\cdots": "⋯",
  "\\quad": "  ",
  "\\qquad": "    ",
  "\\,": " ",
  "\\;": " ",
  "\\%": "%",
  "\\$": "$",
  "\\{": "{",
  "\\}": "}",
};

function readGroup(src: string, idx: number): { content: string; nextIdx: number } {
  let i = idx;
  while (i < src.length && src[i] === " ") i++;
  if (i >= src.length) return { content: "", nextIdx: i };

  if (src[i] === "{") {
    let depth = 1;
    let j = i + 1;
    while (j < src.length && depth > 0) {
      if (src[j] === "\\") {
        j += 2;
        continue;
      }
      if (src[j] === "{") depth++;
      else if (src[j] === "}") depth--;
      j++;
    }
    const end = depth === 0 ? j - 1 : j;
    return { content: src.slice(i + 1, end), nextIdx: j };
  }

  if (src[i] === "\\") {
    let j = i + 1;
    while (j < src.length && /[A-Za-z]/.test(src[j])) j++;
    if (j === i + 1 && j < src.length) j++;
    return { content: src.slice(i, j), nextIdx: j };
  }

  return { content: src[i], nextIdx: i + 1 };
}

function appendText(nodes: MathNode[], value: string): void {
  if (!value) return;
  const last = nodes[nodes.length - 1];
  if (last && last.type === "text") {
    last.value += value;
  } else {
    nodes.push({ type: "text", value });
  }
}

export function parseMathExpression(input: string, depth = 0): MathNode[] {
  if (depth > 8) {
    return [{ type: "text", value: input }];
  }
  const src = input.trim();
  const nodes: MathNode[] = [];
  let i = 0;

  while (i < src.length) {
    const ch = src[i];

    // LaTeX commands
    if (ch === "\\") {
      // Handle escaped punctuation symbols like \{ \} \% \, \; \$
      const twoChar = src.slice(i, i + 2);
      if (LATEX_SYMBOLS[twoChar]) {
        appendText(nodes, LATEX_SYMBOLS[twoChar]);
        i += 2;
        continue;
      }

      let j = i + 1;
      while (j < src.length && /[A-Za-z]/.test(src[j])) j++;
      const cmd = src.slice(i, j);

      if (cmd === "\\frac" || cmd === "\\dfrac" || cmd === "\\tfrac") {
        const numGrp = readGroup(src, j);
        const denGrp = readGroup(src, numGrp.nextIdx);
        nodes.push({
          type: "frac",
          num: parseMathExpression(numGrp.content, depth + 1),
          den: parseMathExpression(denGrp.content, depth + 1),
        });
        i = denGrp.nextIdx;
        continue;
      }

      if (cmd === "\\sqrt") {
        const innerGrp = readGroup(src, j);
        nodes.push({
          type: "sqrt",
          inner: parseMathExpression(innerGrp.content, depth + 1),
        });
        i = innerGrp.nextIdx;
        continue;
      }

      if (cmd === "\\bar" || cmd === "\\overline" || cmd === "\\hat" || cmd === "\\tilde" || cmd === "\\vec") {
        const grp = readGroup(src, j);
        const accentMap: Record<string, string> = {
          "\\bar": "\u0304",
          "\\overline": "\u0304",
          "\\hat": "\u0302",
          "\\tilde": "\u0303",
          "\\vec": "\u20D7",
        };
        const accent = accentMap[cmd] ?? "";
        const inner = mathNodesToPlainText(parseMathExpression(grp.content, depth + 1));
        appendText(nodes, inner ? `${inner}${accent}` : "");
        i = grp.nextIdx;
        continue;
      }

      if (cmd === "\\text" || cmd === "\\mathrm" || cmd === "\\mathbf" || cmd === "\\mathit" || cmd === "\\operatorname") {
        const grp = readGroup(src, j);
        appendText(nodes, grp.content);
        i = grp.nextIdx;
        continue;
      }

      if (cmd === "\\left" || cmd === "\\right") {
        i = j;
        continue;
      }

      if (LATEX_SYMBOLS[cmd]) {
        appendText(nodes, LATEX_SYMBOLS[cmd]);
        i = j;
        continue;
      }

      // Unknown command -> keep readable name without leading slash if common function like \log, \sin, \max
      const bare = cmd.slice(1);
      appendText(nodes, bare || "\\");
      i = j;
      continue;
    }

    // Superscripts and subscripts
    if (ch === "^" || ch === "_") {
      const grp = readGroup(src, i + 1);
      const parsedChild = parseMathExpression(grp.content, depth + 1);
      const prev = nodes.length > 0 ? nodes[nodes.length - 1] : null;
      let base: MathNode | null = null;
      if (prev && prev.type === "text" && prev.value.length > 0) {
        if (prev.value.length === 1) {
          base = nodes.pop() ?? null;
        } else {
          const lastChar = prev.value[prev.value.length - 1];
          prev.value = prev.value.slice(0, -1);
          base = { type: "text", value: lastChar };
        }
      } else if (prev && prev.type !== "text") {
        base = nodes.pop() ?? null;
      }
      nodes.push(
        ch === "^"
          ? { type: "sup", base, exp: parsedChild }
          : { type: "sub", base, sub: parsedChild },
      );
      i = grp.nextIdx;
      continue;
    }

    // Standalone brace groups `{a + b}` -> flatten inside expression
    if (ch === "{") {
      const grp = readGroup(src, i);
      for (const child of parseMathExpression(grp.content, depth + 1)) {
        nodes.push(child);
      }
      i = grp.nextIdx;
      continue;
    }

    // Normal characters: convert ASCII `-` surrounded by spaces or math binary op nicely, keep simple text
    appendText(nodes, ch);
    i++;
  }

  return nodes;
}

/** Flatten a parsed math node tree to a plain Unicode preview string (used in HTML serializer & accessibility labels). */
export function mathNodesToPlainText(nodes: MathNode[]): string {
  return nodes
    .map((n) => {
      switch (n.type) {
        case "text":
          return n.value;
        case "frac":
          return `(${mathNodesToPlainText(n.num)})/(${mathNodesToPlainText(n.den)})`;
        case "sqrt":
          return `√(${mathNodesToPlainText(n.inner)})`;
        case "sup":
          return `${n.base ? mathNodesToPlainText([n.base]) : ""}^(${mathNodesToPlainText(n.exp)})`;
        case "sub":
          return `${n.base ? mathNodesToPlainText([n.base]) : ""}_(${mathNodesToPlainText(n.sub)})`;
      }
    })
    .join("");
}
