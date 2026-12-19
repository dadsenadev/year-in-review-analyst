import type { EvidenceChunk } from '../types/review';
import {
  compactMetadata,
  hasPrivateMarkers,
  makeChunkId,
  parseTimestampWithMeta,
  truncateText,
  validateFileBeforeParse,
} from './normalize';
import {
  INGESTION_LIMITS,
  resolveParseOptions,
  type ParseOptions,
  type ParseResult,
} from './types';

function unescapeIcsValue(value: string): string {
  return value
    .replace(/\\n/gi, ' ')
    .replace(/\\,/g, ',')
    .replace(/\\;/g, ';')
    .replace(/\\\\/g, '\\')
    .trim();
}

function parseIcsDateMs(raw: string): number | null {
  if (!raw) return null;
  const dtMatch = raw.match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(Z?)$/);
  if (dtMatch) {
    const iso = `${dtMatch[1]}-${dtMatch[2]}-${dtMatch[3]}T${dtMatch[4]}:${dtMatch[5]}:${dtMatch[6]}${
      dtMatch[7] || 'Z'
    }`;
    const parsed = Date.parse(iso);
    return Number.isNaN(parsed) ? null : parsed;
  }
  return null;
}

export function parseIcsFile(
  fileName: string,
  text: string,
  startIndexOrOptions: number | ParseOptions = 0
): ParseResult {
  const opts = resolveParseOptions(startIndexOrOptions);
  validateFileBeforeParse(fileName, text, opts);

  const clean = text.replace(/^\uFEFF/, '').trim();
  if (!clean) {
    throw new Error(`ICS file "${fileName}" is empty.`);
  }

  // Unfold RFC-5545 folded lines (CRLF/LF followed by space or tab)
  const unfolded = clean.replace(/\r?\n[ \t]/g, '');

  const beginCount = (unfolded.match(/BEGIN:VEVENT/gi) ?? []).length;
  const eventBlocks = unfolded.match(/BEGIN:VEVENT[\s\S]*?END:VEVENT/gi) ?? [];

  if (eventBlocks.length === 0) {
    throw new Error(`ICS file "${fileName}" contains no complete VEVENT entries.`);
  }

  const warnings: string[] = [];
  let skippedCount = Math.max(0, beginCount - eventBlocks.length);
  if (skippedCount > 0) {
    warnings.push(
      `Skipped ${skippedCount} unclosed or malformed VEVENT block(s) in "${fileName}".`
    );
  }

  const chunks: EvidenceChunk[] = [];
  let missingDateCount = 0;
  let truncatedCount = 0;

  for (let idx = 0; idx < eventBlocks.length; idx++) {
    if (chunks.length >= opts.maxChunksPerFile) {
      truncatedCount = eventBlocks.length - idx;
      break;
    }

    const block = eventBlocks[idx];
    const getProp = (prop: string): string => {
      const re = new RegExp(`^${prop}(?:;[^:]*)?:(.*)$`, 'im');
      const m = block.match(re);
      return m ? unescapeIcsValue(m[1]) : '';
    };

    const dtStart = getProp('DTSTART');
    const dtEnd = getProp('DTEND');
    const summary = getProp('SUMMARY');
    const description = getProp('DESCRIPTION');
    const location = getProp('LOCATION');
    const classification = getProp('CLASS');
    const status = getProp('STATUS');
    const uid = getProp('UID');
    const categories = getProp('CATEGORIES');

    if (!summary && !description && !dtStart) {
      skippedCount++;
      continue;
    }

    const { timestamp, missingDate } = parseTimestampWithMeta(dtStart, opts.fallbackYear);
    if (missingDate) missingDateCount++;

    const startMs = parseIcsDateMs(dtStart);
    const endMs = parseIcsDateMs(dtEnd);
    const durationMinutes =
      startMs !== null && endMs !== null && endMs > startMs
        ? Math.round((endMs - startMs) / 60000)
        : undefined;

    const rawTitle = summary || `Calendar Event ${idx + 1}`;
    const excerptParts = [
      description,
      location ? `Location: ${location}` : '',
      durationMinutes ? `Duration: ${durationMinutes} min` : '',
      categories ? `Categories: ${categories}` : '',
    ].filter(Boolean);
    const rawExcerpt = excerptParts.length > 0 ? excerptParts.join(' · ') : rawTitle;

    const { text: title } = truncateText(rawTitle, INGESTION_LIMITS.maxTitleLength);
    const { text: excerpt, truncated } = truncateText(
      rawExcerpt,
      INGESTION_LIMITS.maxExcerptLength
    );

    const isPrivate =
      /private|confidential/i.test(classification) ||
      hasPrivateMarkers(`${summary} ${description}`);

    const tags = categories
      ? categories
          .split(',')
          .map((c) => c.trim())
          .filter(Boolean)
          .slice(0, 8)
      : undefined;

    chunks.push({
      id: makeChunkId(fileName, opts.startIndex + chunks.length),
      sourceFile: fileName,
      sourceType: 'calendar',
      timestamp,
      title,
      excerpt,
      isPrivate,
      tags,
      metadata: compactMetadata({
        format: 'ics',
        entryIndex: idx + 1,
        uid: uid || undefined,
        location: location || undefined,
        status: status || undefined,
        classification: classification || undefined,
        durationMinutes,
        missingDate,
        truncated: truncated || undefined,
      }),
    });
  }

  if (chunks.length === 0) {
    throw new Error(
      `ICS file "${fileName}" did not contain any readable calendar events.`
    );
  }

  if (missingDateCount > 0) {
    warnings.push(
      `${missingDateCount} calendar event(s) lacked a valid DTSTART date and defaulted to ${opts.fallbackYear}-01-01.`
    );
  }

  if (truncatedCount > 0) {
    warnings.push(
      `Large calendar export capped at ${opts.maxChunksPerFile} events (${truncatedCount} additional event(s) omitted).`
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
