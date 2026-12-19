import { useCallback, useMemo, useRef } from 'react';
import { Calendar, ChevronLeft, ChevronRight, FileText, Lock, Unlock, X } from 'lucide-react';
import type { EvidenceChunk } from '../types/review';
import { useDialogFocusTrap } from '../lib/useDialogFocusTrap';
import { PrivateBadge } from './EditorialBadges';

interface EvidenceDrawerProps {
  chunk: EvidenceChunk | null;
  relatedIds: string[];
  allChunks: EvidenceChunk[];
  claimContext?: string | null;
  onClose: () => void;
  onSelectId: (id: string) => void;
  onTogglePrivacy: (id: string) => void;
}

export function EvidenceDrawer({
  chunk,
  relatedIds,
  allChunks,
  claimContext,
  onClose,
  onSelectId,
  onTogglePrivacy,
}: EvidenceDrawerProps) {
  const panelRef = useRef<HTMLDivElement | null>(null);
  const chunkMap = useMemo(() => {
    const map = new Map<string, EvidenceChunk>();
    for (const c of allChunks) map.set(c.id, c);
    return map;
  }, [allChunks]);
  const relatedChunks = useMemo(
    () =>
      chunk
        ? relatedIds
            .map((id) => chunkMap.get(id))
            .filter((c): c is EvidenceChunk => Boolean(c))
        : [],
    [chunk, relatedIds, chunkMap]
  );
  const currentIdx = chunk ? relatedChunks.findIndex((c) => c.id === chunk.id) : -1;

  const handleArrowStep = useCallback(
    (e: KeyboardEvent) => {
      if (relatedChunks.length <= 1 || currentIdx < 0) return;
      if (e.key === 'ArrowLeft' && currentIdx > 0) {
        e.preventDefault();
        onSelectId(relatedChunks[currentIdx - 1].id);
      } else if (e.key === 'ArrowRight' && currentIdx < relatedChunks.length - 1) {
        e.preventDefault();
        onSelectId(relatedChunks[currentIdx + 1].id);
      }
    },
    [relatedChunks, currentIdx, onSelectId]
  );

  useDialogFocusTrap(Boolean(chunk), panelRef, onClose, handleArrowStep);

  if (!chunk) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-stone-950/35 backdrop-blur-[1px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="evidence-drawer-title"
      onClick={onClose}
    >
      <div
        ref={panelRef}
        tabIndex={-1}
        className="w-full max-w-lg bg-white h-full border-l border-stone-200 flex flex-col overflow-hidden focus:outline-none"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-6 py-5 border-b border-stone-200 flex items-start justify-between gap-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2 text-xs font-mono text-stone-600">
              <span>Evidence Drawer</span>
              <span aria-hidden="true">·</span>
              <span className="font-semibold text-[#1E3A8A]">{chunk.id}</span>
              {relatedChunks.length > 1 && currentIdx >= 0 && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>
                    Receipt {currentIdx + 1} of {relatedChunks.length}
                  </span>
                </>
              )}
            </div>
            <h2
              id="evidence-drawer-title"
              className="mt-1 font-serif text-xl font-semibold text-stone-950 leading-snug"
            >
              {chunk.title}
            </h2>
            {claimContext && (
              <p className="mt-1.5 text-xs text-stone-600 line-clamp-2">
                Supporting: <strong className="text-stone-900">{claimContext}</strong>
              </p>
            )}
          </div>
          <div className="flex items-center gap-1 shrink-0">
            {relatedChunks.length > 1 && currentIdx >= 0 && (
              <>
                <button
                  type="button"
                  disabled={currentIdx <= 0}
                  onClick={() => onSelectId(relatedChunks[currentIdx - 1].id)}
                  aria-label="Previous cited evidence"
                  className="p-1.5 text-stone-600 hover:text-stone-950 hover:bg-stone-100 disabled:opacity-35 rounded-md transition-colors"
                >
                  <ChevronLeft className="w-4 h-4" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  disabled={currentIdx >= relatedChunks.length - 1}
                  onClick={() => onSelectId(relatedChunks[currentIdx + 1].id)}
                  aria-label="Next cited evidence"
                  className="p-1.5 text-stone-600 hover:text-stone-950 hover:bg-stone-100 disabled:opacity-35 rounded-md transition-colors"
                >
                  <ChevronRight className="w-4 h-4" aria-hidden="true" />
                </button>
              </>
            )}
            <button
              type="button"
              data-autofocus="true"
              onClick={onClose}
              aria-label="Close Evidence Drawer"
              className="p-2 text-stone-600 hover:text-stone-950 hover:bg-stone-100 rounded-md transition-colors"
            >
              <X className="w-5 h-5" aria-hidden="true" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-6 py-6 space-y-6">
          {/* Highlighted Source File & Timestamp Receipt */}
          <dl className="grid grid-cols-2 gap-y-4 gap-x-4 pb-6 border-b border-stone-200 text-sm">
            <div className="p-3 bg-[#EFF6FF]/60 border border-[#BFDBFE] rounded-md">
              <dt className="text-[11px] font-medium text-[#1E3A8A]">Source File</dt>
              <dd className="mt-1 font-mono text-xs font-semibold text-stone-950 flex items-center gap-1.5 break-all">
                <FileText className="w-3.5 h-3.5 text-[#1E3A8A] shrink-0" aria-hidden="true" />
                {chunk.sourceFile}
              </dd>
            </div>
            <div className="p-3 bg-[#EFF6FF]/60 border border-[#BFDBFE] rounded-md">
              <dt className="text-[11px] font-medium text-[#1E3A8A]">Timestamp</dt>
              <dd className="mt-1 font-mono text-xs font-semibold tabular-nums text-stone-950 flex items-center gap-1.5">
                <Calendar className="w-3.5 h-3.5 text-[#1E3A8A] shrink-0" aria-hidden="true" />
                <span>{chunk.timestamp}</span>
              </dd>
              {chunk.metadata?.missingDate && (
                <span className="mt-1 inline-block text-[10px] font-medium text-[#92400E] bg-[#FFFBEB] border border-[#FDE68A] px-1.5 py-0.5 rounded">
                  Date defaulted
                </span>
              )}
            </div>
            <div>
              <dt className="text-xs text-stone-500">Artifact Category</dt>
              <dd className="mt-1 text-xs font-medium text-stone-800 capitalize">
                {chunk.sourceType.replace('_', ' ')}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-stone-500">Shareability</dt>
              <dd className="mt-1">
                {chunk.isPrivate ? (
                  <PrivateBadge />
                ) : (
                  <span className="text-xs font-medium text-[#14532D]">Publicly Shareable</span>
                )}
              </dd>
            </div>
          </dl>

          {/* Highlighted Excerpt */}
          <div>
            <h3 className="text-xs font-semibold text-stone-500 mb-2.5">
              Highlighted Source Excerpt
            </h3>
            <div className="p-5 bg-[#FAF9F7] border border-stone-200 rounded-md">
              <p className="text-sm leading-relaxed text-stone-900 whitespace-pre-wrap">
                <mark className="bg-[#FEF3C7] text-stone-950 px-1 py-0.5 rounded-sm">
                  {chunk.excerpt}
                </mark>
              </p>
            </div>
          </div>

          {/* Normalized Metadata */}
          {chunk.metadata && Object.keys(chunk.metadata).length > 0 && (
            <div>
              <h3 className="text-xs font-semibold text-stone-500 mb-2.5">
                Normalized Metadata
              </h3>
              <dl className="grid grid-cols-2 gap-2 text-xs bg-[#FAF9F7] border border-stone-200 rounded-md p-3.5">
                {Object.entries(chunk.metadata)
                  .filter(([, val]) => val !== undefined && val !== null)
                  .map(([key, val]) => (
                    <div key={key} className="min-w-0">
                      <dt className="font-mono text-[11px] text-stone-500 truncate">{key}</dt>
                      <dd className="font-mono text-xs text-stone-900 truncate">
                        {Array.isArray(val) ? val.join(', ') : String(val)}
                      </dd>
                    </div>
                  ))}
              </dl>
            </div>
          )}

          {/* Privacy toggle right inside drawer */}
          <div className="p-4 bg-stone-50 border border-stone-200 rounded-md flex items-center justify-between gap-4">
            <div>
              <p className="text-sm font-medium text-stone-900">
                {chunk.isPrivate ? 'Excluded from Shareable Story' : 'Included in Shareable Story'}
              </p>
              <p className="text-xs text-stone-600 mt-0.5">
                Private records remain usable in your private analysis but are stripped before story generation.
              </p>
            </div>
            <button
              type="button"
              onClick={() => onTogglePrivacy(chunk.id)}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-white border border-stone-300 rounded-md hover:bg-stone-100 text-stone-900 transition-colors whitespace-nowrap shrink-0"
            >
              {chunk.isPrivate ? (
                <>
                  <Unlock className="w-3.5 h-3.5" aria-hidden="true" />
                  Mark Public
                </>
              ) : (
                <>
                  <Lock className="w-3.5 h-3.5" aria-hidden="true" />
                  Mark Private
                </>
              )}
            </button>
          </div>

          {/* Related citations from same claim */}
          {relatedChunks.length > 1 && (
            <div className="pt-4 border-t border-stone-200">
              <h3 className="text-xs font-semibold text-stone-500 mb-2.5">
                Other Sources Cited on This Claim ({relatedChunks.length})
              </h3>
              <div className="space-y-2">
                {relatedChunks.map((rel) => {
                  const isCurrent = rel.id === chunk.id;
                  return (
                    <button
                      key={rel.id}
                      type="button"
                      onClick={() => onSelectId(rel.id)}
                      className={`w-full text-left px-3.5 py-2.5 rounded-md border transition-colors ${
                        isCurrent
                          ? 'bg-[#EFF6FF] border-[#BFDBFE] text-stone-950'
                          : 'bg-white border-stone-200 hover:bg-stone-50 text-stone-700'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="font-mono font-medium text-[#1E3A8A]">{rel.id}</span>
                        <span className="font-mono tabular-nums text-stone-500">{rel.timestamp}</span>
                      </div>
                      <p className="text-xs font-medium text-stone-900 mt-1 truncate">{rel.title}</p>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
