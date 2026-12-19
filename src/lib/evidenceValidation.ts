import type {
  ClaimStatus,
  EvidenceChunk,
  MonthlyMetric,
  NextYearPlan,
  ShareableStory,
  ThinEvidenceDisclosure,
  YearAnalysis,
} from '../types/review';
import { sanitizeStoryForPrivacy } from './privacyAudit.ts';

export const MONTHS = [
  'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
  'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
] as const;

export function getMonthIndex(timestamp: string): number {
  const match = timestamp.match(/^\d{4}-(\d{2})/);
  if (!match) return 1;
  const num = Number(match[1]);
  return num >= 1 && num <= 12 ? num : 1;
}

export function computeMonthlyCoverage(chunks: EvidenceChunk[]): {
  countsByMonth: Record<number, number>;
  missingMonths: string[];
  sparseMonths: string[];
} {
  const countsByMonth: Record<number, number> = {};
  for (let m = 1; m <= 12; m++) countsByMonth[m] = 0;

  for (const chunk of chunks) {
    const m = getMonthIndex(chunk.timestamp);
    countsByMonth[m] = (countsByMonth[m] ?? 0) + 1;
  }

  const missingMonths: string[] = [];
  const sparseMonths: string[] = [];

  for (let m = 1; m <= 12; m++) {
    if (countsByMonth[m] === 0) {
      missingMonths.push(MONTHS[m - 1]);
    } else if (countsByMonth[m] === 1) {
      sparseMonths.push(MONTHS[m - 1]);
    }
  }

  return { countsByMonth, missingMonths, sparseMonths };
}

export function buildThinEvidenceReason(removedIds: string[]): string {
  if (removedIds.length > 0) {
    return `Downgraded to Thin Evidence: cited ID(s) [${removedIds.join(
      ', '
    )}] do not match any uploaded EvidenceChunk.`;
  }
  return 'Marked Thin Evidence: no supporting EvidenceChunk IDs were cited for this claim.';
}

/**
 * Validates a claim's cited evidence_ids against actual existing EvidenceChunk IDs.
 * Any claim with zero valid citations is automatically downgraded to `thin_evidence`.
 */
export function validateCitationList(
  evidenceIds: string[] | undefined,
  validIdSet: Set<string>,
  requestedStatus: ClaimStatus = 'evidence_backed'
): {
  validIds: string[];
  removedIds: string[];
  status: ClaimStatus;
  downgraded: boolean;
  thinEvidenceReason?: string;
} {
  const raw = Array.isArray(evidenceIds) ? evidenceIds : [];
  const validIds: string[] = [];
  const removedIds: string[] = [];

  for (const id of raw) {
    const clean = String(id).trim();
    if (!clean) continue;
    if (validIdSet.has(clean)) {
      if (!validIds.includes(clean)) validIds.push(clean);
    } else {
      removedIds.push(clean);
    }
  }

  if (validIds.length === 0) {
    return {
      validIds: [],
      removedIds,
      status: 'thin_evidence',
      downgraded: requestedStatus !== 'thin_evidence',
      thinEvidenceReason: buildThinEvidenceReason(removedIds),
    };
  }

  return {
    validIds,
    removedIds,
    status: requestedStatus,
    downgraded: false,
  };
}

/**
 * Enforces the strict citation contract across a full YearAnalysis payload.
 * Guarantees no insight can claim "Evidence-Backed" without real, existing EvidenceChunk IDs,
 * and automatically appends Thin-Evidence Disclosures for missing months or downgraded claims.
 */
export function validateYearAnalysis(
  analysis: YearAnalysis,
  chunks: EvidenceChunk[]
): { analysis: YearAnalysis; downgradedCount: number } {
  const validIds = new Set(chunks.map((c) => c.id));
  const coverage = computeMonthlyCoverage(chunks);
  let downgradedCount = 0;
  const extraDisclosures: ThinEvidenceDisclosure[] = [];

  const rawSynth = analysis?.executiveSynthesis ?? {
    headline: 'Annual Evidence Synthesis',
    narrative: 'Insufficient structured summary returned from analysis.',
    confidenceScore: 0,
    confidenceRationale: 'No confidence rationale provided.',
    coverageSummary: `${chunks.length} uploaded artifact(s).`,
    evidence_ids: [],
    status: 'thin_evidence' as const,
  };

  const synthCheck = validateCitationList(
    rawSynth.evidence_ids,
    validIds,
    rawSynth.status
  );
  if (synthCheck.downgraded) {
    downgradedCount++;
    extraDisclosures.push({
      id: 'disc-downgraded-executive-synthesis',
      area: 'Executive Synthesis',
      reason:
        synthCheck.thinEvidenceReason ??
        'Downgraded to Thin Evidence because no valid uploaded EvidenceChunk IDs backed the synthesis.',
      evidence_ids: [],
    });
  }

  const turningPoints = (analysis.turningPoints ?? []).map((tp) => {
    const check = validateCitationList(tp.evidence_ids, validIds, tp.status);
    if (check.downgraded) {
      downgradedCount++;
      extraDisclosures.push({
        id: `disc-downgraded-${tp.id}`,
        area: `Turning Point: ${tp.title}`,
        reason:
          check.thinEvidenceReason ??
          'Downgraded to Thin Evidence because no valid uploaded EvidenceChunk IDs backed this claim.',
        evidence_ids: [],
      });
    }
    return {
      ...tp,
      evidence_ids: check.validIds,
      status: check.status,
      thinEvidenceReason:
        check.status === 'thin_evidence'
          ? tp.thinEvidenceReason ?? check.thinEvidenceReason
          : undefined,
    };
  });

  const patterns = (analysis.patterns ?? []).map((pt) => {
    const check = validateCitationList(pt.evidence_ids, validIds, pt.status);
    if (check.downgraded) {
      downgradedCount++;
      extraDisclosures.push({
        id: `disc-downgraded-${pt.id}`,
        area: `Pattern: ${pt.title}`,
        reason:
          check.thinEvidenceReason ??
          'Downgraded to Thin Evidence because cited source IDs could not be verified against uploaded artifacts.',
        evidence_ids: [],
      });
    }
    return {
      ...pt,
      evidence_ids: check.validIds,
      status: check.status,
      thinEvidenceReason:
        check.status === 'thin_evidence'
          ? pt.thinEvidenceReason ?? check.thinEvidenceReason
          : undefined,
    };
  });

  const blindSpots = (analysis.blindSpots ?? []).map((bs) => {
    const check = validateCitationList(bs.evidence_ids, validIds, bs.status);
    if (check.downgraded) {
      downgradedCount++;
      extraDisclosures.push({
        id: `disc-downgraded-${bs.id}`,
        area: `Blind Spot: ${bs.statedGoal}`,
        reason:
          check.thinEvidenceReason ??
          'Downgraded to Thin Evidence because supporting log references were missing or invalid.',
        evidence_ids: [],
      });
    }
    return {
      ...bs,
      evidence_ids: check.validIds,
      status: check.status,
      thinEvidenceReason:
        check.status === 'thin_evidence'
          ? bs.thinEvidenceReason ?? check.thinEvidenceReason
          : undefined,
    };
  });

  // Normalize monthly timeline to 12 full months grounded in real evidence counts
  const existingByMonth = new Map<number, MonthlyMetric>();
  for (const row of analysis.monthlyTimeline ?? []) {
    existingByMonth.set(row.monthIndex, row);
  }

  const monthlyTimeline: MonthlyMetric[] = MONTHS.map((label, i) => {
    const monthIndex = i + 1;
    const realCount = coverage.countsByMonth[monthIndex] ?? 0;
    const raw = existingByMonth.get(monthIndex);
    return {
      month: label,
      monthIndex,
      evidenceCount: realCount,
      energyScore: realCount === 0 ? 0 : clampScore(raw?.energyScore ?? 55),
      frictionScore: realCount === 0 ? 0 : clampScore(raw?.frictionScore ?? 35),
      isSparse: realCount <= 1,
      highlight: raw?.highlight,
    };
  });

  const existingDisclosures = (analysis.thinEvidenceDisclosures ?? []).map((d) => ({
    ...d,
    evidence_ids: validateCitationList(d.evidence_ids, validIds, 'thin_evidence').validIds,
  }));

  // Ensure missing months are explicitly disclosed if not already mentioned
  const combinedDisclosureText = existingDisclosures.map((d) => `${d.area} ${d.reason}`).join(' ').toLowerCase();
  const undisclosedMissing = coverage.missingMonths.filter(
    (m) => !combinedDisclosureText.includes(m.toLowerCase())
  );

  if (undisclosedMissing.length > 0) {
    extraDisclosures.push({
      id: 'disc-missing-months-auto',
      area: `Missing Monthly Records (${undisclosedMissing.join(', ')})`,
      reason: `Zero artifacts were found for ${undisclosedMissing.join(', ')}. Timeline scores for these months are held at zero rather than interpolated.`,
      missingMonths: undisclosedMissing,
      evidence_ids: [],
    });
  }

  // Also disclose thin/sparse months (only 1 artifact) if not already noted
  const undisclosedSparse = coverage.sparseMonths.filter(
    (m) => !combinedDisclosureText.includes(m.toLowerCase())
  );

  if (undisclosedSparse.length > 0) {
    const sparseSet = new Set(undisclosedSparse);
    const sparseChunkIds: string[] = [];
    for (const c of chunks) {
      const label = MONTHS[getMonthIndex(c.timestamp) - 1];
      if (sparseSet.has(label)) sparseChunkIds.push(c.id);
    }

    extraDisclosures.push({
      id: 'disc-sparse-months-auto',
      area: `Thin Single-Artifact Months (${undisclosedSparse.join(', ')})`,
      reason: `Only one artifact was logged in ${undisclosedSparse.join(', ')}; conclusions for those months rest on narrow single-source evidence.`,
      missingMonths: undisclosedSparse,
      evidence_ids: sparseChunkIds,
    });
  }

  return {
    downgradedCount,
    analysis: {
      ...analysis,
      executiveSynthesis: {
        ...rawSynth,
        confidenceScore: clampScore(rawSynth.confidenceScore),
        evidence_ids: synthCheck.validIds,
        status: synthCheck.status,
        thinEvidenceReason:
          synthCheck.status === 'thin_evidence'
            ? rawSynth.thinEvidenceReason ?? synthCheck.thinEvidenceReason
            : undefined,
      },
      monthlyTimeline,
      turningPoints,
      patterns,
      blindSpots,
      thinEvidenceDisclosures: [...existingDisclosures, ...extraDisclosures],
    },
  };
}

export function validateNextYearPlan(plan: NextYearPlan, chunks: EvidenceChunk[]): NextYearPlan {
  const validIds = new Set(chunks.map((c) => c.id));
  const mapClaim = <T extends { evidence_ids?: string[]; status: ClaimStatus; thinEvidenceReason?: string }>(
    item: T
  ): T & { evidence_ids: string[] } => {
    const check = validateCitationList(item.evidence_ids, validIds, item.status);
    return {
      ...item,
      evidence_ids: check.validIds,
      status: check.status,
      thinEvidenceReason:
        check.status === 'thin_evidence'
          ? item.thinEvidenceReason ?? check.thinEvidenceReason
          : undefined,
    };
  };

  return {
    ...plan,
    quarterlyThemes: (plan.quarterlyThemes ?? []).map(mapClaim),
    concreteBets: (plan.concreteBets ?? []).map(mapClaim),
    stopDoing: (plan.stopDoing ?? []).map(mapClaim),
    riskMitigations: (plan.riskMitigations ?? []).map(mapClaim),
    assumptions: (plan.assumptions ?? []).map(mapClaim),
  };
}

/**
 * Strictly separates public vs private EvidenceChunks before sending to Gemini or rendering Shareable Story.
 */
export function partitionPrivacyChunks(chunks: EvidenceChunk[]): {
  publicChunks: EvidenceChunk[];
  privateChunks: EvidenceChunk[];
} {
  const publicChunks: EvidenceChunk[] = [];
  const privateChunks: EvidenceChunk[] = [];
  for (const chunk of chunks) {
    if (chunk.isPrivate) privateChunks.push(chunk);
    else publicChunks.push(chunk);
  }
  return { publicChunks, privateChunks };
}

/**
 * Applies a date-range privacy toggle across chunks.
 */
export function applyDateRangePrivacy(
  chunks: EvidenceChunk[],
  startDate: string,
  endDate: string,
  markPrivate: boolean
): { updated: EvidenceChunk[]; affectedCount: number } {
  let affectedCount = 0;
  const updated = chunks.map((chunk) => {
    const d = chunk.timestamp.slice(0, 10);
    if (d >= startDate && d <= endDate) {
      affectedCount++;
      return { ...chunk, isPrivate: markPrivate };
    }
    return chunk;
  });
  return { updated, affectedCount };
}

/**
 * Audits a ShareableStory to guarantee zero private EvidenceChunk IDs, titles,
 * or excerpts appear in slides or top-level story metadata.
 */
export function sanitizeShareableStory(
  story: ShareableStory,
  chunks: EvidenceChunk[]
): ShareableStory {
  return sanitizeStoryForPrivacy(story, chunks);
}

/**
 * Extracts valid cited EvidenceChunk IDs mentioned in a chat reply like `[ev-04]` or `ev-04`.
 * Uses a single-pass Map lookup for O(chunks + matches) performance.
 */
export function extractCitedIdsFromText(text: string, chunks: EvidenceChunk[]): string[] {
  const validByLower = new Map<string, string>();
  for (const c of chunks) {
    validByLower.set(c.id.toLowerCase(), c.id);
  }
  const seen = new Set<string>();
  const found: string[] = [];
  const matches = text.match(/\b(ev-[a-z0-9-]+)\b/gi) ?? [];
  for (const raw of matches) {
    const exact = validByLower.get(raw.toLowerCase());
    if (exact && !seen.has(exact)) {
      seen.add(exact);
      found.push(exact);
    }
  }
  return found;
}

function clampScore(value: number): number {
  if (!Number.isFinite(value)) return 50;
  return Math.max(0, Math.min(100, Math.round(value)));
}
