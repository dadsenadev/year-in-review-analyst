import { useEffect, useState } from 'react';
import type {
  AnalystAdjustment,
  ChatMessage,
  DatasetId,
  EvidenceChunk,
  NextYearPlan,
  TabId,
  WorkspaceState,
} from './types/review';
import { SAMPLE_DATASETS } from './data/sampleDatasets';
import {
  applyDateRangePrivacy,
  extractCitedIdsFromText,
  sanitizeShareableStory,
  validateNextYearPlan,
  validateYearAnalysis,
} from './lib/evidenceValidation';
import {
  runNextYearPlanApi,
  runShareableStoryApi,
  runYearAnalysisApi,
  streamAnalystChatApi,
} from './lib/geminiClient';
import { TopNav } from './components/TopNav';
import { SourcesPrivacyTab } from './components/SourcesPrivacyTab';
import { YearOverviewTab } from './components/YearOverviewTab';
import { AskChallengeTab } from './components/AskChallengeTab';
import { NextYearPlanTab } from './components/NextYearPlanTab';
import { ShareableStoryTab } from './components/ShareableStoryTab';
import { EvidenceDrawer } from './components/EvidenceDrawer';
import { ChallengeModal, type ChallengeTarget } from './components/ChallengeModal';

const STORAGE_KEY = 'year_in_review_analyst_workspace_v1';

function createInitialWorkspace(datasetKey: Exclude<DatasetId, 'custom'> = 'solo-builder'): WorkspaceState {
  const bundle = SAMPLE_DATASETS[datasetKey];
  return {
    datasetId: bundle.id,
    datasetLabel: bundle.label,
    reviewYear: bundle.reviewYear,
    chunks: bundle.chunks.map((c) => ({ ...c })),
    adjustments: [],
    analysis: bundle.initialAnalysis,
    plan: bundle.initialPlan,
    story: sanitizeShareableStory(bundle.initialStory, bundle.chunks),
    chatMessages: [],
  };
}

function loadSavedWorkspace(): WorkspaceState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return createInitialWorkspace('solo-builder');
    const parsed = JSON.parse(raw) as Partial<WorkspaceState> | null;
    if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.chunks)) {
      return createInitialWorkspace('solo-builder');
    }

    const fallback = createInitialWorkspace('solo-builder');
    const chunks = parsed.chunks.filter(
      (c): c is EvidenceChunk =>
        Boolean(c) &&
        typeof c === 'object' &&
        typeof c.id === 'string' &&
        typeof c.title === 'string' &&
        typeof c.excerpt === 'string'
    );
    const adjustments = Array.isArray(parsed.adjustments) ? parsed.adjustments : [];

    // Recover cleanly if a previous tab reload happened mid-chat-stream
    const chatMessages = Array.isArray(parsed.chatMessages)
      ? parsed.chatMessages
          .filter(
            (m): m is ChatMessage =>
              Boolean(m) &&
              typeof m === 'object' &&
              typeof m.id === 'string' &&
              (m.role === 'user' || m.role === 'assistant') &&
              typeof m.content === 'string' &&
              !(m.isStreaming && m.content.trim().length === 0)
          )
          .map((m) =>
            m.isStreaming
              ? {
                  ...m,
                  isStreaming: false,
                  citedIds: extractCitedIdsFromText(m.content, chunks),
                }
              : m
          )
      : [];

    const datasetId: DatasetId =
      parsed.datasetId === 'solo-builder' ||
      parsed.datasetId === 'engineering-team' ||
      parsed.datasetId === 'custom'
        ? parsed.datasetId
        : fallback.datasetId;

    return {
      datasetId,
      datasetLabel:
        typeof parsed.datasetLabel === 'string' && parsed.datasetLabel.trim()
          ? parsed.datasetLabel
          : fallback.datasetLabel,
      reviewYear:
        typeof parsed.reviewYear === 'number' && Number.isFinite(parsed.reviewYear)
          ? parsed.reviewYear
          : fallback.reviewYear,
      chunks,
      adjustments,
      analysis:
        parsed.analysis && typeof parsed.analysis === 'object'
          ? validateYearAnalysis(parsed.analysis, chunks).analysis
          : null,
      plan:
        parsed.plan && typeof parsed.plan === 'object'
          ? validateNextYearPlan(parsed.plan, chunks)
          : null,
      story:
        parsed.story && typeof parsed.story === 'object'
          ? sanitizeShareableStory(parsed.story, chunks)
          : null,
      chatMessages,
    };
  } catch {
    return createInitialWorkspace('solo-builder');
  }
}

export default function App() {
  const [activeTab, setActiveTab] = useState<TabId>('sources');
  const [workspace, setWorkspace] = useState<WorkspaceState>(() => loadSavedWorkspace());

  // Drawer & Modal states
  const [inspectedId, setInspectedId] = useState<string | null>(null);
  const [inspectedGroupIds, setInspectedGroupIds] = useState<string[]>([]);
  const [challengeTarget, setChallengeTarget] = useState<ChallengeTarget | null>(null);

  // Per-workflow loading & error states (isolated so errors never break other tabs)
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [analysisError, setAnalysisError] = useState<string | null>(null);
  const [downgradedNotice, setDowngradedNotice] = useState<string | null>(null);

  const [isGeneratingPlan, setIsGeneratingPlan] = useState(false);
  const [planError, setPlanError] = useState<string | null>(null);

  const [isGeneratingStory, setIsGeneratingStory] = useState(false);
  const [storyError, setStoryError] = useState<string | null>(null);

  const [isStreamingChat, setIsStreamingChat] = useState(false);
  const [chatError, setChatError] = useState<string | null>(null);
  const [lastQuestion, setLastQuestion] = useState<string>('');

  // Persist workspace to localStorage
  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(workspace));
    } catch {
      // Ignore quota errors in restricted storage modes
    }
  }, [workspace]);

  const inspectedChunk = inspectedId
    ? workspace.chunks.find((c) => c.id === inspectedId) ?? null
    : null;

  const handleInspectEvidence = (id: string, groupIds?: string[]) => {
    setInspectedId(id);
    setInspectedGroupIds(groupIds && groupIds.length > 0 ? groupIds : [id]);
  };

  const handleLoadSample = (id: Exclude<DatasetId, 'custom'>) => {
    setAnalysisError(null);
    setPlanError(null);
    setStoryError(null);
    setChatError(null);
    setDowngradedNotice(null);
    setWorkspace(createInitialWorkspace(id));
  };

  const handleResetDemo = () => {
    localStorage.removeItem(STORAGE_KEY);
    setAnalysisError(null);
    setPlanError(null);
    setStoryError(null);
    setChatError(null);
    setDowngradedNotice(null);
    setInspectedId(null);
    setChallengeTarget(null);
    setWorkspace(createInitialWorkspace('solo-builder'));
    setActiveTab('sources');
  };

  const updateChunksWithAudit = (nextChunks: EvidenceChunk[], customLabel?: string) => {
    setWorkspace((prev) => ({
      ...prev,
      datasetId: customLabel ? 'custom' : prev.datasetId,
      datasetLabel: customLabel ?? prev.datasetLabel,
      chunks: nextChunks,
      analysis: prev.analysis ? validateYearAnalysis(prev.analysis, nextChunks).analysis : null,
      plan: prev.plan ? validateNextYearPlan(prev.plan, nextChunks) : null,
      story: prev.story ? sanitizeShareableStory(prev.story, nextChunks) : null,
    }));
  };

  const handleAddChunks = (newChunks: EvidenceChunk[]) => {
    const existingIds = new Set(workspace.chunks.map((c) => c.id));
    const deduped = newChunks.map((chunk, idx) =>
      existingIds.has(chunk.id) ? { ...chunk, id: `${chunk.id}-${idx + 1}` } : chunk
    );
    updateChunksWithAudit([...workspace.chunks, ...deduped], 'Custom & Uploaded Archive');
  };

  const handleToggleChunkPrivacy = (id: string) => {
    const updated = workspace.chunks.map((c) =>
      c.id === id ? { ...c, isPrivate: !c.isPrivate } : c
    );
    updateChunksWithAudit(updated);
  };

  const handleToggleFilePrivacy = (fileName: string, markPrivate: boolean) => {
    const updated = workspace.chunks.map((c) =>
      c.sourceFile === fileName ? { ...c, isPrivate: markPrivate } : c
    );
    updateChunksWithAudit(updated);
  };

  const handleApplyDateRangePrivacy = (start: string, end: string, markPrivate: boolean) => {
    const { updated } = applyDateRangePrivacy(workspace.chunks, start, end, markPrivate);
    updateChunksWithAudit(updated);
  };

  const handleDeleteChunk = (id: string) => {
    const updated = workspace.chunks.filter((c) => c.id !== id);
    if (inspectedId === id) setInspectedId(null);
    updateChunksWithAudit(updated);
  };

  const runAnalysisPass = async (overrideAdjustments?: AnalystAdjustment[]) => {
    const activeAdjustments = overrideAdjustments ?? workspace.adjustments;
    setIsAnalyzing(true);
    setAnalysisError(null);
    setDowngradedNotice(null);
    try {
      const { analysis, downgradedCount } = await runYearAnalysisApi({
        chunks: workspace.chunks,
        adjustments: activeAdjustments,
        reviewYear: workspace.reviewYear,
        datasetLabel: workspace.datasetLabel,
      });
      setWorkspace((prev) => ({ ...prev, analysis }));
      if (downgradedCount > 0) {
        setDowngradedNotice(
          `Citation guard downgraded ${downgradedCount} claim(s) missing valid uploaded EvidenceChunk IDs to Thin Evidence.`
        );
      }
      setActiveTab('overview');
    } catch (err) {
      setAnalysisError(
        err instanceof Error ? err.message : 'Unable to complete Gemini year analysis.'
      );
      setActiveTab('overview');
    } finally {
      setIsAnalyzing(false);
    }
  };

  const handleRegeneratePlan = async (capacityLevel: number) => {
    setIsGeneratingPlan(true);
    setPlanError(null);
    try {
      const nextPlan = await runNextYearPlanApi({
        chunks: workspace.chunks,
        analysis: workspace.analysis,
        adjustments: workspace.adjustments,
        capacityLevel,
        reviewYear: workspace.reviewYear,
        datasetLabel: workspace.datasetLabel,
      });
      setWorkspace((prev) => ({ ...prev, plan: nextPlan }));
    } catch (err) {
      setPlanError(
        err instanceof Error ? err.message : 'Unable to generate Next-Year Plan with Gemini.'
      );
    } finally {
      setIsGeneratingPlan(false);
    }
  };

  const handleGenerateStory = async () => {
    setIsGeneratingStory(true);
    setStoryError(null);
    try {
      const nextStory = await runShareableStoryApi({
        chunks: workspace.chunks,
        adjustments: workspace.adjustments,
        reviewYear: workspace.reviewYear,
        datasetLabel: workspace.datasetLabel,
      });
      setWorkspace((prev) => ({ ...prev, story: nextStory }));
    } catch (err) {
      setStoryError(
        err instanceof Error ? err.message : 'Unable to generate Shareable Story with Gemini.'
      );
    } finally {
      setIsGeneratingStory(false);
    }
  };

  const handleSendChat = async (question: string) => {
    setLastQuestion(question);
    setChatError(null);
    setIsStreamingChat(true);

    const userMsg: ChatMessage = {
      id: `msg-u-${Date.now()}`,
      role: 'user',
      content: question,
      citedIds: [],
      timestamp: new Date().toISOString(),
    };

    const assistantId = `msg-a-${Date.now() + 1}`;
    const placeholderAssistant: ChatMessage = {
      id: assistantId,
      role: 'assistant',
      content: '',
      citedIds: [],
      timestamp: new Date().toISOString(),
      isStreaming: true,
    };

    const historySnapshot = [...workspace.chatMessages];
    setWorkspace((prev) => ({
      ...prev,
      chatMessages: [...prev.chatMessages, userMsg, placeholderAssistant],
    }));

    try {
      const fullText = await streamAnalystChatApi({
        question,
        history: historySnapshot,
        chunks: workspace.chunks,
        adjustments: workspace.adjustments,
        reviewYear: workspace.reviewYear,
        onToken: (delta) => {
          setWorkspace((prev) => ({
            ...prev,
            chatMessages: prev.chatMessages.map((m) =>
              m.id === assistantId ? { ...m, content: m.content + delta } : m
            ),
          }));
        },
      });

      const citedIds = extractCitedIdsFromText(fullText, workspace.chunks);
      setWorkspace((prev) => ({
        ...prev,
        chatMessages: prev.chatMessages.map((m) =>
          m.id === assistantId
            ? { ...m, content: fullText, citedIds, isStreaming: false }
            : m
        ),
      }));
    } catch (err) {
      setChatError(
        err instanceof Error ? err.message : 'Chat stream interrupted while contacting Gemini.'
      );
      // Remove empty placeholder if nothing streamed, and finalize any partial message
      setWorkspace((prev) => ({
        ...prev,
        chatMessages: prev.chatMessages
          .filter((m) => !(m.id === assistantId && m.content.trim().length === 0))
          .map((m) =>
            m.id === assistantId
              ? {
                  ...m,
                  isStreaming: false,
                  citedIds: extractCitedIdsFromText(m.content, prev.chunks),
                }
              : m
          ),
      }));
    } finally {
      setIsStreamingChat(false);
    }
  };

  const handleSubmitChallenge = async (payload: {
    target: ChallengeTarget;
    userOverride: string;
    rationale: string;
    rerunAi: boolean;
  }) => {
    const newAdjustment: AnalystAdjustment = {
      id: `adj-${Date.now()}`,
      targetId: payload.target.targetId,
      targetTitle: payload.target.targetTitle,
      targetSection: payload.target.targetSection,
      originalClaim: payload.target.originalClaim,
      userOverride: payload.userOverride,
      rationale: payload.rationale,
      createdAt: new Date().toISOString(),
    };

    const nextAdjustments = [newAdjustment, ...workspace.adjustments];
    const noteText = `${payload.userOverride} (${payload.rationale})`;

    // Immediately annotate targeted card/reply with "Adjusted by You"
    setWorkspace((prev) => {
      const updatedAnalysis = prev.analysis
        ? {
            ...prev.analysis,
            executiveSynthesis:
              payload.target.targetSection === 'synthesis'
                ? {
                    ...prev.analysis.executiveSynthesis,
                    status: 'adjusted' as const,
                    adjustmentNote: noteText,
                  }
                : prev.analysis.executiveSynthesis,
            turningPoints: prev.analysis.turningPoints.map((tp) =>
              tp.id === payload.target.targetId
                ? { ...tp, status: 'adjusted' as const, adjustmentNote: noteText }
                : tp
            ),
            patterns: prev.analysis.patterns.map((pt) =>
              pt.id === payload.target.targetId
                ? { ...pt, status: 'adjusted' as const, adjustmentNote: noteText }
                : pt
            ),
            blindSpots: prev.analysis.blindSpots.map((bs) =>
              bs.id === payload.target.targetId
                ? { ...bs, status: 'adjusted' as const, adjustmentNote: noteText }
                : bs
            ),
          }
        : null;

      const updatedMessages = prev.chatMessages.map((m) =>
        m.id === payload.target.targetId
          ? { ...m, adjustmentId: newAdjustment.id, adjustmentNote: noteText }
          : m
      );

      return {
        ...prev,
        adjustments: nextAdjustments,
        analysis: updatedAnalysis,
        chatMessages: updatedMessages,
      };
    });

    setChallengeTarget(null);

    if (payload.rerunAi) {
      await runAnalysisPass(nextAdjustments);
    }
  };

  const handleDeleteAdjustment = (id: string) => {
    setWorkspace((prev) => ({
      ...prev,
      adjustments: prev.adjustments.filter((a) => a.id !== id),
    }));
  };

  const suggestedQuestions =
    workspace.datasetId !== 'custom'
      ? SAMPLE_DATASETS[workspace.datasetId].suggestedQuestions
      : [
          'Which months drained me most, and why?',
          'Where do my logs contradict my stated goals?',
          'What were my top 3 highest-leverage turning points?',
          'Which months lack sufficient evidence to evaluate?',
        ];

  return (
    <div className="min-h-screen flex flex-col bg-[#FAF9F7] text-[#141413]">
      <TopNav
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        onResetDemo={handleResetDemo}
      />

      <main className="flex-1 max-w-[1280px] w-full mx-auto px-4 sm:px-6 lg:px-8 py-8 sm:py-10">
        {activeTab === 'sources' && (
          <SourcesPrivacyTab
            datasetId={workspace.datasetId}
            datasetLabel={workspace.datasetLabel}
            chunks={workspace.chunks}
            onLoadSample={handleLoadSample}
            onAddChunks={handleAddChunks}
            onToggleChunkPrivacy={handleToggleChunkPrivacy}
            onToggleFilePrivacy={handleToggleFilePrivacy}
            onApplyDateRangePrivacy={handleApplyDateRangePrivacy}
            onDeleteChunk={handleDeleteChunk}
            onRunAnalysis={() => void runAnalysisPass()}
            isAnalyzing={isAnalyzing}
          />
        )}

        {activeTab === 'overview' && (
          <YearOverviewTab
            datasetLabel={workspace.datasetLabel}
            reviewYear={workspace.reviewYear}
            chunks={workspace.chunks}
            analysis={workspace.analysis}
            adjustments={workspace.adjustments}
            isAnalyzing={isAnalyzing}
            error={analysisError}
            downgradedNotice={downgradedNotice}
            onRunAnalysis={() => void runAnalysisPass()}
            onDismissError={() => setAnalysisError(null)}
            onInspectEvidence={handleInspectEvidence}
            onChallenge={setChallengeTarget}
            onDeleteAdjustment={handleDeleteAdjustment}
          />
        )}

        {activeTab === 'chat' && (
          <AskChallengeTab
            chunks={workspace.chunks}
            adjustments={workspace.adjustments}
            messages={workspace.chatMessages}
            suggestedQuestions={suggestedQuestions}
            isStreaming={isStreamingChat}
            error={chatError}
            onSendMessage={(q) => void handleSendChat(q)}
            onRetryLast={() => {
              if (lastQuestion) void handleSendChat(lastQuestion);
            }}
            onDismissError={() => setChatError(null)}
            onClearChat={() =>
              setWorkspace((prev) => ({ ...prev, chatMessages: [] }))
            }
            onInspectEvidence={handleInspectEvidence}
            onChallenge={setChallengeTarget}
            onDeleteAdjustment={handleDeleteAdjustment}
          />
        )}

        {activeTab === 'plan' && (
          <NextYearPlanTab
            datasetLabel={workspace.datasetLabel}
            reviewYear={workspace.reviewYear}
            plan={workspace.plan}
            isGenerating={isGeneratingPlan}
            error={planError}
            onUpdatePlan={(nextPlan: NextYearPlan) =>
              setWorkspace((prev) => ({ ...prev, plan: nextPlan }))
            }
            onRegeneratePlan={(cap) => void handleRegeneratePlan(cap)}
            onDismissError={() => setPlanError(null)}
            onInspectEvidence={handleInspectEvidence}
          />
        )}

        {activeTab === 'story' && (
          <ShareableStoryTab
            reviewYear={workspace.reviewYear}
            chunks={workspace.chunks}
            story={workspace.story}
            isGenerating={isGeneratingStory}
            error={storyError}
            onGenerateStory={() => void handleGenerateStory()}
            onDismissError={() => setStoryError(null)}
            onInspectEvidence={handleInspectEvidence}
          />
        )}
      </main>

      <footer className="border-t border-stone-200 bg-white">
        <div className="max-w-[1280px] mx-auto px-4 sm:px-6 lg:px-8 py-4 flex flex-col sm:flex-row items-center justify-between gap-2 text-xs text-stone-500">
          <span>Year-in-Review Analyst · Evidence-grounded reflection saved locally in your browser</span>
          <span className="font-mono tabular-nums">
            {workspace.chunks.length} artifacts · {workspace.chunks.filter((c) => c.isPrivate).length} private · {workspace.adjustments.length} overrides
          </span>
        </div>
      </footer>

      <EvidenceDrawer
        chunk={inspectedChunk}
        relatedIds={inspectedGroupIds}
        allChunks={workspace.chunks}
        onClose={() => setInspectedId(null)}
        onSelectId={(id) => setInspectedId(id)}
        onTogglePrivacy={handleToggleChunkPrivacy}
      />

      <ChallengeModal
        target={challengeTarget}
        onClose={() => setChallengeTarget(null)}
        onSubmit={(payload) => void handleSubmitChallenge(payload)}
        isSubmitting={isAnalyzing}
      />
    </div>
  );
}
