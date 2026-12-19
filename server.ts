import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI } from '@google/genai';
import type { AnalystAdjustment, EvidenceChunk, YearAnalysis } from './src/types/review.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const MODEL = 'gemini-3.5-flash-lite';

function getAiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw Object.assign(
      new Error('GEMINI_API_KEY is not configured. Add it in Settings > Secrets to run live Gemini analysis.'),
      { status: 500, code: 'MISSING_API_KEY' }
    );
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

function formatEvidenceContext(chunks: EvidenceChunk[]): string {
  return chunks
    .map(
      (c) =>
        `[${c.id}] (${c.timestamp} | ${c.sourceType} | ${c.sourceFile}${c.isPrivate ? ' | PRIVATE' : ''}) ${c.title}: ${c.excerpt}`
    )
    .join('\n');
}

function formatAdjustmentsContext(adjustments: AnalystAdjustment[]): string {
  if (!adjustments || adjustments.length === 0) return 'None.';
  return adjustments
    .map(
      (a, idx) =>
        `${idx + 1}. Target "${a.targetTitle}" (${a.targetSection}): Original claim was "${a.originalClaim}". User override: "${a.userOverride}". User rationale: "${a.rationale}".`
    )
    .join('\n');
}

function parseJsonResponse<T>(rawText: string | undefined, label: string): T {
  const trimmed = (rawText ?? '').trim();
  if (!trimmed) {
    throw new Error(`Gemini returned an empty response for ${label}.`);
  }
  // Strip optional markdown fences if present
  const cleaned = trimmed.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
  try {
    return JSON.parse(cleaned) as T;
  } catch (err) {
    throw new Error(
      `Gemini returned invalid JSON for ${label}: ${err instanceof Error ? err.message : 'Parse error'}`
    );
  }
}

function formatApiError(err: unknown): { status: number; message: string; code?: string } {
  const e = err as { status?: number; statusCode?: number; message?: string; code?: string };
  const status = typeof e?.status === 'number' ? e.status : typeof e?.statusCode === 'number' ? e.statusCode : 500;
  const rawMessage = e?.message || 'Unexpected error calling Gemini API.';
  if (rawMessage.includes('API_KEY_INVALID') || status === 403) {
    return {
      status: status === 403 ? 403 : 400,
      code: 'API_KEY_ERROR',
      message: 'Gemini API key was rejected. Please verify GEMINI_API_KEY in Settings > Secrets.',
    };
  }
  if (rawMessage.includes('RESOURCE_EXHAUSTED') || status === 429) {
    return {
      status: 429,
      code: 'RATE_LIMIT',
      message: 'Gemini API quota or rate limit exceeded. Wait a moment and retry, or check your billing tier in Settings > Secrets.',
    };
  }
  return { status, message: rawMessage, code: e?.code };
}

const ANALYSIS_SCHEMA = {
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

const PLAN_SCHEMA = {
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

const STORY_SCHEMA = {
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

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '4mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  app.post('/api/gemini/analyze', async (req, res) => {
    try {
      const { chunks, adjustments = [], reviewYear = 2026, datasetLabel = 'Annual Review' } = req.body as {
        chunks: EvidenceChunk[];
        adjustments?: AnalystAdjustment[];
        reviewYear?: number;
        datasetLabel?: string;
      };

      if (!Array.isArray(chunks) || chunks.length === 0) {
        res.status(400).json({ error: 'Upload at least one evidence artifact before running analysis.' });
        return;
      }

      const ai = getAiClient();
      const systemInstruction = `You are a rigorous, honest Year-in-Review Analyst. Your job is NOT generic flattery; you synthesize real patterns, turning points, contradictions (blind spots), and missing-data disclosures strictly grounded in the provided EvidenceChunks.
CRITICAL CITATION RULES:
1. Every claim in executiveSynthesis, turningPoints, patterns, and blindSpots MUST cite exact EvidenceChunk IDs (e.g. "ev-01") from the provided list in its evidence_ids array. Never invent IDs.
2. If evidence is sparse or missing for any month (0 or 1 artifact), set energyScore=0 and frictionScore=0 for 0-artifact months, set isSparse=true, and explicitly disclose those months in thinEvidenceDisclosures.
3. Respect every User AnalystAdjustment override: re-weight or reframe affected insights accordingly, set status="adjusted", and explain what changed in adjustmentNote.
4. Keep prose crisp, analytical, and concrete with real numbers from the logs.`;

      const prompt = `Analyze the ${reviewYear} review dataset "${datasetLabel}".

UPLOADED EVIDENCE CHUNKS (${chunks.length} total):
${formatEvidenceContext(chunks)}

USER ANALYST ADJUSTMENTS / OVERRIDES:
${formatAdjustmentsContext(adjustments)}

Return structured JSON matching the exact schema with 12 monthlyTimeline entries (monthIndex 1..12, month "Jan".."Dec"), 3-5 turningPoints, 3-5 patterns, 2-3 blindSpots, and honest thinEvidenceDisclosures.`;

      const interaction = await ai.interactions.create({
        model: MODEL,
        input: prompt,
        system_instruction: systemInstruction,
        generation_config: { thinking_level: 'low' },
        store: false,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: ANALYSIS_SCHEMA,
        },
      });

      const parsed = parseJsonResponse<Omit<YearAnalysis, 'generatedAt' | 'isAiGenerated'>>(
        interaction.output_text,
        'Year Overview Analysis'
      );

      res.json({
        ...parsed,
        generatedAt: new Date().toISOString(),
        isAiGenerated: true,
      });
    } catch (err) {
      const formatted = formatApiError(err);
      res.status(formatted.status).json({ error: formatted.message, code: formatted.code });
    }
  });

  app.post('/api/gemini/plan', async (req, res) => {
    try {
      const {
        chunks,
        analysis,
        adjustments = [],
        capacityLevel = 65,
        reviewYear = 2026,
        datasetLabel = 'Annual Review',
      } = req.body as {
        chunks: EvidenceChunk[];
        analysis: YearAnalysis | null;
        adjustments?: AnalystAdjustment[];
        capacityLevel?: number;
        reviewYear?: number;
        datasetLabel?: string;
      };

      if (!Array.isArray(chunks) || chunks.length === 0) {
        res.status(400).json({ error: 'No evidence artifacts available to build a plan.' });
        return;
      }

      const ai = getAiClient();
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

      const prompt = `Build a ${nextYear} plan for "${datasetLabel}" at capacity ${capacityLevel}/100.

EVIDENCE CHUNKS:
${formatEvidenceContext(chunks)}

CURRENT SYNTHESIS HEADLINE:
${analysis?.executiveSynthesis?.headline ?? 'Not yet analyzed'}

USER ANALYST ADJUSTMENTS:
${formatAdjustmentsContext(adjustments)}

Return JSON with 4 quarterlyThemes (Q1-Q4), 3-4 concreteBets, 3 stopDoing items, 2-3 riskMitigations, and 2-3 assumptions.`;

      const interaction = await ai.interactions.create({
        model: MODEL,
        input: prompt,
        system_instruction: systemInstruction,
        generation_config: { thinking_level: 'low' },
        store: false,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: PLAN_SCHEMA,
        },
      });

      const parsed = parseJsonResponse<Record<string, unknown>>(interaction.output_text, 'Next-Year Plan');
      res.json({
        ...parsed,
        capacityLevel,
        generatedAt: new Date().toISOString(),
        isAiGenerated: true,
      });
    } catch (err) {
      const formatted = formatApiError(err);
      res.status(formatted.status).json({ error: formatted.message, code: formatted.code });
    }
  });

  app.post('/api/gemini/story', async (req, res) => {
    try {
      const {
        publicChunks,
        adjustments = [],
        reviewYear = 2026,
        datasetLabel = 'Annual Review',
        redactedCount = 0,
      } = req.body as {
        publicChunks: EvidenceChunk[];
        adjustments?: AnalystAdjustment[];
        reviewYear?: number;
        datasetLabel?: string;
        redactedCount?: number;
      };

      // Defense-in-depth: strictly strip any chunk marked isPrivate server-side too
      const strictlyPublic = (Array.isArray(publicChunks) ? publicChunks : []).filter((c) => !c.isPrivate);
      if (strictlyPublic.length === 0) {
        res.status(400).json({ error: 'All artifacts are currently marked Private. Unmark at least one public entry to generate a shareable story.' });
        return;
      }

      const ai = getAiClient();
      const systemInstruction = `You are an editorial writer crafting a candid, evidence-grounded, privacy-safe shareable year-in-review story deck (4 to 6 slides).
STRICT PRIVACY RULES:
1. You have ONLY been given public, non-private EvidenceChunks. Never speculate about redacted/private matters.
2. Cite only exact public EvidenceChunk IDs from the provided list in each slide's evidence_ids array.
3. Keep tone authentic, grounded in real numbers and turning points—never generic hype or corporate clichés.`;

      const prompt = `Write a shareable ${reviewYear} Year-in-Review slide deck for "${datasetLabel}". (${redactedCount} private artifacts were excluded before this request.)

PUBLIC EVIDENCE CHUNKS ONLY (${strictlyPublic.length} items):
${formatEvidenceContext(strictlyPublic)}

USER ADJUSTMENTS TO HONOR:
${formatAdjustmentsContext(adjustments)}

Return JSON with title, subtitle, audienceNote, and 4-5 slides (each with id, kicker, headline, body, keyStat, evidence_ids).`;

      const interaction = await ai.interactions.create({
        model: MODEL,
        input: prompt,
        system_instruction: systemInstruction,
        generation_config: { thinking_level: 'low' },
        store: false,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: STORY_SCHEMA,
        },
      });

      const parsed = parseJsonResponse<Record<string, unknown>>(interaction.output_text, 'Shareable Story');
      res.json({
        ...parsed,
        generatedAt: new Date().toISOString(),
        isAiGenerated: true,
      });
    } catch (err) {
      const formatted = formatApiError(err);
      res.status(formatted.status).json({ error: formatted.message, code: formatted.code });
    }
  });

  app.post('/api/gemini/chat', async (req, res) => {
    try {
      const {
        question,
        history = [],
        chunks,
        adjustments = [],
        reviewYear = 2026,
      } = req.body as {
        question: string;
        history?: Array<{ role: 'user' | 'assistant'; content: string }>;
        chunks: EvidenceChunk[];
        adjustments?: AnalystAdjustment[];
        reviewYear?: number;
      };

      if (!question?.trim()) {
        res.status(400).json({ error: 'Question cannot be empty.' });
        return;
      }
      if (!Array.isArray(chunks) || chunks.length === 0) {
        res.status(400).json({ error: 'Upload or load evidence artifacts before asking questions.' });
        return;
      }

      const ai = getAiClient();
      const systemInstruction = `You are an evidence-grounded Year-in-Review Analyst answering questions about the user's ${reviewYear} records.
RULES:
1. Cite specific EvidenceChunk IDs inline in square brackets like [ev-03] or [ev-t12] for every factual claim.
2. If the uploaded evidence does NOT contain enough information to answer (e.g., an unlogged month or missing metric), explicitly say "Thin evidence:" and explain what is missing instead of guessing.
3. Honor every User AnalystAdjustment override listed below and mention when an answer reflects an override.
4. Be concise, honest, and structured with clear short paragraphs or bullet points.

UPLOADED EVIDENCE CHUNKS:
${formatEvidenceContext(chunks)}

USER ANALYST ADJUSTMENTS:
${formatAdjustmentsContext(adjustments)}`;

      const recentHistory = history
        .slice(-6)
        .map((m) => `${m.role === 'user' ? 'User' : 'Analyst'}: ${m.content}`)
        .join('\n\n');

      const input = recentHistory
        ? `Prior conversation:\n${recentHistory}\n\nCurrent question: ${question}`
        : question;

      res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache, no-transform');
      res.setHeader('Connection', 'keep-alive');
      res.flushHeaders?.();

      const stream = await ai.interactions.create({
        model: MODEL,
        input,
        system_instruction: systemInstruction,
        generation_config: { thinking_level: 'minimal' },
        stream: true,
        store: false,
      });

      for await (const event of stream) {
        if (event.event_type === 'step.delta' && event.delta.type === 'text' && event.delta.text) {
          res.write(`data: ${JSON.stringify({ text: event.delta.text })}\n\n`);
        }
      }

      res.write(`data: ${JSON.stringify({ done: true })}\n\n`);
      res.end();
    } catch (err) {
      const formatted = formatApiError(err);
      if (res.headersSent) {
        res.write(`data: ${JSON.stringify({ error: formatted.message })}\n\n`);
        res.end();
      } else {
        res.status(formatted.status).json({ error: formatted.message, code: formatted.code });
      }
    }
  });

  const distDir = path.resolve(__dirname, 'dist');
  const isProduction =
    process.env.NODE_ENV === 'production' ||
    process.env.npm_lifecycle_event === 'start' ||
    Boolean(process.env.K_SERVICE);

  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else if (fs.existsSync(path.join(distDir, 'index.html'))) {
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Year-in-Review Analyst server listening on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
