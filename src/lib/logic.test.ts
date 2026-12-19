import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseArtifactFile,
  parseCsvRows,
  normalizeTimestamp,
} from './parsers';
import {
  applyDateRangePrivacy,
  computeMonthlyCoverage,
  extractCitedIdsFromText,
  partitionPrivacyChunks,
  sanitizeShareableStory,
  validateYearAnalysis,
} from './evidenceValidation';
import { exportPlanAsMarkdown, exportStoryAsHtml, exportStoryAsMarkdown } from './exporters';
import { parseSseEventBlock } from './geminiClient';
import {
  createGeminiService,
  parseStructuredJsonResponse,
  type GeminiClientLike,
} from '../services/geminiService';
import { SAMPLE_DATASETS } from '../data/sampleDatasets';
import type { ShareableStory, YearAnalysis } from '../types/review';

test('CSV parser handles quoted commas, headers, and private flags', () => {
  const csv = [
    'Date,Title,Notes,Private',
    '2026-03-14,"Cloud Spend, Q1","Token retry loop, cost $900",false',
    '2026-06-01,"Personal Tax","Paid $4,500 quarterly tax",true',
  ].join('\n');

  const rows = parseCsvRows(csv);
  assert.equal(rows.length, 3);
  assert.equal(rows[1][1], 'Cloud Spend, Q1');

  const result = parseArtifactFile('expenses-2026.csv', csv);
  assert.equal(result.chunks.length, 2);
  assert.equal(result.chunks[0].sourceType, 'expense');
  assert.equal(result.chunks[0].timestamp, '2026-03-14');
  assert.equal(result.chunks[0].isPrivate, false);
  assert.equal(result.chunks[1].isPrivate, true);
});

test('ICS parser extracts VEVENT dates, summaries, and private classifications', () => {
  const ics = [
    'BEGIN:VCALENDAR',
    'BEGIN:VEVENT',
    'DTSTART:20260512T090000Z',
    'SUMMARY:Morning Advisory Calls',
    'DESCRIPTION:3 consecutive unpaid intro chats',
    'END:VEVENT',
    'BEGIN:VEVENT',
    'DTSTART:20260703T140000Z',
    'SUMMARY:Doctor Visit',
    'CLASS:PRIVATE',
    'END:VEVENT',
    'END:VCALENDAR',
  ].join('\r\n');

  const result = parseArtifactFile('calendar.ics', ics);
  assert.equal(result.chunks.length, 2);
  assert.equal(result.chunks[0].timestamp, '2026-05-12');
  assert.equal(result.chunks[0].sourceType, 'calendar');
  assert.equal(result.chunks[1].isPrivate, true);
});

test('JSON, Markdown, and TXT parsers normalize timestamps and reject malformed inputs', () => {
  const json = JSON.stringify([
    { date: '2026-08-19', message: 'Shipped V2 diff engine', details: '42 commits merged' },
  ]);
  const jsonRes = parseArtifactFile('commits.json', json);
  assert.equal(jsonRes.chunks.length, 1);
  assert.equal(jsonRes.chunks[0].sourceType, 'commit');
  assert.equal(jsonRes.chunks[0].timestamp, '2026-08-19');

  const md = '## 2026-04-02 Deep Work Log\nShipped validator in 4 hours.\n\n## [Private] 2026-04-10 Personal Note\nFeeling burnt out.';
  const mdRes = parseArtifactFile('journal.md', md);
  assert.equal(mdRes.chunks.length, 2);
  assert.equal(mdRes.chunks[1].isPrivate, true);

  assert.throws(() => parseArtifactFile('broken.json', '{not valid json'));
  assert.throws(() => parseArtifactFile('photo.png', 'binary'));
  assert.equal(normalizeTimestamp('Nov 6, 2026'), '2026-11-06');
});

test('Citation validator downgrades claims with missing or hallucinated evidence_ids to Thin Evidence', () => {
  const chunks = SAMPLE_DATASETS['solo-builder'].chunks;
  const tampered: YearAnalysis = {
    ...SAMPLE_DATASETS['solo-builder'].initialAnalysis,
    turningPoints: [
      {
        id: 'tp-fake',
        month: 'April',
        title: 'Hallucinated April Windfall',
        summary: 'Claimed massive growth in April without real logs.',
        impact: 'win',
        evidence_ids: ['ev-999-nonexistent'],
        status: 'evidence_backed',
      },
      ...SAMPLE_DATASETS['solo-builder'].initialAnalysis.turningPoints,
    ],
  };

  const { analysis, downgradedCount } = validateYearAnalysis(tampered, chunks);
  assert.equal(downgradedCount, 1);
  assert.equal(analysis.turningPoints[0].status, 'thin_evidence');
  assert.deepEqual(analysis.turningPoints[0].evidence_ids, []);

  // Verify April & October missing-month coverage detection
  const coverage = computeMonthlyCoverage(chunks);
  assert.ok(coverage.missingMonths.includes('Apr'));
  assert.ok(coverage.missingMonths.includes('Oct'));
});

test('Privacy partitioning, date-range toggle, and Shareable Story leak audit exclude all private items', () => {
  const chunks = SAMPLE_DATASETS['solo-builder'].chunks;
  const { publicChunks, privateChunks } = partitionPrivacyChunks(chunks);
  assert.equal(privateChunks.length, 4);
  assert.equal(publicChunks.length, chunks.length - 4);

  const leakyStory: ShareableStory = {
    generatedAt: '2026-12-18T00:00:00Z',
    isAiGenerated: true,
    title: 'My 2026 Story',
    subtitle: 'Public edition',
    audienceNote: 'Public',
    includedChunkIds: [],
    redactedChunkIds: [],
    slides: [
      {
        id: 's1',
        kicker: 'Overview',
        headline: 'Strong Year',
        body: 'Great momentum from [ev-15] and accidental leak [ev-05].',
        evidence_ids: ['ev-15', 'ev-05'],
      },
    ],
  };

  const sanitized = sanitizeShareableStory(leakyStory, chunks);
  assert.deepEqual(sanitized.slides[0].evidence_ids, ['ev-15']);
  assert.ok(!sanitized.slides[0].body.includes('ev-05'));
  assert.equal(sanitized.redactedChunkIds.length, 4);

  const rangeResult = applyDateRangePrivacy(chunks, '2026-01-01', '2026-02-28', true);
  assert.equal(rangeResult.affectedCount, 4);
  assert.ok(rangeResult.updated.filter((c) => c.timestamp <= '2026-02-28').every((c) => c.isPrivate));
});

test('Citation extraction and exporters produce valid Markdown and HTML', () => {
  const bundle = SAMPLE_DATASETS['solo-builder'];
  const cited = extractCitedIdsFromText('February was hardest due to [ev-03] and ev-04, not ev-999.', bundle.chunks);
  assert.deepEqual(cited, ['ev-03', 'ev-04']);

  const planMd = exportPlanAsMarkdown(bundle.initialPlan, bundle.label, 2027);
  assert.ok(planMd.includes('# 2027 Execution Plan'));
  assert.ok(planMd.includes('## Stop-Doing Commitments'));

  const storyMd = exportStoryAsMarkdown(bundle.initialStory, bundle.chunks);
  assert.ok(storyMd.includes('4 private artifact(s) were excluded'));

  const storyHtml = exportStoryAsHtml(bundle.initialStory, bundle.chunks);
  assert.ok(storyHtml.includes('<!doctype html>'));
  assert.ok(storyHtml.includes('Privacy-Audited Export'));
});

test('JSON artifact parser handles UTF-8 BOM, NDJSON logs, and numeric timestamps', () => {
  const bomJson = '\uFEFF' + JSON.stringify([{ timestamp: 1773446400000, title: 'BOM Entry', body: 'Works cleanly' }]);
  const bomRes = parseArtifactFile('bom-notes.json', bomJson);
  assert.equal(bomRes.chunks.length, 1);
  assert.equal(bomRes.chunks[0].title, 'BOM Entry');
  assert.equal(bomRes.chunks[0].timestamp, '2026-03-14');

  const ndjson = [
    JSON.stringify({ date: '2026-04-01', message: 'First event' }),
    JSON.stringify({ date: '2026-04-02', message: 'Second event' }),
  ].join('\n');
  const ndRes = parseArtifactFile('commits.json', ndjson);
  assert.equal(ndRes.chunks.length, 2);
  assert.equal(ndRes.chunks[1].timestamp, '2026-04-02');
});

test('SSE event parser handles CRLF, compact data prefix, and rejects malformed JSON safely', () => {
  assert.deepEqual(parseSseEventBlock('data: {"text":"Hello"}'), { text: 'Hello' });
  assert.deepEqual(parseSseEventBlock('data:{"done":true}\r\n'), { done: true });
  assert.deepEqual(parseSseEventBlock('data: [DONE]'), { done: true });
  assert.equal(parseSseEventBlock(': keep-alive comment'), null);
  assert.throws(() => parseSseEventBlock('data: {broken'), /malformed streaming payload/i);
});

test('Structured JSON parser recovers fenced or prose-wrapped JSON payloads', () => {
  const wrapped = 'Here is the JSON:\n```json\n{"ok":true,"count":3}\n```\nDone.';
  const parsed = parseStructuredJsonResponse<{ ok: boolean; count: number }>(wrapped, 'Test');
  assert.deepEqual(parsed, { ok: true, count: 3 });

  assert.throws(() => parseStructuredJsonResponse('', 'EmptyTest'), /empty response/i);
});

test('GeminiAnalystService retries transient errors and falls back across transports and models', async () => {
  const bundle = SAMPLE_DATASETS['solo-builder'];
  const calls: string[] = [];

  const mockClient: GeminiClientLike = {
    interactions: {
      async create(params) {
        calls.push(`interactions:${String(params.model)}`);
        throw Object.assign(new Error('Model not supported on interactions'), { status: 404 });
      },
    },
    models: {
      async generateContent(params) {
        calls.push(`models:${params.model}`);
        if (calls.filter((c) => c === `models:${params.model}`).length === 1 && params.model === 'primary-model') {
          throw Object.assign(new Error('RESOURCE_EXHAUSTED'), { status: 429 });
        }
        return {
          text: JSON.stringify({
            executiveSynthesis: bundle.initialAnalysis.executiveSynthesis,
            monthlyTimeline: bundle.initialAnalysis.monthlyTimeline,
            turningPoints: bundle.initialAnalysis.turningPoints,
            patterns: bundle.initialAnalysis.patterns,
            blindSpots: bundle.initialAnalysis.blindSpots,
            thinEvidenceDisclosures: bundle.initialAnalysis.thinEvidenceDisclosures,
          }),
        };
      },
      async generateContentStream() {
        throw new Error('Not used in this test');
      },
    },
  };

  const service = createGeminiService({
    client: mockClient,
    primaryModel: 'primary-model',
    fallbackModels: ['fallback-model'],
    maxRetriesPerModel: 2,
    baseRetryDelayMs: 1,
    sleep: async () => {},
  });

  const result = await service.analyzeYear({
    chunks: bundle.chunks,
    adjustments: [],
    reviewYear: 2026,
    datasetLabel: bundle.label,
  });

  assert.equal(result.analysis.isAiGenerated, true);
  assert.equal(result.modelUsed, 'primary-model');
  assert.deepEqual(calls, ['interactions:primary-model', 'models:primary-model', 'models:primary-model']);
});

test('GeminiAnalystService streams chat with fallback when primary stream fails before emitting tokens', async () => {
  const bundle = SAMPLE_DATASETS['solo-builder'];

  const mockClient: GeminiClientLike = {
    interactions: {
      async create() {
        return (async function* () {
          yield { event_type: 'error', error: { message: 'Temporary upstream stream error' } };
        })();
      },
    },
    models: {
      async generateContent() {
        return { text: '{}' };
      },
      async generateContentStream() {
        return (async function* () {
          yield { text: 'February was toughest due to ' };
          yield { text: '[ev-03] and [ev-04].' };
        })();
      },
    },
  };

  const service = createGeminiService({
    client: mockClient,
    primaryModel: 'primary-model',
    fallbackModels: ['fallback-model'],
    maxRetriesPerModel: 1,
    baseRetryDelayMs: 1,
    sleep: async () => {},
  });

  const deltas: string[] = [];
  let doneEvent: { modelUsed: string; fullText: string } | null = null;

  for await (const ev of service.streamAnalystChat({
    question: 'Which month was hardest?',
    chunks: bundle.chunks,
    reviewYear: 2026,
  })) {
    if (ev.type === 'delta') deltas.push(ev.text);
    if (ev.type === 'done') doneEvent = { modelUsed: ev.modelUsed, fullText: ev.fullText };
  }

  assert.equal(deltas.join(''), 'February was toughest due to [ev-03] and [ev-04].');
  assert.equal(doneEvent?.fullText, 'February was toughest due to [ev-03] and [ev-04].');
});
