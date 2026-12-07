import { spawn } from "node:child_process";
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { inflateRawSync, inflateSync } from "node:zlib";
import { assessCvExtractionQuality } from "../../shared/cvImport";

const MAX_PDF_STREAM_UNCOMPRESSED = 25 * 1024 * 1024;
const PDFTOTEXT_TIMEOUT_MS = 3_500;
const MAX_PDFTOTEXT_BYTES = 10 * 1024 * 1024;
export const OCR_MAX_PAGES = 6;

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
  ocrMissingTools?: ("pdftoppm" | "tesseract")[];
  ocrPageLimitHit?: boolean;
  extractionEngine?: "pdf-streams" | "pdftotext" | "local-ocr";
}

type ToUnicodeMap = Map<number, string>;

interface FontDecodeTable {
  toUnicode: ToUnicodeMap;
  preferTwoBytes: boolean;
  hasToUnicode: boolean;
  differences: Map<number, string>;
}

interface PdfStreamObject {
  objId: number;
  dict: string;
  raw: Buffer;
  decoded: string;
}

interface PositionedRun {
  x: number;
  y: number;
  fontSize: number;
  text: string;
}

const ADOBE_GLYPH_MAP: Record<string, string> = {
  space: " ",
  exclam: "!",
  quotedbl: '"',
  numbersign: "#",
  dollar: "$",
  percent: "%",
  ampersand: "&",
  quotesingle: "'",
  quoteright: "'",
  quoteleft: "`",
  quotedblleft: '"',
  quotedblright: '"',
  parenleft: "(",
  parenright: ")",
  asterisk: "*",
  plus: "+",
  comma: ",",
  hyphen: "-",
  endash: "–",
  emdash: "—",
  minus: "-",
  period: ".",
  slash: "/",
  colon: ":",
  semicolon: ";",
  less: "<",
  equal: "=",
  greater: ">",
  question: "?",
  at: "@",
  bracketleft: "[",
  backslash: "\\",
  bracketright: "]",
  underscore: "_",
  bullet: "•",
  periodcentered: "·",
  fi: "fi",
  fl: "fl",
  ff: "ff",
  ffi: "ffi",
  ffl: "ffl",
  ellipsis: "...",
  trademark: "™",
  copyright: "©",
  registered: "®",
};

const WIN_1252_HIGH: Record<number, string> = {
  0x80: "€",
  0x82: "‚",
  0x83: "ƒ",
  0x84: "„",
  0x85: "...",
  0x86: "†",
  0x87: "‡",
  0x88: "^",
  0x89: "‰",
  0x8a: "Š",
  0x8b: "‹",
  0x8c: "Œ",
  0x8e: "Ž",
  0x91: "‘",
  0x92: "’",
  0x93: "“",
  0x94: "”",
  0x95: "•",
  0x96: "–",
  0x97: "—",
  0x98: "~",
  0x99: "™",
  0x9a: "š",
  0x9b: "›",
  0x9c: "œ",
  0x9e: "ž",
  0x9f: "Ÿ",
};

function decodeSingleByteFallback(code: number, differences?: Map<number, string>): string {
  if (differences?.has(code)) {
    return differences.get(code)!;
  }
  if (code === 0x09 || code === 0x0a) return String.fromCharCode(code);
  if (code === 0xa0) return " ";
  if (code >= 0x80 && code <= 0x9f) {
    return WIN_1252_HIGH[code] ?? "";
  }
  if ((code >= 32 && code <= 126) || (code >= 0xa1 && code <= 0xff)) {
    return String.fromCharCode(code);
  }
  return "";
}

function decodeHexTargetUtf16Be(hex: string): string {
  const clean = hex.replace(/\s+/g, "");
  if (!clean) return "";
  if (clean.length <= 2) {
    const cp = Number.parseInt(clean, 16);
    if (!Number.isFinite(cp) || cp === 0) return "";
    return decodeSingleByteFallback(cp);
  }
  const codeUnits: number[] = [];
  for (let i = 0; i + 3 < clean.length; i += 4) {
    const unit = Number.parseInt(clean.slice(i, i + 4), 16);
    if (Number.isFinite(unit) && unit > 0) {
      codeUnits.push(unit);
    }
  }
  return String.fromCharCode(...codeUnits);
}

function parseToUnicodeCMap(
  content: string,
): { unicodeMap: ToUnicodeMap; preferTwoBytes: boolean } {
  const unicodeMap: ToUnicodeMap = new Map();
  let preferTwoBytes = false;

  const csBlock = content.match(/begincodespacerange([\s\S]*?)endcodespacerange/);
  if (csBlock && /<[0-9a-fA-F]{4}>\s*<[0-9a-fA-F]{4}>/.test(csBlock[1])) {
    preferTwoBytes = true;
  }

  const bfCharBlocks = content.matchAll(/beginbfchar([\s\S]*?)endbfchar/g);
  for (const block of bfCharBlocks) {
    const pairs = block[1].matchAll(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>/g);
    for (const pair of pairs) {
      if (pair[1].length >= 4) preferTwoBytes = true;
      const src = Number.parseInt(pair[1], 16);
      const dst = decodeHexTargetUtf16Be(pair[2]);
      if (Number.isFinite(src) && dst) {
        unicodeMap.set(src, dst);
      }
    }
  }

  const bfRangeBlocks = content.matchAll(/beginbfrange([\s\S]*?)endbfrange/g);
  for (const block of bfRangeBlocks) {
    const body = block[1];
    // Handle both `<start> <end> <dest>` and `<start> <end> [<dest1> <dest2> ...]`
    const entryRegex =
      /<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>\s*(?:\[([\s\S]*?)\]|<([0-9a-fA-F]+)>)/g;
    let m: RegExpExecArray | null;
    while ((m = entryRegex.exec(body)) !== null) {
      if (m[1].length >= 4 || m[2].length >= 4) preferTwoBytes = true;
      const start = Number.parseInt(m[1], 16);
      const end = Number.parseInt(m[2], 16);
      if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) continue;
      const span = Math.min(1024, end - start);

      if (m[3] !== undefined) {
        const destHexes = Array.from(m[3].matchAll(/<([0-9a-fA-F]+)>/g), (x) => x[1]);
        for (let c = 0; c <= span && c < destHexes.length; c++) {
          const decoded = decodeHexTargetUtf16Be(destHexes[c]);
          if (decoded) unicodeMap.set(start + c, decoded);
        }
      } else if (m[4] !== undefined) {
        const dstHex = m[4].replace(/\s+/g, "");
        if (dstHex.length <= 4) {
          const dstCode = Number.parseInt(dstHex, 16);
          if (Number.isFinite(dstCode)) {
            for (let c = 0; c <= span; c++) {
              const cp = dstCode + c;
              if (cp >= 32 || cp === 9 || cp === 10) {
                unicodeMap.set(start + c, String.fromCharCode(cp));
              }
            }
          }
        } else {
          // Multi-codepoint target increments the last UTF-16 code unit
          const prefix = decodeHexTargetUtf16Be(dstHex.slice(0, -4));
          const lastBase = Number.parseInt(dstHex.slice(-4), 16);
          if (Number.isFinite(lastBase)) {
            for (let c = 0; c <= span; c++) {
              unicodeMap.set(start + c, `${prefix}${String.fromCharCode(lastBase + c)}`);
            }
          }
        }
      }
    }
  }

  return { unicodeMap, preferTwoBytes };
}

function decodeHexToCodeUnitString(hex: string, font: FontDecodeTable | null): string {
  const clean = hex.replace(/\s+/g, "");
  if (!clean) return "";

  const map = font?.toUnicode;
  const twoByteKeysHit =
    clean.length >= 4 &&
    clean.length % 4 === 0 &&
    Boolean(map) &&
    Array.from({ length: clean.length / 4 }, (_, idx) =>
      Number.parseInt(clean.slice(idx * 4, idx * 4 + 4), 16),
    ).some((code) => map!.has(code));

  const useTwoBytes = Boolean(
    clean.length >= 4 &&
      clean.length % 4 === 0 &&
      (twoByteKeysHit || (font?.preferTwoBytes && font.hasToUnicode)),
  );

  if (useTwoBytes) {
    let out = "";
    for (let i = 0; i < clean.length; i += 4) {
      const code = Number.parseInt(clean.slice(i, i + 4), 16);
      if (map?.has(code)) {
        out += map.get(code)!;
      } else if (!font?.hasToUnicode && ((code >= 32 && code <= 0x2fff) || code === 9 || code === 10)) {
        // Only fall back to direct charCode when there is no CID ToUnicode map;
        // unmapped CID glyph indices (e.g. 0x0003..0x001F) must never become control chars!
        out += String.fromCharCode(code);
      }
    }
    return out;
  }

  let out = "";
  for (let i = 0; i < clean.length; i += 2) {
    const byteHex = clean.slice(i, i + 2).padEnd(2, "0");
    const code = Number.parseInt(byteHex, 16);
    if (map?.has(code)) {
      out += map.get(code)!;
    } else if (!font?.preferTwoBytes) {
      out += decodeSingleByteFallback(code, font?.differences);
    }
  }
  return out;
}

function decodePdfLiteralString(raw: string, font: FontDecodeTable | null): string {
  const bytes: number[] = [];
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (ch !== "\\") {
      bytes.push(ch.charCodeAt(0) & 0xff);
      continue;
    }
    i += 1;
    if (i >= raw.length) break;
    const esc = raw[i];
    if (esc === "n") bytes.push(10);
    else if (esc === "r") bytes.push(13);
    else if (esc === "t") bytes.push(9);
    else if (esc === "b") bytes.push(8);
    else if (esc === "f") bytes.push(12);
    else if (esc === "(" || esc === ")" || esc === "\\") bytes.push(esc.charCodeAt(0));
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
      bytes.push(Number.parseInt(oct, 8) & 0xff);
    } else if (esc === "\r" || esc === "\n") {
      if (esc === "\r" && raw[i + 1] === "\n") i += 1;
    } else {
      bytes.push(esc.charCodeAt(0) & 0xff);
    }
  }

  // Some Type0/Identity-H PDFs encode 2-byte big-endian CIDs in literal strings when ToUnicode is present
  if (font?.hasToUnicode && font.preferTwoBytes && bytes.length >= 2 && bytes.length % 2 === 0) {
    let cidHit = false;
    for (let i = 0; i < bytes.length; i += 2) {
      const code = (bytes[i] << 8) | bytes[i + 1];
      if (font.toUnicode.has(code)) {
        cidHit = true;
        break;
      }
    }
    if (cidHit) {
      let out = "";
      for (let i = 0; i < bytes.length; i += 2) {
        const code = (bytes[i] << 8) | bytes[i + 1];
        out += font.toUnicode.get(code) ?? "";
      }
      return out;
    }
  }

  let out = "";
  for (const code of bytes) {
    if (font?.toUnicode.has(code)) {
      out += font.toUnicode.get(code)!;
    } else {
      out += decodeSingleByteFallback(code, font?.differences);
    }
  }
  return out;
}

function extractDictionarySlice(text: string, openIdx: number): { dict: string; endIdx: number } {
  let depth = 0;
  let i = openIdx;
  while (i < text.length - 1) {
    if (text[i] === "(") {
      // Skip literal string
      i++;
      let strDepth = 1;
      while (i < text.length && strDepth > 0) {
        if (text[i] === "\\") i += 2;
        else {
          if (text[i] === "(") strDepth++;
          else if (text[i] === ")") strDepth--;
          i++;
        }
      }
      continue;
    }
    if (text[i] === "<" && text[i + 1] === "<") {
      depth++;
      i += 2;
      continue;
    }
    if (text[i] === ">" && text[i + 1] === ">") {
      depth--;
      i += 2;
      if (depth <= 0) {
        return { dict: text.slice(openIdx, i), endIdx: i };
      }
      continue;
    }
    i++;
  }
  return { dict: text.slice(openIdx, Math.min(text.length, openIdx + 4096)), endIdx: text.length };
}

function decompressPdfStream(rawStream: Buffer, dict: string): string {
  const isFlate = /\/FlateDecode\b/.test(dict);
  // Skip unsupported binary-only filters (DCTDecode JPEG, JPXDecode, JBIG2Decode, CCITTFaxDecode)
  if (/\/(?:DCTDecode|JPXDecode|JBIG2Decode|CCITTFaxDecode)\b/.test(dict)) {
    return "";
  }
  if (!isFlate) {
    // Reject obvious non-Flate binary streams containing NUL bytes in sample
    const sample = rawStream.subarray(0, Math.min(rawStream.length, 512));
    for (let i = 0; i < sample.length; i++) {
      if (sample[i] === 0) return "";
    }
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

function isBinaryOrAuxiliaryStream(dict: string, decoded: string): boolean {
  if (/\/Type\s*\/(?:ObjStm|XRef|Metadata)\b/.test(dict)) return true;
  if (/\/Subtype\s*\/(?:Image|Type1C|CIDFontType0C|OpenType|XML)\b/.test(dict)) return true;
  // Embedded TTF/OTF font streams carry /Length1 (or /Length2 /Length3)
  if (/\/Length1\b/.test(dict)) return true;
  if (/begincmap|beginbfchar|beginbfrange/.test(decoded) && !/\bBT\b[\s\S]*?\bET\b/.test(decoded)) {
    return true;
  }
  // Reject decompressed binary blobs with significant NUL bytes
  const sampleLen = Math.min(decoded.length, 512);
  let nulCount = 0;
  for (let i = 0; i < sampleLen; i++) {
    if (decoded.charCodeAt(i) === 0) nulCount++;
  }
  if (nulCount > 4) return true;
  return false;
}

function parseFontDifferences(encodingText: string): Map<number, string> {
  const map = new Map<number, string>();
  const diffMatch = /\/Differences\s*\[([\s\S]*?)\]/.exec(encodingText);
  if (!diffMatch) return map;
  const tokens = diffMatch[1].match(/\d+|\/[^\s/[\]()<>]+/g);
  if (!tokens) return map;
  let code = 0;
  for (const tok of tokens) {
    if (/^\d+$/.test(tok)) {
      code = Number.parseInt(tok, 10);
    } else if (tok.startsWith("/")) {
      const name = tok.slice(1);
      if (ADOBE_GLYPH_MAP[name]) {
        map.set(code, ADOBE_GLYPH_MAP[name]);
      } else if (name.length === 1) {
        map.set(code, name);
      } else if (/^uni[0-9A-Fa-f]{4}$/.test(name)) {
        const cp = Number.parseInt(name.slice(3), 16);
        if (cp >= 32) map.set(code, String.fromCharCode(cp));
      }
      code += 1;
    }
  }
  return map;
}

interface ParsedPdfDocument {
  objects: Map<number, string>;
  streams: Map<number, PdfStreamObject>;
  pageCount: number;
  pageContentStreamIds: number[][];
  pageFontTables: Array<Map<string, FontDecodeTable>>;
  fallbackFontTable: FontDecodeTable | null;
}

function parsePdfObjectsAndPages(buffer: Buffer): ParsedPdfDocument {
  const latin = buffer.toString("latin1");
  const objects = new Map<number, string>();
  const streams = new Map<number, PdfStreamObject>();

  // 1. Parse indirect top-level objects `id gen obj ... endobj` and streams
  const objHeaderRegex = /(\d+)\s+\d+\s+obj\b/g;
  let match: RegExpExecArray | null;
  while ((match = objHeaderRegex.exec(latin)) !== null) {
    const objId = Number.parseInt(match[1], 10);
    let cursor = match.index + match[0].length;
    while (cursor < latin.length && /\s/.test(latin[cursor])) cursor++;

    let bodySlice = "";
    let dict = "";
    if (latin[cursor] === "<" && latin[cursor + 1] === "<") {
      const extracted = extractDictionarySlice(latin, cursor);
      dict = extracted.dict;
      let afterDict = extracted.endIdx;
      while (afterDict < latin.length && /\s/.test(latin[afterDict])) afterDict++;
      if (latin.startsWith("stream", afterDict)) {
        let streamStart = afterDict + "stream".length;
        if (latin[streamStart] === "\r" && latin[streamStart + 1] === "\n") streamStart += 2;
        else if (latin[streamStart] === "\n" || latin[streamStart] === "\r") streamStart += 1;
        const streamEnd = latin.indexOf("endstream", streamStart);
        if (streamEnd > streamStart) {
          let rawEnd = streamEnd;
          if (rawEnd > streamStart && latin[rawEnd - 1] === "\n") rawEnd -= 1;
          if (rawEnd > streamStart && latin[rawEnd - 1] === "\r") rawEnd -= 1;
          const raw = buffer.subarray(streamStart, rawEnd);
          const decoded = decompressPdfStream(raw, dict);
          streams.set(objId, { objId, dict, raw, decoded });
          objects.set(objId, dict);
          objHeaderRegex.lastIndex = streamEnd + "endstream".length;
          continue;
        }
      }
      bodySlice = dict;
    } else {
      const endObj = latin.indexOf("endobj", cursor);
      if (endObj > cursor) {
        bodySlice = latin.slice(cursor, endObj).trim();
        objHeaderRegex.lastIndex = endObj + "endobj".length;
      }
    }
    if (bodySlice) {
      objects.set(objId, bodySlice);
    }
  }

  // 2. Unpack compressed Object Streams (/Type /ObjStm) — critical for WeasyPrint, Word, Chrome PDFs
  for (const streamObj of streams.values()) {
    if (!/\/Type\s*\/ObjStm\b/.test(streamObj.dict) || !streamObj.decoded) continue;
    const firstMatch = /\/First\s+(\d+)/.exec(streamObj.dict);
    const nMatch = /\/N\s+(\d+)/.exec(streamObj.dict);
    if (!firstMatch) continue;
    const first = Number.parseInt(firstMatch[1], 10);
    if (!Number.isFinite(first) || first <= 0 || first >= streamObj.decoded.length) continue;

    const header = streamObj.decoded.slice(0, first).trim();
    const body = streamObj.decoded.slice(first);
    const nums = header.split(/\s+/).map((x) => Number.parseInt(x, 10));
    const maxCount = nMatch ? Number.parseInt(nMatch[1], 10) * 2 : nums.length;
    const limit = Math.min(nums.length, maxCount);

    for (let i = 0; i + 1 < limit; i += 2) {
      const id = nums[i];
      const off = nums[i + 1];
      const nextOff = i + 3 < limit ? nums[i + 3] : body.length;
      if (
        Number.isFinite(id) &&
        Number.isFinite(off) &&
        off >= 0 &&
        off <= body.length &&
        nextOff >= off
      ) {
        objects.set(id, body.slice(off, nextOff).trim());
      }
    }
  }

  // Build per-font decode cache cleanly
  const fontTableCache = new Map<number, FontDecodeTable>();
  const resolveFontTable = (fontObjId: number): FontDecodeTable => {
    const cached = fontTableCache.get(fontObjId);
    if (cached) return cached;

    const fontBody = objects.get(fontObjId) ?? "";
    const toUnicodeMatch = /\/ToUnicode\s+(\d+)\s+\d+\s+R/.exec(fontBody);
    let unicodeMap: ToUnicodeMap = new Map();
    let preferTwoBytes = /\/Encoding\s*\/Identity-H\b/.test(fontBody);
    let hasToUnicode = false;

    if (toUnicodeMatch) {
      const cmapStream = streams.get(Number.parseInt(toUnicodeMatch[1], 10));
      if (cmapStream?.decoded) {
        const parsedCMap = parseToUnicodeCMap(cmapStream.decoded);
        unicodeMap = parsedCMap.unicodeMap;
        preferTwoBytes = preferTwoBytes || parsedCMap.preferTwoBytes;
        hasToUnicode = unicodeMap.size > 0;
      }
    }

    let differences = new Map<number, string>();
    const encRefMatch = /\/Encoding\s+(\d+)\s+\d+\s+R/.exec(fontBody);
    if (encRefMatch) {
      differences = parseFontDifferences(objects.get(Number.parseInt(encRefMatch[1], 10)) ?? "");
    } else if (/\/Differences\s*\[/.test(fontBody)) {
      differences = parseFontDifferences(fontBody);
    }

    const table: FontDecodeTable = {
      toUnicode: unicodeMap,
      preferTwoBytes,
      hasToUnicode,
      differences,
    };
    fontTableCache.set(fontObjId, table);
    return table;
  };

  // Fallback combined font map ONLY if a page lacks font resources
  const mergedUnicodeMap: ToUnicodeMap = new Map();
  let mergedPreferTwoBytes = false;
  for (const streamObj of streams.values()) {
    if (
      streamObj.decoded &&
      (streamObj.decoded.includes("beginbfchar") || streamObj.decoded.includes("beginbfrange"))
    ) {
      const parsed = parseToUnicodeCMap(streamObj.decoded);
      for (const [k, v] of parsed.unicodeMap) {
        if (!mergedUnicodeMap.has(k)) mergedUnicodeMap.set(k, v);
      }
      if (parsed.preferTwoBytes) mergedPreferTwoBytes = true;
    }
  }
  const fallbackFontTable: FontDecodeTable | null =
    mergedUnicodeMap.size > 0
      ? {
          toUnicode: mergedUnicodeMap,
          preferTwoBytes: mergedPreferTwoBytes,
          hasToUnicode: true,
          differences: new Map(),
        }
      : null;

  // 3. Collect Pages in document tree order via Catalog -> Pages -> Kids
  const orderedPageIds: number[] = [];
  const visitedPagesNodes = new Set<number>();

  const extractRefIds = (text: string): number[] =>
    Array.from(text.matchAll(/(\d+)\s+\d+\s+R/g), (m) => Number.parseInt(m[1], 10));

  const walkPagesNode = (nodeId: number): void => {
    if (visitedPagesNodes.has(nodeId)) return;
    visitedPagesNodes.add(nodeId);
    const body = objects.get(nodeId);
    if (!body) return;
    if (/\/Type\s*\/Page\b(?!s)/.test(body)) {
      orderedPageIds.push(nodeId);
      return;
    }
    const kidsMatch = /\/Kids\s*\[([\s\S]*?)\]/.exec(body);
    if (kidsMatch) {
      for (const kidId of extractRefIds(kidsMatch[1])) {
        walkPagesNode(kidId);
      }
    }
  };

  let catalogPagesRef: number | null = null;
  for (const [, body] of objects) {
    if (/\/Type\s*\/Catalog\b/.test(body)) {
      const pagesMatch = /\/Pages\s+(\d+)\s+\d+\s+R/.exec(body);
      if (pagesMatch) {
        catalogPagesRef = Number.parseInt(pagesMatch[1], 10);
        break;
      }
    }
  }
  if (catalogPagesRef !== null) {
    walkPagesNode(catalogPagesRef);
  }
  if (orderedPageIds.length === 0) {
    for (const [id, body] of objects) {
      if (/\/Type\s*\/Page\b(?!s)/.test(body)) {
        orderedPageIds.push(id);
      }
    }
  }

  const resolveResourcesDictText = (nodeBody: string): string => {
    const inlineIdx = nodeBody.indexOf("/Resources");
    if (inlineIdx >= 0) {
      const after = nodeBody.slice(inlineIdx + "/Resources".length).trimStart();
      if (after.startsWith("<<")) {
        return extractDictionarySlice(after, 0).dict;
      }
      const resRef = /^(\d+)\s+\d+\s+R/.exec(after);
      if (resRef) {
        return objects.get(Number.parseInt(resRef[1], 10)) ?? "";
      }
    }
    const parentRef = /\/Parent\s+(\d+)\s+\d+\s+R/.exec(nodeBody);
    if (parentRef) {
      const parentBody = objects.get(Number.parseInt(parentRef[1], 10));
      if (parentBody) return resolveResourcesDictText(parentBody);
    }
    return "";
  };

  const buildFontMapFromResources = (resourcesText: string): Map<string, FontDecodeTable> => {
    const map = new Map<string, FontDecodeTable>();
    const fontKeyIdx = resourcesText.indexOf("/Font");
    if (fontKeyIdx < 0) return map;
    const after = resourcesText.slice(fontKeyIdx + "/Font".length).trimStart();
    let fontDict = "";
    if (after.startsWith("<<")) {
      fontDict = extractDictionarySlice(after, 0).dict;
    } else {
      const ref = /^(\d+)\s+\d+\s+R/.exec(after);
      if (ref) fontDict = objects.get(Number.parseInt(ref[1], 10)) ?? "";
    }
    if (!fontDict) return map;
    for (const entry of fontDict.matchAll(/\/([^\s/[\]()<>]+)\s+(\d+)\s+\d+\s+R/g)) {
      map.set(entry[1], resolveFontTable(Number.parseInt(entry[2], 10)));
    }
    return map;
  };

  const pageContentStreamIds: number[][] = [];
  const pageFontTables: Array<Map<string, FontDecodeTable>> = [];

  for (const pageId of orderedPageIds) {
    const pageBody = objects.get(pageId) ?? "";
    const resourcesText = resolveResourcesDictText(pageBody);
    pageFontTables.push(buildFontMapFromResources(resourcesText));

    const contentIds: number[] = [];
    const contentsMatch = /\/Contents\s*(?:\[([\s\S]*?)\]|(\d+)\s+\d+\s+R)/.exec(pageBody);
    if (contentsMatch) {
      if (contentsMatch[1]) contentIds.push(...extractRefIds(contentsMatch[1]));
      else if (contentsMatch[2]) contentIds.push(Number.parseInt(contentsMatch[2], 10));
    }

    // Also include referenced Form XObjects so embedded headers/cards aren't dropped
    const xobjIdx = resourcesText.indexOf("/XObject");
    if (xobjIdx >= 0) {
      const afterX = resourcesText.slice(xobjIdx + "/XObject".length).trimStart();
      let xobjDict = "";
      if (afterX.startsWith("<<")) xobjDict = extractDictionarySlice(afterX, 0).dict;
      else {
        const ref = /^(\d+)\s+\d+\s+R/.exec(afterX);
        if (ref) xobjDict = objects.get(Number.parseInt(ref[1], 10)) ?? "";
      }
      for (const xRef of extractRefIds(xobjDict)) {
        const xStream = streams.get(xRef);
        if (xStream && /\/Subtype\s*\/Form\b/.test(xStream.dict)) {
          contentIds.push(xRef);
        }
      }
    }

    pageContentStreamIds.push(contentIds);
  }

  let pageCount = orderedPageIds.length;
  if (pageCount === 0) {
    const pageMatches = latin.match(/\/Type\s*\/Page\b(?!s)/g);
    pageCount = Math.max(1, pageMatches ? pageMatches.length : 1);
  }

  return {
    objects,
    streams,
    pageCount: Math.max(1, pageCount),
    pageContentStreamIds,
    pageFontTables,
    fallbackFontTable,
  };
}

function extractRunsFromContentStream(
  streamText: string,
  fontMap: Map<string, FontDecodeTable>,
  fallbackFont: FontDecodeTable | null,
): PositionedRun[] {
  const runs: PositionedRun[] = [];
  const btBlocks = streamText.match(/\bBT\b[\s\S]*?\bET\b/g);
  if (!btBlocks || btBlocks.length === 0) {
    return runs;
  }

  let activeFont: FontDecodeTable | null = fallbackFont;
  let tx = 0;
  let ty = 0;
  let lineX = 0;
  let lineY = 0;
  let leading = 14;
  let fontSize = 11;
  const numStack: number[] = [];
  let lastName = "";

  const pushTextRun = (rawText: string): void => {
    const cleaned = rawText
      // eslint-disable-next-line no-control-regex
      .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, "")
      .replace(/\u00a0/g, " ");
    if (!cleaned.trim() && cleaned !== " ") return;
    if (cleaned.trim()) {
      runs.push({ x: tx, y: ty, fontSize, text: cleaned });
    }
    // Advance rough horizontal cursor by average glyph width so subsequent adjacent strings join properly
    tx += cleaned.length * Math.max(3.2, fontSize * 0.55);
  };

  for (const block of btBlocks) {
    tx = 0;
    ty = 0;
    lineX = 0;
    lineY = 0;
    numStack.length = 0;

    let i = 0;
    while (i < block.length) {
      const ch = block[i];

      if (/\s/.test(ch)) {
        i++;
        continue;
      }

      if (ch === "%") {
        while (i < block.length && block[i] !== "\n" && block[i] !== "\r") i++;
        continue;
      }

      // Literal string (...)
      if (ch === "(") {
        let depth = 1;
        let raw = "";
        i++;
        while (i < block.length && depth > 0) {
          const c = block[i];
          if (c === "\\") {
            raw += c;
            if (i + 1 < block.length) {
              raw += block[i + 1];
              i += 2;
              continue;
            }
          } else if (c === "(") depth++;
          else if (c === ")") {
            depth--;
            if (depth === 0) {
              i++;
              break;
            }
          }
          raw += c;
          i++;
        }
        const decoded = decodePdfLiteralString(raw, activeFont);
        let k = i;
        while (k < block.length && /\s/.test(block[k])) k++;
        if (block[k] === "'" || block[k] === '"') {
          ty -= leading;
          lineY = ty;
          tx = lineX;
          i = k + 1;
        } else if (block.startsWith("Tj", k)) {
          i = k + 2;
        }
        pushTextRun(decoded);
        continue;
      }

      // Hex string <...>
      if (ch === "<" && block[i + 1] !== "<") {
        const close = block.indexOf(">", i + 1);
        if (close > i) {
          const decoded = decodeHexToCodeUnitString(block.slice(i + 1, close), activeFont);
          i = close + 1;
          pushTextRun(decoded);
          continue;
        }
      }

      // Array [...] TJ
      if (ch === "[") {
        let end = i + 1;
        let buf = "";
        while (end < block.length && block[end] !== "]") {
          if (block[end] === "(") {
            let depth = 1;
            let raw = "";
            end++;
            while (end < block.length && depth > 0) {
              const c = block[end];
              if (c === "\\") {
                raw += c;
                if (end + 1 < block.length) {
                  raw += block[end + 1];
                  end += 2;
                  continue;
                }
              } else if (c === "(") depth++;
              else if (c === ")") {
                depth--;
                if (depth === 0) {
                  end++;
                  break;
                }
              }
              raw += c;
              end++;
            }
            buf += decodePdfLiteralString(raw, activeFont);
            continue;
          }
          if (block[end] === "<" && block[end + 1] !== "<") {
            const close = block.indexOf(">", end + 1);
            if (close > end) {
              buf += decodeHexToCodeUnitString(block.slice(end + 1, close), activeFont);
              end = close + 1;
              continue;
            }
          }
          if (block[end] === "-" || (block[end] >= "0" && block[end] <= "9")) {
            const numMatch = block.slice(end).match(/^-?\d+(?:\.\d+)?/);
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
        while (k < block.length && /\s/.test(block[k])) k++;
        if (block.startsWith("TJ", k) || block.startsWith("Tj", k)) {
          i = k + 2;
        }
        pushTextRun(buf);
        continue;
      }

      // PDF Name /Foo
      if (ch === "/") {
        let end = i + 1;
        while (end < block.length && !/[\s/<>[\]()%]/.test(block[end])) end++;
        lastName = block.slice(i + 1, end);
        i = end;
        continue;
      }

      // Numeric operand
      if (ch === "-" || ch === "+" || ch === "." || (ch >= "0" && ch <= "9")) {
        const numMatch = block.slice(i).match(/^[+-]?(?:\d+\.?\d*|\.\d+)/);
        if (numMatch) {
          numStack.push(Number.parseFloat(numMatch[0]));
          if (numStack.length > 8) numStack.shift();
          i += numMatch[0].length;
          continue;
        }
      }

      // Operators
      let end = i + 1;
      while (end < block.length && !/[\s/<>[\]()%]/.test(block[end])) end++;
      const op = block.slice(i, end);
      i = end;

      if (op === "Tf") {
        if (numStack.length >= 1) {
          const sz = numStack.pop()!;
          if (Number.isFinite(sz) && sz > 0) fontSize = sz;
        }
        if (lastName && fontMap.has(lastName)) {
          activeFont = fontMap.get(lastName)!;
        }
        numStack.length = 0;
      } else if (op === "Tm" && numStack.length >= 6) {
        const f = numStack.pop()!;
        const e = numStack.pop()!;
        numStack.length = 0;
        tx = e;
        ty = f;
        lineX = e;
        lineY = f;
      } else if ((op === "Td" || op === "TD") && numStack.length >= 2) {
        const dy = numStack.pop()!;
        const dx = numStack.pop()!;
        numStack.length = 0;
        if (op === "TD" && dy !== 0) leading = Math.abs(dy);
        lineX += dx;
        lineY += dy;
        tx = lineX;
        ty = lineY;
      } else if (op === "T*") {
        lineY -= leading;
        tx = lineX;
        ty = lineY;
        numStack.length = 0;
      } else if (op === "TL" && numStack.length >= 1) {
        const l = Math.abs(numStack.pop()!);
        if (l > 0) leading = l;
        numStack.length = 0;
      } else if (op !== "BT" && op !== "ET") {
        numStack.length = 0;
      }
    }
  }

  return runs;
}

function groupRunsToLines(runs: PositionedRun[]): string[] {
  if (runs.length === 0) return [];
  const sorted = [...runs].sort((a, b) => b.y - a.y || a.x - b.x);
  const rows: Array<{ y: number; runs: PositionedRun[] }> = [];

  for (const run of sorted) {
    const prev = rows[rows.length - 1];
    if (prev && Math.abs(prev.y - run.y) <= 2.6) {
      prev.runs.push(run);
    } else {
      rows.push({ y: run.y, runs: [run] });
    }
  }

  const lines: string[] = [];
  for (let r = 0; r < rows.length; r++) {
    const row = rows[r];
    row.runs.sort((a, b) => a.x - b.x);
    let line = "";
    let prevEndX = -Infinity;
    for (const seg of row.runs) {
      const piece = seg.text.trim();
      if (!piece) continue;
      const spaceGap = Math.max(2.6, seg.fontSize * 0.28);
      if (line && seg.x - prevEndX > spaceGap && !line.endsWith(" ") && !piece.startsWith(" ")) {
        line += " ";
      }
      line += piece;
      prevEndX = Math.max(prevEndX, seg.x + piece.length * Math.max(3.2, seg.fontSize * 0.55));
    }
    const trimmed = line.replace(/\s+/g, " ").trim();
    if (!trimmed) continue;

    if (lines.length > 0 && r > 0) {
      const yGap = rows[r - 1].y - row.y;
      if (yGap > 21) {
        lines.push("");
      }
    }
    lines.push(trimmed);
  }
  return lines;
}

function reconstructPageText(runs: PositionedRun[]): string {
  if (runs.length === 0) return "";
  const xs = runs.map((r) => r.x);
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const width = maxX - minX;

  // Detect two-column layout cleanly when there is a wide empty horizontal gutter near page center
  if (width >= 220 && runs.length >= 16) {
    const splitX = minX + width * 0.44;
    const gutterWidth = 18;
    const crossingRuns = runs.filter(
      (r) => r.x < splitX - gutterWidth / 2 && r.x + r.text.length * 4.5 > splitX + gutterWidth / 2,
    );
    const leftRuns = runs.filter((r) => r.x < splitX);
    const rightRuns = runs.filter((r) => r.x >= splitX);
    // Split columns only if the middle gutter has minimal full-width header/paragraph overlap
    if (leftRuns.length >= 6 && rightRuns.length >= 6 && crossingRuns.length <= 4) {
      // Keep full-width header rows above columns together, then read left col -> right col
      const colTopY = Math.min(
        Math.max(...leftRuns.map((r) => r.y)),
        Math.max(...rightRuns.map((r) => r.y)),
      );
      const topHeaderRuns = runs.filter((r) => r.y > colTopY + 14);
      const colLeft = leftRuns.filter((r) => r.y <= colTopY + 14);
      const colRight = rightRuns.filter((r) => r.y <= colTopY + 14);
      const sections: string[] = [];
      if (topHeaderRuns.length > 0) sections.push(groupRunsToLines(topHeaderRuns).join("\n"));
      if (colLeft.length > 0) sections.push(groupRunsToLines(colLeft).join("\n"));
      if (colRight.length > 0) sections.push(groupRunsToLines(colRight).join("\n"));
      return sections.filter(Boolean).join("\n\n");
    }
  }

  return groupRunsToLines(runs).join("\n");
}

/** Normalizes ligatures, Private Use Area bullet markers, soft hyphens, and repeated page headers/footers. */
export function normalizeExtractedDocumentText(rawText: string, pageTexts?: string[]): string {
  const cleanPageLines = (input: string): string[] =>
    input
      .normalize("NFC")
      .replace(/\r\n?/g, "\n")
      .replace(/\u00a0/g, " ")
      .replace(/\u00ad/g, "") // soft hyphen
      .replace(/\uFB00/g, "ff")
      .replace(/\uFB01/g, "fi")
      .replace(/\uFB02/g, "fl")
      .replace(/\uFB03/g, "ffi")
      .replace(/\uFB04/g, "ffl")
      .replace(/[\uF0B7\uF0A7\u25AA\u25E6\u2023\u2219]/g, "•")
      // eslint-disable-next-line no-control-regex
      .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, "")
      .split("\n")
      .map((line) => {
        const trimmed = line.replace(/[ \t]+/g, " ").trim();
        if (!trimmed) return "";
        // Fix isolated bullet character spacing (`•Built` -> `- Built`)
        if (/^•\s*/.test(trimmed)) {
          return `- ${trimmed.slice(1).trim()}`;
        }
        return trimmed;
      });

  if (pageTexts && pageTexts.length >= 2) {
    const pagesAsLines = pageTexts.map((p) => cleanPageLines(p));
    const edgeFreq = new Map<string, number>();

    for (const pLines of pagesAsLines) {
      const nonEmpty = pLines.filter(Boolean);
      if (nonEmpty.length === 0) continue;
      const top = nonEmpty[0];
      const bottom = nonEmpty[nonEmpty.length - 1];
      edgeFreq.set(top, (edgeFreq.get(top) ?? 0) + 1);
      if (bottom !== top) {
        edgeFreq.set(bottom, (edgeFreq.get(bottom) ?? 0) + 1);
      }
    }

    const isRepeatedHeaderFooter = (line: string): boolean => {
      if (!line) return false;
      if (/^(?:page\s+\d+(?:\s*(?:of|\/)\s*\d+)?|\d+\s*(?:of|\/)\s*\d+)$/i.test(line)) {
        return true;
      }
      return (edgeFreq.get(line) ?? 0) >= 2 && line.length <= 140;
    };

    const mergedPages = pagesAsLines.map((pLines, pageIdx) => {
      const nonEmptyIndices = pLines
        .map((l, idx) => (l ? idx : -1))
        .filter((idx) => idx >= 0);
      if (nonEmptyIndices.length > 2) {
        const firstIdx = nonEmptyIndices[0];
        const lastIdx = nonEmptyIndices[nonEmptyIndices.length - 1];
        if (pageIdx > 0 && isRepeatedHeaderFooter(pLines[firstIdx])) {
          pLines[firstIdx] = "";
        }
        if (isRepeatedHeaderFooter(pLines[lastIdx])) {
          pLines[lastIdx] = "";
        }
      }
      return pLines
        .filter((l, idx) => {
          if (!l) return true;
          if (/^(?:page\s+\d+(?:\s*(?:of|\/)\s*\d+)?|\d+)$/i.test(l) && idx > 0) {
            return false;
          }
          return true;
        })
        .join("\n")
        .replace(/\n{3,}/g, "\n\n")
        .trim();
    });

    return mergedPages.filter(Boolean).join("\n\n").replace(/\n{3,}/g, "\n\n").trim();
  }

  return cleanPageLines(rawText).join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

function tryPdftotextFallback(buffer: Buffer, layout = false): Promise<string | null> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (val: string | null): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(val);
    };

    const args = layout
      ? ["-enc", "UTF-8", "-layout", "-", "-"]
      : ["-enc", "UTF-8", "-", "-"];

    let child;
    try {
      child = spawn("pdftotext", args, {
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
): Promise<{ ok: boolean; stdout: string; notFound?: boolean }> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (ok: boolean, stdout: string, notFound = false): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ ok, stdout, ...(notFound ? { notFound: true } : {}) });
    };

    let child;
    try {
      child = spawn(cmd, args, { stdio: ["ignore", "pipe", "ignore"] });
    } catch (err) {
      const code = (err as NodeJS.ErrnoException)?.code;
      finish(false, "", code === "ENOENT");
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
    child.on("error", (err) => {
      const code = (err as NodeJS.ErrnoException)?.code;
      finish(false, "", code === "ENOENT");
    });
    child.on("close", (code) => {
      finish(code === 0, Buffer.concat(chunks).toString("utf8"));
    });
  });
}

async function tryLocalOcrFallback(
  buffer: Buffer,
  pageCount: number,
): Promise<{
  text: string | null;
  missingTools: ("pdftoppm" | "tesseract")[];
  ocrPageLimitHit: boolean;
}> {
  const workDir = mkdtempSync(join(tmpdir(), "eave-pdf-ocr-"));
  const missingTools: ("pdftoppm" | "tesseract")[] = [];
  const ocrPageLimitHit = pageCount > OCR_MAX_PAGES;
  try {
    const pdfPath = join(workDir, "input.pdf");
    const pagePrefix = join(workDir, "page");
    writeFileSync(pdfPath, buffer);

    // Render up to first OCR_MAX_PAGES pages via local poppler `pdftoppm` if installed.
    const rendered = await runCommandCapture(
      "pdftoppm",
      ["-png", "-r", "160", "-f", "1", "-l", String(OCR_MAX_PAGES), pdfPath, pagePrefix],
      8_000,
    );
    if (!rendered.ok) {
      if (rendered.notFound) missingTools.push("pdftoppm");
      return { text: null, missingTools, ocrPageLimitHit };
    }

    const images = readdirSync(workDir)
      .filter((name) => /^page-\d+\.png$/i.test(name))
      .sort();
    if (images.length === 0) {
      return { text: null, missingTools, ocrPageLimitHit };
    }

    const pageTexts: string[] = [];
    for (const img of images) {
      const ocr = await runCommandCapture("tesseract", [join(workDir, img), "stdout", "--psm", "6"], 7_000);
      if (!ocr.ok) {
        if (ocr.notFound && !missingTools.includes("tesseract")) {
          missingTools.push("tesseract");
        }
        if (pageTexts.length === 0) return { text: null, missingTools, ocrPageLimitHit };
        break;
      }
      const cleaned = ocr.stdout.trim();
      if (cleaned) pageTexts.push(cleaned);
    }

    const combined = normalizeExtractedDocumentText(pageTexts.join("\n\n"), pageTexts);
    return {
      text: combined || null,
      missingTools,
      ocrPageLimitHit,
    };
  } catch {
    return { text: null, missingTools, ocrPageLimitHit };
  } finally {
    try {
      rmSync(workDir, { recursive: true, force: true });
    } catch {
      // Best-effort temp cleanup
    }
  }
}

function scoreExtractionCandidate(
  text: string,
  byteSize: number,
  pageCount: number,
): number {
  const trimmed = text.trim();
  if (!trimmed) return -10_000;
  const quality = assessCvExtractionQuality({
    text: trimmed,
    format: "pdf",
    byteSize,
    pageCount,
    isLikelyScanned: false,
  });
  let score = 100;
  for (const issue of quality.issues) {
    score -= issue.severity === "error" ? 45 : 12;
  }
  score += Math.min(25, quality.metrics.detectedHeadingCount * 5);
  score -= Math.min(60, quality.metrics.replacementCharCount * 6);
  score -= Math.min(60, quality.metrics.controlCharCount * 4);
  score -= Math.min(60, quality.metrics.puaOrMojibakeCount * 3);
  return score;
}

/**
 * Extracts text locally from a PDF buffer using pure-Node PDF object/stream/per-font CMap parsing,
 * reading-order Poppler `pdftotext` quality comparison, and local `pdftoppm` + `tesseract` OCR fallback.
 */
export async function extractPdfBuffer(buffer: Buffer): Promise<PdfExtractInternalResult> {
  const headerSlice = buffer.subarray(0, Math.min(buffer.length, 1024)).toString("latin1");
  if (!headerSlice.includes("%PDF-")) {
    throw new MalformedPdfError("Malformed PDF file (missing %PDF- header).");
  }

  const latinText = buffer.toString("latin1");
  if (/\/Encrypt\s+\d+\s+\d+\s+R\b|\/Encrypt\s*<</.test(latinText)) {
    throw new EncryptedPdfError();
  }

  const doc = parsePdfObjectsAndPages(buffer);
  const pageCount = doc.pageCount;
  const pageTexts: string[] = [];

  if (doc.pageContentStreamIds.length > 0) {
    for (let p = 0; p < doc.pageContentStreamIds.length; p++) {
      const streamIds = doc.pageContentStreamIds[p];
      const fontMap = doc.pageFontTables[p] ?? new Map<string, FontDecodeTable>();
      const pageRuns: PositionedRun[] = [];
      for (const sid of streamIds) {
        const sObj = doc.streams.get(sid);
        if (!sObj || !sObj.decoded || isBinaryOrAuxiliaryStream(sObj.dict, sObj.decoded)) continue;
        pageRuns.push(...extractRunsFromContentStream(sObj.decoded, fontMap, doc.fallbackFontTable));
      }
      const pText = reconstructPageText(pageRuns);
      if (pText.trim()) pageTexts.push(pText);
    }
  }

  // Fallback for synthetic/minimal PDFs without complete Catalog->Pages tree: check ONLY valid BT..ET content streams
  if (pageTexts.length === 0) {
    const emptyFontMap = new Map<string, FontDecodeTable>();
    for (const sObj of doc.streams.values()) {
      if (!sObj.decoded || isBinaryOrAuxiliaryStream(sObj.dict, sObj.decoded)) continue;
      if (!/\bBT\b[\s\S]*?\bET\b/.test(sObj.decoded)) continue;
      const runs = extractRunsFromContentStream(sObj.decoded, emptyFontMap, doc.fallbackFontTable);
      const pText = reconstructPageText(runs);
      if (pText.trim()) pageTexts.push(pText);
    }
  }

  let text = normalizeExtractedDocumentText(pageTexts.join("\n\n"), pageTexts);
  let extractionEngine: PdfExtractInternalResult["extractionEngine"] = "pdf-streams";

  const pureQuality = text
    ? assessCvExtractionQuality({
        text,
        format: "pdf",
        byteSize: buffer.byteLength,
        pageCount,
        isLikelyScanned: false,
      })
    : null;

  // Try Poppler `pdftotext` (reading-order UTF-8) whenever pure-Node is sparse, misses fonts/columns,
  // or produces any quality warning/error (not just `< 60` chars!).
  const shouldCheckPdftotext =
    !pureQuality ||
    pureQuality.status !== "ok" ||
    text.replace(/\s+/g, "").length < 120 ||
    doc.pageContentStreamIds.length === 0;

  if (shouldCheckPdftotext) {
    const popplerRaw = await tryPdftotextFallback(buffer, false);
    if (popplerRaw) {
      const popplerPages = popplerRaw.split("\f").map((p) => p.trim()).filter(Boolean);
      const normalizedPoppler = normalizeExtractedDocumentText(
        popplerPages.join("\n\n"),
        popplerPages.length >= 2 ? popplerPages : undefined,
      );
      if (normalizedPoppler) {
        const pureScore = scoreExtractionCandidate(text, buffer.byteLength, pageCount);
        const popplerScore = scoreExtractionCandidate(normalizedPoppler, buffer.byteLength, pageCount);
        if (popplerScore > pureScore || !text) {
          text = normalizedPoppler;
          extractionEngine = "pdftotext";
        }
      }
    }
  }

  const minExpectedChars = Math.max(40, pageCount * 25);
  let isLikelyScanned = text.replace(/\s+/g, "").length < minExpectedChars;
  let ocrUsed = false;

  const finalQuality = text
    ? assessCvExtractionQuality({
        text,
        format: "pdf",
        byteSize: buffer.byteLength,
        pageCount,
        isLikelyScanned,
      })
    : null;

  // Attempt local OCR fallback if PDF appears scanned OR has fatal unreadable encoding/binary failure
  const needsOcrRecovery =
    isLikelyScanned ||
    finalQuality?.issues.some(
      (i) =>
        i.code === "binary-content" ||
        i.code === "control-chars" ||
        (i.code === "replacement-chars" && i.severity === "error") ||
        (i.code === "garbled-unicode" && i.severity === "error"),
    );

  let ocrMissingTools: ("pdftoppm" | "tesseract")[] = [];
  let ocrPageLimitHit = false;

  if (needsOcrRecovery) {
    const ocrRes = await tryLocalOcrFallback(buffer, pageCount);
    ocrMissingTools = ocrRes.missingTools;
    if (ocrRes.text) {
      const currentScore = scoreExtractionCandidate(text, buffer.byteLength, pageCount);
      const ocrScore = scoreExtractionCandidate(ocrRes.text, buffer.byteLength, pageCount);
      if (isLikelyScanned || ocrScore > currentScore) {
        text = ocrRes.text;
        ocrUsed = true;
        ocrPageLimitHit = ocrRes.ocrPageLimitHit;
        extractionEngine = "local-ocr";
        isLikelyScanned = text.replace(/\s+/g, "").length < minExpectedChars;
      }
    }
  }

  return {
    text,
    pageCount,
    isLikelyScanned,
    ocrUsed,
    ...(ocrMissingTools.length > 0 ? { ocrMissingTools } : {}),
    ...(ocrPageLimitHit ? { ocrPageLimitHit: true } : {}),
    extractionEngine,
  };
}
