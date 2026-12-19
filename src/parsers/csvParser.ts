import type { EvidenceChunk } from '../types/review';
import {
  compactMetadata,
  hasPrivateMarkers,
  inferSourceType,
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

export interface CsvParseRowsDetailed {
  rows: string[][];
  hasUnclosedQuote: boolean;
}

/**
 * RFC-4180 compliant CSV row parser handling quoted fields, embedded newlines,
 * escaped quotes, and unclosed trailing quotes without throwing.
 */
export function parseCsvRowsDetailed(text: string): CsvParseRowsDetailed {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;

  const clean = text.replace(/^\uFEFF/, '');
  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    const next = clean[i + 1];

    if (inQuotes) {
      if (ch === '"' && next === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cell += ch;
      }
    } else {
      if (ch === '"') {
        inQuotes = true;
      } else if (ch === ',') {
        row.push(cell.trim());
        cell = '';
      } else if (ch === '\r' && next === '\n') {
        row.push(cell.trim());
        if (row.some((c) => c.length > 0)) rows.push(row);
        row = [];
        cell = '';
        i++;
      } else if (ch === '\n' || ch === '\r') {
        row.push(cell.trim());
        if (row.some((c) => c.length > 0)) rows.push(row);
        row = [];
        cell = '';
      } else {
        cell += ch;
      }
    }
  }
  row.push(cell.trim());
  if (row.some((c) => c.length > 0)) rows.push(row);

  return { rows, hasUnclosedQuote: inQuotes };
}

export function parseCsvRows(text: string): string[][] {
  return parseCsvRowsDetailed(text).rows;
}

function parseNumericAmount(raw: string | undefined): number | undefined {
  if (!raw) return undefined;
  const cleaned = raw.replace(/[$,€£\s]/g, '');
  if (!cleaned || !/^-?\d+(?:\.\d+)?$/.test(cleaned)) return undefined;
  const num = Number(cleaned);
  return Number.isFinite(num) ? num : undefined;
}

export function parseCsvFile(
  fileName: string,
  text: string,
  startIndexOrOptions: number | ParseOptions = 0
): ParseResult {
  const opts = resolveParseOptions(startIndexOrOptions);
  validateFileBeforeParse(fileName, text, opts);

  if (!text.trim()) {
    throw new Error(`CSV file "${fileName}" is empty.`);
  }

  const { rows, hasUnclosedQuote } = parseCsvRowsDetailed(text);
  if (rows.length < 2) {
    throw new Error(
      `CSV file "${fileName}" must contain a header row and at least one data row.`
    );
  }

  const rawHeaders = rows[0];
  const headers = rawHeaders.map((h) => h.toLowerCase());
  const expectedCols = headers.length;
  if (expectedCols === 0 || headers.every((h) => !h)) {
    throw new Error(`CSV file "${fileName}" has an empty or invalid header row.`);
  }

  const dateCol = headers.findIndex((h) => /date|time|day|month|timestamp|created/.test(h));
  const titleCol = headers.findIndex((h) =>
    /title|name|summary|event|merchant|vendor|project|task|sprint|category/.test(h)
  );
  const bodyCol = headers.findIndex((h) =>
    /note|desc|detail|excerpt|body|comment|message|outcome|reason/.test(h)
  );
  const privateCol = headers.findIndex((h) => /private|confidential|redact|sensitive/.test(h));
  const amountCol = headers.findIndex((h) => /amount|cost|spend|price|usd|total/.test(h));
  const categoryCol = headers.findIndex((h) => /category|type|department|tag/.test(h));

  const sourceType = inferSourceType(fileName, headers.join(' '));
  const warnings: string[] = [];

  if (hasUnclosedQuote) {
    warnings.push(
      `Detected an unclosed quote in "${fileName}"; recovered trailing fields best-effort.`
    );
  }
  if (dateCol === -1) {
    warnings.push(
      `No explicit date column detected in "${fileName}"; defaulted timestamps to ${opts.fallbackYear}-01-01.`
    );
  }

  const chunks: EvidenceChunk[] = [];
  const malformedRows: number[] = [];
  let skippedCount = 0;
  let missingDateCount = 0;
  let truncatedCount = 0;

  const dataRows = rows.slice(1);
  for (let idx = 0; idx < dataRows.length; idx++) {
    const rowNumber = idx + 2;
    const cols = dataRows[idx];
    const nonEmptyCells = cols.filter((c) => c.length > 0);

    // Skip rows with zero usable values
    if (nonEmptyCells.length === 0) {
      skippedCount++;
      malformedRows.push(rowNumber);
      continue;
    }

    // Track mismatched column counts (common in broken CSV exports)
    const columnMismatch = cols.length !== expectedCols;
    if (columnMismatch) {
      malformedRows.push(rowNumber);
      // If a multi-column CSV collapses to a single malformed garbage cell with no clear fields, skip it
      if (expectedCols >= 3 && nonEmptyCells.length === 1 && cols.length === 1) {
        skippedCount++;
        continue;
      }
    }

    if (chunks.length >= opts.maxChunksPerFile) {
      truncatedCount = dataRows.length - idx;
      break;
    }

    const rawDate = dateCol >= 0 ? cols[dateCol] : undefined;
    const { timestamp, missingDate } = parseTimestampWithMeta(rawDate, opts.fallbackYear);
    if (missingDate) missingDateCount++;

    const rawTitle =
      (titleCol >= 0 && cols[titleCol]) ||
      nonEmptyCells[0] ||
      `${fileName} row ${rowNumber}`;

    const pairs = rawHeaders
      .map((headerName, colIdx) =>
        cols[colIdx] ? `${headerName || `col_${colIdx + 1}`}: ${cols[colIdx]}` : ''
      )
      .filter(Boolean);

    // Preserve extra overflow cells from ragged rows so no user data is silently lost
    if (cols.length > expectedCols) {
      const overflow = cols.slice(expectedCols).filter(Boolean);
      if (overflow.length > 0) {
        pairs.push(`extra: ${overflow.join(' | ')}`);
      }
    }

    const rawExcerpt =
      bodyCol >= 0 && cols[bodyCol]
        ? `${cols[bodyCol]} (${pairs.filter((_, colIdx) => colIdx !== bodyCol).join(' · ')})`
        : pairs.join(' · ');

    const { text: title } = truncateText(rawTitle, INGESTION_LIMITS.maxTitleLength);
    const { text: excerpt, truncated } = truncateText(
      rawExcerpt || title,
      INGESTION_LIMITS.maxExcerptLength
    );

    const explicitPrivate =
      privateCol >= 0 && /^(true|yes|1|private)$/i.test(cols[privateCol] || '');
    const isPrivate = explicitPrivate || hasPrivateMarkers(`${rawTitle} ${rawExcerpt}`);

    const amount = amountCol >= 0 ? parseNumericAmount(cols[amountCol]) : undefined;
    const category = categoryCol >= 0 && cols[categoryCol] ? cols[categoryCol] : undefined;

    chunks.push({
      id: makeChunkId(fileName, opts.startIndex + chunks.length),
      sourceFile: fileName,
      sourceType,
      timestamp,
      title,
      excerpt,
      isPrivate,
      metadata: compactMetadata({
        format: 'csv',
        rowNumber,
        columnCount: cols.length,
        columnMismatch: columnMismatch || undefined,
        missingDate,
        amount,
        category,
        truncated: truncated || undefined,
      }),
    });
  }

  if (chunks.length === 0) {
    throw new Error(
      `CSV file "${fileName}" did not contain any valid data rows after skipping ${skippedCount} malformed row(s).`
    );
  }

  if (malformedRows.length > 0) {
    const sample = malformedRows.slice(0, 5).join(', ');
    const suffix = malformedRows.length > 5 ? ` (+${malformedRows.length - 5} more)` : '';
    warnings.push(
      `Handled ${malformedRows.length} malformed or ragged CSV row(s) (row ${sample}${suffix}); skipped ${skippedCount} unrecoverable row(s).`
    );
  }

  if (dateCol >= 0 && missingDateCount > 0) {
    warnings.push(
      `${missingDateCount} row(s) had missing or unparseable dates and defaulted to ${opts.fallbackYear}-01-01.`
    );
  }

  if (truncatedCount > 0) {
    warnings.push(
      `Large CSV capped at ${opts.maxChunksPerFile} records (${truncatedCount} additional row(s) omitted to keep workspace responsive).`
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
