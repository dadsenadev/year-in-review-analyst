import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import {
  geminiService,
  normalizeGeminiError,
  type AnalyzeYearRequest,
  type GeneratePlanRequest,
  type GenerateStoryRequest,
  type StreamChatRequest,
} from './src/services/geminiService.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '4mb' }));

  // Return structured JSON instead of Express HTML on malformed request JSON
  app.use((err: unknown, _req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (
      err &&
      typeof err === 'object' &&
      'type' in err &&
      (err as { type?: string }).type === 'entity.parse.failed'
    ) {
      res.status(400).json({
        error: 'Request payload contained malformed JSON.',
        code: 'INVALID_REQUEST_JSON',
      });
      return;
    }
    next(err);
  });

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  app.post('/api/gemini/analyze', async (req, res) => {
    try {
      const payload = (req.body ?? {}) as AnalyzeYearRequest;
      const result = await geminiService.analyzeYear(payload);
      res.json(result.analysis);
    } catch (err) {
      const formatted = normalizeGeminiError(err);
      res.status(formatted.status).json({ error: formatted.message, code: formatted.code });
    }
  });

  app.post('/api/gemini/plan', async (req, res) => {
    try {
      const payload = (req.body ?? {}) as GeneratePlanRequest;
      const plan = await geminiService.generateNextYearPlan(payload);
      res.json(plan);
    } catch (err) {
      const formatted = normalizeGeminiError(err);
      res.status(formatted.status).json({ error: formatted.message, code: formatted.code });
    }
  });

  app.post('/api/gemini/story', async (req, res) => {
    try {
      const payload = (req.body ?? {}) as GenerateStoryRequest;
      const story = await geminiService.generateShareableStory(payload);
      res.json(story);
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
      const payload = (req.body ?? {}) as Omit<StreamChatRequest, 'signal'>;
      const stream = geminiService.streamAnalystChat({
        ...payload,
        signal: abortController.signal,
      });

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

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Year-in-Review Analyst server listening on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
