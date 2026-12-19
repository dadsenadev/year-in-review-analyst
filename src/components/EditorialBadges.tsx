import {
  AlertTriangle,
  CheckCircle2,
  FileSearch,
  GitCompareArrows,
  RefreshCw,
  ShieldOff,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import type { AdjustmentDiffEntry, ClaimStatus } from '../types/review';

export function StatusBadge({ status }: { status: ClaimStatus }) {
  if (status === 'adjusted') {
    return (
      <span className="inline-flex items-center gap-1.5 px-2 py-0.5 text-xs font-medium text-[#1E3A8A] bg-[#EFF6FF] border border-[#BFDBFE] rounded whitespace-nowrap shrink-0">
        <SlidersHorizontal className="w-3 h-3" aria-hidden="true" />
        Adjusted by You
      </span>
    );
  }
  if (status === 'thin_evidence') {
    return (
      <span className="inline-flex items-center gap-1.5 px-2 py-0.5 text-xs font-medium text-[#92400E] bg-[#FFFBEB] border border-[#FDE68A] rounded whitespace-nowrap shrink-0">
        <AlertTriangle className="w-3 h-3" aria-hidden="true" />
        Thin Evidence
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 px-2 py-0.5 text-xs font-medium text-[#14532D] bg-[#F0FDF4] border border-[#BBF7D0] rounded whitespace-nowrap shrink-0">
      <CheckCircle2 className="w-3 h-3" aria-hidden="true" />
      Evidence-Backed
    </span>
  );
}

export function PrivateBadge() {
  return (
    <span className="inline-flex items-center gap-1.5 px-2 py-0.5 text-xs font-medium text-[#991B1B] bg-[#FEF2F2] border border-[#FECACA] rounded whitespace-nowrap shrink-0">
      <ShieldOff className="w-3 h-3" aria-hidden="true" />
      Private / Redacted
    </span>
  );
}

interface CitationListProps {
  ids: string[];
  onInspect: (id: string, groupIds?: string[]) => void;
}

export function CitationList({ ids, onInspect }: CitationListProps) {
  if (!ids || ids.length === 0) {
    return (
      <span className="text-xs font-mono text-[#92400E]">
        No verified source citations
      </span>
    );
  }
  return (
    <div className="flex flex-wrap items-center gap-1.5" aria-label="Cited evidence IDs">
      {ids.map((id) => (
        <button
          key={id}
          type="button"
          onClick={() => onInspect(id, ids)}
          aria-label={`Inspect evidence ${id}`}
          className="inline-flex items-center gap-1 px-2 py-0.5 text-xs font-mono font-medium text-[#1E3A8A] bg-stone-100 hover:bg-[#1E3A8A] hover:text-white border border-stone-200 hover:border-[#1E3A8A] rounded transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1E3A8A]"
        >
          <FileSearch className="w-3 h-3" aria-hidden="true" />
          {id}
        </button>
      ))}
    </div>
  );
}

interface InlineErrorBannerProps {
  message: string;
  onRetry?: () => void;
  onDismiss?: () => void;
  retryLabel?: string;
}

export function InlineErrorBanner({
  message,
  onRetry,
  onDismiss,
  retryLabel = 'Retry',
}: InlineErrorBannerProps) {
  return (
    <div
      role="alert"
      className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-4 py-3 bg-[#FEF2F2] border border-[#FECACA] rounded-md text-sm text-[#991B1B]"
    >
      <div className="flex items-start gap-2.5">
        <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" aria-hidden="true" />
        <span>{message}</span>
      </div>
      <div className="flex items-center gap-2 shrink-0">
        {onRetry && (
          <button
            type="button"
            onClick={onRetry}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#991B1B] bg-white border border-[#FCA5A5] rounded hover:bg-[#FEE2E2] transition-colors whitespace-nowrap"
          >
            <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
            {retryLabel}
          </button>
        )}
        {onDismiss && (
          <button
            type="button"
            onClick={onDismiss}
            aria-label="Dismiss error message"
            className="p-1.5 text-[#991B1B] hover:bg-[#FEE2E2] rounded transition-colors"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        )}
      </div>
    </div>
  );
}

interface AdjustmentDiffViewProps {
  before?: string;
  after: string;
  note?: string;
  timestamp?: string;
}

export function AdjustmentDiffView({ before, after, note, timestamp }: AdjustmentDiffViewProps) {
  return (
    <div className="rounded-md border border-[#BFDBFE] bg-[#EFF6FF]/60 overflow-hidden text-xs">
      <div className="px-3 py-1.5 bg-[#EFF6FF] border-b border-[#BFDBFE] flex items-center justify-between gap-2 text-[#1E3A8A]">
        <span className="inline-flex items-center gap-1.5 font-semibold">
          <GitCompareArrows className="w-3.5 h-3.5" aria-hidden="true" />
          What Changed
        </span>
        {timestamp && (
          <span className="font-mono text-[11px] opacity-80 tabular-nums">
            {new Date(timestamp).toLocaleString('en-US', {
              month: 'short',
              day: 'numeric',
              hour: 'numeric',
              minute: '2-digit',
            })}
          </span>
        )}
      </div>
      <div className="p-3 space-y-2">
        {before && before !== after && (
          <div className="px-2.5 py-1.5 rounded bg-[#FEF2F2]/80 border border-[#FECACA]/80 text-[#7F1D1D] leading-relaxed">
            <span className="font-mono font-semibold mr-1.5">− Previous:</span>
            <span className="line-through opacity-85">{before}</span>
          </div>
        )}
        <div className="px-2.5 py-1.5 rounded bg-white border border-[#BFDBFE] text-stone-900 leading-relaxed">
          <span className="font-mono font-semibold text-[#1E3A8A] mr-1.5">+ Updated:</span>
          <span>{after}</span>
        </div>
        {note && (
          <p className="text-[11px] text-[#1E3A8A] leading-relaxed">
            <strong>Override &amp; Rationale:</strong> {note}
          </p>
        )}
      </div>
    </div>
  );
}

const SURFACE_LABELS: Record<AdjustmentDiffEntry['surface'], string> = {
  overview: 'Year Overview',
  plan: 'Next-Year Plan',
  story: 'Shareable Story',
  chat: 'Ask & Challenge',
};

export function CrossSurfaceDiffList({ diffs }: { diffs: AdjustmentDiffEntry[] }) {
  if (!diffs || diffs.length === 0) return null;
  return (
    <div className="mt-2.5 space-y-2">
      <p className="text-[11px] font-medium text-stone-500 flex items-center gap-1.5">
        <GitCompareArrows className="w-3 h-3 text-[#1E3A8A]" aria-hidden="true" />
        Propagated Diffs Across Workspace ({diffs.length})
      </p>
      <ul className="space-y-2">
        {diffs.map((diff, idx) => (
          <li
            key={`${diff.surface}-${diff.itemId}-${idx}`}
            className="p-2.5 rounded border border-stone-200 bg-[#FAF9F7] space-y-1.5 text-xs"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-semibold text-stone-900">{diff.itemTitle}</span>
              <span className="px-1.5 py-0.5 text-[10px] font-mono font-medium text-[#1E3A8A] bg-[#EFF6FF] border border-[#BFDBFE] rounded">
                {SURFACE_LABELS[diff.surface]}
              </span>
            </div>
            <p className="text-[11px] text-[#7F1D1D] bg-[#FEF2F2]/75 px-2 py-1 rounded line-clamp-2">
              <span className="font-mono font-semibold mr-1">−</span>
              <span className="line-through opacity-85">{diff.before}</span>
            </p>
            <p className="text-[11px] text-stone-900 bg-white border border-[#BFDBFE] px-2 py-1 rounded line-clamp-2">
              <span className="font-mono font-semibold text-[#1E3A8A] mr-1">+</span>
              {diff.after}
            </p>
          </li>
        ))}
      </ul>
    </div>
  );
}
