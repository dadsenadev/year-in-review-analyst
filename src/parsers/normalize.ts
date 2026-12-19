import type {
  EvidenceChunk,
  EvidenceMetadata,
  EvidenceMetadataValue,
  SourceType,
} from '../types/review';
import { INGESTION_LIMITS, type ParseOptions } from './types';

export const VALID_SOURCE_TYPES = new Set<SourceType>([
  'journal',
  'calendar',
  'expense',
  'project_log',
  'commit',
  'retrospective',
  'activity',
]);

const MONTH_MAP: Record<string, string> = {
  jan: '01',
  january: '01',
  feb: '02',
  february: '02',
  mar: '03',
  march: '03',
  apr: '04',
  april: '04',
  may: '05',
  jun: '06',
  june: '06',
  jul: '07',
  july: '07',
  aug: '08',
  august: '08',
  sep: '09',
  sept: '09',
  september: '09',
  oct: '10',
  october: '10',
  nov: '11',
  november: '11',
  dec: '12',
  december: '12',
};

export function inferSourceType(fileName: string, contentHint = ''): SourceType {
  const lower = `${fileName} ${contentHint}`.toLowerCase();
  if (
    lower.endsWith('.ics') ||
    lower.includes('calendar') ||
    lower.includes('vevent') ||
    lower.includes('oncall')
  ) {
    return 'calendar';
  }
  if (
    lower.includes('expense') ||
    lower.includes('budget') ||
    lower.includes('spend') ||
    lower.includes('invoice') ||
    lower.includes('amount')
  ) {
    return 'expense';
  }
  if (lower.includes('retro') || lower.includes('postmortem') || lower.includes('incident')) {
    return 'retrospective';
  }
  if (
    lower.includes('commit') ||
    lower.includes('git') ||
    lower.includes('pr_') ||
    lower.includes('changelog')
  ) {
    return 'commit';
  }
  if (
    lower.includes('journal') ||
    lower.includes('diary') ||
    lower.includes('reflection') ||
    lower.includes('notes')
  ) {
    return 'journal';
  }
  if (
    lower.includes('activity') ||
    lower.includes('velocity') ||
    lower.includes('metric') ||
    lower.includes('workout') ||
    lower.includes('sleep')
  ) {
    return 'activity';
  }
  return 'project_log';
}

function isValidCalendarDate(year: number, month: number, day: number): boolean {
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) return false;
  if (year < 1970 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) return false;
  const dt = new Date(Date.UTC(year, month - 1, day));
  return (
    dt.getUTCFullYear() === year &&
    dt.getUTCMonth() === month - 1 &&
    dt.getUTCDate() === day
  );
}

export interface ParsedTimestampResult {
  timestamp: string;
  missingDate: boolean;
}

export function parseTimestampWithMeta(
  raw: string | number | undefined | null,
  fallbackYear = 2026
): ParsedTimestampResult {
  const fallback = `${fallbackYear}-01-01`;
  if (raw === undefined || raw === null || raw === '') {
    return { timestamp: fallback, missingDate: true };
  }

  // Handle numeric Unix timestamps (seconds or milliseconds)
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    const ms = raw > 0 && raw < 1e12 ? raw * 1000 : raw;
    const dt = new Date(ms);
    if (!Number.isNaN(dt.getTime()) && dt.getUTCFullYear() >= 1970 && dt.getUTCFullYear() <= 2100) {
      return { timestamp: dt.toISOString().slice(0, 10), missingDate: false };
    }
    return { timestamp: fallback, missingDate: true };
  }

  const trimmed = String(raw).trim();
  if (!trimmed) {
    return { timestamp: fallback, missingDate: true };
  }

  // ISO YYYY-MM-DD or YYYY/MM/DD
  const isoMatch = trimmed.match(/(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
  if (isoMatch) {
    const y = Number(isoMatch[1]);
    const m = Number(isoMatch[2]);
    const d = Number(isoMatch[3]);
    if (isValidCalendarDate(y, m, d)) {
      return {
        timestamp: `${String(y)}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`,
        missingDate: false,
      };
    }
  }

  // US MM/DD/YYYY or MM-DD-YYYY
  const usMatch = trimmed.match(/\b(\d{1,2})[/-](\d{1,2})[/-](\d{4})\b/);
  if (usMatch) {
    const m = Number(usMatch[1]);
    const d = Number(usMatch[2]);
    const y = Number(usMatch[3]);
    if (isValidCalendarDate(y, m, d)) {
      return {
        timestamp: `${String(y)}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`,
        missingDate: false,
      };
    }
  }

  // ICS compact YYYYMMDD or YYYYMMDDTHHMMSSZ
  const icsMatch = trimmed.match(/^(\d{4})(\d{2})(\d{2})(?:T\d{6}Z?)?$/);
  if (icsMatch) {
    const y = Number(icsMatch[1]);
    const m = Number(icsMatch[2]);
    const d = Number(icsMatch[3]);
    if (isValidCalendarDate(y, m, d)) {
      return {
        timestamp: `${icsMatch[1]}-${icsMatch[2]}-${icsMatch[3]}`,
        missingDate: false,
      };
    }
  }

  // Natural month name: "Mar 14, 2026" or "March 2026"
  const monthNameFirst = trimmed.match(
    /\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t|tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\s+(\d{1,2})?(?:,?\s*(\d{4}))?/i
  );
  if (monthNameFirst) {
    const m = Number(MONTH_MAP[monthNameFirst[1].toLowerCase()] ?? '0');
    const d = Number(monthNameFirst[2] ?? '15');
    const y = Number(monthNameFirst[3] ?? String(fallbackYear));
    if (isValidCalendarDate(y, m, d)) {
      return {
        timestamp: `${String(y)}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`,
        missingDate: false,
      };
    }
  }

  // Day first: "14 Mar 2026"
  const dayFirst = trimmed.match(
    /\b(\d{1,2})\s+(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t|tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)(?:,?\s*(\d{4}))?\b/i
  );
  if (dayFirst) {
    const d = Number(dayFirst[1]);
    const m = Number(MONTH_MAP[dayFirst[2].toLowerCase()] ?? '0');
    const y = Number(dayFirst[3] ?? String(fallbackYear));
    if (isValidCalendarDate(y, m, d)) {
      return {
        timestamp: `${String(y)}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`,
        missingDate: false,
      };
    }
  }

  // YYYY-MM
  const ymMatch = trimmed.match(/\b(\d{4})-(\d{2})\b/);
  if (ymMatch) {
    const y = Number(ymMatch[1]);
    const m = Number(ymMatch[2]);
    if (isValidCalendarDate(y, m, 15)) {
      return {
        timestamp: `${ymMatch[1]}-${ymMatch[2]}-15`,
        missingDate: false,
      };
    }
  }

  // Fallback native Date.parse for RFC-2822 or full ISO strings
  if (/\d/.test(trimmed)) {
    const parsed = Date.parse(trimmed);
    if (!Number.isNaN(parsed)) {
      const dt = new Date(parsed);
      if (dt.getUTCFullYear() >= 1970 && dt.getUTCFullYear() <= 2100) {
        return { timestamp: dt.toISOString().slice(0, 10), missingDate: false };
      }
    }
  }

  return { timestamp: fallback, missingDate: true };
}

export function normalizeTimestamp(
  raw: string | number | undefined | null,
  fallbackYear = 2026
): string {
  return parseTimestampWithMeta(raw, fallbackYear).timestamp;
}

export function makeChunkId(prefix: string, index: number): string {
  const safePrefix =
    prefix
      .toLowerCase()
      .replace(/\.[^.]+$/, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 8) || 'src';
  return `ev-${safePrefix}-${String(index + 1).padStart(2, '0')}`;
}

export function hasPrivateMarkers(text: string): boolean {
  return /\[private\]|\bconfidential\b|\bdo not share\b|\bstrictly private\b/i.test(text);
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function validateFileBeforeParse(
  fileName: string,
  content: string,
  options: Pick<ParseOptions, 'fileSizeBytes' | 'maxFileSizeBytes'>
): void {
  const maxBytes = options.maxFileSizeBytes ?? INGESTION_LIMITS.maxFileSizeBytes;
  const byteSize = options.fileSizeBytes ?? new TextEncoder().encode(content).byteLength;

  if (byteSize > maxBytes) {
    throw new Error(
      `"${fileName}" is too large (${formatBytes(byteSize)}). Maximum supported size per file is ${formatBytes(maxBytes)}—split the export by quarter or year and re-upload.`
    );
  }

  if (content.includes('\u0000')) {
    throw new Error(
      `"${fileName}" appears to contain binary data rather than UTF-8 text. Export it as plain CSV, JSON, ICS, Markdown, or TXT.`
    );
  }
}

export function compactMetadata(raw: Record<string, EvidenceMetadataValue | undefined>): EvidenceMetadata {
  const out: EvidenceMetadata = {};
  for (const [key, value] of Object.entries(raw)) {
    if (value !== undefined && value !== '') {
      out[key] = value;
    }
  }
  return out;
}

export function truncateText(text: string, maxLength: number): { text: string; truncated: boolean } {
  const normalized = text.replace(/\s+/g, ' ').trim();
  if (normalized.length <= maxLength) {
    return { text: normalized, truncated: false };
  }
  return { text: `${normalized.slice(0, maxLength - 1).trimEnd()}…`, truncated: true };
}

export function computeChunkContentFingerprint(chunk: Pick<EvidenceChunk, 'sourceType' | 'timestamp' | 'title' | 'excerpt'>): string {
  const normTitle = chunk.title.replace(/\s+/g, ' ').trim().toLowerCase();
  const normExcerpt = chunk.excerpt.replace(/\s+/g, ' ').trim().toLowerCase();
  return `${chunk.sourceType}|${chunk.timestamp.slice(0, 10)}|${normTitle}|${normExcerpt}`;
}

/**
 * Deduplicates incoming EvidenceChunks against existing workspace chunks and within
 * the incoming batch itself (by normalized content fingerprint), while safely
 * disambiguating any colliding chunk IDs when content differs.
 */
export function deduplicateEvidenceChunks(
  existingChunks: EvidenceChunk[],
  incomingChunks: EvidenceChunk[]
): { uniqueChunks: EvidenceChunk[]; duplicateCount: number } {
  const seenFingerprints = new Set<string>(existingChunks.map(computeChunkContentFingerprint));
  const usedIds = new Set<string>(existingChunks.map((c) => c.id));
  const uniqueChunks: EvidenceChunk[] = [];
  let duplicateCount = 0;

  for (let i = 0; i < incomingChunks.length; i++) {
    const candidate = incomingChunks[i];
    const fp = computeChunkContentFingerprint(candidate);
    if (seenFingerprints.has(fp)) {
      duplicateCount++;
      continue;
    }
    seenFingerprints.add(fp);

    let resolvedId = candidate.id;
    let suffix = 1;
    while (usedIds.has(resolvedId)) {
      resolvedId = `${candidate.id}-${suffix}`;
      suffix++;
    }
    usedIds.add(resolvedId);

    uniqueChunks.push(resolvedId === candidate.id ? candidate : { ...candidate, id: resolvedId });
  }

  return { uniqueChunks, duplicateCount };
}
