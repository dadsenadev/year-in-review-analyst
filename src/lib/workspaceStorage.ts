import type { WorkspaceState } from '../types/review';

export const WORKSPACE_STORAGE_KEY = 'year_in_review_analyst_workspace_v1';
const MAX_PERSISTED_CHAT_MESSAGES = 40;

/**
 * Strips easily recomputable derived fields (story included/redacted ID arrays,
 * transient streaming flags, redundant undefined metadata) so localStorage stays compact.
 */
export function compactWorkspaceForStorage(
  workspace: WorkspaceState,
  options: { trimAggressive?: boolean } = {}
): WorkspaceState {
  const trimAggressive = Boolean(options.trimAggressive);
  const chunks = trimAggressive
    ? workspace.chunks.map(({ metadata: _meta, tags: _tags, ...rest }) => rest)
    : workspace.chunks;

  const chatMessages = workspace.chatMessages
    .slice(-(trimAggressive ? 16 : MAX_PERSISTED_CHAT_MESSAGES))
    .map(({ isStreaming: _streaming, ...rest }) => rest);

  const story = workspace.story
    ? {
        ...workspace.story,
        // Easily recomputed from `chunks` on reload by verifyWorkspaceGrounding()
        includedChunkIds: [],
        redactedChunkIds: [],
      }
    : null;

  const adjustments = trimAggressive
    ? workspace.adjustments.slice(0, 20).map(({ diffs: _diffs, ...rest }) => rest)
    : workspace.adjustments;

  return {
    ...workspace,
    chunks,
    adjustments,
    story,
    chatMessages,
  };
}

export interface SaveWorkspaceResult {
  saved: boolean;
  compacted: boolean;
  error?: string;
}

/**
 * Safely writes a compact WorkspaceState to localStorage with QuotaExceededError fallback.
 */
export function saveWorkspaceToStorage(
  workspace: WorkspaceState,
  storage: Pick<Storage, 'setItem'> | undefined = typeof localStorage !== 'undefined'
    ? localStorage
    : undefined
): SaveWorkspaceResult {
  if (!storage) {
    return { saved: false, compacted: false, error: 'localStorage unavailable.' };
  }

  try {
    const compact = compactWorkspaceForStorage(workspace, { trimAggressive: false });
    storage.setItem(WORKSPACE_STORAGE_KEY, JSON.stringify(compact));
    return { saved: true, compacted: false };
  } catch {
    // Fallback: aggressively strip non-essential metadata/diffs and older chat messages
    try {
      const trimmed = compactWorkspaceForStorage(workspace, { trimAggressive: true });
      storage.setItem(WORKSPACE_STORAGE_KEY, JSON.stringify(trimmed));
      return { saved: true, compacted: true };
    } catch (err) {
      return {
        saved: false,
        compacted: true,
        error:
          err instanceof Error
            ? `Browser storage quota exceeded (${err.message}). Export your plan/story to avoid losing changes.`
            : 'Browser storage quota exceeded. Export your plan/story to avoid losing changes.',
      };
    }
  }
}
