import type { EvidenceChunk, EvidenceMetadataValue, SourceType } from '../types/review';
import {
  compactMetadata,
  hasPrivateMarkers,
  inferSourceType,
  makeChunkId,
  parseTimestampWithMeta,
  truncateText,
  VALID_SOURCE_TYPES,
  validateFileBeforeParse,
} from './normalize';
import {
  INGESTION_LIMITS,
  resolveParseOptions,
  type ParseOptions,
  type ParseResult,
} from './types';

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

const RESERVED_KEYS = new Set([
  'id',
  'timestamp',
  'date',
  'createdAt',
  'created_at',
  'start',
  'time',
  'title',
  'summary',
  'name',
  'subject',
  'message',
  'event',
  'excerpt',
  'description',
  'body',
  'notes',
  'details',
  'content',
  'isPrivate',
  'private',
  'confidential',
  'sourceType',
  'tags',
]);

function extractScalarExtraMetadata(item: Record<string, unknown>): Record<string, EvidenceMetadataValue> {
  const extras: Record<string, EvidenceMetadataValue> = {};
  let added = 0;

  for (const [key, val] of Object.entries(item)) {
    if (RESERVED_KEYS.has(key) || added >= 6) continue;
    if (typeof val === 'string' && val.trim().length > 0 && val.length <= 80) {
      extras[key] = val.trim();
      added++;
    } else if (typeof val === 'number' && Number.isFinite(val)) {
      extras[key] = val;
      added++;
    } else if (typeof val === 'boolean') {
      extras[key] = val;
      added++;
    }
  }
  return extras;
}

export function parseJsonFile(
  fileName: string,
  text: string,
  startIndexOrOptions: number | ParseOptions = 0
): ParseResult {
  const opts = resolveParseOptions(startIndexOrOptions);
  validateFileBeforeParse(fileName, text, opts);

  const clean = text.replace(/^\uFEFF/, '').trim();
  if (!clean) {
    throw new Error(`JSON file "${fileName}" is empty.`);
  }

  let parsed: unknown;
  let format: 'json' | 'ndjson' = 'json';
  let skippedCount = 0;
  const warnings: string[] = [];
  const badNdjsonLines: number[] = [];

  try {
    parsed = JSON.parse(clean);
  } catch (err) {
    // Fallback for NDJSON / JSONL exports (one JSON object per line, tolerating partial bad lines)
    const lines = clean
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);

    if (lines.length > 1) {
      const validLineObjects: Record<string, unknown>[] = [];
      for (let i = 0; i < lines.length; i++) {
        try {
          const entry = JSON.parse(lines[i]) as unknown;
          if (isPlainObject(entry)) {
            validLineObjects.push(entry);
          } else {
            skippedCount++;
            badNdjsonLines.push(i + 1);
          }
        } catch {
          skippedCount++;
          badNdjsonLines.push(i + 1);
        }
      }

      if (validLineObjects.length > 0) {
        parsed = validLineObjects;
        format = 'ndjson';
      }
    }

    if (parsed === undefined) {
      throw new Error(
        `Invalid JSON in "${fileName}": ${err instanceof Error ? err.message : 'Syntax error'}`
      );
    }
  }

  if (badNdjsonLines.length > 0) {
    const sample = badNdjsonLines.slice(0, 5).join(', ');
    warnings.push(
      `Skipped ${badNdjsonLines.length} malformed NDJSON line(s) (line ${sample}${
        badNdjsonLines.length > 5 ? ', …' : ''
      }) while preserving valid entries.`
    );
  }

  let rawList: unknown[] = [];
  if (Array.isArray(parsed)) {
    rawList = parsed;
  } else if (isPlainObject(parsed)) {
    const arrayProp = Object.values(parsed).find((v) => Array.isArray(v));
    if (Array.isArray(arrayProp)) {
      rawList = arrayProp;
    } else {
      rawList = [parsed];
    }
  }

  const items: Record<string, unknown>[] = [];
  for (const entry of rawList) {
    if (isPlainObject(entry)) {
      items.push(entry);
    } else {
      skippedCount++;
    }
  }

  if (items.length === 0) {
    throw new Error(`JSON file "${fileName}" did not contain any valid object entries.`);
  }

  if (format === 'json' && skippedCount > 0) {
    warnings.push(`Skipped ${skippedCount} non-object item(s) inside "${fileName}".`);
  }

  const sourceType = inferSourceType(fileName, Object.keys(items[0]).join(' '));
  const chunks: EvidenceChunk[] = [];
  let missingDateCount = 0;
  let truncatedCount = 0;

  for (let idx = 0; idx < items.length; idx++) {
    if (chunks.length >= opts.maxChunksPerFile) {
      truncatedCount = items.length - idx;
      break;
    }

    const item = items[idx];
    const dateVal =
      item.timestamp ?? item.date ?? item.createdAt ?? item.created_at ?? item.start ?? item.time;
    const { timestamp, missingDate } = parseTimestampWithMeta(
      typeof dateVal === 'string' || typeof dateVal === 'number' ? dateVal : undefined,
      opts.fallbackYear
    );
    if (missingDate) missingDateCount++;

    const titleVal =
      item.title ??
      item.summary ??
      item.name ??
      item.subject ??
      item.message ??
      item.event ??
      `Entry ${idx + 1}`;

    const excerptVal =
      item.excerpt ??
      item.description ??
      item.body ??
      item.notes ??
      item.details ??
      item.content ??
      JSON.stringify(item);

    const { text: title } = truncateText(String(titleVal), INGESTION_LIMITS.maxTitleLength);
    const { text: excerpt, truncated } = truncateText(
      String(excerptVal),
      INGESTION_LIMITS.maxExcerptLength
    );

    const isPrivate =
      Boolean(item.isPrivate ?? item.private ?? item.confidential ?? false) ||
      hasPrivateMarkers(`${title} ${excerpt}`);

    const rawSourceType = typeof item.sourceType === 'string' ? item.sourceType : '';
    const resolvedSourceType = VALID_SOURCE_TYPES.has(rawSourceType as SourceType)
      ? (rawSourceType as SourceType)
      : sourceType;

    const tags = Array.isArray(item.tags)
      ? item.tags.filter((t): t is string => typeof t === 'string' && t.trim().length > 0).slice(0, 8)
      : undefined;

    chunks.push({
      id:
        typeof item.id === 'string' && item.id.trim().length > 0
          ? item.id.trim()
          : makeChunkId(fileName, opts.startIndex + chunks.length),
      sourceFile: fileName,
      sourceType: resolvedSourceType,
      timestamp,
      title,
      excerpt,
      isPrivate,
      tags,
      metadata: compactMetadata({
        format,
        entryIndex: idx + 1,
        missingDate,
        truncated: truncated || undefined,
        ...extractScalarExtraMetadata(item),
      }),
    });
  }

  if (missingDateCount > 0) {
    warnings.push(
      `${missingDateCount} JSON record(s) had missing or unparseable dates and defaulted to ${opts.fallbackYear}-01-01.`
    );
  }

  if (truncatedCount > 0) {
    warnings.push(
      `Large JSON export capped at ${opts.maxChunksPerFile} records (${truncatedCount} additional record(s) omitted).`
    );
  }

  return {
    chunks,
    warnings,
    skippedCount,
    missingDateCount,
    truncatedCount,
  };
}
