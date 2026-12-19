import type { EvidenceChunk } from '../types/review';

export const INGESTION_LIMITS = {
  /** Hard file-size ceiling (5 MB) to avoid freezing the browser or exhausting localStorage */
  maxFileSizeBytes: 5 * 1024 * 1024,
  /** Maximum normalized EvidenceChunks kept from a single uploaded file */
  maxChunksPerFile: 250,
  /** Maximum title length per EvidenceChunk */
  maxTitleLength: 140,
  /** Maximum excerpt length per EvidenceChunk */
  maxExcerptLength: 600,
  /** Maximum characters per Markdown/TXT section before automatic sub-chunking */
  maxTextSectionChars: 1400,
} as const;

export interface ParseOptions {
  startIndex?: number;
  fallbackYear?: number;
  fileSizeBytes?: number;
  maxFileSizeBytes?: number;
  maxChunksPerFile?: number;
  existingChunks?: EvidenceChunk[];
}

export interface ParseResult {
  chunks: EvidenceChunk[];
  warnings: string[];
  skippedCount: number;
  missingDateCount: number;
  truncatedCount: number;
  duplicateCount?: number;
  excerptTruncatedCount?: number;
}

export interface FileParseOutcome {
  fileName: string;
  fileSizeBytes?: number;
  ok: boolean;
  chunks: EvidenceChunk[];
  warnings: string[];
  error?: string;
  skippedCount: number;
  missingDateCount: number;
  truncatedCount: number;
  duplicateCount?: number;
  excerptTruncatedCount?: number;
}

export function resolveParseOptions(
  startIndexOrOptions: number | ParseOptions = 0
): Required<Pick<ParseOptions, 'startIndex' | 'fallbackYear' | 'maxFileSizeBytes' | 'maxChunksPerFile'>> &
  Pick<ParseOptions, 'fileSizeBytes'> {
  if (typeof startIndexOrOptions === 'number') {
    return {
      startIndex: startIndexOrOptions,
      fallbackYear: 2026,
      maxFileSizeBytes: INGESTION_LIMITS.maxFileSizeBytes,
      maxChunksPerFile: INGESTION_LIMITS.maxChunksPerFile,
    };
  }
  return {
    startIndex: startIndexOrOptions.startIndex ?? 0,
    fallbackYear: startIndexOrOptions.fallbackYear ?? 2026,
    fileSizeBytes: startIndexOrOptions.fileSizeBytes,
    maxFileSizeBytes: startIndexOrOptions.maxFileSizeBytes ?? INGESTION_LIMITS.maxFileSizeBytes,
    maxChunksPerFile: startIndexOrOptions.maxChunksPerFile ?? INGESTION_LIMITS.maxChunksPerFile,
  };
}
