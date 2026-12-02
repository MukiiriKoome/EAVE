/**
 * Minimal, dependency-free Markdown parser & HTML renderer for streamed answers.
 * - `parseMarkdownBlocks` + `parseInlineTokens` power Eave's pure-React renderer
 *   (with copyable code blocks, safe escaping, and smooth streaming unclosed fences).
 * - `renderMarkdown` remains available as a safe HTML serializer (HTML-escaped first).
 */

export type MarkdownBlock =
  | { type: "heading"; level: 1 | 2 | 3; text: string }
  | { type: "paragraph"; text: string }
  | { type: "ul"; items: string[] }
  | { type: "ol"; items: string[] }
  | { type: "code"; language: string; code: string; streaming?: boolean };

export type InlineToken =
  | { type: "text"; value: string }
  | { type: "code"; value: string }
  | { type: "strong"; value: string }
  | { type: "em"; value: string };

/** Splits a single line of text into inline formatting tokens (code, bold, italic, plain text). */
export function parseInlineTokens(src: string): InlineToken[] {
  const tokens: InlineToken[] = [];
  const re = /`([^`\n]+)`|\*\*([^*\n]+)\*\*|\*([^*\n]+)\*/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = re.exec(src)) !== null) {
    if (match.index > lastIndex) {
      tokens.push({ type: "text", value: src.slice(lastIndex, match.index) });
    }
    if (match[1] !== undefined) {
      tokens.push({ type: "code", value: match[1] });
    } else if (match[2] !== undefined) {
      tokens.push({ type: "strong", value: match[2] });
    } else if (match[3] !== undefined) {
      tokens.push({ type: "em", value: match[3] });
    }
    lastIndex = re.lastIndex;
  }

  if (lastIndex < src.length) {
    tokens.push({ type: "text", value: src.slice(lastIndex) });
  }
  return tokens;
}

function parseTextBlocks(text: string): MarkdownBlock[] {
  const lines = text.split(/\r?\n/);
  const blocks: MarkdownBlock[] = [];
  let listType: "ul" | "ol" | null = null;
  let listItems: string[] = [];

  const flushList = (): void => {
    if (listType && listItems.length > 0) {
      blocks.push({ type: listType, items: listItems });
    }
    listType = null;
    listItems = [];
  };

  for (const line of lines) {
    const heading = line.match(/^\s*(#{1,3})\s+(.*)/);
    const ul = line.match(/^\s*[-*]\s+(.*)/);
    const ol = line.match(/^\s*\d+[.)]\s+(.*)/);

    if (heading) {
      flushList();
      const level = Math.min(3, heading[1].length) as 1 | 2 | 3;
      blocks.push({ type: "heading", level, text: heading[2].trim() });
    } else if (ul) {
      if (listType !== "ul") {
        flushList();
        listType = "ul";
      }
      listItems.push(ul[1]);
    } else if (ol) {
      if (listType !== "ol") {
        flushList();
        listType = "ol";
      }
      listItems.push(ol[1]);
    } else {
      flushList();
      if (line.trim()) {
        blocks.push({ type: "paragraph", text: line.trim() });
      }
    }
  }
  flushList();
  return blocks;
}

/**
 * Parses Markdown into structured blocks, including fenced code blocks with optional
 * language identifiers and graceful handling of unclosed fences while streaming.
 */
export function parseMarkdownBlocks(src: string): MarkdownBlock[] {
  const parts = src.split(/```/);
  const blocks: MarkdownBlock[] = [];

  for (let i = 0; i < parts.length; i++) {
    if (i % 2 === 1) {
      const raw = parts[i];
      const nlIdx = raw.indexOf("\n");
      let language = "";
      let code = raw;

      if (nlIdx !== -1) {
        const firstLine = raw.slice(0, nlIdx).trim();
        if (/^[a-zA-Z0-9_+#.-]{1,24}$/.test(firstLine)) {
          language = firstLine.toLowerCase();
          code = raw.slice(nlIdx + 1);
        }
      } else if (/^[a-zA-Z0-9_+#.-]{1,24}$/.test(raw.trim())) {
        // Streaming fence where only the language tag has arrived so far.
        language = raw.trim().toLowerCase();
        code = "";
      }

      const unclosed = i === parts.length - 1;
      blocks.push({
        type: "code",
        language,
        code: code.replace(/\n$/, ""),
        streaming: unclosed || undefined,
      });
    } else if (parts[i]) {
      blocks.push(...parseTextBlocks(parts[i]));
    }
  }

  return blocks;
}

function esc(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function inlineFmt(s: string): string {
  return s
    .replace(/`([^`]+)`/g, "<code>$1</code>")
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
    .replace(/(^|[^*])\*([^*\n]+)\*(?!\*)/g, "$1<em>$2</em>");
}

function renderBlock(block: string): string {
  const lines = esc(block).split(/\n/);
  let out = "";
  let listOpen: "ul" | "ol" | null = null;
  const closeList = (): void => {
    if (listOpen) {
      out += `</${listOpen}>`;
      listOpen = null;
    }
  };
  for (const line of lines) {
    const heading = line.match(/^\s*(#{1,3})\s+(.*)/);
    const ul = line.match(/^\s*[-*]\s+(.*)/);
    const ol = line.match(/^\s*\d+[.)]\s+(.*)/);

    if (heading) {
      closeList();
      const level = Math.min(3, heading[1].length);
      out += `<h${level}>${inlineFmt(heading[2])}</h${level}>`;
    } else if (ul) {
      if (listOpen !== "ul") {
        closeList();
        out += "<ul>";
        listOpen = "ul";
      }
      out += `<li>${inlineFmt(ul[1])}</li>`;
    } else if (ol) {
      if (listOpen !== "ol") {
        closeList();
        out += "<ol>";
        listOpen = "ol";
      }
      out += `<li>${inlineFmt(ol[1])}</li>`;
    } else {
      closeList();
      if (line.trim()) out += `<p>${inlineFmt(line)}</p>`;
    }
  }
  closeList();
  return out;
}

export function renderMarkdown(src: string): string {
  const parts = src.split(/```/);
  let html = "";
  for (let i = 0; i < parts.length; i++) {
    if (i % 2 === 1) {
      const body = parts[i].replace(/^[a-zA-Z0-9_-]*\n/, "");
      html += `<pre><code>${esc(body)}</code></pre>`;
    } else {
      html += renderBlock(parts[i]);
    }
  }
  return html;
}
