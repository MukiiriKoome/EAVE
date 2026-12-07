import { basename } from "node:path";
import {
  assessCvExtractionQuality,
  detectCvFormat,
  MAX_CV_EXTRACTED_CHARS,
  MAX_CV_FILE_BYTES,
  parseResumeText,
  type CvExtractionWarning,
  type DocumentExtractionResult,
} from "../../shared/cvImport";
import { extractDocxBuffer } from "./docxParser";
import { EncryptedPdfError, extractPdfBuffer, MalformedPdfError } from "./pdfParser";
import { extractTxtBuffer } from "./txtParser";

export interface ExtractResumeInput {
  fileName: string;
  buffer: Buffer | Uint8Array;
  mimeType?: string;
}

/**
 * Validates and extracts text locally from a CV/resume document (PDF, DOCX, or TXT).
 * Never uploads document contents externally and never logs document text or PII.
 */
export async function extractResumeDocument(
  input: ExtractResumeInput,
): Promise<DocumentExtractionResult> {
  const safeName = basename(input.fileName.trim()) || "resume";
  const format = detectCvFormat(safeName, input.mimeType);
  if (!format) {
    return {
      ok: false,
      fileName: safeName,
      format: "unknown",
      errorCode: "unsupported-format",
      message: "Unsupported file format. Please choose a PDF (.pdf), Word (.docx), or plain text (.txt) file.",
    };
  }

  const buf = Buffer.isBuffer(input.buffer) ? input.buffer : Buffer.from(input.buffer);
  if (buf.length === 0) {
    return {
      ok: false,
      fileName: safeName,
      format,
      errorCode: "empty-file",
      message: `"${safeName}" is empty. Choose a file with resume or CV text.`,
    };
  }

  if (buf.length > MAX_CV_FILE_BYTES) {
    const limitMb = Math.round(MAX_CV_FILE_BYTES / (1024 * 1024));
    return {
      ok: false,
      fileName: safeName,
      format,
      errorCode: "file-too-large",
      message: `"${safeName}" exceeds the ${limitMb} MB local import limit.`,
    };
  }

  const warnings: CvExtractionWarning[] = [];
  let rawText = "";
  let pageCount: number | undefined;
  let isLikelyScanned = false;
  let ocrUsed = false;
  let ocrMissingTools: ("pdftoppm" | "tesseract")[] = [];
  let ocrPageLimitHit = false;

  try {
    if (format === "txt") {
      const res = extractTxtBuffer(buf);
      rawText = res.text;
    } else if (format === "docx") {
      const res = extractDocxBuffer(buf);
      rawText = res.text;
    } else {
      const res = await extractPdfBuffer(buf);
      rawText = res.text;
      pageCount = res.pageCount;
      isLikelyScanned = res.isLikelyScanned;
      ocrUsed = Boolean(res.ocrUsed);
      ocrMissingTools = res.ocrMissingTools ?? [];
      ocrPageLimitHit = Boolean(res.ocrPageLimitHit);
    }
  } catch (err) {
    if (err instanceof EncryptedPdfError) {
      return {
        ok: false,
        fileName: safeName,
        format,
        errorCode: "encrypted-pdf",
        message: err.message,
      };
    }
    if (err instanceof MalformedPdfError) {
      return {
        ok: false,
        fileName: safeName,
        format,
        errorCode: "malformed-file",
        message: err.message,
      };
    }
    const rawMsg = err instanceof Error && err.message ? err.message : "";
    const isMalformedDocx = rawMsg.toLowerCase().includes("malformed docx") || rawMsg.toLowerCase().includes("zip");
    return {
      ok: false,
      fileName: safeName,
      format,
      errorCode: isMalformedDocx ? "malformed-file" : "extraction-failed",
      message: isMalformedDocx
        ? rawMsg
        : `Could not read the structure of "${safeName}". Try re-exporting it as a standard text-based PDF, Word (.docx), or plain text (.txt) file.`,
    };
  }

  let text = rawText.trim();
  if (!text) {
    if (format === "pdf" && isLikelyScanned) {
      const missingNote =
        ocrMissingTools.length > 0
          ? ` Local OCR requires ${ocrMissingTools.join(" and ")} installed on this computer.`
          : "";
      return {
        ok: false,
        fileName: safeName,
        format,
        errorCode: "no-extractable-text",
        isLikelyScanned: true,
        message: `This PDF appears to be scanned or image-only and no local OCR engine could extract readable text.${missingNote} Export a text-based PDF from Word/Google Docs, run local OCR (e.g. ocrmypdf / tesseract), or import a .docx or .txt version instead.`,
      };
    }
    return {
      ok: false,
      fileName: safeName,
      format,
      errorCode: "no-extractable-text",
      message: `No readable text was found inside "${safeName}".`,
    };
  }

  if (text.length > MAX_CV_EXTRACTED_CHARS) {
    text = text.slice(0, MAX_CV_EXTRACTED_CHARS).trimEnd();
    warnings.push({
      code: "truncated-text",
      message: `Document text was capped at ${MAX_CV_EXTRACTED_CHARS.toLocaleString()} characters.`,
    });
  }

  if (ocrUsed) {
    warnings.push({
      code: "ocr-applied",
      message: "Local OCR was used to recover text from this PDF — please review extracted dates, links, and bullets carefully before applying.",
    });
    if (ocrPageLimitHit) {
      warnings.push({
        code: "partial-extraction",
        message: `Local OCR processed the first 6 of ${pageCount ?? "multiple"} pages. Pages after page 6 were not OCR'd.`,
      });
    }
  } else if (isLikelyScanned && ocrMissingTools.length > 0) {
    warnings.push({
      code: "partial-extraction",
      message: `Local OCR could not run because ${ocrMissingTools.join(" and ")} ${ocrMissingTools.length > 1 ? "are" : "is"} not installed on this device.`,
    });
  }

  if (isLikelyScanned) {
    warnings.push({
      code: "scanned-pdf",
      message:
        "Very little text was detected in this PDF — it may contain scanned pages. Review the extracted text carefully, correct it manually, or try AI-assisted extraction.",
    });
  }

  const qualityReport = assessCvExtractionQuality({
    text,
    format,
    byteSize: buf.byteLength,
    pageCount,
    isLikelyScanned,
    parsed: parseResumeText(text),
  });

  if (qualityReport.status !== "ok") {
    warnings.push({
      code: "quality-needs-review",
      message:
        qualityReport.status === "poor"
          ? "Extraction quality is poor — Eave will keep this unverified and will not overwrite your trusted Master CV automatically."
          : "Some formatting or extraction issues were detected — review the extracted details before saving.",
    });
  }

  return {
    ok: true,
    fileName: safeName,
    format,
    text,
    charCount: text.length,
    pageCount,
    isLikelyScanned,
    ocrUsed,
    warnings,
    qualityReport,
  };
}
