import test from 'node:test';
import assert from 'node:assert/strict';
import {
  INGESTION_LIMITS,
  deduplicateEvidenceChunks,
  parseArtifactBatch,
  parseArtifactFile,
  parseCsvRows,
  normalizeTimestamp,
} from '../parsers';
import {
  applyDateRangePrivacy,
  computeMonthlyCoverage,
  extractCitedIdsFromText,
  partitionPrivacyChunks,
  sanitizeShareableStory,
  validateYearAnalysis,
} from './evidenceValidation';
import {
  applyLocalChallengeResynthesis,
  reconcileLiveResynthesis,
} from './challengeResynthesis';
import { exportPlanAsMarkdown, exportStoryAsHtml, exportStoryAsMarkdown } from './exporters';
import { auditStoryPrivacy, filterPublicAdjustmentsForStory } from './privacyAudit';
import { parseSseEventBlock } from './geminiClient';
import {
  verifyChatMessageGrounding,
  verifyNextYearPlanGrounding,
  verifyShareableStoryGrounding,
  verifyWorkspaceGrounding,
  verifyYearAnalysisGrounding,
} from './groundingVerifier';
import {
  createGeminiService,
  parseStructuredJsonResponse,
  type GeminiClientLike,
} from '../services/geminiService';
import { DEFAULT_DATASET_ID, SAMPLE_DATASETS } from '../data/sampleDatasets';
import type {
  AnalystAdjustment,
  ChatMessage,
  NextYearPlan,
  ShareableStory,
  WorkspaceState,
  YearAnalysis,
} from '../types/review';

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

test('src/parsers handles malformed CSV rows, missing dates, and populates normalized metadata', () => {
  const csv = [
    'Date,Title,Amount,Notes,Private',
    '2026-03-14,"Cloud Spend","$900","Retry loop spike",false',
    'bad-single-garbage-cell-row',
    ',Missing Date Entry,"$120","No date provided",false',
    '2026-06-05,"Ragged Row","$45","Extra trailing field",false,overflow-val',
  ].join('\n');

  const res = parseArtifactFile('expenses.csv', csv);
  assert.equal(res.chunks.length, 3);
  assert.equal(res.skippedCount, 1);
  assert.equal(res.missingDateCount, 1);
  assert.equal(res.chunks[0].metadata?.format, 'csv');
  assert.equal(res.chunks[0].metadata?.amount, 900);
  assert.equal(res.chunks[0].metadata?.missingDate, false);
  assert.equal(res.chunks[1].metadata?.missingDate, true);
  assert.equal(res.chunks[2].metadata?.columnMismatch, true);
  assert.ok(res.warnings.some((w) => /malformed or ragged/i.test(w)));
  assert.ok(res.warnings.some((w) => /missing or unparseable dates/i.test(w)));
});

test('src/parsers handles malformed NDJSON lines, unclosed ICS events, and oversized text splitting', () => {
  const ndjson = [
    JSON.stringify({ date: '2026-04-01', title: 'Valid Line 1', body: 'Clean entry', sprint: 8 }),
    '{corrupted line without closing brace',
    JSON.stringify({ title: 'Valid Line 2 (No Date)', body: 'Still recovered' }),
  ].join('\n');

  const ndRes = parseArtifactFile('events.ndjson', ndjson);
  assert.equal(ndRes.chunks.length, 2);
  assert.equal(ndRes.skippedCount, 1);
  assert.equal(ndRes.missingDateCount, 1);
  assert.equal(ndRes.chunks[0].metadata?.format, 'ndjson');
  assert.equal(ndRes.chunks[0].metadata?.sprint, 8);
  assert.equal(ndRes.chunks[1].metadata?.missingDate, true);

  const ics = [
    'BEGIN:VCALENDAR',
    'BEGIN:VEVENT',
    'DTSTART:20260512T090000Z',
    'DTEND:20260512T103000Z',
    'SUMMARY:Architecture Review',
    'LOCATION:Zoom',
    'END:VEVENT',
    'BEGIN:VEVENT',
    'SUMMARY:Unclosed Corrupt Event',
    'END:VCALENDAR',
  ].join('\r\n');

  const icsRes = parseArtifactFile('team-cal.ics', ics);
  assert.equal(icsRes.chunks.length, 1);
  assert.equal(icsRes.skippedCount, 1);
  assert.equal(icsRes.chunks[0].metadata?.durationMinutes, 90);
  assert.equal(icsRes.chunks[0].metadata?.location, 'Zoom');

  const longParagraph = '2026-08-10 Long log. ' + 'Deep work architecture sentence. '.repeat(90);
  const txtRes = parseArtifactFile('journal.txt', longParagraph);
  assert.ok(txtRes.chunks.length >= 2);
  assert.equal(txtRes.chunks[0].metadata?.format, 'txt');
  assert.ok(txtRes.warnings.some((w) => /split oversized/i.test(w)));
});

test('parseArtifactBatch isolates oversized and broken files per-file without blocking valid files', async () => {
  const oversizedFile = {
    name: 'huge-export.csv',
    size: INGESTION_LIMITS.maxFileSizeBytes + 1024,
    text: async () => {
      throw new Error('Should not read oversized file into memory');
    },
  };
  const brokenJsonFile = {
    name: 'corrupt.json',
    size: 24,
    text: async () => '{invalid json',
  };
  const validMdFile = {
    name: 'notes.md',
    size: 120,
    text: async () => '## 2026-05-03 Pricing Pivot\nCut low-value tier and closed annual deals.',
  };

  const { chunks, outcomes } = await parseArtifactBatch([
    oversizedFile,
    brokenJsonFile,
    validMdFile,
  ]);

  assert.equal(outcomes.length, 3);
  assert.equal(outcomes[0].ok, false);
  assert.match(outcomes[0].error ?? '', /too large/i);
  assert.equal(outcomes[1].ok, false);
  assert.match(outcomes[1].error ?? '', /invalid json/i);
  assert.equal(outcomes[2].ok, true);
  assert.equal(chunks.length, 1);
  assert.equal(chunks[0].timestamp, '2026-05-03');
  assert.equal(chunks[0].metadata?.format, 'markdown');
});

test('Built-in Solo Builder and Engineering Team datasets carry metadata and trigger missing/thin-month disclosures', () => {
  const solo = SAMPLE_DATASETS['solo-builder'];
  const team = SAMPLE_DATASETS['engineering-team'];

  assert.ok(solo.chunks.every((c) => Boolean(c.metadata && c.metadata.format)));
  assert.ok(team.chunks.every((c) => Boolean(c.metadata && c.metadata.format)));

  const soloCoverage = computeMonthlyCoverage(solo.chunks);
  assert.deepEqual(soloCoverage.missingMonths, ['Apr', 'Oct']);
  assert.deepEqual(soloCoverage.sparseMonths, ['Jul', 'Aug']);

  const teamCoverage = computeMonthlyCoverage(team.chunks);
  assert.deepEqual(teamCoverage.missingMonths, ['Mar', 'Jul']);
  assert.deepEqual(teamCoverage.sparseMonths, ['Jan', 'May', 'Oct', 'Dec']);

  // Verify validator auto-generates both missing-month and thin-month disclosures when omitted
  const strippedAnalysis: YearAnalysis = {
    ...team.initialAnalysis,
    thinEvidenceDisclosures: [],
  };
  const validated = validateYearAnalysis(strippedAnalysis, team.chunks);
  assert.ok(validated.analysis.thinEvidenceDisclosures.some((d) => d.id === 'disc-missing-months-auto'));
  assert.ok(validated.analysis.thinEvidenceDisclosures.some((d) => d.id === 'disc-sparse-months-auto'));
});

test('Grounding verifier strips invalid evidenceIds and downgrades unsupported analysis, plan, and story claims to Thin Evidence', () => {
  const bundle = SAMPLE_DATASETS['solo-builder'];
  const chunks = bundle.chunks;

  // Analysis with both evidenceIds alias and nonexistent citations
  const rawAnalysis = {
    ...bundle.initialAnalysis,
    turningPoints: [
      {
        id: 'tp-hallucinated',
        month: 'April',
        title: 'Fake April Surge',
        summary: 'Unsupported claim.',
        impact: 'win' as const,
        evidence_ids: [],
        evidenceIds: ['ev-404', 'ev-999'],
        status: 'evidence_backed' as const,
      },
      {
        ...bundle.initialAnalysis.turningPoints[0],
        evidence_ids: ['ev-03', 'ev-fake-1'],
      },
    ],
  } as unknown as YearAnalysis;

  const analysisRes = verifyYearAnalysisGrounding(rawAnalysis, chunks);
  assert.equal(analysisRes.analysis.turningPoints[0].status, 'thin_evidence');
  assert.deepEqual(analysisRes.analysis.turningPoints[0].evidence_ids, []);
  assert.deepEqual(analysisRes.analysis.turningPoints[1].evidence_ids, ['ev-03']);
  assert.equal(analysisRes.report.downgradedClaimCount, 1);
  assert.ok(analysisRes.report.strippedCitationIds.includes('ev-404'));
  assert.ok(analysisRes.report.strippedCitationIds.includes('ev-fake-1'));

  // Plan claim with invalid citations downgraded to Thin Evidence
  const tamperedPlan: NextYearPlan = {
    ...bundle.initialPlan,
    concreteBets: [
      {
        ...bundle.initialPlan.concreteBets[0],
        evidence_ids: ['ev-does-not-exist'],
        status: 'evidence_backed',
      },
    ],
  };
  const planRes = verifyNextYearPlanGrounding(tamperedPlan, chunks);
  assert.equal(planRes.plan.concreteBets[0].status, 'thin_evidence');
  assert.deepEqual(planRes.plan.concreteBets[0].evidence_ids, []);
  assert.equal(planRes.report.downgradedClaimCount, 1);

  // Story slide with only private/invalid citations downgraded to Thin Evidence
  const tamperedStory: ShareableStory = {
    ...bundle.initialStory,
    slides: [
      {
        id: 'slide-bad',
        kicker: 'Test',
        headline: 'Unsupported Slide',
        body: 'Refers to [ev-05] and [ev-999].',
        evidence_ids: ['ev-05', 'ev-999'],
      },
    ],
  };
  const storyRes = verifyShareableStoryGrounding(tamperedStory, chunks);
  assert.equal(storyRes.story.slides[0].status, 'thin_evidence');
  assert.deepEqual(storyRes.story.slides[0].evidence_ids, []);
  assert.equal(storyRes.report.downgradedClaimCount, 1);
});

test('Grounding verifier strips hallucinated citations from chat replies and re-verifies workspace on chunk deletion', () => {
  const bundle = SAMPLE_DATASETS['solo-builder'];
  const chunks = bundle.chunks;

  const mixedReply: ChatMessage = {
    id: 'msg-1',
    role: 'assistant',
    content: 'February churn spiked due to [ev-03] and a fabricated log [ev-999].',
    citedIds: ['ev-03', 'ev-999'],
    timestamp: '2026-12-19T00:00:00Z',
  };
  const verifiedMixed = verifyChatMessageGrounding(mixedReply, chunks);
  assert.deepEqual(verifiedMixed.message.citedIds, ['ev-03']);
  assert.deepEqual(verifiedMixed.message.strippedCitationIds, ['ev-999']);
  assert.equal(verifiedMixed.message.groundingStatus, 'evidence_backed');
  assert.ok(!verifiedMixed.message.content.includes('ev-999'));

  const ungroundedReply: ChatMessage = {
    id: 'msg-2',
    role: 'assistant',
    content: 'April was great per [ev-888].',
    citedIds: ['ev-888'],
    timestamp: '2026-12-19T00:00:00Z',
  };
  const verifiedUngrounded = verifyChatMessageGrounding(ungroundedReply, chunks);
  assert.deepEqual(verifiedUngrounded.message.citedIds, []);
  assert.equal(verifiedUngrounded.message.groundingStatus, 'thin_evidence');

  // Re-verify entire workspace after deleting ev-03
  const workspace: WorkspaceState = {
    datasetId: 'solo-builder',
    datasetLabel: bundle.label,
    reviewYear: 2026,
    chunks: chunks.filter((c) => c.id !== 'ev-03'),
    adjustments: [],
    analysis: bundle.initialAnalysis,
    plan: bundle.initialPlan,
    story: bundle.initialStory,
    chatMessages: [verifiedMixed.message],
  };
  const reverified = verifyWorkspaceGrounding(workspace);
  assert.deepEqual(reverified.chatMessages[0].citedIds, []);
  assert.equal(reverified.chatMessages[0].groundingStatus, 'thin_evidence');
});

test('Challenge & Reshape stores AnalystAdjustment and re-synthesizes Overview, Plan, and Story with diffs', () => {
  const bundle = SAMPLE_DATASETS['solo-builder'];
  const beforeWorkspace: WorkspaceState = {
    datasetId: 'solo-builder',
    datasetLabel: bundle.label,
    reviewYear: 2026,
    chunks: bundle.chunks,
    adjustments: [],
    analysis: bundle.initialAnalysis,
    plan: bundle.initialPlan,
    story: bundle.initialStory,
    chatMessages: [],
  };

  const targetTp = bundle.initialAnalysis.turningPoints.find((t) => t.id === 'tp-solo-3')!;
  const baseAdjustment: AnalystAdjustment = {
    id: 'adj-q3-test',
    targetId: targetTp.id,
    targetTitle: targetTp.title,
    targetSection: 'turning_point',
    originalClaim: targetTp.summary,
    userOverride: 'Re-weight Q3 V2 crunch as intentional high-leverage shipping rather than burnout.',
    rationale: 'Planned 3-week V2 launch sprint with recovery taken right after.',
    createdAt: '2026-12-19T12:00:00.000Z',
  };

  const { workspace: afterLocal, adjustment } = applyLocalChallengeResynthesis(
    beforeWorkspace,
    baseAdjustment
  );

  // Adjustment persisted with timestamp, rationale, affected surfaces & diffs across all 3 surfaces
  assert.equal(afterLocal.adjustments.length, 1);
  assert.equal(adjustment.originalClaim, targetTp.summary);
  assert.equal(adjustment.createdAt, '2026-12-19T12:00:00.000Z');
  assert.ok(adjustment.affectedSurfaces?.includes('overview'));
  assert.ok(adjustment.affectedSurfaces?.includes('plan'));
  assert.ok(adjustment.affectedSurfaces?.includes('story'));
  assert.ok((adjustment.diffs?.length ?? 0) >= 3);

  // Overview turning point + executive synthesis updated and marked adjusted with previousClaim
  const updatedTp = afterLocal.analysis!.turningPoints.find((t) => t.id === 'tp-solo-3')!;
  assert.equal(updatedTp.status, 'adjusted');
  assert.equal(updatedTp.impact, 'pivot');
  assert.equal(updatedTp.previousClaim, targetTp.summary);
  assert.equal(afterLocal.analysis!.executiveSynthesis.status, 'adjusted');
  assert.ok(afterLocal.analysis!.executiveSynthesis.previousClaim);

  // Missing month October remains 0 while August energy increases and friction decreases
  const augBefore = beforeWorkspace.analysis!.monthlyTimeline.find((m) => m.month === 'Aug')!;
  const augAfter = afterLocal.analysis!.monthlyTimeline.find((m) => m.month === 'Aug')!;
  const octAfter = afterLocal.analysis!.monthlyTimeline.find((m) => m.month === 'Oct')!;
  assert.ok(augAfter.energyScore > augBefore.energyScore);
  assert.ok(augAfter.frictionScore < augBefore.frictionScore);
  assert.equal(octAfter.energyScore, 0);

  // Plan Q3 theme & Story slide updated with Adjusted status and zero private leaks
  const q3Plan = afterLocal.plan!.quarterlyThemes.find((q) => q.quarter === 'Q3')!;
  assert.equal(q3Plan.status, 'adjusted');
  assert.ok(q3Plan.previousClaim);
  const adjustedSlide = afterLocal.story!.slides.find((s) => s.status === 'adjusted');
  assert.ok(adjustedSlide);
  assert.ok(adjustedSlide.previousClaim);
  assert.equal(afterLocal.story!.redactedChunkIds.length, 4);

  // Reconciling live Gemini outputs upgrades resynthesisMode to 'gemini' and preserves diffs
  const liveStory: ShareableStory = {
    ...bundle.initialStory,
    slides: bundle.initialStory.slides.map((s, idx) =>
      idx === bundle.initialStory.slides.length - 1
        ? { ...s, body: 'Q3 V2 sprint was an intentional high-leverage shipping milestone.' }
        : s
    ),
  };
  const reconciled = reconcileLiveResynthesis({
    beforeWorkspace,
    currentWorkspace: afterLocal,
    adjustment,
    liveStory,
  });
  assert.equal(reconciled.adjustment.resynthesisMode, 'gemini');
  assert.ok(reconciled.adjustment.diffs?.some((d) => d.surface === 'story'));
});

test('Exporters enforce hard exclusion of private IDs, titles, and excerpts and sanitize raw HTML/XSS', () => {
  const solo = SAMPLE_DATASETS['solo-builder'];
  const privateTherapy = solo.chunks.find((c) => c.id === 'ev-05')!;
  const privateTax = solo.chunks.find((c) => c.id === 'ev-09')!;

  const contaminatedStory: ShareableStory = {
    generatedAt: '2026-12-19T00:00:00Z',
    isAiGenerated: true,
    title: `2026 Founder Story — ${privateTherapy.title} <script>alert(1)</script>`,
    subtitle: 'Public retrospective',
    audienceNote: 'Public readers',
    includedChunkIds: [],
    redactedChunkIds: [],
    slides: [
      {
        id: 'slide-1',
        kicker: 'Milestone',
        headline: 'Strong Q4 Finish <img src=x onerror=alert(1)>',
        body: `Reached $13.8k MRR [ev-15]. Leak check: ${privateTax.excerpt} [ev-09] [click](javascript:alert(2)).`,
        evidence_ids: ['ev-15', 'ev-09'],
      },
    ],
  };

  // Raw story before sanitization is caught by auditStoryPrivacy
  const rawAudit = auditStoryPrivacy({ story: contaminatedStory, chunks: solo.chunks });
  assert.equal(rawAudit.passed, false);

  // Markdown & HTML exporters strip all private IDs, titles, excerpts, and raw HTML/JS URIs
  const md = exportStoryAsMarkdown(contaminatedStory, solo.chunks);
  const html = exportStoryAsHtml(contaminatedStory, solo.chunks);
  const sanitizedStory = sanitizeShareableStory(contaminatedStory, solo.chunks);

  const exportAudit = auditStoryPrivacy({
    story: sanitizedStory,
    chunks: solo.chunks,
    markdownOutput: md,
    htmlOutput: html,
  });

  assert.equal(exportAudit.passed, true);
  assert.equal(exportAudit.leaks.length, 0);
  assert.ok(!md.includes('ev-09'));
  assert.ok(!md.includes(privateTherapy.title));
  assert.ok(!html.includes(privateTax.excerpt));
  assert.ok(!md.includes('<script>'));
  assert.ok(!md.includes('javascript:alert'));
  assert.ok(!html.includes('<script>'));
  assert.ok(html.includes('Content-Security-Policy'));

  // Private-referencing adjustments are also excluded before story prompt construction
  const filteredAdj = filterPublicAdjustmentsForStory(
    [
      {
        id: 'adj-private',
        targetId: 'ev-05',
        targetTitle: privateTherapy.title,
        targetSection: 'pattern',
        originalClaim: privateTherapy.excerpt,
        userOverride: 'Do not leak',
        rationale: 'Private',
        createdAt: '2026-12-19T00:00:00Z',
      },
    ],
    solo.chunks
  );
  assert.equal(filteredAdj.length, 0);
});

test('Solo Builder / Founder default sample dataset maintains full structural, citation, and privacy integrity', () => {
  assert.equal(DEFAULT_DATASET_ID, 'solo-builder');
  const solo = SAMPLE_DATASETS[DEFAULT_DATASET_ID];

  assert.equal(solo.reviewYear, 2026);
  assert.equal(solo.chunks.length, 18);

  // Unique IDs and valid 2026 ISO timestamps across all 5 file types
  const ids = new Set(solo.chunks.map((c) => c.id));
  assert.equal(ids.size, solo.chunks.length);
  assert.ok(solo.chunks.every((c) => /^2026-\d{2}-\d{2}$/.test(c.timestamp)));

  const formats = new Set(solo.chunks.map((c) => c.metadata?.format));
  assert.deepEqual(formats, new Set(['markdown', 'json', 'csv', 'ics', 'txt']));

  // Intentional thin-evidence gaps (Apr & Oct missing, Jul & Aug single-record) and 4 private items
  const coverage = computeMonthlyCoverage(solo.chunks);
  assert.deepEqual(coverage.missingMonths, ['Apr', 'Oct']);
  assert.deepEqual(coverage.sparseMonths, ['Jul', 'Aug']);
  assert.equal(solo.chunks.filter((c) => c.isPrivate).length, 4);

  // Zero downgraded claims in initialAnalysis & initialPlan, and 0 privacy leaks in initialStory
  const analysisCheck = verifyYearAnalysisGrounding(solo.initialAnalysis, solo.chunks);
  assert.equal(analysisCheck.report.downgradedClaimCount, 0);
  assert.equal(analysisCheck.report.strippedCitationIds.length, 0);

  const planCheck = verifyNextYearPlanGrounding(solo.initialPlan, solo.chunks);
  assert.equal(planCheck.report.downgradedClaimCount, 0);

  const storyMd = exportStoryAsMarkdown(solo.initialStory, solo.chunks);
  const storyHtml = exportStoryAsHtml(solo.initialStory, solo.chunks);
  const storyPrivacy = auditStoryPrivacy({
    story: solo.initialStory,
    chunks: solo.chunks,
    markdownOutput: storyMd,
    htmlOutput: storyHtml,
  });
  assert.equal(storyPrivacy.passed, true);

  // Explicit thinEvidenceReason populated when claims or chat answers lack valid citations
  const uncitedChat = verifyChatMessageGrounding(
    {
      id: 'chat-check',
      role: 'assistant',
      content: 'Unbacked claim [ev-nonexistent].',
      citedIds: ['ev-nonexistent'],
      timestamp: '2026-12-19T00:00:00Z',
    },
    solo.chunks
  );
  assert.equal(uncitedChat.message.groundingStatus, 'thin_evidence');
  assert.match(uncitedChat.message.thinEvidenceReason ?? '', /ev-nonexistent/);

  // Content deduplication skips exact duplicates while disambiguating distinct records with colliding IDs
  const dedupExact = deduplicateEvidenceChunks(solo.chunks, [solo.chunks[0]]);
  assert.equal(dedupExact.uniqueChunks.length, 0);
  assert.equal(dedupExact.duplicateCount, 1);
});
