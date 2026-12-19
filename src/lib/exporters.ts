import type { EvidenceChunk, NextYearPlan, ShareableStory } from '../types/review';
import { partitionPrivacyChunks, sanitizeShareableStory } from './evidenceValidation';

export function exportPlanAsMarkdown(plan: NextYearPlan, datasetLabel: string, nextYear: number): string {
  const lines: string[] = [
    `# ${nextYear} Execution Plan — ${datasetLabel}`,
    ``,
    `> Capacity & Feasibility Target: **${plan.capacityLevel}/100** — ${plan.capacitySummary}`,
    `> Generated: ${new Date(plan.generatedAt).toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' })}`,
    ``,
    `## Quarterly Themes`,
    ...plan.quarterlyThemes.map(
      (q) =>
        `- **${q.quarter}: ${q.theme}** — ${q.focus} _(Evidence: ${q.evidence_ids.length ? q.evidence_ids.join(', ') : 'Thin Evidence'})_`
    ),
    ``,
    `## Concrete Bets`,
    ...plan.concreteBets.map(
      (b) =>
        `- **${b.title}** [${b.effort.toUpperCase()} effort] — Metric: ${b.metric}\n  - Rationale: ${b.rationale}\n  - Evidence: ${b.evidence_ids.length ? b.evidence_ids.join(', ') : 'Thin Evidence'}`
    ),
    ``,
    `## Stop-Doing Commitments`,
    ...plan.stopDoing.map(
      (s) =>
        `- **Stop:** ${s.habit} — ${s.whyStop} _(Evidence: ${s.evidence_ids.length ? s.evidence_ids.join(', ') : 'Thin Evidence'})_`
    ),
    ``,
    `## Risk Mitigations`,
    ...plan.riskMitigations.map(
      (r) =>
        `- **Risk:** ${r.risk}\n  - Mitigation: ${r.mitigation} _(Evidence: ${r.evidence_ids.length ? r.evidence_ids.join(', ') : 'Thin Evidence'})_`
    ),
    ``,
    `## Explicit Assumptions`,
    ...plan.assumptions.map(
      (a) =>
        `- **Assumption:** ${a.assumption} — Check: ${a.verificationCheck} _(Evidence: ${a.evidence_ids.length ? a.evidence_ids.join(', ') : 'Thin Evidence'})_`
    ),
    ``,
  ];
  return lines.join('\n');
}

export function exportPlanAsJson(plan: NextYearPlan): string {
  return JSON.stringify(plan, null, 2);
}

export function exportStoryAsMarkdown(story: ShareableStory, chunks: EvidenceChunk[]): string {
  const safeStory = sanitizeShareableStory(story, chunks);
  const { publicChunks, privateChunks } = partitionPrivacyChunks(chunks);
  const publicCount = publicChunks.length;
  const privateCount = privateChunks.length;

  const lines: string[] = [
    `# ${safeStory.title}`,
    `_${safeStory.subtitle}_`,
    ``,
    `> Privacy Audit: Built strictly from ${publicCount} public artifact(s). ${privateCount} private artifact(s) were excluded before generation and rendering.`,
    ``,
    ...safeStory.slides.flatMap((slide, index) => [
      `## ${String(index + 1).padStart(2, '0')}. ${slide.headline}`,
      `**${slide.kicker}**${slide.keyStat ? ` · ${slide.keyStat}` : ''}`,
      ``,
      slide.body,
      ``,
      slide.evidence_ids.length > 0
        ? `_Public references: ${slide.evidence_ids.join(', ')}_`
        : `_Summary slide_`,
      ``,
      `---`,
      ``,
    ]),
  ];
  return lines.join('\n');
}

function escapeHtml(input: string): string {
  return input
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function exportStoryAsHtml(story: ShareableStory, chunks: EvidenceChunk[]): string {
  const safeStory = sanitizeShareableStory(story, chunks);
  const { publicChunks, privateChunks } = partitionPrivacyChunks(chunks);
  const publicCount = publicChunks.length;
  const privateCount = privateChunks.length;

  const slidesHtml = safeStory.slides
    .map(
      (slide, index) => `
      <article class="slide">
        <div class="meta">${String(index + 1).padStart(2, '0')} · ${escapeHtml(slide.kicker)}${slide.keyStat ? ` · <strong>${escapeHtml(slide.keyStat)}</strong>` : ''}</div>
        <h2>${escapeHtml(slide.headline)}</h2>
        <p>${escapeHtml(slide.body)}</p>
        ${slide.evidence_ids.length ? `<div class="refs">Public evidence: ${slide.evidence_ids.map(escapeHtml).join(', ')}</div>` : ''}
      </article>`
    )
    .join('\n');

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${escapeHtml(safeStory.title)}</title>
  <style>
    body { font-family: Georgia, serif; background: #FAF9F7; color: #141413; margin: 0; padding: 48px 20px; line-height: 1.65; }
    .container { max-width: 780px; margin: 0 auto; }
    header { border-bottom: 1px solid #E7E5E4; padding-bottom: 24px; margin-bottom: 36px; }
    h1 { font-size: 2.4rem; margin: 0 0 8px; line-height: 1.15; }
    .subtitle { font-family: -apple-system, BlinkMacSystemFont, sans-serif; color: #57534E; font-size: 1rem; margin: 0 0 14px; }
    .audit { font-family: ui-monospace, monospace; font-size: 0.78rem; color: #14532D; background: #F0FDF4; border: 1px solid #BBF7D0; padding: 8px 12px; display: inline-block; }
    .slide { background: #FFFFFF; border: 1px solid #E7E5E4; padding: 28px 32px; margin-bottom: 20px; }
    .meta { font-family: -apple-system, BlinkMacSystemFont, sans-serif; font-size: 0.8rem; color: #57534E; margin-bottom: 8px; }
    h2 { font-size: 1.45rem; margin: 0 0 12px; }
    p { font-family: -apple-system, BlinkMacSystemFont, sans-serif; font-size: 0.98rem; color: #292524; margin: 0 0 14px; }
    .refs { font-family: ui-monospace, monospace; font-size: 0.75rem; color: #1E3A8A; }
  </style>
</head>
<body>
  <main class="container">
    <header>
      <h1>${escapeHtml(safeStory.title)}</h1>
      <p class="subtitle">${escapeHtml(safeStory.subtitle)}</p>
      <div class="audit">Privacy-Audited Export · ${publicCount} public artifacts included · ${privateCount} private artifacts redacted</div>
    </header>
    ${slidesHtml}
  </main>
</body>
</html>`;
}

export function triggerFileDownload(fileName: string, content: string, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
