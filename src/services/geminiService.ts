import { GoogleGenAI } from '@google/genai';
import type {
  AnalystAdjustment,
  EvidenceChunk,
  NextYearPlan,
  ShareableStory,
  YearAnalysis,
} from '../types/review.ts';
import { partitionPrivacyChunks } from '../lib/evidenceValidation.ts';
import { filterPublicAdjustmentsForStory } from '../lib/privacyAudit.ts';
import {
  verifyNextYearPlanGrounding,
  verifyShareableStoryGrounding,
  verifyYearAnalysisGrounding,
} from '../lib/groundingVerifier.ts';

export const DEFAULT_PRIMARY_MODEL = 'gemini-3.5-flash-lite';
export const DEFAULT_FALLBACK_MODELS = ['gemini-2.5-flash', 'gemini-2.5-flash-lite'] as const;
export const DEFAULT_PROMPT_CHAR_BUDGET = Number(process.env.GEMINI_PROMPT_CHAR_BUDGET || 48_000);
export const MAX_ADJUSTMENTS_IN_PROMPT = 20;

export interface PromptBudgetMeta {
  totalChunks: number;
  includedChunks: number;
  deduplicatedChunks: number;
  truncatedChunks: number;
  estimatedTokens: number;
  budgetChars: number;
  truncated: boolean;
}

export interface JsonSchemaObject {
  type: 'object' | 'array' | 'string' | 'integer' | 'number' | 'boolean';
  properties?: Record<string, JsonSchemaObject>;
  items?: JsonSchemaObject;
  required?: string[];
  enum?: readonly string[];
  description?: string;
}

export const ANALYSIS_JSON_SCHEMA: JsonSchemaObject = {
  type: 'object',
  properties: {
    executiveSynthesis: {
      type: 'object',
      properties: {
        headline: { type: 'string' },
        narrative: { type: 'string' },
        confidenceScore: { type: 'integer' },
        confidenceRationale: { type: 'string' },
        coverageSummary: { type: 'string' },
        evidence_ids: { type: 'array', items: { type: 'string' } },
        status: { type: 'string', enum: ['evidence_backed', 'adjusted', 'thin_evidence'] },
        adjustmentNote: { type: 'string' },
      },
      required: [
        'headline',
        'narrative',
        'confidenceScore',
        'confidenceRationale',
        'coverageSummary',
        'evidence_ids',
        'status',
      ],
    },
    monthlyTimeline: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          month: { type: 'string' },
          monthIndex: { type: 'integer' },
          evidenceCount: { type: 'integer' },
          energyScore: { type: 'integer' },
          frictionScore: { type: 'integer' },
          isSparse: { type: 'boolean' },
          highlight: { type: 'string' },
        },
        required: ['month', 'monthIndex', 'evidenceCount', 'energyScore', 'frictionScore', 'isSparse'],
      },
    },
    turningPoints: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          month: { type: 'string' },
          title: { type: 'string' },
          summary: { type: 'string' },
          impact: { type: 'string', enum: ['win', 'friction', 'pivot'] },
          evidence_ids: { type: 'array', items: { type: 'string' } },
          status: { type: 'string', enum: ['evidence_backed', 'adjusted', 'thin_evidence'] },
          adjustmentNote: { type: 'string' },
        },
        required: ['id', 'month', 'title', 'summary', 'impact', 'evidence_ids', 'status'],
      },
    },
    patterns: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          category: { type: 'string', enum: ['energy', 'drain', 'win', 'friction'] },
          title: { type: 'string' },
          detail: { type: 'string' },
          evidence_ids: { type: 'array', items: { type: 'string' } },
          status: { type: 'string', enum: ['evidence_backed', 'adjusted', 'thin_evidence'] },
          adjustmentNote: { type: 'string' },
        },
        required: ['id', 'category', 'title', 'detail', 'evidence_ids', 'status'],
      },
    },
    blindSpots: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          statedGoal: { type: 'string' },
          actualBehavior: { type: 'string' },
          consequence: { type: 'string' },
          evidence_ids: { type: 'array', items: { type: 'string' } },
          status: { type: 'string', enum: ['evidence_backed', 'adjusted', 'thin_evidence'] },
          adjustmentNote: { type: 'string' },
        },
        required: ['id', 'statedGoal', 'actualBehavior', 'consequence', 'evidence_ids', 'status'],
      },
    },
    thinEvidenceDisclosures: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          area: { type: 'string' },
          reason: { type: 'string' },
          missingMonths: { type: 'array', items: { type: 'string' } },
          evidence_ids: { type: 'array', items: { type: 'string' } },
        },
        required: ['id', 'area', 'reason', 'evidence_ids'],
      },
    },
  },
  required: [
    'executiveSynthesis',
    'monthlyTimeline',
    'turningPoints',
    'patterns',
    'blindSpots',
    'thinEvidenceDisclosures',
  ],
};

export const PLAN_JSON_SCHEMA: JsonSchemaObject = {
  type: 'object',
  properties: {
    capacityLevel: { type: 'integer' },
    capacitySummary: { type: 'string' },
    quarterlyThemes: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          quarter: { type: 'string', enum: ['Q1', 'Q2', 'Q3', 'Q4'] },
          theme: { type: 'string' },
          focus: { type: 'string' },
          evidence_ids: { type: 'array', items: { type: 'string' } },
          status: { type: 'string', enum: ['evidence_backed', 'adjusted', 'thin_evidence'] },
        },
        required: ['id', 'quarter', 'theme', 'focus', 'evidence_ids', 'status'],
      },
    },
    concreteBets: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          title: { type: 'string' },
          metric: { type: 'string' },
          effort: { type: 'string', enum: ['low', 'medium', 'high'] },
          rationale: { type: 'string' },
          evidence_ids: { type: 'array', items: { type: 'string' } },
          status: { type: 'string', enum: ['evidence_backed', 'adjusted', 'thin_evidence'] },
        },
        required: ['id', 'title', 'metric', 'effort', 'rationale', 'evidence_ids', 'status'],
      },
    },
    stopDoing: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          habit: { type: 'string' },
          whyStop: { type: 'string' },
          evidence_ids: { type: 'array', items: { type: 'string' } },
          status: { type: 'string', enum: ['evidence_backed', 'adjusted', 'thin_evidence'] },
        },
        required: ['id', 'habit', 'whyStop', 'evidence_ids', 'status'],
      },
    },
    riskMitigations: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          risk: { type: 'string' },
          mitigation: { type: 'string' },
          evidence_ids: { type: 'array', items: { type: 'string' } },
          status: { type: 'string', enum: ['evidence_backed', 'adjusted', 'thin_evidence'] },
        },
        required: ['id', 'risk', 'mitigation', 'evidence_ids', 'status'],
      },
    },
    assumptions: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          assumption: { type: 'string' },
          verificationCheck: { type: 'string' },
          evidence_ids: { type: 'array', items: { type: 'string' } },
          status: { type: 'string', enum: ['evidence_backed', 'adjusted', 'thin_evidence'] },
        },
        required: ['id', 'assumption', 'verificationCheck', 'evidence_ids', 'status'],
      },
    },
  },
  required: [
    'capacityLevel',
    'capacitySummary',
    'quarterlyThemes',
    'concreteBets',
    'stopDoing',
    'riskMitigations',
    'assumptions',
  ],
};

export const STORY_JSON_SCHEMA: JsonSchemaObject = {
  type: 'object',
  properties: {
    title: { type: 'string' },
    subtitle: { type: 'string' },
    audienceNote: { type: 'string' },
    slides: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          kicker: { type: 'string' },
          headline: { type: 'string' },
          body: { type: 'string' },
          keyStat: { type: 'string' },
          evidence_ids: { type: 'array', items: { type: 'string' } },
        },
        required: ['id', 'kicker', 'headline', 'body', 'evidence_ids'],
      },
    },
  },
  required: ['title', 'subtitle', 'audienceNote', 'slides'],
};

export const GEMINI_SCHEMAS = {
  analysis: ANALYSIS_JSON_SCHEMA,
  plan: PLAN_JSON_SCHEMA,
  story: STORY_JSON_SCHEMA,
} as const;

export interface AnalyzeYearRequest {
  chunks: EvidenceChunk[];
  adjustments?: AnalystAdjustment[];
  reviewYear?: number;
  datasetLabel?: string;
}

export interface AnalyzeYearResult {
  analysis: YearAnalysis;
  downgradedCount: number;
  modelUsed: string;
  promptMeta?: PromptBudgetMeta;
}

export interface GeneratePlanResult {
  plan: NextYearPlan;
  modelUsed: string;
  promptMeta?: PromptBudgetMeta;
}

export interface GenerateStoryResult {
  story: ShareableStory;
  modelUsed: string;
  promptMeta?: PromptBudgetMeta;
}

export interface GeneratePlanRequest {
  chunks: EvidenceChunk[];
  analysis: YearAnalysis | null;
  adjustments?: AnalystAdjustment[];
  capacityLevel?: number;
  reviewYear?: number;
  datasetLabel?: string;
}

export interface GenerateStoryRequest {
  publicChunks: EvidenceChunk[];
  adjustments?: AnalystAdjustment[];
  reviewYear?: number;
  datasetLabel?: string;
  redactedCount?: number;
}

export interface ChatHistoryTurn {
  role: 'user' | 'assistant';
  content: string;
}

export interface StreamChatRequest {
  question: string;
  history?: ChatHistoryTurn[];
  chunks: EvidenceChunk[];
  adjustments?: AnalystAdjustment[];
  reviewYear?: number;
  signal?: AbortSignal;
}

export type ChatStreamEvent =
  | { type: 'delta'; text: string }
  | { type: 'done'; modelUsed: string; fullText: string };

export interface GeminiClientLike {
  interactions?: {
    create: (params: Record<string, unknown>) => Promise<unknown>;
  };
  models: {
    generateContent: (params: {
      model: string;
      contents: string;
      config?: {
        systemInstruction?: string;
        responseMimeType?: string;
        responseJsonSchema?: unknown;
      };
    }) => Promise<{ text?: string }>;
    generateContentStream: (params: {
      model: string;
      contents: string;
      config?: {
        systemInstruction?: string;
      };
    }) => Promise<AsyncIterable<{ text?: string }>>;
  };
}

export interface GeminiServiceOptions {
  apiKey?: string;
  primaryModel?: string;
  fallbackModels?: string[];
  maxRetriesPerModel?: number;
  baseRetryDelayMs?: number;
  client?: GeminiClientLike;
  sleep?: (ms: number) => Promise<void>;
}

export class GeminiServiceError extends Error {
  status: number;
  code: string;
  retryable: boolean;

  constructor(
    message: string,
    options: { status?: number; code?: string; retryable?: boolean; cause?: unknown } = {}
  ) {
    super(message, options.cause !== undefined ? { cause: options.cause } : undefined);
    this.name = 'GeminiServiceError';
    this.status = options.status ?? 500;
    this.code = options.code ?? 'GEMINI_ERROR';
    this.retryable = options.retryable ?? false;
  }
}

function normalizeWhitespace(value: string | undefined): string {
  return (value ?? '').replace(/\s+/g, ' ').trim();
}

function buildCompactChunkLine(c: EvidenceChunk): string {
  const date = (c.timestamp || '2026-01-01').slice(0, 10);
  const title = normalizeWhitespace(c.title).slice(0, 140);
  const excerpt = normalizeWhitespace(c.excerpt).slice(0, 520);
  const priv = c.isPrivate ? '|P' : '';
  return `[${c.id}|${date}|${c.sourceType}|${c.sourceFile}${priv}] ${title}: ${excerpt}`;
}

function chunkDedupKey(c: EvidenceChunk): string {
  return `${c.sourceType}|${(c.timestamp || '').slice(0, 10)}|${normalizeWhitespace(c.title).toLowerCase()}|${normalizeWhitespace(c.excerpt).toLowerCase()}`;
}

const HIGH_SIGNAL_SOURCE_TYPES = new Set(['retrospective', 'expense', 'journal', 'commit']);

/**
 * Deduplicates, compacts, and prioritizes EvidenceChunks within a strict character/token budget.
 * Prioritizes:
 * 1. Chunks explicitly referenced by active AnalystAdjustments
 * 2. One representative entry per represented month (prevents dropping early months on long logs)
 * 3. Most recent and high-signal artifacts first
 */
export function compactEvidenceContext(
  chunks: EvidenceChunk[],
  adjustments: AnalystAdjustment[] = [],
  budgetChars: number = DEFAULT_PROMPT_CHAR_BUDGET
): { formatted: string; meta: PromptBudgetMeta } {
  const totalChunks = chunks.length;
  const seen = new Set<string>();
  const unique: EvidenceChunk[] = [];
  let deduplicatedChunks = 0;

  for (const c of chunks) {
    const key = chunkDedupKey(c);
    if (seen.has(key)) {
      deduplicatedChunks++;
      continue;
    }
    seen.add(key);
    unique.push(c);
  }

  // Collect IDs referenced by user adjustments for priority boost
  const priorityIds = new Set<string>();
  for (const a of adjustments) {
    if (a.targetId) priorityIds.add(a.targetId);
    const idMatches = `${a.originalClaim} ${a.userOverride} ${a.rationale}`.match(/\bev-[a-z0-9-]+\b/gi) ?? [];
    for (const m of idMatches) priorityIds.add(m);
  }

  // Sort by priority: adjustment-referenced > recency > high-signal sourceType
  const scored = unique
    .map((chunk) => {
      const dateStr = (chunk.timestamp || '2026-01-01').slice(0, 10);
      const monthKey = dateStr.slice(0, 7);
      const isAdjRef = priorityIds.has(chunk.id);
      const isHighSignal = HIGH_SIGNAL_SOURCE_TYPES.has(chunk.sourceType);
      return { chunk, dateStr, monthKey, isAdjRef, isHighSignal, line: buildCompactChunkLine(chunk) };
    })
    .sort((a, b) => {
      if (a.isAdjRef !== b.isAdjRef) return a.isAdjRef ? -1 : 1;
      if (a.dateStr !== b.dateStr) return b.dateStr.localeCompare(a.dateStr);
      if (a.isHighSignal !== b.isHighSignal) return a.isHighSignal ? -1 : 1;
      return a.chunk.id.localeCompare(b.chunk.id);
    });

  // Pass 1: preserve adjustment-referenced entries and at least one entry per month
  const selectedIds = new Set<string>();
  const coveredMonths = new Set<string>();
  const selectedLines: Array<{ id: string; dateStr: string; line: string }> = [];
  let usedChars = 0;

  const trySelect = (entry: (typeof scored)[number]): boolean => {
    const cost = entry.line.length + (selectedLines.length > 0 ? 1 : 0);
    if (usedChars + cost > budgetChars && selectedLines.length > 0) return false;
    selectedIds.add(entry.chunk.id);
    selectedLines.push({ id: entry.chunk.id, dateStr: entry.dateStr, line: entry.line });
    usedChars += cost;
    coveredMonths.add(entry.monthKey);
    return true;
  };

  for (const entry of scored) {
    if (entry.isAdjRef) {
      trySelect(entry);
    }
  }
  for (const entry of scored) {
    if (!selectedIds.has(entry.chunk.id) && !coveredMonths.has(entry.monthKey)) {
      trySelect(entry);
    }
  }
  // Pass 2: fill remaining budget with highest-priority remaining entries
  for (const entry of scored) {
    if (!selectedIds.has(entry.chunk.id)) {
      if (!trySelect(entry)) break;
    }
  }

  // Chronological order helps LLM reason accurately over monthly trajectories
  selectedLines.sort((a, b) =>
    a.dateStr !== b.dateStr ? a.dateStr.localeCompare(b.dateStr) : a.id.localeCompare(b.id)
  );

  const formatted = selectedLines.map((s) => s.line).join('\n');
  const includedChunks = selectedLines.length;
  const truncatedChunks = Math.max(0, unique.length - includedChunks);

  return {
    formatted,
    meta: {
      totalChunks,
      includedChunks,
      deduplicatedChunks,
      truncatedChunks,
      estimatedTokens: Math.ceil(formatted.length / 4),
      budgetChars,
      truncated: truncatedChunks > 0,
    },
  };
}

export function formatEvidenceContext(chunks: EvidenceChunk[]): string {
  return chunks.map(buildCompactChunkLine).join('\n');
}

export function formatAdjustmentsContext(adjustments: AnalystAdjustment[]): string {
  if (!adjustments || adjustments.length === 0) return 'None.';
  const recent = adjustments.slice(0, MAX_ADJUSTMENTS_IN_PROMPT);
  const lines = recent.map(
    (a, idx) =>
      `${idx + 1}. [${a.targetSection}] "${normalizeWhitespace(a.targetTitle).slice(0, 100)}": prev="${normalizeWhitespace(a.originalClaim).slice(0, 160)}" -> override="${normalizeWhitespace(a.userOverride).slice(0, 220)}" (why: ${normalizeWhitespace(a.rationale).slice(0, 160)})`
  );
  if (adjustments.length > recent.length) {
    lines.push(`(${adjustments.length - recent.length} older override(s) omitted for brevity.)`);
  }
  return lines.join('\n');
}

/**
 * Extracts the first balanced JSON object `{ ... }` from text that may include
 * accidental preamble/epilogue prose outside the JSON payload.
 */
function extractBalancedJsonObject(text: string): string | null {
  const start = text.indexOf('{');
  if (start === -1) return null;

  let depth = 0;
  let inString = false;
  let escaped = false;

  for (let i = start; i < text.length; i++) {
    const ch = text[i];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }

    if (ch === '"') {
      inString = true;
    } else if (ch === '{') {
      depth++;
    } else if (ch === '}') {
      depth--;
      if (depth === 0) {
        return text.slice(start, i + 1);
      }
    }
  }

  return null;
}

/**
 * Parses and validates structured JSON returned by Gemini.
 * Handles UTF-8 BOM, markdown code fences, and accidental surrounding prose,
 * and marks malformed outputs as retryable so the service can automatically retry/fallback.
 */
export function parseStructuredJsonResponse<T>(
  rawText: string | undefined,
  label: string,
  validateShape?: (value: unknown) => value is T
): T {
  const trimmed = (rawText ?? '').replace(/^\uFEFF/, '').trim();
  if (!trimmed) {
    throw new GeminiServiceError(`Gemini returned an empty response for ${label}.`, {
      status: 502,
      code: 'EMPTY_RESPONSE',
      retryable: true,
    });
  }

  const unfenced = trimmed
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  let parsed: unknown;
  try {
    parsed = JSON.parse(unfenced);
  } catch (directErr) {
    const extracted = extractBalancedJsonObject(unfenced);
    if (!extracted) {
      throw new GeminiServiceError(
        `Gemini returned invalid JSON for ${label}: ${
          directErr instanceof Error ? directErr.message : 'Parse error'
        }`,
        { status: 502, code: 'INVALID_JSON', retryable: true, cause: directErr }
      );
    }
    try {
      parsed = JSON.parse(extracted);
    } catch (extractErr) {
      throw new GeminiServiceError(
        `Gemini returned malformed JSON for ${label}: ${
          extractErr instanceof Error ? extractErr.message : 'Parse error'
        }`,
        { status: 502, code: 'INVALID_JSON', retryable: true, cause: extractErr }
      );
    }
  }

  if (validateShape && !validateShape(parsed)) {
    throw new GeminiServiceError(
      `Gemini response for ${label} did not match the required structured JSON schema.`,
      { status: 502, code: 'SCHEMA_MISMATCH', retryable: true }
    );
  }

  return parsed as T;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

type RawYearAnalysisPayload = Omit<YearAnalysis, 'generatedAt' | 'isAiGenerated'>;
type RawNextYearPlanPayload = Omit<NextYearPlan, 'generatedAt' | 'isAiGenerated'>;
type RawShareableStoryPayload = Omit<
  ShareableStory,
  'generatedAt' | 'isAiGenerated' | 'includedChunkIds' | 'redactedChunkIds'
>;

function isRawYearAnalysis(value: unknown): value is RawYearAnalysisPayload {
  if (!isRecord(value)) return false;
  const synth = value.executiveSynthesis;
  if (!isRecord(synth)) return false;
  if (typeof synth.headline !== 'string' || typeof synth.narrative !== 'string') return false;
  return (
    Array.isArray(value.monthlyTimeline) &&
    Array.isArray(value.turningPoints) &&
    Array.isArray(value.patterns) &&
    Array.isArray(value.blindSpots) &&
    Array.isArray(value.thinEvidenceDisclosures)
  );
}

function isRawNextYearPlan(value: unknown): value is RawNextYearPlanPayload {
  if (!isRecord(value)) return false;
  if (typeof value.capacitySummary !== 'string') return false;
  return (
    Array.isArray(value.quarterlyThemes) &&
    Array.isArray(value.concreteBets) &&
    Array.isArray(value.stopDoing) &&
    Array.isArray(value.riskMitigations) &&
    Array.isArray(value.assumptions)
  );
}

function isRawShareableStory(value: unknown): value is RawShareableStoryPayload {
  if (!isRecord(value)) return false;
  if (typeof value.title !== 'string' || typeof value.subtitle !== 'string') return false;
  return Array.isArray(value.slides) && value.slides.length > 0;
}

/**
 * Scrubs any accidental API keys, bearer tokens, query-string credentials,
 * or multi-line stack frames from error messages before logging or returning to clients.
 */
export function sanitizeSafeErrorMessage(rawMessage: string | undefined): string {
  if (!rawMessage) return 'Unexpected error calling Gemini API.';
  let cleaned = String(rawMessage);

  // Strip configured API key value if it ever echoed in an upstream exception
  const configuredKey = process.env.GEMINI_API_KEY?.trim();
  if (configuredKey && configuredKey.length >= 6) {
    cleaned = cleaned.split(configuredKey).join('[REDACTED_KEY]');
  }

  cleaned = cleaned
    // Strip stack trace frames
    .replace(/\r?\n\s*at\s+[\s\S]*$/m, '')
    // Strip Google API key patterns and query parameters
    .replace(/AIza[0-9A-Za-z_-]{16,}/g, '[REDACTED_KEY]')
    .replace(/([?&](?:key|api_key)=)[^&\s"']+/gi, '$1[REDACTED_KEY]')
    .replace(/(Bearer\s+)[A-Za-z0-9._~+/=-]+/gi, '$1[REDACTED_TOKEN]')
    .replace(/\s+/g, ' ')
    .trim();

  if (!cleaned) return 'Unexpected error calling Gemini API.';
  return cleaned.length > 280 ? `${cleaned.slice(0, 279)}…` : cleaned;
}

export function normalizeGeminiError(err: unknown): GeminiServiceError {
  if (err instanceof GeminiServiceError) {
    return new GeminiServiceError(sanitizeSafeErrorMessage(err.message), {
      status: err.status,
      code: err.code,
      retryable: err.retryable,
    });
  }

  const e = err as {
    name?: string;
    status?: number;
    statusCode?: number;
    message?: string;
    code?: string;
  };
  const status =
    typeof e?.status === 'number'
      ? e.status
      : typeof e?.statusCode === 'number'
      ? e.statusCode
      : 500;
  const rawMessage = e?.message || 'Unexpected error calling Gemini API.';
  const safeMessage = sanitizeSafeErrorMessage(rawMessage);
  const lower = rawMessage.toLowerCase();

  if (e?.name === 'AbortError' || lower.includes('aborted')) {
    return new GeminiServiceError('Request was cancelled before completion.', {
      status: 499,
      code: 'ABORTED',
      retryable: false,
    });
  }

  if (
    rawMessage.includes('API_KEY_INVALID') ||
    rawMessage.includes('PERMISSION_DENIED') ||
    status === 401 ||
    status === 403
  ) {
    return new GeminiServiceError(
      'Gemini API key was rejected. Please verify GEMINI_API_KEY in Settings > Secrets.',
      {
        status: status === 403 ? 403 : 401,
        code: 'API_KEY_ERROR',
        retryable: false,
      }
    );
  }

  if (rawMessage.includes('RESOURCE_EXHAUSTED') || status === 429) {
    return new GeminiServiceError(
      'Gemini API quota or rate limit exceeded. Wait a moment and retry, or check your billing tier in Settings > Secrets.',
      {
        status: 429,
        code: 'RATE_LIMIT',
        retryable: true,
      }
    );
  }

  if (
    status === 404 ||
    lower.includes('not found') ||
    lower.includes('not supported') ||
    lower.includes('unknown model')
  ) {
    return new GeminiServiceError(safeMessage, {
      status: 404,
      code: 'MODEL_UNAVAILABLE',
      retryable: true,
    });
  }

  const isTransientNetwork =
    status >= 500 ||
    status === 408 ||
    lower.includes('unavailable') ||
    lower.includes('deadline') ||
    lower.includes('timeout') ||
    lower.includes('econnreset') ||
    lower.includes('fetch failed') ||
    lower.includes('overloaded');

  return new GeminiServiceError(
    status >= 500 && !isTransientNetwork
      ? 'Upstream service encountered an unexpected error.'
      : safeMessage,
    {
      status,
      code:
        typeof e?.code === 'string'
          ? e.code
          : isTransientNetwork
          ? 'TRANSIENT_UPSTREAM'
          : 'GEMINI_ERROR',
      retryable: isTransientNetwork,
    }
  );
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isInteractionsStreamEvent(
  event: unknown
): event is {
  event_type?: string;
  delta?: { type?: string; text?: string };
  error?: { message?: string; code?: string };
} {
  return isRecord(event);
}

export class GeminiAnalystService {
  private readonly apiKeyOverride?: string;
  private readonly models: string[];
  private readonly maxRetriesPerModel: number;
  private readonly baseRetryDelayMs: number;
  private readonly injectedClient?: GeminiClientLike;
  private readonly sleepFn: (ms: number) => Promise<void>;

  constructor(options: GeminiServiceOptions = {}) {
    this.apiKeyOverride = options.apiKey;
    this.injectedClient = options.client;
    this.maxRetriesPerModel = options.maxRetriesPerModel ?? 2;
    this.baseRetryDelayMs = options.baseRetryDelayMs ?? 350;
    this.sleepFn = options.sleep ?? defaultSleep;

    const envPrimary = process.env.GEMINI_MODEL?.trim();
    const envFallbacks = process.env.GEMINI_FALLBACK_MODELS
      ? process.env.GEMINI_FALLBACK_MODELS.split(',')
          .map((m) => m.trim())
          .filter(Boolean)
      : [];

    const primary = options.primaryModel?.trim() || envPrimary || DEFAULT_PRIMARY_MODEL;
    const fallbacks = options.fallbackModels ?? (envFallbacks.length > 0 ? envFallbacks : [...DEFAULT_FALLBACK_MODELS]);

    const deduped: string[] = [];
    for (const model of [primary, ...fallbacks]) {
      if (model && !deduped.includes(model)) {
        deduped.push(model);
      }
    }
    this.models = deduped;
  }

  private getClient(): GeminiClientLike {
    if (this.injectedClient) return this.injectedClient;
    const apiKey = this.apiKeyOverride ?? process.env.GEMINI_API_KEY;
    if (!apiKey) {
      throw new GeminiServiceError(
        'GEMINI_API_KEY is not configured. Add it in Settings > Secrets to run live Gemini analysis.',
        { status: 500, code: 'MISSING_API_KEY', retryable: false }
      );
    }
    return new GoogleGenAI({
      apiKey,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    }) as unknown as GeminiClientLike;
  }

  private async runStructuredJsonCall<T>(params: {
    label: string;
    systemInstruction: string;
    prompt: string;
    schema: JsonSchemaObject;
    validateShape: (value: unknown) => value is T;
    thinkingLevel?: 'minimal' | 'low';
  }): Promise<{ data: T; modelUsed: string }> {
    const client = this.getClient();
    let lastError: GeminiServiceError | null = null;

    for (const model of this.models) {
      // Transport 1: Interactions API (supports Gemini 3.5+ thinking_level + response_format)
      // Transport 2: Standard models.generateContent with responseJsonSchema fallback
      const transports: Array<'interactions' | 'models'> = client.interactions
        ? ['interactions', 'models']
        : ['models'];

      for (const transport of transports) {
        let modelUnavailableOnTransport = false;

        for (let attempt = 1; attempt <= this.maxRetriesPerModel; attempt++) {
          try {
            let rawText: string | undefined;

            if (transport === 'interactions' && client.interactions) {
              const interaction = (await client.interactions.create({
                model,
                input: params.prompt,
                system_instruction: params.systemInstruction,
                generation_config: { thinking_level: params.thinkingLevel ?? 'low' },
                store: false,
                response_format: {
                  type: 'text',
                  mime_type: 'application/json',
                  schema: params.schema,
                },
              })) as { output_text?: string };
              rawText = interaction?.output_text;
            } else {
              const response = await client.models.generateContent({
                model,
                contents: params.prompt,
                config: {
                  systemInstruction: params.systemInstruction,
                  responseMimeType: 'application/json',
                  responseJsonSchema: params.schema,
                },
              });
              rawText = response?.text;
            }

            const data = parseStructuredJsonResponse<T>(rawText, params.label, params.validateShape);
            return { data, modelUsed: model };
          } catch (err) {
            const normalized = normalizeGeminiError(err);
            lastError = normalized;

            // Non-retryable errors (bad API key, abort) stop immediately
            if (!normalized.retryable) {
              throw normalized;
            }

            // If this model/endpoint combo is unsupported, immediately move to next transport or fallback model
            if (normalized.code === 'MODEL_UNAVAILABLE') {
              modelUnavailableOnTransport = true;
              break;
            }

            if (attempt < this.maxRetriesPerModel) {
              const delay = this.baseRetryDelayMs * Math.pow(2, attempt - 1);
              await this.sleepFn(delay);
            }
          }
        }

        if (modelUnavailableOnTransport && transport === 'models') {
          break;
        }
      }
    }

    throw (
      lastError ??
      new GeminiServiceError(`Unable to complete ${params.label} with Gemini.`, {
        status: 502,
        code: 'EXHAUSTED_FALLBACKS',
        retryable: false,
      })
    );
  }

  async analyzeYear(request: AnalyzeYearRequest): Promise<AnalyzeYearResult> {
    const { chunks, adjustments = [], reviewYear = 2026, datasetLabel = 'Annual Review' } = request;

    if (!Array.isArray(chunks) || chunks.length === 0) {
      throw new GeminiServiceError('Upload at least one evidence artifact before running analysis.', {
        status: 400,
        code: 'EMPTY_CHUNKS',
        retryable: false,
      });
    }

    const systemInstruction = `You are a rigorous, honest Year-in-Review Analyst. Your job is NOT generic flattery; you synthesize real patterns, turning points, contradictions (blind spots), and missing-data disclosures strictly grounded in the provided EvidenceChunks.
CRITICAL CITATION RULES:
1. Every claim in executiveSynthesis, turningPoints, patterns, and blindSpots MUST cite exact EvidenceChunk IDs (e.g. "ev-01") from the provided list in its evidence_ids array. Never invent IDs.
2. If evidence is sparse or missing for any month (0 or 1 artifact), set energyScore=0 and frictionScore=0 for 0-artifact months, set isSparse=true, and explicitly disclose those months in thinEvidenceDisclosures.
3. Respect every User AnalystAdjustment override: re-weight or reframe affected insights accordingly, set status="adjusted", and explain what changed in adjustmentNote.
4. Keep prose crisp, analytical, and concrete with real numbers from the logs.`;

    const { formatted: evidenceText, meta: promptMeta } = compactEvidenceContext(
      chunks,
      adjustments
    );

    const prompt = `Analyze the ${reviewYear} review dataset "${datasetLabel}".

UPLOADED EVIDENCE CHUNKS (${promptMeta.includedChunks}/${promptMeta.totalChunks} included${promptMeta.truncated ? ', prioritized by adjustments/months/recency' : ''}; format [id|date|type|file|P=private]):
${evidenceText}

USER ANALYST ADJUSTMENTS / OVERRIDES:
${formatAdjustmentsContext(adjustments)}

Return structured JSON matching the exact schema with 12 monthlyTimeline entries (monthIndex 1..12, month "Jan".."Dec"), 3-5 turningPoints, 3-5 patterns, 2-3 blindSpots, and honest thinEvidenceDisclosures.`;

    const { data, modelUsed } = await this.runStructuredJsonCall<RawYearAnalysisPayload>({
      label: 'Year Overview Analysis',
      systemInstruction,
      prompt,
      schema: ANALYSIS_JSON_SCHEMA,
      validateShape: isRawYearAnalysis,
      thinkingLevel: 'low',
    });

    const assembled: YearAnalysis = {
      ...data,
      generatedAt: new Date().toISOString(),
      isAiGenerated: true,
    };

    const validated = verifyYearAnalysisGrounding(assembled, chunks);
    return {
      analysis: validated.analysis,
      downgradedCount: validated.report.downgradedClaimCount,
      modelUsed,
      promptMeta,
    };
  }

  async generateNextYearPlan(request: GeneratePlanRequest): Promise<NextYearPlan> {
    return (await this.generateNextYearPlanWithMeta(request)).plan;
  }

  async generateNextYearPlanWithMeta(request: GeneratePlanRequest): Promise<GeneratePlanResult> {
    const {
      chunks,
      analysis,
      adjustments = [],
      capacityLevel = 65,
      reviewYear = 2026,
      datasetLabel = 'Annual Review',
    } = request;

    if (!Array.isArray(chunks) || chunks.length === 0) {
      throw new GeminiServiceError('No evidence artifacts available to build a plan.', {
        status: 400,
        code: 'EMPTY_CHUNKS',
        retryable: false,
      });
    }

    const nextYear = reviewYear + 1;
    const paceDescriptor =
      capacityLevel <= 35
        ? 'Conservative / Recovery-Focused (protect bandwidth, cut scope aggressively)'
        : capacityLevel <= 70
        ? 'Balanced / Sustainable Execution (realistic bets with hard guardrails)'
        : 'Ambitious / High-Velocity Push (stretch targets backed by explicit risk mitigations)';

    const systemInstruction = `You are a pragmatic strategic planner converting verified ${reviewYear} evidence and user overrides into a realistic ${nextYear} plan.
RULES:
1. Calibrate scope strictly to Capacity Level ${capacityLevel}/100 (${paceDescriptor}).
2. Every quarterly theme, concrete bet, stop-doing item, risk mitigation, and assumption MUST cite exact EvidenceChunk IDs from the provided artifacts.
3. Honor all User AnalystAdjustments; if an item reflects a user override, set status="adjusted".
4. Avoid generic advice—ground every commitment in specific events, costs, or bottlenecks observed in the evidence.`;

    const { formatted: evidenceText, meta: promptMeta } = compactEvidenceContext(
      chunks,
      adjustments
    );

    const prompt = `Build a ${nextYear} plan for "${datasetLabel}" at capacity ${capacityLevel}/100.

EVIDENCE CHUNKS (${promptMeta.includedChunks}/${promptMeta.totalChunks} included; format [id|date|type|file|P=private]):
${evidenceText}

CURRENT SYNTHESIS HEADLINE:
${normalizeWhitespace(analysis?.executiveSynthesis?.headline) || 'Not yet analyzed'}

USER ANALYST ADJUSTMENTS:
${formatAdjustmentsContext(adjustments)}

Return JSON with 4 quarterlyThemes (Q1-Q4), 3-4 concreteBets, 3 stopDoing items, 2-3 riskMitigations, and 2-3 assumptions.`;

    const { data, modelUsed } = await this.runStructuredJsonCall<RawNextYearPlanPayload>({
      label: 'Next-Year Plan',
      systemInstruction,
      prompt,
      schema: PLAN_JSON_SCHEMA,
      validateShape: isRawNextYearPlan,
      thinkingLevel: 'low',
    });

    const assembled: NextYearPlan = {
      ...data,
      capacityLevel,
      generatedAt: new Date().toISOString(),
      isAiGenerated: true,
    };

    return {
      plan: verifyNextYearPlanGrounding(assembled, chunks).plan,
      modelUsed,
      promptMeta,
    };
  }

  async generateShareableStory(request: GenerateStoryRequest): Promise<ShareableStory> {
    return (await this.generateShareableStoryWithMeta(request)).story;
  }

  async generateShareableStoryWithMeta(request: GenerateStoryRequest): Promise<GenerateStoryResult> {
    const {
      publicChunks,
      adjustments = [],
      reviewYear = 2026,
      datasetLabel = 'Annual Review',
      redactedCount = 0,
    } = request;

    // Defense-in-depth: strictly exclude any private chunk & private-referencing adjustments before prompt assembly
    const rawList = Array.isArray(publicChunks) ? publicChunks : [];
    const { publicChunks: strictlyPublic } = partitionPrivacyChunks(rawList);
    const safeAdjustments = filterPublicAdjustmentsForStory(adjustments, rawList);

    if (strictlyPublic.length === 0) {
      throw new GeminiServiceError(
        'All artifacts are currently marked Private. Unmark at least one public entry to generate a shareable story.',
        { status: 400, code: 'NO_PUBLIC_CHUNKS', retryable: false }
      );
    }

    const systemInstruction = `You are an editorial writer crafting a candid, evidence-grounded, privacy-safe shareable year-in-review story deck (4 to 6 slides).
STRICT PRIVACY RULES:
1. You have ONLY been given public, non-private EvidenceChunks. Never speculate about redacted/private matters.
2. Cite only exact public EvidenceChunk IDs from the provided list in each slide's evidence_ids array.
3. Keep tone authentic, grounded in real numbers and turning points—never generic hype or corporate clichés.`;

    const { formatted: evidenceText, meta: promptMeta } = compactEvidenceContext(
      strictlyPublic,
      safeAdjustments
    );

    const prompt = `Write a shareable ${reviewYear} Year-in-Review slide deck for "${datasetLabel}". (${redactedCount} private artifacts were excluded before this request.)

PUBLIC EVIDENCE CHUNKS ONLY (${promptMeta.includedChunks}/${promptMeta.totalChunks} included; format [id|date|type|file]):
${evidenceText}

USER ADJUSTMENTS TO HONOR:
${formatAdjustmentsContext(safeAdjustments)}

Return JSON with title, subtitle, audienceNote, and 4-5 slides (each with id, kicker, headline, body, keyStat, evidence_ids).`;

    const { data, modelUsed } = await this.runStructuredJsonCall<RawShareableStoryPayload>({
      label: 'Shareable Story',
      systemInstruction,
      prompt,
      schema: STORY_JSON_SCHEMA,
      validateShape: isRawShareableStory,
      thinkingLevel: 'low',
    });

    const assembled: ShareableStory = {
      ...data,
      generatedAt: new Date().toISOString(),
      isAiGenerated: true,
      includedChunkIds: strictlyPublic.map((c) => c.id),
      redactedChunkIds: [],
    };

    // Pass full rawList so any private chunks accidentally submitted by a caller are scrubbed too
    return {
      story: verifyShareableStoryGrounding(assembled, rawList).story,
      modelUsed,
      promptMeta,
    };
  }

  async *streamAnalystChat(request: StreamChatRequest): AsyncGenerator<ChatStreamEvent> {
    const { question, history = [], chunks, adjustments = [], reviewYear = 2026, signal } = request;

    if (!question?.trim()) {
      throw new GeminiServiceError('Question cannot be empty.', {
        status: 400,
        code: 'EMPTY_QUESTION',
        retryable: false,
      });
    }
    if (!Array.isArray(chunks) || chunks.length === 0) {
      throw new GeminiServiceError('Upload or load evidence artifacts before asking questions.', {
        status: 400,
        code: 'EMPTY_CHUNKS',
        retryable: false,
      });
    }

    const client = this.getClient();
    const { formatted: evidenceText, meta: promptMeta } = compactEvidenceContext(
      chunks,
      adjustments
    );
    const systemInstruction = `You are an evidence-grounded Year-in-Review Analyst answering questions about the user's ${reviewYear} records.
RULES:
1. Cite specific EvidenceChunk IDs inline in square brackets like [ev-03] or [ev-t12] for every factual claim.
2. If the uploaded evidence does NOT contain enough information to answer (e.g., an unlogged month or missing metric), explicitly say "Thin evidence:" and explain what is missing instead of guessing.
3. Honor every User AnalystAdjustment override listed below and mention when an answer reflects an override.
4. Be concise, honest, and structured with clear short paragraphs or bullet points.

UPLOADED EVIDENCE CHUNKS (${promptMeta.includedChunks}/${promptMeta.totalChunks} included; format [id|date|type|file|P=private]):
${evidenceText}

USER ANALYST ADJUSTMENTS:
${formatAdjustmentsContext(adjustments)}`;

    const recentHistory = history
      .slice(-6)
      .map((m) => `${m.role === 'user' ? 'User' : 'Analyst'}: ${m.content}`)
      .join('\n\n');

    const input = recentHistory
      ? `Prior conversation:\n${recentHistory}\n\nCurrent question: ${question}`
      : question;

    let lastError: GeminiServiceError | null = null;

    for (const model of this.models) {
      const transports: Array<'interactions' | 'models'> = client.interactions
        ? ['interactions', 'models']
        : ['models'];

      for (const transport of transports) {
        for (let attempt = 1; attempt <= this.maxRetriesPerModel; attempt++) {
          if (signal?.aborted) {
            throw new GeminiServiceError('Chat stream cancelled.', {
              status: 499,
              code: 'ABORTED',
              retryable: false,
            });
          }

          let emittedAnyToken = false;
          let fullText = '';

          try {
            if (transport === 'interactions' && client.interactions) {
              const stream = (await client.interactions.create({
                model,
                input,
                system_instruction: systemInstruction,
                generation_config: { thinking_level: 'minimal' },
                stream: true,
                store: false,
              })) as AsyncIterable<unknown>;

              for await (const event of stream) {
                if (signal?.aborted) return;
                if (!isInteractionsStreamEvent(event)) continue;

                if (event.event_type === 'error') {
                  throw new GeminiServiceError(
                    event.error?.message || 'Gemini stream terminated with an upstream error.',
                    {
                      status: 502,
                      code: event.error?.code || 'STREAM_ERROR',
                      retryable: !emittedAnyToken,
                    }
                  );
                }

                if (
                  event.event_type === 'step.delta' &&
                  event.delta?.type === 'text' &&
                  typeof event.delta.text === 'string' &&
                  event.delta.text.length > 0
                ) {
                  emittedAnyToken = true;
                  fullText += event.delta.text;
                  yield { type: 'delta', text: event.delta.text };
                }
              }
            } else {
              const stream = await client.models.generateContentStream({
                model,
                contents: input,
                config: {
                  systemInstruction,
                },
              });

              for await (const chunk of stream) {
                if (signal?.aborted) return;
                const delta = chunk?.text;
                if (typeof delta === 'string' && delta.length > 0) {
                  emittedAnyToken = true;
                  fullText += delta;
                  yield { type: 'delta', text: delta };
                }
              }
            }

            if (!fullText.trim()) {
              throw new GeminiServiceError('Gemini returned an empty chat stream.', {
                status: 502,
                code: 'EMPTY_STREAM',
                retryable: true,
              });
            }

            yield { type: 'done', modelUsed: model, fullText };
            return;
          } catch (err) {
            const normalized = normalizeGeminiError(err);
            lastError = normalized;

            // Never silently restart or duplicate output once tokens have streamed to the client
            if (emittedAnyToken || !normalized.retryable) {
              throw normalized;
            }

            if (normalized.code === 'MODEL_UNAVAILABLE') {
              break;
            }

            if (attempt < this.maxRetriesPerModel) {
              const delay = this.baseRetryDelayMs * Math.pow(2, attempt - 1);
              await this.sleepFn(delay);
            }
          }
        }
      }
    }

    throw (
      lastError ??
      new GeminiServiceError('Unable to stream a reply from Gemini.', {
        status: 502,
        code: 'EXHAUSTED_FALLBACKS',
        retryable: false,
      })
    );
  }
}

export function createGeminiService(options?: GeminiServiceOptions): GeminiAnalystService {
  return new GeminiAnalystService(options);
}

export const geminiService = createGeminiService();
