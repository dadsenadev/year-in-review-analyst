import { useRef } from 'react';
import { AlertTriangle, CheckCircle2, ShieldCheck, X } from 'lucide-react';
import type { PrivacyAuditReport } from '../lib/privacyAudit';
import { useDialogFocusTrap } from '../lib/useDialogFocusTrap';
import { PrivateBadge } from './EditorialBadges';

interface PrivacyVerificationDrawerProps {
  open: boolean;
  report: PrivacyAuditReport;
  onClose: () => void;
}

export function PrivacyVerificationDrawer({
  open,
  report,
  onClose,
}: PrivacyVerificationDrawerProps) {
  const panelRef = useRef<HTMLDivElement | null>(null);
  useDialogFocusTrap(open, panelRef, onClose);

  if (!open) return null;

  const layers = [
    {
      label: 'Gemini Prompt Builder',
      detail: 'Private chunks (isPrivate === true) and private-referencing adjustments filtered before prompt construction.',
      ok: true,
    },
    {
      label: 'Rendered Story Cards',
      detail: 'Title, subtitle, slide headlines, bodies, notes, and citation arrays scanned for private IDs, titles, and excerpts.',
      ok: !report.leaks.some((l) => l.surface === 'rendered'),
    },
    {
      label: 'Markdown Export (.md)',
      detail: 'Re-sanitized and verified before Markdown serialization.',
      ok: !report.leaks.some((l) => l.surface === 'markdown'),
    },
    {
      label: 'HTML Export (.html)',
      detail: 'Re-sanitized, HTML-escaped, and verified before HTML serialization.',
      ok: !report.leaks.some((l) => l.surface === 'html'),
    },
  ];

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-stone-950/35 backdrop-blur-[1px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="privacy-drawer-title"
      onClick={onClose}
    >
      <div
        ref={panelRef}
        tabIndex={-1}
        className="w-full max-w-xl bg-white h-full border-l border-stone-200 flex flex-col overflow-hidden focus:outline-none"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-6 py-5 border-b border-stone-200 flex items-start justify-between gap-4">
          <div>
            <div className="flex items-center gap-2 text-xs font-mono text-stone-600">
              <ShieldCheck className="w-4 h-4 text-[#14532D]" aria-hidden="true" />
              <span>Privacy Verification Audit</span>
            </div>
            <h2
              id="privacy-drawer-title"
              className="mt-1 font-serif text-xl font-semibold text-stone-950"
            >
              {report.passed
                ? 'Zero Private Titles or Excerpts Detected'
                : `${report.leaks.length} Privacy Leak(s) Flagged`}
            </h2>
          </div>
          <button
            type="button"
            data-autofocus="true"
            onClick={onClose}
            aria-label="Close Privacy Verification Drawer"
            className="p-2 text-stone-600 hover:text-stone-950 hover:bg-stone-100 rounded-md transition-colors"
          >
            <X className="w-5 h-5" aria-hidden="true" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-6 py-6 space-y-6">
          {/* Status Summary */}
          <div
            className={`p-4 rounded-md border text-xs leading-relaxed ${
              report.passed
                ? 'bg-[#F0FDF4] border-[#BBF7D0] text-[#14532D]'
                : 'bg-[#FEF2F2] border-[#FECACA] text-[#991B1B]'
            }`}
          >
            <div className="flex items-start gap-2.5">
              {report.passed ? (
                <CheckCircle2 className="w-4 h-4 mt-0.5 shrink-0" aria-hidden="true" />
              ) : (
                <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" aria-hidden="true" />
              )}
              <div>
                <p className="font-semibold">
                  {report.passed
                    ? 'Verified Clean Across Prompt, Rendered Cards, Markdown, and HTML'
                    : 'Action Required: Review flagged leakage below'}
                </p>
                <p className="mt-1 opacity-90">
                  Checked all {report.redactedCount} redacted private item(s) against the rendered deck and both export formats.
                </p>
              </div>
            </div>
          </div>

          {/* Count Ledger */}
          <dl className="grid grid-cols-3 gap-3 text-center">
            <div className="p-3 bg-[#FAF9F7] border border-stone-200 rounded-md">
              <dt className="text-[11px] text-stone-500">Total Artifacts</dt>
              <dd className="mt-1 font-mono text-lg font-semibold tabular-nums text-stone-950">
                {report.totalCount}
              </dd>
            </div>
            <div className="p-3 bg-[#F0FDF4] border border-[#BBF7D0] rounded-md">
              <dt className="text-[11px] text-[#14532D]">Included (Public)</dt>
              <dd className="mt-1 font-mono text-lg font-semibold tabular-nums text-[#14532D]">
                {report.includedCount}
              </dd>
            </div>
            <div className="p-3 bg-[#FEF2F2] border border-[#FECACA] rounded-md">
              <dt className="text-[11px] text-[#991B1B]">Redacted (Private)</dt>
              <dd className="mt-1 font-mono text-lg font-semibold tabular-nums text-[#991B1B]">
                {report.redactedCount}
              </dd>
            </div>
          </dl>

          {/* 4-Stage Pipeline Check */}
          <div className="space-y-2.5">
            <h3 className="text-xs font-semibold text-stone-500">
              Enforcement Pipeline Checks
            </h3>
            <ul className="divide-y divide-stone-200 border border-stone-200 rounded-md bg-white">
              {layers.map((layer) => (
                <li key={layer.label} className="p-3.5 flex items-start gap-2.5 text-xs">
                  {layer.ok ? (
                    <CheckCircle2 className="w-4 h-4 text-[#14532D] mt-0.5 shrink-0" aria-hidden="true" />
                  ) : (
                    <AlertTriangle className="w-4 h-4 text-[#991B1B] mt-0.5 shrink-0" aria-hidden="true" />
                  )}
                  <div>
                    <p className="font-semibold text-stone-950">{layer.label}</p>
                    <p className="text-stone-600 mt-0.5 leading-relaxed">{layer.detail}</p>
                  </div>
                </li>
              ))}
            </ul>
          </div>

          {/* Per-Item Redaction Verification */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-xs font-semibold text-stone-500">
                Redacted Private Records ({report.itemResults.length})
              </h3>
              <PrivateBadge />
            </div>

            {report.itemResults.length === 0 ? (
              <p className="p-4 text-xs text-stone-600 bg-[#FAF9F7] border border-stone-200 rounded-md">
                No artifacts are currently marked Private. Toggle records private in Sources &amp; Privacy to verify redaction here.
              </p>
            ) : (
              <ul className="space-y-2.5">
                {report.itemResults.map((item) => (
                  <li
                    key={item.id}
                    className="p-3.5 bg-[#FAF9F7] border border-stone-200 rounded-md space-y-2 text-xs"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <span className="font-mono font-semibold text-[#991B1B] mr-2">
                          {item.id}
                        </span>
                        <span className="font-medium text-stone-900">{item.title}</span>
                        <p className="text-[11px] font-mono text-stone-500 mt-0.5">
                          {item.timestamp} · {item.sourceFile}
                        </p>
                      </div>
                      <span
                        className={`px-2 py-0.5 rounded font-mono text-[10px] font-semibold shrink-0 ${
                          item.verifiedClean
                            ? 'bg-[#F0FDF4] text-[#14532D] border border-[#BBF7D0]'
                            : 'bg-[#FEF2F2] text-[#991B1B] border border-[#FECACA]'
                        }`}
                      >
                        {item.verifiedClean ? '0 Leaks' : 'Leak Detected'}
                      </span>
                    </div>

                    <div className="flex flex-wrap gap-2 pt-1 border-t border-stone-200 text-[11px]">
                      <span className={item.idAbsent ? 'text-[#14532D]' : 'text-[#991B1B] font-semibold'}>
                        {item.idAbsent ? '✓ ID absent' : '✗ ID found'}
                      </span>
                      <span className={item.titleAbsent ? 'text-[#14532D]' : 'text-[#991B1B] font-semibold'}>
                        {item.titleAbsent ? '✓ Title absent' : '✗ Title found'}
                      </span>
                      <span className={item.excerptAbsent ? 'text-[#14532D]' : 'text-[#991B1B] font-semibold'}>
                        {item.excerptAbsent ? '✓ Excerpt absent' : '✗ Excerpt found'}
                      </span>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
