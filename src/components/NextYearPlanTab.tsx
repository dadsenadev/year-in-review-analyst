import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Download,
  Edit3,
  Plus,
  RefreshCw,
  SlidersHorizontal,
  Trash2,
} from 'lucide-react';
import type {
  AnalystAdjustment,
  ConcreteBet,
  NextYearPlan,
  PlanAssumption,
  QuarterlyTheme,
  RiskMitigation,
  StopDoingItem,
} from '../types/review';
import {
  exportPlanAsJson,
  exportPlanAsMarkdown,
  triggerFileDownload,
} from '../lib/exporters';
import type { ChallengeTarget } from './ChallengeModal';
import {
  AdjustmentCascadeBanner,
  AdjustmentDiffView,
  CitationList,
  InlineErrorBanner,
  StatusBadge,
  ThinEvidenceCallout,
} from './EditorialBadges';

interface NextYearPlanTabProps {
  datasetLabel: string;
  reviewYear: number;
  plan: NextYearPlan | null;
  adjustments?: AnalystAdjustment[];
  isGenerating: boolean;
  error: string | null;
  groundingNotice?: string | null;
  onUpdatePlan: (updated: NextYearPlan) => void;
  onRegeneratePlan: (capacityLevel: number) => void;
  onDismissError: () => void;
  onInspectEvidence: (id: string, groupIds?: string[], claimContext?: string) => void;
  onChallenge?: (target: ChallengeTarget) => void;
}

function AlignmentCascadePreview({ adjustments }: { adjustments: AnalystAdjustment[] }) {
  return <AdjustmentCascadeBanner surface="plan" adjustments={adjustments} />;
}

function getCapacityBand(level: number): string {
  if (level <= 35) return 'Conservative & Recovery-First';
  if (level <= 70) return 'Balanced & Sustainable';
  return 'Ambitious High-Velocity';
}

export function NextYearPlanTab({
  datasetLabel,
  reviewYear,
  plan,
  adjustments = [],
  isGenerating,
  error,
  groundingNotice,
  onUpdatePlan,
  onRegeneratePlan,
  onDismissError,
  onInspectEvidence,
  onChallenge,
}: NextYearPlanTabProps) {
  const nextYear = reviewYear + 1;
  const [sliderValue, setSliderValue] = useState<number>(plan?.capacityLevel ?? 65);
  const [editingId, setEditingId] = useState<string | null>(null);
  const sliderCommitTimerRef = useRef<number | null>(null);

  useEffect(() => {
    if (typeof plan?.capacityLevel === 'number') {
      setSliderValue(plan.capacityLevel);
    }
  }, [plan?.capacityLevel]);

  useEffect(() => {
    return () => {
      if (sliderCommitTimerRef.current !== null) {
        window.clearTimeout(sliderCommitTimerRef.current);
      }
    };
  }, []);

  const handleSliderChange = useCallback(
    (val: number) => {
      setSliderValue(val);
      if (!plan) return;
      if (sliderCommitTimerRef.current !== null) {
        window.clearTimeout(sliderCommitTimerRef.current);
      }
      sliderCommitTimerRef.current = window.setTimeout(() => {
        onUpdatePlan({ ...plan, capacityLevel: val });
      }, 180);
    },
    [plan, onUpdatePlan]
  );

  if (!plan) {
    return (
      <div className="space-y-6">
        {error && (
          <InlineErrorBanner
            message={error}
            onRetry={() => onRegeneratePlan(sliderValue)}
            onDismiss={onDismissError}
            retryLabel="Retry Plan Generation"
          />
        )}
        <AlignmentCascadePreview adjustments={adjustments} />
        <div className="bg-white border border-stone-200 rounded-md p-10 text-center max-w-xl mx-auto my-12">
          <h1 className="font-serif text-2xl font-semibold text-stone-950">
            Build Your Evidence-Backed {nextYear} Plan
          </h1>
          <p className="mt-2 text-sm text-stone-600">
            Convert verified findings and overrides into quarterly themes, concrete bets, and stop-doing guardrails.
          </p>
          <button
            type="button"
            onClick={() => onRegeneratePlan(sliderValue)}
            disabled={isGenerating}
            className="mt-6 inline-flex items-center gap-2 px-5 py-2.5 text-sm font-medium text-white bg-[#1E3A8A] rounded-md hover:bg-[#1E40AF] disabled:opacity-50"
          >
            <RefreshCw className={`w-4 h-4 ${isGenerating ? 'animate-spin' : ''}`} aria-hidden="true" />
            {isGenerating ? 'Generating Plan…' : `Generate ${nextYear} Plan with Gemini`}
          </button>
        </div>
      </div>
    );
  }

  const updateTheme = (id: string, patch: Partial<QuarterlyTheme>) => {
    onUpdatePlan({
      ...plan,
      quarterlyThemes: plan.quarterlyThemes.map((q) =>
        q.id === id ? { ...q, ...patch, status: 'adjusted' } : q
      ),
    });
  };

  const updateBet = (id: string, patch: Partial<ConcreteBet>) => {
    onUpdatePlan({
      ...plan,
      concreteBets: plan.concreteBets.map((b) =>
        b.id === id ? { ...b, ...patch, status: 'adjusted' } : b
      ),
    });
  };

  const addBet = () => {
    const newId = `bet-custom-${Date.now()}`;
    onUpdatePlan({
      ...plan,
      concreteBets: [
        ...plan.concreteBets,
        {
          id: newId,
          title: 'New Concrete Bet',
          metric: 'Define measurable target',
          effort: 'medium',
          rationale: 'Added manually during planning review.',
          evidence_ids: [],
          status: 'adjusted',
        },
      ],
    });
    setEditingId(newId);
  };

  const removeBet = (id: string) => {
    onUpdatePlan({
      ...plan,
      concreteBets: plan.concreteBets.filter((b) => b.id !== id),
    });
  };

  const updateStop = (id: string, patch: Partial<StopDoingItem>) => {
    onUpdatePlan({
      ...plan,
      stopDoing: plan.stopDoing.map((s) =>
        s.id === id ? { ...s, ...patch, status: 'adjusted' } : s
      ),
    });
  };

  const updateRisk = (id: string, patch: Partial<RiskMitigation>) => {
    onUpdatePlan({
      ...plan,
      riskMitigations: plan.riskMitigations.map((r) =>
        r.id === id ? { ...r, ...patch, status: 'adjusted' } : r
      ),
    });
  };

  const updateAssumption = (id: string, patch: Partial<PlanAssumption>) => {
    onUpdatePlan({
      ...plan,
      assumptions: plan.assumptions.map((a) =>
        a.id === id ? { ...a, ...patch, status: 'adjusted' } : a
      ),
    });
  };

  const handleDownloadMd = () => {
    const md = exportPlanAsMarkdown(plan, datasetLabel, nextYear);
    triggerFileDownload(`plan-${nextYear}.md`, md, 'text/markdown;charset=utf-8');
  };

  const handleDownloadJson = () => {
    const json = exportPlanAsJson(plan);
    triggerFileDownload(`plan-${nextYear}.json`, json, 'application/json;charset=utf-8');
  };

  return (
    <div className="space-y-10">
      {error && (
        <InlineErrorBanner
          message={error}
          onRetry={() => onRegeneratePlan(sliderValue)}
          onDismiss={onDismissError}
          retryLabel="Retry Plan Generation"
        />
      )}

      {groundingNotice && (
        <div className="px-4 py-3 bg-[#FFFBEB] border border-[#FDE68A] rounded-md text-xs text-[#92400E] flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span>{groundingNotice}</span>
        </div>
      )}

      <AdjustmentCascadeBanner surface="plan" adjustments={adjustments} />

      {/* Header & Exports */}
      <section className="flex flex-col lg:flex-row lg:items-end justify-between gap-6 pb-8 border-b border-stone-200">
        <div className="max-w-2xl">
          <p className="text-xs font-medium text-stone-500">
            Step 04 · Realistic Execution Blueprint
          </p>
          <h1 className="mt-1.5 font-serif text-3xl sm:text-4xl font-semibold text-stone-950">
            {nextYear} Next-Year Plan
          </h1>
          <p className="mt-2 text-sm text-stone-600 leading-relaxed">
            Every theme, bet, stop-doing rule, and risk mitigation traces directly back to your {reviewYear} evidence and adjustments. Edit any card inline or recalibrate feasibility below.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={handleDownloadMd}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-stone-800 bg-white border border-stone-300 rounded-md hover:bg-stone-50 transition-colors whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" aria-hidden="true" />
            Download Markdown
          </button>
          <button
            type="button"
            onClick={handleDownloadJson}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-stone-800 bg-white border border-stone-300 rounded-md hover:bg-stone-50 transition-colors whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" aria-hidden="true" />
            Download JSON
          </button>
        </div>
      </section>

      {/* Capacity & Feasibility Calibration Bar */}
      <section className="bg-white border border-stone-200 rounded-md p-6 flex flex-col lg:flex-row lg:items-center justify-between gap-6">
        <div className="flex-1 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label htmlFor="capacity-slider" className="text-sm font-semibold text-stone-950">
              Capacity &amp; Feasibility Calibration
            </label>
            <span className="font-mono text-sm font-semibold tabular-nums text-[#1E3A8A]">
              {sliderValue}/100 · {getCapacityBand(sliderValue)}
            </span>
          </div>
          <input
            id="capacity-slider"
            type="range"
            min={15}
            max={100}
            step={5}
            value={sliderValue}
            onChange={(e) => handleSliderChange(Number(e.target.value))}
            className="w-full accent-[#1E3A8A] cursor-pointer"
          />
          <div className="flex justify-between text-[11px] text-stone-500">
            <span>Conservative (Recovery &amp; Pruning)</span>
            <span>Balanced (Sustainable)</span>
            <span>Ambitious (Stretch)</span>
          </div>
          <p className="text-xs text-stone-600">{plan.capacitySummary}</p>
        </div>

        <button
          type="button"
          onClick={() => onRegeneratePlan(sliderValue)}
          disabled={isGenerating}
          className="inline-flex items-center justify-center gap-2 px-5 py-2.5 text-sm font-medium text-white bg-[#1E3A8A] rounded-md hover:bg-[#1E40AF] disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
        >
          <RefreshCw className={`w-4 h-4 ${isGenerating ? 'animate-spin' : ''}`} aria-hidden="true" />
          {isGenerating ? 'Recalibrating with Gemini…' : 'Regenerate Plan with Gemini'}
        </button>
      </section>

      {/* Quarterly Themes */}
      <section className="space-y-4">
        <h2 className="font-serif text-2xl font-semibold text-stone-950 pb-2 border-b border-stone-200">
          Quarterly Themes ({nextYear})
        </h2>
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-5">
          {plan.quarterlyThemes.map((q) => {
            const isEditing = editingId === q.id;
            return (
              <article
                key={q.id}
                className="bg-white border border-stone-200 rounded-md p-5 flex flex-col justify-between space-y-4"
              >
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-sm font-semibold text-[#1E3A8A]">
                      {q.quarter}
                    </span>
                    <StatusBadge status={q.status} />
                  </div>

                  {isEditing ? (
                    <div className="space-y-2">
                      <input
                        type="text"
                        aria-label={`${q.quarter} theme title`}
                        value={q.theme}
                        onChange={(e) => updateTheme(q.id, { theme: e.target.value })}
                        className="w-full px-2.5 py-1.5 text-sm font-semibold border border-stone-300 rounded"
                      />
                      <textarea
                        rows={3}
                        aria-label={`${q.quarter} focus description`}
                        value={q.focus}
                        onChange={(e) => updateTheme(q.id, { focus: e.target.value })}
                        className="w-full px-2.5 py-1.5 text-xs border border-stone-300 rounded"
                      />
                    </div>
                  ) : (
                    <>
                      <h3 className="text-base font-semibold text-stone-950 leading-snug">
                        {q.theme}
                      </h3>
                      <p className="text-xs text-stone-700 leading-relaxed">{q.focus}</p>
                      {q.status === 'thin_evidence' && (
                        <ThinEvidenceCallout reason={q.thinEvidenceReason} />
                      )}
                      {q.adjustmentNote && (
                        <AdjustmentDiffView
                          before={q.previousClaim}
                          after={q.focus}
                          note={q.adjustmentNote}
                        />
                      )}
                    </>
                  )}
                </div>

                <div className="pt-3 border-t border-stone-100 flex items-center justify-between gap-2">
                  <CitationList
                    ids={q.evidence_ids}
                    onInspect={(id, groupIds) => onInspectEvidence(id, groupIds, `${q.quarter}: ${q.theme}`)}
                  />
                  <div className="flex items-center gap-1 shrink-0">
                    {onChallenge && !isEditing && (
                      <button
                        type="button"
                        onClick={() =>
                          onChallenge({
                            targetId: q.id,
                            targetTitle: `${q.quarter}: ${q.theme}`,
                            targetSection: 'plan',
                            originalClaim: q.focus,
                          })
                        }
                        aria-label={`Challenge ${q.quarter} theme`}
                        className="p-1.5 text-stone-500 hover:text-[#1E3A8A] hover:bg-[#EFF6FF] rounded"
                      >
                        <SlidersHorizontal className="w-3.5 h-3.5" aria-hidden="true" />
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setEditingId(isEditing ? null : q.id)}
                      aria-label={isEditing ? `Save ${q.quarter} theme` : `Edit ${q.quarter} theme`}
                      className="p-1.5 text-stone-500 hover:text-stone-950 hover:bg-stone-100 rounded shrink-0"
                    >
                      {isEditing ? <Check className="w-3.5 h-3.5" /> : <Edit3 className="w-3.5 h-3.5" />}
                    </button>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      </section>

      {/* Concrete Bets & Stop-Doing */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-8">
        {/* Concrete Bets */}
        <div className="lg:col-span-7 space-y-4">
          <div className="flex items-center justify-between gap-4 pb-2 border-b border-stone-200">
            <h2 className="font-serif text-2xl font-semibold text-stone-950">
              Concrete Bets
            </h2>
            <button
              type="button"
              onClick={addBet}
              className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-stone-800 bg-white border border-stone-300 rounded hover:bg-stone-50"
            >
              <Plus className="w-3.5 h-3.5" aria-hidden="true" />
              Add Bet
            </button>
          </div>

          <div className="space-y-4">
            {plan.concreteBets.map((bet) => {
              const isEditing = editingId === bet.id;
              return (
                <article
                  key={bet.id}
                  className="bg-white border border-stone-200 rounded-md p-5 space-y-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-mono text-stone-500 capitalize">
                      Effort: {bet.effort}
                    </span>
                    <StatusBadge status={bet.status} />
                  </div>

                  {isEditing ? (
                    <div className="space-y-2.5">
                      <input
                        type="text"
                        aria-label="Bet title"
                        value={bet.title}
                        onChange={(e) => updateBet(bet.id, { title: e.target.value })}
                        className="w-full px-3 py-1.5 text-sm font-semibold border border-stone-300 rounded"
                      />
                      <input
                        type="text"
                        aria-label="Success metric"
                        value={bet.metric}
                        onChange={(e) => updateBet(bet.id, { metric: e.target.value })}
                        className="w-full px-3 py-1.5 text-xs border border-stone-300 rounded"
                      />
                      <textarea
                        rows={2}
                        aria-label="Rationale"
                        value={bet.rationale}
                        onChange={(e) => updateBet(bet.id, { rationale: e.target.value })}
                        className="w-full px-3 py-1.5 text-xs border border-stone-300 rounded"
                      />
                    </div>
                  ) : (
                    <>
                      <h3 className="text-base font-semibold text-stone-950">{bet.title}</h3>
                      <p className="text-xs font-medium text-[#14532D]">
                        Target Metric: {bet.metric}
                      </p>
                      <p className="text-sm text-stone-700 leading-relaxed">{bet.rationale}</p>
                      {bet.status === 'thin_evidence' && (
                        <ThinEvidenceCallout reason={bet.thinEvidenceReason} />
                      )}
                      {bet.adjustmentNote && (
                        <AdjustmentDiffView
                          before={bet.previousClaim}
                          after={bet.rationale}
                          note={bet.adjustmentNote}
                        />
                      )}
                    </>
                  )}

                  <div className="pt-3 border-t border-stone-100 flex items-center justify-between gap-3">
                    <CitationList
                      ids={bet.evidence_ids}
                      onInspect={(id, groupIds) => onInspectEvidence(id, groupIds, bet.title)}
                    />
                    <div className="flex items-center gap-1.5">
                      {onChallenge && !isEditing && (
                        <button
                          type="button"
                          onClick={() =>
                            onChallenge({
                              targetId: bet.id,
                              targetTitle: bet.title,
                              targetSection: 'plan',
                              originalClaim: bet.rationale,
                            })
                          }
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-stone-700 bg-[#FAF9F7] border border-stone-200 rounded hover:border-stone-400"
                        >
                          <SlidersHorizontal className="w-3 h-3" aria-hidden="true" />
                          Reshape
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => setEditingId(isEditing ? null : bet.id)}
                        aria-label={isEditing ? `Done editing ${bet.title}` : `Edit ${bet.title}`}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-stone-700 bg-[#FAF9F7] border border-stone-200 rounded hover:bg-stone-100"
                      >
                        {isEditing ? <Check className="w-3 h-3" /> : <Edit3 className="w-3 h-3" />}
                        {isEditing ? 'Done' : 'Edit'}
                      </button>
                      <button
                        type="button"
                        onClick={() => removeBet(bet.id)}
                        aria-label={`Delete bet ${bet.title}`}
                        className="p-1.5 text-stone-400 hover:text-[#991B1B] rounded"
                      >
                        <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        </div>

        {/* Stop-Doing Commitments */}
        <div className="lg:col-span-5 space-y-4">
          <h2 className="font-serif text-2xl font-semibold text-stone-950 pb-2 border-b border-stone-200">
            Stop-Doing List
          </h2>
          <div className="space-y-4">
            {plan.stopDoing.map((item) => {
              const isEditing = editingId === item.id;
              return (
                <article
                  key={item.id}
                  className="bg-white border border-stone-200 rounded-md p-5 space-y-3"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-medium text-[#991B1B]">Stop Doing</span>
                    <StatusBadge status={item.status} />
                  </div>

                  {isEditing ? (
                    <div className="space-y-2">
                      <input
                        type="text"
                        aria-label="Habit to stop"
                        value={item.habit}
                        onChange={(e) => updateStop(item.id, { habit: e.target.value })}
                        className="w-full px-3 py-1.5 text-sm font-semibold border border-stone-300 rounded"
                      />
                      <textarea
                        rows={2}
                        aria-label="Why stop"
                        value={item.whyStop}
                        onChange={(e) => updateStop(item.id, { whyStop: e.target.value })}
                        className="w-full px-3 py-1.5 text-xs border border-stone-300 rounded"
                      />
                    </div>
                  ) : (
                    <>
                      <h3 className="text-sm font-semibold text-stone-950">{item.habit}</h3>
                      <p className="text-xs text-stone-700 leading-relaxed">{item.whyStop}</p>
                      {item.status === 'thin_evidence' && (
                        <ThinEvidenceCallout reason={item.thinEvidenceReason} />
                      )}
                      {item.adjustmentNote && (
                        <AdjustmentDiffView
                          before={item.previousClaim}
                          after={item.whyStop}
                          note={item.adjustmentNote}
                        />
                      )}
                    </>
                  )}

                  <div className="pt-3 border-t border-stone-100 flex items-center justify-between gap-2">
                    <CitationList
                      ids={item.evidence_ids}
                      onInspect={(id, groupIds) => onInspectEvidence(id, groupIds, item.habit)}
                    />
                    <button
                      type="button"
                      onClick={() => setEditingId(isEditing ? null : item.id)}
                      aria-label={isEditing ? 'Save stop-doing item' : 'Edit stop-doing item'}
                      className="p-1.5 text-stone-500 hover:text-stone-950 rounded"
                    >
                      {isEditing ? <Check className="w-3.5 h-3.5" /> : <Edit3 className="w-3.5 h-3.5" />}
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        </div>
      </section>

      {/* Risk Mitigations & Explicit Assumptions */}
      <section className="grid grid-cols-1 lg:grid-cols-2 gap-8">
        <div className="space-y-4">
          <h2 className="font-serif text-xl font-semibold text-stone-950 pb-2 border-b border-stone-200">
            Risk Mitigations
          </h2>
          <div className="space-y-4">
            {plan.riskMitigations.map((r) => {
              const isEditing = editingId === r.id;
              return (
                <article
                  key={r.id}
                  className="bg-white border border-stone-200 rounded-md p-5 space-y-2.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-medium text-stone-500">Known Failure Mode</span>
                    <StatusBadge status={r.status} />
                  </div>
                  {isEditing ? (
                    <div className="space-y-2">
                      <input
                        type="text"
                        aria-label="Risk description"
                        value={r.risk}
                        onChange={(e) => updateRisk(r.id, { risk: e.target.value })}
                        className="w-full px-3 py-1.5 text-sm font-semibold border border-stone-300 rounded"
                      />
                      <textarea
                        rows={2}
                        aria-label="Mitigation"
                        value={r.mitigation}
                        onChange={(e) => updateRisk(r.id, { mitigation: e.target.value })}
                        className="w-full px-3 py-1.5 text-xs border border-stone-300 rounded"
                      />
                    </div>
                  ) : (
                    <>
                      <h3 className="text-sm font-semibold text-stone-950">{r.risk}</h3>
                      <p className="text-xs text-stone-700 leading-relaxed">
                        <strong>Guardrail:</strong> {r.mitigation}
                      </p>
                      {r.status === 'thin_evidence' && (
                        <ThinEvidenceCallout reason={r.thinEvidenceReason} />
                      )}
                      {r.adjustmentNote && (
                        <AdjustmentDiffView
                          before={r.previousClaim}
                          after={r.mitigation}
                          note={r.adjustmentNote}
                        />
                      )}
                    </>
                  )}
                  <div className="pt-2 border-t border-stone-100 flex items-center justify-between gap-2">
                    <CitationList
                      ids={r.evidence_ids}
                      onInspect={(id, groupIds) => onInspectEvidence(id, groupIds, r.risk)}
                    />
                    <button
                      type="button"
                      onClick={() => setEditingId(isEditing ? null : r.id)}
                      aria-label={isEditing ? 'Save risk mitigation' : 'Edit risk mitigation'}
                      className="p-1.5 text-stone-500 hover:text-stone-950 rounded"
                    >
                      {isEditing ? <Check className="w-3.5 h-3.5" /> : <Edit3 className="w-3.5 h-3.5" />}
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        </div>

        <div className="space-y-4">
          <h2 className="font-serif text-xl font-semibold text-stone-950 pb-2 border-b border-stone-200">
            Explicit Plan Assumptions
          </h2>
          <div className="space-y-4">
            {plan.assumptions.map((a) => {
              const isEditing = editingId === a.id;
              return (
                <article
                  key={a.id}
                  className="bg-white border border-stone-200 rounded-md p-5 space-y-2.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-medium text-stone-500">Testable Bet Assumption</span>
                    <StatusBadge status={a.status} />
                  </div>
                  {isEditing ? (
                    <div className="space-y-2">
                      <input
                        type="text"
                        aria-label="Assumption"
                        value={a.assumption}
                        onChange={(e) => updateAssumption(a.id, { assumption: e.target.value })}
                        className="w-full px-3 py-1.5 text-sm font-semibold border border-stone-300 rounded"
                      />
                      <textarea
                        rows={2}
                        aria-label="Verification check"
                        value={a.verificationCheck}
                        onChange={(e) => updateAssumption(a.id, { verificationCheck: e.target.value })}
                        className="w-full px-3 py-1.5 text-xs border border-stone-300 rounded"
                      />
                    </div>
                  ) : (
                    <>
                      <h3 className="text-sm font-semibold text-stone-950">{a.assumption}</h3>
                      <p className="text-xs text-stone-700 leading-relaxed">
                        <strong>Check-in:</strong> {a.verificationCheck}
                      </p>
                      {a.status === 'thin_evidence' && (
                        <ThinEvidenceCallout reason={a.thinEvidenceReason} />
                      )}
                      {a.adjustmentNote && (
                        <AdjustmentDiffView
                          before={a.previousClaim}
                          after={a.verificationCheck}
                          note={a.adjustmentNote}
                        />
                      )}
                    </>
                  )}
                  <div className="pt-2 border-t border-stone-100 flex items-center justify-between gap-2">
                    <CitationList
                      ids={a.evidence_ids}
                      onInspect={(id, groupIds) => onInspectEvidence(id, groupIds, a.assumption)}
                    />
                    <button
                      type="button"
                      onClick={() => setEditingId(isEditing ? null : a.id)}
                      aria-label={isEditing ? 'Save assumption' : 'Edit assumption'}
                      className="p-1.5 text-stone-500 hover:text-stone-950 rounded"
                    >
                      {isEditing ? <Check className="w-3.5 h-3.5" /> : <Edit3 className="w-3.5 h-3.5" />}
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        </div>
      </section>
    </div>
  );
}
