import type { EvidenceChunk, NextYearPlan, ShareableStory } from '../types/review';
import { partitionPrivacyChunks, sanitizeShareableStory } from './evidenceValidation';
import { auditStoryPrivacy, scrubPrivateContentFromText } from './privacyAudit';

/**
 * Escapes all HTML special characters (including single & double quotes) and strips
 * null bytes so untrusted text can never inject markup, attributes, or scripts.
 */
export function escapeHtml(input: string | undefined | null): string {
  return String(input ?? '')
    .replace(/\u0000/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Sanitizes text interpolated into Markdown exports so raw HTML tags (<script>, <img onerror>,
 * <iframe>, etc.) and executable URI schemes (javascript:, vbscript:, data:text/html)
 * cannot execute when rendered by downstream Markdown viewers.
 */
export function sanitizeMarkdownText(input: string | undefined | null): string {
  return String(input ?? '')
    .replace(/\u0000/g, '')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/\b(?:javascript|vbscript)\s*:/gi, 'blocked-uri:')
    .replace(/\bdata\s*:\s*text\/html/gi, 'blocked-data:text/plain');
}

export function exportPlanAsMarkdown(
  plan: NextYearPlan,
  datasetLabel: string,
  nextYear: number
): string {
  const safeLabel = sanitizeMarkdownText(datasetLabel);
  const safeSummary = sanitizeMarkdownText(plan.capacitySummary);

  const lines: string[] = [
    `# ${nextYear} Execution Plan — ${safeLabel}`,
    ``,
    `> Capacity & Feasibility Target: **${plan.capacityLevel}/100** — ${safeSummary}`,
    `> Generated: ${new Date(plan.generatedAt).toLocaleDateString('en-US', {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
    })}`,
    ``,
    `## Quarterly Themes`,
    ...plan.quarterlyThemes.map(
      (q) =>
        `- **${sanitizeMarkdownText(q.quarter)}: ${sanitizeMarkdownText(q.theme)}** — ${sanitizeMarkdownText(
          q.focus
        )} _(Evidence: ${
          q.evidence_ids.length
            ? q.evidence_ids.map(sanitizeMarkdownText).join(', ')
            : 'Thin Evidence'
        })_`
    ),
    ``,
    `## Concrete Bets`,
    ...plan.concreteBets.map(
      (b) =>
        `- **${sanitizeMarkdownText(b.title)}** [${sanitizeMarkdownText(
          b.effort.toUpperCase()
        )} effort] — Metric: ${sanitizeMarkdownText(b.metric)}\n  - Rationale: ${sanitizeMarkdownText(
          b.rationale
        )}\n  - Evidence: ${
          b.evidence_ids.length
            ? b.evidence_ids.map(sanitizeMarkdownText).join(', ')
            : 'Thin Evidence'
        }`
    ),
    ``,
    `## Stop-Doing Commitments`,
    ...plan.stopDoing.map(
      (s) =>
        `- **Stop:** ${sanitizeMarkdownText(s.habit)} — ${sanitizeMarkdownText(
          s.whyStop
        )} _(Evidence: ${
          s.evidence_ids.length
            ? s.evidence_ids.map(sanitizeMarkdownText).join(', ')
            : 'Thin Evidence'
        })_`
    ),
    ``,
    `## Risk Mitigations`,
    ...plan.riskMitigations.map(
      (r) =>
        `- **Risk:** ${sanitizeMarkdownText(r.risk)}\n  - Mitigation: ${sanitizeMarkdownText(
          r.mitigation
        )} _(Evidence: ${
          r.evidence_ids.length
            ? r.evidence_ids.map(sanitizeMarkdownText).join(', ')
            : 'Thin Evidence'
        })_`
    ),
    ``,
    `## Explicit Assumptions`,
    ...plan.assumptions.map(
      (a) =>
        `- **Assumption:** ${sanitizeMarkdownText(a.assumption)} — Check: ${sanitizeMarkdownText(
          a.verificationCheck
        )} _(Evidence: ${
          a.evidence_ids.length
            ? a.evidence_ids.map(sanitizeMarkdownText).join(', ')
            : 'Thin Evidence'
        })_`
    ),
    ``,
  ];
  return lines.join('\n');
}

export function exportPlanAsJson(plan: NextYearPlan): string {
  return JSON.stringify(plan, null, 2);
}

export function exportStoryAsMarkdown(story: ShareableStory, chunks: EvidenceChunk[]): string {
  // Layer 3 hard privacy gate: strip all private IDs, titles, and excerpts inside exporter
  const safeStory = sanitizeShareableStory(story, chunks);
  const { publicChunks, privateChunks } = partitionPrivacyChunks(chunks);
  const publicCount = publicChunks.length;
  const privateCount = privateChunks.length;

  const lines: string[] = [
    `# ${sanitizeMarkdownText(safeStory.title)}`,
    `_${sanitizeMarkdownText(safeStory.subtitle)}_`,
    ``,
    `> Privacy Audit: Built strictly from ${publicCount} public artifact(s). ${privateCount} private artifact(s) were excluded before generation and rendering.`,
    ``,
    ...safeStory.slides.flatMap((slide, index) => [
      `## ${String(index + 1).padStart(2, '0')}. ${sanitizeMarkdownText(slide.headline)}`,
      `**${sanitizeMarkdownText(slide.kicker)}**${
        slide.keyStat ? ` · ${sanitizeMarkdownText(slide.keyStat)}` : ''
      }`,
      ``,
      sanitizeMarkdownText(slide.body),
      ``,
      slide.evidence_ids.length > 0
        ? `_Public references: ${slide.evidence_ids.map(sanitizeMarkdownText).join(', ')}_`
        : `_Summary slide_`,
      ``,
      `---`,
      ``,
    ]),
  ];

  let markdown = lines.join('\n');
  const audit = auditStoryPrivacy({ story: safeStory, chunks, markdownOutput: markdown });
  if (!audit.passed) {
    markdown = scrubPrivateContentFromText(markdown, privateChunks);
  }
  return markdown;
}

export function exportStoryAsHtml(story: ShareableStory, chunks: EvidenceChunk[]): string {
  // Layer 3 hard privacy gate: strip all private IDs, titles, and excerpts inside exporter
  const safeStory = sanitizeShareableStory(story, chunks);
  const { publicChunks, privateChunks } = partitionPrivacyChunks(chunks);
  const publicCount = publicChunks.length;
  const privateCount = privateChunks.length;

  const slidesHtml = safeStory.slides
    .map(
      (slide, index) => `
      <article class="slide">
        <div class="meta">${String(index + 1).padStart(2, '0')} · ${escapeHtml(slide.kicker)}${
        slide.keyStat ? ` · <strong>${escapeHtml(slide.keyStat)}</strong>` : ''
      }</div>
        <h2>${escapeHtml(slide.headline)}</h2>
        <p>${escapeHtml(slide.body)}</p>
        ${
          slide.evidence_ids.length
            ? `<div class="refs">Public evidence: ${slide.evidence_ids
                .map((id) => escapeHtml(id))
                .join(', ')}</div>`
            : ''
        }
      </article>`
    )
    .join('\n');

  let html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'" />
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

  const audit = auditStoryPrivacy({ story: safeStory, chunks, htmlOutput: html });
  if (!audit.passed) {
    html = scrubPrivateContentFromText(html, privateChunks);
  }
  return html;
}

export function triggerFileDownload(fileName: string, content: string, mimeType: string): void {
  const safeFileName = fileName.replace(/[^a-zA-Z0-9._-]/g, '-');
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = safeFileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
