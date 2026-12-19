import type {
  AnalystAdjustment,
  ChatMessage,
  EvidenceChunk,
  NextYearPlan,
  ShareableStory,
  YearAnalysis,
} from '../types/review';
import {
  partitionPrivacyChunks,
  sanitizeShareableStory,
  validateNextYearPlan,
  validateYearAnalysis,
} from './evidenceValidation';

async function parseErrorResponse(res: Response): Promise<string> {
  try {
    const data = (await res.json()) as { error?: string };
    if (data?.error) return data.error;
  } catch {
    // fallback below
  }
  return `Request failed with status ${res.status}.`;
}

export async function runYearAnalysisApi(params: {
  chunks: EvidenceChunk[];
  adjustments: AnalystAdjustment[];
  reviewYear: number;
  datasetLabel: string;
}): Promise<{ analysis: YearAnalysis; downgradedCount: number }> {
  const res = await fetch('/api/gemini/analyze', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  if (!res.ok) {
    throw new Error(await parseErrorResponse(res));
  }
  const raw = (await res.json()) as YearAnalysis;
  return validateYearAnalysis(raw, params.chunks);
}

export async function runNextYearPlanApi(params: {
  chunks: EvidenceChunk[];
  analysis: YearAnalysis | null;
  adjustments: AnalystAdjustment[];
  capacityLevel: number;
  reviewYear: number;
  datasetLabel: string;
}): Promise<NextYearPlan> {
  const res = await fetch('/api/gemini/plan', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  if (!res.ok) {
    throw new Error(await parseErrorResponse(res));
  }
  const raw = (await res.json()) as NextYearPlan;
  return validateNextYearPlan(raw, params.chunks);
}

export async function runShareableStoryApi(params: {
  chunks: EvidenceChunk[];
  adjustments: AnalystAdjustment[];
  reviewYear: number;
  datasetLabel: string;
}): Promise<ShareableStory> {
  // Strictly exclude private chunks BEFORE sending anything over the wire
  const { publicChunks, privateChunks } = partitionPrivacyChunks(params.chunks);
  if (publicChunks.length === 0) {
    throw new Error(
      'Every artifact is marked Private. Unmark at least one entry in Sources & Privacy to generate a shareable story.'
    );
  }

  const res = await fetch('/api/gemini/story', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      publicChunks,
      adjustments: params.adjustments,
      reviewYear: params.reviewYear,
      datasetLabel: params.datasetLabel,
      redactedCount: privateChunks.length,
    }),
  });
  if (!res.ok) {
    throw new Error(await parseErrorResponse(res));
  }
  const raw = (await res.json()) as ShareableStory;
  return sanitizeShareableStory(raw, params.chunks);
}

export async function streamAnalystChatApi(params: {
  question: string;
  history: ChatMessage[];
  chunks: EvidenceChunk[];
  adjustments: AnalystAdjustment[];
  reviewYear: number;
  onToken: (delta: string) => void;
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
  });

  if (!res.ok) {
    throw new Error(await parseErrorResponse(res));
  }

  const reader = res.body?.getReader();
  if (!reader) {
    throw new Error('Browser streaming reader unavailable.');
  }

  const decoder = new TextDecoder();
  let buffer = '';
  let fullText = '';

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    const events = buffer.split('\n\n');
    buffer = events.pop() ?? '';

    for (const chunk of events) {
      const line = chunk
        .split('\n')
        .find((l) => l.startsWith('data: '));
      if (!line) continue;
      const jsonStr = line.slice(6).trim();
      if (!jsonStr) continue;
      const payload = JSON.parse(jsonStr) as { text?: string; error?: string; done?: boolean };
      if (payload.error) {
        throw new Error(payload.error);
      }
      if (payload.text) {
        fullText += payload.text;
        params.onToken(payload.text);
      }
    }
  }

  return fullText;
}
