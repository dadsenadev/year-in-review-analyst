import type {
  AnalystAdjustment,
  EvidenceChunk,
  ShareableStory,
} from '../types/review.ts';

function splitByPrivacy(chunks: EvidenceChunk[]): {
  publicChunks: EvidenceChunk[];
  privateChunks: EvidenceChunk[];
} {
  const publicChunks: EvidenceChunk[] = [];
  const privateChunks: EvidenceChunk[] = [];
  for (const chunk of chunks) {
    if (chunk.isPrivate) privateChunks.push(chunk);
    else publicChunks.push(chunk);
  }
  return { publicChunks, privateChunks };
}

export interface PrivacyLeakFinding {
  chunkId: string;
  field: 'id' | 'title' | 'excerpt';
  surface: 'rendered' | 'markdown' | 'html';
  matchedText: string;
}

export interface PrivacyItemAuditResult {
  id: string;
  title: string;
  sourceFile: string;
  timestamp: string;
  idAbsent: boolean;
  titleAbsent: boolean;
  excerptAbsent: boolean;
  verifiedClean: boolean;
}

export interface PrivacyAuditReport {
  passed: boolean;
  totalCount: number;
  includedCount: number;
  redactedCount: number;
  leaks: PrivacyLeakFinding[];
  itemResults: PrivacyItemAuditResult[];
  verifiedAt: string;
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function stripPrivacyPrefix(title: string): string {
  return title
    .replace(/^\[private\]\s*/i, '')
    .replace(/^confidential[:\s-]*/i, '')
    .trim();
}

/**
 * Extracts distinctive phrases (>= 18 chars) from a private excerpt so partial
 * verbatim copies of private notes are caught and scrubbed.
 */
function extractPrivateExcerptPhrases(excerpt: string): string[] {
  const normalized = excerpt.replace(/\s+/g, ' ').trim();
  if (!normalized) return [];

  const candidates = new Set<string>();
  if (normalized.length >= 16) {
    candidates.add(normalized);
  }

  const segments = normalized
    .split(/(?:[.!?;·\n]+|\s+—\s+)/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 18);

  for (const seg of segments) {
    candidates.add(seg);
  }

  return Array.from(candidates);
}

function buildScrubRegexes(privateChunks: EvidenceChunk[]): RegExp[] {
  const regexes: RegExp[] = [];
  for (const priv of privateChunks) {
    regexes.push(new RegExp(`\\[?\\b${escapeRegExp(priv.id)}\\b\\]?`, 'gi'));

    const titlesToScrub = [priv.title.trim(), stripPrivacyPrefix(priv.title)].filter(
      (t) => t.length >= 8
    );
    for (const t of titlesToScrub) {
      regexes.push(new RegExp(escapeRegExp(t), 'gi'));
    }

    for (const phrase of extractPrivateExcerptPhrases(priv.excerpt)) {
      regexes.push(new RegExp(escapeRegExp(phrase), 'gi'));
    }
  }
  return regexes;
}

function applyScrubRegexes(input: string | undefined, regexes: RegExp[]): string {
  if (!input) return '';
  if (regexes.length === 0) return String(input);
  let text = String(input);
  for (const re of regexes) {
    re.lastIndex = 0;
    text = text.replace(re, '[redacted]');
  }
  return text;
}

/**
 * Scrubs any literal private chunk IDs, private titles, or private excerpt snippets
 * from an arbitrary text string before rendering or export.
 */
export function scrubPrivateContentFromText(
  input: string | undefined,
  privateChunks: EvidenceChunk[]
): string {
  if (!input || privateChunks.length === 0) return input ? String(input) : '';
  return applyScrubRegexes(input, buildScrubRegexes(privateChunks));
}

/**
 * Filters and sanitizes AnalystAdjustments before constructing a Shareable Story
 * prompt so adjustments targeting or quoting private chunks never enter the prompt.
 */
export function filterPublicAdjustmentsForStory(
  adjustments: AnalystAdjustment[] | undefined,
  allChunks: EvidenceChunk[]
): AnalystAdjustment[] {
  if (!Array.isArray(adjustments) || adjustments.length === 0) return [];
  const { privateChunks } = splitByPrivacy(allChunks);
  if (privateChunks.length === 0) return adjustments;

  const privateIdSet = new Set(privateChunks.map((c) => c.id.toLowerCase()));
  const privateTitleNeedles = privateChunks
    .flatMap((c) => [c.title.trim(), stripPrivacyPrefix(c.title)])
    .filter((t) => t.length >= 8)
    .map((t) => t.toLowerCase());
  const privateExcerptNeedles = privateChunks
    .flatMap((c) => extractPrivateExcerptPhrases(c.excerpt))
    .map((p) => p.toLowerCase());

  return adjustments.filter((adj) => {
    if (privateIdSet.has(adj.targetId.toLowerCase())) return false;
    const combined = `${adj.targetTitle} ${adj.originalClaim} ${adj.userOverride} ${adj.rationale}`.toLowerCase();

    for (const privId of privateIdSet) {
      if (new RegExp(`\\b${escapeRegExp(privId)}\\b`, 'i').test(combined)) {
        return false;
      }
    }
    for (const titleNeedle of privateTitleNeedles) {
      if (combined.includes(titleNeedle)) return false;
    }
    for (const excerptNeedle of privateExcerptNeedles) {
      if (combined.includes(excerptNeedle)) return false;
    }
    return true;
  });
}

/**
 * Deeply sanitizes a ShareableStory across ALL top-level and slide text fields
 * and citation arrays so zero private chunk IDs, titles, or excerpts survive.
 */
export function sanitizeStoryForPrivacy(
  story: ShareableStory,
  chunks: EvidenceChunk[]
): ShareableStory {
  const { publicChunks, privateChunks } = splitByPrivacy(chunks);
  const publicIdSet = new Set(publicChunks.map((c) => c.id));
  const privateIdSet = new Set(privateChunks.map((c) => c.id));
  // Precompile scrub regexes once for the entire story deck
  const scrubRegexes = buildScrubRegexes(privateChunks);

  const slides = (story.slides ?? []).map((slide) => {
    const safeIds = (slide.evidence_ids ?? []).filter(
      (id) => publicIdSet.has(id) && !privateIdSet.has(id)
    );
    return {
      ...slide,
      kicker: applyScrubRegexes(slide.kicker, scrubRegexes),
      headline: applyScrubRegexes(slide.headline, scrubRegexes),
      body: applyScrubRegexes(
        typeof slide.body === 'string' ? slide.body : String(slide.body ?? ''),
        scrubRegexes
      ),
      keyStat: slide.keyStat
        ? applyScrubRegexes(slide.keyStat, scrubRegexes)
        : slide.keyStat,
      adjustmentNote: slide.adjustmentNote
        ? applyScrubRegexes(slide.adjustmentNote, scrubRegexes)
        : slide.adjustmentNote,
      previousClaim: slide.previousClaim
        ? applyScrubRegexes(slide.previousClaim, scrubRegexes)
        : slide.previousClaim,
      evidence_ids: safeIds,
    };
  });

  return {
    ...story,
    title: applyScrubRegexes(story.title, scrubRegexes),
    subtitle: applyScrubRegexes(story.subtitle, scrubRegexes),
    audienceNote: applyScrubRegexes(story.audienceNote, scrubRegexes),
    slides,
    includedChunkIds: publicChunks.map((c) => c.id),
    redactedChunkIds: privateChunks.map((c) => c.id),
  };
}

function serializeRenderedStoryText(story: ShareableStory | null): string {
  if (!story) return '';
  const parts: string[] = [
    story.title,
    story.subtitle,
    story.audienceNote,
    ...story.slides.flatMap((s) => [
      s.kicker,
      s.headline,
      s.body,
      s.keyStat ?? '',
      s.adjustmentNote ?? '',
      s.previousClaim ?? '',
      ...s.evidence_ids,
    ]),
  ];
  return parts.join('\n');
}

function checkSurfaceForChunk(
  surfaceText: string,
  surface: PrivacyLeakFinding['surface'],
  priv: EvidenceChunk
): PrivacyLeakFinding[] {
  if (!surfaceText) return [];
  const findings: PrivacyLeakFinding[] = [];
  const lowerSurface = surfaceText.toLowerCase();

  // Check exact ID
  const idRe = new RegExp(`\\b${escapeRegExp(priv.id)}\\b`, 'i');
  if (idRe.test(surfaceText)) {
    findings.push({
      chunkId: priv.id,
      field: 'id',
      surface,
      matchedText: priv.id,
    });
  }

  // Check title (raw & prefix-stripped)
  const titleCandidates = [priv.title.trim(), stripPrivacyPrefix(priv.title)].filter(
    (t) => t.length >= 8
  );
  for (const titleCandidate of titleCandidates) {
    if (lowerSurface.includes(titleCandidate.toLowerCase())) {
      findings.push({
        chunkId: priv.id,
        field: 'title',
        surface,
        matchedText: titleCandidate,
      });
      break;
    }
  }

  // Check excerpt phrases
  const excerptPhrases = extractPrivateExcerptPhrases(priv.excerpt);
  for (const phrase of excerptPhrases) {
    if (lowerSurface.includes(phrase.toLowerCase())) {
      findings.push({
        chunkId: priv.id,
        field: 'excerpt',
        surface,
        matchedText: phrase.slice(0, 80),
      });
      break;
    }
  }

  return findings;
}

/**
 * Audits rendered story cards AND exported Markdown / HTML payloads to confirm
 * zero private chunk IDs, titles, or excerpts appear anywhere in the output.
 */
export function auditStoryPrivacy(params: {
  story: ShareableStory | null;
  chunks: EvidenceChunk[];
  markdownOutput?: string;
  htmlOutput?: string;
}): PrivacyAuditReport {
  const { story, chunks, markdownOutput = '', htmlOutput = '' } = params;
  const { publicChunks, privateChunks } = splitByPrivacy(chunks);
  const renderedText = serializeRenderedStoryText(story);

  const leaks: PrivacyLeakFinding[] = [];
  const itemResults: PrivacyItemAuditResult[] = [];

  for (const priv of privateChunks) {
    const chunkLeaks = [
      ...checkSurfaceForChunk(renderedText, 'rendered', priv),
      ...checkSurfaceForChunk(markdownOutput, 'markdown', priv),
      ...checkSurfaceForChunk(htmlOutput, 'html', priv),
    ];

    leaks.push(...chunkLeaks);

    const idAbsent = !chunkLeaks.some((l) => l.field === 'id');
    const titleAbsent = !chunkLeaks.some((l) => l.field === 'title');
    const excerptAbsent = !chunkLeaks.some((l) => l.field === 'excerpt');

    itemResults.push({
      id: priv.id,
      title: priv.title,
      sourceFile: priv.sourceFile,
      timestamp: priv.timestamp,
      idAbsent,
      titleAbsent,
      excerptAbsent,
      verifiedClean: idAbsent && titleAbsent && excerptAbsent,
    });
  }

  return {
    passed: leaks.length === 0,
    totalCount: chunks.length,
    includedCount: publicChunks.length,
    redactedCount: privateChunks.length,
    leaks,
    itemResults,
    verifiedAt: new Date().toISOString(),
  };
}
