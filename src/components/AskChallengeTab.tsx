import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, FileSearch, MessageSquare, Send, SlidersHorizontal, Trash2 } from 'lucide-react';
import type { AnalystAdjustment, ChatMessage, EvidenceChunk } from '../types/review';
import type { ChallengeTarget } from './ChallengeModal';
import {
  AdjustmentDiffView,
  CitationList,
  InlineErrorBanner,
  StatusBadge,
  ThinEvidenceCallout,
} from './EditorialBadges';

interface AskChallengeTabProps {
  chunks: EvidenceChunk[];
  adjustments: AnalystAdjustment[];
  messages: ChatMessage[];
  suggestedQuestions: string[];
  isStreaming: boolean;
  error: string | null;
  onSendMessage: (question: string) => void;
  onRetryLast: () => void;
  onDismissError: () => void;
  onClearChat: () => void;
  onInspectEvidence: (id: string, groupIds?: string[], claimContext?: string) => void;
  onChallenge: (target: ChallengeTarget) => void;
  onDeleteAdjustment: (id: string) => void;
}

/** Splits text on [ev-...] or ev-... tokens and turns valid chunk IDs into clickable citation buttons using O(1) Map lookup */
const RenderGroundedText = memo(function RenderGroundedText({
  text,
  validIdMap,
  onInspect,
}: {
  text: string;
  validIdMap: Map<string, string>;
  onInspect: (id: string) => void;
}) {
  const normalized = text.replace(/^\s*\*\s+/gm, '• ');
  const parts = normalized.split(/(\[ev-[a-z0-9-]+\]|\bev-[a-z0-9-]+\b|\*\*[^*]+\*\*)/gi);
  return (
    <div className="space-y-2 text-sm leading-relaxed text-stone-800 whitespace-pre-wrap">
      {parts.map((part, idx) => {
        if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
          return (
            <strong key={idx} className="font-semibold text-stone-950">
              {part.slice(2, -2)}
            </strong>
          );
        }
        const cleaned = part.replace(/^\[|\]$/g, '');
        if (/^ev-[a-z0-9-]+$/i.test(cleaned)) {
          const matchedId = validIdMap.get(cleaned.toLowerCase());
          if (matchedId) {
            return (
              <button
                key={`${matchedId}-${idx}`}
                type="button"
                onClick={() => onInspect(matchedId)}
                className="inline-flex items-center px-1.5 py-0.5 mx-0.5 text-xs font-mono font-medium text-[#1E3A8A] bg-[#EFF6FF] hover:bg-[#1E3A8A] hover:text-white border border-[#BFDBFE] rounded transition-colors align-baseline"
              >
                {matchedId}
              </button>
            );
          }
        }
        return <span key={idx}>{part}</span>;
      })}
    </div>
  );
});

export function AskChallengeTab({
  chunks,
  adjustments,
  messages,
  suggestedQuestions,
  isStreaming,
  error,
  onSendMessage,
  onRetryLast,
  onDismissError,
  onClearChat,
  onInspectEvidence,
  onChallenge,
  onDeleteAdjustment,
}: AskChallengeTabProps) {
  const [input, setInput] = useState('');
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const validIdMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const c of chunks) map.set(c.id.toLowerCase(), c.id);
    return map;
  }, [chunks]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = input.trim();
    if (!trimmed || isStreaming) return;
    setInput('');
    onSendMessage(trimmed);
  };

  return (
    <div className="space-y-6">
      <section className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pb-6 border-b border-stone-200">
        <div>
          <p className="text-xs font-medium text-stone-500">
            Step 03 · Interactive Interrogation &amp; Reframing
          </p>
          <h1 className="mt-1.5 font-serif text-3xl sm:text-4xl font-semibold text-stone-950">
            Ask &amp; Challenge the Analyst
          </h1>
          <p className="mt-2 text-sm text-stone-600 max-w-2xl">
            Ask probing questions strictly grounded in your uploaded evidence. Click any cited ID to verify the original record, or challenge a reply to save a permanent override.
          </p>
        </div>

        {messages.length > 0 && (
          <button
            type="button"
            onClick={onClearChat}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-stone-700 bg-white border border-stone-300 rounded-md hover:bg-stone-50 whitespace-nowrap self-start sm:self-auto"
          >
            <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
            Clear Conversation
          </button>
        )}
      </section>

      {error && (
        <InlineErrorBanner
          message={error}
          onRetry={onRetryLast}
          onDismiss={onDismissError}
          retryLabel="Retry Question"
        />
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Main Chat Workspace */}
        <section className="lg:col-span-8 bg-white border border-stone-200 rounded-md flex flex-col min-h-[560px] max-h-[720px]">
          {/* Messages Scroll Region */}
          <div className="flex-1 overflow-y-auto p-6 space-y-6">
            {messages.length === 0 ? (
              <div className="py-8 max-w-xl mx-auto space-y-6">
                <div className="text-center space-y-2">
                  <MessageSquare className="w-7 h-7 text-stone-400 mx-auto" aria-hidden="true" />
                  <h2 className="font-serif text-xl font-semibold text-stone-950">
                    Interrogate Your Year with Real Receipts
                  </h2>
                  <p className="text-xs text-stone-600 leading-relaxed">
                    Every response streams live from Gemini grounded in your {chunks.length} uploaded records and {adjustments.length} user adjustment(s).
                  </p>
                </div>

                <div className="space-y-2">
                  <p className="text-xs font-medium text-stone-500">Suggested Questions</p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    {suggestedQuestions.map((q) => (
                      <button
                        key={q}
                        type="button"
                        disabled={isStreaming || chunks.length === 0}
                        onClick={() => onSendMessage(q)}
                        className="text-left p-3.5 text-xs font-medium text-stone-800 bg-[#FAF9F7] border border-stone-200 rounded-md hover:border-[#1E3A8A] hover:bg-[#EFF6FF]/50 transition-colors"
                      >
                        {q}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            ) : (
              messages.map((msg) => {
                const isUser = msg.role === 'user';
                return (
                  <article
                    key={msg.id}
                    className={`flex flex-col ${isUser ? 'items-end' : 'items-start'}`}
                  >
                    <div
                      className={`max-w-[92%] rounded-md p-4 ${
                        isUser
                          ? 'bg-stone-900 text-white'
                          : 'bg-[#FAF9F7] border border-stone-200 text-stone-900 w-full'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-3 mb-2 text-[11px]">
                        <span className={isUser ? 'text-stone-300 font-medium' : 'text-stone-500 font-medium'}>
                          {isUser ? 'You' : 'Year-in-Review Analyst'}
                        </span>
                        {!isUser && !msg.isStreaming && (
                          <StatusBadge
                            status={
                              msg.citedIds.length === 0
                                ? 'thin_evidence'
                                : msg.adjustmentId
                                ? 'adjusted'
                                : msg.groundingStatus ?? 'evidence_backed'
                            }
                          />
                        )}
                      </div>

                      {isUser ? (
                        <p className="text-sm leading-relaxed whitespace-pre-wrap">{msg.content}</p>
                      ) : (
                        <RenderGroundedText
                          text={msg.content || (msg.isStreaming ? 'Reviewing evidence…' : '')}
                          validIdMap={validIdMap}
                          onInspect={(id) =>
                            onInspectEvidence(id, msg.citedIds, 'Analyst Chat Reply')
                          }
                        />
                      )}

                      {!isUser && !msg.isStreaming && msg.citedIds.length === 0 && (
                        <div className="mt-3">
                          <ThinEvidenceCallout
                            reason={
                              msg.thinEvidenceReason ??
                              'Marked Thin Evidence: no verified EvidenceChunk IDs were cited in this reply.'
                            }
                          />
                        </div>
                      )}

                      {!isUser && !msg.isStreaming && msg.strippedCitationIds && msg.strippedCitationIds.length > 0 && msg.citedIds.length > 0 && (
                        <div className="mt-3 px-3 py-2 bg-[#FFFBEB] border border-[#FDE68A] rounded text-xs text-[#92400E] flex items-center gap-2">
                          <AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                          <span>
                            Grounding verifier stripped unverified citation ID(s):{' '}
                            <span className="font-mono">{msg.strippedCitationIds.join(', ')}</span>
                          </span>
                        </div>
                      )}

                      {!isUser && msg.adjustmentNote && (
                        <div className="mt-3">
                          <AdjustmentDiffView
                            before={msg.previousClaim}
                            after={msg.adjustmentNote}
                          />
                        </div>
                      )}

                      {!isUser && !msg.isStreaming && (
                        <div className="mt-4 pt-3 border-t border-stone-200 flex flex-wrap items-center justify-between gap-3">
                          <CitationList
                            ids={msg.citedIds}
                            onInspect={(id) =>
                              onInspectEvidence(id, msg.citedIds, 'Analyst Chat Reply')
                            }
                          />
                          <div className="flex items-center gap-2">
                            {msg.citedIds.length > 0 && (
                              <button
                                type="button"
                                onClick={() =>
                                  onInspectEvidence(
                                    msg.citedIds[0],
                                    msg.citedIds,
                                    'Analyst Chat Reply'
                                  )
                                }
                                className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium text-[#1E3A8A] bg-[#EFF6FF] border border-[#BFDBFE] rounded hover:bg-[#1E3A8A] hover:text-white transition-colors whitespace-nowrap"
                              >
                                <FileSearch className="w-3 h-3" aria-hidden="true" />
                                Evidence Drawer ({msg.citedIds.length})
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() =>
                                onChallenge({
                                  targetId: msg.id,
                                  targetTitle: 'Analyst Chat Reply',
                                  targetSection: 'chat',
                                  originalClaim: msg.content.slice(0, 260),
                                })
                              }
                              className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium text-stone-700 bg-white border border-stone-300 rounded hover:bg-stone-100 transition-colors whitespace-nowrap"
                            >
                              <SlidersHorizontal className="w-3 h-3" aria-hidden="true" />
                              Challenge / Reshape
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  </article>
                );
              })
            )}
            <div ref={bottomRef} />
          </div>

          {/* Input Composer */}
          <form
            onSubmit={handleSubmit}
            className="p-4 border-t border-stone-200 bg-[#FAF9F7] flex items-center gap-3"
          >
            <label htmlFor="analyst-chat-input" className="sr-only">
              Ask the Year-in-Review Analyst a question
            </label>
            <input
              id="analyst-chat-input"
              type="text"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              disabled={isStreaming || chunks.length === 0}
              placeholder="Ask e.g. Which months drained me most, and why?"
              className="flex-1 px-4 py-2.5 text-sm bg-white border border-stone-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#1E3A8A]/20 focus:border-[#1E3A8A]"
            />
            <button
              type="submit"
              disabled={isStreaming || !input.trim() || chunks.length === 0}
              className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-medium text-white bg-[#1E3A8A] rounded-md hover:bg-[#1E40AF] disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
            >
              <Send className="w-4 h-4" aria-hidden="true" />
              {isStreaming ? 'Streaming…' : 'Ask'}
            </button>
          </form>
        </section>

        {/* Grounding Context & Adjustments Rail */}
        <aside className="lg:col-span-4 space-y-6">
          <div className="bg-white border border-stone-200 rounded-md p-5 space-y-3">
            <h2 className="font-serif text-base font-semibold text-stone-950">
              Active Grounding Scope
            </h2>
            <dl className="grid grid-cols-2 gap-3 text-xs pt-2 border-t border-stone-200">
              <div>
                <dt className="text-stone-500">Total Artifacts</dt>
                <dd className="mt-0.5 font-mono text-base font-semibold tabular-nums text-stone-950">
                  {chunks.length}
                </dd>
              </div>
              <div>
                <dt className="text-stone-500">User Overrides</dt>
                <dd className="mt-0.5 font-mono text-base font-semibold tabular-nums text-[#1E3A8A]">
                  {adjustments.length}
                </dd>
              </div>
            </dl>
            <p className="text-xs text-stone-600 leading-relaxed">
              Private items are accessible during your personal Q&amp;A session so the analyst can give honest answers, while remaining strictly redacted from Shareable Story.
            </p>
          </div>

          <div className="bg-white border border-stone-200 rounded-md p-5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h2 className="font-serif text-base font-semibold text-stone-950">
                Saved Adjustments
              </h2>
              {adjustments.length > 0 && <StatusBadge status="adjusted" />}
            </div>

            {adjustments.length === 0 ? (
              <p className="text-xs text-stone-500 leading-relaxed">
                No overrides yet. Click <strong>Challenge / Reshape</strong> on any chat reply or overview card to re-weight how the analyst interprets a period.
              </p>
            ) : (
              <ul className="divide-y divide-stone-200">
                {adjustments.map((adj) => (
                  <li key={adj.id} className="py-3 first:pt-1 last:pb-0 flex items-start justify-between gap-2">
                    <div className="min-w-0 space-y-1">
                      <p className="text-xs font-semibold text-stone-900 truncate">
                        {adj.targetTitle}
                      </p>
                      <p className="text-xs text-[#1E3A8A] leading-snug">{adj.userOverride}</p>
                      <p className="text-[11px] text-stone-500 font-mono tabular-nums">
                        {new Date(adj.createdAt).toLocaleString('en-US', {
                          month: 'short',
                          day: 'numeric',
                          hour: 'numeric',
                          minute: '2-digit',
                        })}
                        {adj.diffs && adj.diffs.length > 0
                          ? ` · ${adj.diffs.length} diff${adj.diffs.length > 1 ? 's' : ''}`
                          : ''}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => onDeleteAdjustment(adj.id)}
                      aria-label={`Remove adjustment ${adj.targetTitle}`}
                      className="p-1 text-stone-400 hover:text-[#991B1B] rounded shrink-0"
                    >
                      <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </aside>
      </div>
    </div>
  );
}
