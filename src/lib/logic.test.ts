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
