import { inflateRawSync } from "node:zlib";

const MAX_ZIP_ENTRIES = 500;
const MAX_ENTRY_UNCOMPRESSED_BYTES = 25 * 1024 * 1024;
const MAX_COMPRESSION_RATIO = 100;

interface ZipEntryRecord {
  name: string;
  compressionMethod: number;
  compressedSize: number;
  uncompressedSize: number;
  localHeaderOffset: number;
}

function findEndOfCentralDirectory(buf: Buffer): number {
  const minOffset = Math.max(0, buf.length - 65_557);
  for (let i = buf.length - 22; i >= minOffset; i--) {
    if (
      buf[i] === 0x50 &&
      buf[i + 1] === 0x4b &&
      buf[i + 2] === 0x05 &&
      buf[i + 3] === 0x06
    ) {
      return i;
    }
  }
  return -1;
}

function readZipCentralDirectory(buf: Buffer): ZipEntryRecord[] {
  if (
    buf.length < 30 ||
    buf[0] !== 0x50 ||
    buf[1] !== 0x4b ||
    buf[2] !== 0x03 ||
    buf[3] !== 0x04
  ) {
    throw new Error("Malformed DOCX archive (invalid ZIP signature).");
  }

  const eocdOffset = findEndOfCentralDirectory(buf);
  if (eocdOffset < 0) {
    throw new Error("Malformed DOCX archive (missing End of Central Directory).");
  }

  const totalEntries = buf.readUInt16LE(eocdOffset + 10);
  const cdSize = buf.readUInt32LE(eocdOffset + 12);
  const cdOffset = buf.readUInt32LE(eocdOffset + 16);

  if (totalEntries > MAX_ZIP_ENTRIES) {
    throw new Error("DOCX archive contains too many entries to safely inspect.");
  }
  if (cdOffset + cdSize > buf.length) {
    throw new Error("Malformed DOCX archive (corrupt directory bounds).");
  }

  const entries: ZipEntryRecord[] = [];
  let cursor = cdOffset;

  for (let i = 0; i < totalEntries; i++) {
    if (cursor + 46 > buf.length) {
      throw new Error("Malformed DOCX archive (truncated central directory header).");
    }
    if (
      buf[cursor] !== 0x50 ||
      buf[cursor + 1] !== 0x4b ||
      buf[cursor + 2] !== 0x01 ||
      buf[cursor + 3] !== 0x02
    ) {
      throw new Error("Malformed DOCX archive (invalid central directory entry).");
    }

    const compressionMethod = buf.readUInt16LE(cursor + 10);
    const compressedSize = buf.readUInt32LE(cursor + 20);
    const uncompressedSize = buf.readUInt32LE(cursor + 24);
    const nameLen = buf.readUInt16LE(cursor + 28);
    const extraLen = buf.readUInt16LE(cursor + 30);
    const commentLen = buf.readUInt16LE(cursor + 32);
    const localHeaderOffset = buf.readUInt32LE(cursor + 42);

    const nameStart = cursor + 46;
    const nameEnd = nameStart + nameLen;
    if (nameEnd > buf.length) {
      throw new Error("Malformed DOCX archive (invalid entry filename length).");
    }
    const name = buf.subarray(nameStart, nameEnd).toString("utf8");

    entries.push({
      name,
      compressionMethod,
      compressedSize,
      uncompressedSize,
      localHeaderOffset,
    });

    cursor = nameEnd + extraLen + commentLen;
  }

  return entries;
}

function readZipEntryBuffer(buf: Buffer, entry: ZipEntryRecord): Buffer {
  if (entry.uncompressedSize > MAX_ENTRY_UNCOMPRESSED_BYTES) {
    throw new Error("DOCX document entry exceeds the safe uncompressed size limit.");
  }
  if (
    entry.compressedSize > 65_536 &&
    entry.uncompressedSize / Math.max(1, entry.compressedSize) > MAX_COMPRESSION_RATIO
  ) {
    throw new Error("DOCX archive exceeded the safe decompression ratio limit.");
  }

  const off = entry.localHeaderOffset;
  if (
    off + 30 > buf.length ||
    buf[off] !== 0x50 ||
    buf[off + 1] !== 0x4b ||
    buf[off + 2] !== 0x03 ||
    buf[off + 3] !== 0x04
  ) {
    throw new Error("Malformed DOCX local file header.");
  }

  const nameLen = buf.readUInt16LE(off + 26);
  const extraLen = buf.readUInt16LE(off + 28);
  const dataStart = off + 30 + nameLen + extraLen;
  const dataEnd = dataStart + entry.compressedSize;
  if (dataStart < 0 || dataEnd > buf.length) {
    throw new Error("Malformed DOCX entry data bounds.");
  }

  const slice = buf.subarray(dataStart, dataEnd);
  if (entry.compressionMethod === 0) {
    return slice;
  }
  if (entry.compressionMethod === 8) {
    const inflated = inflateRawSync(slice, { maxOutputLength: MAX_ENTRY_UNCOMPRESSED_BYTES });
    return inflated;
  }
  throw new Error(`Unsupported DOCX compression method (${entry.compressionMethod}).`);
}

function decodeXmlEntities(text: string): string {
  return text
    .replace(/&#x([0-9a-fA-F]+);/g, (_m, hex: string) => {
      const cp = Number.parseInt(hex, 16);
      return Number.isFinite(cp) && cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : "";
    })
    .replace(/&#([0-9]+);/g, (_m, dec: string) => {
      const cp = Number.parseInt(dec, 10);
      return Number.isFinite(cp) && cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : "";
    })
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'");
}

function extractWordXmlText(xmlRaw: string): string {
  // Defend against XML entity expansion / DOCTYPE tricks
  const xml = xmlRaw.replace(/<!(?:DOCTYPE|ENTITY)[\s\S]*?>/gi, "");

  // Normalize structural WordprocessingML boundaries before stripping tags
  const structured = xml
    .replace(/<w:(?:pPr|rPr|sectPr|tblGrid|tcPr)[\s\S]*?<\/w:(?:pPr|rPr|sectPr|tblGrid|tcPr)>/g, "")
    .replace(/<w:tab\s*\/>/g, "\t")
    .replace(/<w:(?:br|cr)(?:\s+[^>]*)?\/>/g, "\n")
    .replace(/<\/w:tc>/g, " | ")
    .replace(/<\/w:tr>/g, "\n")
    .replace(/<\/w:p>/g, "\n")
    .replace(/<[^>]+>/g, "");

  return decodeXmlEntities(structured)
    .replace(/\u00a0/g, " ")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n[ \t]+/g, "\n")
    .replace(/[ |]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/**
 * Extracts text locally from a Microsoft Word (.docx) OOXML ZIP archive
 * without external dependencies or network access.
 */
export function extractDocxBuffer(buffer: Buffer): { text: string } {
  const entries = readZipCentralDirectory(buffer);

  const docEntry = entries.find((e) => e.name === "word/document.xml");
  if (!docEntry) {
    throw new Error("Malformed DOCX file (missing word/document.xml).");
  }

  const headerEntries = entries
    .filter((e) => /^word\/header\d*\.xml$/i.test(e.name))
    .sort((a, b) => a.name.localeCompare(b.name));
  const footerEntries = entries
    .filter((e) => /^word\/footer\d*\.xml$/i.test(e.name))
    .sort((a, b) => a.name.localeCompare(b.name));

  const chunks: string[] = [];

  for (const h of headerEntries) {
    const txt = extractWordXmlText(readZipEntryBuffer(buffer, h).toString("utf8"));
    if (txt) chunks.push(txt);
  }

  const mainText = extractWordXmlText(readZipEntryBuffer(buffer, docEntry).toString("utf8"));
  if (mainText) chunks.push(mainText);

  for (const f of footerEntries) {
    const txt = extractWordXmlText(readZipEntryBuffer(buffer, f).toString("utf8"));
    if (txt) chunks.push(txt);
  }

  return {
    text: chunks.join("\n\n").replace(/\n{3,}/g, "\n\n").trim(),
  };
}
