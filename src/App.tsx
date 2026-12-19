import {
  Component,
  type ErrorInfo,
  lazy,
  type ReactNode,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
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
  formatPromptBudgetNotice,
  type PromptBudgetMeta,
  runNextYearPlanApi,
  runShareableStoryApi,
  runYearAnalysisApi,
  streamAnalystChatApi,
} from './lib/geminiClient';
import {
  saveWorkspaceToStorage,
  WORKSPACE_STORAGE_KEY,
} from './lib/workspaceStorage';
import { TopNav } from './components/TopNav';
import { SourcesPrivacyTab } from './components/SourcesPrivacyTab';
import { EvidenceDrawer } from './components/EvidenceDrawer';
import { ChallengeModal, type ChallengeTarget } from './components/ChallengeModal';
import { InlineErrorBanner } from './components/EditorialBadges';

// Lazy-load secondary tabs (especially Recharts-heavy YearOverviewTab) to keep initial bundle lean
const YearOverviewTab = lazy(() =>
  import('./components/YearOverviewTab').then((m) => ({ default: m.YearOverviewTab }))
);
const AskChallengeTab = lazy(() =>
  import('./components/AskChallengeTab').then((m) => ({ default: m.AskChallengeTab }))
);
const NextYearPlanTab = lazy(() =>
  import('./components/NextYearPlanTab').then((m) => ({ default: m.NextYearPlanTab }))
);
const ShareableStoryTab = lazy(() =>
  import('./components/ShareableStoryTab').then((m) => ({ default: m.ShareableStoryTab }))
);

function TabLoadingFallback({ label }: { label: string }) {
  return (
    <div
      role="status"
      aria-live="polite"
      className="bg-white border border-stone-200 rounded-md p-10 text-center text-sm text-stone-600"
    >
      Loading {label}…
    </div>
  );
}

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
    const raw = localStorage.getItem(WORKSPACE_STORAGE_KEY);
    if (!raw) return createInitialWorkspace(DEFAULT_DATASET_ID);
    const parsed = JSON.parse(raw) as Partial<WorkspaceState> | null;
    if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.chunks)) {
      return createInitialWorkspace(DEFAULT_DATASET_ID);
    }

    const fallback = createInitialWorkspace(DEFAULT_DATASET_ID);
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
    return createInitialWorkspace(DEFAULT_DATASET_ID);
  }
}

function formatGroundingAndBudgetNotice(
  surfaceLabel: string,
  report: GroundingVerificationReport,
  promptMeta?: PromptBudgetMeta
): string | null {
  const messages: string[] = [];
  if (report.strippedCitationIds.length > 0 || report.downgradedClaimCount > 0) {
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
    messages.push(`Grounding verifier ${parts.join(' and ')} before rendering.`);
  }
  const budgetNote = formatPromptBudgetNotice(promptMeta);
  if (budgetNote) messages.push(budgetNote);
  return messages.length > 0 ? messages.join(' ') : null;
}

type WorkflowKey = 'analyze' | 'plan' | 'story' | 'chat' | 'challenge';

export default function App() {
  const [activeTab, setActiveTab] = useState<TabId>('sources');
  const [workspace, setWorkspace] = useState<WorkspaceState>(() => loadSavedWorkspace());
  const [resetVersion, setResetVersion] = useState(0);
  const [resetNotice, setResetNotice] = useState<string | null>(null);
  const [storageNotice, setStorageNotice] = useState<string | null>(null);

  // Per-workflow AbortControllers so rapid re-clicks abort stale calls cleanly
  const workflowControllersRef = useRef<Map<WorkflowKey, AbortController>>(new Map());
  const sessionGenerationRef = useRef(0);
  const latestWorkspaceRef = useRef<WorkspaceState>(workspace);

  // Drawer & Modal states
  const [inspectedId, setInspectedId] = useState<string | null>(null);
  const [inspectedGroupIds, setInspectedGroupIds] = useState<string[]>([]);
  const [inspectedContext, setInspectedContext] = useState<string | null>(null);
  const [challengeTarget, setChallengeTarget] = useState<ChallengeTarget | null>(null);

  // Per-workflow loading, error & grounding/budget notice states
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

  // Keep ref in sync for beforeunload/pagehide flush without re-binding listeners
  useEffect(() => {
    latestWorkspaceRef.current = verifiedWorkspace;
  }, [verifiedWorkspace]);

  // Memoized O(1) EvidenceChunk lookup Map & privacy counts (avoids repeated O(n) scans)
  const { chunkMap, privateCount } = useMemo(() => {
    const map = new Map<string, EvidenceChunk>();
    let priv = 0;
    for (const c of verifiedWorkspace.chunks) {
      map.set(c.id, c);
      if (c.isPrivate) priv += 1;
    }
    return { chunkMap: map, privateCount: priv };
  }, [verifiedWorkspace.chunks]);

  // Debounced compact localStorage persistence; skipped while actively streaming chat tokens
  useEffect(() => {
    if (isStreamingChat) return;
    const timer = window.setTimeout(() => {
      const result = saveWorkspaceToStorage(verifiedWorkspace);
      if (!result.saved && result.error) {
        setStorageNotice(result.error);
      } else if (result.compacted) {
        setStorageNotice(
          'Workspace storage was automatically compacted to stay within browser localStorage limits.'
        );
      }
    }, 350);
    return () => window.clearTimeout(timer);
  }, [verifiedWorkspace, isStreamingChat]);

  // Flush latest verified state immediately on page unload/hide so reloads never lose updates
  useEffect(() => {
    const flush = () => {
      saveWorkspaceToStorage(latestWorkspaceRef.current);
    };
    window.addEventListener('beforeunload', flush);
    window.addEventListener('pagehide', flush);
    return () => {
      window.removeEventListener('beforeunload', flush);
      window.removeEventListener('pagehide', flush);
    };
  }, []);

  // Auto-clear demo reset confirmation banner
  useEffect(() => {
    if (!resetNotice) return;
    const timer = window.setTimeout(() => setResetNotice(null), 4000);
    return () => window.clearTimeout(timer);
  }, [resetNotice]);

  // Abort any active requests on unmount
  useEffect(() => {
    const controllers = workflowControllersRef.current;
    return () => {
      for (const ctrl of controllers.values()) ctrl.abort();
      controllers.clear();
    };
  }, []);

  const createWorkflowController = useCallback((key: WorkflowKey) => {
    // Cancel any previous in-flight request for the exact same workflow to prevent stale pile-ups
    const prior = workflowControllersRef.current.get(key);
    if (prior) prior.abort();

    const controller = new AbortController();
    workflowControllersRef.current.set(key, controller);
    const generation = sessionGenerationRef.current;
    const release = () => {
      if (workflowControllersRef.current.get(key) === controller) {
        workflowControllersRef.current.delete(key);
      }
    };
    return { controller, generation, release };
  }, []);

  const abortAllInFlight = useCallback(() => {
    sessionGenerationRef.current += 1;
    for (const ctrl of workflowControllersRef.current.values()) {
      ctrl.abort();
    }
    workflowControllersRef.current.clear();
    setIsAnalyzing(false);
    setIsGeneratingPlan(false);
    setIsGeneratingStory(false);
    setIsStreamingChat(false);
  }, []);

  const inspectedChunk = inspectedId ? chunkMap.get(inspectedId) ?? null : null;

  const handleInspectEvidence = useCallback(
    (id: string, groupIds?: string[], claimContext?: string) => {
      setInspectedId(id);
      setInspectedGroupIds(groupIds && groupIds.length > 0 ? groupIds : [id]);
      setInspectedContext(claimContext ?? null);
    },
    []
  );

  const handleCloseEvidenceDrawer = useCallback(() => {
    setInspectedId(null);
    setInspectedGroupIds([]);
    setInspectedContext(null);
  }, []);

  const handleLoadSample = useCallback(
    (id: Exclude<DatasetId, 'custom'>) => {
      abortAllInFlight();
      clearGeminiClientCache();
      setAnalysisError(null);
      setPlanError(null);
      setStoryError(null);
      setChatError(null);
      setDowngradedNotice(null);
      setPlanGroundingNotice(null);
      setStoryGroundingNotice(null);
      setStorageNotice(null);
      setLastQuestion('');
      handleCloseEvidenceDrawer();
      setChallengeTarget(null);
      setResetNotice(null);
      setWorkspace(createInitialWorkspace(id));
      setResetVersion((v) => v + 1);
    },
    [abortAllInFlight, handleCloseEvidenceDrawer]
  );

  const handleResetDemo = useCallback(() => {
    abortAllInFlight();
    clearGeminiClientCache();
    try {
      localStorage.removeItem(WORKSPACE_STORAGE_KEY);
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
    setStorageNotice(null);
    setLastQuestion('');
    handleCloseEvidenceDrawer();
    setChallengeTarget(null);
    setWorkspace(createInitialWorkspace(DEFAULT_DATASET_ID));
    setActiveTab('sources');
    setResetVersion((v) => v + 1);
    setResetNotice('Demo data restored — cleared saved workspace state, overrides, and active drafts.');
  }, [abortAllInFlight, handleCloseEvidenceDrawer]);

  const handleAddChunks = useCallback((newChunks: EvidenceChunk[]) => {
    setWorkspace((prev) => {
      const { uniqueChunks } = deduplicateEvidenceChunks(prev.chunks, newChunks);
      if (uniqueChunks.length === 0) return prev;
      return verifyWorkspaceGrounding({
        ...prev,
        datasetId: 'custom',
        datasetLabel: 'Custom & Uploaded Archive',
        chunks: [...prev.chunks, ...uniqueChunks],
      });
    });
  }, []);

  const handleToggleChunkPrivacy = useCallback((id: string) => {
    setWorkspace((prev) =>
      verifyWorkspaceGrounding({
        ...prev,
        chunks: prev.chunks.map((c) =>
          c.id === id ? { ...c, isPrivate: !c.isPrivate } : c
        ),
      })
    );
  }, []);

  const handleToggleFilePrivacy = useCallback((fileName: string, markPrivate: boolean) => {
    setWorkspace((prev) =>
      verifyWorkspaceGrounding({
        ...prev,
        chunks: prev.chunks.map((c) =>
          c.sourceFile === fileName ? { ...c, isPrivate: markPrivate } : c
        ),
      })
    );
  }, []);

  const handleApplyDateRangePrivacy = useCallback(
    (start: string, end: string, markPrivate: boolean) => {
      setWorkspace((prev) => {
        const { updated } = applyDateRangePrivacy(prev.chunks, start, end, markPrivate);
        return verifyWorkspaceGrounding({ ...prev, chunks: updated });
      });
    },
    []
  );

  const handleDeleteChunk = useCallback(
    (id: string) => {
      if (inspectedId === id) handleCloseEvidenceDrawer();
      setWorkspace((prev) =>
        verifyWorkspaceGrounding({
          ...prev,
          chunks: prev.chunks.filter((c) => c.id !== id),
        })
      );
    },
    [inspectedId, handleCloseEvidenceDrawer]
  );

  const runAnalysisPass = useCallback(
    async (overrideAdjustments?: AnalystAdjustment[]) => {
      const snap = latestWorkspaceRef.current;
      const activeAdjustments = overrideAdjustments ?? snap.adjustments;
      const { controller, generation, release } = createWorkflowController('analyze');
      setIsAnalyzing(true);
      setAnalysisError(null);
      setDowngradedNotice(null);
      try {
        const { analysis, report, promptMeta } = await runYearAnalysisApi({
          chunks: snap.chunks,
          adjustments: activeAdjustments,
          reviewYear: snap.reviewYear,
          datasetLabel: snap.datasetLabel,
          signal: controller.signal,
        });
        if (generation !== sessionGenerationRef.current || controller.signal.aborted) return;
        setWorkspace((prev) => ({ ...prev, analysis }));
        const notice = formatGroundingAndBudgetNotice('overview', report, promptMeta);
        if (notice) setDowngradedNotice(notice);
        setActiveTab('overview');
      } catch (err) {
        if (
          generation !== sessionGenerationRef.current ||
          controller.signal.aborted ||
          (err instanceof Error && err.name === 'AbortError')
        ) {
          return;
        }
        setAnalysisError(
          err instanceof Error ? err.message : 'Unable to complete Gemini year analysis.'
        );
        setActiveTab('overview');
      } finally {
        release();
        if (generation === sessionGenerationRef.current && !controller.signal.aborted) {
          setIsAnalyzing(false);
        }
      }
    },
    [createWorkflowController]
  );

  const handleRegeneratePlan = useCallback(
    async (capacityLevel: number) => {
      const snap = latestWorkspaceRef.current;
      const { controller, generation, release } = createWorkflowController('plan');
      setIsGeneratingPlan(true);
      setPlanError(null);
      setPlanGroundingNotice(null);
      try {
        const { plan: nextPlan, report, promptMeta } = await runNextYearPlanApi({
          chunks: snap.chunks,
          analysis: snap.analysis,
          adjustments: snap.adjustments,
          capacityLevel,
          reviewYear: snap.reviewYear,
          datasetLabel: snap.datasetLabel,
          signal: controller.signal,
        });
        if (generation !== sessionGenerationRef.current || controller.signal.aborted) return;
        setWorkspace((prev) => ({ ...prev, plan: nextPlan }));
        const notice = formatGroundingAndBudgetNotice('plan', report, promptMeta);
        if (notice) setPlanGroundingNotice(notice);
      } catch (err) {
        if (
          generation !== sessionGenerationRef.current ||
          controller.signal.aborted ||
          (err instanceof Error && err.name === 'AbortError')
        ) {
          return;
        }
        setPlanError(
          err instanceof Error ? err.message : 'Unable to generate Next-Year Plan with Gemini.'
        );
      } finally {
        release();
        if (generation === sessionGenerationRef.current && !controller.signal.aborted) {
          setIsGeneratingPlan(false);
        }
      }
    },
    [createWorkflowController]
  );

  const handleGenerateStory = useCallback(async () => {
    const snap = latestWorkspaceRef.current;
    const { controller, generation, release } = createWorkflowController('story');
    setIsGeneratingStory(true);
    setStoryError(null);
    setStoryGroundingNotice(null);
    try {
      const { story: nextStory, report, promptMeta } = await runShareableStoryApi({
        chunks: snap.chunks,
        adjustments: snap.adjustments,
        reviewYear: snap.reviewYear,
        datasetLabel: snap.datasetLabel,
        signal: controller.signal,
      });
      if (generation !== sessionGenerationRef.current || controller.signal.aborted) return;
      setWorkspace((prev) => ({ ...prev, story: nextStory }));
      const notice = formatGroundingAndBudgetNotice('story slide', report, promptMeta);
      if (notice) setStoryGroundingNotice(notice);
    } catch (err) {
      if (
        generation !== sessionGenerationRef.current ||
        controller.signal.aborted ||
        (err instanceof Error && err.name === 'AbortError')
      ) {
        return;
      }
      setStoryError(
        err instanceof Error ? err.message : 'Unable to generate Shareable Story with Gemini.'
      );
    } finally {
      release();
      if (generation === sessionGenerationRef.current && !controller.signal.aborted) {
        setIsGeneratingStory(false);
      }
    }
  }, [createWorkflowController]);

  const handleSendChat = useCallback(
    async (question: string) => {
      const snap = latestWorkspaceRef.current;
      const { controller, generation, release } = createWorkflowController('chat');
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

      const historySnapshot = [...snap.chatMessages];
      const chunksSnapshot = snap.chunks;

      setWorkspace((prev) => ({
        ...prev,
        chatMessages: [...prev.chatMessages, userMsg, placeholderAssistant],
      }));

      try {
        const fullText = await streamAnalystChatApi({
          question,
          history: historySnapshot,
          chunks: chunksSnapshot,
          adjustments: snap.adjustments,
          reviewYear: snap.reviewYear,
          signal: controller.signal,
          onToken: (delta) => {
            if (generation !== sessionGenerationRef.current || controller.signal.aborted) return;
            setWorkspace((prev) => ({
              ...prev,
              chatMessages: prev.chatMessages.map((m) =>
                m.id === assistantId ? { ...m, content: m.content + delta } : m
              ),
            }));
          },
        });

        if (generation !== sessionGenerationRef.current || controller.signal.aborted) return;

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
        if (
          generation !== sessionGenerationRef.current ||
          controller.signal.aborted ||
          (err instanceof Error && err.name === 'AbortError')
        ) {
          return;
        }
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
        if (generation === sessionGenerationRef.current && !controller.signal.aborted) {
          setIsStreamingChat(false);
        }
      }
    },
    [createWorkflowController]
  );

  const handleSubmitChallenge = useCallback(
    async (payload: {
      target: ChallengeTarget;
      userOverride: string;
      rationale: string;
      rerunAi: boolean;
    }) => {
      const beforeWorkspace = latestWorkspaceRef.current;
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

      // Step 1: Immediate deterministic re-synthesis across affected surfaces only
      const localResult = applyLocalChallengeResynthesis(beforeWorkspace, baseAdjustment);
      setWorkspace(localResult.workspace);
      setChallengeTarget(null);

      const affected = new Set(localResult.adjustment.affectedSurfaces ?? []);
      if (!payload.rerunAi) {
        setResetNotice(
          `Adjustment saved and propagated across ${
            Array.from(affected).join(', ') || 'workspace'
          } (${localResult.adjustment.diffs?.length ?? 0} diff(s)).`
        );
        return;
      }

      // Step 2: Only re-synthesize affected surfaces with Gemini (saves LLM calls on targeted overrides!)
      const shouldUpdateOverview = affected.has('overview');
      const shouldUpdatePlan = affected.has('plan');
      const publicChunksCount = beforeWorkspace.chunks.length - privateCount;
      const shouldUpdateStory = affected.has('story') && publicChunksCount > 0;

      if (!shouldUpdateOverview && !shouldUpdatePlan && !shouldUpdateStory) {
        return;
      }

      const { controller, generation, release } = createWorkflowController('challenge');
      const nextAdjustments = localResult.workspace.adjustments;

      if (shouldUpdateOverview) {
        setIsAnalyzing(true);
        setAnalysisError(null);
      }
      if (shouldUpdatePlan) {
        setIsGeneratingPlan(true);
        setPlanError(null);
      }
      if (shouldUpdateStory) {
        setIsGeneratingStory(true);
        setStoryError(null);
      }

      try {
        const [analysisOutcome, planOutcome, storyOutcome] = await Promise.allSettled([
          shouldUpdateOverview
            ? runYearAnalysisApi({
                chunks: beforeWorkspace.chunks,
                adjustments: nextAdjustments,
                reviewYear: beforeWorkspace.reviewYear,
                datasetLabel: beforeWorkspace.datasetLabel,
                signal: controller.signal,
              })
            : Promise.resolve(null),
          shouldUpdatePlan
            ? runNextYearPlanApi({
                chunks: beforeWorkspace.chunks,
                analysis: localResult.workspace.analysis,
                adjustments: nextAdjustments,
                capacityLevel: beforeWorkspace.plan?.capacityLevel ?? 65,
                reviewYear: beforeWorkspace.reviewYear,
                datasetLabel: beforeWorkspace.datasetLabel,
                signal: controller.signal,
              })
            : Promise.resolve(null),
          shouldUpdateStory
            ? runShareableStoryApi({
                chunks: beforeWorkspace.chunks,
                adjustments: nextAdjustments,
                reviewYear: beforeWorkspace.reviewYear,
                datasetLabel: beforeWorkspace.datasetLabel,
                signal: controller.signal,
              })
            : Promise.resolve(null),
        ]);

        if (generation !== sessionGenerationRef.current || controller.signal.aborted) return;

        const liveAnalysis =
          analysisOutcome.status === 'fulfilled' && analysisOutcome.value
            ? analysisOutcome.value.analysis
            : null;
        const livePlan =
          planOutcome.status === 'fulfilled' && planOutcome.value
            ? planOutcome.value.plan
            : null;
        const liveStory =
          storyOutcome.status === 'fulfilled' && storyOutcome.value
            ? storyOutcome.value.story
            : null;

        if (analysisOutcome.status === 'fulfilled' && analysisOutcome.value) {
          const notice = formatGroundingAndBudgetNotice(
            'overview',
            analysisOutcome.value.report,
            analysisOutcome.value.promptMeta
          );
          if (notice) setDowngradedNotice(notice);
        } else if (
          analysisOutcome.status === 'rejected' &&
          !(analysisOutcome.reason instanceof Error && analysisOutcome.reason.name === 'AbortError')
        ) {
          setAnalysisError(
            analysisOutcome.reason instanceof Error
              ? analysisOutcome.reason.message
              : 'Live Gemini analysis failed; kept your local override applied.'
          );
        }

        if (planOutcome.status === 'fulfilled' && planOutcome.value) {
          const notice = formatGroundingAndBudgetNotice(
            'plan',
            planOutcome.value.report,
            planOutcome.value.promptMeta
          );
          if (notice) setPlanGroundingNotice(notice);
        } else if (
          planOutcome.status === 'rejected' &&
          !(planOutcome.reason instanceof Error && planOutcome.reason.name === 'AbortError')
        ) {
          setPlanError(
            planOutcome.reason instanceof Error
              ? planOutcome.reason.message
              : 'Live Gemini plan update failed; kept your local override applied.'
          );
        }

        if (storyOutcome.status === 'fulfilled' && storyOutcome.value) {
          const notice = formatGroundingAndBudgetNotice(
            'story slide',
            storyOutcome.value.report,
            storyOutcome.value.promptMeta
          );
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
            'Adjustment applied locally across affected sections (live Gemini unavailable).'
          );
        }
      } finally {
        release();
        if (generation === sessionGenerationRef.current && !controller.signal.aborted) {
          setIsAnalyzing(false);
          setIsGeneratingPlan(false);
          setIsGeneratingStory(false);
        }
      }
    },
    [createWorkflowController, privateCount]
  );

  const handleDeleteAdjustment = useCallback((id: string) => {
    setWorkspace((prev) => ({
      ...prev,
      adjustments: prev.adjustments.filter((a) => a.id !== id),
    }));
  }, []);

  const handleUpdatePlan = useCallback((nextPlan: NextYearPlan) => {
    setWorkspace((prev) => ({ ...prev, plan: nextPlan }));
  }, []);

  const handleClearChat = useCallback(() => {
    setWorkspace((prev) => ({ ...prev, chatMessages: [] }));
  }, []);

  const handleRetryLastChat = useCallback(() => {
    if (lastQuestion) void handleSendChat(lastQuestion);
  }, [lastQuestion, handleSendChat]);

  const handleDismissAnalysisError = useCallback(() => setAnalysisError(null), []);
  const handleDismissPlanError = useCallback(() => setPlanError(null), []);
  const handleDismissStoryError = useCallback(() => setStoryError(null), []);
  const handleDismissChatError = useCallback(() => setChatError(null), []);
  const handleCloseChallenge = useCallback(() => setChallengeTarget(null), []);
  const handleTriggerAnalysis = useCallback(() => void runAnalysisPass(), [runAnalysisPass]);
  const handleTriggerStory = useCallback(() => void handleGenerateStory(), [handleGenerateStory]);
  const handleTriggerPlan = useCallback(
    (cap: number) => void handleRegeneratePlan(cap),
    [handleRegeneratePlan]
  );
  const handleTriggerSendChat = useCallback(
    (q: string) => void handleSendChat(q),
    [handleSendChat]
  );

  const suggestedQuestions = useMemo(
    () =>
      verifiedWorkspace.datasetId !== 'custom'
        ? SAMPLE_DATASETS[verifiedWorkspace.datasetId].suggestedQuestions
        : [
            'Which months drained me most, and why?',
            'Where do my logs contradict my stated goals?',
            'What were my top 3 highest-leverage turning points?',
            'Which months lack sufficient evidence to evaluate?',
          ],
    [verifiedWorkspace.datasetId]
  );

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

      {storageNotice && (
        <div
          role="status"
          aria-live="polite"
          className="bg-[#FFFBEB] border-b border-[#F59E0B] text-[#78350F] text-xs"
        >
          <div className="max-w-[1280px] mx-auto px-4 sm:px-6 lg:px-8 py-2 flex items-center justify-between gap-3">
            <span>{storageNotice}</span>
            <button
              type="button"
              onClick={() => setStorageNotice(null)}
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
                onRunAnalysis={handleTriggerAnalysis}
                isAnalyzing={isAnalyzing}
              />
            )}

            {activeTab === 'overview' && (
              <Suspense fallback={<TabLoadingFallback label="Year Overview" />}>
                <YearOverviewTab
                  datasetLabel={verifiedWorkspace.datasetLabel}
                  reviewYear={verifiedWorkspace.reviewYear}
                  chunks={verifiedWorkspace.chunks}
                  analysis={verifiedWorkspace.analysis}
                  adjustments={verifiedWorkspace.adjustments}
                  isAnalyzing={isAnalyzing}
                  error={analysisError}
                  downgradedNotice={downgradedNotice}
                  onRunAnalysis={handleTriggerAnalysis}
                  onDismissError={handleDismissAnalysisError}
                  onInspectEvidence={handleInspectEvidence}
                  onChallenge={setChallengeTarget}
                  onDeleteAdjustment={handleDeleteAdjustment}
                />
              </Suspense>
            )}

            {activeTab === 'chat' && (
              <Suspense fallback={<TabLoadingFallback label="Ask & Challenge" />}>
                <AskChallengeTab
                  chunks={verifiedWorkspace.chunks}
                  adjustments={verifiedWorkspace.adjustments}
                  messages={verifiedWorkspace.chatMessages}
                  suggestedQuestions={suggestedQuestions}
                  isStreaming={isStreamingChat}
                  error={chatError}
                  onSendMessage={handleTriggerSendChat}
                  onRetryLast={handleRetryLastChat}
                  onDismissError={handleDismissChatError}
                  onClearChat={handleClearChat}
                  onInspectEvidence={handleInspectEvidence}
                  onChallenge={setChallengeTarget}
                  onDeleteAdjustment={handleDeleteAdjustment}
                />
              </Suspense>
            )}

            {activeTab === 'plan' && (
              <Suspense fallback={<TabLoadingFallback label="Next-Year Plan" />}>
                <NextYearPlanTab
                  datasetLabel={verifiedWorkspace.datasetLabel}
                  reviewYear={verifiedWorkspace.reviewYear}
                  plan={verifiedWorkspace.plan}
                  adjustments={verifiedWorkspace.adjustments}
                  isGenerating={isGeneratingPlan}
                  error={planError}
                  groundingNotice={planGroundingNotice}
                  onUpdatePlan={handleUpdatePlan}
                  onRegeneratePlan={handleTriggerPlan}
                  onDismissError={handleDismissPlanError}
                  onInspectEvidence={handleInspectEvidence}
                  onChallenge={setChallengeTarget}
                />
              </Suspense>
            )}

            {activeTab === 'story' && (
              <Suspense fallback={<TabLoadingFallback label="Shareable Story" />}>
                <ShareableStoryTab
                  reviewYear={verifiedWorkspace.reviewYear}
                  chunks={verifiedWorkspace.chunks}
                  story={verifiedWorkspace.story}
                  adjustments={verifiedWorkspace.adjustments}
                  isGenerating={isGeneratingStory}
                  error={storyError}
                  groundingNotice={storyGroundingNotice}
                  onGenerateStory={handleTriggerStory}
                  onDismissError={handleDismissStoryError}
                  onInspectEvidence={handleInspectEvidence}
                  onChallenge={setChallengeTarget}
                />
              </Suspense>
            )}
          </TabErrorBoundary>
        </div>
      </main>

      <footer className="border-t border-stone-200 bg-white">
        <div className="max-w-[1280px] mx-auto px-4 sm:px-6 lg:px-8 py-4 flex flex-col sm:flex-row items-center justify-between gap-2 text-xs text-stone-600">
          <span>
            Year-in-Review Analyst · Evidence-grounded reflection saved locally in your browser
          </span>
          <span className="font-mono tabular-nums">
            {verifiedWorkspace.chunks.length} artifacts · {privateCount} private ·{' '}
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
        onSelectId={setInspectedId}
        onTogglePrivacy={handleToggleChunkPrivacy}
      />

      <ChallengeModal
        target={challengeTarget}
        onClose={handleCloseChallenge}
        onSubmit={(payload) => void handleSubmitChallenge(payload)}
        isSubmitting={isAnalyzing}
      />
    </div>
  );
}
