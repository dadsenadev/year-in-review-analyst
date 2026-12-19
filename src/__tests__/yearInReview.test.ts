import { describe, expect, it } from 'vitest';
import {
  INGESTION_LIMITS,
  parseArtifactBatch,
  parseArtifactFile,
} from '../parsers';
import {
  computeMonthlyCoverage,
  extractCitedIdsFromText,
  sanitizeShareableStory,
} from '../lib/evidenceValidation';
import {
  verifyChatMessageGrounding,
  verifyNextYearPlanGrounding,
  verifyShareableStoryGrounding,
  verifyWorkspaceGrounding,
  verifyYearAnalysisGrounding,
} from '../lib/groundingVerifier';
import {
  applyLocalChallengeResynthesis,
  reconcileLiveResynthesis,
} from '../lib/challengeResynthesis';
import {
  auditStoryPrivacy,
  filterPublicAdjustmentsForStory,
} from '../lib/privacyAudit';
import { exportStoryAsHtml, exportStoryAsMarkdown } from '../lib/exporters';
import {
  createGeminiService,
  type GeminiClientLike,
} from '../services/geminiService';
import { SAMPLE_DATASETS } from '../data/sampleDatasets';
import type {
  AnalystAdjustment,
  ChatMessage,
  NextYearPlan,
  ShareableStory,
  WorkspaceState,
  YearAnalysis,
} from '../types/review';

describe('1. CSV, Markdown, and ICS Ingestion', () => {
  it('normalizes CSV files with quoted fields, malformed rows, missing dates, and metadata', () => {
    const csv = [
      'Date,Title,Amount,Notes,Private',
      '2026-02-27,"Cloud & AI Overrun","$1,840","Token retry loop spike",false',
      'malformed-single-garbage-row',
      ',Missing Date Expense,"$95","No timestamp provided",false',
      '2026-06-14,"Personal Tax Bill","$9,400","Quarterly tax payment",true',
    ].join('\n');

    const result = parseArtifactFile('operating-expenses-2026.csv', csv);

    expect(result.chunks).toHaveLength(3);
    expect(result.skippedCount).toBe(1);
    expect(result.missingDateCount).toBe(1);
    expect(result.chunks[0]).toMatchObject({
      sourceFile: 'operating-expenses-2026.csv',
      sourceType: 'expense',
      timestamp: '2026-02-27',
      isPrivate: false,
      metadata: expect.objectContaining({
        format: 'csv',
        amount: 1840,
        missingDate: false,
      }),
    });
    expect(result.chunks[1].metadata?.missingDate).toBe(true);
    expect(result.chunks[2].isPrivate).toBe(true);
    expect(result.warnings.some((w) => /malformed or ragged/i.test(w))).toBe(true);
    expect(result.warnings.some((w) => /missing or unparseable dates/i.test(w))).toBe(true);
  });

  it('normalizes Markdown headings, frontmatter dates, and [Private] flags', () => {
    const markdown = [
      '---',
      'date: 2026-05-01',
      '---',
      '## 2026-05-09 Pricing Pivot',
      'Retired the $19 starter tier and launched $149 Team tier.',
      '',
      '## [Private] 2026-09-24 Confidential Legal Draft',
      'Confidential advisor dispute notes — do not share.',
      '',
      '## Undated Reflection',
      'Falls back to frontmatter date cleanly.',
    ].join('\n');

    const result = parseArtifactFile('founder-journal.md', markdown);

    expect(result.chunks).toHaveLength(3);
    expect(result.chunks[0]).toMatchObject({
      sourceType: 'journal',
      timestamp: '2026-05-09',
      isPrivate: false,
      metadata: expect.objectContaining({ format: 'markdown', headingLevel: 2, missingDate: false }),
    });
    expect(result.chunks[1].isPrivate).toBe(true);
    expect(result.chunks[2].timestamp).toBe('2026-05-01');
  });

  it('normalizes ICS calendar VEVENTs, computes durationMinutes, and skips unclosed blocks', () => {
    const ics = [
      'BEGIN:VCALENDAR',
      'BEGIN:VEVENT',
      'UID:evt-001',
      'DTSTART:20260322T093000Z',
      'DTEND:20260322T103000Z',
      'SUMMARY:Morning Advisory Intro Call',
      'DESCRIPTION:Unpaid intro chat interrupting deep work',
      'LOCATION:Google Meet',
      'END:VEVENT',
      'BEGIN:VEVENT',
      'DTSTART:20261204T140000Z',
      'SUMMARY:Annual Physical',
      'CLASS:PRIVATE',
      'END:VEVENT',
      'BEGIN:VEVENT',
      'SUMMARY:Truncated Unclosed Event',
      'END:VCALENDAR',
    ].join('\r\n');

    const result = parseArtifactFile('calendar-2026.ics', ics);

    expect(result.chunks).toHaveLength(2);
    expect(result.skippedCount).toBe(1);
    expect(result.chunks[0]).toMatchObject({
      sourceType: 'calendar',
      timestamp: '2026-03-22',
      isPrivate: false,
      metadata: expect.objectContaining({
        format: 'ics',
        durationMinutes: 60,
        location: 'Google Meet',
        uid: 'evt-001',
      }),
    });
    expect(result.chunks[1].isPrivate).toBe(true);
  });

  it('isolates oversized and corrupt files per file in batch uploads without dropping valid files', async () => {
    const { chunks, outcomes } = await parseArtifactBatch([
      {
        name: 'massive-dump.csv',
        size: INGESTION_LIMITS.maxFileSizeBytes + 2048,
        text: async () => {
          throw new Error('Should not read oversized file');
        },
      },
      {
        name: 'broken.json',
        size: 16,
        text: async () => '{bad json',
      },
      {
        name: 'valid.md',
        size: 80,
        text: async () => '## 2026-11-06 Teardown Launch\nDrove 420 qualified trial signups.',
      },
    ]);

    expect(outcomes).toHaveLength(3);
    expect(outcomes[0].ok).toBe(false);
    expect(outcomes[0].error).toMatch(/too large/i);
    expect(outcomes[1].ok).toBe(false);
    expect(outcomes[1].error).toMatch(/invalid json/i);
    expect(outcomes[2].ok).toBe(true);
    expect(chunks).toHaveLength(1);
    expect(chunks[0].timestamp).toBe('2026-11-06');
  });
});

describe('2. Citation Linking & Strict Grounding Verification', () => {
  it('links only existing EvidenceChunk IDs and strips hallucinated citations from chat replies', () => {
    const chunks = SAMPLE_DATASETS['solo-builder'].chunks;

    const extracted = extractCitedIdsFromText(
      'Launch issues [ev-03] and infra overrun ev-04 contrasted with nonexistent [ev-999].',
      chunks
    );
    expect(extracted).toEqual(['ev-03', 'ev-04']);

    const reply: ChatMessage = {
      id: 'msg-a-1',
      role: 'assistant',
      content: 'February friction came from [ev-03] and fabricated [ev-999].',
      citedIds: ['ev-03', 'ev-999'],
      timestamp: '2026-12-19T00:00:00Z',
    };

    const verified = verifyChatMessageGrounding(reply, chunks);
    expect(verified.message.citedIds).toEqual(['ev-03']);
    expect(verified.message.strippedCitationIds).toEqual(['ev-999']);
    expect(verified.message.content).not.toContain('ev-999');
    expect(verified.message.groundingStatus).toBe('evidence_backed');
  });

  it('re-verifies entire workspace when a cited chunk is deleted', () => {
    const bundle = SAMPLE_DATASETS['solo-builder'];
    const workspace: WorkspaceState = {
      datasetId: 'solo-builder',
      datasetLabel: bundle.label,
      reviewYear: 2026,
      chunks: bundle.chunks.filter((c) => c.id !== 'ev-03'),
      adjustments: [],
      analysis: bundle.initialAnalysis,
      plan: bundle.initialPlan,
      story: bundle.initialStory,
      chatMessages: [
        {
          id: 'msg-a-2',
          role: 'assistant',
          content: 'See [ev-03] for onboarding churn.',
          citedIds: ['ev-03'],
          timestamp: '2026-12-19T00:00:00Z',
        },
      ],
    };

    const verified = verifyWorkspaceGrounding(workspace);
    expect(verified.chatMessages[0].citedIds).toEqual([]);
    expect(verified.chatMessages[0].groundingStatus).toBe('thin_evidence');
    expect(verified.analysis?.turningPoints[0].evidence_ids).not.toContain('ev-03');
  });
});

describe('3. Challenge & Reshape Updates', () => {
  it('stores AnalystAdjustment and re-synthesizes Overview, Plan, and Story with Before/After diffs', () => {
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

    const q3TurningPoint = bundle.initialAnalysis.turningPoints.find((t) => t.id === 'tp-solo-3')!;
    const baseAdjustment: AnalystAdjustment = {
      id: 'adj-q3',
      targetId: q3TurningPoint.id,
      targetTitle: q3TurningPoint.title,
      targetSection: 'turning_point',
      originalClaim: q3TurningPoint.summary,
      userOverride: 'Re-weight Q3 V2 sprint as intentional high-leverage shipping rather than burnout.',
      rationale: 'Planned 3-week V2 launch push followed by intentional recovery.',
      createdAt: '2026-12-19T12:00:00.000Z',
    };

    const { workspace: afterLocal, adjustment } = applyLocalChallengeResynthesis(
      beforeWorkspace,
      baseAdjustment
    );

    expect(afterLocal.adjustments).toHaveLength(1);
    expect(adjustment.originalClaim).toBe(q3TurningPoint.summary);
    expect(adjustment.createdAt).toBe('2026-12-19T12:00:00.000Z');
    expect(adjustment.affectedSurfaces).toEqual(
      expect.arrayContaining(['overview', 'plan', 'story'])
    );
    expect((adjustment.diffs ?? []).length).toBeGreaterThanOrEqual(3);

    // Overview card & timeline re-weighted without touching 0-artifact month Oct
    const updatedTp = afterLocal.analysis!.turningPoints.find((t) => t.id === 'tp-solo-3')!;
    expect(updatedTp.status).toBe('adjusted');
    expect(updatedTp.impact).toBe('pivot');
    expect(updatedTp.previousClaim).toBe(q3TurningPoint.summary);
    expect(afterLocal.analysis!.executiveSynthesis.status).toBe('adjusted');
    expect(afterLocal.analysis!.monthlyTimeline.find((m) => m.month === 'Oct')?.energyScore).toBe(0);

    // Plan and Story updated with Adjusted by You status
    expect(afterLocal.plan!.quarterlyThemes.find((q) => q.quarter === 'Q3')?.status).toBe('adjusted');
    expect(afterLocal.story!.slides.some((s) => s.status === 'adjusted')).toBe(true);

    // Reconciling live Gemini output upgrades mode and captures live diffs
    const livePlan: NextYearPlan = {
      ...bundle.initialPlan,
      quarterlyThemes: bundle.initialPlan.quarterlyThemes.map((q) =>
        q.quarter === 'Q3'
          ? { ...q, focus: 'Run capped high-leverage V2.5 sprints with scheduled post-launch recovery.' }
          : q
      ),
    };
    const reconciled = reconcileLiveResynthesis({
      beforeWorkspace,
      currentWorkspace: afterLocal,
      adjustment,
      livePlan,
    });
    expect(reconciled.adjustment.resynthesisMode).toBe('gemini');
    expect(reconciled.adjustment.diffs?.some((d) => d.surface === 'plan')).toBe(true);
  });
});

describe('4. Private-Item Exclusion Across Prompt, Cards, and Exports', () => {
  it('excludes isPrivate === true chunks and private-referencing adjustments before constructing Gemini story prompt', async () => {
    const bundle = SAMPLE_DATASETS['solo-builder'];
    const privateChunk = bundle.chunks.find((c) => c.id === 'ev-05')!;
    expect(privateChunk.isPrivate).toBe(true);

    let capturedPrompt = '';
    const mockClient: GeminiClientLike = {
      models: {
        async generateContent(params) {
          capturedPrompt = params.contents;
          return {
            text: JSON.stringify({
              title: '2026 Public Review',
              subtitle: 'Grounded public highlights',
              audienceNote: 'Public edition',
              slides: [
                {
                  id: 's-1',
                  kicker: 'Growth',
                  headline: 'Crossed $13.8k MRR',
                  // Simulate accidental private leak in model response to verify post-scrubbing too
                  body: `Strong growth in [ev-15]. Leak test: ${privateChunk.title} — ${privateChunk.excerpt} [ev-05].`,
                  keyStat: '$13.8k MRR',
                  evidence_ids: ['ev-15', 'ev-05'],
                },
              ],
            }),
          };
        },
        async generateContentStream() {
          throw new Error('Unused');
        },
      },
    };

    const adjustments: AnalystAdjustment[] = [
      {
        id: 'adj-priv',
        targetId: 'ev-05',
        targetTitle: privateChunk.title,
        targetSection: 'pattern',
        originalClaim: privateChunk.excerpt,
        userOverride: 'Keep therapy note private',
        rationale: 'Personal health',
        createdAt: '2026-12-19T00:00:00Z',
      },
      {
        id: 'adj-pub',
        targetId: 'tp-solo-4',
        targetTitle: 'Technical Teardowns',
        targetSection: 'turning_point',
        originalClaim: 'Two teardowns drove 420 trials.',
        userOverride: 'Highlight teardown strategy as core 2027 growth lever.',
        rationale: 'Proven conversion rate.',
        createdAt: '2026-12-19T00:00:00Z',
      },
    ];

    // Pre-prompt adjustment filter drops private adjustment and retains public one
    const safeAdjustments = filterPublicAdjustmentsForStory(adjustments, bundle.chunks);
    expect(safeAdjustments.map((a) => a.id)).toEqual(['adj-pub']);

    const service = createGeminiService({
      client: mockClient,
      primaryModel: 'test-model',
      fallbackModels: [],
      maxRetriesPerModel: 1,
      sleep: async () => {},
    });

    const story = await service.generateShareableStory({
      publicChunks: bundle.chunks, // intentionally pass full chunks incl. private to verify defense-in-depth
      adjustments,
      reviewYear: 2026,
      datasetLabel: bundle.label,
      redactedCount: 4,
    });

    // Prompt sent to Gemini must NOT contain any private ID, title, or excerpt
    for (const priv of bundle.chunks.filter((c) => c.isPrivate)) {
      expect(capturedPrompt).not.toContain(priv.id);
      expect(capturedPrompt).not.toContain(priv.title);
      expect(capturedPrompt).not.toContain(priv.excerpt);
    }
    expect(capturedPrompt).toContain('Highlight teardown strategy');
    expect(capturedPrompt).not.toContain('Keep therapy note private');

    // Returned story + Markdown + HTML exports must contain ZERO private IDs, titles, or excerpts
    const md = exportStoryAsMarkdown(story, bundle.chunks);
    const html = exportStoryAsHtml(story, bundle.chunks);
    const audit = auditStoryPrivacy({
      story,
      chunks: bundle.chunks,
      markdownOutput: md,
      htmlOutput: html,
    });

    expect(audit.passed).toBe(true);
    expect(audit.leaks).toHaveLength(0);
    expect(audit.totalCount).toBe(bundle.chunks.length);
    expect(audit.redactedCount).toBe(4);
    expect(audit.includedCount).toBe(bundle.chunks.length - 4);
    expect(audit.itemResults.every((r) => r.verifiedClean)).toBe(true);
  });

  it('scrubs private titles and excerpts during direct Markdown/HTML export and flags unsanitized leaks in auditStoryPrivacy', () => {
    const bundle = SAMPLE_DATASETS['engineering-team'];
    const hrChunk = bundle.chunks.find((c) => c.id === 'ev-t05')!;
    const compChunk = bundle.chunks.find((c) => c.id === 'ev-t08')!;

    const leakyStory: ShareableStory = {
      generatedAt: '2026-12-19T00:00:00Z',
      isAiGenerated: true,
      title: `2026 Engineering Story (${hrChunk.title})`,
      subtitle: 'Public update',
      audienceNote: 'Company all-hands',
      includedChunkIds: [],
      redactedChunkIds: [],
      slides: [
        {
          id: 's-leak',
          kicker: 'People',
          headline: 'Team Milestone',
          body: `Black Friday succeeded [ev-t15]. Accidentally copied: ${compChunk.excerpt} [ev-t08].`,
          evidence_ids: ['ev-t15', 'ev-t08'],
        },
      ],
    };

    // Unsanitized audit MUST catch the leaks
    const rawAudit = auditStoryPrivacy({ story: leakyStory, chunks: bundle.chunks });
    expect(rawAudit.passed).toBe(false);
    expect(rawAudit.leaks.length).toBeGreaterThanOrEqual(2);

    // Exporters & sanitizer MUST scrub all private IDs, titles, and excerpts before output
    const sanitized = sanitizeShareableStory(leakyStory, bundle.chunks);
    const md = exportStoryAsMarkdown(leakyStory, bundle.chunks);
    const html = exportStoryAsHtml(leakyStory, bundle.chunks);

    const cleanAudit = auditStoryPrivacy({
      story: sanitized,
      chunks: bundle.chunks,
      markdownOutput: md,
      htmlOutput: html,
    });

    expect(cleanAudit.passed).toBe(true);
    expect(cleanAudit.leaks).toHaveLength(0);
    expect(md).not.toContain('ev-t08');
    expect(md).not.toContain(hrChunk.title);
    expect(html).not.toContain(compChunk.excerpt);
  });
});

describe('5. Thin-Evidence Reporting', () => {
  it('downgrades claims with nonexistent evidenceIds to Thin Evidence and discloses missing/sparse months', () => {
    const team = SAMPLE_DATASETS['engineering-team'];
    const coverage = computeMonthlyCoverage(team.chunks);

    expect(coverage.missingMonths).toEqual(['Mar', 'Jul']);
    expect(coverage.sparseMonths).toEqual(['Jan', 'May', 'Oct', 'Dec']);

    const ungroundedAnalysis = {
      ...team.initialAnalysis,
      thinEvidenceDisclosures: [],
      turningPoints: [
        {
          id: 'tp-fake',
          month: 'March',
          title: 'Fabricated March Release',
          summary: 'Claimed zero-downtime migration with no records.',
          impact: 'win' as const,
          evidence_ids: [],
          evidenceIds: ['ev-t999'],
          status: 'evidence_backed' as const,
        },
      ],
    } as unknown as YearAnalysis;

    const verifiedAnalysis = verifyYearAnalysisGrounding(ungroundedAnalysis, team.chunks);
    expect(verifiedAnalysis.analysis.turningPoints[0].status).toBe('thin_evidence');
    expect(verifiedAnalysis.analysis.turningPoints[0].evidence_ids).toEqual([]);
    expect(verifiedAnalysis.report.downgradedClaimCount).toBe(1);
    expect(
      verifiedAnalysis.analysis.thinEvidenceDisclosures.some((d) =>
        d.missingMonths?.includes('Mar') && d.missingMonths?.includes('Jul')
      )
    ).toBe(true);
    expect(
      verifiedAnalysis.analysis.thinEvidenceDisclosures.some((d) =>
        d.missingMonths?.includes('Jan') && d.missingMonths?.includes('May')
      )
    ).toBe(true);

    // Plan and Story claims with invalid evidenceIds also downgrade to Thin Evidence
    const badPlan: NextYearPlan = {
      ...team.initialPlan,
      stopDoing: [
        {
          ...team.initialPlan.stopDoing[0],
          evidence_ids: ['ev-nonexistent'],
          status: 'evidence_backed',
        },
      ],
    };
    const verifiedPlan = verifyNextYearPlanGrounding(badPlan, team.chunks);
    expect(verifiedPlan.plan.stopDoing[0].status).toBe('thin_evidence');

    const badStory: ShareableStory = {
      ...team.initialStory,
      slides: [
        {
          id: 'slide-ungrounded',
          kicker: 'Overview',
          headline: 'Ungrounded Slide',
          body: 'No valid public citations.',
          evidence_ids: ['ev-t05'], // private ID only
        },
      ],
    };
    const verifiedStory = verifyShareableStoryGrounding(badStory, team.chunks);
    expect(verifiedStory.story.slides[0].status).toBe('thin_evidence');
  });
});
