/**
 * Local plain-text (.txt) resume extractor.
 * Supports UTF-8 (with or without BOM), UTF-16LE, and UTF-16BE while rejecting binary blobs.
 */
export function extractTxtBuffer(buffer: Buffer): { text: string } {
  if (buffer.length === 0) {
    throw new Error("The selected text file is empty.");
  }

  let decoded: string;
  if (buffer.length >= 2 && buffer[0] === 0xff && buffer[1] === 0xfe) {
    decoded = buffer.subarray(2).toString("utf16le");
  } else if (buffer.length >= 2 && buffer[0] === 0xfe && buffer[1] === 0xff) {
    // Swap bytes for UTF-16BE -> UTF-16LE
    const body = Buffer.from(buffer.subarray(2));
    if (body.length % 2 === 1) {
      throw new Error("Malformed UTF-16BE text file.");
    }
    body.swap16();
    decoded = body.toString("utf16le");
  } else if (
    buffer.length >= 3 &&
    buffer[0] === 0xef &&
    buffer[1] === 0xbb &&
    buffer[2] === 0xbf
  ) {
    decoded = buffer.subarray(3).toString("utf8");
  } else {
    // Reject obvious binary payloads containing NUL bytes
    const sampleLen = Math.min(buffer.length, 8192);
    let nulCount = 0;
    for (let i = 0; i < sampleLen; i++) {
      if (buffer[i] === 0) nulCount += 1;
    }
    if (nulCount > 0) {
      throw new Error("The file appears to contain binary data rather than UTF-8 text.");
    }
    decoded = buffer.toString("utf8");
  }

  let controlCount = 0;
  const checkLen = Math.min(decoded.length, 16_384);
  for (let i = 0; i < checkLen; i++) {
    const code = decoded.charCodeAt(i);
    if (code < 32 && code !== 9 && code !== 10 && code !== 13) {
      controlCount += 1;
    }
  }
  if (checkLen > 0 && controlCount / checkLen > 0.05) {
    throw new Error("The file does not appear to contain readable plain text.");
  }

  const cleaned = decoded
    .replace(/\r\n?/g, "\n")
    .replace(/\u00a0/g, " ")
    .replace(/\n{4,}/g, "\n\n\n")
    .trim();

  return { text: cleaned };
}
