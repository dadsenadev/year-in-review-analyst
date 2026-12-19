import { Component, type ErrorInfo, type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import type {
  AnalystAdjustment,
  ChatMessage,
  DatasetId,
  EvidenceChunk,
  NextYearPlan,
  TabId,
  WorkspaceState,
} from './types/review';
import { DEFAULT_DATASET_ID, SAMPLE_DATASETS } from './data/sampleDatasets';
import { deduplicateEvidenceChunks } from './parsers';
import {
  applyLocalChallengeResynthesis,
  reconcileLiveResynthesis,
} from './lib/challengeResynthesis';
import { applyDateRangePrivacy } from './lib/evidenceValidation';
import {
  type GroundingVerificationReport,
  verifyChatMessageGrounding,
  verifyWorkspaceGrounding,
} from './lib/groundingVerifier';
import {
  clearGeminiClientCache,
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
import { InlineErrorBanner } from './components/EditorialBadges';

interface TabErrorBoundaryProps {
  tabKey: string;
  children: ReactNode;
}

interface TabErrorBoundaryState {
  errorMessage: string | null;
}

class TabErrorBoundary extends Component<TabErrorBoundaryProps, TabErrorBoundaryState> {
  state: TabErrorBoundaryState = { errorMessage: null };

  static getDerivedStateFromError(error: unknown): TabErrorBoundaryState {
    return {
      errorMessage:
        error instanceof Error
          ? error.message
          : 'An unexpected rendering error occurred in this section.',
    };
  }

  componentDidUpdate(prevProps: TabErrorBoundaryProps): void {
    if (prevProps.tabKey !== this.props.tabKey && this.state.errorMessage) {
      this.setState({ errorMessage: null });
    }
  }

  componentDidCatch(_error: Error, _info: ErrorInfo): void {
    // Isolated per tab so TopNav, other tabs, and localStorage stay intact
  }

  render(): ReactNode {
    if (this.state.errorMessage) {
      return (
        <InlineErrorBanner
          message={`Section error isolated (your saved workspace in localStorage is safe): ${this.state.errorMessage}`}
          retryLabel="Reload Section"
          onRetry={() => this.setState({ errorMessage: null })}
          onDismiss={() => this.setState({ errorMessage: null })}
        />
      );
    }
    return this.props.children;
  }
}

const STORAGE_KEY = 'year_in_review_analyst_workspace_v1';

function createInitialWorkspace(
  datasetKey: Exclude<DatasetId, 'custom'> = DEFAULT_DATASET_ID
): WorkspaceState {
  const bundle = SAMPLE_DATASETS[datasetKey];
  return verifyWorkspaceGrounding({
    datasetId: bundle.id,
    datasetLabel: bundle.label,
    reviewYear: bundle.reviewYear,
    chunks: bundle.chunks.map((c) => ({
      ...c,
      metadata: c.metadata ? { ...c.metadata } : undefined,
    })),
    adjustments: [],
    analysis: bundle.initialAnalysis,
    plan: bundle.initialPlan,
    story: bundle.initialStory,
    chatMessages: [],
  });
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
          .map((m) => (m.isStreaming ? { ...m, isStreaming: false } : m))
      : [];

    const datasetId: DatasetId =
      parsed.datasetId === 'solo-builder' ||
      parsed.datasetId === 'engineering-team' ||
      parsed.datasetId === 'custom'
        ? parsed.datasetId
        : fallback.datasetId;

    return verifyWorkspaceGrounding({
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
        parsed.analysis && typeof parsed.analysis === 'object' ? parsed.analysis : null,
      plan: parsed.plan && typeof parsed.plan === 'object' ? parsed.plan : null,
      story: parsed.story && typeof parsed.story === 'object' ? parsed.story : null,
      chatMessages,
    });
  } catch {
    return createInitialWorkspace('solo-builder');
  }
}

function formatGroundingNotice(
  surfaceLabel: string,
  report: GroundingVerificationReport
): string | null {
  const parts: string[] = [];
  if (report.strippedCitationIds.length > 0) {
    parts.push(
      `stripped ${report.strippedCitationIds.length} invalid evidenceId(s) (${report.strippedCitationIds
        .slice(0, 4)
        .join(', ')}${report.strippedCitationIds.length > 4 ? ', …' : ''})`
    );
  }
  if (report.downgradedClaimCount > 0) {
    parts.push(
      `downgraded ${report.downgradedClaimCount} unsupported ${surfaceLabel} claim(s) to Thin Evidence`
    );
  }
  if (parts.length === 0) return null;
  return `Grounding verifier ${parts.join(' and ')} before rendering.`;
}

export default function App() {
  const [activeTab, setActiveTab] = useState<TabId>('sources');
  const [workspace, setWorkspace] = useState<WorkspaceState>(() => loadSavedWorkspace());
  const [resetVersion, setResetVersion] = useState(0);
  const [resetNotice, setResetNotice] = useState<string | null>(null);

  // Track active in-flight AbortControllers + session generation to prevent stale async writes after Reset
  const activeControllersRef = useRef<Set<AbortController>>(new Set());
  const sessionGenerationRef = useRef(0);

  // Drawer & Modal states
  const [inspectedId, setInspectedId] = useState<string | null>(null);
  const [inspectedGroupIds, setInspectedGroupIds] = useState<string[]>([]);
  const [inspectedContext, setInspectedContext] = useState<string | null>(null);
  const [challengeTarget, setChallengeTarget] = useState<ChallengeTarget | null>(null);

  // Per-workflow loading, error & grounding notice states
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [analysisError, setAnalysisError] = useState<string | null>(null);
  const [downgradedNotice, setDowngradedNotice] = useState<string | null>(null);

  const [isGeneratingPlan, setIsGeneratingPlan] = useState(false);
  const [planError, setPlanError] = useState<string | null>(null);
  const [planGroundingNotice, setPlanGroundingNotice] = useState<string | null>(null);

  const [isGeneratingStory, setIsGeneratingStory] = useState(false);
  const [storyError, setStoryError] = useState<string | null>(null);
  const [storyGroundingNotice, setStoryGroundingNotice] = useState<string | null>(null);

  const [isStreamingChat, setIsStreamingChat] = useState(false);
  const [chatError, setChatError] = useState<string | null>(null);
  const [lastQuestion, setLastQuestion] = useState<string>('');

  // Strict pre-render grounding verification on every Gemini-backed surface
  const verifiedWorkspace = useMemo(() => verifyWorkspaceGrounding(workspace), [workspace]);

  // Persist verified workspace to localStorage
  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(verifiedWorkspace));
    } catch {
      // Ignore quota errors in restricted storage modes
    }
  }, [verifiedWorkspace]);

  // Auto-clear demo reset confirmation banner
  useEffect(() => {
    if (!resetNotice) return;
    const timer = window.setTimeout(() => setResetNotice(null), 4000);
    return () => window.clearTimeout(timer);
  }, [resetNotice]);

  // Abort any active streams on unmount
  useEffect(() => {
    const controllers = activeControllersRef.current;
    return () => {
      for (const ctrl of controllers) ctrl.abort();
      controllers.clear();
    };
  }, []);

  const createRequestController = () => {
    const controller = new AbortController();
    activeControllersRef.current.add(controller);
    const generation = sessionGenerationRef.current;
    const release = () => {
      activeControllersRef.current.delete(controller);
    };
    return { controller, generation, release };
  };

  const abortAllInFlight = () => {
    sessionGenerationRef.current += 1;
    for (const ctrl of activeControllersRef.current) {
      ctrl.abort();
    }
    activeControllersRef.current.clear();
    setIsAnalyzing(false);
    setIsGeneratingPlan(false);
    setIsGeneratingStory(false);
    setIsStreamingChat(false);
  };

  const inspectedChunk = inspectedId
    ? verifiedWorkspace.chunks.find((c) => c.id === inspectedId) ?? null
    : null;

  const handleInspectEvidence = (id: string, groupIds?: string[], claimContext?: string) => {
    setInspectedId(id);
    setInspectedGroupIds(groupIds && groupIds.length > 0 ? groupIds : [id]);
    setInspectedContext(claimContext ?? null);
  };

  const handleCloseEvidenceDrawer = () => {
    setInspectedId(null);
    setInspectedGroupIds([]);
    setInspectedContext(null);
  };

  const handleLoadSample = (id: Exclude<DatasetId, 'custom'>) => {
    abortAllInFlight();
    clearGeminiClientCache();
    setAnalysisError(null);
    setPlanError(null);
    setStoryError(null);
    setChatError(null);
    setDowngradedNotice(null);
    setPlanGroundingNotice(null);
    setStoryGroundingNotice(null);
    setLastQuestion('');
    handleCloseEvidenceDrawer();
    setChallengeTarget(null);
    setResetNotice(null);
    setWorkspace(createInitialWorkspace(id));
    setResetVersion((v) => v + 1);
  };

  const handleResetDemo = () => {
    abortAllInFlight();
    clearGeminiClientCache();
    try {
      localStorage.removeItem(STORAGE_KEY);
      sessionStorage.clear();
    } catch {
      // Ignore storage access errors in sandboxed frames
    }
    setAnalysisError(null);
    setPlanError(null);
    setStoryError(null);
    setChatError(null);
    setDowngradedNotice(null);
    setPlanGroundingNotice(null);
    setStoryGroundingNotice(null);
    setLastQuestion('');
    handleCloseEvidenceDrawer();
    setChallengeTarget(null);
    setWorkspace(createInitialWorkspace(DEFAULT_DATASET_ID));
    setActiveTab('sources');
    setResetVersion((v) => v + 1);
    setResetNotice('Demo data restored — cleared saved workspace state, overrides, and active drafts.');
  };

  const updateChunksWithAudit = (nextChunks: EvidenceChunk[], customLabel?: string) => {
    setWorkspace((prev) =>
      verifyWorkspaceGrounding({
        ...prev,
        datasetId: customLabel ? 'custom' : prev.datasetId,
        datasetLabel: customLabel ?? prev.datasetLabel,
        chunks: nextChunks,
      })
    );
  };

  const handleAddChunks = (newChunks: EvidenceChunk[]) => {
    const { uniqueChunks } = deduplicateEvidenceChunks(workspace.chunks, newChunks);
    if (uniqueChunks.length === 0) return;
    updateChunksWithAudit([...workspace.chunks, ...uniqueChunks], 'Custom & Uploaded Archive');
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
    if (inspectedId === id) handleCloseEvidenceDrawer();
    updateChunksWithAudit(updated);
  };

  const runAnalysisPass = async (overrideAdjustments?: AnalystAdjustment[]) => {
    const activeAdjustments = overrideAdjustments ?? workspace.adjustments;
    const { controller, generation, release } = createRequestController();
    setIsAnalyzing(true);
    setAnalysisError(null);
    setDowngradedNotice(null);
    try {
      const { analysis, report } = await runYearAnalysisApi({
        chunks: workspace.chunks,
        adjustments: activeAdjustments,
        reviewYear: workspace.reviewYear,
        datasetLabel: workspace.datasetLabel,
        signal: controller.signal,
      });
      if (generation !== sessionGenerationRef.current) return;
      setWorkspace((prev) => ({ ...prev, analysis }));
      const notice = formatGroundingNotice('overview', report);
      if (notice) setDowngradedNotice(notice);
      setActiveTab('overview');
    } catch (err) {
      if (generation !== sessionGenerationRef.current) return;
      setAnalysisError(
        err instanceof Error ? err.message : 'Unable to complete Gemini year analysis.'
      );
      setActiveTab('overview');
    } finally {
      release();
      if (generation === sessionGenerationRef.current) {
        setIsAnalyzing(false);
      }
    }
  };

  const handleRegeneratePlan = async (capacityLevel: number) => {
    const { controller, generation, release } = createRequestController();
    setIsGeneratingPlan(true);
    setPlanError(null);
    setPlanGroundingNotice(null);
    try {
      const { plan: nextPlan, report } = await runNextYearPlanApi({
        chunks: workspace.chunks,
        analysis: verifiedWorkspace.analysis,
        adjustments: workspace.adjustments,
        capacityLevel,
        reviewYear: workspace.reviewYear,
        datasetLabel: workspace.datasetLabel,
        signal: controller.signal,
      });
      if (generation !== sessionGenerationRef.current) return;
      setWorkspace((prev) => ({ ...prev, plan: nextPlan }));
      const notice = formatGroundingNotice('plan', report);
      if (notice) setPlanGroundingNotice(notice);
    } catch (err) {
      if (generation !== sessionGenerationRef.current) return;
      setPlanError(
        err instanceof Error ? err.message : 'Unable to generate Next-Year Plan with Gemini.'
      );
    } finally {
      release();
      if (generation === sessionGenerationRef.current) {
        setIsGeneratingPlan(false);
      }
    }
  };

  const handleGenerateStory = async () => {
    const { controller, generation, release } = createRequestController();
    setIsGeneratingStory(true);
    setStoryError(null);
    setStoryGroundingNotice(null);
    try {
      const { story: nextStory, report } = await runShareableStoryApi({
        chunks: workspace.chunks,
        adjustments: workspace.adjustments,
        reviewYear: workspace.reviewYear,
        datasetLabel: workspace.datasetLabel,
        signal: controller.signal,
      });
      if (generation !== sessionGenerationRef.current) return;
      setWorkspace((prev) => ({ ...prev, story: nextStory }));
      const notice = formatGroundingNotice('story slide', report);
      if (notice) setStoryGroundingNotice(notice);
    } catch (err) {
      if (generation !== sessionGenerationRef.current) return;
      setStoryError(
        err instanceof Error ? err.message : 'Unable to generate Shareable Story with Gemini.'
      );
    } finally {
      release();
      if (generation === sessionGenerationRef.current) {
        setIsGeneratingStory(false);
      }
    }
  };

  const handleSendChat = async (question: string) => {
    const { controller, generation, release } = createRequestController();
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

    const historySnapshot = [...verifiedWorkspace.chatMessages];
    const chunksSnapshot = workspace.chunks;

    setWorkspace((prev) => ({
      ...prev,
      chatMessages: [...prev.chatMessages, userMsg, placeholderAssistant],
    }));

    try {
      const fullText = await streamAnalystChatApi({
        question,
        history: historySnapshot,
        chunks: chunksSnapshot,
        adjustments: workspace.adjustments,
        reviewYear: workspace.reviewYear,
        signal: controller.signal,
        onToken: (delta) => {
          if (generation !== sessionGenerationRef.current) return;
          setWorkspace((prev) => ({
            ...prev,
            chatMessages: prev.chatMessages.map((m) =>
              m.id === assistantId ? { ...m, content: m.content + delta } : m
            ),
          }));
        },
      });

      if (generation !== sessionGenerationRef.current) return;

      setWorkspace((prev) => ({
        ...prev,
        chatMessages: prev.chatMessages.map((m) =>
          m.id === assistantId
            ? verifyChatMessageGrounding(
                { ...m, content: fullText, isStreaming: false },
                prev.chunks
              ).message
            : m
        ),
      }));
    } catch (err) {
      if (generation !== sessionGenerationRef.current) return;
      setChatError(
        err instanceof Error ? err.message : 'Chat stream interrupted while contacting Gemini.'
      );
      // Remove empty placeholder and strictly verify any partial streamed reply
      setWorkspace((prev) => ({
        ...prev,
        chatMessages: prev.chatMessages
          .filter((m) => !(m.id === assistantId && m.content.trim().length === 0))
          .map((m) =>
            m.id === assistantId
              ? verifyChatMessageGrounding({ ...m, isStreaming: false }, prev.chunks).message
              : m
          ),
      }));
    } finally {
      release();
      if (generation === sessionGenerationRef.current) {
        setIsStreamingChat(false);
      }
    }
  };

  const handleSubmitChallenge = async (payload: {
    target: ChallengeTarget;
    userOverride: string;
    rationale: string;
    rerunAi: boolean;
  }) => {
    const beforeWorkspace = verifiedWorkspace;
    const baseAdjustment: AnalystAdjustment = {
      id: `adj-${Date.now()}`,
      targetId: payload.target.targetId,
      targetTitle: payload.target.targetTitle,
      targetSection: payload.target.targetSection,
      originalClaim: payload.target.originalClaim,
      userOverride: payload.userOverride,
      rationale: payload.rationale,
      createdAt: new Date().toISOString(),
    };

    // Step 1: Immediate deterministic re-synthesis across Overview, Plan, and Story
    const localResult = applyLocalChallengeResynthesis(beforeWorkspace, baseAdjustment);
    setWorkspace(localResult.workspace);
    setChallengeTarget(null);

    if (!payload.rerunAi) {
      setResetNotice(
        `Adjustment saved and propagated across ${
          localResult.adjustment.affectedSurfaces?.join(', ') || 'workspace'
        } (${localResult.adjustment.diffs?.length ?? 0} diff(s)).`
      );
      return;
    }

    // Step 2: Live parallel Gemini re-synthesis across Year Overview, Next-Year Plan, and Shareable Story
    const { controller, generation, release } = createRequestController();
    const nextAdjustments = localResult.workspace.adjustments;
    const publicChunksCount = beforeWorkspace.chunks.filter((c) => !c.isPrivate).length;

    setIsAnalyzing(true);
    setIsGeneratingPlan(true);
    if (publicChunksCount > 0) setIsGeneratingStory(true);
    setAnalysisError(null);
    setPlanError(null);
    setStoryError(null);

    try {
      const [analysisOutcome, planOutcome, storyOutcome] = await Promise.allSettled([
        runYearAnalysisApi({
          chunks: beforeWorkspace.chunks,
          adjustments: nextAdjustments,
          reviewYear: beforeWorkspace.reviewYear,
          datasetLabel: beforeWorkspace.datasetLabel,
          signal: controller.signal,
        }),
        runNextYearPlanApi({
          chunks: beforeWorkspace.chunks,
          analysis: localResult.workspace.analysis,
          adjustments: nextAdjustments,
          capacityLevel: beforeWorkspace.plan?.capacityLevel ?? 65,
          reviewYear: beforeWorkspace.reviewYear,
          datasetLabel: beforeWorkspace.datasetLabel,
          signal: controller.signal,
        }),
        publicChunksCount > 0
          ? runShareableStoryApi({
              chunks: beforeWorkspace.chunks,
              adjustments: nextAdjustments,
              reviewYear: beforeWorkspace.reviewYear,
              datasetLabel: beforeWorkspace.datasetLabel,
              signal: controller.signal,
            })
          : Promise.resolve(null),
      ]);

      if (generation !== sessionGenerationRef.current) return;

      const liveAnalysis =
        analysisOutcome.status === 'fulfilled' ? analysisOutcome.value.analysis : null;
      const livePlan = planOutcome.status === 'fulfilled' ? planOutcome.value.plan : null;
      const liveStory =
        storyOutcome.status === 'fulfilled' && storyOutcome.value
          ? storyOutcome.value.story
          : null;

      if (analysisOutcome.status === 'fulfilled') {
        const notice = formatGroundingNotice('overview', analysisOutcome.value.report);
        if (notice) setDowngradedNotice(notice);
      } else if (!(analysisOutcome.reason instanceof Error && analysisOutcome.reason.name === 'AbortError')) {
        setAnalysisError(
          analysisOutcome.reason instanceof Error
            ? analysisOutcome.reason.message
            : 'Live Gemini analysis failed; kept your local override applied.'
        );
      }

      if (planOutcome.status === 'fulfilled') {
        const notice = formatGroundingNotice('plan', planOutcome.value.report);
        if (notice) setPlanGroundingNotice(notice);
      } else if (!(planOutcome.reason instanceof Error && planOutcome.reason.name === 'AbortError')) {
        setPlanError(
          planOutcome.reason instanceof Error
            ? planOutcome.reason.message
            : 'Live Gemini plan update failed; kept your local override applied.'
        );
      }

      if (storyOutcome.status === 'fulfilled' && storyOutcome.value) {
        const notice = formatGroundingNotice('story slide', storyOutcome.value.report);
        if (notice) setStoryGroundingNotice(notice);
      } else if (
        storyOutcome.status === 'rejected' &&
        !(storyOutcome.reason instanceof Error && storyOutcome.reason.name === 'AbortError')
      ) {
        setStoryError(
          storyOutcome.reason instanceof Error
            ? storyOutcome.reason.message
            : 'Live Gemini story update failed; kept your local override applied.'
        );
      }

      setWorkspace((current) =>
        reconcileLiveResynthesis({
          beforeWorkspace,
          currentWorkspace: current,
          adjustment: localResult.adjustment,
          liveAnalysis,
          livePlan,
          liveStory,
        }).workspace
      );

      const liveSurfaces = [
        liveAnalysis ? 'Year Overview' : null,
        livePlan ? 'Next-Year Plan' : null,
        liveStory ? 'Shareable Story' : null,
      ].filter(Boolean);

      if (liveSurfaces.length > 0) {
        setResetNotice(
          `Adjustment re-synthesized with Gemini across ${liveSurfaces.join(', ')}.`
        );
      } else {
        setResetNotice(
          'Adjustment applied locally across Year Overview, Next-Year Plan, and Shareable Story (live Gemini unavailable).'
        );
      }
    } finally {
      release();
      if (generation === sessionGenerationRef.current) {
        setIsAnalyzing(false);
        setIsGeneratingPlan(false);
        setIsGeneratingStory(false);
      }
    }
  };

  const handleDeleteAdjustment = (id: string) => {
    setWorkspace((prev) => ({
      ...prev,
      adjustments: prev.adjustments.filter((a) => a.id !== id),
    }));
  };

  const suggestedQuestions =
    verifiedWorkspace.datasetId !== 'custom'
      ? SAMPLE_DATASETS[verifiedWorkspace.datasetId].suggestedQuestions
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

      {resetNotice && (
        <div
          role="status"
          aria-live="polite"
          className="bg-[#EFF6FF] border-b border-[#BFDBFE] text-[#1E3A8A] text-xs"
        >
          <div className="max-w-[1280px] mx-auto px-4 sm:px-6 lg:px-8 py-2.5 flex items-center justify-between gap-3">
            <span>{resetNotice}</span>
            <button
              type="button"
              onClick={() => setResetNotice(null)}
              className="font-medium underline hover:no-underline shrink-0"
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      <main
        id="main-workspace"
        key={resetVersion}
        className="flex-1 max-w-[1280px] w-full mx-auto px-4 sm:px-6 lg:px-8 py-8 sm:py-10"
      >
        <div
          id={`tabpanel-${activeTab}`}
          role="tabpanel"
          aria-labelledby={`tab-${activeTab}`}
        >
          <TabErrorBoundary tabKey={`${activeTab}-${resetVersion}`}>
          {activeTab === 'sources' && (
            <SourcesPrivacyTab
              datasetId={verifiedWorkspace.datasetId}
              datasetLabel={verifiedWorkspace.datasetLabel}
              chunks={verifiedWorkspace.chunks}
              onLoadSample={handleLoadSample}
              onAddChunks={handleAddChunks}
              onToggleChunkPrivacy={handleToggleChunkPrivacy}
              onToggleFilePrivacy={handleToggleFilePrivacy}
              onApplyDateRangePrivacy={handleApplyDateRangePrivacy}
              onDeleteChunk={handleDeleteChunk}
              onInspectEvidence={handleInspectEvidence}
              onRunAnalysis={() => void runAnalysisPass()}
              isAnalyzing={isAnalyzing}
            />
          )}

          {activeTab === 'overview' && (
            <YearOverviewTab
              datasetLabel={verifiedWorkspace.datasetLabel}
              reviewYear={verifiedWorkspace.reviewYear}
              chunks={verifiedWorkspace.chunks}
              analysis={verifiedWorkspace.analysis}
              adjustments={verifiedWorkspace.adjustments}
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
              chunks={verifiedWorkspace.chunks}
              adjustments={verifiedWorkspace.adjustments}
              messages={verifiedWorkspace.chatMessages}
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
              datasetLabel={verifiedWorkspace.datasetLabel}
              reviewYear={verifiedWorkspace.reviewYear}
              plan={verifiedWorkspace.plan}
              adjustments={verifiedWorkspace.adjustments}
              isGenerating={isGeneratingPlan}
              error={planError}
              groundingNotice={planGroundingNotice}
              onUpdatePlan={(nextPlan: NextYearPlan) =>
                setWorkspace((prev) => ({ ...prev, plan: nextPlan }))
              }
              onRegeneratePlan={(cap) => void handleRegeneratePlan(cap)}
              onDismissError={() => setPlanError(null)}
              onInspectEvidence={handleInspectEvidence}
              onChallenge={setChallengeTarget}
            />
          )}

          {activeTab === 'story' && (
            <ShareableStoryTab
              reviewYear={verifiedWorkspace.reviewYear}
              chunks={verifiedWorkspace.chunks}
              story={verifiedWorkspace.story}
              adjustments={verifiedWorkspace.adjustments}
              isGenerating={isGeneratingStory}
              error={storyError}
              groundingNotice={storyGroundingNotice}
              onGenerateStory={() => void handleGenerateStory()}
              onDismissError={() => setStoryError(null)}
              onInspectEvidence={handleInspectEvidence}
              onChallenge={setChallengeTarget}
            />
          )}
          </TabErrorBoundary>
        </div>
      </main>

      <footer className="border-t border-stone-200 bg-white">
        <div className="max-w-[1280px] mx-auto px-4 sm:px-6 lg:px-8 py-4 flex flex-col sm:flex-row items-center justify-between gap-2 text-xs text-stone-500">
          <span>
            Year-in-Review Analyst · Evidence-grounded reflection saved locally in your browser
          </span>
          <span className="font-mono tabular-nums">
            {verifiedWorkspace.chunks.length} artifacts ·{' '}
            {verifiedWorkspace.chunks.filter((c) => c.isPrivate).length} private ·{' '}
            {verifiedWorkspace.adjustments.length} overrides
          </span>
        </div>
      </footer>

      <EvidenceDrawer
        chunk={inspectedChunk}
        relatedIds={inspectedGroupIds}
        allChunks={verifiedWorkspace.chunks}
        claimContext={inspectedContext}
        onClose={handleCloseEvidenceDrawer}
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
