import { useEffect, useRef, useState } from 'react';
import { SlidersHorizontal, X } from 'lucide-react';
import type { AnalystAdjustment } from '../types/review';
import { useDialogFocusTrap } from '../lib/useDialogFocusTrap';

export interface ChallengeTarget {
  targetId: string;
  targetTitle: string;
  targetSection: AnalystAdjustment['targetSection'];
  originalClaim: string;
}

interface ChallengeModalProps {
  target: ChallengeTarget | null;
  onClose: () => void;
  onSubmit: (payload: {
    target: ChallengeTarget;
    userOverride: string;
    rationale: string;
    rerunAi: boolean;
  }) => void;
  isSubmitting: boolean;
}

export function ChallengeModal({
  target,
  onClose,
  onSubmit,
  isSubmitting,
}: ChallengeModalProps) {
  const [userOverride, setUserOverride] = useState('');
  const [rationale, setRationale] = useState('');
  const [rerunAi, setRerunAi] = useState(true);
  const [validationError, setValidationError] = useState<string | null>(null);
  const dialogRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setUserOverride('');
    setRationale('');
    setValidationError(null);
  }, [target?.targetId]);

  useDialogFocusTrap(Boolean(target), dialogRef, onClose);

  if (!target) return null;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!userOverride.trim()) {
      setValidationError('Enter how you want this finding reframed or re-weighted.');
      return;
    }
    setValidationError(null);
    onSubmit({
      target,
      userOverride: userOverride.trim(),
      rationale: rationale.trim() || 'User context override applied during review.',
      rerunAi,
    });
    setUserOverride('');
    setRationale('');
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-stone-950/40 backdrop-blur-[1px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="challenge-modal-title"
      onClick={onClose}
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        className="w-full max-w-xl bg-white border border-stone-200 rounded-lg overflow-hidden focus:outline-none"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-6 py-4 border-b border-stone-200 flex items-center justify-between gap-4">
          <div className="flex items-center gap-2">
            <SlidersHorizontal className="w-4 h-4 text-[#1E3A8A]" aria-hidden="true" />
            <h2
              id="challenge-modal-title"
              className="font-serif text-lg font-semibold text-stone-950"
            >
              Challenge &amp; Reshape Finding
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close challenge modal"
            className="p-1.5 text-stone-600 hover:text-stone-950 hover:bg-stone-100 rounded-md"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-5">
          <div className="p-4 bg-[#FAF9F7] border border-stone-200 rounded-md">
            <p className="text-xs font-medium text-stone-500">Original Analyst Finding</p>
            <p className="text-sm font-semibold text-stone-900 mt-1">{target.targetTitle}</p>
            <p className="text-xs text-stone-600 mt-1 leading-relaxed">{target.originalClaim}</p>
          </div>

          <div>
            <label
              htmlFor="challenge-override"
              className="block text-sm font-medium text-stone-900 mb-1.5"
            >
              Your Reframing or Re-Weighting
            </label>
            <div className="mb-2 flex flex-wrap gap-1.5">
              {[
                'Re-weight this high-drain period as intentional high-leverage shipping rather than burnout.',
                'Downgrade the impact of this event—it was a one-off anomaly, not a recurring pattern.',
                'Prioritize this constraint as a hard guardrail in next year’s quarterly plan.',
              ].map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => setUserOverride(preset)}
                  className="text-left px-2 py-1 text-[11px] text-[#1E3A8A] bg-[#EFF6FF] hover:bg-[#DBEAFE] border border-[#BFDBFE] rounded transition-colors"
                >
                  {preset.slice(0, 62)}…
                </button>
              ))}
            </div>
            <textarea
              id="challenge-override"
              data-autofocus="true"
              rows={3}
              value={userOverride}
              onChange={(e) => setUserOverride(e.target.value)}
              placeholder="e.g., Q3 wasn't burnout—I was shipping V2; re-weight that as high-leverage effort rather than a drain."
              className="w-full px-3.5 py-2.5 text-sm text-stone-900 bg-white border border-stone-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#1E3A8A]/20 focus:border-[#1E3A8A]"
            />
          </div>

          <div>
            <label
              htmlFor="challenge-rationale"
              className="block text-sm font-medium text-stone-900 mb-1.5"
            >
              Why / Context Missing from Logs (optional)
            </label>
            <input
              id="challenge-rationale"
              type="text"
              value={rationale}
              onChange={(e) => setRationale(e.target.value)}
              placeholder="e.g., Intentional 3-week launch push before taking recovery time in October."
              className="w-full px-3.5 py-2 text-sm text-stone-900 bg-white border border-stone-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#1E3A8A]/20 focus:border-[#1E3A8A]"
            />
          </div>

          <label className="flex items-start gap-2.5 text-xs text-stone-700 cursor-pointer">
            <input
              type="checkbox"
              checked={rerunAi}
              onChange={(e) => setRerunAi(e.target.checked)}
              className="mt-0.5 rounded border-stone-300 text-[#1E3A8A] focus:ring-[#1E3A8A]"
            />
            <span>
              Re-synthesize affected Year Overview summaries, Next-Year Plan items, and Shareable Story slides with Gemini (applies immediate local re-weighting right away and upgrades with live Gemini output).
            </span>
          </label>

          {validationError && (
            <p className="text-xs text-[#991B1B]" role="alert">
              {validationError}
            </p>
          )}

          <div className="flex items-center justify-end gap-3 pt-2 border-t border-stone-200">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-sm font-medium text-stone-700 bg-white border border-stone-300 rounded-md hover:bg-stone-50 transition-colors"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isSubmitting}
              className="px-4 py-2 text-sm font-medium text-white bg-[#1E3A8A] rounded-md hover:bg-[#1E40AF] disabled:opacity-50 transition-colors whitespace-nowrap"
            >
              {isSubmitting ? 'Applying Adjustment…' : 'Save Adjustment'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
