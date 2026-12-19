import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import type { AnalystAdjustment, EvidenceChunk } from './src/types/review.ts';
import {
  GeminiServiceError,
  geminiService,
  normalizeGeminiError,
  sanitizeSafeErrorMessage,
  type AnalyzeYearRequest,
  type ChatHistoryTurn,
  type GeneratePlanRequest,
  type GenerateStoryRequest,
  type StreamChatRequest,
} from './src/services/geminiService.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const MAX_CHUNKS_PER_REQUEST = 600;
const MAX_QUESTION_LENGTH = 4000;
const MAX_HISTORY_TURNS = 30;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function assertObjectBody(body: unknown): Record<string, unknown> {
  if (!isPlainObject(body)) {
    throw new GeminiServiceError('Request body must be a JSON object.', {
      status: 400,
      code: 'INVALID_REQUEST_BODY',
      retryable: false,
    });
  }
  return body;
}

function validateChunksInput(raw: unknown, fieldName: string): EvidenceChunk[] {
  if (!Array.isArray(raw) || raw.length === 0) {
    throw new GeminiServiceError(`"${fieldName}" must be a non-empty array of EvidenceChunk records.`, {
      status: 400,
      code: 'EMPTY_CHUNKS',
      retryable: false,
    });
  }
  if (raw.length > MAX_CHUNKS_PER_REQUEST) {
    throw new GeminiServiceError(
      `"${fieldName}" exceeds the maximum of ${MAX_CHUNKS_PER_REQUEST} records per request.`,
      { status: 400, code: 'TOO_MANY_CHUNKS', retryable: false }
    );
  }

  return raw.map((item, idx) => {
    if (!isPlainObject(item)) {
      throw new GeminiServiceError(`Invalid EvidenceChunk at index ${idx}.`, {
        status: 400,
        code: 'INVALID_CHUNK',
        retryable: false,
      });
    }
    const id = typeof item.id === 'string' ? item.id.trim().slice(0, 80) : '';
    const title = typeof item.title === 'string' ? item.title.trim().slice(0, 200) : '';
    const excerpt = typeof item.excerpt === 'string' ? item.excerpt.slice(0, 1200) : '';
    if (!id || !title) {
      throw new GeminiServiceError(
        `EvidenceChunk at index ${idx} is missing a required id or title.`,
        { status: 400, code: 'INVALID_CHUNK', retryable: false }
      );
    }
    return {
      ...(item as unknown as EvidenceChunk),
      id,
      title,
      excerpt,
      sourceFile:
        typeof item.sourceFile === 'string' ? item.sourceFile.slice(0, 160) : 'uploaded-source',
      timestamp: typeof item.timestamp === 'string' ? item.timestamp.slice(0, 40) : '2026-01-01',
      isPrivate: Boolean(item.isPrivate),
    };
  });
}

function validateAdjustmentsInput(raw: unknown): AnalystAdjustment[] {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) {
    throw new GeminiServiceError('"adjustments" must be an array.', {
      status: 400,
      code: 'INVALID_ADJUSTMENTS',
      retryable: false,
    });
  }
  return raw
    .filter(isPlainObject)
    .slice(0, 100)
    .map((a, idx) => ({
      ...(a as unknown as AnalystAdjustment),
      id: typeof a.id === 'string' ? a.id.slice(0, 80) : `adj-${idx}`,
      targetId: typeof a.targetId === 'string' ? a.targetId.slice(0, 80) : '',
      targetTitle: typeof a.targetTitle === 'string' ? a.targetTitle.slice(0, 200) : 'Finding',
      originalClaim: typeof a.originalClaim === 'string' ? a.originalClaim.slice(0, 800) : '',
      userOverride: typeof a.userOverride === 'string' ? a.userOverride.slice(0, 800) : '',
      rationale: typeof a.rationale === 'string' ? a.rationale.slice(0, 600) : '',
      createdAt:
        typeof a.createdAt === 'string' ? a.createdAt.slice(0, 40) : new Date().toISOString(),
    }));
}

function validateReviewYear(raw: unknown): number {
  if (raw === undefined || raw === null) return 2026;
  const num = Number(raw);
  if (!Number.isInteger(num) || num < 1970 || num > 2100) {
    throw new GeminiServiceError('"reviewYear" must be an integer between 1970 and 2100.', {
      status: 400,
      code: 'INVALID_YEAR',
      retryable: false,
    });
  }
  return num;
}

function validateDatasetLabel(raw: unknown): string {
  if (typeof raw !== 'string' || !raw.trim()) return 'Annual Review';
  return raw.trim().slice(0, 160);
}

async function startServer() {
  const app = express();
  app.disable('x-powered-by');

  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'same-origin');
    next();
  });

  app.use(express.json({ limit: '4mb' }));

  // Return structured JSON instead of Express HTML on malformed or oversized request JSON
  app.use((err: unknown, _req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (err && typeof err === 'object' && 'type' in err) {
      const errType = (err as { type?: string }).type;
      if (errType === 'entity.parse.failed') {
        res.status(400).json({
          error: 'Request payload contained malformed JSON.',
          code: 'INVALID_REQUEST_JSON',
        });
        return;
      }
      if (errType === 'entity.too.large') {
        res.status(413).json({
          error: 'Request payload exceeds the 4 MB limit.',
          code: 'PAYLOAD_TOO_LARGE',
        });
        return;
      }
    }
    next(err);
  });

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  app.post('/api/gemini/analyze', async (req, res) => {
    try {
      const body = assertObjectBody(req.body);
      const payload: AnalyzeYearRequest = {
        chunks: validateChunksInput(body.chunks, 'chunks'),
        adjustments: validateAdjustmentsInput(body.adjustments),
        reviewYear: validateReviewYear(body.reviewYear),
        datasetLabel: validateDatasetLabel(body.datasetLabel),
      };
      const result = await geminiService.analyzeYear(payload);
      if (result.promptMeta) {
        res.setHeader('X-Prompt-Meta', JSON.stringify(result.promptMeta));
      }
      res.json(result.analysis);
    } catch (err) {
      const formatted = normalizeGeminiError(err);
      res.status(formatted.status).json({ error: formatted.message, code: formatted.code });
    }
  });

  app.post('/api/gemini/plan', async (req, res) => {
    try {
      const body = assertObjectBody(req.body);
      const rawCap = body.capacityLevel === undefined ? 65 : Number(body.capacityLevel);
      if (!Number.isFinite(rawCap) || rawCap < 1 || rawCap > 100) {
        throw new GeminiServiceError('"capacityLevel" must be a number between 1 and 100.', {
          status: 400,
          code: 'INVALID_CAPACITY',
          retryable: false,
        });
      }
      const payload: GeneratePlanRequest = {
        chunks: validateChunksInput(body.chunks, 'chunks'),
        analysis: isPlainObject(body.analysis)
          ? (body.analysis as unknown as GeneratePlanRequest['analysis'])
          : null,
        adjustments: validateAdjustmentsInput(body.adjustments),
        capacityLevel: Math.round(rawCap),
        reviewYear: validateReviewYear(body.reviewYear),
        datasetLabel: validateDatasetLabel(body.datasetLabel),
      };
      const result = await geminiService.generateNextYearPlanWithMeta(payload);
      if (result.promptMeta) {
        res.setHeader('X-Prompt-Meta', JSON.stringify(result.promptMeta));
      }
      res.json(result.plan);
    } catch (err) {
      const formatted = normalizeGeminiError(err);
      res.status(formatted.status).json({ error: formatted.message, code: formatted.code });
    }
  });

  app.post('/api/gemini/story', async (req, res) => {
    try {
      const body = assertObjectBody(req.body);
      const incomingChunks = validateChunksInput(body.publicChunks, 'publicChunks');
      // Hard privacy gate at HTTP ingress: strip any isPrivate === true record immediately
      const strictlyPublic = incomingChunks.filter((c) => !c.isPrivate);
      if (strictlyPublic.length === 0) {
        throw new GeminiServiceError(
          'All artifacts are currently marked Private. Unmark at least one public entry to generate a shareable story.',
          { status: 400, code: 'NO_PUBLIC_CHUNKS', retryable: false }
        );
      }
      const redactedCount =
        typeof body.redactedCount === 'number' && Number.isFinite(body.redactedCount) && body.redactedCount >= 0
          ? Math.round(body.redactedCount)
          : incomingChunks.length - strictlyPublic.length;

      const payload: GenerateStoryRequest = {
        publicChunks: strictlyPublic,
        adjustments: validateAdjustmentsInput(body.adjustments),
        reviewYear: validateReviewYear(body.reviewYear),
        datasetLabel: validateDatasetLabel(body.datasetLabel),
        redactedCount,
      };
      const result = await geminiService.generateShareableStoryWithMeta(payload);
      if (result.promptMeta) {
        res.setHeader('X-Prompt-Meta', JSON.stringify(result.promptMeta));
      }
      res.json(result.story);
    } catch (err) {
      const formatted = normalizeGeminiError(err);
      res.status(formatted.status).json({ error: formatted.message, code: formatted.code });
    }
  });

  app.post('/api/gemini/chat', async (req, res) => {
    const abortController = new AbortController();
    res.on('close', () => {
      if (!res.writableEnded) {
        abortController.abort();
      }
    });

    try {
      const body = assertObjectBody(req.body);
      const question = typeof body.question === 'string' ? body.question.trim() : '';
      if (!question) {
        throw new GeminiServiceError('Question cannot be empty.', {
          status: 400,
          code: 'EMPTY_QUESTION',
          retryable: false,
        });
      }
      if (question.length > MAX_QUESTION_LENGTH) {
        throw new GeminiServiceError(
          `Question exceeds the ${MAX_QUESTION_LENGTH}-character maximum.`,
          { status: 400, code: 'QUESTION_TOO_LONG', retryable: false }
        );
      }

      const rawHistory = Array.isArray(body.history) ? body.history : [];
      const history: ChatHistoryTurn[] = rawHistory
        .filter(isPlainObject)
        .slice(-MAX_HISTORY_TURNS)
        .filter((m) => m.role === 'user' || m.role === 'assistant')
        .map((m) => ({
          role: m.role as 'user' | 'assistant',
          content: typeof m.content === 'string' ? m.content.slice(0, 4000) : '',
        }));

      const payload: StreamChatRequest = {
        question,
        history,
        chunks: validateChunksInput(body.chunks, 'chunks'),
        adjustments: validateAdjustmentsInput(body.adjustments),
        reviewYear: validateReviewYear(body.reviewYear),
        signal: abortController.signal,
      };

      const stream = geminiService.streamAnalystChat(payload);

      let headersFlushed = false;
      const ensureSseHeaders = () => {
        if (headersFlushed) return;
        headersFlushed = true;
        res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
        res.setHeader('Cache-Control', 'no-cache, no-transform');
        res.setHeader('Connection', 'keep-alive');
        res.flushHeaders?.();
      };

      for await (const event of stream) {
        if (abortController.signal.aborted) break;
        ensureSseHeaders();
        if (event.type === 'delta') {
          res.write(`data: ${JSON.stringify({ text: event.text })}\n\n`);
        } else if (event.type === 'done') {
          res.write(`data: ${JSON.stringify({ done: true, modelUsed: event.modelUsed })}\n\n`);
        }
      }

      if (!res.writableEnded) {
        res.end();
      }
    } catch (err) {
      const formatted = normalizeGeminiError(err);
      if (abortController.signal.aborted) {
        if (!res.writableEnded) res.end();
        return;
      }
      if (res.headersSent) {
        res.write(`data: ${JSON.stringify({ error: formatted.message, code: formatted.code })}\n\n`);
        res.end();
      } else {
        res.status(formatted.status).json({ error: formatted.message, code: formatted.code });
      }
    }
  });

  // Never fall through to SPA HTML on unknown /api/* routes
  app.all('/api/*', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found.', code: 'NOT_FOUND' });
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

  // Final catch-all error handler — prevents Express from ever emitting raw stack traces
  app.use((err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    const formatted = normalizeGeminiError(err);
    if (!res.headersSent) {
      res.status(formatted.status >= 400 ? formatted.status : 500).json({
        error: formatted.message,
        code: formatted.code,
      });
    }
  });

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Year-in-Review Analyst server listening on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  const safeMsg = sanitizeSafeErrorMessage(err instanceof Error ? err.message : String(err));
  console.error('Failed to start server:', safeMsg);
  process.exit(1);
});
