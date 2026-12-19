import {
  AlertTriangle,
  CheckCircle2,
  FileSearch,
  RefreshCw,
  ShieldOff,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import type { ClaimStatus } from '../types/review';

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
