import { spawn } from "node:child_process";
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { inflateRawSync, inflateSync } from "node:zlib";

const MAX_PDF_STREAM_UNCOMPRESSED = 25 * 1024 * 1024;
const PDFTOTEXT_TIMEOUT_MS = 3_000;
const MAX_PDFTOTEXT_BYTES = 10 * 1024 * 1024;

export class EncryptedPdfError extends Error {
  constructor(message = "This PDF is encrypted or password-protected and cannot be read automatically.") {
    super(message);
    this.name = "EncryptedPdfError";
  }
}

export class MalformedPdfError extends Error {
  constructor(message = "Malformed PDF file.") {
    super(message);
    this.name = "MalformedPdfError";
  }
}

interface PdfExtractInternalResult {
  text: string;
  pageCount: number;
  isLikelyScanned: boolean;
  ocrUsed?: boolean;
}

type ToUnicodeMap = Map<number, string>;

function decodeHexToCodeUnitString(hex: string, unicodeMap: ToUnicodeMap): string {
  const clean = hex.replace(/\s+/g, "");
  if (!clean) return "";

  // Check if 4-hex-digit (2-byte) CMap keys exist or odd length
  const useTwoBytes =
    clean.length >= 4 &&
    clean.length % 4 === 0 &&
    Array.from({ length: clean.length / 4 }, (_, idx) =>
      Number.parseInt(clean.slice(idx * 4, idx * 4 + 4), 16),
    ).some((code) => unicodeMap.has(code));

  if (useTwoBytes) {
    let out = "";
    for (let i = 0; i < clean.length; i += 4) {
      const code = Number.parseInt(clean.slice(i, i + 4), 16);
      out += unicodeMap.get(code) ?? (code >= 32 && code < 0xffff ? String.fromCharCode(code) : "");
    }
    return out;
  }

  let out = "";
  for (let i = 0; i < clean.length; i += 2) {
    const byteHex = clean.slice(i, i + 2).padEnd(2, "0");
    const code = Number.parseInt(byteHex, 16);
    if (unicodeMap.has(code)) {
      out += unicodeMap.get(code)!;
    } else if (code >= 32 || code === 9 || code === 10) {
      out += String.fromCharCode(code);
    }
  }
  return out;
}

function decodeHexTargetUtf16Be(hex: string): string {
  const clean = hex.replace(/\s+/g, "");
  if (!clean) return "";
  if (clean.length <= 2) {
    const cp = Number.parseInt(clean, 16);
    return Number.isFinite(cp) ? String.fromCharCode(cp) : "";
  }
  let out = "";
  for (let i = 0; i + 3 < clean.length; i += 4) {
    const unit = Number.parseInt(clean.slice(i, i + 4), 16);
    if (Number.isFinite(unit) && unit > 0) {
      out += String.fromCharCode(unit);
    }
  }
  return out;
}

function parseToUnicodeCMap(content: string, target: ToUnicodeMap): void {
  const bfCharBlocks = content.matchAll(/beginbfchar([\s\S]*?)endbfchar/g);
  for (const block of bfCharBlocks) {
    const pairs = block[1].matchAll(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>/g);
    for (const pair of pairs) {
      const src = Number.parseInt(pair[1], 16);
      const dst = decodeHexTargetUtf16Be(pair[2]);
      if (Number.isFinite(src) && dst) {
        target.set(src, dst);
      }
    }
  }

  const bfRangeBlocks = content.matchAll(/beginbfrange([\s\S]*?)endbfrange/g);
  for (const block of bfRangeBlocks) {
    const lines = block[1].split(/\r?\n/);
    for (const line of lines) {
      const simple = line.match(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>/);
      if (simple) {
        const start = Number.parseInt(simple[1], 16);
        const end = Number.parseInt(simple[2], 16);
        const dstCode = Number.parseInt(simple[3], 16);
        const span = Math.min(256, Math.max(0, end - start));
        for (let c = 0; c <= span; c++) {
          target.set(start + c, String.fromCharCode(dstCode + c));
        }
      }
    }
  }
}

function decodePdfLiteralString(raw: string): string {
  let out = "";
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (ch !== "\\") {
      out += ch;
      continue;
    }
    i += 1;
    if (i >= raw.length) break;
    const esc = raw[i];
    if (esc === "n") out += "\n";
    else if (esc === "r") out += "\r";
    else if (esc === "t") out += "\t";
    else if (esc === "b") out += "\b";
    else if (esc === "f") out += "\f";
    else if (esc === "(" || esc === ")" || esc === "\\") out += esc;
    else if (esc >= "0" && esc <= "7") {
      let oct = esc;
      for (let j = 0; j < 2 && i + 1 < raw.length; j++) {
        const next = raw[i + 1];
        if (next >= "0" && next <= "7") {
          oct += next;
          i += 1;
        } else {
          break;
        }
      }
      const code = Number.parseInt(oct, 8);
      if (code >= 32 || code === 9 || code === 10) {
        out += String.fromCharCode(code);
      }
    } else if (esc === "\r" || esc === "\n") {
      if (esc === "\r" && raw[i + 1] === "\n") i += 1;
    } else {
      out += esc;
    }
  }
  return out;
}

function extractTextFromContentStream(streamText: string, unicodeMap: ToUnicodeMap): string {
  const chunks: string[] = [];
  const btBlocks = streamText.match(/BT[\s\S]*?ET/g);
  const scope = btBlocks && btBlocks.length > 0 ? btBlocks.join("\n") : streamText;

  let i = 0;
  let currentLine = "";

  const flushLine = (): void => {
    const trimmed = currentLine.trim();
    if (trimmed) chunks.push(trimmed);
    currentLine = "";
  };

  while (i < scope.length) {
    const ch = scope[i];

    // Skip comments
    if (ch === "%") {
      while (i < scope.length && scope[i] !== "\n" && scope[i] !== "\r") i++;
      continue;
    }

    // Literal string (...)
    if (ch === "(") {
      let depth = 1;
      let raw = "";
      i++;
      while (i < scope.length && depth > 0) {
        const c = scope[i];
        if (c === "\\") {
          raw += c;
          if (i + 1 < scope.length) {
            raw += scope[i + 1];
            i += 2;
            continue;
          }
        } else if (c === "(") {
          depth += 1;
        } else if (c === ")") {
          depth -= 1;
          if (depth === 0) {
            i++;
            break;
          }
        }
        raw += c;
        i++;
      }
      const decoded = decodePdfLiteralString(raw);
      // Peek ahead for operator
      let k = i;
      while (k < scope.length && /\s/.test(scope[k])) k++;
      const op2 = scope.slice(k, k + 2);
      if (op2 === "Tj" || scope[k] === "'" || scope[k] === '"') {
        currentLine += decoded;
        if (scope[k] === "'" || scope[k] === '"') flushLine();
      } else {
        currentLine += decoded;
      }
      continue;
    }

    // Hex string <...>
    if (ch === "<" && scope[i + 1] !== "<") {
      const close = scope.indexOf(">", i + 1);
      if (close > i) {
        const hex = scope.slice(i + 1, close);
        currentLine += decodeHexToCodeUnitString(hex, unicodeMap);
        i = close + 1;
        continue;
      }
    }

    // Array [...] TJ
    if (ch === "[") {
      let end = i + 1;
      let buf = "";
      while (end < scope.length && scope[end] !== "]") {
        if (scope[end] === "(") {
          let depth = 1;
          let raw = "";
          end++;
          while (end < scope.length && depth > 0) {
            const c = scope[end];
            if (c === "\\") {
              raw += c;
              if (end + 1 < scope.length) {
                raw += scope[end + 1];
                end += 2;
                continue;
              }
            } else if (c === "(") depth += 1;
            else if (c === ")") {
              depth -= 1;
              if (depth === 0) {
                end++;
                break;
              }
            }
            raw += c;
            end++;
          }
          buf += decodePdfLiteralString(raw);
          continue;
        }
        if (scope[end] === "<" && scope[end + 1] !== "<") {
          const close = scope.indexOf(">", end + 1);
          if (close > end) {
            buf += decodeHexToCodeUnitString(scope.slice(end + 1, close), unicodeMap);
            end = close + 1;
            continue;
          }
        }
        // Large negative kerning offset indicates word spacing
        if (scope[end] === "-" || (scope[end] >= "0" && scope[end] <= "9")) {
          const numMatch = scope.slice(end).match(/^-?\d+(?:\.\d+)?/);
          if (numMatch) {
            const val = Number.parseFloat(numMatch[0]);
            if (val <= -120 && buf && !buf.endsWith(" ")) {
              buf += " ";
            }
            end += numMatch[0].length;
            continue;
          }
        }
        end++;
      }
      i = end + 1;
      let k = i;
      while (k < scope.length && /\s/.test(scope[k])) k++;
      if (scope.slice(k, k + 2) === "TJ" || scope.slice(k, k + 2) === "Tj") {
        currentLine += buf;
        i = k + 2;
      }
      continue;
    }

    // Line positioning operators Td, TD, T*, Tm trigger line breaks
    if (
      (scope.startsWith("Td", i) ||
        scope.startsWith("TD", i) ||
        scope.startsWith("T*", i) ||
        scope.startsWith("Tm", i)) &&
      (i === 0 || /[\s\d)\]>]/.test(scope[i - 1])) &&
      (i + 2 >= scope.length || /[\s[(<]/.test(scope[i + 2]))
    ) {
      flushLine();
      i += 2;
      continue;
    }

    i++;
  }

  flushLine();
  return chunks.join("\n");
}

function decompressPdfStream(rawStream: Buffer, isFlate: boolean): string {
  if (!isFlate) {
    return rawStream.toString("latin1");
  }
  try {
    return inflateSync(rawStream, { maxOutputLength: MAX_PDF_STREAM_UNCOMPRESSED }).toString("latin1");
  } catch {
    try {
      return inflateRawSync(rawStream, { maxOutputLength: MAX_PDF_STREAM_UNCOMPRESSED }).toString(
        "latin1",
      );
    } catch {
      return "";
    }
  }
}

function tryPdftotextFallback(buffer: Buffer): Promise<string | null> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (val: string | null): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(val);
    };

    let child;
    try {
      child = spawn("pdftotext", ["-enc", "UTF-8", "-layout", "-", "-"], {
        stdio: ["pipe", "pipe", "ignore"],
      });
    } catch {
      finish(null);
      return;
    }

    const chunks: Buffer[] = [];
    let totalBytes = 0;

    const timer = setTimeout(() => {
      try {
        child.kill("SIGKILL");
      } catch {
        // ignore
      }
      finish(null);
    }, PDFTOTEXT_TIMEOUT_MS);

    child.stdout.on("data", (chunk: Buffer) => {
      totalBytes += chunk.length;
      if (totalBytes <= MAX_PDFTOTEXT_BYTES) {
        chunks.push(chunk);
      }
    });

    child.on("error", () => finish(null));
    child.on("close", (code) => {
      if (code !== 0) {
        finish(null);
        return;
      }
      finish(Buffer.concat(chunks).toString("utf8").trim());
    });

    child.stdin.on("error", () => finish(null));
    child.stdin.end(buffer);
  });
}

function runCommandCapture(
  cmd: string,
  args: string[],
  timeoutMs: number,
  maxBytes = MAX_PDFTOTEXT_BYTES,
): Promise<{ ok: boolean; stdout: string }> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (ok: boolean, stdout: string): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ ok, stdout });
    };

    let child;
    try {
      child = spawn(cmd, args, { stdio: ["ignore", "pipe", "ignore"] });
    } catch {
      finish(false, "");
      return;
    }

    const chunks: Buffer[] = [];
    let totalBytes = 0;
    const timer = setTimeout(() => {
      try {
        child.kill("SIGKILL");
      } catch {
        // ignore
      }
      finish(false, "");
    }, timeoutMs);

    child.stdout.on("data", (chunk: Buffer) => {
      totalBytes += chunk.length;
      if (totalBytes <= maxBytes) chunks.push(chunk);
    });
    child.on("error", () => finish(false, ""));
    child.on("close", (code) => {
      finish(code === 0, Buffer.concat(chunks).toString("utf8"));
    });
  });
}

async function tryLocalOcrFallback(buffer: Buffer): Promise<string | null> {
  const workDir = mkdtempSync(join(tmpdir(), "eave-pdf-ocr-"));
  try {
    const pdfPath = join(workDir, "input.pdf");
    const pagePrefix = join(workDir, "page");
    writeFileSync(pdfPath, buffer);

    // Render up to first 6 pages via local poppler `pdftoppm` if installed.
    const rendered = await runCommandCapture(
      "pdftoppm",
      ["-png", "-r", "160", "-f", "1", "-l", "6", pdfPath, pagePrefix],
      8_000,
    );
    if (!rendered.ok) return null;

    const images = readdirSync(workDir)
      .filter((name) => /^page-\d+\.png$/i.test(name))
      .sort();
    if (images.length === 0) return null;

    const pageTexts: string[] = [];
    for (const img of images) {
      const ocr = await runCommandCapture("tesseract", [join(workDir, img), "stdout", "--psm", "6"], 7_000);
      if (!ocr.ok) {
        if (pageTexts.length === 0) return null;
        break;
      }
      const cleaned = ocr.stdout.trim();
      if (cleaned) pageTexts.push(cleaned);
    }

    const combined = pageTexts.join("\n\n").replace(/\r\n?/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
    return combined || null;
  } catch {
    return null;
  } finally {
    try {
      rmSync(workDir, { recursive: true, force: true });
    } catch {
      // Best-effort temp cleanup
    }
  }
}

/**
 * Extracts text locally from a PDF buffer using pure-Node PDF stream/CMap parsing
 * with optional local `pdftotext` and local `pdftoppm`+`tesseract` OCR fallbacks (no network calls).
 */
export async function extractPdfBuffer(buffer: Buffer): Promise<PdfExtractInternalResult> {
  const headerSlice = buffer.subarray(0, Math.min(buffer.length, 1024)).toString("latin1");
  if (!headerSlice.includes("%PDF-")) {
    throw new MalformedPdfError("Malformed PDF file (missing %PDF- header).");
  }

  const latinText = buffer.toString("latin1");

  // Detect encrypted PDFs upfront so the user receives a clear error
  if (/\/Encrypt\s+\d+\s+\d+\s+R\b|\/Encrypt\s*<</.test(latinText)) {
    throw new EncryptedPdfError();
  }

  const pageMatches = latinText.match(/\/Type\s*\/Page\b(?!s)/g);
  const pageCount = Math.max(1, pageMatches ? pageMatches.length : 1);

  const unicodeMap: ToUnicodeMap = new Map();
  const decodedStreams: string[] = [];

  const streamRegex = /<<([\s\S]*?)>>\s*stream\r?\n/g;
  let match: RegExpExecArray | null;
  while ((match = streamRegex.exec(latinText)) !== null) {
    const dict = match[1];
    const startIdx = match.index + match[0].length;
    const endIdx = latinText.indexOf("endstream", startIdx);
    if (endIdx < 0) break;

    let rawEnd = endIdx;
    if (rawEnd > startIdx && latinText[rawEnd - 1] === "\n") rawEnd -= 1;
    if (rawEnd > startIdx && latinText[rawEnd - 1] === "\r") rawEnd -= 1;

    const rawSlice = buffer.subarray(startIdx, rawEnd);
    const isFlate = /\/Filter\s*(?:\[[^\]]*)?\/FlateDecode\b/.test(dict);
    const textStream = decompressPdfStream(rawSlice, isFlate);
    if (textStream) {
      if (textStream.includes("beginbfchar") || textStream.includes("beginbfrange")) {
        parseToUnicodeCMap(textStream, unicodeMap);
      }
      decodedStreams.push(textStream);
    }
    streamRegex.lastIndex = endIdx + "endstream".length;
  }

  const pureChunks = decodedStreams
    .filter((s) => !s.includes("beginbfchar") || s.includes("BT"))
    .map((s) => extractTextFromContentStream(s, unicodeMap))
    .filter(Boolean);

  let text = pureChunks.join("\n").replace(/\n{3,}/g, "\n\n").trim();

  // If pure-Node stream parsing yielded very little readable text (e.g., object streams / compressed xref / custom fonts),
  // try local `pdftotext` binary if available in the environment.
  if (text.length < 60) {
    const fallbackText = await tryPdftotextFallback(buffer);
    if (fallbackText && fallbackText.length > text.length) {
      text = fallbackText.replace(/\r\n?/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
    }
  }

  const minExpectedChars = Math.max(40, pageCount * 25);
  let isLikelyScanned = text.replace(/\s+/g, "").length < minExpectedChars;
  let ocrUsed = false;

  if (isLikelyScanned) {
    const ocrText = await tryLocalOcrFallback(buffer);
    if (ocrText && ocrText.replace(/\s+/g, "").length > text.replace(/\s+/g, "").length) {
      text = ocrText;
      ocrUsed = true;
      isLikelyScanned = text.replace(/\s+/g, "").length < minExpectedChars;
    }
  }

  return {
    text,
    pageCount,
    isLikelyScanned,
    ocrUsed,
  };
}
