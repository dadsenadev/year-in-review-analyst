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

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function parseErrorResponse(res: Response): Promise<string> {
  const rawText = await res.text().catch(() => '');
  const trimmed = rawText.trim();
  if (trimmed) {
    try {
      const data = JSON.parse(trimmed) as { error?: string; message?: string };
      if (typeof data?.error === 'string' && data.error.trim()) return data.error;
      if (typeof data?.message === 'string' && data.message.trim()) return data.message;
    } catch {
      // Non-JSON error body (e.g. reverse proxy HTML or plain text)
      if (!/^<!doctype|^<html/i.test(trimmed)) {
        return trimmed.slice(0, 240);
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

async function postJsonWithRetry<T>(
  url: string,
  body: unknown,
  label: string,
  signal?: AbortSignal
): Promise<T> {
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

      return await parseJsonHttpResponse<T>(res, label);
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
}): Promise<{
  analysis: YearAnalysis;
  downgradedCount: number;
  report: GroundingVerificationReport;
}> {
  const raw = await postJsonWithRetry<YearAnalysis>(
    '/api/gemini/analyze',
    {
      chunks: params.chunks,
      adjustments: params.adjustments,
      reviewYear: params.reviewYear,
      datasetLabel: params.datasetLabel,
    },
    'Year Overview Analysis',
    params.signal
  );
  const verified = verifyYearAnalysisGrounding(raw, params.chunks);
  return {
    analysis: verified.analysis,
    downgradedCount: verified.report.downgradedClaimCount,
    report: verified.report,
  };
}

export async function runNextYearPlanApi(params: {
  chunks: EvidenceChunk[];
  analysis: YearAnalysis | null;
  adjustments: AnalystAdjustment[];
  capacityLevel: number;
  reviewYear: number;
  datasetLabel: string;
  signal?: AbortSignal;
}): Promise<{ plan: NextYearPlan; report: GroundingVerificationReport }> {
  const raw = await postJsonWithRetry<NextYearPlan>(
    '/api/gemini/plan',
    {
      chunks: params.chunks,
      analysis: params.analysis,
      adjustments: params.adjustments,
      capacityLevel: params.capacityLevel,
      reviewYear: params.reviewYear,
      datasetLabel: params.datasetLabel,
    },
    'Next-Year Plan',
    params.signal
  );
  return verifyNextYearPlanGrounding(raw, params.chunks);
}

export async function runShareableStoryApi(params: {
  chunks: EvidenceChunk[];
  adjustments: AnalystAdjustment[];
  reviewYear: number;
  datasetLabel: string;
  signal?: AbortSignal;
}): Promise<{ story: ShareableStory; report: GroundingVerificationReport }> {
  // Strictly exclude private chunks AND private-referencing adjustments BEFORE sending over the wire
  const { publicChunks, privateChunks } = partitionPrivacyChunks(params.chunks);
  const safeAdjustments = filterPublicAdjustmentsForStory(params.adjustments, params.chunks);
  if (publicChunks.length === 0) {
    throw new Error(
      'Every artifact is marked Private. Unmark at least one entry in Sources & Privacy to generate a shareable story.'
    );
  }

  const raw = await postJsonWithRetry<ShareableStory>(
    '/api/gemini/story',
    {
      publicChunks,
      adjustments: safeAdjustments,
      reviewYear: params.reviewYear,
      datasetLabel: params.datasetLabel,
      redactedCount: privateChunks.length,
    },
    'Shareable Story',
    params.signal
  );
  return verifyShareableStoryGrounding(raw, params.chunks);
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
  const res = await fetch('/api/gemini/chat', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      question: params.question,
      history: params.history.map((m) => ({ role: m.role, content: m.content })),
      chunks: params.chunks,
      adjustments: params.adjustments,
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
