import type {
  ClaimStatus,
  EvidenceChunk,
  MonthlyMetric,
  NextYearPlan,
  ShareableStory,
  ThinEvidenceDisclosure,
  YearAnalysis,
} from '../types/review';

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
  if (synthCheck.downgraded) downgradedCount++;

  const turningPoints = (analysis.turningPoints ?? []).map((tp) => {
    const check = validateCitationList(tp.evidence_ids, validIds, tp.status);
    if (check.downgraded) {
      downgradedCount++;
      extraDisclosures.push({
        id: `disc-downgraded-${tp.id}`,
        area: `Turning Point: ${tp.title}`,
        reason: 'Downgraded to Thin Evidence because no valid uploaded EvidenceChunk IDs backed this claim.',
        evidence_ids: [],
      });
    }
    return { ...tp, evidence_ids: check.validIds, status: check.status };
  });

  const patterns = (analysis.patterns ?? []).map((pt) => {
    const check = validateCitationList(pt.evidence_ids, validIds, pt.status);
    if (check.downgraded) {
      downgradedCount++;
      extraDisclosures.push({
        id: `disc-downgraded-${pt.id}`,
        area: `Pattern: ${pt.title}`,
        reason: 'Downgraded to Thin Evidence because cited source IDs could not be verified against uploaded artifacts.',
        evidence_ids: [],
      });
    }
    return { ...pt, evidence_ids: check.validIds, status: check.status };
  });

  const blindSpots = (analysis.blindSpots ?? []).map((bs) => {
    const check = validateCitationList(bs.evidence_ids, validIds, bs.status);
    if (check.downgraded) {
      downgradedCount++;
      extraDisclosures.push({
        id: `disc-downgraded-${bs.id}`,
        area: `Blind Spot: ${bs.statedGoal}`,
        reason: 'Downgraded to Thin Evidence because supporting log references were missing or invalid.',
        evidence_ids: [],
      });
    }
    return { ...bs, evidence_ids: check.validIds, status: check.status };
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
    const sparseChunkIds = chunks
      .filter((c) => {
        const label = MONTHS[getMonthIndex(c.timestamp) - 1];
        return undisclosedSparse.includes(label);
      })
      .map((c) => c.id);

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
  return {
    ...plan,
    quarterlyThemes: (plan.quarterlyThemes ?? []).map((q) => {
      const check = validateCitationList(q.evidence_ids, validIds, q.status);
      return { ...q, evidence_ids: check.validIds, status: check.status };
    }),
    concreteBets: (plan.concreteBets ?? []).map((b) => {
      const check = validateCitationList(b.evidence_ids, validIds, b.status);
      return { ...b, evidence_ids: check.validIds, status: check.status };
    }),
    stopDoing: (plan.stopDoing ?? []).map((s) => {
      const check = validateCitationList(s.evidence_ids, validIds, s.status);
      return { ...s, evidence_ids: check.validIds, status: check.status };
    }),
    riskMitigations: (plan.riskMitigations ?? []).map((r) => {
      const check = validateCitationList(r.evidence_ids, validIds, r.status);
      return { ...r, evidence_ids: check.validIds, status: check.status };
    }),
    assumptions: (plan.assumptions ?? []).map((a) => {
      const check = validateCitationList(a.evidence_ids, validIds, a.status);
      return { ...a, evidence_ids: check.validIds, status: check.status };
    }),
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
 * Audits a ShareableStory to guarantee zero private EvidenceChunk IDs appear in slides.
 */
export function sanitizeShareableStory(
  story: ShareableStory,
  chunks: EvidenceChunk[]
): ShareableStory {
  const { publicChunks, privateChunks } = partitionPrivacyChunks(chunks);
  const publicIdSet = new Set(publicChunks.map((c) => c.id));
  const privateIdSet = new Set(privateChunks.map((c) => c.id));

  const slides = (story.slides ?? []).map((slide) => {
    const safeIds = (slide.evidence_ids ?? []).filter(
      (id) => publicIdSet.has(id) && !privateIdSet.has(id)
    );
    // Strip any accidental literal private ID mentions in copy
    let safeBody = typeof slide.body === 'string' ? slide.body : String(slide.body ?? '');
    for (const privId of privateIdSet) {
      safeBody = safeBody.replaceAll(`[${privId}]`, '[redacted]').replaceAll(privId, '[redacted]');
    }
    return {
      ...slide,
      body: safeBody,
      evidence_ids: safeIds,
    };
  });

  return {
    ...story,
    slides,
    includedChunkIds: publicChunks.map((c) => c.id),
    redactedChunkIds: privateChunks.map((c) => c.id),
  };
}

/**
 * Extracts valid cited EvidenceChunk IDs mentioned in a chat reply like `[ev-04]` or `ev-04`.
 */
export function extractCitedIdsFromText(text: string, chunks: EvidenceChunk[]): string[] {
  const validSet = new Set(chunks.map((c) => c.id));
  const found: string[] = [];
  const matches = text.match(/\b(ev-[a-z0-9-]+)\b/gi) ?? [];
  for (const raw of matches) {
    const exact = chunks.find((c) => c.id.toLowerCase() === raw.toLowerCase())?.id;
    if (exact && validSet.has(exact) && !found.includes(exact)) {
      found.push(exact);
    }
  }
  return found;
}

function clampScore(value: number): number {
  if (!Number.isFinite(value)) return 50;
  return Math.max(0, Math.min(100, Math.round(value)));
}
