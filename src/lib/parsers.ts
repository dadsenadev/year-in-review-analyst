import type { EvidenceChunk, SourceType } from '../types/review';

export interface ParseResult {
  chunks: EvidenceChunk[];
  warnings: string[];
}

const MONTH_MAP: Record<string, string> = {
  jan: '01', january: '01',
  feb: '02', february: '02',
  mar: '03', march: '03',
  apr: '04', april: '04',
  may: '05',
  jun: '06', june: '06',
  jul: '07', july: '07',
  aug: '08', august: '08',
  sep: '09', sept: '09', september: '09',
  oct: '10', october: '10',
  nov: '11', november: '11',
  dec: '12', december: '12',
};

export function inferSourceType(fileName: string, contentHint = ''): SourceType {
  const lower = `${fileName} ${contentHint}`.toLowerCase();
  if (lower.endsWith('.ics') || lower.includes('calendar') || lower.includes('vevent') || lower.includes('oncall')) {
    return 'calendar';
  }
  if (lower.includes('expense') || lower.includes('budget') || lower.includes('spend') || lower.includes('amount')) {
    return 'expense';
  }
  if (lower.includes('retro') || lower.includes('postmortem') || lower.includes('incident')) {
    return 'retrospective';
  }
  if (lower.includes('commit') || lower.includes('git') || lower.includes('pr_') || lower.includes('changelog')) {
    return 'commit';
  }
  if (lower.includes('journal') || lower.includes('diary') || lower.includes('reflection') || lower.includes('notes')) {
    return 'journal';
  }
  if (lower.includes('activity') || lower.includes('velocity') || lower.includes('metric') || lower.includes('workout')) {
    return 'activity';
  }
  return 'project_log';
}

export function normalizeTimestamp(raw: string | undefined | null, fallbackYear = 2026): string {
  if (!raw) return `${fallbackYear}-01-01`;
  const trimmed = String(raw).trim();

  // ISO YYYY-MM-DD
  const isoMatch = trimmed.match(/(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
  if (isoMatch) {
    const y = isoMatch[1];
    const m = isoMatch[2].padStart(2, '0');
    const d = isoMatch[3].padStart(2, '0');
    return `${y}-${m}-${d}`;
  }

  // ICS compact YYYYMMDD or YYYYMMDDTHHMMSSZ
  const icsMatch = trimmed.match(/^(\d{4})(\d{2})(\d{2})/);
  if (icsMatch) {
    return `${icsMatch[1]}-${icsMatch[2]}-${icsMatch[3]}`;
  }

  // Natural month name: "Mar 14, 2026" or "March 2026" or "14 Mar 2026"
  const monthNameFirst = trimmed.match(
    /\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t|tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\s+(\d{1,2})?(?:,?\s*(\d{4}))?/i
  );
  if (monthNameFirst) {
    const m = MONTH_MAP[monthNameFirst[1].toLowerCase()] ?? '01';
    const d = (monthNameFirst[2] ?? '15').padStart(2, '0');
    const y = monthNameFirst[3] ?? String(fallbackYear);
    return `${y}-${m}-${d}`;
  }

  // YYYY-MM
  const ymMatch = trimmed.match(/(\d{4})-(\d{2})/);
  if (ymMatch) {
    return `${ymMatch[1]}-${ymMatch[2]}-15`;
  }

  const parsed = Date.parse(trimmed);
  if (!Number.isNaN(parsed)) {
    return new Date(parsed).toISOString().slice(0, 10);
  }

  return `${fallbackYear}-01-01`;
}

function makeChunkId(prefix: string, index: number): string {
  const safePrefix = prefix
    .toLowerCase()
    .replace(/\.[^.]+$/, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 8) || 'src';
  return `ev-${safePrefix}-${String(index + 1).padStart(2, '0')}`;
}

/** RFC-4180 compliant CSV row parser handling quoted fields and escaped quotes */
export function parseCsvRows(text: string): string[][] {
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

  return rows;
}

export function parseCsvFile(fileName: string, text: string, startIndex = 0): ParseResult {
  const rows = parseCsvRows(text);
  if (rows.length < 2) {
    throw new Error(`CSV file "${fileName}" must contain a header row and at least one data row.`);
  }

  const headers = rows[0].map((h) => h.toLowerCase());
  const dateCol = headers.findIndex((h) => /date|time|day|month|timestamp|created/.test(h));
  const titleCol = headers.findIndex((h) => /title|name|summary|event|merchant|vendor|project|task|sprint|category/.test(h));
  const bodyCol = headers.findIndex((h) => /note|desc|detail|excerpt|body|comment|message|outcome|reason/.test(h));
  const privateCol = headers.findIndex((h) => /private|confidential|redact|sensitive/.test(h));

  const sourceType = inferSourceType(fileName, headers.join(' '));
  const warnings: string[] = [];
  if (dateCol === -1) {
    warnings.push(`No explicit date column detected in "${fileName}"; defaulted timestamps to 2026-01-01.`);
  }

  const chunks: EvidenceChunk[] = rows.slice(1).map((cols, idx) => {
    const rawDate = dateCol >= 0 ? cols[dateCol] : undefined;
    const title =
      (titleCol >= 0 && cols[titleCol]) ||
      cols[0] ||
      `${fileName} row ${idx + 1}`;
    const pairs = headers
      .map((h, colIdx) => (cols[colIdx] ? `${rows[0][colIdx]}: ${cols[colIdx]}` : ''))
      .filter(Boolean);
    const excerpt =
      bodyCol >= 0 && cols[bodyCol]
        ? `${cols[bodyCol]} (${pairs.filter((_, colIdx) => colIdx !== bodyCol).join(' · ')})`
        : pairs.join(' · ');

    const isPrivate =
      privateCol >= 0 && /^(true|yes|1|private)$/i.test(cols[privateCol] || '');

    return {
      id: makeChunkId(fileName, startIndex + idx),
      sourceFile: fileName,
      sourceType,
      timestamp: normalizeTimestamp(rawDate),
      title: title.slice(0, 120),
      excerpt: excerpt.slice(0, 600),
      isPrivate,
    };
  });

  return { chunks, warnings };
}

const VALID_SOURCE_TYPES = new Set<SourceType>([
  'journal',
  'calendar',
  'expense',
  'project_log',
  'commit',
  'retrospective',
  'activity',
]);

function normalizeJsonDateValue(value: unknown): string | undefined {
  if (typeof value === 'string') return value;
  if (typeof value === 'number' && Number.isFinite(value)) {
    // Handle Unix seconds vs milliseconds
    const ms = value < 1e12 ? value * 1000 : value;
    const d = new Date(ms);
    if (!Number.isNaN(d.getTime())) {
      return d.toISOString().slice(0, 10);
    }
  }
  return undefined;
}

export function parseJsonFile(fileName: string, text: string, startIndex = 0): ParseResult {
  const clean = text.replace(/^\uFEFF/, '').trim();
  if (!clean) {
    throw new Error(`JSON file "${fileName}" is empty.`);
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(clean);
  } catch (err) {
    // Fallback for NDJSON / JSONL exports (one JSON object per line)
    const lines = clean
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    if (lines.length > 1) {
      try {
        const lineObjects = lines.map((line) => JSON.parse(line) as unknown);
        if (lineObjects.every((item) => Boolean(item) && typeof item === 'object' && !Array.isArray(item))) {
          parsed = lineObjects;
        }
      } catch {
        // Fall through to throw the original JSON parse error
      }
    }
    if (parsed === undefined) {
      throw new Error(
        `Invalid JSON in "${fileName}": ${err instanceof Error ? err.message : 'Syntax error'}`
      );
    }
  }

  let items: Record<string, unknown>[] = [];
  if (Array.isArray(parsed)) {
    items = parsed.filter((x): x is Record<string, unknown> => Boolean(x) && typeof x === 'object' && !Array.isArray(x));
  } else if (parsed && typeof parsed === 'object') {
    const obj = parsed as Record<string, unknown>;
    const arrayProp = Object.values(obj).find((v) => Array.isArray(v));
    if (Array.isArray(arrayProp)) {
      items = arrayProp.filter(
        (x): x is Record<string, unknown> => Boolean(x) && typeof x === 'object' && !Array.isArray(x)
      );
    } else {
      items = [obj];
    }
  }

  if (items.length === 0) {
    throw new Error(`JSON file "${fileName}" did not contain any object entries.`);
  }

  const sourceType = inferSourceType(fileName, Object.keys(items[0]).join(' '));
  const chunks: EvidenceChunk[] = items.map((item, idx) => {
    const dateVal =
      item.timestamp ?? item.date ?? item.createdAt ?? item.created_at ?? item.start ?? item.time;
    const titleVal =
      item.title ?? item.summary ?? item.name ?? item.subject ?? item.message ?? item.event ?? `Entry ${idx + 1}`;
    const excerptVal =
      item.excerpt ?? item.description ?? item.body ?? item.notes ?? item.details ?? item.content ?? JSON.stringify(item);
    const isPrivate = Boolean(item.isPrivate ?? item.private ?? item.confidential ?? false);
    const rawSourceType = typeof item.sourceType === 'string' ? item.sourceType : '';
    const resolvedSourceType = VALID_SOURCE_TYPES.has(rawSourceType as SourceType)
      ? (rawSourceType as SourceType)
      : sourceType;

    return {
      id: typeof item.id === 'string' && item.id.trim().length > 0
        ? item.id.trim()
        : makeChunkId(fileName, startIndex + idx),
      sourceFile: fileName,
      sourceType: resolvedSourceType,
      timestamp: normalizeTimestamp(normalizeJsonDateValue(dateVal)),
      title: String(titleVal).slice(0, 120),
      excerpt: String(excerptVal).slice(0, 600),
      isPrivate,
    };
  });

  return { chunks, warnings: [] };
}

export function parseIcsFile(fileName: string, text: string, startIndex = 0): ParseResult {
  // Unfold RFC-5545 folded lines (CRLF/LF followed by space or tab)
  const unfolded = text.replace(/\r?\n[ \t]/g, '');
  const eventBlocks = unfolded.match(/BEGIN:VEVENT[\s\S]*?END:VEVENT/gi);
  if (!eventBlocks || eventBlocks.length === 0) {
    throw new Error(`ICS file "${fileName}" contains no VEVENT entries.`);
  }

  const chunks: EvidenceChunk[] = eventBlocks.map((block, idx) => {
    const getProp = (prop: string): string => {
      const re = new RegExp(`^${prop}(?:;[^:]*)?:(.*)$`, 'im');
      const m = block.match(re);
      return m ? m[1].replace(/\\n/g, ' ').replace(/\\,/g, ',').trim() : '';
    };

    const dtStart = getProp('DTSTART');
    const summary = getProp('SUMMARY') || `Calendar Event ${idx + 1}`;
    const description = getProp('DESCRIPTION');
    const location = getProp('LOCATION');
    const classification = getProp('CLASS');

    const excerptParts = [description, location ? `Location: ${location}` : ''].filter(Boolean);
    const excerpt = excerptParts.length > 0 ? excerptParts.join(' · ') : summary;

    return {
      id: makeChunkId(fileName, startIndex + idx),
      sourceFile: fileName,
      sourceType: 'calendar',
      timestamp: normalizeTimestamp(dtStart),
      title: summary.slice(0, 120),
      excerpt: excerpt.slice(0, 600),
      isPrivate: /private|confidential/i.test(classification) || /\[private\]/i.test(summary),
    };
  });

  return { chunks, warnings: [] };
}

export function parseMarkdownOrTextFile(fileName: string, text: string, startIndex = 0): ParseResult {
  const clean = text.replace(/\r\n/g, '\n').trim();
  if (!clean) {
    throw new Error(`File "${fileName}" is empty.`);
  }

  const sourceType = inferSourceType(fileName, clean.slice(0, 300));
  const isMarkdown = /\.md$/i.test(fileName);

  // Split by Markdown headings (## or ###) or date-led paragraphs
  let sections: string[] = [];
  if (isMarkdown && /^#{1,3}\s+/m.test(clean)) {
    sections = clean
      .split(/\n(?=#{1,3}\s+)/)
      .map((s) => s.trim())
      .filter((s) => s.length > 10);
  } else {
    sections = clean
      .split(/\n{2,}/)
      .map((s) => s.trim())
      .filter((s) => s.length > 10);
  }

  if (sections.length === 0) {
    sections = [clean];
  }

  const chunks: EvidenceChunk[] = sections.map((sec, idx) => {
    const lines = sec.split('\n').map((l) => l.trim()).filter(Boolean);
    const firstLine = (lines[0] || `Note ${idx + 1}`).replace(/^#{1,6}\s*/, '');
    const body = lines.slice(1).join(' ').trim() || firstLine;
    const timestamp = normalizeTimestamp(firstLine.match(/\d{4}-\d{2}-\d{2}/)?.[0] ?? firstLine);
    const isPrivate = /\[private\]|confidential|do not share/i.test(sec);

    return {
      id: makeChunkId(fileName, startIndex + idx),
      sourceFile: fileName,
      sourceType,
      timestamp,
      title: firstLine.slice(0, 120),
      excerpt: body.slice(0, 600),
      isPrivate,
    };
  });

  return { chunks, warnings: [] };
}

export function parseArtifactFile(fileName: string, content: string, existingCount = 0): ParseResult {
  const ext = fileName.split('.').pop()?.toLowerCase() ?? '';
  if (ext === 'csv') return parseCsvFile(fileName, content, existingCount);
  if (ext === 'json') return parseJsonFile(fileName, content, existingCount);
  if (ext === 'ics') return parseIcsFile(fileName, content, existingCount);
  if (ext === 'md' || ext === 'markdown' || ext === 'txt') {
    return parseMarkdownOrTextFile(fileName, content, existingCount);
  }
  throw new Error(
    `Unsupported file format ".${ext || 'unknown'}" for "${fileName}". Supported formats: CSV, JSON, ICS, Markdown (.md), and TXT.`
  );
}
