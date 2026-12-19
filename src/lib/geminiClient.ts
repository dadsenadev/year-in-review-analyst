import type {
  AnalystAdjustment,
  ChatMessage,
  EvidenceChunk,
  NextYearPlan,
  ShareableStory,
  YearAnalysis,
} from '../types/review';
import { partitionPrivacyChunks } from './evidenceValidation';
import { filterPublicAdjustmentsForStory } from './privacyAudit';
import {
  type GroundingVerificationReport,
  verifyNextYearPlanGrounding,
  verifyShareableStoryGrounding,
  verifyYearAnalysisGrounding,
} from './groundingVerifier';

const TRANSIENT_HTTP_STATUSES = new Set([408, 429, 500, 502, 503, 504]);
const MAX_CLIENT_ATTEMPTS = 2;
const RETRY_DELAY_MS = 450;
const MAX_CACHE_ENTRIES = 24;

export interface PromptBudgetMeta {
  totalChunks: number;
  includedChunks: number;
  deduplicatedChunks: number;
  truncatedChunks: number;
  estimatedTokens: number;
  budgetChars: number;
  truncated: boolean;
}

export function formatPromptBudgetNotice(meta: PromptBudgetMeta | undefined): string | null {
  if (!meta) return null;
  if (!meta.truncated && meta.deduplicatedChunks === 0) return null;
  const parts: string[] = [];
  if (meta.truncated) {
    parts.push(
      `Prompt budget applied: analyzed ${meta.includedChunks} of ${meta.totalChunks} artifacts (prioritized overrides, monthly coverage, and recent entries; ${meta.truncatedChunks} omitted, ~${meta.estimatedTokens.toLocaleString()} tokens).`
    );
  }
  if (meta.deduplicatedChunks > 0) {
    parts.push(`Skipped ${meta.deduplicatedChunks} duplicate entry(ies) before calling Gemini.`);
  }
  return parts.join(' ');
}

// Fast deterministic 64-bit string hash (two independent 32-bit lanes) for compact cache keys
function hashString64(input: string): string {
  let h1 = 0xdeadbeef ^ input.length;
  let h2 = 0x41c6ce57 ^ input.length;
  for (let i = 0; i < input.length; i++) {
    const ch = input.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return `${(h2 >>> 0).toString(16).padStart(8, '0')}${(h1 >>> 0).toString(16).padStart(8, '0')}`;
}

interface WireEvidenceChunk {
  id: string;
  sourceFile: string;
  sourceType: EvidenceChunk['sourceType'];
  timestamp: string;
  title: string;
  excerpt: string;
  isPrivate: boolean;
}

interface WireAdjustment {
  id: string;
  targetId: string;
  targetTitle: string;
  targetSection: AnalystAdjustment['targetSection'];
  originalClaim: string;
  userOverride: string;
  rationale: string;
  createdAt: string;
}

/** Strips UI-only metadata/tags/whitespace before wire transmission and hashing. */
export function compactChunksForWire(chunks: EvidenceChunk[]): WireEvidenceChunk[] {
  const seen = new Set<string>();
  const out: WireEvidenceChunk[] = [];
  for (const c of chunks) {
    const title = c.title.replace(/\s+/g, ' ').trim();
    const excerpt = c.excerpt.replace(/\s+/g, ' ').trim();
    const timestamp = (c.timestamp || '2026-01-01').slice(0, 10);
    const key = `${c.sourceType}|${timestamp}|${title.toLowerCase()}|${excerpt.toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      id: c.id,
      sourceFile: c.sourceFile,
      sourceType: c.sourceType,
      timestamp,
      title,
      excerpt,
      isPrivate: Boolean(c.isPrivate),
    });
  }
  return out;
}

/** Strips UI-only diffs/affectedSurfaces from adjustments before wire transmission and hashing. */
export function compactAdjustmentsForWire(adjustments: AnalystAdjustment[]): WireAdjustment[] {
  return adjustments.slice(0, 20).map((a) => ({
    id: a.id,
    targetId: a.targetId,
    targetTitle: a.targetTitle.replace(/\s+/g, ' ').trim(),
    targetSection: a.targetSection,
    originalClaim: a.originalClaim.replace(/\s+/g, ' ').trim().slice(0, 240),
    userOverride: a.userOverride.replace(/\s+/g, ' ').trim().slice(0, 320),
    rationale: a.rationale.replace(/\s+/g, ' ').trim().slice(0, 240),
    createdAt: a.createdAt,
  }));
}

// In-memory request deduplication & deterministic hash-keyed cache
const inFlightRequests = new Map<string, Promise<unknown>>();
const completedResponseCache = new Map<string, unknown>();

export function clearGeminiClientCache(): void {
  inFlightRequests.clear();
  completedResponseCache.clear();
}

export function buildGeminiRequestFingerprint(endpoint: string, payload: unknown): string {
  return `${endpoint}:${hashString64(JSON.stringify(payload))}`;
}

async function runDeduplicatedRequest<T>(
  fingerprint: string,
  force: boolean | undefined,
  executor: () => Promise<T>
): Promise<T> {
  if (!force && completedResponseCache.has(fingerprint)) {
    return completedResponseCache.get(fingerprint) as T;
  }
  if (!force) {
    const active = inFlightRequests.get(fingerprint);
    if (active) {
      return active as Promise<T>;
    }
  }

  const promise = executor()
    .then((res) => {
      completedResponseCache.set(fingerprint, res);
      if (completedResponseCache.size > MAX_CACHE_ENTRIES) {
        const oldestKey = completedResponseCache.keys().next().value;
        if (oldestKey) completedResponseCache.delete(oldestKey);
      }
      return res;
    })
    .finally(() => {
      if (inFlightRequests.get(fingerprint) === promise) {
        inFlightRequests.delete(fingerprint);
      }
    });

  inFlightRequests.set(fingerprint, promise);
  return promise;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function scrubClientErrorText(raw: string): string {
  return raw
    .replace(/\r?\n\s*at\s+[\s\S]*$/m, '')
    .replace(/AIza[0-9A-Za-z_-]{16,}/g, '[REDACTED_KEY]')
    .replace(/([?&](?:key|api_key)=)[^&\s"']+/gi, '$1[REDACTED_KEY]')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 280);
}

async function parseErrorResponse(res: Response): Promise<string> {
  const rawText = await res.text().catch(() => '');
  const trimmed = rawText.trim();
  if (trimmed) {
    try {
      const data = JSON.parse(trimmed) as { error?: string; message?: string };
      if (typeof data?.error === 'string' && data.error.trim()) {
        return scrubClientErrorText(data.error);
      }
      if (typeof data?.message === 'string' && data.message.trim()) {
        return scrubClientErrorText(data.message);
      }
    } catch {
      // Non-JSON error body (e.g. reverse proxy HTML or plain text)
      if (!/^<!doctype|^<html/i.test(trimmed)) {
        return scrubClientErrorText(trimmed);
      }
    }
  }
  return `Request failed with status ${res.status}.`;
}

async function parseJsonHttpResponse<T>(res: Response, label: string): Promise<T> {
  const rawText = await res.text();
  const trimmed = rawText.replace(/^\uFEFF/, '').trim();
  if (!trimmed) {
    throw new Error(`Received an empty response for ${label}.`);
  }
  try {
    return JSON.parse(trimmed) as T;
  } catch (err) {
    if (/^<!doctype|^<html/i.test(trimmed)) {
      throw new Error(
        `Server returned an HTML page instead of JSON for ${label}. Verify the backend API server is running.`
      );
    }
    throw new Error(
      `Failed to parse JSON response for ${label}: ${
        err instanceof Error ? err.message : 'Invalid JSON'
      }`
    );
  }
}

function parsePromptMetaHeader(res: Response): PromptBudgetMeta | undefined {
  const raw = res.headers?.get?.('x-prompt-meta');
  if (!raw) return undefined;
  try {
    const parsed = JSON.parse(raw) as PromptBudgetMeta;
    return typeof parsed?.includedChunks === 'number' ? parsed : undefined;
  } catch {
    return undefined;
  }
}

async function postJsonWithRetry<T>(
  url: string,
  body: unknown,
  label: string,
  signal?: AbortSignal
): Promise<{ data: T; promptMeta?: PromptBudgetMeta }> {
  let lastError: Error | null = null;

  for (let attempt = 1; attempt <= MAX_CLIENT_ATTEMPTS; attempt++) {
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal,
      });

      if (!res.ok) {
        const message = await parseErrorResponse(res);
        const err = new Error(message);
        if (TRANSIENT_HTTP_STATUSES.has(res.status) && attempt < MAX_CLIENT_ATTEMPTS) {
          lastError = err;
          await sleep(RETRY_DELAY_MS * attempt);
          continue;
        }
        throw err;
      }

      const data = await parseJsonHttpResponse<T>(res, label);
      return { data, promptMeta: parsePromptMetaHeader(res) };
    } catch (err) {
      if (signal?.aborted || (err instanceof Error && err.name === 'AbortError')) {
        throw err;
      }
      const isNetworkFailure = err instanceof TypeError;
      if (isNetworkFailure && attempt < MAX_CLIENT_ATTEMPTS) {
        lastError = err;
        await sleep(RETRY_DELAY_MS * attempt);
        continue;
      }
      throw err instanceof Error ? err : new Error(`Unexpected error during ${label}.`);
    }
  }

  throw lastError ?? new Error(`Request failed for ${label}.`);
}

export interface SseFramePayload {
  text?: string;
  error?: string;
  done?: boolean;
  modelUsed?: string;
}

/**
 * Safely extracts and parses SSE `data:` payloads from a single event block.
 * Supports LF/CRLF line endings, multi-line `data:` frames, and optional whitespace after `data:`.
 */
export function parseSseEventBlock(block: string): SseFramePayload | null {
  const dataLines = block
    .split(/\r?\n/)
    .filter((line) => line.startsWith('data:'))
    .map((line) => line.slice(5).trimStart());

  if (dataLines.length === 0) return null;
  const jsonStr = dataLines.join('\n').trim();
  if (!jsonStr || jsonStr === '[DONE]') return { done: true };

  try {
    const parsed = JSON.parse(jsonStr) as unknown;
    if (!parsed || typeof parsed !== 'object') {
      return null;
    }
    return parsed as SseFramePayload;
  } catch {
    throw new Error('Received a malformed streaming payload from the analyst server.');
  }
}

export async function runYearAnalysisApi(params: {
  chunks: EvidenceChunk[];
  adjustments: AnalystAdjustment[];
  reviewYear: number;
  datasetLabel: string;
  signal?: AbortSignal;
  force?: boolean;
}): Promise<{
  analysis: YearAnalysis;
  downgradedCount: number;
  report: GroundingVerificationReport;
  promptMeta?: PromptBudgetMeta;
}> {
  if (!Array.isArray(params.chunks) || params.chunks.length === 0) {
    throw new Error('Upload or load at least one evidence artifact before running analysis.');
  }
  const body = {
    chunks: compactChunksForWire(params.chunks),
    adjustments: compactAdjustmentsForWire(params.adjustments),
    reviewYear: params.reviewYear,
    datasetLabel: params.datasetLabel,
  };
  const fp = buildGeminiRequestFingerprint('/api/gemini/analyze', body);

  return runDeduplicatedRequest(fp, params.force, async () => {
    const { data: raw, promptMeta } = await postJsonWithRetry<YearAnalysis>(
      '/api/gemini/analyze',
      body,
      'Year Overview Analysis',
      params.signal
    );
    const verified = verifyYearAnalysisGrounding(raw, params.chunks);
    return {
      analysis: verified.analysis,
      downgradedCount: verified.report.downgradedClaimCount,
      report: verified.report,
      promptMeta,
    };
  });
}

export async function runNextYearPlanApi(params: {
  chunks: EvidenceChunk[];
  analysis: YearAnalysis | null;
  adjustments: AnalystAdjustment[];
  capacityLevel: number;
  reviewYear: number;
  datasetLabel: string;
  signal?: AbortSignal;
  force?: boolean;
}): Promise<{
  plan: NextYearPlan;
  report: GroundingVerificationReport;
  promptMeta?: PromptBudgetMeta;
}> {
  if (!Array.isArray(params.chunks) || params.chunks.length === 0) {
    throw new Error('No evidence artifacts available to build a Next-Year Plan.');
  }
  const safeCapacity = Math.max(1, Math.min(100, Math.round(params.capacityLevel || 65)));
  const body = {
    chunks: compactChunksForWire(params.chunks),
    analysis: params.analysis
      ? {
          executiveSynthesis: {
            headline: params.analysis.executiveSynthesis.headline,
          },
        }
      : null,
    adjustments: compactAdjustmentsForWire(params.adjustments),
    capacityLevel: safeCapacity,
    reviewYear: params.reviewYear,
    datasetLabel: params.datasetLabel,
  };
  const fp = buildGeminiRequestFingerprint('/api/gemini/plan', body);

  return runDeduplicatedRequest(fp, params.force, async () => {
    const { data: raw, promptMeta } = await postJsonWithRetry<NextYearPlan>(
      '/api/gemini/plan',
      body,
      'Next-Year Plan',
      params.signal
    );
    const verified = verifyNextYearPlanGrounding(raw, params.chunks);
    return { ...verified, promptMeta };
  });
}

export async function runShareableStoryApi(params: {
  chunks: EvidenceChunk[];
  adjustments: AnalystAdjustment[];
  reviewYear: number;
  datasetLabel: string;
  signal?: AbortSignal;
  force?: boolean;
}): Promise<{
  story: ShareableStory;
  report: GroundingVerificationReport;
  promptMeta?: PromptBudgetMeta;
}> {
  // Strictly exclude private chunks AND private-referencing adjustments BEFORE sending over the wire
  const { publicChunks, privateChunks } = partitionPrivacyChunks(params.chunks);
  const safeAdjustments = filterPublicAdjustmentsForStory(params.adjustments, params.chunks);
  if (publicChunks.length === 0) {
    throw new Error(
      'Every artifact is marked Private. Unmark at least one entry in Sources & Privacy to generate a shareable story.'
    );
  }

  const body = {
    publicChunks: compactChunksForWire(publicChunks),
    adjustments: compactAdjustmentsForWire(safeAdjustments),
    reviewYear: params.reviewYear,
    datasetLabel: params.datasetLabel,
    redactedCount: privateChunks.length,
  };
  const fp = buildGeminiRequestFingerprint('/api/gemini/story', body);

  return runDeduplicatedRequest(fp, params.force, async () => {
    const { data: raw, promptMeta } = await postJsonWithRetry<ShareableStory>(
      '/api/gemini/story',
      body,
      'Shareable Story',
      params.signal
    );
    const verified = verifyShareableStoryGrounding(raw, params.chunks);
    return { ...verified, promptMeta };
  });
}

export async function streamAnalystChatApi(params: {
  question: string;
  history: ChatMessage[];
  chunks: EvidenceChunk[];
  adjustments: AnalystAdjustment[];
  reviewYear: number;
  onToken: (delta: string) => void;
  signal?: AbortSignal;
}): Promise<string> {
  const trimmedQuestion = params.question.trim();
  if (!trimmedQuestion) {
    throw new Error('Question cannot be empty.');
  }
  if (!Array.isArray(params.chunks) || params.chunks.length === 0) {
    throw new Error('Upload or load evidence artifacts before asking questions.');
  }

  const res = await fetch('/api/gemini/chat', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      question: trimmedQuestion.slice(0, 4000),
      history: params.history.slice(-6).map((m) => ({
        role: m.role,
        content: m.content.slice(0, 1200),
      })),
      chunks: compactChunksForWire(params.chunks),
      adjustments: compactAdjustmentsForWire(params.adjustments),
      reviewYear: params.reviewYear,
    }),
    signal: params.signal,
  });

  if (!res.ok) {
    throw new Error(await parseErrorResponse(res));
  }

  const contentType = res.headers.get('content-type') ?? '';
  if (contentType.includes('text/html')) {
    throw new Error(
      'Server returned HTML instead of a chat stream. Verify the backend API server is running.'
    );
  }

  const reader = res.body?.getReader();
  if (!reader) {
    throw new Error('Browser streaming reader unavailable.');
  }

  const decoder = new TextDecoder();
  let buffer = '';
  let fullText = '';

  const processBlock = (block: string) => {
    const payload = parseSseEventBlock(block);
    if (!payload) return;
    if (payload.error) {
      throw new Error(payload.error);
    }
    if (payload.text) {
      fullText += payload.text;
      params.onToken(payload.text);
    }
  };

  while (true) {
    const { value, done } = await reader.read();
    if (done) {
      buffer += decoder.decode();
      break;
    }
    buffer += decoder.decode(value, { stream: true });

    const events = buffer.split(/\r?\n\r?\n/);
    buffer = events.pop() ?? '';

    for (const block of events) {
      processBlock(block);
    }
  }

  // Flush any trailing SSE frame that didn't end with a double newline
  if (buffer.trim()) {
    processBlock(buffer);
  }

  if (!fullText.trim()) {
    throw new Error('The analyst stream ended without returning a response.');
  }

  return fullText;
}
