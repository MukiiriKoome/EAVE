import { Fragment, useState, type CSSProperties } from "react";
import { parseInlineTokens, parseMarkdownBlocks } from "../lib/md";
import { copyTextToClipboard } from "../lib/clipboard";
import { feedback } from "../lib/feedbackService";
import { Check, Copy, ICON_STROKE } from "./icons";
import { FOCUS_RING } from "./ui";

interface Props {
  content: string;
  streaming?: boolean;
  className?: string;
  style?: CSSProperties;
  /** Compact mode for previous answers or tight overlay cards. */
  compact?: boolean;
}

/**
 * Pure-React Markdown renderer for suggested answers.
 * Renders headings, paragraphs, lists, inline code/bold/italics, polished
 * code blocks with a working Copy action, and an optional inline streaming caret.
 */
export function AnswerMarkdown({
  content,
  streaming = false,
  className = "",
  style,
  compact = false,
}: Props): JSX.Element {
  const blocks = parseMarkdownBlocks(content);
  const lastIdx = blocks.length - 1;

  return (
    <div
      className={`answer-body ${compact ? "answer-body-compact" : ""} ${className}`}
      style={style}
    >
      {blocks.map((block, idx) => {
        const showCaret = streaming && idx === lastIdx;

        if (block.type === "heading") {
          const Tag = `h${block.level}` as "h1" | "h2" | "h3";
          return (
            <Tag key={idx}>
              <InlineContent text={block.text} />
              {showCaret && <StreamingCaret />}
            </Tag>
          );
        }

        if (block.type === "paragraph") {
          return (
            <p key={idx}>
              <InlineContent text={block.text} />
              {showCaret && <StreamingCaret />}
            </p>
          );
        }

        if (block.type === "ul") {
          return (
            <ul key={idx}>
              {block.items.map((item, li) => (
                <li key={li}>
                  <InlineContent text={item} />
                  {showCaret && li === block.items.length - 1 && <StreamingCaret />}
                </li>
              ))}
            </ul>
          );
        }

        if (block.type === "ol") {
          return (
            <ol key={idx}>
              {block.items.map((item, li) => (
                <li key={li}>
                  <InlineContent text={item} />
                  {showCaret && li === block.items.length - 1 && <StreamingCaret />}
                </li>
              ))}
            </ol>
          );
        }

        return (
          <CodeBlock
            key={idx}
            language={block.language}
            code={block.code}
            streaming={showCaret || Boolean(block.streaming && streaming)}
            compact={compact}
          />
        );
      })}
    </div>
  );
}

function InlineContent({ text }: { text: string }): JSX.Element {
  const tokens = parseInlineTokens(text);
  return (
    <>
      {tokens.map((tok, i) => {
        if (tok.type === "code") return <InlineCode key={i}>{tok.value}</InlineCode>;
        if (tok.type === "strong") return <strong key={i}>{tok.value}</strong>;
        if (tok.type === "em") return <em key={i}>{tok.value}</em>;
        return <Fragment key={i}>{tok.value}</Fragment>;
      })}
    </>
  );
}

function InlineCode({ children }: { children: React.ReactNode }): JSX.Element {
  return (
    <code className="font-mono font-caption2 text-ink-primary bg-bg-elevated border border-line-subtle px-[0.35em] py-[0.1em] rounded-[4px]">
      {children}
    </code>
  );
}

function StreamingCaret(): JSX.Element {
  return (
    <span
      className="animate-caret ml-1 inline-block h-[14px] w-[5.5px] translate-y-[2px] rounded-[1px] bg-accent align-baseline"
      aria-hidden="true"
    />
  );
}

function CodeBlock({
  language,
  code,
  streaming,
  compact = false,
}: {
  language: string;
  code: string;
  streaming: boolean;
  compact?: boolean;
}): JSX.Element {
  const [copied, setCopied] = useState(false);

  const handleCopy = async (): Promise<void> => {
    if (!code) return;
    const ok = await copyTextToClipboard(code);
    if (ok) {
      setCopied(true);
      feedback.success("Code copied", "clipboard:code");
      setTimeout(() => setCopied(false), 1800);
    } else {
      feedback.error("Couldn't copy code to clipboard. Try again.", "clipboard:error");
    }
  };

  return (
    <div className={`my-3 overflow-hidden rounded-[10px] border border-line bg-bg-surface ${compact ? "font-caption1" : ""}`}>
      <div className="flex items-center justify-between gap-2 border-b border-line-subtle bg-bg-subtle px-3 py-1.5">
        <span className="font-mono font-caption2 font-medium text-ink-muted">
          {language || "code"}
        </span>
        <button
          type="button"
          onClick={() => void handleCopy()}
          disabled={!code}
          aria-label={`Copy ${language || "code"} snippet`}
          className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 font-caption2 font-medium transition-colors disabled:opacity-40 ${FOCUS_RING} ${
            copied
              ? "text-state-success"
              : "text-ink-secondary hover:bg-bg-hover hover:text-ink-primary"
          }`}
        >
          {copied ? (
            <>
              <Check size={12} strokeWidth={2} aria-hidden="true" />
              <span>Copied</span>
            </>
          ) : (
            <>
              <Copy size={12} strokeWidth={ICON_STROKE} aria-hidden="true" />
              <span>Copy</span>
            </>
          )}
        </button>
      </div>
      <pre className={`!m-0 !rounded-none !border-0 !bg-transparent px-3.5 py-3 ${compact ? "font-caption2" : ""}`}>
        <code>
          {code}
          {streaming && <StreamingCaret />}
        </code>
      </pre>
    </div>
  );
}