import type {
  ChatMessage,
  ClaimStatus,
  EvidenceChunk,
  NextYearPlan,
  ShareableStory,
  ThinEvidenceDisclosure,
  WorkspaceState,
  YearAnalysis,
} from '../types/review.ts';
import {
  buildThinEvidenceReason,
  extractCitedIdsFromText,
  partitionPrivacyChunks,
  sanitizeShareableStory,
  validateCitationList,
  validateNextYearPlan,
  validateYearAnalysis,
} from './evidenceValidation.ts';

export interface GroundingVerificationReport {
  strippedCitationIds: string[];
  downgradedClaimCount: number;
  verifiedClaimCount: number;
}

type MaybeAliasedEvidence = {
  evidence_ids?: string[];
  evidenceIds?: string[];
};

function readEvidenceIds(item: MaybeAliasedEvidence | null | undefined): string[] {
  if (!item) return [];
  const primary = Array.isArray(item.evidence_ids) ? item.evidence_ids : [];
  const alias = Array.isArray(item.evidenceIds) ? item.evidenceIds : [];
  return primary.length > 0 ? primary : alias;
}

function normalizeClaimEvidence<T extends MaybeAliasedEvidence>(item: T): T & { evidence_ids: string[] } {
  const merged = readEvidenceIds(item);
  const copy = { ...item, evidence_ids: merged };
  if ('evidenceIds' in copy) {
    delete (copy as { evidenceIds?: string[] }).evidenceIds;
  }
  return copy;
}

function collectInvalidIds(rawIds: string[], validIdSet: Set<string>): string[] {
  const invalid: string[] = [];
  for (const id of rawIds) {
    const clean = String(id).trim();
    if (clean && !validIdSet.has(clean) && !invalid.includes(clean)) {
      invalid.push(clean);
    }
  }
  return invalid;
}

function mergeUnique(target: string[], additions: string[]): void {
  for (const id of additions) {
    if (!target.includes(id)) target.push(id);
  }
}

/**
 * Strictly verifies every claim inside a YearAnalysis against the current EvidenceChunk store.
 * - Normalizes both `evidence_ids` and `evidenceIds`
 * - Strips any citation IDs not present in `chunks`
 * - Downgrades any claim left with zero valid citations to `thin_evidence`
 * - Appends Thin-Evidence Disclosures for downgraded claims and missing/thin months
 */
export function verifyYearAnalysisGrounding(
  analysis: YearAnalysis,
  chunks: EvidenceChunk[]
): { analysis: YearAnalysis; report: GroundingVerificationReport } {
  const validIdSet = new Set(chunks.map((c) => c.id));
  const strippedCitationIds: string[] = [];

  const normalizedInput: YearAnalysis = {
    ...analysis,
    executiveSynthesis: analysis?.executiveSynthesis
      ? normalizeClaimEvidence(analysis.executiveSynthesis)
      : analysis?.executiveSynthesis,
    turningPoints: (analysis?.turningPoints ?? []).map(normalizeClaimEvidence),
    patterns: (analysis?.patterns ?? []).map(normalizeClaimEvidence),
    blindSpots: (analysis?.blindSpots ?? []).map(normalizeClaimEvidence),
    thinEvidenceDisclosures: (analysis?.thinEvidenceDisclosures ?? []).map(normalizeClaimEvidence),
  };

  if (normalizedInput.executiveSynthesis) {
    mergeUnique(
      strippedCitationIds,
      collectInvalidIds(normalizedInput.executiveSynthesis.evidence_ids, validIdSet)
    );
  }
  for (const tp of normalizedInput.turningPoints) {
    mergeUnique(strippedCitationIds, collectInvalidIds(tp.evidence_ids, validIdSet));
  }
  for (const pt of normalizedInput.patterns) {
    mergeUnique(strippedCitationIds, collectInvalidIds(pt.evidence_ids, validIdSet));
  }
  for (const bs of normalizedInput.blindSpots) {
    mergeUnique(strippedCitationIds, collectInvalidIds(bs.evidence_ids, validIdSet));
  }
  for (const disc of normalizedInput.thinEvidenceDisclosures) {
    mergeUnique(strippedCitationIds, collectInvalidIds(disc.evidence_ids, validIdSet));
  }

  const { analysis: validated, downgradedCount } = validateYearAnalysis(normalizedInput, chunks);

  // Enforce strict invariant: even if a claim was marked "adjusted", zero valid evidence_ids -> thin_evidence
  let extraDowngraded = 0;
  const extraDisclosures: ThinEvidenceDisclosure[] = [];

  const enforceStrict = <
    T extends {
      id?: string;
      evidence_ids: string[];
      status: ClaimStatus;
      thinEvidenceReason?: string;
    }
  >(
    item: T,
    label: string
  ): T => {
    if (item.evidence_ids.length === 0) {
      const reason =
        item.thinEvidenceReason ??
        'Marked Thin Evidence: no cited evidenceIds exist in the current EvidenceChunk store.';
      if (item.status !== 'thin_evidence') {
        extraDowngraded++;
        extraDisclosures.push({
          id: `disc-ungrounded-${item.id ?? label}`,
          area: label,
          reason,
          evidence_ids: [],
        });
      }
      return { ...item, status: 'thin_evidence', thinEvidenceReason: reason };
    }
    return { ...item, thinEvidenceReason: undefined };
  };

  const executiveSynthesis = enforceStrict(
    validated.executiveSynthesis,
    'Executive Synthesis'
  );
  const turningPoints = validated.turningPoints.map((tp) =>
    enforceStrict(tp, `Turning Point: ${tp.title}`)
  );
  const patterns = validated.patterns.map((pt) =>
    enforceStrict(pt, `Pattern: ${pt.title}`)
  );
  const blindSpots = validated.blindSpots.map((bs) =>
    enforceStrict(bs, `Blind Spot: ${bs.statedGoal}`)
  );

  const verifiedClaimCount = [
    executiveSynthesis,
    ...turningPoints,
    ...patterns,
    ...blindSpots,
  ].filter((c) => c.evidence_ids.length > 0).length;

  return {
    analysis: {
      ...validated,
      executiveSynthesis,
      turningPoints,
      patterns,
      blindSpots,
      thinEvidenceDisclosures: [...validated.thinEvidenceDisclosures, ...extraDisclosures],
    },
    report: {
      strippedCitationIds,
      downgradedClaimCount: downgradedCount + extraDowngraded,
      verifiedClaimCount,
    },
  };
}

/**
 * Strictly verifies every theme, bet, stop-doing rule, risk, and assumption in NextYearPlan.
 */
export function verifyNextYearPlanGrounding(
  plan: NextYearPlan,
  chunks: EvidenceChunk[]
): { plan: NextYearPlan; report: GroundingVerificationReport } {
  const validIdSet = new Set(chunks.map((c) => c.id));
  const strippedCitationIds: string[] = [];
  let downgradedClaimCount = 0;
  let verifiedClaimCount = 0;

  const verifyList = <
    T extends MaybeAliasedEvidence & { status: ClaimStatus; thinEvidenceReason?: string }
  >(
    items: T[] | undefined
  ): Array<T & { evidence_ids: string[] }> =>
    (items ?? []).map((rawItem) => {
      const normalized = normalizeClaimEvidence(rawItem);
      const check = validateCitationList(normalized.evidence_ids, validIdSet, normalized.status);
      mergeUnique(strippedCitationIds, check.removedIds);
      if (check.downgraded) downgradedClaimCount++;
      if (check.validIds.length > 0) verifiedClaimCount++;
      const nextStatus: ClaimStatus = check.validIds.length === 0 ? 'thin_evidence' : check.status;
      return {
        ...normalized,
        evidence_ids: check.validIds,
        status: nextStatus,
        thinEvidenceReason:
          nextStatus === 'thin_evidence'
            ? normalized.thinEvidenceReason ?? check.thinEvidenceReason
            : undefined,
      };
    });

  const normalizedPlan: NextYearPlan = {
    ...plan,
    quarterlyThemes: verifyList(plan.quarterlyThemes),
    concreteBets: verifyList(plan.concreteBets),
    stopDoing: verifyList(plan.stopDoing),
    riskMitigations: verifyList(plan.riskMitigations),
    assumptions: verifyList(plan.assumptions),
  };

  return {
    plan: validateNextYearPlan(normalizedPlan, chunks),
    report: {
      strippedCitationIds,
      downgradedClaimCount,
      verifiedClaimCount,
    },
  };
}

/**
 * Strictly verifies ShareableStory slides against public EvidenceChunks only.
 * Strips both private and nonexistent citation IDs and marks zero-citation slides as `thin_evidence`.
 */
export function verifyShareableStoryGrounding(
  story: ShareableStory,
  chunks: EvidenceChunk[]
): { story: ShareableStory; report: GroundingVerificationReport } {
  const { publicChunks } = partitionPrivacyChunks(chunks);
  const publicIdSet = new Set(publicChunks.map((c) => c.id));
  const strippedCitationIds: string[] = [];
  let downgradedClaimCount = 0;
  let verifiedClaimCount = 0;

  const normalizedStory: ShareableStory = {
    ...story,
    slides: (story.slides ?? []).map(normalizeClaimEvidence),
  };

  for (const slide of normalizedStory.slides) {
    mergeUnique(strippedCitationIds, collectInvalidIds(slide.evidence_ids, publicIdSet));
  }

  const sanitized = sanitizeShareableStory(normalizedStory, chunks);
  const slides = sanitized.slides.map((slide, idx) => {
    const rawSlideIds = normalizedStory.slides[idx]?.evidence_ids ?? [];
    const removedForSlide = collectInvalidIds(rawSlideIds, publicIdSet);
    const hasValidPublicCitations = slide.evidence_ids.length > 0;
    const prevStatus = slide.status ?? 'evidence_backed';
    if (!hasValidPublicCitations) {
      if (prevStatus !== 'thin_evidence') downgradedClaimCount++;
      return {
        ...slide,
        status: 'thin_evidence' as const,
        thinEvidenceReason:
          slide.thinEvidenceReason ??
          (removedForSlide.length > 0
            ? `Downgraded to Thin Evidence: cited ID(s) [${removedForSlide.join(
                ', '
              )}] are private or absent from public EvidenceChunks.`
            : 'Marked Thin Evidence: no public EvidenceChunk citations back this slide.'),
      };
    }
    verifiedClaimCount++;
    return {
      ...slide,
      status: prevStatus === 'adjusted' ? ('adjusted' as const) : ('evidence_backed' as const),
      thinEvidenceReason: undefined,
    };
  });

  return {
    story: {
      ...sanitized,
      slides,
    },
    report: {
      strippedCitationIds,
      downgradedClaimCount,
      verifiedClaimCount,
    },
  };
}

/**
 * Strictly verifies a chat reply against the current EvidenceChunk store.
 * Strips hallucinated or deleted `[ev-...]` tokens from assistant text,
 * filters `citedIds` to existing chunks, and marks replies with zero valid citations as `thin_evidence`.
 */
export function verifyChatMessageGrounding(
  message: ChatMessage,
  chunks: EvidenceChunk[]
): { message: ChatMessage; report: GroundingVerificationReport } {
  if (message.role !== 'assistant' || message.isStreaming) {
    return {
      message,
      report: { strippedCitationIds: [], downgradedClaimCount: 0, verifiedClaimCount: 0 },
    };
  }

  const validByLower = new Map<string, string>();
  for (const c of chunks) {
    validByLower.set(c.id.toLowerCase(), c.id);
  }

  const strippedCitationIds: string[] = [];

  // Strip nonexistent bracketed or bare `ev-...` tokens from assistant text before rendering
  const sanitizedContent = message.content
    .replace(/(\[ev-[a-z0-9-]+\]|\bev-[a-z0-9-]+\b)/gi, (token) => {
      const cleaned = token.replace(/^\[|\]$/g, '');
      const canonical = validByLower.get(cleaned.toLowerCase());
      if (canonical) {
        return token.startsWith('[') ? `[${canonical}]` : canonical;
      }
      if (!strippedCitationIds.includes(cleaned)) {
        strippedCitationIds.push(cleaned);
      }
      return '';
    })
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\s+([.,;:!?])/g, '$1')
    .trim();

  // Also check any pre-existing citedIds that are no longer in chunks
  for (const id of message.citedIds ?? []) {
    if (!validByLower.has(id.toLowerCase()) && !strippedCitationIds.includes(id)) {
      strippedCitationIds.push(id);
    }
  }

  const citedIds = extractCitedIdsFromText(sanitizedContent, chunks);
  const groundingStatus: ClaimStatus =
    citedIds.length === 0
      ? 'thin_evidence'
      : message.adjustmentId
      ? 'adjusted'
      : 'evidence_backed';

  const thinEvidenceReason =
    groundingStatus === 'thin_evidence'
      ? buildThinEvidenceReason(strippedCitationIds)
      : undefined;

  return {
    message: {
      ...message,
      content: sanitizedContent,
      citedIds,
      strippedCitationIds: strippedCitationIds.length > 0 ? strippedCitationIds : undefined,
      groundingStatus,
      thinEvidenceReason,
    },
    report: {
      strippedCitationIds,
      downgradedClaimCount: groundingStatus === 'thin_evidence' ? 1 : 0,
      verifiedClaimCount: citedIds.length > 0 ? 1 : 0,
    },
  };
}

/**
 * Verifies every Gemini-backed artifact in a WorkspaceState against `workspace.chunks`
 * before rendering or persisting.
 */
export function verifyWorkspaceGrounding(workspace: WorkspaceState): WorkspaceState {
  const chunks = workspace.chunks;
  return {
    ...workspace,
    analysis: workspace.analysis
      ? verifyYearAnalysisGrounding(workspace.analysis, chunks).analysis
      : null,
    plan: workspace.plan
      ? verifyNextYearPlanGrounding(workspace.plan, chunks).plan
      : null,
    story: workspace.story
      ? verifyShareableStoryGrounding(workspace.story, chunks).story
      : null,
    chatMessages: workspace.chatMessages.map(
      (msg) => verifyChatMessageGrounding(msg, chunks).message
    ),
  };
}
