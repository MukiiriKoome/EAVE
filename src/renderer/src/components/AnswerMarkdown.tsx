import { Check, Copy } from "lucide-react";
import { type CSSProperties, Fragment, type MouseEvent, useMemo, useState } from "react";
import { copyTextToClipboard } from "../lib/clipboard";
import { type CodeTokenType, highlightCode } from "../lib/codeHighlight";
import { type MathNode, mathNodesToPlainText, parseMathExpression } from "../lib/mathFormat";
import {
  type InlineToken,
  type MarkdownBlock,
  type MarkdownListItem,
  parseInlineTokens,
  parseMarkdownBlocks,
} from "../lib/md";

export type AnswerMarkdownSurface = "conversation" | "overlay" | "compact";

interface AnswerMarkdownProps {
  content: string;
  streaming?: boolean;
  compact?: boolean;
  surface?: AnswerMarkdownSurface;
  className?: string;
  style?: CSSProperties;
}

const TOKEN_CLASS: Record<CodeTokenType, string> = {
  plain: "",
  keyword: "md-tok-keyword",
  string: "md-tok-string",
  comment: "md-tok-comment",
  number: "md-tok-number",
  type: "md-tok-type",
  function: "md-tok-function",
  operator: "md-tok-operator",
  punctuation: "md-tok-punct",
  property: "md-tok-property",
  variable: "md-tok-variable",
  "diff-add": "md-tok-diff-add",
  "diff-del": "md-tok-diff-del",
  "diff-meta": "md-tok-diff-meta",
};

function handleExternalLink(event: MouseEvent<HTMLAnchorElement>, url: string): void {
  event.preventDefault();
  event.stopPropagation();
  const openExternal = (
    window as unknown as {
      eave?: { app?: { openExternal?: (u: string) => Promise<boolean> | void } };
    }
  ).eave?.app?.openExternal;
  if (typeof openExternal === "function") {
    void openExternal(url);
  }
}

export function AnswerMarkdown({
  content,
  streaming = false,
  compact = false,
  surface,
  className = "",
  style,
}: AnswerMarkdownProps): JSX.Element {
  const blocks = useMemo(
    () => parseMarkdownBlocks(content, { streaming }),
    [content, streaming],
  );

  const resolvedSurface: AnswerMarkdownSurface =
    surface ?? (compact ? "compact" : "conversation");

  const surfaceClass =
    resolvedSurface === "compact"
      ? "answer-body-compact"
      : resolvedSurface === "overlay"
        ? "answer-body-overlay"
        : "";

  return (
    <div
      className={`answer-body min-w-0 max-w-full ${surfaceClass} ${className}`.trim()}
      style={style}
    >
      <BlockSequence blocks={blocks} streaming={streaming} keyPrefix="root" />
    </div>
  );
}

function BlockSequence({
  blocks,
  streaming,
  keyPrefix,
}: {
  blocks: MarkdownBlock[];
  streaming: boolean;
  keyPrefix: string;
}): JSX.Element {
  return (
    <>
      {blocks.map((block, idx) => {
        const key = `${keyPrefix}-${idx}`;
        switch (block.type) {
          case "heading": {
            const Tag = (`h${block.level}`) as "h1" | "h2" | "h3" | "h4" | "h5" | "h6";
            return (
              <Tag key={key}>
                <InlineContent text={block.text} streaming={streaming} />
              </Tag>
            );
          }

          case "paragraph":
            return (
              <p key={key}>
                <InlineContent text={block.text} streaming={streaming} />
              </p>
            );

          case "ul":
            return (
              <ul
                key={key}
                className={
                  block.items.every((it) => it.checked !== undefined) ? "md-task-list" : undefined
                }
              >
                {block.items.map((item, j) => (
                  <ListItemView
                    key={j}
                    item={item}
                    streaming={streaming}
                    keyPrefix={`${key}-ul-${j}`}
                  />
                ))}
              </ul>
            );

          case "ol":
            return (
              <ol key={key} start={block.start && block.start > 1 ? block.start : undefined}>
                {block.items.map((item, j) => (
                  <ListItemView
                    key={j}
                    item={item}
                    streaming={streaming}
                    keyPrefix={`${key}-ol-${j}`}
                  />
                ))}
              </ol>
            );

          case "blockquote":
            return (
              <blockquote key={key} className="md-blockquote">
                <BlockSequence
                  blocks={block.blocks}
                  streaming={streaming}
                  keyPrefix={`${key}-bq`}
                />
              </blockquote>
            );

          case "hr":
            return <hr key={key} className="md-hr" />;

          case "math": {
            const parsed = parseMathExpression(block.expression);
            return (
              <div
                key={key}
                className="md-math-block"
                role="math"
                aria-label={mathNodesToPlainText(parsed)}
              >
                <MathNodes nodes={parsed} />
              </div>
            );
          }

          case "table":
            return (
              <div key={key} className="md-table-wrap" tabIndex={0}>
                <table className="md-table">
                  <thead>
                    <tr>
                      {block.headers.map((header, colIdx) => (
                        <th
                          key={colIdx}
                          style={
                            block.alignments[colIdx]
                              ? { textAlign: block.alignments[colIdx] ?? undefined }
                              : undefined
                          }
                        >
                          <InlineContent text={header} streaming={streaming} />
                        </th>
                      ))}
                    </tr>
                  </thead>
                  {block.rows.length > 0 && (
                    <tbody>
                      {block.rows.map((row, rowIdx) => (
                        <tr key={rowIdx}>
                          {block.headers.map((_, colIdx) => (
                            <td
                              key={colIdx}
                              style={
                                block.alignments[colIdx]
                                  ? { textAlign: block.alignments[colIdx] ?? undefined }
                                  : undefined
                              }
                            >
                              <InlineContent text={row[colIdx] ?? ""} streaming={streaming} />
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  )}
                </table>
              </div>
            );

          case "code":
            return (
              <CodeBlock
                key={key}
                language={block.language}
                code={block.code}
                streaming={Boolean(block.streaming)}
              />
            );
        }
      })}
    </>
  );
}

function ListItemView({
  item,
  streaming,
  keyPrefix,
}: {
  item: MarkdownListItem;
  streaming: boolean;
  keyPrefix: string;
}): JSX.Element {
  const isTask = item.checked !== undefined;
  return (
    <li className={isTask ? "md-task-item" : undefined}>
      {isTask && (
        <input
          type="checkbox"
          checked={Boolean(item.checked)}
          readOnly
          tabIndex={-1}
          aria-label={item.checked ? "Completed task" : "Incomplete task"}
          className="md-task-checkbox"
        />
      )}
      <span>
        <InlineContent text={item.text} streaming={streaming} />
      </span>
      {item.children && item.children.length > 0 && (
        <BlockSequence blocks={item.children} streaming={streaming} keyPrefix={keyPrefix} />
      )}
    </li>
  );
}

function CodeBlock({
  language,
  code,
  streaming,
}: {
  language: string;
  code: string;
  streaming: boolean;
}): JSX.Element {
  const [copied, setCopied] = useState(false);

  const lines = useMemo(() => highlightCode(code, language), [code, language]);

  const handleCopy = async (): Promise<void> => {
    const ok = await copyTextToClipboard(code);
    if (ok) {
      setCopied(true);
      setTimeout(() => setCopied(false), 1400);
    }
  };

  return (
    <div className="md-code-block group relative my-3 min-w-0 max-w-full overflow-hidden rounded-[var(--radius-md)] border border-line-default bg-bg-surface shadow-surface">
      <div className="flex items-center justify-between border-b border-line-subtle bg-bg-elevated/70 px-3 py-1.5">
        <span className="font-mono text-[10.5px] tracking-wide text-ink-muted">
          {language || "code"}
          {streaming ? " · writing…" : ""}
        </span>
        <button
          type="button"
          onClick={() => {
            void handleCopy();
          }}
          className="inline-flex items-center gap-1 rounded-[var(--radius-sm)] px-1.5 py-0.5 text-[10.5px] text-ink-muted transition-colors hover:bg-bg-hover hover:text-ink-primary"
          aria-label="Copy code block"
        >
          {copied ? (
            <>
              <Check size={11} className="text-state-success" />
              <span className="text-state-success">Copied</span>
            </>
          ) : (
            <>
              <Copy size={11} />
              <span>Copy</span>
            </>
          )}
        </button>
      </div>
      <pre className="md-code-pre" tabIndex={0}>
        <code>
          {lines.map((lineTokens, lineIdx) => (
            <span key={lineIdx} className="md-code-line">
              {lineTokens.length === 0 ? (
                "\n"
              ) : (
                <>
                  {lineTokens.map((tok, tokIdx) => {
                    const cls = TOKEN_CLASS[tok.type];
                    return cls ? (
                      <span key={tokIdx} className={cls}>
                        {tok.text}
                      </span>
                    ) : (
                      <Fragment key={tokIdx}>{tok.text}</Fragment>
                    );
                  })}
                  {lineIdx < lines.length - 1 ? "\n" : ""}
                </>
              )}
            </span>
          ))}
        </code>
      </pre>
    </div>
  );
}

function MathNodes({ nodes }: { nodes: MathNode[] }): JSX.Element {
  return (
    <>
      {nodes.map((node, idx) => {
        switch (node.type) {
          case "text":
            return <Fragment key={idx}>{node.value}</Fragment>;
          case "frac":
            return (
              <span key={idx} className="md-math-frac">
                <span className="md-math-num">
                  <MathNodes nodes={node.num} />
                </span>
                <span className="md-math-den">
                  <MathNodes nodes={node.den} />
                </span>
              </span>
            );
          case "sqrt":
            return (
              <span key={idx} className="md-math-sqrt">
                <span className="md-math-rad" aria-hidden="true">
                  √
                </span>
                <span className="md-math-radicand">
                  <MathNodes nodes={node.inner} />
                </span>
              </span>
            );
          case "sup":
            return (
              <span key={idx} className="md-math-scripted">
                {node.base && <MathNodes nodes={[node.base]} />}
                <sup>
                  <MathNodes nodes={node.exp} />
                </sup>
              </span>
            );
          case "sub":
            return (
              <span key={idx} className="md-math-scripted">
                {node.base && <MathNodes nodes={[node.base]} />}
                <sub>
                  <MathNodes nodes={node.sub} />
                </sub>
              </span>
            );
        }
      })}
    </>
  );
}

function InlineTokenList({ tokens }: { tokens: InlineToken[] }): JSX.Element {
  return (
    <>
      {tokens.map((tok, idx) => {
        switch (tok.type) {
          case "text":
            return <Fragment key={idx}>{tok.value}</Fragment>;
          case "break":
            return <br key={idx} />;
          case "code":
            return <code key={idx}>{tok.value}</code>;
          case "strong":
            return (
              <strong key={idx}>
                <InlineTokenList tokens={tok.children} />
              </strong>
            );
          case "em":
            return (
              <em key={idx}>
                <InlineTokenList tokens={tok.children} />
              </em>
            );
          case "strong_em":
            return (
              <strong key={idx}>
                <em>
                  <InlineTokenList tokens={tok.children} />
                </em>
              </strong>
            );
          case "del":
            return (
              <del key={idx} className="md-del">
                <InlineTokenList tokens={tok.children} />
              </del>
            );
          case "link":
            return (
              <a
                key={idx}
                href={tok.url}
                target="_blank"
                rel="noopener noreferrer"
                onClick={(e) => handleExternalLink(e, tok.url)}
                className="md-link"
                title={tok.url}
              >
                <InlineTokenList tokens={tok.text} />
              </a>
            );
          case "math": {
            const parsed = parseMathExpression(tok.value);
            return (
              <span
                key={idx}
                className={tok.display ? "md-math-block" : "md-math-inline"}
                role="math"
                aria-label={mathNodesToPlainText(parsed)}
              >
                <MathNodes nodes={parsed} />
              </span>
            );
          }
        }
      })}
    </>
  );
}

function InlineContent({
  text,
  streaming,
}: {
  text: string;
  streaming: boolean;
}): JSX.Element {
  const tokens = useMemo(() => parseInlineTokens(text, { streaming }), [text, streaming]);
  return <InlineTokenList tokens={tokens} />;
}
