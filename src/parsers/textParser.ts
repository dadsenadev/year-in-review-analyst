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

function splitOversizedSection(section: string, maxChars: number): string[] {
  if (section.length <= maxChars) return [section];

  const lines = section.split('\n');
  const firstHeading = /^#{1,6}\s+/.test(lines[0] ?? '') ? lines[0] : '';
  const body = firstHeading ? lines.slice(1).join('\n').trim() : section;
  const parts: string[] = [];

  let cursor = 0;
  let partNum = 1;
  while (cursor < body.length) {
    let end = Math.min(body.length, cursor + maxChars);
    if (end < body.length) {
      const breakIdx = Math.max(
        body.lastIndexOf('\n', end),
        body.lastIndexOf('. ', end)
      );
      if (breakIdx > cursor + Math.floor(maxChars * 0.4)) {
        end = breakIdx + 1;
      }
    }
    const slice = body.slice(cursor, end).trim();
    if (slice) {
      parts.push(firstHeading ? `${firstHeading} (Part ${partNum})\n${slice}` : slice);
      partNum++;
    }
    cursor = end;
  }

  return parts.length > 0 ? parts : [section];
}

function extractFrontmatterDate(clean: string): { body: string; frontmatterDate?: string } {
  const fmMatch = clean.match(/^---\n([\s\S]*?)\n---\n?/);
  if (!fmMatch) return { body: clean };
  const dateMatch = fmMatch[1].match(/^(?:date|timestamp|created)\s*:\s*["']?([^\n"']+)["']?/im);
  return {
    body: clean.slice(fmMatch[0].length).trim(),
    frontmatterDate: dateMatch?.[1]?.trim(),
  };
}

export function parseMarkdownOrTextFile(
  fileName: string,
  text: string,
  startIndexOrOptions: number | ParseOptions = 0
): ParseResult {
  const opts = resolveParseOptions(startIndexOrOptions);
  validateFileBeforeParse(fileName, text, opts);

  const normalized = text.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').trim();
  if (!normalized) {
    throw new Error(`File "${fileName}" is empty.`);
  }

  const isMarkdown = /\.(?:md|markdown)$/i.test(fileName);
  const { body: clean, frontmatterDate } = isMarkdown
    ? extractFrontmatterDate(normalized)
    : { body: normalized, frontmatterDate: undefined };

  if (!clean) {
    throw new Error(`File "${fileName}" contains no body content after frontmatter.`);
  }

  const sourceType = inferSourceType(fileName, clean.slice(0, 400));
  const warnings: string[] = [];

  // Split by Markdown headings (H1-H3) or blank-line paragraphs
  let rawSections: string[] = [];
  if (isMarkdown && /^#{1,3}\s+/m.test(clean)) {
    rawSections = clean
      .split(/\n(?=#{1,3}\s+)/)
      .map((s) => s.trim())
      .filter((s) => s.length > 0);
  } else {
    rawSections = clean
      .split(/\n{2,}/)
      .map((s) => s.trim())
      .filter((s) => s.length > 0);
  }

  // Filter noise-only dividers (e.g. "---", "***") and sub-chunk oversized blocks
  const sections: string[] = [];
  let skippedCount = 0;
  let splitCount = 0;

  for (const sec of rawSections) {
    const stripped = sec.replace(/[-*_`#\s]/g, '');
    if (stripped.length < 3) {
      skippedCount++;
      continue;
    }
    const subParts = splitOversizedSection(sec, INGESTION_LIMITS.maxTextSectionChars);
    if (subParts.length > 1) splitCount += subParts.length - 1;
    sections.push(...subParts);
  }

  if (sections.length === 0) {
    sections.push(clean);
  }

  const chunks: EvidenceChunk[] = [];
  let missingDateCount = 0;
  let truncatedCount = 0;

  for (let idx = 0; idx < sections.length; idx++) {
    if (chunks.length >= opts.maxChunksPerFile) {
      truncatedCount = sections.length - idx;
      break;
    }

    const sec = sections[idx];
    const lines = sec
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);
    const rawFirstLine = lines[0] || `Note ${idx + 1}`;
    const headingMatch = rawFirstLine.match(/^(#{1,6})\s+/);
    const headingLevel = headingMatch ? headingMatch[1].length : undefined;
    const firstLine = rawFirstLine.replace(/^#{1,6}\s*/, '');
    const bodyText = lines.slice(1).join(' ').trim() || firstLine;

    // Try extracting date from heading, then body opening, then YAML frontmatter
    const dateCandidate =
      firstLine.match(/\d{4}[-/]\d{1,2}[-/]\d{1,2}/)?.[0] ??
      firstLine ??
      undefined;
    let parsedDate = parseTimestampWithMeta(dateCandidate, opts.fallbackYear);
    if (parsedDate.missingDate) {
      const bodyIso = bodyText.slice(0, 180).match(/\d{4}[-/]\d{1,2}[-/]\d{1,2}/)?.[0];
      if (bodyIso) {
        parsedDate = parseTimestampWithMeta(bodyIso, opts.fallbackYear);
      } else if (frontmatterDate) {
        parsedDate = parseTimestampWithMeta(frontmatterDate, opts.fallbackYear);
      }
    }
    if (parsedDate.missingDate) missingDateCount++;

    const { text: title } = truncateText(firstLine, INGESTION_LIMITS.maxTitleLength);
    const { text: excerpt, truncated } = truncateText(
      bodyText,
      INGESTION_LIMITS.maxExcerptLength
    );
    const wordCount = sec.split(/\s+/).filter(Boolean).length;

    chunks.push({
      id: makeChunkId(fileName, opts.startIndex + chunks.length),
      sourceFile: fileName,
      sourceType,
      timestamp: parsedDate.timestamp,
      title,
      excerpt,
      isPrivate: hasPrivateMarkers(sec),
      metadata: compactMetadata({
        format: isMarkdown ? 'markdown' : 'txt',
        sectionIndex: idx + 1,
        headingLevel,
        wordCount,
        missingDate: parsedDate.missingDate,
        truncated: truncated || undefined,
      }),
    });
  }

  if (splitCount > 0) {
    warnings.push(
      `Split oversized text block(s) into ${splitCount} additional bounded chunk(s) for clean indexing.`
    );
  }

  if (missingDateCount > 0) {
    warnings.push(
      `${missingDateCount} section(s) had no detectable date and defaulted to ${opts.fallbackYear}-01-01.`
    );
  }

  if (truncatedCount > 0) {
    warnings.push(
      `Large document capped at ${opts.maxChunksPerFile} sections (${truncatedCount} additional section(s) omitted).`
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
