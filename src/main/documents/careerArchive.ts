import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { basename } from "node:path";
import { deflateRawSync, inflateRawSync } from "node:zlib";
import {
  assertCareerProfileNoSecrets,
  assertRawCareerPayloadWithinLimit,
  CAREER_SCHEMA_VERSION,
  exportCareerProfileJson,
  isCareerProfile,
  isMasterProfile,
  MAX_CAREER_JSON_BYTES,
  migrateCareerProfile,
  normalizeMasterProfile,
  validateCareerRecordShape,
  validateMasterProfile,
  type CareerProfileUnion,
  type MasterProfile,
} from "../../shared/career";
import type { CareerBackupInspection } from "../../shared/api";
import { isPlainObject, stripDangerousKeys } from "../../shared/ipcValidation";
import {
  commitOriginalDocument,
  deleteOriginalDocument,
  isValidStoredFileId,
  resolveSafeOriginalDocumentPath,
} from "./originalDocuments";

export const MAX_CAREER_ARCHIVE_BYTES = 64 * 1024 * 1024;
export const MAX_ARCHIVE_TOTAL_UNCOMPRESSED_BYTES = 80 * 1024 * 1024;
export const MAX_ARCHIVE_ENTRIES = 80;

interface CareerArchiveOriginalEntry {
  documentId: string;
  storedFileId: string;
  fileName: string;
  format: "pdf" | "docx" | "txt";
  sha256: string;
  byteSize: number;
}

interface CareerArchiveManifest {
  format: "eave-career-archive";
  version: 1;
  exportedAt: number;
  profileSha256: string;
  originals: CareerArchiveOriginalEntry[];
  missingOriginals: string[];
}

interface ZipEntryInput {
  name: string;
  data: Buffer;
}

interface ParsedZipEntry {
  name: string;
  compressionMethod: number;
  crc32: number;
  compressedSize: number;
  uncompressedSize: number;
  data: Buffer;
}

interface StagedBackupRestore {
  inspectionId: string;
  kind: "json" | "archive";
  fileName: string;
  profile: MasterProfile;
  originals: Array<{
    storedFileId: string;
    fileName: string;
    format: "pdf" | "docx" | "txt";
    sha256: string;
    data: Buffer;
  }>;
  inspection: CareerBackupInspection;
  createdAt: number;
}

const stagedRestores = new Map<string, StagedBackupRestore>();
const MAX_STAGED_RESTORES = 4;
const STAGED_RESTORE_TTL_MS = 20 * 60 * 1000;

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let j = 0; j < 8; j++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC32_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function sha256Hex(buf: Buffer | string): string {
  return createHash("sha256").update(buf).digest("hex");
}

function pruneStagedRestores(now = Date.now()): void {
  for (const [id, entry] of stagedRestores.entries()) {
    if (now - entry.createdAt > STAGED_RESTORE_TTL_MS) {
      stagedRestores.delete(id);
    }
  }
  while (stagedRestores.size > MAX_STAGED_RESTORES) {
    const oldest = stagedRestores.keys().next().value;
    if (!oldest) break;
    stagedRestores.delete(oldest);
  }
}

export function clearStagedArchiveBackupsForTests(): void {
  stagedRestores.clear();
}

export function isSafeArchiveEntryPath(name: string): boolean {
  if (!name || name.length > 260) return false;
  if (name.includes("\\") || name.includes("\0") || name.startsWith("/") || name.includes("..")) {
    return false;
  }
  if (name === "manifest.json" || name === "career-profile.json") return true;
  if (name.startsWith("originals/")) {
    const inner = name.slice("originals/".length);
    if (!inner || inner.includes("/")) return false;
    return isValidStoredFileId(inner);
  }
  return false;
}

function buildZipBuffer(entries: ZipEntryInput[]): Buffer {
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;

  for (const entry of entries) {
    if (!isSafeArchiveEntryPath(entry.name)) {
      throw new Error(`Unsafe archive entry path: ${entry.name}`);
    }
    const nameBuf = Buffer.from(entry.name, "utf8");
    const raw = entry.data;
    const checksum = crc32(raw);
    const compressed = deflateRawSync(raw);

    const local = Buffer.alloc(30 + nameBuf.length);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6); // UTF-8 filename flag
    local.writeUInt16LE(8, 8); // deflate
    local.writeUInt16LE(0, 10);
    local.writeUInt16LE(0, 12);
    local.writeUInt32LE(checksum, 14);
    local.writeUInt32LE(compressed.length, 18);
    local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);
    nameBuf.copy(local, 30);

    localParts.push(local, compressed);

    const central = Buffer.alloc(46 + nameBuf.length);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(8, 10); // deflate
    central.writeUInt16LE(0, 12);
    central.writeUInt16LE(0, 14);
    central.writeUInt32LE(checksum, 16);
    central.writeUInt32LE(compressed.length, 20);
    central.writeUInt32LE(raw.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(0, 38);
    central.writeUInt32LE(offset, 42);
    nameBuf.copy(central, 46);
    centralParts.push(central);

    offset += local.length + compressed.length;
  }

  const cdBuf = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cdBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, cdBuf, eocd]);
}

function readZipBuffer(buf: Buffer): ParsedZipEntry[] {
  if (buf.length < 22 || buf.length > MAX_CAREER_ARCHIVE_BYTES) {
    throw new Error("Career archive is empty, invalid, or exceeds the 64 MB size limit.");
  }

  // Locate End of Central Directory (0x06054b50) within last 64 KB + 22 bytes
  const minPos = Math.max(0, buf.length - 65_557);
  let eocdOffset = -1;
  for (let pos = buf.length - 22; pos >= minPos; pos--) {
    if (buf.readUInt32LE(pos) === 0x06054b50) {
      eocdOffset = pos;
      break;
    }
  }
  if (eocdOffset < 0) {
    throw new Error("Invalid Career archive (.zip end record not found).");
  }

  const totalEntries = buf.readUInt16LE(eocdOffset + 10);
  const cdSize = buf.readUInt32LE(eocdOffset + 12);
  const cdOffset = buf.readUInt32LE(eocdOffset + 16);

  if (totalEntries === 0 || totalEntries > MAX_ARCHIVE_ENTRIES) {
    throw new Error(`Career archive contains an unsupported entry count (${totalEntries}).`);
  }
  if (cdOffset + cdSize > eocdOffset) {
    throw new Error("Malformed Career archive central directory bounds.");
  }

  const out: ParsedZipEntry[] = [];
  const seenNames = new Set<string>();
  let cursor = cdOffset;
  let totalUncompressed = 0;

  for (let i = 0; i < totalEntries; i++) {
    if (cursor + 46 > eocdOffset || buf.readUInt32LE(cursor) !== 0x02014b50) {
      throw new Error("Malformed Career archive central directory entry.");
    }
    const compressionMethod = buf.readUInt16LE(cursor + 10);
    const expectedCrc = buf.readUInt32LE(cursor + 16);
    const compressedSize = buf.readUInt32LE(cursor + 20);
    const uncompressedSize = buf.readUInt32LE(cursor + 24);
    const nameLen = buf.readUInt16LE(cursor + 28);
    const extraLen = buf.readUInt16LE(cursor + 30);
    const commentLen = buf.readUInt16LE(cursor + 32);
    const localHeaderOffset = buf.readUInt32LE(cursor + 42);

    const nameEnd = cursor + 46 + nameLen;
    if (nameEnd > eocdOffset) {
      throw new Error("Malformed Career archive filename header.");
    }
    const name = buf.subarray(cursor + 46, nameEnd).toString("utf8");
    cursor = nameEnd + extraLen + commentLen;

    if (!isSafeArchiveEntryPath(name)) {
      throw new Error(`Unsafe or unexpected file path inside Career archive: "${name}"`);
    }
    if (seenNames.has(name)) {
      throw new Error(`Duplicate entry inside Career archive: "${name}"`);
    }
    seenNames.add(name);

    if (localHeaderOffset + 30 > cdOffset || buf.readUInt32LE(localHeaderOffset) !== 0x04034b50) {
      throw new Error(`Invalid local header for archive entry "${name}".`);
    }
    const localNameLen = buf.readUInt16LE(localHeaderOffset + 26);
    const localExtraLen = buf.readUInt16LE(localHeaderOffset + 28);
    const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
    const dataEnd = dataStart + compressedSize;
    if (dataEnd > cdOffset || compressedSize > MAX_CAREER_ARCHIVE_BYTES) {
      throw new Error(`Corrupted byte range for archive entry "${name}".`);
    }
    if (uncompressedSize > MAX_ARCHIVE_TOTAL_UNCOMPRESSED_BYTES) {
      throw new Error(`Archive entry "${name}" exceeds allowed decompressed size limit.`);
    }

    const compressedSlice = buf.subarray(dataStart, dataEnd);
    let data: Buffer;
    if (compressionMethod === 0) {
      data = Buffer.from(compressedSlice);
    } else if (compressionMethod === 8) {
      data = inflateRawSync(compressedSlice, {
        maxOutputLength: MAX_ARCHIVE_TOTAL_UNCOMPRESSED_BYTES,
      });
    } else {
      throw new Error(`Unsupported ZIP compression method (${compressionMethod}) for "${name}".`);
    }

    if (data.length !== uncompressedSize) {
      throw new Error(`Archive entry "${name}" size mismatch after decompression.`);
    }
    totalUncompressed += data.length;
    if (totalUncompressed > MAX_ARCHIVE_TOTAL_UNCOMPRESSED_BYTES) {
      throw new Error("Career archive decompressed payload exceeds the 80 MB safety limit.");
    }

    if (crc32(data) !== expectedCrc) {
      throw new Error(`Archive checksum (CRC-32) mismatch for "${name}".`);
    }

    out.push({
      name,
      compressionMethod,
      crc32: expectedCrc,
      compressedSize,
      uncompressedSize,
      data,
    });
  }

  return out;
}

function validateBackupProfilePayload(rawText: string): MasterProfile {
  if (rawText.length > MAX_CAREER_JSON_BYTES) {
    throw new Error("Career backup profile JSON exceeds the 8 MB limit.");
  }
  const parsed: unknown = JSON.parse(rawText);
  if (!isPlainObject(parsed)) {
    throw new Error("Invalid Career Profile backup format.");
  }
  assertRawCareerPayloadWithinLimit(parsed, MAX_CAREER_JSON_BYTES);
  const stripped = stripDangerousKeys(parsed);

  if (typeof stripped.schemaVersion === "number" && stripped.schemaVersion > CAREER_SCHEMA_VERSION) {
    throw new Error(
      `This Career data was created by a newer version of Eave (schema v${stripped.schemaVersion}; supported up to v${CAREER_SCHEMA_VERSION}). Update Eave before importing it.`,
    );
  }
  if (typeof stripped.schemaVersion === "number" && stripped.schemaVersion >= CAREER_SCHEMA_VERSION) {
    if (!validateMasterProfile(stripped)) {
      throw new Error("Invalid MasterProfile backup format.");
    }
  } else {
    validateCareerRecordShape(stripped, { requireFullSchema: false });
  }
  assertCareerProfileNoSecrets(stripped);

  const migrated = migrateCareerProfile(stripped);
  return isCareerProfile(migrated)
    ? normalizeMasterProfile(migrateCareerProfile(migrated))
    : normalizeMasterProfile(migrated);
}

function profileHasMeaningfulData(profile: CareerProfileUnion): boolean {
  const drafts = isMasterProfile(profile) ? profile.cvDrafts : profile.resumeVersions;
  const hasSessions =
    isMasterProfile(profile) &&
    ((profile.interviewSessions?.length ?? 0) > 0 ||
      (profile.liveInterviewSessions?.length ?? 0) > 0 ||
      (profile.interviewConfigs?.length ?? 0) > 0);
  return Boolean(
    profile.identity.fullName.trim() ||
      profile.identity.headline.trim() ||
      profile.experience.length > 0 ||
      profile.skills.length > 0 ||
      profile.summaries.length > 0 ||
      drafts.length > 0 ||
      profile.sourceDocuments.length > 0 ||
      hasSessions,
  );
}

function buildBackupSummaryAndConflicts(
  profile: MasterProfile,
  currentCareer: CareerProfileUnion,
  verifiedOriginalsCount: number,
  originalsBundledCount: number,
  warnings: string[],
): {
  profileSummary: NonNullable<CareerBackupInspection["profileSummary"]>;
  conflictingCvIds: string[];
  conflictingSessionIds: string[];
} {
  const currentCvIds = new Set(
    (isMasterProfile(currentCareer) ? currentCareer.cvDrafts : currentCareer.resumeVersions).map(
      (d) => d.id,
    ),
  );
  const currentSessionIds = new Set<string>(
    isMasterProfile(currentCareer)
      ? [
          ...(currentCareer.interviewSessions ?? []).map((s) => s.id),
          ...(currentCareer.liveInterviewSessions ?? []).map((s) => s.id),
        ]
      : [],
  );

  const conflictingCvIds = profile.cvDrafts
    .map((d) => d.id)
    .filter((id) => currentCvIds.has(id));
  const conflictingSessionIds = [
    ...(profile.interviewSessions ?? []).map((s) => s.id),
    ...(profile.liveInterviewSessions ?? []).map((s) => s.id),
  ].filter((id) => currentSessionIds.has(id));

  if (conflictingCvIds.length > 0 || conflictingSessionIds.length > 0) {
    warnings.push(
      `Matching records found: restoring will replace ${conflictingCvIds.length} CV(s) and ${conflictingSessionIds.length} interview session(s) in your current workspace (a safety copy is saved first).`,
    );
  }

  const practiceSessions = profile.interviewSessions ?? [];
  const liveSessions = profile.liveInterviewSessions ?? [];
  const liveRecapCount = liveSessions.filter(
    (s) => Boolean(s.savedRecap) || (s.savedTranscript?.length ?? 0) > 0,
  ).length;

  return {
    conflictingCvIds,
    conflictingSessionIds,
    profileSummary: {
      fullName: profile.identity.fullName,
      headline: profile.identity.headline,
      updatedAt: profile.updatedAt,
      experienceCount: profile.experience.length,
      skillsCount: profile.skills.length,
      draftCount: profile.cvDrafts.length,
      originalsMetadataCount: profile.sourceDocuments.length,
      originalsBundledCount,
      verifiedOriginalsCount,
      interviewConfigCount: profile.interviewConfigs?.length ?? 0,
      practiceSessionCount: practiceSessions.length,
      liveSessionCount: liveSessions.length,
      liveRecapCount,
    },
  };
}

/**
 * Builds a self-contained Complete Career Archive (`.zip`) containing:
 * - `manifest.json` (version + SHA-256 checksums for every file)
 * - `career-profile.json`
 * - `originals/<storedFileId>` for all available preserved original PDFs/DOCX/TXTs
 */
export function buildCompleteCareerArchive(career: CareerProfileUnion): {
  archiveBuffer: Buffer;
  bundledOriginalsCount: number;
  missingOriginals: string[];
} {
  const jsonText = exportCareerProfileJson(career);
  const profileBuf = Buffer.from(jsonText, "utf-8");
  const profileSha256 = sha256Hex(profileBuf);

  const originalsManifest: CareerArchiveOriginalEntry[] = [];
  const missingOriginals: string[] = [];
  const entries: ZipEntryInput[] = [];
  const seenStoredIds = new Set<string>();

  for (const doc of career.sourceDocuments) {
    if (!doc.storedFileId || seenStoredIds.has(doc.storedFileId)) continue;
    seenStoredIds.add(doc.storedFileId);
    const safePath = resolveSafeOriginalDocumentPath(doc.storedFileId);
    if (!safePath || !existsSync(safePath)) {
      missingOriginals.push(doc.fileName || doc.storedFileId);
      continue;
    }
    const fileBuf = readFileSync(safePath);
    const actualSha = sha256Hex(fileBuf);
    entries.push({
      name: `originals/${doc.storedFileId}`,
      data: fileBuf,
    });
    originalsManifest.push({
      documentId: doc.id,
      storedFileId: doc.storedFileId,
      fileName: doc.fileName,
      format: doc.format,
      sha256: actualSha,
      byteSize: fileBuf.byteLength,
    });
  }

  const manifest: CareerArchiveManifest = {
    format: "eave-career-archive",
    version: 1,
    exportedAt: Date.now(),
    profileSha256,
    originals: originalsManifest,
    missingOriginals,
  };

  entries.unshift(
    { name: "manifest.json", data: Buffer.from(JSON.stringify(manifest, null, 2), "utf-8") },
    { name: "career-profile.json", data: profileBuf },
  );

  return {
    archiveBuffer: buildZipBuffer(entries),
    bundledOriginalsCount: originalsManifest.length,
    missingOriginals,
  };
}

/**
 * Inspects either a Portable JSON backup or a Complete Career Archive (`.zip`)
 * WITHOUT mutating persisted Career storage, returning checksum, missing-file,
 * and recency warnings plus a `stagingId` (`inspectionId`) for explicit confirmation.
 */
export function inspectAndStageCareerBackup(params: {
  fileName: string;
  buffer: Buffer | Uint8Array;
  currentCareer: CareerProfileUnion;
}): { inspectionId?: string; inspection: CareerBackupInspection } {
  pruneStagedRestores();
  const safeName = basename(params.fileName.trim()) || "career-backup";
  const buf = Buffer.isBuffer(params.buffer) ? params.buffer : Buffer.from(params.buffer);
  const currentHasData = profileHasMeaningfulData(params.currentCareer);
  const currentUpdatedAt = params.currentCareer.updatedAt;

  const isZipSignature = buf.length >= 4 && buf.readUInt32LE(0) === 0x04034b50;
  const isZipExt = safeName.toLowerCase().endsWith(".zip");

  try {
    if (isZipSignature || isZipExt) {
      const entries = readZipBuffer(buf);
      const manifestEntry = entries.find((e) => e.name === "manifest.json");
      const profileEntry = entries.find((e) => e.name === "career-profile.json");

      if (!manifestEntry || !profileEntry) {
        return {
          inspection: {
            ok: false,
            kind: "archive",
            fileName: safeName,
            error: "Incomplete Career archive: missing manifest.json or career-profile.json.",
            warnings: [],
            hashMismatches: [],
            missingOriginals: [],
            isOlderThanCurrent: false,
            currentUpdatedAt,
            hasExistingCareerData: currentHasData,
          },
        };
      }

      const manifestRaw: unknown = JSON.parse(manifestEntry.data.toString("utf8"));
      if (
        !isPlainObject(manifestRaw) ||
        manifestRaw.format !== "eave-career-archive" ||
        manifestRaw.version !== 1 ||
        typeof manifestRaw.profileSha256 !== "string" ||
        !Array.isArray(manifestRaw.originals)
      ) {
        return {
          inspection: {
            ok: false,
            kind: "archive",
            fileName: safeName,
            error: "Invalid or unrecognized Career archive manifest.",
            warnings: [],
            hashMismatches: [],
            missingOriginals: [],
            isOlderThanCurrent: false,
            currentUpdatedAt,
            hasExistingCareerData: currentHasData,
          },
        };
      }

      const manifest = manifestRaw as unknown as CareerArchiveManifest;
      const hashMismatches: string[] = [];
      const missingOriginals: string[] = Array.isArray(manifest.missingOriginals)
        ? [...manifest.missingOriginals.filter((x) => typeof x === "string")]
        : [];
      const warnings: string[] = [];

      const actualProfileSha = sha256Hex(profileEntry.data);
      if (actualProfileSha !== manifest.profileSha256) {
        hashMismatches.push("career-profile.json");
      }

      const profile = validateBackupProfilePayload(profileEntry.data.toString("utf8"));

      const originalEntryMap = new Map<string, ParsedZipEntry>();
      for (const entry of entries) {
        if (entry.name.startsWith("originals/")) {
          originalEntryMap.set(entry.name.slice("originals/".length), entry);
        }
      }

      const verifiedOriginals: StagedBackupRestore["originals"] = [];
      for (const item of manifest.originals) {
        if (!isPlainObject(item) || typeof item.storedFileId !== "string") continue;
        const zipFile = originalEntryMap.get(item.storedFileId);
        if (!zipFile) {
          missingOriginals.push(item.fileName || item.storedFileId);
          continue;
        }
        const actualSha = sha256Hex(zipFile.data);
        if (item.sha256 && actualSha !== item.sha256) {
          hashMismatches.push(item.fileName || item.storedFileId);
          continue;
        }
        const docRecord = profile.sourceDocuments.find((d) => d.storedFileId === item.storedFileId);
        if (docRecord?.sha256 && docRecord.sha256 !== actualSha) {
          hashMismatches.push(item.fileName || item.storedFileId);
          continue;
        }
        verifiedOriginals.push({
          storedFileId: item.storedFileId,
          fileName: item.fileName || docRecord?.fileName || item.storedFileId,
          format:
            item.format === "pdf" || item.format === "docx" || item.format === "txt"
              ? item.format
              : docRecord?.format ?? "pdf",
          sha256: actualSha,
          data: zipFile.data,
        });
      }

      // Also detect any sourceDocument that claimed binaryPreserved but wasn't in manifest/entries
      for (const doc of profile.sourceDocuments) {
        if (
          doc.binaryPreserved &&
          doc.storedFileId &&
          !verifiedOriginals.some((v) => v.storedFileId === doc.storedFileId) &&
          !hashMismatches.includes(doc.fileName || doc.storedFileId) &&
          !missingOriginals.includes(doc.fileName || doc.storedFileId)
        ) {
          missingOriginals.push(doc.fileName || doc.storedFileId);
        }
      }

      if (hashMismatches.length > 0) {
        return {
          inspection: {
            ok: false,
            kind: "archive",
            fileName: safeName,
            error: `Integrity check failed — SHA-256 hash mismatch for: ${hashMismatches.join(", ")}. Restore blocked for safety.`,
            warnings,
            hashMismatches,
            missingOriginals,
            isOlderThanCurrent: profile.updatedAt < currentUpdatedAt,
            currentUpdatedAt,
            hasExistingCareerData: currentHasData,
          },
        };
      }

      if (missingOriginals.length > 0) {
        warnings.push(
          `Incomplete archive: ${missingOriginals.length} referenced original file${missingOriginals.length === 1 ? " is" : "s are"} missing (${missingOriginals.join(", ")}). Their text metadata remains preserved.`,
        );
      }

      const isOlderThanCurrent = currentHasData && profile.updatedAt < currentUpdatedAt;
      if (isOlderThanCurrent) {
        warnings.push(
          "This backup is older than your current Career workspace. Restoring it will replace newer edits (a .bak copy will be saved first).",
        );
      }

      const summaryAndConflicts = buildBackupSummaryAndConflicts(
        profile,
        params.currentCareer,
        verifiedOriginals.length,
        verifiedOriginals.length,
        warnings,
      );

      const inspection: CareerBackupInspection = {
        ok: true,
        kind: "archive",
        fileName: safeName,
        profileSummary: summaryAndConflicts.profileSummary,
        warnings,
        hashMismatches: [],
        missingOriginals,
        conflictingCvIds: summaryAndConflicts.conflictingCvIds,
        conflictingSessionIds: summaryAndConflicts.conflictingSessionIds,
        isOlderThanCurrent,
        currentUpdatedAt,
        hasExistingCareerData: currentHasData,
      };

      const inspectionId = `bkp-${sha256Hex(buf).slice(0, 12)}-${Date.now().toString(36)}`;
      stagedRestores.set(inspectionId, {
        inspectionId,
        kind: "archive",
        fileName: safeName,
        profile,
        originals: verifiedOriginals,
        inspection,
        createdAt: Date.now(),
      });

      return { inspectionId, inspection };
    }

    // Portable JSON backup path
    const jsonText = buf.toString("utf8");
    const profile = validateBackupProfilePayload(jsonText);
    const warnings: string[] = [];
    const missingOriginals = profile.sourceDocuments
      .filter((d) => d.binaryPreserved || Boolean(d.storedFileId))
      .map((d) => d.fileName);

    if (profile.sourceDocuments.length > 0) {
      warnings.push(
        "Portable JSON backups include original-document metadata and hashes only — actual PDF/DOCX binary files are not bundled in .json files.",
      );
    }

    const isOlderThanCurrent = currentHasData && profile.updatedAt < currentUpdatedAt;
    if (isOlderThanCurrent) {
      warnings.push(
        "This backup is older than your current Career workspace. Restoring it will replace newer edits (a .bak copy will be saved first).",
      );
    }

    const summaryAndConflicts = buildBackupSummaryAndConflicts(
      profile,
      params.currentCareer,
      0,
      0,
      warnings,
    );

    const inspection: CareerBackupInspection = {
      ok: true,
      kind: "json",
      fileName: safeName,
      profileSummary: summaryAndConflicts.profileSummary,
      warnings,
      hashMismatches: [],
      missingOriginals,
      conflictingCvIds: summaryAndConflicts.conflictingCvIds,
      conflictingSessionIds: summaryAndConflicts.conflictingSessionIds,
      isOlderThanCurrent,
      currentUpdatedAt,
      hasExistingCareerData: currentHasData,
    };

    const inspectionId = `bkp-${sha256Hex(buf).slice(0, 12)}-${Date.now().toString(36)}`;
    stagedRestores.set(inspectionId, {
      inspectionId,
      kind: "json",
      fileName: safeName,
      profile,
      originals: [],
      inspection,
      createdAt: Date.now(),
    });

    return { inspectionId, inspection };
  } catch (err) {
    return {
      inspection: {
        ok: false,
        kind: isZipSignature || isZipExt ? "archive" : "json",
        fileName: safeName,
        error: err instanceof Error ? err.message : "Could not validate Career backup file.",
        warnings: [],
        hashMismatches: [],
        missingOriginals: [],
        isOlderThanCurrent: false,
        currentUpdatedAt,
        hasExistingCareerData: currentHasData,
      },
    };
  }
}

/**
 * Commits a previously inspected & staged backup into Career storage:
 * restores bundled original files cleanly with SHA-256 verification and
 * reconciles `binaryPreserved` flags accurately when files exist locally.
 */
export function commitStagedBackupRestore(
  inspectionId: string,
  saveProfileFn: (next: CareerProfileUnion) => CareerProfileUnion,
): CareerProfileUnion {
  pruneStagedRestores();
  const staged = stagedRestores.get(inspectionId);
  if (!staged) {
    throw new Error("Backup review session expired or could not be found. Re-select the backup file.");
  }

  const existingBefore = new Set(
    staged.profile.sourceDocuments
      .map((d) => d.storedFileId)
      .filter((id): id is string => Boolean(id && resolveSafeOriginalDocumentPath(id))),
  );
  const restoredStoredIds = new Set<string>();
  const newlyWrittenIds: string[] = [];
  try {
    for (const orig of staged.originals) {
      const committed = commitOriginalDocument({
        fileName: orig.fileName,
        format: orig.format,
        data: orig.data,
      });
      if (!existingBefore.has(committed.storedFileId)) {
        newlyWrittenIds.push(committed.storedFileId);
      }
      if (committed.sha256 !== orig.sha256) {
        throw new Error(`Restored file hash mismatch for "${orig.fileName}".`);
      }
      restoredStoredIds.add(committed.storedFileId);
    }

    const reconciledDocs = staged.profile.sourceDocuments.map((doc) => {
      const existsLocally = Boolean(
        doc.storedFileId &&
          (restoredStoredIds.has(doc.storedFileId) || resolveSafeOriginalDocumentPath(doc.storedFileId)),
      );
      return {
        ...doc,
        binaryPreserved: existsLocally,
      };
    });

    const nextProfile = normalizeMasterProfile({
      ...staged.profile,
      sourceDocuments: reconciledDocs,
    });

    const saved = saveProfileFn(nextProfile);
    stagedRestores.delete(inspectionId);
    return saved;
  } catch (err) {
    for (const id of newlyWrittenIds) {
      try {
        deleteOriginalDocument(id);
      } catch {
        // Best-effort rollback of newly restored binaries when commit fails.
      }
    }
    throw err;
  }
}
