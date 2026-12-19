import { useMemo } from 'react';
import {
  AlertTriangle,
  BarChart3,
  EyeOff,
  RefreshCw,
  SlidersHorizontal,
  Trash2,
} from 'lucide-react';
import {
  Bar,
  CartesianGrid,
  ComposedChart,
  Legend,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { AnalystAdjustment, EvidenceChunk, YearAnalysis } from '../types/review';
import type { ChallengeTarget } from './ChallengeModal';
import {
  AdjustmentDiffView,
  CitationList,
  CrossSurfaceDiffList,
  InlineErrorBanner,
  StatusBadge,
  ThinEvidenceCallout,
} from './EditorialBadges';

interface YearOverviewTabProps {
  datasetLabel: string;
  reviewYear: number;
  chunks: EvidenceChunk[];
  analysis: YearAnalysis | null;
  adjustments: AnalystAdjustment[];
  isAnalyzing: boolean;
  error: string | null;
  downgradedNotice: string | null;
  onRunAnalysis: () => void;
  onDismissError: () => void;
  onInspectEvidence: (id: string, groupIds?: string[], claimContext?: string) => void;
  onChallenge: (target: ChallengeTarget) => void;
  onDeleteAdjustment: (id: string) => void;
}

const CHART_MARGIN = { top: 12, right: 16, left: -12, bottom: 4 };
const TOOLTIP_STYLE = {
  backgroundColor: '#FFFFFF',
  borderColor: '#D6D3D1',
  borderRadius: '6px',
  fontSize: '12px',
};
const LEGEND_STYLE = { fontSize: '12px', paddingTop: '8px' };
const DOT_ENERGY = { r: 3.5, fill: '#14532D' };
const DOT_FRICTION = { r: 3, fill: '#991B1B' };
const TICK_X = { fill: '#57534E', fontSize: 12 };
const TICK_Y_SCORE = { fill: '#57534E', fontSize: 11 };
const TICK_Y_COUNT = { fill: '#78716C', fontSize: 11 };
const AXIS_LINE_X = { stroke: '#D6D3D1' };
const CHART_RADIUS: [number, number, number, number] = [3, 3, 0, 0];

function formatTimelineTooltip(
  value: unknown,
  name: unknown
): [string, string] {
  if (name === 'Artifacts') return [`${value} record(s)`, 'Artifacts Logged'];
  return [`${value}/100`, String(name)];
}

export function YearOverviewTab({
  datasetLabel,
  reviewYear,
  chunks,
  analysis,
  adjustments,
  isAnalyzing,
  error,
  downgradedNotice,
  onRunAnalysis,
  onDismissError,
  onInspectEvidence,
  onChallenge,
  onDeleteAdjustment,
}: YearOverviewTabProps) {
  const monthlyTimelineData = useMemo(
    () => analysis?.monthlyTimeline ?? [],
    [analysis?.monthlyTimeline]
  );

  if (!analysis) {
    return (
      <div className="space-y-6">
        {error && (
          <InlineErrorBanner
            message={error}
            onRetry={onRunAnalysis}
            onDismiss={onDismissError}
            retryLabel="Retry Analysis"
          />
        )}
        <div className="bg-white border border-stone-200 rounded-md p-10 text-center max-w-xl mx-auto my-12">
          <h1 className="font-serif text-2xl font-semibold text-stone-950">
            Ready to Analyze Your {reviewYear} Evidence
          </h1>
          <p className="mt-2 text-sm text-stone-600">
            You have {chunks.length} evidence records loaded. Run Gemini analysis to surface turning points, blind spots, and thin-evidence gaps.
          </p>
          <button
            type="button"
            onClick={onRunAnalysis}
            disabled={isAnalyzing || chunks.length === 0}
            className="mt-6 inline-flex items-center gap-2 px-5 py-2.5 text-sm font-medium text-white bg-[#1E3A8A] rounded-md hover:bg-[#1E40AF] disabled:opacity-50"
          >
            <RefreshCw className={`w-4 h-4 ${isAnalyzing ? 'animate-spin' : ''}`} aria-hidden="true" />
            {isAnalyzing ? 'Running Gemini Analysis…' : 'Run Gemini Analysis'}
          </button>
        </div>
      </div>
    );
  }

  const synth = analysis.executiveSynthesis;

  return (
    <div className="space-y-10">
      {error && (
        <InlineErrorBanner
          message={error}
          onRetry={onRunAnalysis}
          onDismiss={onDismissError}
          retryLabel="Retry Analysis"
        />
      )}

      {downgradedNotice && (
        <div className="px-4 py-3 bg-[#FFFBEB] border border-[#FDE68A] rounded-md text-xs text-[#92400E] flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span>{downgradedNotice}</span>
        </div>
      )}

      {/* Dominant Focal Anchor: Executive Synthesis */}
      <section className="bg-white border border-stone-200 rounded-md p-6 sm:p-8 lg:p-10">
        <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-6 pb-6 border-b border-stone-200">
          <div className="space-y-3 max-w-3xl">
            <div className="flex flex-wrap items-center gap-3 text-xs text-stone-500">
              <span>{datasetLabel}</span>
              <span aria-hidden="true">·</span>
              <span>{analysis.isAiGenerated ? 'Live Gemini Synthesis' : 'Verified Demo Snapshot'}</span>
              <StatusBadge status={synth.status} />
            </div>

            <h1 className="font-serif text-3xl sm:text-4xl font-semibold text-stone-950 leading-tight">
              {synth.headline}
            </h1>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={onRunAnalysis}
              disabled={isAnalyzing || chunks.length === 0}
              className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-medium text-white bg-[#1E3A8A] rounded-md hover:bg-[#1E40AF] disabled:opacity-50 transition-colors whitespace-nowrap"
            >
              <RefreshCw className={`w-4 h-4 ${isAnalyzing ? 'animate-spin' : ''}`} aria-hidden="true" />
              {isAnalyzing
                ? 'Analyzing with Gemini…'
                : adjustments.length > 0
                ? `Re-Analyze (${adjustments.length} Override${adjustments.length > 1 ? 's' : ''})`
                : 'Run Fresh Gemini Analysis'}
            </button>
          </div>
        </div>

        <div className="mt-6 grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
          <div className="lg:col-span-8 space-y-5">
            <p className="text-base leading-relaxed text-stone-800 max-w-prose">
              {synth.narrative}
            </p>

            {synth.status === 'thin_evidence' && (
              <ThinEvidenceCallout reason={synth.thinEvidenceReason} />
            )}

            {synth.adjustmentNote && (
              <AdjustmentDiffView
                before={synth.previousClaim}
                after={synth.narrative}
                note={synth.adjustmentNote}
              />
            )}

            <div className="flex flex-wrap items-center justify-between gap-4 pt-2">
              <CitationList
                ids={synth.evidence_ids}
                onInspect={(id, groupIds) => onInspectEvidence(id, groupIds, synth.headline)}
              />
              <button
                type="button"
                onClick={() =>
                  onChallenge({
                    targetId: 'executive-synthesis',
                    targetTitle: synth.headline,
                    targetSection: 'synthesis',
                    originalClaim: synth.narrative,
                  })
                }
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-stone-700 bg-[#FAF9F7] border border-stone-300 rounded hover:bg-stone-100 transition-colors whitespace-nowrap"
              >
                <SlidersHorizontal className="w-3.5 h-3.5" aria-hidden="true" />
                Challenge / Reshape
              </button>
            </div>
          </div>

          {/* Grounded Confidence & Coverage Sidebar */}
          <aside className="lg:col-span-4 bg-[#FAF9F7] border border-stone-200 rounded-md p-5 space-y-4">
            <div className="flex items-baseline justify-between border-b border-stone-200 pb-3">
              <span className="text-xs font-medium text-stone-500">Evidence Confidence</span>
              <span className="font-mono text-2xl font-semibold tabular-nums text-stone-950">
                {synth.confidenceScore}%
              </span>
            </div>
            <p className="text-xs text-stone-700 leading-relaxed">{synth.confidenceRationale}</p>
            <div className="pt-3 border-t border-stone-200">
              <p className="text-xs font-medium text-stone-500">Data Coverage</p>
              <p className="mt-1 text-xs text-stone-800 leading-relaxed tabular-nums">
                {synth.coverageSummary}
              </p>
            </div>
          </aside>
        </div>
      </section>

      {/* Monthly Timeline Chart */}
      <section className="bg-white border border-stone-200 rounded-md p-6 sm:p-8">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pb-6 border-b border-stone-200">
          <div>
            <div className="flex items-center gap-2 text-xs text-stone-500">
              <BarChart3 className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Monthly Signal Trajectory ({reviewYear})</span>
            </div>
            <h2 className="mt-1 font-serif text-2xl font-semibold text-stone-950">
              Energy, Friction &amp; Artifact Coverage by Month
            </h2>
          </div>
          <p className="text-xs text-stone-600 max-w-sm">
            Months with zero uploaded artifacts are held at 0 rather than interpolated to prevent hallucinated trends.
          </p>
        </div>

        <div className="mt-6 h-[300px] w-full" data-testid="monthly-timeline-chart">
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart
              data={monthlyTimelineData}
              margin={CHART_MARGIN}
            >
              <CartesianGrid strokeDasharray="3 3" stroke="#E7E5E4" vertical={false} />
              <XAxis
                dataKey="month"
                tick={TICK_X}
                axisLine={AXIS_LINE_X}
                tickLine={false}
              />
              <YAxis
                yAxisId="score"
                domain={[0, 100]}
                tick={TICK_Y_SCORE}
                axisLine={false}
                tickLine={false}
              />
              <YAxis
                yAxisId="count"
                orientation="right"
                allowDecimals={false}
                tick={TICK_Y_COUNT}
                axisLine={false}
                tickLine={false}
              />
              <Tooltip
                contentStyle={TOOLTIP_STYLE}
                formatter={formatTimelineTooltip}
              />
              <Legend wrapperStyle={LEGEND_STYLE} />
              <Bar
                yAxisId="count"
                dataKey="evidenceCount"
                name="Artifacts"
                fill="#E7E5E4"
                radius={CHART_RADIUS}
                barSize={24}
              />
              <Line
                yAxisId="score"
                type="monotone"
                dataKey="energyScore"
                name="Energy / Momentum"
                stroke="#14532D"
                strokeWidth={2.5}
                dot={DOT_ENERGY}
              />
              <Line
                yAxisId="score"
                type="monotone"
                dataKey="frictionScore"
                name="Friction / Drain"
                stroke="#991B1B"
                strokeWidth={2}
                strokeDasharray="4 4"
                dot={DOT_FRICTION}
              />
            </ComposedChart>
          </ResponsiveContainer>
        </div>
      </section>

      {/* Turning Points & Recurring Patterns */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-8">
        {/* Turning Points */}
        <div className="lg:col-span-6 space-y-4">
          <div className="pb-2 border-b border-stone-200">
            <h2 className="font-serif text-2xl font-semibold text-stone-950">
              Turning Points
            </h2>
            <p className="text-xs text-stone-600 mt-1">
              Inflection moments that shifted the trajectory of your year.
            </p>
          </div>

          <div className="space-y-4">
            {analysis.turningPoints.map((tp) => (
              <article
                key={tp.id}
                className="bg-white border border-stone-200 rounded-md p-5 space-y-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-xs text-stone-500">
                    <span className="font-mono font-medium text-stone-800">{tp.month}</span>
                    <span aria-hidden="true"> · </span>
                    <span className="capitalize">{tp.impact}</span>
                  </div>
                  <StatusBadge status={tp.status} />
                </div>

                <h3 className="text-base font-semibold text-stone-950 leading-snug">
                  {tp.title}
                </h3>
                <p className="text-sm text-stone-700 leading-relaxed">{tp.summary}</p>

                {tp.status === 'thin_evidence' && (
                  <ThinEvidenceCallout reason={tp.thinEvidenceReason} />
                )}

                {tp.adjustmentNote && (
                  <AdjustmentDiffView
                    before={tp.previousClaim}
                    after={tp.summary}
                    note={tp.adjustmentNote}
                  />
                )}

                <div className="pt-3 border-t border-stone-100 flex flex-wrap items-center justify-between gap-3">
                  <CitationList
                    ids={tp.evidence_ids}
                    onInspect={(id, groupIds) => onInspectEvidence(id, groupIds, tp.title)}
                  />
                  <button
                    type="button"
                    onClick={() =>
                      onChallenge({
                        targetId: tp.id,
                        targetTitle: tp.title,
                        targetSection: 'turning_point',
                        originalClaim: tp.summary,
                      })
                    }
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium text-stone-700 hover:text-stone-950 bg-[#FAF9F7] border border-stone-200 hover:border-stone-400 rounded transition-colors whitespace-nowrap"
                  >
                    <SlidersHorizontal className="w-3 h-3" aria-hidden="true" />
                    Challenge / Reshape
                  </button>
                </div>
              </article>
            ))}
          </div>
        </div>

        {/* Patterns: Energy, Drain, Wins, Friction */}
        <div className="lg:col-span-6 space-y-4">
          <div className="pb-2 border-b border-stone-200">
            <h2 className="font-serif text-2xl font-semibold text-stone-950">
              Energy, Drain &amp; Friction Patterns
            </h2>
            <p className="text-xs text-stone-600 mt-1">
              Repeating conditions behind your strongest wins and heaviest drag.
            </p>
          </div>

          <div className="space-y-4">
            {analysis.patterns.map((pt) => (
              <article
                key={pt.id}
                className="bg-white border border-stone-200 rounded-md p-5 space-y-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-medium text-stone-600 capitalize">
                    Signal: {pt.category}
                  </span>
                  <StatusBadge status={pt.status} />
                </div>

                <h3 className="text-base font-semibold text-stone-950 leading-snug">
                  {pt.title}
                </h3>
                <p className="text-sm text-stone-700 leading-relaxed">{pt.detail}</p>

                {pt.status === 'thin_evidence' && (
                  <ThinEvidenceCallout reason={pt.thinEvidenceReason} />
                )}

                {pt.adjustmentNote && (
                  <AdjustmentDiffView
                    before={pt.previousClaim}
                    after={pt.detail}
                    note={pt.adjustmentNote}
                  />
                )}

                <div className="pt-3 border-t border-stone-100 flex flex-wrap items-center justify-between gap-3">
                  <CitationList
                    ids={pt.evidence_ids}
                    onInspect={(id, groupIds) => onInspectEvidence(id, groupIds, pt.title)}
                  />
                  <button
                    type="button"
                    onClick={() =>
                      onChallenge({
                        targetId: pt.id,
                        targetTitle: pt.title,
                        targetSection: 'pattern',
                        originalClaim: pt.detail,
                      })
                    }
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium text-stone-700 hover:text-stone-950 bg-[#FAF9F7] border border-stone-200 hover:border-stone-400 rounded transition-colors whitespace-nowrap"
                  >
                    <SlidersHorizontal className="w-3 h-3" aria-hidden="true" />
                    Challenge / Reshape
                  </button>
                </div>
              </article>
            ))}
          </div>
        </div>
      </section>

      {/* Blind Spots */}
      <section className="space-y-4">
        <div className="pb-2 border-b border-stone-200 flex items-end justify-between gap-4">
          <div>
            <div className="flex items-center gap-1.5 text-xs text-stone-500">
              <EyeOff className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Stated Intent vs. Actual Logs</span>
            </div>
            <h2 className="mt-1 font-serif text-2xl font-semibold text-stone-950">
              Blind Spots &amp; Contradictions
            </h2>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          {analysis.blindSpots.map((bs) => (
            <article
              key={bs.id}
              className="bg-white border border-stone-200 rounded-md p-6 flex flex-col justify-between space-y-4"
            >
              <div className="space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-stone-500">Goal vs. Reality Gap</span>
                  <StatusBadge status={bs.status} />
                </div>

                <div className="space-y-3 text-sm">
                  <div>
                    <p className="text-xs font-medium text-stone-500">Stated Goal</p>
                    <p className="mt-0.5 font-medium text-stone-950">{bs.statedGoal}</p>
                  </div>
                  <div>
                    <p className="text-xs font-medium text-stone-500">Actual Recorded Behavior</p>
                    <p className="mt-0.5 text-stone-700 leading-relaxed">{bs.actualBehavior}</p>
                  </div>
                  <div>
                    <p className="text-xs font-medium text-stone-500">Measured Consequence</p>
                    <p className="mt-0.5 text-stone-700 leading-relaxed">{bs.consequence}</p>
                  </div>
                </div>

                {bs.status === 'thin_evidence' && (
                  <ThinEvidenceCallout reason={bs.thinEvidenceReason} />
                )}

                {bs.adjustmentNote && (
                  <AdjustmentDiffView
                    before={bs.previousClaim}
                    after={bs.consequence}
                    note={bs.adjustmentNote}
                  />
                )}
              </div>

              <div className="pt-3 border-t border-stone-100 flex flex-wrap items-center justify-between gap-3">
                <CitationList
                  ids={bs.evidence_ids}
                  onInspect={(id, groupIds) => onInspectEvidence(id, groupIds, bs.statedGoal)}
                />
                <button
                  type="button"
                  onClick={() =>
                    onChallenge({
                      targetId: bs.id,
                      targetTitle: bs.statedGoal,
                      targetSection: 'blind_spot',
                      originalClaim: `${bs.actualBehavior} ${bs.consequence}`,
                    })
                  }
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium text-stone-700 hover:text-stone-950 bg-[#FAF9F7] border border-stone-200 hover:border-stone-400 rounded transition-colors whitespace-nowrap"
                >
                  <SlidersHorizontal className="w-3 h-3" aria-hidden="true" />
                  Challenge / Reshape
                </button>
              </div>
            </article>
          ))}
        </div>
      </section>

      {/* Thin-Evidence Disclosures */}
      <section className="bg-[#FFFBEB] border border-[#FDE68A] rounded-md p-6 sm:p-8 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-serif text-xl font-semibold text-[#78350F]">
              Thin-Evidence Disclosures
            </h2>
            <p className="text-xs text-[#92400E] mt-1">
              Explicitly flagged gaps where logs are missing, sparse, or unverified—so the analyst never fills silence with flattery.
            </p>
          </div>
          <StatusBadge status="thin_evidence" />
        </div>

        <div className="divide-y divide-[#FDE68A]">
          {analysis.thinEvidenceDisclosures.map((disc) => (
            <div key={disc.id} className="py-3.5 first:pt-1 last:pb-0 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <p className="text-sm font-semibold text-[#78350F]">{disc.area}</p>
                <p className="text-xs text-[#92400E] mt-0.5 leading-relaxed">{disc.reason}</p>
              </div>
              {disc.evidence_ids.length > 0 && (
                <CitationList
                  ids={disc.evidence_ids}
                  onInspect={(id, groupIds) => onInspectEvidence(id, groupIds, disc.area)}
                />
              )}
            </div>
          ))}
        </div>
      </section>

      {/* Active User AnalystAdjustments Log */}
      {adjustments.length > 0 && (
        <section className="bg-white border border-stone-200 rounded-md p-6 space-y-4">
          <div className="flex items-center justify-between gap-3 pb-3 border-b border-stone-200">
            <div>
              <h2 className="font-serif text-lg font-semibold text-stone-950">
                Your Analyst Adjustments ({adjustments.length})
              </h2>
              <p className="text-xs text-stone-600 mt-0.5">
                Saved overrides carried into re-analysis, chat answers, Next-Year Plan, and Shareable Story.
              </p>
            </div>
            <StatusBadge status="adjusted" />
          </div>

          <ul className="divide-y divide-stone-200">
            {adjustments.map((adj) => (
              <li key={adj.id} className="py-4 flex items-start justify-between gap-4">
                <div className="space-y-1.5 flex-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="text-sm font-semibold text-stone-950">{adj.targetTitle}</p>
                    <span className="font-mono text-[11px] text-stone-500 tabular-nums">
                      {new Date(adj.createdAt).toLocaleString('en-US', {
                        month: 'short',
                        day: 'numeric',
                        hour: 'numeric',
                        minute: '2-digit',
                      })}
                    </span>
                    {adj.resynthesisMode && (
                      <span className="px-1.5 py-0.5 text-[10px] font-mono bg-stone-100 text-stone-700 border border-stone-200 rounded">
                        {adj.resynthesisMode === 'gemini' ? 'Gemini Re-Synthesized' : 'Re-Weighted Locally'}
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-stone-600">
                    <strong>Previous Conclusion:</strong> {adj.originalClaim}
                  </p>
                  <p className="text-xs text-[#1E3A8A]">
                    <strong>Your Override:</strong> {adj.userOverride}
                  </p>
                  <p className="text-xs text-stone-600">
                    <strong>Rationale:</strong> {adj.rationale}
                  </p>
                  {adj.diffs && adj.diffs.length > 0 && (
                    <CrossSurfaceDiffList diffs={adj.diffs} />
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => onDeleteAdjustment(adj.id)}
                  aria-label={`Remove adjustment for ${adj.targetTitle}`}
                  className="p-1.5 text-stone-400 hover:text-[#991B1B] hover:bg-[#FEF2F2] rounded transition-colors shrink-0"
                >
                  <Trash2 className="w-4 h-4" aria-hidden="true" />
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
