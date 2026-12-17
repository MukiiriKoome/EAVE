import { mathNodesToPlainText, parseMathExpression } from "./mathFormat";

/**
 * Pure-JS, injection-safe Markdown & inline math parser.
 * - `parseMarkdownBlocks` + `parseInlineTokens` power Eave's pure-React renderer
 *   (`AnswerMarkdown`) without any `dangerouslySetInnerHTML`.
 * - `renderMarkdown` remains available as a safe HTML serializer (HTML-escaped first).
 */

export type TableAlignment = "left" | "center" | "right" | null;

export interface MarkdownListItem {
  text: string;
  checked?: boolean;
  children?: MarkdownBlock[];
}

export type MarkdownBlock =
  | { type: "heading"; level: 1 | 2 | 3 | 4 | 5 | 6; text: string }
  | { type: "paragraph"; text: string }
  | { type: "ul"; items: MarkdownListItem[] }
  | { type: "ol"; start?: number; items: MarkdownListItem[] }
  | { type: "code"; language: string; code: string; streaming?: boolean }
  | { type: "blockquote"; blocks: MarkdownBlock[] }
  | {
      type: "table";
      headers: string[];
      alignments: TableAlignment[];
      rows: string[][];
      streaming?: boolean;
    }
  | { type: "hr" }
  | { type: "math"; expression: string; streaming?: boolean };

export type InlineToken =
  | { type: "text"; value: string }
  | { type: "code"; value: string }
  | { type: "strong"; children: InlineToken[] }
  | { type: "em"; children: InlineToken[] }
  | { type: "strong_em"; children: InlineToken[] }
  | { type: "del"; children: InlineToken[] }
  | { type: "link"; text: InlineToken[]; url: string }
  | { type: "math"; value: string; display?: boolean }
  | { type: "break" };

export interface ParseMarkdownOptions {
  streaming?: boolean;
}

const ALLOWED_PROTOCOLS = new Set(["https:", "http:", "mailto:"]);

function hasControlChar(str: string): boolean {
  for (let i = 0; i < str.length; i++) {
    const code = str.charCodeAt(i);
    if (code <= 31 || code === 127) return true;
  }
  return false;
}

/**
 * Allow only explicit http(s) and mailto URLs; reject javascript:, data:, vbscript:,
 * file:, blob:, protocol-relative //, control characters, and malformed URLs.
 */
export function sanitizeMarkdownUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (hasControlChar(trimmed)) return null;
  if (trimmed.startsWith("//") || trimmed.startsWith("/\\")) return null;

  // Strip surrounding angle brackets `<https://example.com>`
  const unwrapped =
    trimmed.startsWith("<") && trimmed.endsWith(">")
      ? trimmed.slice(1, -1).trim()
      : trimmed;
  if (!unwrapped) return null;

  try {
    const parsed = new URL(unwrapped);
    if (!ALLOWED_PROTOCOLS.has(parsed.protocol)) {
      return null;
    }
    if (parsed.protocol === "mailto:") {
      const addr = parsed.pathname.trim();
      if (!addr || /\s/.test(addr)) return null;
      return unwrapped;
    }
    if (!parsed.hostname) return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

function isWordChar(ch: string | undefined): boolean {
  return Boolean(ch && /[A-Za-z0-9_]/.test(ch));
}

function isPunctOrSpace(ch: string | undefined): boolean {
  return !ch || /[\s\p{P}\p{S}]/u.test(ch);
}

/** Distinguish genuine inline LaTeX `$...$` from currency amounts like `$100` or `$50 and $100`. */
function looksLikeInlineMath(inner: string): boolean {
  if (!inner) return false;
  // CommonMark/KaTeX rule: no leading or trailing whitespace inside inline $...$
  if (/^\s|\s$/.test(inner)) return false;
  // Purely numeric / currency values or "100 and " between two currency tokens
  if (/^\d[\d,.\s]*(?:k|K|m|M|b|B|%|\/[a-zA-Z]+)?$/.test(inner)) return false;
  if (/^\d[\d,.]*\s+(?:and|or|to|vs|–|-|per)\b/i.test(inner)) return false;
  // Multi-word lowercase English prose between two currency amounts (e.g. "$50 budget for ")
  const hasMathCue =
    /[\\^_{}=<>+\-*/|()]/.test(inner) ||
    /^[A-Za-z0-9]$/.test(inner) ||
    /^[A-Za-z]\([^)]*\)$/.test(inner);
  if (!hasMathCue && /\s+[a-z]{2,}\s+/.test(inner)) return false;
  return true;
}

function appendTextToken(tokens: InlineToken[], value: string): void {
  if (!value) return;
  const last = tokens[tokens.length - 1];
  if (last && last.type === "text") {
    last.value += value;
  } else {
    tokens.push({ type: "text", value });
  }
}

function findClosingInlineDelimiter(
  src: string,
  startIdx: number,
  delim: string,
  requireWordBoundary: boolean,
): number {
  let i = startIdx;
  while (i < src.length) {
    if (src[i] === "\\") {
      i += 2;
      continue;
    }
    if (src[i] === "`") {
      // Skip inline code spans when looking for outer emphasis delimiters
      let tickLen = 1;
      while (src[i + tickLen] === "`") tickLen++;
      const closeTick = src.indexOf("`".repeat(tickLen), i + tickLen);
      if (closeTick !== -1) {
        i = closeTick + tickLen;
        continue;
      }
    }
    if (src.startsWith(delim, i)) {
      const prev = src[i - 1];
      const next = src[i + delim.length];
      // Must not be whitespace immediately before closing delimiter
      if (prev && !/\s/.test(prev)) {
        if (!requireWordBoundary || !isWordChar(next)) {
          // Avoid matching `***` as closing `**` or `*` when longer run exists only if needed
          if (delim === "*" && next === "*") {
            i += 2;
            continue;
          }
          return i;
        }
      }
    }
    i++;
  }
  return -1;
}

function parseLinkTarget(
  src: string,
  openParenIdx: number,
): { url: string; closeParenIdx: number } | { partial: true } | null {
  let i = openParenIdx + 1;
  while (i < src.length && src[i] === " ") i++;

  let depth = 0;
  let inQuotes = false;
  let quoteChar = "";
  const urlChars: string[] = [];
  let collectingUrl = true;

  while (i < src.length) {
    const ch = src[i];
    if (ch === "\\" && i + 1 < src.length) {
      if (collectingUrl) urlChars.push(src[i + 1]);
      i += 2;
      continue;
    }
    if (inQuotes) {
      if (ch === quoteChar) inQuotes = false;
      i++;
      continue;
    }
    if (ch === '"' || ch === "'") {
      inQuotes = true;
      quoteChar = ch;
      collectingUrl = false;
      i++;
      continue;
    }
    if (ch === "(") {
      depth++;
      if (collectingUrl) urlChars.push(ch);
      i++;
      continue;
    }
    if (ch === ")") {
      if (depth === 0) {
        return { url: urlChars.join("").trim(), closeParenIdx: i };
      }
      depth--;
      if (collectingUrl) urlChars.push(ch);
      i++;
      continue;
    }
    if (/\s/.test(ch)) {
      collectingUrl = false;
      i++;
      continue;
    }
    if (collectingUrl) {
      urlChars.push(ch);
    }
    i++;
  }

  return { partial: true };
}

export function parseInlineTokens(
  src: string,
  opts: ParseMarkdownOptions & { depth?: number } = {},
): InlineToken[] {
  const depth = opts.depth ?? 0;
  const streaming = Boolean(opts.streaming);
  const tokens: InlineToken[] = [];
  if (!src) return tokens;

  let i = 0;
  const len = src.length;

  while (i < len) {
    const ch = src[i];

    // Hard line break embedded in paragraph text
    if (ch === "\n") {
      tokens.push({ type: "break" });
      i++;
      continue;
    }

    // Backslash escape for punctuation or math \(...\)
    if (ch === "\\" && i + 1 < len) {
      const next = src[i + 1];
      if (next === "(") {
        const close = src.indexOf("\\)", i + 2);
        if (close !== -1) {
          tokens.push({ type: "math", value: src.slice(i + 2, close) });
          i = close + 2;
          continue;
        }
        if (streaming) {
          tokens.push({ type: "math", value: src.slice(i + 2) });
          break;
        }
      }
      if ("\\`*_{}[]()#+-.!~|$<>".includes(next)) {
        appendTextToken(tokens, next);
        i += 2;
        continue;
      }
    }

    // Inline code (`...` or ``...``)
    if (ch === "`") {
      let tickCount = 1;
      while (src[i + tickCount] === "`") tickCount++;
      const delim = "`".repeat(tickCount);
      const close = src.indexOf(delim, i + tickCount);
      if (close !== -1) {
        let codeVal = src.slice(i + tickCount, close);
        // CommonMark: strip one single leading and trailing space if non-empty and not all spaces
        if (
          codeVal.length >= 2 &&
          codeVal.startsWith(" ") &&
          codeVal.endsWith(" ") &&
          codeVal.trim().length > 0
        ) {
          codeVal = codeVal.slice(1, -1);
        }
        tokens.push({ type: "code", value: codeVal });
        i = close + tickCount;
        continue;
      }
      if (streaming) {
        tokens.push({ type: "code", value: src.slice(i + tickCount) });
        break;
      }
      appendTextToken(tokens, delim);
      i += tickCount;
      continue;
    }

    // Inline math `$...$` or `$$...$$`
    if (ch === "$" && !isWordChar(src[i - 1])) {
      const isDouble = src[i + 1] === "$";
      const delim = isDouble ? "$$" : "$";
      let searchFrom = i + delim.length;
      let close = -1;
      while (searchFrom < len) {
        const idx = src.indexOf(delim, searchFrom);
        if (idx === -1) break;
        if (src[idx - 1] === "\\") {
          searchFrom = idx + 1;
          continue;
        }
        close = idx;
        break;
      }
      if (close !== -1) {
        const inner = src.slice(i + delim.length, close);
        if (isDouble || looksLikeInlineMath(inner)) {
          tokens.push({ type: "math", value: inner.trim(), display: isDouble });
          i = close + delim.length;
          continue;
        }
      } else if (streaming && isDouble) {
        tokens.push({ type: "math", value: src.slice(i + 2).trim(), display: true });
        break;
      }
      appendTextToken(tokens, ch);
      i++;
      continue;
    }

    // Explicit link `[label](url)` (guard against unclosed image syntax `![]()` too by stripping `!` if present? No, render alt text cleanly)
    if (ch === "[" && depth < 6) {
      let labelEnd = -1;
      let j = i + 1;
      let bracketDepth = 1;
      while (j < len) {
        if (src[j] === "\\") {
          j += 2;
          continue;
        }
        if (src[j] === "`") {
          const closeCode = src.indexOf("`", j + 1);
          if (closeCode !== -1) {
            j = closeCode + 1;
            continue;
          }
        }
        if (src[j] === "[") bracketDepth++;
        else if (src[j] === "]") {
          bracketDepth--;
          if (bracketDepth === 0) {
            labelEnd = j;
            break;
          }
        }
        j++;
      }

      if (labelEnd !== -1 && src[labelEnd + 1] === "(") {
        const labelSrc = src.slice(i + 1, labelEnd);
        const parsedTarget = parseLinkTarget(src, labelEnd + 1);
        if (parsedTarget && "partial" in parsedTarget) {
          if (streaming) {
            // While streaming `[Label](https://partial...`, show clean label text instead of broken raw URL syntax
            const childTokens = parseInlineTokens(labelSrc, { streaming: true, depth: depth + 1 });
            tokens.push(...childTokens);
            break;
          }
        } else if (parsedTarget) {
          const safeUrl = sanitizeMarkdownUrl(parsedTarget.url);
          const childTokens = parseInlineTokens(labelSrc, { streaming, depth: depth + 1 });
          if (safeUrl) {
            tokens.push({ type: "link", text: childTokens, url: safeUrl });
          } else {
            // Unsafe protocol (javascript:, data:, etc.) -> render inert label text only
            tokens.push(...childTokens);
          }
          i = parsedTarget.closeParenIdx + 1;
          continue;
        }
      }
    }

    // Angle autolink `<https://...>`
    if (ch === "<") {
      const close = src.indexOf(">", i + 1);
      if (close !== -1) {
        const candidate = src.slice(i + 1, close);
        if (/^https?:\/\/[^\s<>]+$/i.test(candidate)) {
          const safe = sanitizeMarkdownUrl(candidate);
          if (safe) {
            tokens.push({
              type: "link",
              text: [{ type: "text", value: candidate }],
              url: safe,
            });
            i = close + 1;
            continue;
          }
        }
      }
    }

    // Bare autolink `https://...` or `http://...`
    if (
      (src.startsWith("https://", i) || src.startsWith("http://", i)) &&
      isPunctOrSpace(src[i - 1])
    ) {
      let j = i;
      while (j < len && !/[\s<>"'`]/.test(src[j])) j++;
      // Trim trailing punctuation commonly attached in prose (`.`, `,`, `;`, `:`, `!`, `?`, `)` if unmatched)
      let rawUrl = src.slice(i, j);
      while (rawUrl.length > 0 && /[.,;:!?]/.test(rawUrl[rawUrl.length - 1])) {
        rawUrl = rawUrl.slice(0, -1);
        j--;
      }
      if (rawUrl.endsWith(")")) {
        const opens = (rawUrl.match(/\(/g) ?? []).length;
        const closes = (rawUrl.match(/\)/g) ?? []).length;
        if (closes > opens) {
          rawUrl = rawUrl.slice(0, -1);
          j--;
        }
      }
      const safe = sanitizeMarkdownUrl(rawUrl);
      if (safe) {
        tokens.push({
          type: "link",
          text: [{ type: "text", value: rawUrl }],
          url: safe,
        });
        i = j;
        continue;
      }
    }

    // Bold+Italic `***...***` or `___...___`
    if ((src.startsWith("***", i) || src.startsWith("___", i)) && depth < 6) {
      const delim = src.slice(i, i + 3);
      const requireWordBoundary = delim === "___";
      const canOpen =
        !requireWordBoundary || (!isWordChar(src[i - 1]) && Boolean(src[i + 3]) && !/\s/.test(src[i + 3]));
      if (canOpen) {
        const close = findClosingInlineDelimiter(src, i + 3, delim, requireWordBoundary);
        if (close !== -1) {
          tokens.push({
            type: "strong_em",
            children: parseInlineTokens(src.slice(i + 3, close), { streaming, depth: depth + 1 }),
          });
          i = close + 3;
          continue;
        }
        if (streaming && src.slice(i + 3).trim().length > 0) {
          tokens.push({
            type: "strong_em",
            children: parseInlineTokens(src.slice(i + 3), { streaming, depth: depth + 1 }),
          });
          break;
        }
      }
    }

    // Bold `**...**` or `__...__`
    if ((src.startsWith("**", i) || src.startsWith("__", i)) && depth < 6) {
      const delim = src.slice(i, i + 2);
      const requireWordBoundary = delim === "__";
      const canOpen =
        (!requireWordBoundary || !isWordChar(src[i - 1])) &&
        Boolean(src[i + 2]) &&
        !/\s/.test(src[i + 2]);
      if (canOpen) {
        const close = findClosingInlineDelimiter(src, i + 2, delim, requireWordBoundary);
        if (close !== -1) {
          tokens.push({
            type: "strong",
            children: parseInlineTokens(src.slice(i + 2, close), { streaming, depth: depth + 1 }),
          });
          i = close + 2;
          continue;
        }
        if (streaming && src.slice(i + 2).trim().length > 0) {
          tokens.push({
            type: "strong",
            children: parseInlineTokens(src.slice(i + 2), { streaming, depth: depth + 1 }),
          });
          break;
        }
      }
    }

    // Strikethrough `~~...~~`
    if (src.startsWith("~~", i) && depth < 6 && src[i + 2] && !/\s/.test(src[i + 2])) {
      const close = findClosingInlineDelimiter(src, i + 2, "~~", false);
      if (close !== -1) {
        tokens.push({
          type: "del",
          children: parseInlineTokens(src.slice(i + 2, close), { streaming, depth: depth + 1 }),
        });
        i = close + 2;
        continue;
      }
      if (streaming && src.slice(i + 2).trim().length > 0) {
        tokens.push({
          type: "del",
          children: parseInlineTokens(src.slice(i + 2), { streaming, depth: depth + 1 }),
        });
        break;
      }
    }

    // Italic `*...*` or word-bounded `_..._`
    if ((ch === "*" || ch === "_") && depth < 6) {
      const delim = ch;
      const requireWordBoundary = delim === "_";
      const canOpen =
        (!requireWordBoundary || !isWordChar(src[i - 1])) &&
        Boolean(src[i + 1]) &&
        !/\s/.test(src[i + 1]) &&
        src[i + 1] !== delim;
      if (canOpen) {
        const close = findClosingInlineDelimiter(src, i + 1, delim, requireWordBoundary);
        if (close !== -1) {
          tokens.push({
            type: "em",
            children: parseInlineTokens(src.slice(i + 1, close), { streaming, depth: depth + 1 }),
          });
          i = close + 1;
          continue;
        }
        if (streaming && src.slice(i + 1).trim().length > 0 && !/^\s/.test(src.slice(i + 1))) {
          tokens.push({
            type: "em",
            children: parseInlineTokens(src.slice(i + 1), { streaming, depth: depth + 1 }),
          });
          break;
        }
      }
    }

    appendTextToken(tokens, ch);
    i++;
  }

  return tokens;
}

const HEADING_RE = /^(#{1,6})\s+(.+?)\s*#*$/;
const HR_RE = /^\s{0,3}(?:([-*_])(?:\s*\1){2,})\s*$/;
const UL_RE = /^(\s*)[-*+]\s+(.*)$/;
const OL_RE = /^(\s*)(\d+)[.)]\s+(.*)$/;
const FENCE_OPEN_RE = /^(\s{0,3})(`{3,}|~{3,})(.*)$/;
const BLOCKQUOTE_RE = /^\s{0,3}> ?(.*)$/;
const TABLE_SEP_CELL_RE = /^:?-{2,}:?$/;

function splitTableRow(line: string): string[] {
  let trimmed = line.trim();
  if (trimmed.startsWith("|")) trimmed = trimmed.slice(1);
  if (trimmed.endsWith("|") && !trimmed.endsWith("\\|")) {
    trimmed = trimmed.slice(0, -1);
  }
  const cells: string[] = [];
  let cur = "";
  let inCode = false;
  for (let i = 0; i < trimmed.length; i++) {
    const ch = trimmed[i];
    if (ch === "\\" && i + 1 < trimmed.length) {
      cur += ch === "\\" && trimmed[i + 1] === "|" ? "|" : trimmed.slice(i, i + 2);
      i++;
      continue;
    }
    if (ch === "`") {
      inCode = !inCode;
      cur += ch;
      continue;
    }
    if (ch === "|" && !inCode) {
      cells.push(cur.trim());
      cur = "";
      continue;
    }
    cur += ch;
  }
  cells.push(cur.trim());
  return cells;
}

function parseTableAlignments(line: string): TableAlignment[] | null {
  if (!line.includes("|")) return null;
  const cells = splitTableRow(line);
  if (cells.length === 0) return null;
  const alignments: TableAlignment[] = [];
  for (const cell of cells) {
    const c = cell.trim();
    if (!TABLE_SEP_CELL_RE.test(c)) return null;
    const left = c.startsWith(":");
    const right = c.endsWith(":");
    if (left && right) alignments.push("center");
    else if (right) alignments.push("right");
    else if (left) alignments.push("left");
    else alignments.push(null);
  }
  return alignments;
}

function looksLikeTableHeader(line: string): boolean {
  const trimmed = line.trim();
  return trimmed.includes("|") && splitTableRow(trimmed).length >= 2;
}

function leadingIndent(line: string): number {
  let count = 0;
  for (const ch of line) {
    if (ch === " ") count += 1;
    else if (ch === "\t") count += 2;
    else break;
  }
  return count;
}

function stripIndent(line: string, indentCols: number): string {
  let remaining = indentCols;
  let i = 0;
  while (i < line.length && remaining > 0) {
    if (line[i] === " ") {
      remaining -= 1;
      i++;
    } else if (line[i] === "\t") {
      remaining -= 2;
      i++;
    } else {
      break;
    }
  }
  return line.slice(i);
}

function extractTaskCheckbox(text: string): { text: string; checked?: boolean } {
  const m = text.match(/^\[( |x|X)\]\s+(.*)$/);
  if (!m) return { text };
  return {
    checked: m[1].toLowerCase() === "x",
    text: m[2],
  };
}

function parseListBlock(
  lines: string[],
  startIdx: number,
  streaming: boolean,
  depth: number,
): { block: MarkdownBlock; nextIdx: number } {
  const firstLine = lines[startIdx];
  const baseIndent = leadingIndent(firstLine);
  const firstOl = firstLine.match(OL_RE);
  const isOrdered = Boolean(firstOl);
  const startNum = firstOl ? Number(firstOl[2]) : undefined;
  const items: MarkdownListItem[] = [];
  let i = startIdx;

  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) {
      // Look ahead across blank lines: if next non-blank line continues same list at >= baseIndent, keep going
      let k = i + 1;
      while (k < lines.length && !lines[k].trim()) k++;
      if (k >= lines.length) {
        i = k;
        break;
      }
      const nextIndent = leadingIndent(lines[k]);
      const nextSameType = isOrdered
        ? Boolean(lines[k].match(OL_RE))
        : Boolean(lines[k].match(UL_RE));
      if (nextIndent === baseIndent && nextSameType) {
        i = k;
        continue;
      }
      break;
    }

    const indent = leadingIndent(line);
    if (indent < baseIndent) break;

    const ulMatch = line.match(UL_RE);
    const olMatch = line.match(OL_RE);
    const matchesCurrentType =
      indent === baseIndent && (isOrdered ? Boolean(olMatch) : Boolean(ulMatch));

    if (matchesCurrentType) {
      const rawText = isOrdered ? olMatch![3] : ulMatch![2];
      const { text, checked } = extractTaskCheckbox(rawText.trim());
      const item: MarkdownListItem =
        checked !== undefined ? { text, checked } : { text };
      i++;

      // Consume nested indented sub-blocks or continuation lines
      const nestedLines: string[] = [];
      while (i < lines.length) {
        const sub = lines[i];
        if (!sub.trim()) {
          // Only include blank line inside nested block if followed by deeply indented line
          let k = i + 1;
          while (k < lines.length && !lines[k].trim()) k++;
          if (k < lines.length && leadingIndent(lines[k]) > baseIndent) {
            nestedLines.push("");
            i++;
            continue;
          }
          break;
        }
        const subIndent = leadingIndent(sub);
        if (subIndent <= baseIndent) break;
        const stripped = stripIndent(sub, Math.min(subIndent, baseIndent + 2));
        // If indented line is a sub-list or block, collect for recursive parse; if plain text continuation, append to item.text
        if (
          nestedLines.length === 0 &&
          !UL_RE.test(stripped) &&
          !OL_RE.test(stripped) &&
          !HEADING_RE.test(stripped) &&
          !FENCE_OPEN_RE.test(stripped) &&
          !BLOCKQUOTE_RE.test(stripped)
        ) {
          item.text = `${item.text} ${stripped.trim()}`.trim();
        } else {
          nestedLines.push(stripped);
        }
        i++;
      }

      if (nestedLines.length > 0 && depth < 6) {
        item.children = parseMarkdownBlocksInternal(nestedLines.join("\n"), streaming, depth + 1);
      }
      items.push(item);
      continue;
    }

    // Switched list kind at same indentation (e.g. ul -> ol)
    if (indent === baseIndent && (ulMatch || olMatch)) {
      break;
    }

    break;
  }

  return {
    block: isOrdered
      ? { type: "ol", start: startNum && startNum !== 1 ? startNum : undefined, items }
      : { type: "ul", items },
    nextIdx: i,
  };
}

function isBlockStart(lines: string[], idx: number): boolean {
  const line = lines[idx];
  const trimmed = line.trim();
  if (!trimmed) return true;
  if (FENCE_OPEN_RE.test(line)) return true;
  if (HEADING_RE.test(trimmed)) return true;
  if (HR_RE.test(line)) return true;
  if (BLOCKQUOTE_RE.test(line)) return true;
  if (UL_RE.test(line) || OL_RE.test(line)) return true;
  if (trimmed.startsWith("$$") || trimmed.startsWith("\\[")) return true;
  if (idx + 1 < lines.length && looksLikeTableHeader(line)) {
    const alignments = parseTableAlignments(lines[idx + 1]);
    if (alignments && alignments.length === splitTableRow(line).length) {
      return true;
    }
  }
  return false;
}

function parseMarkdownBlocksInternal(
  src: string,
  streaming: boolean,
  depth: number,
): MarkdownBlock[] {
  const normalized = src.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  const lines = normalized.split("\n");
  const blocks: MarkdownBlock[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    if (!trimmed) {
      i++;
      continue;
    }

    // 1. Fenced code block (``` or ~~~)
    const fenceMatch = line.match(FENCE_OPEN_RE);
    if (fenceMatch) {
      const fenceMarker = fenceMatch[2];
      const fenceChar = fenceMarker[0];
      const fenceLen = fenceMarker.length;
      const language = fenceMatch[3].trim().split(/\s+/)[0] ?? "";
      const codeLines: string[] = [];
      let closed = false;
      i++;
      while (i < lines.length) {
        const cur = lines[i];
        const closeRe = new RegExp(`^\\s{0,3}${fenceChar === "`" ? "`" : "~"}{${fenceLen},}\\s*$`);
        if (closeRe.test(cur)) {
          closed = true;
          i++;
          break;
        }
        codeLines.push(cur);
        i++;
      }
      blocks.push({
        type: "code",
        language,
        code: `${codeLines.join("\n")}${codeLines.length > 0 ? "\n" : ""}`,
        streaming: closed ? undefined : true,
      });
      continue;
    }

    // 2. Display math block (`$$ ... $$` or `\[ ... \]`)
    if (trimmed.startsWith("$$") || trimmed.startsWith("\\[")) {
      const isBracket = trimmed.startsWith("\\[");
      const openDelim = isBracket ? "\\[" : "$$";
      const closeDelim = isBracket ? "\\]" : "$$";
      const rest = trimmed.slice(openDelim.length);
      const sameLineClose = rest.indexOf(closeDelim);
      if (sameLineClose !== -1 && rest.slice(sameLineClose + closeDelim.length).trim() === "") {
        blocks.push({
          type: "math",
          expression: rest.slice(0, sameLineClose).trim(),
        });
        i++;
        continue;
      }
      // Multi-line display math
      const exprLines: string[] = [];
      if (rest.trim()) exprLines.push(rest.trim());
      let closed = false;
      let j = i + 1;
      while (j < lines.length) {
        const cur = lines[j];
        const closeIdx = cur.indexOf(closeDelim);
        if (closeIdx !== -1) {
          const beforeClose = cur.slice(0, closeIdx).trim();
          if (beforeClose) exprLines.push(beforeClose);
          closed = true;
          j++;
          break;
        }
        exprLines.push(cur);
        j++;
      }
      if (closed || streaming) {
        blocks.push({
          type: "math",
          expression: exprLines.join("\n").trim(),
          streaming: closed ? undefined : true,
        });
        i = j;
        continue;
      }
    }

    // 3. Heading (# .. ######)
    const headingMatch = trimmed.match(HEADING_RE);
    if (headingMatch) {
      const level = Math.min(6, Math.max(1, headingMatch[1].length)) as 1 | 2 | 3 | 4 | 5 | 6;
      blocks.push({
        type: "heading",
        level,
        text: headingMatch[2].trim(),
      });
      i++;
      continue;
    }

    // 4. Horizontal rule (--- / *** / ___)
    if (HR_RE.test(line)) {
      blocks.push({ type: "hr" });
      i++;
      continue;
    }

    // 5. GFM Table (header + separator [+ rows], plus streaming header + partial delimiter)
    if (looksLikeTableHeader(line) && i + 1 < lines.length) {
      const headers = splitTableRow(line);
      const alignments = parseTableAlignments(lines[i + 1]);
      if (alignments && alignments.length === headers.length) {
        const rows: string[][] = [];
        i += 2;
        while (i < lines.length && lines[i].trim() && lines[i].includes("|")) {
          if (FENCE_OPEN_RE.test(lines[i]) || HR_RE.test(lines[i])) break;
          const rowCells = splitTableRow(lines[i]);
          // Normalize column count to header width
          const normalizedRow = headers.map((_, colIdx) => rowCells[colIdx] ?? "");
          rows.push(normalizedRow);
          i++;
        }
        blocks.push({
          type: "table",
          headers,
          alignments: headers.map((_, idx) => alignments[idx] ?? null),
          rows,
        });
        continue;
      }
      // Streaming grace: header line followed by partial delimiter `| ---` at end of buffer
      if (
        streaming &&
        i + 1 === lines.length - 1 &&
        /^\s*\|?\s*:?-{1,}/.test(lines[i + 1])
      ) {
        const headers = splitTableRow(line);
        blocks.push({
          type: "table",
          headers,
          alignments: headers.map(() => null),
          rows: [],
          streaming: true,
        });
        i += 2;
        continue;
      }
    }

    // 6. Blockquote (> ...)
    if (BLOCKQUOTE_RE.test(line)) {
      const quoteLines: string[] = [];
      while (i < lines.length) {
        const bqMatch = lines[i].match(BLOCKQUOTE_RE);
        if (bqMatch) {
          quoteLines.push(bqMatch[1]);
          i++;
        } else if (lines[i].trim() && !isBlockStart(lines, i)) {
          // Lazy blockquote continuation
          quoteLines.push(lines[i]);
          i++;
        } else {
          break;
        }
      }
      const nestedBlocks =
        depth < 6
          ? parseMarkdownBlocksInternal(quoteLines.join("\n"), streaming, depth + 1)
          : [{ type: "paragraph" as const, text: quoteLines.join(" ").trim() }];
      blocks.push({ type: "blockquote", blocks: nestedBlocks });
      continue;
    }

    // 7. Unordered / ordered lists (including task lists & nested lists)
    if (UL_RE.test(line) || OL_RE.test(line)) {
      const { block, nextIdx } = parseListBlock(lines, i, streaming, depth);
      blocks.push(block);
      i = nextIdx;
      continue;
    }

    // 8. Paragraph (join wrapped lines cleanly; preserve explicit trailing two-space / backslash breaks)
    const paraParts: string[] = [];
    while (i < lines.length && lines[i].trim() && (paraParts.length === 0 || !isBlockStart(lines, i))) {
      const cur = lines[i];
      const hasHardBreak = cur.endsWith("  ") || (cur.endsWith("\\") && !cur.endsWith("\\\\"));
      const cleaned = cur.endsWith("\\") && !cur.endsWith("\\\\") ? cur.slice(0, -1).trimEnd() : cur.trim();
      paraParts.push(cleaned + (hasHardBreak ? "\n" : " "));
      i++;
    }
    const paraText = paraParts.join("").trimEnd();
    if (paraText) {
      blocks.push({ type: "paragraph", text: paraText });
    }
  }

  return blocks;
}

export function parseMarkdownBlocks(
  src: string,
  opts: ParseMarkdownOptions = {},
): MarkdownBlock[] {
  return parseMarkdownBlocksInternal(src, Boolean(opts.streaming), 0);
}

/**
 * Truncate Markdown for collapsed previews without leaving unclosed code fences,
 * broken half-links `[label](htt`, or dangling emphasis markers.
 */
export function truncateMarkdownSafely(src: string, maxChars: number): string {
  const normalized = src.replace(/\r\n?/g, "\n");
  if (normalized.length <= maxChars) return normalized;

  let cut = normalized.slice(0, maxChars);
  // Step back to a word/line boundary when nearby so words aren't sheared mid-token
  const lastBreak = Math.max(cut.lastIndexOf("\n"), cut.lastIndexOf(" "));
  if (lastBreak > Math.floor(maxChars * 0.72)) {
    cut = cut.slice(0, lastBreak);
  }
  cut = cut.trimEnd();

  // Strip an incomplete trailing `[label](partial-url` so truncated preview never shows raw URL fragment
  cut = cut.replace(/\[([^\]]+)\]\([^)\n]*$/, "$1");

  // Count open fenced code blocks and close cleanly if inside one
  const lines = cut.split("\n");
  let openFence: string | null = null;
  for (const line of lines) {
    const m = line.match(FENCE_OPEN_RE);
    if (!openFence && m) {
      openFence = m[2][0].repeat(m[2].length);
    } else if (openFence) {
      const closeRe = new RegExp(`^\\s{0,3}${openFence[0]}{${openFence.length},}\\s*$`);
      if (closeRe.test(line)) openFence = null;
    }
  }
  if (openFence) {
    return `${cut}\n${openFence}\n\n…`;
  }

  // Strip trailing dangling inline marker (`**`, `~~`, `` ` ``, `$`) on the last line
  cut = cut.replace(/(?:\*\*|~~|`|\$)$/, "").trimEnd();
  return `${cut}…`;
}

export function escapeHtml(str: string): string {
  return str
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function renderInlineHtml(tokens: InlineToken[]): string {
  return tokens
    .map((tok) => {
      switch (tok.type) {
        case "text":
          return escapeHtml(tok.value);
        case "code":
          return `<code>${escapeHtml(tok.value)}</code>`;
        case "strong":
          return `<strong>${renderInlineHtml(tok.children)}</strong>`;
        case "em":
          return `<em>${renderInlineHtml(tok.children)}</em>`;
        case "strong_em":
          return `<strong><em>${renderInlineHtml(tok.children)}</em></strong>`;
        case "del":
          return `<del>${renderInlineHtml(tok.children)}</del>`;
        case "link":
          return `<a href="${escapeHtml(tok.url)}" rel="noopener noreferrer">${renderInlineHtml(tok.text)}</a>`;
        case "math":
          return `<span class="md-math">${escapeHtml(mathNodesToPlainText(parseMathExpression(tok.value)))}</span>`;
        case "break":
          return "<br>";
      }
    })
    .join("");
}

function renderBlocksHtml(blocks: MarkdownBlock[]): string {
  return blocks
    .map((block) => {
      switch (block.type) {
        case "heading":
          return `<h${block.level}>${renderInlineHtml(parseInlineTokens(block.text))}</h${block.level}>`;
        case "paragraph":
          return `<p>${renderInlineHtml(parseInlineTokens(block.text))}</p>`;
        case "ul": {
          const lis = block.items
            .map((item) => {
              const inner = renderInlineHtml(parseInlineTokens(item.text));
              const nested = item.children ? renderBlocksHtml(item.children) : "";
              const check =
                item.checked !== undefined
                  ? `<input type="checkbox" disabled${item.checked ? " checked" : ""}> `
                  : "";
              return `<li>${check}${inner}${nested}</li>`;
            })
            .join("");
          return `<ul>${lis}</ul>`;
        }
        case "ol": {
          const startAttr = block.start && block.start > 1 ? ` start="${block.start}"` : "";
          const lis = block.items
            .map((item) => {
              const inner = renderInlineHtml(parseInlineTokens(item.text));
              const nested = item.children ? renderBlocksHtml(item.children) : "";
              return `<li>${inner}${nested}</li>`;
            })
            .join("");
          return `<ol${startAttr}>${lis}</ol>`;
        }
        case "code":
          return `<pre><code>${escapeHtml(block.code)}</code></pre>`;
        case "blockquote":
          return `<blockquote>${renderBlocksHtml(block.blocks)}</blockquote>`;
        case "hr":
          return "<hr>";
        case "math":
          return `<div class="md-math-block">${escapeHtml(
            mathNodesToPlainText(parseMathExpression(block.expression)),
          )}</div>`;
        case "table": {
          const ths = block.headers
            .map((h) => `<th>${renderInlineHtml(parseInlineTokens(h))}</th>`)
            .join("");
          const trs = block.rows
            .map(
              (row) =>
                `<tr>${row
                  .map((cell) => `<td>${renderInlineHtml(parseInlineTokens(cell))}</td>`)
                  .join("")}</tr>`,
            )
            .join("");
          return `<table><thead><tr>${ths}</tr></thead><tbody>${trs}</tbody></table>`;
        }
      }
    })
    .join("");
}

/**
 * Pure-JS, HTML-escaped Markdown serializer kept for static HTML rendering & tests.
 * Uses the exact same AST parser as `AnswerMarkdown` so both behave identically.
 */
export function renderMarkdown(src: string): string {
  return renderBlocksHtml(parseMarkdownBlocks(src));
}
