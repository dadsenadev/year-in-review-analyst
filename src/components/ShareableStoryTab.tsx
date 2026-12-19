import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Copy,
  Download,
  RefreshCw,
  ShieldCheck,
  SlidersHorizontal,
} from 'lucide-react';
import type { AnalystAdjustment, EvidenceChunk, ShareableStory } from '../types/review';
import { partitionPrivacyChunks, sanitizeShareableStory } from '../lib/evidenceValidation';
import { auditStoryPrivacy, filterPublicAdjustmentsForStory } from '../lib/privacyAudit';
import {
  exportStoryAsHtml,
  exportStoryAsMarkdown,
  triggerFileDownload,
} from '../lib/exporters';
import type { ChallengeTarget } from './ChallengeModal';
import {
  AdjustmentCascadeBanner,
  AdjustmentDiffView,
  CitationList,
  InlineErrorBanner,
  PrivateBadge,
  StatusBadge,
  ThinEvidenceCallout,
} from './EditorialBadges';
import { PrivacyVerificationDrawer } from './PrivacyVerificationDrawer';

interface ShareableStoryTabProps {
  reviewYear: number;
  chunks: EvidenceChunk[];
  story: ShareableStory | null;
  adjustments?: AnalystAdjustment[];
  isGenerating: boolean;
  error: string | null;
  groundingNotice?: string | null;
  onGenerateStory: () => void;
  onDismissError: () => void;
  onInspectEvidence: (id: string, groupIds?: string[], claimContext?: string) => void;
  onChallenge?: (target: ChallengeTarget) => void;
}

export function ShareableStoryTab({
  reviewYear,
  chunks,
  story,
  adjustments = [],
  isGenerating,
  error,
  groundingNotice,
  onGenerateStory,
  onDismissError,
  onInspectEvidence,
  onChallenge,
}: ShareableStoryTabProps) {
  const [activeSlideIdx, setActiveSlideIdx] = useState(0);
  const [showRedacted, setShowRedacted] = useState(false);
  const [verificationDrawerOpen, setVerificationDrawerOpen] = useState(false);
  const [copiedMode, setCopiedMode] = useState<'md' | 'html' | null>(null);

  const { publicChunks, privateChunks } = useMemo(
    () => partitionPrivacyChunks(chunks),
    [chunks]
  );
  const safePublicAdjustments = useMemo(
    () => filterPublicAdjustmentsForStory(adjustments, chunks),
    [adjustments, chunks]
  );

  // Defense-in-depth: strictly sanitize story right before rendering cards and exporting
  const safeStory = useMemo(
    () => (story ? sanitizeShareableStory(story, chunks) : null),
    [story, chunks]
  );

  const exportedMarkdown = useMemo(
    () => (safeStory ? exportStoryAsMarkdown(safeStory, chunks) : ''),
    [safeStory, chunks]
  );

  const exportedHtml = useMemo(
    () => (safeStory ? exportStoryAsHtml(safeStory, chunks) : ''),
    [safeStory, chunks]
  );

  const privacyAuditReport = useMemo(
    () =>
      auditStoryPrivacy({
        story: safeStory,
        chunks,
        markdownOutput: exportedMarkdown,
        htmlOutput: exportedHtml,
      }),
    [safeStory, chunks, exportedMarkdown, exportedHtml]
  );

  const safeSlideIndex =
    safeStory && safeStory.slides.length > 0
      ? Math.min(activeSlideIdx, safeStory.slides.length - 1)
      : 0;
  const activeSlide = safeStory?.slides[safeSlideIndex] ?? null;

  const handleCopy = async (mode: 'md' | 'html') => {
    if (!safeStory) return;
    const text = mode === 'md' ? exportedMarkdown : exportedHtml;
    try {
      await navigator.clipboard.writeText(text);
      setCopiedMode(mode);
      setTimeout(() => setCopiedMode(null), 2000);
    } catch {
      // Fallback download if clipboard blocked in sandbox
      triggerFileDownload(
        mode === 'md' ? `year-in-review-${reviewYear}.md` : `year-in-review-${reviewYear}.html`,
        text,
        mode === 'md' ? 'text/markdown;charset=utf-8' : 'text/html;charset=utf-8'
      );
    }
  };

  return (
    <div className="space-y-8">
      {error && (
        <InlineErrorBanner
          message={error}
          onRetry={onGenerateStory}
          onDismiss={onDismissError}
          retryLabel="Retry Story Generation"
        />
      )}

      {groundingNotice && (
        <div className="px-4 py-3 bg-[#FFFBEB] border border-[#FDE68A] rounded-md text-xs text-[#92400E] flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span>{groundingNotice}</span>
        </div>
      )}

      <AdjustmentCascadeBanner surface="story" adjustments={safePublicAdjustments} />

      {/* Header */}
      <section className="flex flex-col lg:flex-row lg:items-end justify-between gap-6 pb-6 border-b border-stone-200">
        <div className="max-w-2xl">
          <p className="text-xs font-medium text-stone-500">
            Step 05 · Privacy-Audited Public Artifact
          </p>
          <h1 className="mt-1.5 font-serif text-3xl sm:text-4xl font-semibold text-stone-950">
            Privacy-Safe Shareable Story
          </h1>
          <p className="mt-2 text-sm text-stone-600 leading-relaxed">
            Every record marked Private is stripped client-side before sending context to Gemini and re-audited before rendering. Export as a clean Markdown essay or self-contained HTML deck.
          </p>
        </div>

        <button
          type="button"
          onClick={onGenerateStory}
          disabled={isGenerating || publicChunks.length === 0}
          className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-medium text-white bg-[#1E3A8A] rounded-md hover:bg-[#1E40AF] disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
        >
          <RefreshCw className={`w-4 h-4 ${isGenerating ? 'animate-spin' : ''}`} aria-hidden="true" />
          {isGenerating ? 'Drafting Safe Story…' : 'Generate Story with Gemini'}
        </button>
      </section>

      {/* Privacy Audit Banner */}
      <section
        aria-label="Privacy Audit Banner"
        className="bg-white border border-stone-200 rounded-md overflow-hidden"
      >
        <div className="p-5 sm:p-6 flex flex-col lg:flex-row lg:items-center justify-between gap-6">
          <div className="flex items-start gap-3">
            <ShieldCheck
              className={`w-5 h-5 mt-0.5 shrink-0 ${
                privacyAuditReport.passed ? 'text-[#14532D]' : 'text-[#991B1B]'
              }`}
              aria-hidden="true"
            />
            <div>
              <h2 className="text-sm font-semibold text-stone-950">
                {privacyAuditReport.passed
                  ? 'Privacy Audit Verified — Zero Private Excerpts or Titles in Output'
                  : `Privacy Audit Warning — ${privacyAuditReport.leaks.length} Potential Leak(s) Detected`}
              </h2>
              <p className="mt-1 text-xs text-stone-600">
                Private records are excluded before Gemini prompt construction, before rendering cards, and before Markdown/HTML export.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-4 shrink-0">
            <dl className="flex items-center gap-6 text-xs">
              <div>
                <dt className="text-stone-500">Total</dt>
                <dd className="font-mono text-lg font-semibold tabular-nums text-stone-950">
                  {privacyAuditReport.totalCount}
                </dd>
              </div>
              <div>
                <dt className="text-stone-500">Included</dt>
                <dd className="font-mono text-lg font-semibold tabular-nums text-[#14532D]">
                  {privacyAuditReport.includedCount}
                </dd>
              </div>
              <div>
                <dt className="text-stone-500">Redacted</dt>
                <dd className="font-mono text-lg font-semibold tabular-nums text-[#991B1B]">
                  {privacyAuditReport.redactedCount}
                </dd>
              </div>
            </dl>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setVerificationDrawerOpen(true)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-[#14532D] bg-[#F0FDF4] border border-[#BBF7D0] rounded-md hover:bg-[#DCFCE7] transition-colors whitespace-nowrap"
              >
                <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
                Verification Drawer
              </button>
              <button
                type="button"
                aria-expanded={showRedacted}
                onClick={() => setShowRedacted((prev) => !prev)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-stone-800 bg-[#FAF9F7] border border-stone-300 rounded-md hover:bg-stone-100 transition-colors whitespace-nowrap"
              >
                Redacted ({privateChunks.length})
                {showRedacted ? (
                  <ChevronUp className="w-3.5 h-3.5" aria-hidden="true" />
                ) : (
                  <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" />
                )}
              </button>
            </div>
          </div>
        </div>

        {/* Expandable Excluded Private Items Audit List */}
        {showRedacted && (
          <div className="px-6 py-5 bg-[#FEF2F2]/50 border-t border-[#FECACA] space-y-3">
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-semibold text-[#991B1B]">
                Excluded Private Items (Strictly Stripped Before Gemini &amp; Export)
              </p>
              <PrivateBadge />
            </div>

            {privateChunks.length === 0 ? (
              <p className="text-xs text-stone-600">
                No items are currently marked Private. Mark sensitive records in Sources &amp; Privacy to exclude them here.
              </p>
            ) : (
              <ul className="divide-y divide-[#FECACA] bg-white border border-[#FECACA] rounded-md">
                {privateChunks.map((item) => (
                  <li
                    key={item.id}
                    className="px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                  >
                    <div className="min-w-0">
                      <span className="font-mono font-semibold text-[#991B1B] mr-2">
                        {item.id}
                      </span>
                      <span className="font-medium text-stone-900">{item.title}</span>
                      <p className="text-stone-500 font-mono mt-0.5">
                        {item.timestamp} · {item.sourceFile}
                      </p>
                    </div>
                    <span className="text-[11px] font-mono text-[#991B1B] whitespace-nowrap">
                      Excluded from prompt &amp; deck
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </section>

      {/* Story Deck Preview & Export Controls */}
      {safeStory && activeSlide ? (
        <section className="space-y-6">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div>
              <h2 className="font-serif text-xl font-semibold text-stone-950">{safeStory.title}</h2>
              <p className="text-xs text-stone-600 mt-0.5">{safeStory.audienceNote}</p>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => void handleCopy('md')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-stone-800 bg-white border border-stone-300 rounded-md hover:bg-stone-50 whitespace-nowrap"
              >
                {copiedMode === 'md' ? (
                  <Check className="w-3.5 h-3.5 text-[#14532D]" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
                {copiedMode === 'md' ? 'Copied Markdown' : 'Copy Markdown'}
              </button>
              <button
                type="button"
                onClick={() => void handleCopy('html')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-stone-800 bg-white border border-stone-300 rounded-md hover:bg-stone-50 whitespace-nowrap"
              >
                {copiedMode === 'html' ? (
                  <Check className="w-3.5 h-3.5 text-[#14532D]" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
                {copiedMode === 'html' ? 'Copied HTML' : 'Copy HTML'}
              </button>
              <button
                type="button"
                onClick={() =>
                  triggerFileDownload(
                    `year-in-review-${reviewYear}.md`,
                    exportedMarkdown,
                    'text/markdown;charset=utf-8'
                  )
                }
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-stone-800 bg-white border border-stone-300 rounded-md hover:bg-stone-50 whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5" aria-hidden="true" />
                .md
              </button>
              <button
                type="button"
                onClick={() =>
                  triggerFileDownload(
                    `year-in-review-${reviewYear}.html`,
                    exportedHtml,
                    'text/html;charset=utf-8'
                  )
                }
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-stone-800 bg-white border border-stone-300 rounded-md hover:bg-stone-50 whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5" aria-hidden="true" />
                .html
              </button>
            </div>
          </div>

          {/* Interactive Slide Viewer */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
            {/* Active Editorial Slide Card */}
            <article className="lg:col-span-8 bg-white border border-stone-200 rounded-md p-8 sm:p-10 flex flex-col justify-between min-h-[380px]">
              <div className="space-y-5">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-stone-500 pb-4 border-b border-stone-200">
                  <span className="font-mono">
                    Slide {String(safeSlideIndex + 1).padStart(2, '0')} /{' '}
                    {String(safeStory.slides.length).padStart(2, '0')} · {activeSlide.kicker}
                  </span>
                  <div className="flex items-center gap-2.5">
                    {activeSlide.keyStat && (
                      <span className="font-mono font-semibold text-[#1E3A8A] tabular-nums">
                        {activeSlide.keyStat}
                      </span>
                    )}
                    <StatusBadge
                      status={
                        activeSlide.status ??
                        (activeSlide.evidence_ids.length > 0 ? 'evidence_backed' : 'thin_evidence')
                      }
                    />
                  </div>
                </div>

                <h3 className="font-serif text-2xl sm:text-3xl font-semibold text-stone-950 leading-tight">
                  {activeSlide.headline}
                </h3>

                <p className="text-base leading-relaxed text-stone-700 max-w-prose">
                  {activeSlide.body}
                </p>

                {activeSlide.status === 'thin_evidence' && (
                  <ThinEvidenceCallout reason={activeSlide.thinEvidenceReason} />
                )}

                {activeSlide.adjustmentNote && (
                  <AdjustmentDiffView
                    before={activeSlide.previousClaim}
                    after={activeSlide.body}
                    note={activeSlide.adjustmentNote}
                  />
                )}
              </div>

              <div className="mt-8 pt-4 border-t border-stone-200 flex flex-wrap items-center justify-between gap-4">
                <CitationList
                  ids={activeSlide.evidence_ids}
                  onInspect={(id, groupIds) =>
                    onInspectEvidence(id, groupIds, activeSlide.headline)
                  }
                />

                <div className="flex items-center gap-2">
                  {onChallenge && (
                    <button
                      type="button"
                      onClick={() =>
                        onChallenge({
                          targetId: activeSlide.id,
                          targetTitle: activeSlide.headline,
                          targetSection: 'story',
                          originalClaim: activeSlide.body,
                        })
                      }
                      className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-stone-700 bg-[#FAF9F7] border border-stone-300 rounded hover:bg-stone-100 transition-colors whitespace-nowrap"
                    >
                      <SlidersHorizontal className="w-3.5 h-3.5" aria-hidden="true" />
                      Challenge / Reshape
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={safeSlideIndex === 0}
                    onClick={() => setActiveSlideIdx((i) => Math.max(0, i - 1))}
                    aria-label="Previous slide"
                    className="p-2 text-stone-700 bg-[#FAF9F7] border border-stone-300 rounded hover:bg-stone-100 disabled:opacity-40"
                  >
                    <ChevronLeft className="w-4 h-4" aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    disabled={safeSlideIndex >= safeStory.slides.length - 1}
                    onClick={() =>
                      setActiveSlideIdx((i) => Math.min(safeStory.slides.length - 1, i + 1))
                    }
                    aria-label="Next slide"
                    className="p-2 text-stone-700 bg-[#FAF9F7] border border-stone-300 rounded hover:bg-stone-100 disabled:opacity-40"
                  >
                    <ChevronRight className="w-4 h-4" aria-hidden="true" />
                  </button>
                </div>
              </div>
            </article>

            {/* Slide Outline Switcher */}
            <aside className="lg:col-span-4 bg-white border border-stone-200 rounded-md p-4 space-y-2">
              <p className="px-2 py-1 text-xs font-medium text-stone-500">
                Deck Outline ({safeStory.slides.length} Slides)
              </p>
              {safeStory.slides.map((slide, idx) => {
                const isActive = idx === safeSlideIndex;
                return (
                  <button
                    key={slide.id}
                    type="button"
                    onClick={() => setActiveSlideIdx(idx)}
                    className={`w-full text-left p-3 rounded-md border transition-colors ${
                      isActive
                        ? 'bg-[#EFF6FF] border-[#1E3A8A] text-stone-950'
                        : 'bg-[#FAF9F7] border-stone-200 hover:border-stone-400 text-stone-700'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 text-[11px] font-mono text-stone-500">
                      <span>{String(idx + 1).padStart(2, '0')} · {slide.kicker}</span>
                      {slide.status === 'adjusted' && (
                        <span className="px-1.5 py-0.5 text-[10px] font-sans font-medium text-[#1E3A8A] bg-[#EFF6FF] border border-[#BFDBFE] rounded">
                          Adjusted by You
                        </span>
                      )}
                    </div>
                    <p className="mt-1 text-xs font-semibold text-stone-900 line-clamp-2">
                      {slide.headline}
                    </p>
                  </button>
                );
              })}
            </aside>
          </div>
        </section>
      ) : (
        <div className="bg-white border border-stone-200 rounded-md p-10 text-center">
          <p className="text-sm text-stone-600">
            Click <strong>Generate Story with Gemini</strong> to create a privacy-safe narrative from your {publicChunks.length} public artifact(s).
          </p>
        </div>
      )}

      <PrivacyVerificationDrawer
        open={verificationDrawerOpen}
        report={privacyAuditReport}
        onClose={() => setVerificationDrawerOpen(false)}
      />
    </div>
  );
}
