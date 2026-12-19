import type {
  AdjustmentDiffEntry,
  AnalystAdjustment,
  NextYearPlan,
  ShareableStory,
  WorkspaceState,
  YearAnalysis,
} from '../types/review';
import { verifyWorkspaceGrounding } from './groundingVerifier';

const STOP_WORDS = new Set([
  'that', 'this', 'with', 'from', 'your', 'were', 'have', 'been', 'into', 'over',
  'more', 'than', 'only', 'after', 'before', 'about', 'while', 'where', 'when',
  'what', 'which', 'their', 'there', 'these', 'those', 'they', 'them', 'just',
  'very', 'also', 'across', 'through', 'during', 'most', 'some', 'such', 'high',
]);

function extractKeywords(text: string): string[] {
  const matches = text.toLowerCase().match(/[a-z0-9]{3,}/g) ?? [];
  const unique: string[] = [];
  for (const word of matches) {
    if (!STOP_WORDS.has(word) && !unique.includes(word)) {
      unique.push(word);
    }
  }
  return unique;
}

function detectQuarterMonths(text: string): number[] {
  const lower = text.toLowerCase();
  const months = new Set<number>();

  if (/\bq1\b/.test(lower)) [1, 2, 3].forEach((m) => months.add(m));
  if (/\bq2\b/.test(lower)) [4, 5, 6].forEach((m) => months.add(m));
  if (/\bq3\b/.test(lower)) [7, 8, 9].forEach((m) => months.add(m));
  if (/\bq4\b/.test(lower)) [10, 11, 12].forEach((m) => months.add(m));

  const monthPatterns: Array<[RegExp, number]> = [
    [/\bjan(?:uary)?\b/, 1],
    [/\bfeb(?:ruary)?\b/, 2],
    [/\bmar(?:ch)?\b/, 3],
    [/\bapr(?:il)?\b/, 4],
    [/\bmay\b/, 5],
    [/\bjun(?:e)?\b/, 6],
    [/\bjul(?:y)?\b/, 7],
    [/\baug(?:ust)?\b/, 8],
    [/\bsep(?:t|tember)?\b/, 9],
    [/\boct(?:ober)?\b/, 10],
    [/\bnov(?:ember)?\b/, 11],
    [/\bdec(?:ember)?\b/, 12],
  ];
  for (const [re, idx] of monthPatterns) {
    if (re.test(lower)) months.add(idx);
  }
  return Array.from(months);
}

function detectQuarters(text: string): Array<'Q1' | 'Q2' | 'Q3' | 'Q4'> {
  const months = detectQuarterMonths(text);
  const qs = new Set<'Q1' | 'Q2' | 'Q3' | 'Q4'>();
  for (const m of months) {
    if (m <= 3) qs.add('Q1');
    else if (m <= 6) qs.add('Q2');
    else if (m <= 9) qs.add('Q3');
    else qs.add('Q4');
  }
  return Array.from(qs);
}

function isPositiveReframe(overrideText: string): boolean {
  return /\b(high[- ]leverage|intentional|shipping|win|worth it|momentum|strategic|invest|breakthrough|positive|productive|not burnout|wasn['’]t burnout|wasn['’]t a drain)\b/i.test(
    overrideText
  );
}

function collectTargetEvidenceIds(
  workspace: WorkspaceState,
  adjustment: AnalystAdjustment
): Set<string> {
  const ids = new Set<string>();
  if (workspace.chunks.some((c) => c.id === adjustment.targetId)) {
    ids.add(adjustment.targetId);
  }
  const analysis = workspace.analysis;
  if (analysis) {
    if (adjustment.targetSection === 'synthesis') {
      analysis.executiveSynthesis.evidence_ids.forEach((id) => ids.add(id));
    }
    const tp = analysis.turningPoints.find((t) => t.id === adjustment.targetId);
    tp?.evidence_ids.forEach((id) => ids.add(id));
    const pt = analysis.patterns.find((p) => p.id === adjustment.targetId);
    pt?.evidence_ids.forEach((id) => ids.add(id));
    const bs = analysis.blindSpots.find((b) => b.id === adjustment.targetId);
    bs?.evidence_ids.forEach((id) => ids.add(id));
  }
  const plan = workspace.plan;
  if (plan) {
    const qt = plan.quarterlyThemes.find((q) => q.id === adjustment.targetId);
    qt?.evidence_ids.forEach((id) => ids.add(id));
    const bet = plan.concreteBets.find((b) => b.id === adjustment.targetId);
    bet?.evidence_ids.forEach((id) => ids.add(id));
    const stop = plan.stopDoing.find((s) => s.id === adjustment.targetId);
    stop?.evidence_ids.forEach((id) => ids.add(id));
  }
  const story = workspace.story;
  if (story) {
    const slide = story.slides.find((s) => s.id === adjustment.targetId);
    slide?.evidence_ids.forEach((id) => ids.add(id));
  }
  const chat = workspace.chatMessages.find((m) => m.id === adjustment.targetId);
  chat?.citedIds.forEach((id) => ids.add(id));
  return ids;
}

function scoreOverlap(
  itemEvidenceIds: string[],
  itemText: string,
  targetIds: Set<string>,
  targetKeywords: string[],
  targetQuarters: string[]
): number {
  let score = 0;
  for (const id of itemEvidenceIds) {
    if (targetIds.has(id)) score += 4;
  }
  const lower = itemText.toLowerCase();
  for (const kw of targetKeywords) {
    if (lower.includes(kw)) score += 1;
  }
  for (const q of targetQuarters) {
    if (lower.includes(q.toLowerCase())) score += 3;
  }
  return score;
}

function clampScore(value: number): number {
  return Math.max(0, Math.min(100, Math.round(value)));
}

function buildAdjustmentNote(adjustment: AnalystAdjustment): string {
  return adjustment.rationale
    ? `${adjustment.userOverride} — Rationale: ${adjustment.rationale}`
    : adjustment.userOverride;
}

function stripPriorReframe(text: string): string {
  return text.replace(/\s*\[Reframed by you:[^\]]*\]$/i, '').trim();
}

/**
 * Immediately re-synthesizes affected Year Overview summaries, Next-Year Plan items,
 * and Shareable Story sections locally so the user sees instant cross-surface impact
 * plus exact Before -> After diffs (and works offline if no Gemini key is present).
 */
export function applyLocalChallengeResynthesis(
  workspace: WorkspaceState,
  baseAdjustment: AnalystAdjustment
): { workspace: WorkspaceState; adjustment: AnalystAdjustment } {
  const noteText = buildAdjustmentNote(baseAdjustment);
  const targetIds = collectTargetEvidenceIds(workspace, baseAdjustment);
  const combinedTargetText = `${baseAdjustment.targetTitle} ${baseAdjustment.originalClaim} ${baseAdjustment.userOverride}`;
  const targetKeywords = extractKeywords(combinedTargetText);
  const targetMonths = detectQuarterMonths(combinedTargetText);
  const targetQuarters = detectQuarters(combinedTargetText);
  const positiveShift = isPositiveReframe(baseAdjustment.userOverride);

  const diffs: AdjustmentDiffEntry[] = [];
  const affectedSurfaces = new Set<'overview' | 'plan' | 'story' | 'chat'>();
  const targetsPlanOnly = baseAdjustment.targetSection === 'plan';
  const targetsStoryOnly = baseAdjustment.targetSection === 'story';

  // 1. Re-synthesize Year Overview (skip unrelated overview rewrites for targeted plan/story overrides)
  let nextAnalysis: YearAnalysis | null = workspace.analysis;
  if (workspace.analysis && !targetsPlanOnly && !targetsStoryOnly) {
    const a = workspace.analysis;
    let synthesisChanged = false;

    const turningPoints = a.turningPoints.map((tp) => {
      if (tp.id !== baseAdjustment.targetId) return tp;
      const before = stripPriorReframe(tp.summary);
      const after = `Reframed per your context: ${baseAdjustment.userOverride} (Context: ${baseAdjustment.rationale}). Original log signal: ${before}`;
      affectedSurfaces.add('overview');
      diffs.push({
        surface: 'overview',
        itemId: tp.id,
        itemTitle: `Turning Point · ${tp.title}`,
        before,
        after,
      });
      return {
        ...tp,
        previousClaim: tp.previousClaim ?? before,
        summary: after,
        impact: positiveShift && tp.impact === 'friction' ? ('pivot' as const) : tp.impact,
        status: 'adjusted' as const,
        adjustmentNote: noteText,
      };
    });

    const patterns = a.patterns.map((pt) => {
      if (pt.id !== baseAdjustment.targetId) return pt;
      const before = stripPriorReframe(pt.detail);
      const after = `Re-weighted per your review: ${baseAdjustment.userOverride} (${baseAdjustment.rationale}). Prior observation: ${before}`;
      affectedSurfaces.add('overview');
      diffs.push({
        surface: 'overview',
        itemId: pt.id,
        itemTitle: `Pattern · ${pt.title}`,
        before,
        after,
      });
      return {
        ...pt,
        previousClaim: pt.previousClaim ?? before,
        detail: after,
        category:
          positiveShift && (pt.category === 'drain' || pt.category === 'friction')
            ? ('win' as const)
            : pt.category,
        status: 'adjusted' as const,
        adjustmentNote: noteText,
      };
    });

    const blindSpots = a.blindSpots.map((bs) => {
      if (bs.id !== baseAdjustment.targetId) return bs;
      const before = stripPriorReframe(bs.consequence);
      const after = `Re-contextualized: ${baseAdjustment.userOverride} (${baseAdjustment.rationale}).`;
      affectedSurfaces.add('overview');
      diffs.push({
        surface: 'overview',
        itemId: bs.id,
        itemTitle: `Blind Spot · ${bs.statedGoal}`,
        before,
        after,
      });
      return {
        ...bs,
        previousClaim: bs.previousClaim ?? before,
        consequence: after,
        status: 'adjusted' as const,
        adjustmentNote: noteText,
      };
    });

    // Always re-synthesize Executive Synthesis narrative so the top-level summary reflects the override
    const synthBefore = stripPriorReframe(a.executiveSynthesis.narrative);
    const synthAfter =
      baseAdjustment.targetSection === 'synthesis'
        ? `${synthBefore} Analyst revision: ${baseAdjustment.userOverride} (${baseAdjustment.rationale}).`
        : `${synthBefore} Updated framing on "${baseAdjustment.targetTitle}": ${baseAdjustment.userOverride}.`;
    synthesisChanged = synthAfter !== synthBefore;

    if (synthesisChanged) {
      affectedSurfaces.add('overview');
      diffs.push({
        surface: 'overview',
        itemId: 'executive-synthesis',
        itemTitle: 'Executive Synthesis',
        before: synthBefore,
        after: synthAfter,
      });
    }

    // Re-weight affected non-empty months on the timeline if user reframed a quarter/month's energy vs drain
    const monthlyTimeline = a.monthlyTimeline.map((row) => {
      if (row.evidenceCount === 0 || !targetMonths.includes(row.monthIndex)) return row;
      if (positiveShift) {
        return {
          ...row,
          energyScore: clampScore(row.energyScore + 14),
          frictionScore: clampScore(row.frictionScore - 18),
        };
      }
      return row;
    });

    nextAnalysis = {
      ...a,
      executiveSynthesis: {
        ...a.executiveSynthesis,
        previousClaim: a.executiveSynthesis.previousClaim ?? synthBefore,
        narrative: synthAfter,
        status: 'adjusted',
        adjustmentNote: noteText,
      },
      monthlyTimeline,
      turningPoints,
      patterns,
      blindSpots,
    };
  }

  // 2. Re-synthesize affected Next-Year Plan items (skip unaffected sections on targeted story-only edits)
  let nextPlan: NextYearPlan | null = workspace.plan;
  if (workspace.plan && !targetsStoryOnly) {
    const p = workspace.plan;
    let planTouched = false;

    const themeScores = p.quarterlyThemes.map((q) => ({
      id: q.id,
      score:
        q.id === baseAdjustment.targetId
          ? 100
          : scoreOverlap(q.evidence_ids, `${q.quarter} ${q.theme} ${q.focus}`, targetIds, targetKeywords, targetQuarters),
    }));
    const bestThemeId = [...themeScores].sort((x, y) => y.score - x.score)[0]?.id;

    const quarterlyThemes = p.quarterlyThemes.map((q) => {
      const score = themeScores.find((s) => s.id === q.id)?.score ?? 0;
      const shouldUpdate = score >= 3 || (q.id === bestThemeId && bestThemeId !== undefined);
      if (!shouldUpdate) return q;
      const before = stripPriorReframe(q.focus);
      const after = `${before} Adjusted to reflect your framing: ${baseAdjustment.userOverride}.`;
      planTouched = true;
      affectedSurfaces.add('plan');
      diffs.push({
        surface: 'plan',
        itemId: q.id,
        itemTitle: `Plan ${q.quarter} · ${q.theme}`,
        before,
        after,
      });
      return {
        ...q,
        previousClaim: q.previousClaim ?? before,
        focus: after,
        status: 'adjusted' as const,
        adjustmentNote: noteText,
      };
    });

    const betScores = p.concreteBets.map((b) => ({
      id: b.id,
      score:
        b.id === baseAdjustment.targetId
          ? 100
          : scoreOverlap(b.evidence_ids, `${b.title} ${b.rationale} ${b.metric}`, targetIds, targetKeywords, targetQuarters),
    }));
    const topBet = [...betScores].sort((x, y) => y.score - x.score)[0];

    const concreteBets = p.concreteBets.map((b) => {
      const score = betScores.find((s) => s.id === b.id)?.score ?? 0;
      if (score < 3 && !(topBet && topBet.score > 0 && b.id === topBet.id)) return b;
      const before = stripPriorReframe(b.rationale);
      const after = `${before} Re-calibrated per override: ${baseAdjustment.userOverride}.`;
      planTouched = true;
      affectedSurfaces.add('plan');
      diffs.push({
        surface: 'plan',
        itemId: b.id,
        itemTitle: `Plan Bet · ${b.title}`,
        before,
        after,
      });
      return {
        ...b,
        previousClaim: b.previousClaim ?? before,
        rationale: after,
        status: 'adjusted' as const,
        adjustmentNote: noteText,
      };
    });

    const stopDoing = p.stopDoing.map((s) => {
      const score =
        s.id === baseAdjustment.targetId
          ? 100
          : scoreOverlap(s.evidence_ids, `${s.habit} ${s.whyStop}`, targetIds, targetKeywords, targetQuarters);
      if (score < 4) return s;
      const before = stripPriorReframe(s.whyStop);
      const after = `${before} Note from your override: ${baseAdjustment.userOverride}.`;
      planTouched = true;
      affectedSurfaces.add('plan');
      diffs.push({
        surface: 'plan',
        itemId: s.id,
        itemTitle: `Stop-Doing · ${s.habit}`,
        before,
        after,
      });
      return {
        ...s,
        previousClaim: s.previousClaim ?? before,
        whyStop: after,
        status: 'adjusted' as const,
        adjustmentNote: noteText,
      };
    });

    if (planTouched) {
      nextPlan = {
        ...p,
        quarterlyThemes,
        concreteBets,
        stopDoing,
      };
    }
  }

  // 3. Re-synthesize affected Shareable Story slide(s) — skip if target is plan-only or strictly private
  let nextStory: ShareableStory | null = workspace.story;
  const publicIdSet = new Set<string>();
  const privateIdSet = new Set<string>();
  for (const c of workspace.chunks) {
    if (c.isPrivate) privateIdSet.add(c.id);
    else publicIdSet.add(c.id);
  }
  const hasOnlyPrivateTargetIds =
    targetIds.size > 0 && Array.from(targetIds).every((id) => privateIdSet.has(id));

  if (workspace.story && workspace.story.slides.length > 0 && !targetsPlanOnly && !hasOnlyPrivateTargetIds) {
    const s = workspace.story;
    const publicTargetIds = new Set(Array.from(targetIds).filter((id) => publicIdSet.has(id)));

    const slideScores = s.slides.map((slide, idx) => ({
      id: slide.id,
      idx,
      score:
        slide.id === baseAdjustment.targetId
          ? 100
          : scoreOverlap(
              slide.evidence_ids,
              `${slide.kicker} ${slide.headline} ${slide.body}`,
              publicTargetIds,
              targetKeywords,
              targetQuarters
            ),
    }));

    const bestSlide = [...slideScores].sort((x, y) => y.score - x.score)[0];
    const targetSlideId =
      bestSlide && bestSlide.score > 0
        ? bestSlide.id
        : s.slides[s.slides.length - 1].id;

    const slides = s.slides.map((slide) => {
      if (slide.id !== targetSlideId) return slide;
      const before = stripPriorReframe(slide.body);
      const after = `${before} Updated perspective: ${baseAdjustment.userOverride}.`;
      affectedSurfaces.add('story');
      diffs.push({
        surface: 'story',
        itemId: slide.id,
        itemTitle: `Story Slide · ${slide.headline}`,
        before,
        after,
      });
      return {
        ...slide,
        previousClaim: slide.previousClaim ?? before,
        body: after,
        status: slide.evidence_ids.length > 0 ? ('adjusted' as const) : ('thin_evidence' as const),
        adjustmentNote: noteText,
      };
    });

    nextStory = {
      ...s,
      slides,
    };
  }

  // 4. Annotate targeted Chat message if challenge originated in Ask & Challenge
  const chatMessages = workspace.chatMessages.map((m) => {
    if (m.id !== baseAdjustment.targetId) return m;
    affectedSurfaces.add('chat');
    diffs.push({
      surface: 'chat',
      itemId: m.id,
      itemTitle: 'Analyst Chat Reply',
      before: m.content.slice(0, 220),
      after: `Reframed by you: ${baseAdjustment.userOverride}`,
    });
    return {
      ...m,
      previousClaim: m.previousClaim ?? m.content.slice(0, 220),
      adjustmentId: baseAdjustment.id,
      adjustmentNote: noteText,
      groundingStatus: 'adjusted' as const,
    };
  });

  const enrichedAdjustment: AnalystAdjustment = {
    ...baseAdjustment,
    affectedSurfaces: Array.from(affectedSurfaces),
    resynthesisMode: 'local',
    diffs,
  };

  const nextWorkspace = verifyWorkspaceGrounding({
    ...workspace,
    adjustments: [
      enrichedAdjustment,
      ...workspace.adjustments.filter((a) => a.id !== enrichedAdjustment.id),
    ],
    analysis: nextAnalysis,
    plan: nextPlan,
    story: nextStory,
    chatMessages,
  });

  return { workspace: nextWorkspace, adjustment: enrichedAdjustment };
}

/**
 * Reconciles live Gemini re-synthesized Overview, Plan, and Story payloads against
 * the pre-challenge snapshot so every updated section carries `previousClaim`,
 * `status: 'adjusted'` (when grounded), `adjustmentNote`, and compact Before -> After diffs.
 */
export function reconcileLiveResynthesis(params: {
  beforeWorkspace: WorkspaceState;
  currentWorkspace: WorkspaceState;
  adjustment: AnalystAdjustment;
  liveAnalysis?: YearAnalysis | null;
  livePlan?: NextYearPlan | null;
  liveStory?: ShareableStory | null;
}): { workspace: WorkspaceState; adjustment: AnalystAdjustment } {
  const { beforeWorkspace, currentWorkspace, adjustment, liveAnalysis, livePlan, liveStory } = params;
  const noteText = buildAdjustmentNote(adjustment);
  const diffs: AdjustmentDiffEntry[] = [];
  const affectedSurfaces = new Set<'overview' | 'plan' | 'story' | 'chat'>(
    adjustment.affectedSurfaces ?? []
  );

  // Preserve chat diffs if any
  for (const d of adjustment.diffs ?? []) {
    if (d.surface === 'chat') diffs.push(d);
  }

  // Overview reconciliation
  let finalAnalysis = currentWorkspace.analysis;
  if (liveAnalysis) {
    affectedSurfaces.add('overview');
    const prevSynth = beforeWorkspace.analysis?.executiveSynthesis.narrative ?? adjustment.originalClaim;
    const nextSynth = liveAnalysis.executiveSynthesis.narrative;
    if (prevSynth !== nextSynth) {
      diffs.push({
        surface: 'overview',
        itemId: 'executive-synthesis',
        itemTitle: 'Executive Synthesis (Live Gemini)',
        before: prevSynth,
        after: nextSynth,
      });
    }

    const turningPoints = liveAnalysis.turningPoints.map((tp, idx) => {
      const prevTp =
        beforeWorkspace.analysis?.turningPoints.find((p) => p.id === tp.id) ??
        beforeWorkspace.analysis?.turningPoints[idx];
      const changed = tp.status === 'adjusted' || tp.id === adjustment.targetId || (prevTp && prevTp.summary !== tp.summary);
      if (changed && prevTp && prevTp.summary !== tp.summary) {
        diffs.push({
          surface: 'overview',
          itemId: tp.id,
          itemTitle: `Turning Point · ${tp.title}`,
          before: prevTp.summary,
          after: tp.summary,
        });
      }
      return changed
        ? {
            ...tp,
            previousClaim: prevTp?.summary ?? adjustment.originalClaim,
            status: tp.evidence_ids.length > 0 ? ('adjusted' as const) : tp.status,
            adjustmentNote: tp.adjustmentNote || noteText,
          }
        : tp;
    });

    const patterns = liveAnalysis.patterns.map((pt, idx) => {
      const prevPt =
        beforeWorkspace.analysis?.patterns.find((p) => p.id === pt.id) ??
        beforeWorkspace.analysis?.patterns[idx];
      const changed = pt.status === 'adjusted' || pt.id === adjustment.targetId;
      if (changed && prevPt && prevPt.detail !== pt.detail) {
        diffs.push({
          surface: 'overview',
          itemId: pt.id,
          itemTitle: `Pattern · ${pt.title}`,
          before: prevPt.detail,
          after: pt.detail,
        });
      }
      return changed
        ? {
            ...pt,
            previousClaim: prevPt?.detail ?? adjustment.originalClaim,
            status: pt.evidence_ids.length > 0 ? ('adjusted' as const) : pt.status,
            adjustmentNote: pt.adjustmentNote || noteText,
          }
        : pt;
    });

    finalAnalysis = {
      ...liveAnalysis,
      executiveSynthesis: {
        ...liveAnalysis.executiveSynthesis,
        previousClaim: prevSynth,
        status: liveAnalysis.executiveSynthesis.evidence_ids.length > 0 ? 'adjusted' : liveAnalysis.executiveSynthesis.status,
        adjustmentNote: liveAnalysis.executiveSynthesis.adjustmentNote || noteText,
      },
      turningPoints,
      patterns,
    };
  } else {
    for (const d of adjustment.diffs ?? []) {
      if (d.surface === 'overview') diffs.push(d);
    }
  }

  // Plan reconciliation
  let finalPlan = currentWorkspace.plan;
  if (livePlan) {
    affectedSurfaces.add('plan');
    const quarterlyThemes = livePlan.quarterlyThemes.map((q) => {
      const prevQ = beforeWorkspace.plan?.quarterlyThemes.find((p) => p.quarter === q.quarter);
      const changed = q.status === 'adjusted' || (prevQ && prevQ.focus !== q.focus);
      if (changed && prevQ && prevQ.focus !== q.focus) {
        diffs.push({
          surface: 'plan',
          itemId: q.id,
          itemTitle: `Plan ${q.quarter} · ${q.theme}`,
          before: prevQ.focus,
          after: q.focus,
        });
      }
      return changed
        ? {
            ...q,
            previousClaim: prevQ?.focus,
            status: q.evidence_ids.length > 0 ? ('adjusted' as const) : q.status,
            adjustmentNote: q.adjustmentNote || noteText,
          }
        : q;
    });

    const concreteBets = livePlan.concreteBets.map((b, idx) => {
      const prevB =
        beforeWorkspace.plan?.concreteBets.find((p) => p.id === b.id) ??
        beforeWorkspace.plan?.concreteBets[idx];
      const changed = b.status === 'adjusted' || (prevB && prevB.rationale !== b.rationale);
      if (changed && prevB && prevB.rationale !== b.rationale) {
        diffs.push({
          surface: 'plan',
          itemId: b.id,
          itemTitle: `Plan Bet · ${b.title}`,
          before: prevB.rationale,
          after: b.rationale,
        });
      }
      return changed
        ? {
            ...b,
            previousClaim: prevB?.rationale,
            status: b.evidence_ids.length > 0 ? ('adjusted' as const) : b.status,
            adjustmentNote: b.adjustmentNote || noteText,
          }
        : b;
    });

    finalPlan = {
      ...livePlan,
      quarterlyThemes,
      concreteBets,
    };
  } else {
    for (const d of adjustment.diffs ?? []) {
      if (d.surface === 'plan') diffs.push(d);
    }
  }

  // Story reconciliation
  let finalStory = currentWorkspace.story;
  if (liveStory) {
    affectedSurfaces.add('story');
    const slides = liveStory.slides.map((slide, idx) => {
      const prevSlide =
        beforeWorkspace.story?.slides.find((p) => p.id === slide.id) ??
        beforeWorkspace.story?.slides[idx];
      const changed = prevSlide && prevSlide.body !== slide.body;
      if (changed && prevSlide) {
        diffs.push({
          surface: 'story',
          itemId: slide.id,
          itemTitle: `Story Slide · ${slide.headline}`,
          before: prevSlide.body,
          after: slide.body,
        });
      }
      return changed
        ? {
            ...slide,
            previousClaim: prevSlide?.body,
            status: slide.evidence_ids.length > 0 ? ('adjusted' as const) : ('thin_evidence' as const),
            adjustmentNote: noteText,
          }
        : slide;
    });

    finalStory = {
      ...liveStory,
      slides,
    };
  } else {
    for (const d of adjustment.diffs ?? []) {
      if (d.surface === 'story') diffs.push(d);
    }
  }

  const usedGemini = Boolean(liveAnalysis || livePlan || liveStory);
  const updatedAdjustment: AnalystAdjustment = {
    ...adjustment,
    affectedSurfaces: Array.from(affectedSurfaces),
    resynthesisMode: usedGemini ? 'gemini' : 'local',
    diffs: diffs.slice(0, 12),
  };

  const nextWorkspace = verifyWorkspaceGrounding({
    ...currentWorkspace,
    adjustments: currentWorkspace.adjustments.map((a) =>
      a.id === updatedAdjustment.id ? updatedAdjustment : a
    ),
    analysis: finalAnalysis,
    plan: finalPlan,
    story: finalStory,
  });

  return { workspace: nextWorkspace, adjustment: updatedAdjustment };
}
