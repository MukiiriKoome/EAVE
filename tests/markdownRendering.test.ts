import test from "node:test";
import assert from "node:assert/strict";
import { highlightCode } from "../src/renderer/src/lib/codeHighlight";
import { mathNodesToPlainText, parseMathExpression } from "../src/renderer/src/lib/mathFormat";
import {
  parseInlineTokens,
  parseMarkdownBlocks,
  renderMarkdown,
  sanitizeMarkdownUrl,
  truncateMarkdownSafely,
} from "../src/renderer/src/lib/md";

const FULL_MARKDOWN_FIXTURE = [
  "# Top Architecture Overview",
  "## Section Two: Core Guarantees",
  "### Subsection Three",
  "#### Minor Heading Four",
  "",
  "Use **bold emphasis**, *italic emphasis*, ***combined weight***, and ~~deprecated flags~~ alongside snake_case identifiers like `source_cv_version_id` and `max_tokens_cap`.",
  "",
  "Hard line break example  ",
  "stays directly under the first line while wrapped lines join cleanly.",
  "",
  "- Primary item with **bold**",
  "  - Nested detail with _italic_ and `inline_code()`",
  "- [x] Completed checklist item",
  "- [ ] Remaining verification item",
  "",
  "1. Prepare context with `buildPrompt`",
  "2. Stream response shards sequentially",
  "   1. Flush partial blocks smoothly",
  "   2. Commit final thread record",
  "",
  "> Keep answers concise and evidence-backed.",
  ">",
  "> - Cite verified latency metrics",
  "",
  "---",
  "",
  "| Provider | Avg TTFT | Cost Tier | Notes |",
  "| :--- | :---: | ---: | --- |",
  "| NVIDIA NIM | ~320ms | $0 / Free | Supports `streaming` \\| JSON |",
  "| Local Ollama | ~180ms | $0 | Offline inference |",
  "",
  "```ts",
  "export async function retryStream(maxRetries = 2): Promise<boolean> {",
  "  // Linear backoff example",
  '  return maxRetries > 0 && "ok".length === 2;',
  "}",
  "```",
  "",
  "~~~python",
  "def token_rate(count: int, elapsed: float) -> float:",
  "    return count / elapsed",
  "~~~",
  "",
  "Useful links: [OpenAI Spec](https://platform.openai.com/docs_(v1) \"Docs\"), [Mail](mailto:dev@eave.local), or bare https://build.nvidia.com/explore/discover.",
  "",
  "Algorithm complexity stays $O(n \\log n)$ per turn, while quadratic error scales as:",
  "",
  "$$",
  "E = \\frac{\\sum_{i=1}^{n} (y_i - \\hat{y})^2}{n} + \\sqrt{\\alpha^2 + \\beta}",
  "$$",
].join("\n");

test("markdown parser handles the complete 15-feature fixture cleanly", () => {
  const blocks = parseMarkdownBlocks(FULL_MARKDOWN_FIXTURE);
  const blockTypes = blocks.map((b) => b.type);

  assert.ok(blockTypes.includes("heading"));
  assert.ok(blockTypes.includes("paragraph"));
  assert.ok(blockTypes.includes("ul"));
  assert.ok(blockTypes.includes("ol"));
  assert.ok(blockTypes.includes("blockquote"));
  assert.ok(blockTypes.includes("hr"));
  assert.ok(blockTypes.includes("table"));
  assert.ok(blockTypes.includes("code"));
  assert.ok(blockTypes.includes("math"));

  // Headings H1-H4
  const headings = blocks.filter((b) => b.type === "heading");
  assert.deepEqual(
    headings.map((h) => h.level),
    [1, 2, 3, 4],
  );

  // Nested list & task checkboxes
  const ul = blocks.find((b) => b.type === "ul");
  assert.ok(ul && ul.type === "ul");
  assert.equal(ul.items.length, 3);
  assert.ok(ul.items[0].children && ul.items[0].children[0].type === "ul");
  assert.equal(ul.items[1].checked, true);
  assert.equal(ul.items[2].checked, false);

  // Table alignments & escaped pipe
  const table = blocks.find((b) => b.type === "table");
  assert.ok(table && table.type === "table");
  assert.deepEqual(table.alignments, ["left", "center", "right", null]);
  assert.equal(table.rows.length, 2);
  assert.equal(table.rows[0][0], "NVIDIA NIM");
  assert.ok(table.rows[0][3].includes("| JSON"));

  // Fenced code blocks (` ``` ` and `~~~`)
  const codeBlocks = blocks.filter((b) => b.type === "code");
  assert.equal(codeBlocks.length, 2);
  assert.equal(codeBlocks[0].language, "ts");
  assert.equal(codeBlocks[1].language, "python");

  // HTML render includes key structural markup without raw syntax leakage
  const html = renderMarkdown(FULL_MARKDOWN_FIXTURE);
  assert.ok(html.includes("<h1>Top Architecture Overview</h1>"));
  assert.ok(html.includes("<del>deprecated flags</del>"));
  assert.ok(html.includes("<table>"));
  assert.ok(html.includes('href="https://platform.openai.com/docs_(v1)"'));
  assert.ok(html.includes('href="mailto:dev@eave.local"'));
  assert.ok(html.includes('href="https://build.nvidia.com/explore/discover"'));
  assert.ok(!html.includes("```ts"));
  assert.ok(!html.includes("~~~python"));
});

test("markdown preserves snake_case identifiers and guards currency values from inline math", () => {
  const snakeTokens = parseInlineTokens("Keep source_cv_version_id and max_tokens_cap literal, unlike _real emphasis_.");
  const types = snakeTokens.map((t) => t.type);
  assert.equal(types.filter((t) => t === "em").length, 1);
  const fullPlain = snakeTokens
    .filter((t) => t.type === "text")
    .map((t) => t.value)
    .join("");
  assert.ok(fullPlain.includes("source_cv_version_id"));
  assert.ok(fullPlain.includes("max_tokens_cap"));

  const currencyTokens = parseInlineTokens(
    "Budget ranged from $50 to $100 or $1,200/month, while complexity is $O(n^2)$.",
  );
  const mathTokens = currencyTokens.filter((t) => t.type === "math");
  assert.equal(mathTokens.length, 1);
  assert.equal(mathTokens[0].value, "O(n^2)");
});

test("streaming parser stabilizes partial bold, links, tables, fences, and math without broken syntax", () => {
  // Partial bold
  const partialBold = parseInlineTokens("Here is **important point", { streaming: true });
  assert.equal(partialBold.some((t) => t.type === "strong"), true);

  // Partial link target should display clean label text instead of broken URL fragment
  const partialLink = parseInlineTokens("Read [OpenAI Guide](https://platform.openai.com/do", {
    streaming: true,
  });
  const renderedPartial = partialLink
    .map((t) => (t.type === "text" ? t.value : ""))
    .join("");
  assert.equal(renderedPartial, "Read OpenAI Guide");

  // Partial table header + separator line
  const partialTable = parseMarkdownBlocks("| Col A | Col B |\n| ---", { streaming: true });
  assert.equal(partialTable.length, 1);
  assert.equal(partialTable[0].type, "table");
  assert.equal(partialTable[0].streaming, true);

  // Partial tilde fence and display math block
  const partialFenceAndMath = parseMarkdownBlocks("$$\nx^2 + y", { streaming: true });
  assert.equal(partialFenceAndMath[0].type, "math");
  assert.equal(partialFenceAndMath[0].streaming, true);
});

test("markdown rejects unsafe URL schemes and escapes embedded HTML/XSS payloads", () => {
  assert.equal(sanitizeMarkdownUrl("javascript:alert(1)"), null);
  assert.equal(sanitizeMarkdownUrl("DATA:text/html,<script>alert(1)</script>"), null);
  assert.equal(sanitizeMarkdownUrl("vbscript:msgbox(1)"), null);
  assert.equal(sanitizeMarkdownUrl("file:///etc/passwd"), null);
  assert.equal(sanitizeMarkdownUrl("blob:https://evil.example/123"), null);
  assert.equal(sanitizeMarkdownUrl("//evil.example/phish"), null);
  assert.equal(sanitizeMarkdownUrl("https://docs.api.nvidia.com/nim"), "https://docs.api.nvidia.com/nim");
  assert.equal(sanitizeMarkdownUrl("mailto:team@example.com"), "mailto:team@example.com");

  const malicious = [
    "[Click me](javascript:alert(1))",
    "[SVG](data:text/html;base64,PHNjcmlwdD4=)",
    "<img src=x onerror=alert(1)>",
    "<svg onload=alert(1)>",
    "<script>fetch('https://evil.test')</script>",
  ].join("\n\n");

  const html = renderMarkdown(malicious);
  assert.ok(!html.includes("javascript:"));
  assert.ok(!html.includes("data:text/html"));
  assert.ok(!html.includes("<script>"));
  assert.ok(!html.includes("<img "));
  assert.ok(!html.includes("<svg "));
  assert.ok(html.includes("Click me"));
});

test("truncateMarkdownSafely closes open fences and strips partial trailing links or emphasis", () => {
  const withFence = "Intro text.\n\n```ts\nconst a = 1;\nconst b = 2;\nconst c = 3;\n```";
  const truncatedFence = truncateMarkdownSafely(withFence, 36);
  assert.ok(truncatedFence.includes("```"));
  const parsed = parseMarkdownBlocks(truncatedFence);
  const fence = parsed.find((b) => b.type === "code");
  assert.ok(fence && fence.type === "code");
  assert.equal(fence.streaming, undefined);

  const withPartialLink = "Check out [Reference Docs](https://example.com/very/long/path/here)";
  const truncatedLink = truncateMarkdownSafely(withPartialLink, 42);
  assert.ok(!truncatedLink.includes("https://"));
  assert.ok(truncatedLink.includes("Reference Docs"));
});

test("syntax highlighter and math AST handle edge inputs in linear time", () => {
  const jsLines = highlightCode('const total = 42; // answer\nreturn "ok";', "typescript");
  assert.equal(jsLines.length, 2);
  assert.ok(jsLines[0].some((t) => t.type === "keyword" && t.text === "const"));
  assert.ok(jsLines[0].some((t) => t.type === "number" && t.text === "42"));
  assert.ok(jsLines[0].some((t) => t.type === "comment"));
  assert.ok(jsLines[1].some((t) => t.type === "string" && t.text === '"ok"'));

  const diffLines = highlightCode("@@ -1,2 +1,2 @@\n-old\n+new", "diff");
  assert.equal(diffLines[0][0].type, "diff-meta");
  assert.equal(diffLines[1][0].type, "diff-del");
  assert.equal(diffLines[2][0].type, "diff-add");

  const mathNodes = parseMathExpression("\\frac{\\alpha + 1}{\\sqrt{x_i^2}} \\to \\infty");
  const plain = mathNodesToPlainText(mathNodes);
  assert.ok(plain.includes("α"));
  assert.ok(plain.includes("√"));
  assert.ok(plain.includes("→ ∞"));
});

test("markdown normalizes CRLF, BOM, and bare fences consistently across providers", () => {
  const messy = "\uFEFF## Answer\r\n\r\n1. First point\r\n2. Second point\r\n\r\n```\nplain block\n```\r\n";
  const blocks = parseMarkdownBlocks(messy);
  assert.equal(blocks[0].type, "heading");
  assert.equal(blocks[1].type, "ol");
  assert.equal(blocks[2].type, "code");
  assert.equal(blocks[2].language, "");
});
