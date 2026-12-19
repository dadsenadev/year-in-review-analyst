import type { EvidenceChunk } from '../types/review';
import { parseCsvFile, parseCsvRows, parseCsvRowsDetailed } from './csvParser';
import { parseIcsFile } from './icsParser';
import { parseJsonFile } from './jsonParser';
import {
  computeChunkContentFingerprint,
  deduplicateEvidenceChunks,
  formatBytes,
  inferSourceType,
  normalizeTimestamp,
  parseTimestampWithMeta,
} from './normalize';
import { parseMarkdownOrTextFile } from './textParser';
import {
  INGESTION_LIMITS,
  resolveParseOptions,
  type FileParseOutcome,
  type ParseOptions,
  type ParseResult,
} from './types';

export {
  INGESTION_LIMITS,
  computeChunkContentFingerprint,
  deduplicateEvidenceChunks,
  formatBytes,
  inferSourceType,
  normalizeTimestamp,
  parseCsvFile,
  parseCsvRows,
  parseCsvRowsDetailed,
  parseIcsFile,
  parseJsonFile,
  parseMarkdownOrTextFile,
  parseTimestampWithMeta,
};
export type { FileParseOutcome, ParseOptions, ParseResult };

export function parseArtifactFile(
  fileName: string,
  content: string,
  existingCountOrOptions: number | ParseOptions = 0
): ParseResult {
  const ext = fileName.split('.').pop()?.toLowerCase() ?? '';
  if (ext === 'csv') return parseCsvFile(fileName, content, existingCountOrOptions);
  if (ext === 'json' || ext === 'jsonl' || ext === 'ndjson') {
    return parseJsonFile(fileName, content, existingCountOrOptions);
  }
  if (ext === 'ics') return parseIcsFile(fileName, content, existingCountOrOptions);
  if (ext === 'md' || ext === 'markdown' || ext === 'txt') {
    return parseMarkdownOrTextFile(fileName, content, existingCountOrOptions);
  }
  throw new Error(
    `Unsupported file format ".${ext || 'unknown'}" for "${fileName}". Supported formats: CSV, JSON/NDJSON, ICS, Markdown (.md), and TXT.`
  );
}

export interface FileLikeInput {
  name: string;
  size: number;
  text: () => Promise<string>;
}

/**
 * Ingests a batch of browser File objects with per-file error isolation and
 * upfront file-size checks so malformed or oversized files never crash or block valid files.
 */
export async function parseArtifactBatch(
  files: FileLikeInput[],
  options: Omit<ParseOptions, 'fileSizeBytes'> = {}
): Promise<{
  chunks: EvidenceChunk[];
  outcomes: FileParseOutcome[];
  totalDuplicateCount: number;
  totalTruncatedCount: number;
}> {
  const opts = resolveParseOptions(options);
  const existingChunks = options.existingChunks ?? [];
  const allChunks: EvidenceChunk[] = [];
  const outcomes: FileParseOutcome[] = [];
  let totalDuplicateCount = 0;
  let totalTruncatedCount = 0;

  for (const file of files) {
    if (file.size > opts.maxFileSizeBytes) {
      outcomes.push({
        fileName: file.name,
        fileSizeBytes: file.size,
        ok: false,
        chunks: [],
        warnings: [],
        error: `File is too large (${formatBytes(file.size)}). Maximum allowed size is ${formatBytes(
          opts.maxFileSizeBytes
        )}—split the export into smaller files and retry.`,
        skippedCount: 0,
        missingDateCount: 0,
        truncatedCount: 0,
        duplicateCount: 0,
        excerptTruncatedCount: 0,
      });
      continue;
    }

    try {
      const content = await file.text();
      const result = parseArtifactFile(file.name, content, {
        ...opts,
        startIndex: opts.startIndex + existingChunks.length + allChunks.length,
        fileSizeBytes: file.size,
      });

      const { uniqueChunks, duplicateCount } = deduplicateEvidenceChunks(
        [...existingChunks, ...allChunks],
        result.chunks
      );
      const excerptTruncatedCount = uniqueChunks.filter((c) => c.metadata?.truncated).length;
      const warnings = [...result.warnings];

      if (duplicateCount > 0) {
        warnings.push(
          `Deduplicated ${duplicateCount} identical record(s) already present in the archive.`
        );
      }
      if (excerptTruncatedCount > 0) {
        warnings.push(
          `Trimmed ${excerptTruncatedCount} long excerpt(s) to ${INGESTION_LIMITS.maxExcerptLength} characters.`
        );
      }

      totalDuplicateCount += duplicateCount;
      totalTruncatedCount += result.truncatedCount;
      allChunks.push(...uniqueChunks);

      outcomes.push({
        fileName: file.name,
        fileSizeBytes: file.size,
        ok: true,
        chunks: uniqueChunks,
        warnings,
        skippedCount: result.skippedCount,
        missingDateCount: result.missingDateCount,
        truncatedCount: result.truncatedCount,
        duplicateCount,
        excerptTruncatedCount,
      });
    } catch (err) {
      outcomes.push({
        fileName: file.name,
        fileSizeBytes: file.size,
        ok: false,
        chunks: [],
        warnings: [],
        error: err instanceof Error ? err.message : `Failed to parse "${file.name}".`,
        skippedCount: 0,
        missingDateCount: 0,
        truncatedCount: 0,
        duplicateCount: 0,
        excerptTruncatedCount: 0,
      });
    }
  }

  return {
    chunks: allChunks,
    outcomes,
    totalDuplicateCount,
    totalTruncatedCount,
  };
}
